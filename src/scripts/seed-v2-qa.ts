import "dotenv/config";
import bcrypt from "bcryptjs";
import crypto from "crypto";
import { pool } from "../db";

const QA_PASSWORD = process.env.QA_SEED_PASSWORD || "QaTest@2026!";

const QA_PATHWAY_ID = "pwy_qa_2026";
const QA_COURSE_ID = "crs_qa_2026";
const QA_MODULE_ID = "mod_qa_2026";
const QA_LEC_1_ID = "les_qa_lec_1";
const QA_LEC_2_ID = "les_qa_lec_2";
const QA_MAT_1_ID = "les_qa_mat_1";
const QA_ASG_1_ID = "les_qa_asg_1";
const QA_TRANSCRIPT_ID = "tr_qa_lec_1";

const QA_BATCH_ALPHA = "batch_qa_alpha";
const QA_BATCH_BETA = "batch_qa_beta";
const QA_BATCH_UNASSIGNED = "batch_qa_unassigned";

const QA_USERS = [
  {
    id: "usr_qa_admin",
    username: "qa_admin",
    phone: "+910000000901",
    email: "qa.admin@qa.unisole.local",
    name: "QA Admin",
    role: "ADMIN",
    roll: null,
  },
  {
    id: "usr_qa_mentor_1",
    username: "qa_mentor1",
    phone: "+910000000902",
    email: "qa.mentor1@qa.unisole.local",
    name: "QA Mentor Alpha",
    role: "MENTOR",
    roll: null,
  },
  {
    id: "usr_qa_mentor_2",
    username: "qa_mentor2",
    phone: "+910000000903",
    email: "qa.mentor2@qa.unisole.local",
    name: "QA Mentor Beta",
    role: "MENTOR",
    roll: null,
  },
  {
    id: "usr_qa_supervisor",
    username: "qa_supervisor",
    phone: "+910000000904",
    email: "qa.supervisor@qa.unisole.local",
    name: "QA Faculty Supervisor",
    role: "MENTOR",
    metadata: { roles: ["FACULTY_SUPERVISOR"] },
    roll: null,
  },
  {
    id: "usr_qa_student_1",
    username: "qa_student1",
    phone: "+910000000905",
    email: "qa.student1@qa.unisole.local",
    name: "QA Learner One",
    role: "STUDENT",
    roll: "QA2026001",
  },
  {
    id: "usr_qa_student_2",
    username: "qa_student2",
    phone: "+910000000906",
    email: "qa.student2@qa.unisole.local",
    name: "QA Learner Two",
    role: "STUDENT",
    roll: "QA2026002",
  },
  {
    id: "usr_qa_student_3",
    username: "qa_student3",
    phone: "+910000000907",
    email: "qa.student3@qa.unisole.local",
    name: "QA Learner Three",
    role: "STUDENT",
    roll: "QA2026003",
  },
  {
    id: "usr_qa_student_unassigned",
    username: "qa_unassigned",
    phone: "+910000000908",
    email: "qa.unassigned@qa.unisole.local",
    name: "QA Unassigned Learner",
    role: "STUDENT",
    roll: "QA2026004",
  },
] as const;

