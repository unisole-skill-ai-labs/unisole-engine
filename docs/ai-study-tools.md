# AI Study Content from Lesson Transcripts (`feat/ai-study-tools`)

> **Clean-Room & Ownership Note:** This feature is a clean-room TypeScript implementation written specifically for Unisole's adult AI engineering learners. Ideas for study-aid structures were inspired by the school repositories under GitHub org `UnisoleSchool2026` (`school_student_system-SSS-`, `school-student-system-backend`, `school-student-system-frontend`), which do not contain a `LICENSE` file; no code or prompt text was copied verbatim, and all school-specific concepts (CBSE, NCERT, Class 10–12, boards, grades) were excluded. **Before deploying or distributing, the repository owner must confirm ownership/authorization over the `UnisoleSchool2026` organization.**

---

## 1. Plain-Language Flow

1. **Transcript Upload (`.txt`, `.srt`, `.vtt`, `.md`, or Paste):**
   - Admins (`SUPER_ADMIN`, `ADMIN`, `COURSE_MANAGER`, `PROGRAM_MANAGER`) upload or paste a lecture transcript inside any `LECTURE` lesson in `EditCoursePage`.
   - The backend strips formatting/timestamps/HTML/script tags, normalizes UTF-8 text (including Devanagari/Hinglish), computes a SHA-256 `content_hash`, estimates tokens, and stores versioned rows in `lesson_transcripts` (deduplicating identical uploads).
2. **AI Generation (`QUEUED` -> `PROCESSING` -> `DRAFT`):**
   - From the **AI Study Tools** tabbed panel (**Quiz**, **Assignment**, **Short notes**, **Study board**), the admin chooses language (`en`, `hi`, `hinglish`) and tool options, then clicks Generate.
   - Prompts wrap the transcript inside `<TRANSCRIPT_DATA>...</TRANSCRIPT_DATA>` with explicit prompt-injection defense.
   - Outputs are validated strictly against per-tool Zod schemas (rejecting extra fields, script/HTML markup, and oversized arrays/strings) and stored as `DRAFT` in `lesson_ai_generations`.
   - Identical `(content_hash, generation_type, prompt_version, model, params_hash)` requests hit the DB cache without calling the LLM or consuming daily quota.
3. **Admin Review, Edit & Publish:**
   - Nothing is visible to students while in `DRAFT`.
   - Admins review/edit every field, optionally download an A4 PDF, and click **Publish**:
     - **Quiz**: Creates a `PRACTICE_MCQ` lesson attached right after the lecture in `module_lessons`.
     - **Assignment**: Creates a `PRACTICE` / `PROJECT` assignment lesson in the chosen week/module using the existing `AssignmentSubmissionPanel` flow.
     - **Short notes** & **Study board**: Marks the generation `PUBLISHED` (unpublishing any prior active version of the same type for that lesson) so enrolled students see **Short notes** and **Study board** tabs under the lecture video via `GET /api/lms/lessons/:id/study-aids`.
4. **Audit Log:**
   - Every `GENERATE`, `EDIT`, `PUBLISH`, `UNPUBLISH`, and `DELETE` action is recorded with `actor_id` in `lesson_ai_audit_logs`.

---

## 2. Tool JSON Schemas

- **`QUIZ` (`QuizGenerationOutputSchema`):** `{ questions: [{ id, question, options[4], correctOptionIndex, explanation, difficulty, sourceTimestampSec?, sourceQuote? }] }`
- **`SHORT_NOTES` (`ShortNotesOutputSchema`):** `{ title, overview, key_concepts: [{ term, explanation }], key_definitions: [{ term, definition }], takeaways[], common_mistakes[], quick_check: [{ question, answer }] }`
- **`ASSIGNMENT` (`AssignmentOutputSchema`):** `{ title, brief, learning_objectives[], deliverables[], steps[], constraints[], estimated_time_minutes, rubric: [{ criterion, weight (sum=100), levels: [{ score, description }] }], resources_hint[], submission_format }`
- **`STUDY_BOARD` (`StudyBoardOutputSchema`):** `{ hook, prerequisites[], big_idea, sections: [{ heading, bullets[], visual?: flow | table | timeline }], analogy, worked_example: { problem, steps[], answer }, misconceptions: [{ myth, truth }], remember[] }`
  - Visual blocks are restricted to structured `{ type: "flow", nodes, edges }`, `{ type: "table", columns, rows }`, or `{ type: "timeline", items }`. AI-generated HTML or SVG is never accepted or rendered.

