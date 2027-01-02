import { pool } from "../db";
import {
  DEFAULT_MEET_HOST_POOL,
  MeetSpaceMeta,
  ensureDriveFilePublicRead,
  ensureDriveSubfolder,
  extractDriveFileId,
  extractMeetCodeFromUrl,
  isGoogleWorkspaceConfigured,
  moveAndRenameDriveFile,
  sanitizeDriveName,
  syncMeetSpaceArtifacts,
} from "./google-workspace.service";

const SYNC_INTERVAL_MS = 3 * 60 * 1000; // every 3 minutes
const INITIAL_DELAY_MS = 15 * 1000; // 15 seconds after boot

function getMeetMeta(resources: unknown): MeetSpaceMeta | null {
  if (!Array.isArray(resources)) return null;
  const hit = resources.find(
    (r: any) => r && typeof r === "object" && r.type === "GOOGLE_MEET_META"
  );
  return (hit as MeetSpaceMeta) || null;
}

function upsertMeetMeta(resources: unknown, meta: MeetSpaceMeta): unknown[] {
  const arr = Array.isArray(resources) ? resources : [];
  return [
    ...arr.filter((r: any) => !(r && typeof r === "object" && r.type === "GOOGLE_MEET_META")),
    meta,
  ];
}

let isSyncRunning = false;