async function cleanup() {
  console.log("[QA SEED] Cleaning up qa_* records only...");
  const qaUserIds = QA_USERS.map((u) => u.id);
  const qaBatchIds = [QA_BATCH_ALPHA, QA_BATCH_BETA, QA_BATCH_UNASSIGNED];
  const qaLessonIds = [QA_LEC_1_ID, QA_LEC_2_ID, QA_MAT_1_ID, QA_ASG_1_ID];

  await pool.query("DELETE FROM public.mentor_ratings WHERE id LIKE 'rat_qa_%' OR mentor_user_id = ANY($1) OR student_id = ANY($1)", [qaUserIds]);
  await pool.query("DELETE FROM public.batch_messages WHERE id LIKE 'msg_qa_%' OR batch_id = ANY($1)", [qaBatchIds]);
  await pool.query("DELETE FROM public.notices WHERE id LIKE 'ntc_qa_%' OR sender_id = ANY($1)", [qaUserIds]);
  await pool.query("DELETE FROM public.internship_logbook_entries WHERE user_id = ANY($1) OR batch_id = ANY($2)", [qaUserIds, qaBatchIds]);
  await pool.query("DELETE FROM public.lesson_assignment_submissions WHERE id LIKE 'sub_qa_%' OR student_id = ANY($1) OR assignment_id = ANY($2)", [qaUserIds, qaLessonIds]);
  await pool.query("DELETE FROM public.lesson_transcripts WHERE id = $1 OR lesson_id = ANY($2)", [QA_TRANSCRIPT_ID, qaLessonIds]);
  await pool.query("DELETE FROM public.internship_batch_members WHERE batch_id = ANY($1) OR user_id = ANY($2)", [qaBatchIds, qaUserIds]);
  await pool.query("DELETE FROM public.internship_batches WHERE id = ANY($1)", [qaBatchIds]);
  await pool.query("DELETE FROM public.module_lessons WHERE module_id = $1 OR lesson_id = ANY($2)", [QA_MODULE_ID, qaLessonIds]);
  await pool.query("DELETE FROM public.course_modules WHERE course_id = $1 OR module_id = $2", [QA_COURSE_ID, QA_MODULE_ID]);
  await pool.query("DELETE FROM public.pathway_courses WHERE pathway_id = $1 OR course_id = $2", [QA_PATHWAY_ID, QA_COURSE_ID]);
  await pool.query("DELETE FROM public.lessons WHERE id = ANY($1)", [qaLessonIds]);
  await pool.query("DELETE FROM public.modules WHERE id = $1", [QA_MODULE_ID]);
  await pool.query("DELETE FROM public.courses WHERE id = $1", [QA_COURSE_ID]);
  await pool.query("DELETE FROM public.pathways WHERE id = $1", [QA_PATHWAY_ID]);
  await pool.query("DELETE FROM public.mentors WHERE id LIKE 'mnt_qa_%' OR user_id = ANY($1)", [qaUserIds]);
  await pool.query("DELETE FROM public.users WHERE id = ANY($1)", [qaUserIds]);
  console.log("[QA SEED] Cleanup complete.");
}

