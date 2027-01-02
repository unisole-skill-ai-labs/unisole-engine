import { pool } from "../db";
import {
  DEFAULT_MEET_HOST_POOL,
  MeetSpaceMeta,
  ensureDriveFilePublicRead,
  extractDriveFileId,
  extractMeetCodeFromUrl,
  isGoogleWorkspaceConfigured,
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
      `SELECT id, title, meeting_link, video_url, video_provider, video_status, lesson_resources
       FROM public.lessons
       WHERE is_active = true
         AND (
           meeting_link ILIKE '%meet.google.com%'
           OR lesson_resources::text ILIKE '%GOOGLE_MEET_META%'
         )
         AND (
           video_url IS NULL
           OR BTRIM(video_url) = ''
           OR video_status = 'PENDING'
           OR (video_provider = 'GOOGLE_DRIVE' AND created_at >= NOW() - INTERVAL '48 hours')
         )
         AND created_at >= NOW() - INTERVAL '7 days'
       ORDER BY updated_at ASC NULLS FIRST, created_at DESC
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

        const nextMeta: MeetSpaceMeta & {
          recordingShared?: boolean;
          transcriptShared?: boolean;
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
        };

        const hasChanges =
          shouldUpgradeVideo ||
          sync.recordingState !== prevMeta?.recordingState ||
          sync.transcriptState !== prevMeta?.transcriptState ||
          sync.conferenceCount !== prevMeta?.conferenceCount ||
          recordingShared !== Boolean(prevMeta?.recordingShared);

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