export async function syncPendingMeetLectures(): Promise<{
  checked: number;
  updated: number;
  shared: number;
  errors: string[];
}> {
  if (!isGoogleWorkspaceConfigured() || isSyncRunning) {
    return { checked: 0, updated: 0, shared: 0, errors: [] };
  }

  isSyncRunning = true;
  let checked = 0;
  let updated = 0;
  let shared = 0;
  const errors: string[] = [];

  try {
    const res = await pool.query(
      `SELECT l.id, l.title, l.meeting_link, l.video_url, l.video_provider, l.video_status,
              l.scheduled_at, l.created_at, l.lesson_resources,
              batch_info.batch_name, batch_info.mentor_name
       FROM public.lessons l
       LEFT JOIN LATERAL (
         SELECT ib.name AS batch_name, u.name AS mentor_name
         FROM public.module_lessons ml
         JOIN public.course_modules cm ON cm.module_id = ml.module_id
         JOIN public.pathway_courses pc ON pc.course_id = cm.course_id
         JOIN public.internship_batches ib ON ib.pathway_id = pc.pathway_id
         LEFT JOIN public.users u ON u.id = ib.mentor_id
         WHERE ml.lesson_id = l.id
         ORDER BY ib.created_at DESC NULLS LAST
         LIMIT 1
       ) batch_info ON true
       WHERE l.is_active = true
         AND (
           l.meeting_link ILIKE '%meet.google.com%'
           OR l.lesson_resources::text ILIKE '%GOOGLE_MEET_META%'
         )
         AND (
           l.video_url IS NULL
           OR BTRIM(l.video_url) = ''
           OR l.video_status = 'PENDING'
           OR (l.video_provider = 'GOOGLE_DRIVE' AND l.created_at >= NOW() - INTERVAL '48 hours')
         )
         AND l.created_at >= NOW() - INTERVAL '7 days'
       ORDER BY l.updated_at ASC NULLS FIRST, l.created_at DESC
       LIMIT 30`
    );

    for (const row of res.rows) {
      checked += 1;
      try {
        const prevMeta = getMeetMeta(row.lesson_resources) as
          | (MeetSpaceMeta & {
              recordingShared?: boolean;
              transcriptShared?: boolean;
              recordingDurationSeconds?: number | null;
            })
          | null;
        const meetingUri = prevMeta?.meetingUri || row.meeting_link || null;
        const meetingCode = prevMeta?.meetingCode || extractMeetCodeFromUrl(meetingUri);
        const hostEmail =
          prevMeta?.hostEmail ||
          process.env.GOOGLE_WORKSPACE_ADMIN_EMAIL ||
          DEFAULT_MEET_HOST_POOL[0];

        if (!prevMeta?.spaceName && !meetingCode) continue;

        const sync = await syncMeetSpaceArtifacts({
          spaceName: prevMeta?.spaceName || null,
          meetingCode,
          meetingUri,
          hostEmail,
        });

        // Only publish/share recording once FILE_GENERATED and passed min-duration filter
        const hasReadyRecording = sync.recordingState === "FILE_GENERATED" && Boolean(sync.recordingUrl);
        const prevDurationSec = Number(prevMeta?.recordingDurationSeconds ?? 0);
        const nextDurationSec = Number((sync as any).recordingDurationSeconds ?? 0);
        const shouldUpgradeVideo =
          hasReadyRecording &&
          (!row.video_url ||
            (sync.recordingUrl !== row.video_url &&
              (prevDurationSec === 0 || nextDurationSec > prevDurationSec)));

        let recordingShared =
          sync.recordingUrl === prevMeta?.recordingUrl ? Boolean(prevMeta?.recordingShared) : false;
        let transcriptShared =
          sync.transcriptUrl === prevMeta?.transcriptUrl ? Boolean(prevMeta?.transcriptShared) : false;
        const recFileId = sync.recordingFileId || extractDriveFileId(sync.recordingUrl);
        if (hasReadyRecording && shouldUpgradeVideo && recFileId && !recordingShared) {
          const perm = await ensureDriveFilePublicRead(recFileId, sync.hostEmail);
          if (perm.shared) {
            recordingShared = true;
            shared += 1;
          } else if (perm.reason) {
            errors.push(`[${row.id}] share recording: ${perm.reason}`);
          }
        }
        const trDocId = sync.transcriptDocId || extractDriveFileId(sync.transcriptUrl);
        if (sync.transcriptState === "FILE_GENERATED" && sync.transcriptUrl && trDocId && !transcriptShared) {
          const perm = await ensureDriveFilePublicRead(trDocId, sync.hostEmail);
          if (perm.shared) {
            transcriptShared = true;
            shared += 1;
          }
        }

        // Organize recordings & transcripts into "<Short Batch> - <Mentor>" Drive subfolder with clean names
        let recordingOrganized =
          sync.recordingUrl === prevMeta?.recordingUrl ? Boolean((prevMeta as any)?.recordingOrganized) : false;
        let transcriptOrganized =
          sync.transcriptUrl === prevMeta?.transcriptUrl ? Boolean((prevMeta as any)?.transcriptOrganized) : false;
        let driveFolderId: string | null = (prevMeta as any)?.driveFolderId || null;

        const rootMeetFolderId = (process.env.GOOGLE_WORKSPACE_DRIVE_FOLDER_ID || "").trim();
        const shortBatch = sanitizeDriveName(row.batch_name || "General Batch", 34);
        const shortMentor = sanitizeDriveName(row.mentor_name || "Mentor", 22);
        const folderLabel = row.mentor_name ? `${shortBatch} - ${shortMentor}` : shortBatch;
        const dateSrc = row.scheduled_at || row.created_at || new Date().toISOString();
        const dateLabel = new Date(dateSrc).toISOString().slice(0, 10);
        const shortTitle = sanitizeDriveName(row.title || "Lecture", 45);
        const baseFileName = `${folderLabel} | ${dateLabel} | ${shortTitle}`;

        if (
          rootMeetFolderId &&
          ((hasReadyRecording && recFileId && !recordingOrganized) ||
            (sync.transcriptState === "FILE_GENERATED" && trDocId && !transcriptOrganized))
        ) {
          if (!driveFolderId) {
            const folderRes = await ensureDriveSubfolder(rootMeetFolderId, folderLabel, sync.hostEmail);
            if (folderRes.folderId) {
              driveFolderId = folderRes.folderId;
            } else if (folderRes.reason) {
              errors.push(`[${row.id}] folder: ${folderRes.reason}`);
            }
          }
          if (hasReadyRecording && recFileId && !recordingOrganized) {
            const mv = await moveAndRenameDriveFile(
              recFileId,
              driveFolderId,
              `${baseFileName}.mp4`,
              sync.hostEmail
            );
            if (mv.ok) recordingOrganized = true;
            else if (mv.reason) errors.push(`[${row.id}] rename rec: ${mv.reason}`);
          }
          if (sync.transcriptState === "FILE_GENERATED" && trDocId && !transcriptOrganized) {
            const mv = await moveAndRenameDriveFile(
              trDocId,
              driveFolderId,
              `${baseFileName} (Transcript)`,
              sync.hostEmail
            );
            if (mv.ok) transcriptOrganized = true;
          }
        }

        const nextMeta: MeetSpaceMeta & {
          recordingShared?: boolean;
          transcriptShared?: boolean;
          recordingOrganized?: boolean;
          transcriptOrganized?: boolean;
          driveFolderId?: string | null;
          recordingDurationSeconds?: number | null;
        } = {
          type: "GOOGLE_MEET_META",
          spaceName: sync.spaceName,
          meetingUri: meetingUri || (meetingCode ? `https://meet.google.com/${meetingCode}` : ""),
          meetingCode,
          hostEmail: sync.hostEmail,
          accessType: prevMeta?.accessType || "OPEN",
          autoRecord: prevMeta?.autoRecord ?? true,
          autoTranscribe: prevMeta?.autoTranscribe ?? true,
          conferenceRecordId: sync.conferenceRecordId,
          conferenceCount: sync.conferenceCount,
          recordingState: sync.recordingState,
          recordingDurationSeconds: hasReadyRecording ? nextDurationSec || null : prevMeta?.recordingDurationSeconds ?? null,
          recordingUrl: shouldUpgradeVideo ? sync.recordingUrl : row.video_url || null,
          transcriptState: sync.transcriptState,
          transcriptUrl: sync.transcriptState === "FILE_GENERATED" ? sync.transcriptUrl : null,
          participants: sync.participants,
          lastSyncedAt: sync.lastSyncedAt,
          recordingShared,
          transcriptShared,
          recordingOrganized,
          transcriptOrganized,
          driveFolderId,
        };

        const hasChanges =
          shouldUpgradeVideo ||
          sync.recordingState !== prevMeta?.recordingState ||
          sync.transcriptState !== prevMeta?.transcriptState ||
          sync.conferenceCount !== prevMeta?.conferenceCount ||
          recordingShared !== Boolean(prevMeta?.recordingShared) ||
          recordingOrganized !== Boolean((prevMeta as any)?.recordingOrganized) ||
          transcriptOrganized !== Boolean((prevMeta as any)?.transcriptOrganized);

        if (!hasChanges) continue;

        const nextResources = upsertMeetMeta(row.lesson_resources, nextMeta);
        const nextVideoUrl = shouldUpgradeVideo ? sync.recordingUrl : row.video_url || null;
        const nextVideoProvider = shouldUpgradeVideo ? "GOOGLE_DRIVE" : row.video_provider || "PENDING";
        const nextVideoStatus = shouldUpgradeVideo ? "READY" : row.video_status || "PENDING";

        await pool.query(
          `UPDATE public.lessons
           SET video_url = $1,
               video_provider = $2,
               video_status = $3,
               lesson_resources = $4::jsonb,
               video_updated_at = CASE WHEN $5::text IS NOT NULL THEN NOW() ELSE video_updated_at END,
               updated_at = NOW()
           WHERE id = $6`,
          [
            nextVideoUrl,
            nextVideoProvider,
            nextVideoStatus,
            JSON.stringify(nextResources),
            shouldUpgradeVideo ? sync.recordingUrl : null,
            row.id,
          ]
        );
        updated += 1;
      } catch (err: any) {
        errors.push(`[${row.id}] ${err?.message || err}`);
      }
    }
  } catch (err: any) {
    errors.push(err?.message || String(err));
  } finally {
    isSyncRunning = false;
  }

  return { checked, updated, shared, errors };
}

export function startMeetSyncScheduler(): () => void {
  const initialTimer = setTimeout(() => {
    void syncPendingMeetLectures()
      .then((r) => {
        if (r.updated > 0 || r.shared > 0) {
          console.log(`[MeetSyncWorker] Initial sync: checked=${r.checked} updated=${r.updated} shared=${r.shared}`);
        }
      })
      .catch((err) => console.warn("[MeetSyncWorker] Initial sync error:", err?.message || err));
  }, INITIAL_DELAY_MS);

  const intervalTimer = setInterval(() => {
    void syncPendingMeetLectures()
      .then((r) => {
        if (r.updated > 0 || r.shared > 0 || r.errors.length > 0) {
          console.log(
            `[MeetSyncWorker] checked=${r.checked} updated=${r.updated} shared=${r.shared} errors=${r.errors.length}`
          );
        }
      })
      .catch((err) => console.warn("[MeetSyncWorker] Interval error:", err?.message || err));
  }, SYNC_INTERVAL_MS);

  return () => {
    clearTimeout(initialTimer);
    clearInterval(intervalTimer);
  };
}