async function seed() {
  console.log("[QA SEED] Seeding isolated QA dataset (zero impact on real records)...");
  const passwordHash = await bcrypt.hash(QA_PASSWORD, 10);

  // Use an existing college if present (read-only lookup), otherwise null
  const collegeRes = await pool.query<{ id: string }>(
    `SELECT id FROM public.colleges ORDER BY id ASC LIMIT 1`
  );
  const collegeId = collegeRes.rows[0]?.id || null;

  // 1. Users
  for (const u of QA_USERS) {
    const meta = "metadata" in u ? u.metadata : {};
    await pool.query(
      `INSERT INTO public.users (id, username, phone, email, name, role, password, university_roll_number, metadata, is_active, must_change_password)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, true, false)
       ON CONFLICT (id) DO UPDATE SET
         username = EXCLUDED.username,
         phone = EXCLUDED.phone,
         email = EXCLUDED.email,
         name = EXCLUDED.name,
         role = EXCLUDED.role,
         password = EXCLUDED.password,
         university_roll_number = EXCLUDED.university_roll_number,
         metadata = EXCLUDED.metadata,
         is_active = true,
         must_change_password = false,
         updated_at = NOW()`,
      [u.id, u.username, u.phone, u.email, u.name, u.role, passwordHash, u.roll, JSON.stringify(meta)]
    );
  }

  // 2. Mentors table rows
  await pool.query(
    `INSERT INTO public.mentors (id, user_id, specialization, bio, office_hours, is_active)
     VALUES
       ('mnt_qa_1', 'usr_qa_mentor_1', 'Full-Stack Web Development', 'QA Mentor Alpha for v2 cohort testing.', 'Mon-Fri 10:00-12:00 IST', true),
       ('mnt_qa_2', 'usr_qa_mentor_2', 'Data Science & Python', 'QA Mentor Beta for isolation testing.', 'Tue-Thu 14:00-16:00 IST', true)
     ON CONFLICT (id) DO UPDATE SET is_active = true, specialization = EXCLUDED.specialization, updated_at = NOW()`
  );

  // 3. Pathway / Course / Module / Lessons
  await pool.query(
    `INSERT INTO public.pathways (id, title, slug, description, status, is_active)
     VALUES ($1, 'QA Full-Stack Internship Track 2026', 'qa-fullstack-internship-2026', 'Synthetic QA pathway for local v2 LMS testing.', 'PUBLISHED', true)
     ON CONFLICT (id) DO UPDATE SET title = EXCLUDED.title, is_active = true`,
    [QA_PATHWAY_ID]
  );

  await pool.query(
    `INSERT INTO public.courses (id, title, slug, description, status, is_active)
     VALUES ($1, 'QA Core Engineering Foundations', 'qa-core-engineering-foundations', 'Synthetic QA course for local testing.', 'PUBLISHED', true)
     ON CONFLICT (id) DO UPDATE SET title = EXCLUDED.title, is_active = true`,
    [QA_COURSE_ID]
  );

  await pool.query(
    `INSERT INTO public.pathway_courses (pathway_id, course_id, position)
     VALUES ($1, $2, 1)
     ON CONFLICT DO NOTHING`,
    [QA_PATHWAY_ID, QA_COURSE_ID]
  );

  await pool.query(
    `INSERT INTO public.modules (id, title, slug, description, status, is_active)
     VALUES ($1, 'QA Week 1 - Foundations', 'qa-week-1-foundations', 'Synthetic QA module.', 'PUBLISHED', true)
     ON CONFLICT (id) DO UPDATE SET title = EXCLUDED.title, is_active = true`,
    [QA_MODULE_ID]
  );

  await pool.query(
    `INSERT INTO public.course_modules (course_id, module_id, position)
     VALUES ($1, $2, 1)
     ON CONFLICT DO NOTHING`,
    [QA_COURSE_ID, QA_MODULE_ID]
  );

  // Lessons: 2 video lectures, 1 material, 1 assignment
  await pool.query(
    `INSERT INTO public.lessons (id, title, slug, description, content, video_url, video_provider, video_status, duration_minutes, status, is_active, lesson_resources)
     VALUES
       ($1, 'QA Lecture 1: Architecture Overview', 'qa-lec-1-architecture', 'Overview of frontend, backend, and API contracts.', 'Architecture walkthrough notes.', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'YOUTUBE', 'READY', 60, 'PUBLISHED', true, '[]'::jsonb),
       ($2, 'QA Lecture 2: REST APIs & Auth', 'qa-lec-2-rest-auth', 'Deep dive into JWT auth and RBAC.', 'Auth walkthrough notes.', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'YOUTUBE', 'READY', 45, 'PUBLISHED', true, '[]'::jsonb),
       ($3, 'QA Material: API Design Cheat Sheet', 'qa-mat-1-api-cheat-sheet', 'Reference PDF for REST design.', 'Comprehensive reference sheet covering REST status codes, pagination, and error schemas.', NULL, 'YOUTUBE', 'NONE', 15, 'PUBLISHED', true, '[{"title":"REST Cheat Sheet PDF","url":"https://example.com/qa-rest-cheat-sheet.pdf","type":"PDF"}]'::jsonb)
     ON CONFLICT (id) DO UPDATE SET title = EXCLUDED.title, is_active = true`,
    [QA_LEC_1_ID, QA_LEC_2_ID, QA_MAT_1_ID]
  );

  await pool.query(
    `INSERT INTO public.lessons (id, title, slug, description, content, video_url, video_provider, video_status, duration_minutes, status, is_active, assignment_attachment, deadline_at)
     VALUES
       ($1, 'QA Assignment 1: Build Login Flow', 'qa-asg-1-login-flow', 'Implement a split-screen login page with validation.', 'Submit repo link and short summary.', NULL, 'YOUTUBE', 'NONE', 120, 'PUBLISHED', true, '{"title":"Assignment Brief","url":"https://example.com/qa-assignment-brief.pdf"}'::jsonb, NOW() + INTERVAL '7 days')
     ON CONFLICT (id) DO UPDATE SET title = EXCLUDED.title, is_active = true`,
    [QA_ASG_1_ID]
  );

  const moduleLessons: Array<[string, number]> = [
    [QA_LEC_1_ID, 1],
    [QA_LEC_2_ID, 2],
    [QA_MAT_1_ID, 3],
    [QA_ASG_1_ID, 4],
  ];
  for (const [lessonId, pos] of moduleLessons) {
    await pool.query(
      `INSERT INTO public.module_lessons (module_id, lesson_id, position)
       VALUES ($1, $2, $3)
       ON CONFLICT DO NOTHING`,
      [QA_MODULE_ID, lessonId, pos]
    );
  }

  // Transcript for Lecture 1
  const rawTranscript =
    "Welcome to QA Lecture 1. Today we cover how the frontend LMS communicates with the /api/v2 backend facade, how JWT authentication works, and how mentors review student logbooks and assignments.";
  const contentHash = crypto.createHash("sha256").update(rawTranscript).digest("hex");
  await pool.query(
    `INSERT INTO public.lesson_transcripts
       (id, lesson_id, version, is_active, source_format, language, raw_text, normalized_text, segments, content_hash, token_estimate, word_count, processing_status, created_by)
     VALUES
       ($1, $2, 1, true, 'TXT', 'en', $3, $3, $4::jsonb, $5, 45, 31, 'COMPLETED', 'usr_qa_admin')
     ON CONFLICT (id) DO UPDATE SET normalized_text = EXCLUDED.normalized_text, is_active = true`,
    [
      QA_TRANSCRIPT_ID,
      QA_LEC_1_ID,
      rawTranscript,
      JSON.stringify([
        { start: 0, end: 12, text: "Welcome to QA Lecture 1." },
        { start: 12, end: 40, text: "Today we cover the /api/v2 backend facade, JWT auth, and mentor reviews." },
      ]),
      contentHash,
    ]
  );

  // 4. Batches
  await pool.query(
    `INSERT INTO public.internship_batches (id, name, grouping_level, pathway_id, college_id, mentor_id, supervisor_id, capacity, schedule_text, status)
     VALUES
       ($1, 'QA Alpha Cohort 2026', 'PROJECT', $4, $5, 'usr_qa_mentor_1', 'usr_qa_supervisor', 30, 'Mon / Wed / Fri · 6:00 PM IST', 'ACTIVE'),
       ($2, 'QA Beta Cohort 2026', 'PROJECT', $4, $5, 'usr_qa_mentor_2', NULL, 25, 'Tue / Thu · 7:00 PM IST', 'ACTIVE'),
       ($3, 'QA Unassigned Cohort 2026', 'PROJECT', $4, $5, NULL, NULL, 20, 'Sat · 11:00 AM IST', 'ACTIVE')
     ON CONFLICT (id) DO UPDATE SET
       name = EXCLUDED.name,
       mentor_id = EXCLUDED.mentor_id,
       supervisor_id = EXCLUDED.supervisor_id,
       pathway_id = EXCLUDED.pathway_id,
       status = 'ACTIVE',
       updated_at = NOW()`,
    [QA_BATCH_ALPHA, QA_BATCH_BETA, QA_BATCH_UNASSIGNED, QA_PATHWAY_ID, collegeId]
  );

  // 5. Batch memberships
  const memberships: Array<[string, string]> = [
    [QA_BATCH_ALPHA, "usr_qa_student_1"],
    [QA_BATCH_ALPHA, "usr_qa_student_2"],
    [QA_BATCH_BETA, "usr_qa_student_3"],
  ];
  for (const [batchId, userId] of memberships) {
    await pool.query(
      `INSERT INTO public.internship_batch_members (batch_id, user_id, assigned_by)
       VALUES ($1, $2, 'usr_qa_admin')
       ON CONFLICT (batch_id, user_id) DO NOTHING`,
      [batchId, userId]
    );
  }

  // 6. Assignment submissions
  await pool.query(
    `INSERT INTO public.lesson_assignment_submissions
       (id, student_id, assignment_id, text, attempt_count, links, files, review_status, admin_comment)
     VALUES
       ('sub_qa_1', 'usr_qa_student_1', $1, 'Completed split-screen login with validation and OTP flow.', 1, '["https://github.com/example/qa-login"]'::jsonb, '[]'::jsonb, 'NOT_REVIEWED', NULL),
       ('sub_qa_2', 'usr_qa_student_2', $1, 'Submitted responsive auth UI and RBAC guards.', 1, '["https://github.com/example/qa-rbac"]'::jsonb, '[]'::jsonb, 'APPROVED', 'Clean implementation!')
     ON CONFLICT (id) DO UPDATE SET review_status = EXCLUDED.review_status, updated_at = NOW()`,
    [QA_ASG_1_ID]
  );

  // 7. Logbook entries (delete & reinsert only QA entries for idempotency)
  await pool.query(
    `DELETE FROM public.internship_logbook_entries WHERE user_id IN ('usr_qa_student_1', 'usr_qa_student_2') AND title LIKE 'QA Log:%'`
  );
  await pool.query(
    `INSERT INTO public.internship_logbook_entries
       (user_id, pathway_id, batch_id, week_number, entry_date, hours_completed, activity_type, title, summary, status, reviewer_note)
     VALUES
       ('usr_qa_student_1', $1, $2, 1, CURRENT_DATE - INTERVAL '2 days', 4.5, 'PRACTICAL', 'QA Log: Built Auth Layout', 'Implemented split-screen student and admin login cards.', 'VERIFIED', 'Great progress.'),
       ('usr_qa_student_1', $1, $2, 1, CURRENT_DATE - INTERVAL '1 day', 3.0, 'THEORY', 'QA Log: Reviewed RBAC Docs', 'Studied role guards and JWT refresh flow.', 'SUBMITTED', NULL),
       ('usr_qa_student_2', $1, $2, 1, CURRENT_DATE - INTERVAL '1 day', 5.0, 'PRACTICAL', 'QA Log: API Integration', 'Connected batch dashboard to /api/v2/batches.', 'NEEDS_REVISION', 'Please attach screenshot proof.')`,
    [QA_PATHWAY_ID, QA_BATCH_ALPHA]
  );

  // 8. Messages (inbox / student chat)
  await pool.query(
    `INSERT INTO public.batch_messages (id, batch_id, student_id, sender_user_id, sender_role, text)
     VALUES
       ('msg_qa_1', $1, 'usr_qa_student_1', 'usr_qa_student_1', 'STUDENT', 'Hi mentor, can you review my login assignment draft?'),
       ('msg_qa_2', $1, 'usr_qa_student_1', 'usr_qa_mentor_1', 'MENTOR', 'Sure! Reviewing it today before the evening session.'),
       ('msg_qa_3', $1, 'usr_qa_student_2', 'usr_qa_student_2', 'STUDENT', 'Should we submit Week 1 logbooks by Friday?'),
       ('msg_qa_4', $2, 'usr_qa_student_3', 'usr_qa_student_3', 'STUDENT', 'Private message in Beta batch for isolation check.')
     ON CONFLICT (id) DO NOTHING`,
    [QA_BATCH_ALPHA, QA_BATCH_BETA]
  );

  // 9. Broadcast notices (In-App only, scoped to batch_qa_alpha — no Telegram/SMS/WhatsApp sent)
  await pool.query(
    `INSERT INTO public.notices (id, batch_id, sender_id, sender_role, title, body, priority, target_roles, is_active)
     VALUES
       ('ntc_qa_1', $1, 'usr_qa_admin', 'ADMIN', 'QA Notice: Week 1 Kickoff', 'Welcome to the QA cohort! Complete your first logbook entry this week.', 'NORMAL', ARRAY['STUDENT']::text[], true),
       ('ntc_qa_2', $1, 'usr_qa_mentor_1', 'MENTOR', 'QA Notice: Live Session Tomorrow', 'Join the live API & Auth session at 6:00 PM IST.', 'IMPORTANT', ARRAY['STUDENT']::text[], true)
     ON CONFLICT (id) DO UPDATE SET batch_id = EXCLUDED.batch_id, title = EXCLUDED.title, body = EXCLUDED.body, is_active = true`,
    [QA_BATCH_ALPHA]
  );

  // 10. Mentor ratings
  await pool.query(
    `INSERT INTO public.mentor_ratings (id, mentor_user_id, student_id, batch_id, lecture_id, rating, feedback)
     VALUES
       ('rat_qa_1', 'usr_qa_mentor_1', 'usr_qa_student_1', $1, $3, 5, 'Very clear architecture walkthrough!'),
       ('rat_qa_2', 'usr_qa_mentor_2', 'usr_qa_student_3', $2, $3, 4, 'Helpful pacing and examples.')
     ON CONFLICT (id) DO NOTHING`,
    [QA_BATCH_ALPHA, QA_BATCH_BETA, QA_LEC_1_ID]
  );

  console.log("[QA SEED] Done! Test accounts created (password = QaTest@2026! unless QA_SEED_PASSWORD overridden):");
  for (const u of QA_USERS) {
    console.log(`  - ${u.role.padEnd(18)} | username=${u.username.padEnd(14)} | phone=${u.phone} | id=${u.id}`);
  }
}

async function main() {
  const isCleanup = process.argv.includes("--cleanup");
  try {
    if (isCleanup) {
      await cleanup();
    } else {
      await seed();
    }
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error("[QA SEED] Error:", err);
  process.exit(1);
});