---

## 3. Language Support & PDF Export

- **Languages:** English (`en`), Hindi (`hi`, Devanagari script), and Hinglish (`hinglish`). Prompts instruct the model to keep technical terms, code identifiers, and product names in English.
- **PDF Export:** Uses a shared client-side hidden-iframe A4 `@media print` renderer (`unisole-lms/src/utils/pdfExport.ts`) with page numbers, Unisole header metadata, HTML escaping, and local/system Devanagari-capable font stacks (no external font requests). In the browser print dialog, choose **Save as PDF**.

---

## 4. Environment Variables (Names Only)

- `AI_FEATURES_ENABLED` (default `false`; kill switch)
- `LLM_PROVIDER` (`gemini` | `groq` | `mock`; `mock` blocked in production)
- `LLM_FALLBACK_PROVIDER` (`groq` | `gemini` | `none`)
- `GEMINI_API_KEY`, `GEMINI_MODEL`, `GEMINI_BASE_URL`
- `GROQ_API_KEY`, `GROQ_MODEL`, `GROQ_BASE_URL`
- `AI_TRANSCRIPT_MAX_BYTES` (default `2097152` = 2 MB; max chars `300000`)
- `AI_DAILY_REQUEST_LIMIT` (default `200`)
- `AI_ADMIN_HOURLY_LIMIT` (default `30`)
- `AI_LESSON_DAILY_LIMIT` (default `40`)
- `AI_QUEUE_CONCURRENCY` (default `2`)

---

## 5. Phase 5 Security Finding: Quiz Answer Exposure

- **Verified Behaviour:** Both `GET /api/lms/pathways/:id` (`lmsService.getPathwayContent`) and `GET /api/lms/lessons/:id` (`lmsService.getLessonContent`) return the full `lessons.content` JSON string for `PRACTICE_MCQ` lessons—including `quiz.questions[].correctOptionIndex` and `quiz.questions[].explanation`—to the student's browser on load. `LmsPlayerPage.tsx` (`handleQuizSubmit`) scores answers client-side before posting to `/api/lms/submissions`. This applies equally to hand-made MCQs and published AI quizzes.
- **Smallest Safe Remediation Proposal (Not Yet Applied to Avoid Breaking Existing Quizzes):**
  1. In `lmsService.getPathwayContent` and `lmsService.getLessonContent`, when `!isAdmin` and a lesson is `PRACTICE_MCQ`, strip `correctOptionIndex` and `explanation` from `content.quiz.questions` before sending the response.
  2. Add `POST /api/lms/lessons/:id/quiz-submit` which accepts `{ pathwayId, answers: Record<questionId, selectedIndex> }`, scores against the DB `lessons.content` on the server, persists the submission/progress, and returns `{ scorePercent, passed, results: [{ id, correctOptionIndex, explanation, isCorrect }] }`.
  3. Update `LmsPlayerPage.tsx` `handleQuizSubmit` to call `/api/lms/lessons/:id/quiz-submit` and display the server-returned `correctOptionIndex` and `explanation` only after submission.

---

## 6. Rollback

Set `AI_FEATURES_ENABLED=false` in the `unisole-engine` environment and restart the server. All AI admin/student endpoints immediately return `404` and the LMS hides the AI tools. Existing published MCQ quizzes and assignments remain standard lessons, and the additive DB tables (`lesson_transcripts`, `lesson_ai_generations`, `lesson_ai_audit_logs`) remain inert.
