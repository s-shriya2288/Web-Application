# Admin port progress

Port of the admin backend onto the lead's live database. It follows
`docs/ADMIN_ON_EXISTING_DB.md` and the verified facts and decisions from the
port brief (F1–F9, D1–D13).

**Status: the 29 migrations are applied to the lead's project (2026-10-25).**
`supabase migration list` shows every version from `20261025100000` to
`20261025120800` as both local and remote. The batch sections below are the
review history. Where they say "awaiting review" or "nothing applied", the
"Live status" section below supersedes them.

## Live status (2026-10-25)

### What is live

- **Database:** all 29 `20261025*_admin_*` migrations: tables, helpers, 237
  function names, the house course, the 2 `question-images` storage policies,
  and the 5 `adm_` cron jobs. Applied migrations are never edited; fixes go in
  new timestamped files.
- **Lead indexes:** `scripts/admin_indexes_concurrently.sql` is run by hand.
  Check with `select indexrelid::regclass from pg_index where not indisvalid`.
- **Smoke test B(1), anonymous caller: ✅ 21/21 rejected.** It used the anon key
  through PostgREST and called only STABLE, read-only RPCs. Every call returned
  HTTP 401 / `42501 permission denied for function …`, so the grants stop anon
  before the admin check is even reached. Covered: `get_admin_me`,
  `get_admin_dashboard`, `get_admin_nav`, `get_dashboard_stats`, the student /
  educator / test-series / support-ticket / callback / notification lists and
  stats, `global_search`, `get_tpa_summary`, `list_auth_events`,
  `get_my_unread_notification_count` and `adm_is_platform_admin`.
- **Smoke tests still pending:**
  - **B(2), lead functions unchanged:** needs catalog access, either through the
    `scripts/admin_snapshot_lead_editor.sql` diff or an approved `db query`.
  - **B(3), signed-in admin:** needs an admin token for `get_admin_me` /
    `get_admin_dashboard`.
- **Frontend:**
  - The admin pages listed in `docs/ADMIN_BACKEND_TODO.md` call the live RPCs.
  - `super_admin` is treated as admin.
  - The Regional Head portal is mounted at `/regionalhead/*`, with
    `/regionalhead/login` and `/invite/regional-head/:token`. It is still on
    mock data.
- **Edge Functions:** not deployed yet (`supabase functions list` was empty on
  2026-10-25). Deploys happen one at a time, each with its own approval:
  `create-educator-invites`, `revoke-user-sessions`, `send-notification-emails`,
  `sign-educator-document`, then the placeholders.

### What is stubbed: money (F4)

> **2026-12-06:** replaced by the gateway-agnostic payments core (migrations `20261206090000`-`090300`, NOT applied yet). See "Payments core" at the end of this file and `docs/PAYMENTS_CORE_CONTRACT.md`.

The lead's database has no orders, payments, refunds or payouts. Every money RPC
is marked `STUB: needs payments model (F4)` (D1):
- **Discounts, transactions, refunds:** reads return zeros or empty lists;
  writes raise SQLSTATE `0A000` "not available yet".
- **Financial analytics, and revenue in the dashboard, regional and report
  screens:** revenue is 0.
- **Series pricing** is stored, but `amount_paid_inr` / `revenue_inr` /
  `total_spent_inr` are 0.
- **Edge placeholders:**
  - `payment-webhook` would call the stubbed `mark_payment_paid` /
    `mark_payment_refunded`.
  - `process-refund` reads `refund_requests`, which doesn't exist.
  - `ai-generate-test` needs `OPENAI_API_KEY`.

  Deploying them is safe, since they fail closed, but they do nothing useful
  yet.

### What remains

1. **Payments model (F4 / D1).** Orders, payments, refunds and payouts tables,
   owned by the lead or agreed with them. Then replace the D1 stubs with real
   RPCs in new migrations and wire `payment-webhook` / `process-refund`.
2. **Student-side access to admin series.** Admin-created series live on the
   hidden `draft` house course (B2-A1), so the lead's student app can't see
   them. `admin_series_enrollments` exists, but nothing enrols students until
   payments exist. Needs one of:
   - a lead decision to publish the house course;
   - moving series onto real courses;
   - an enrolment path in the lead's app.
3. **Manual grading in the lead's scorer.** The lead's grading code isn't in this
   repo (`existing_Schema.sql` has no functions). Subjective questions are stored
   as `short_answer` with a model answer, or the placeholder `Manual grading: see
   rubric`, as the correct option. `needs_manual_grading` is set only in our
   `quiz_question_admin`. Unless the lead's scorer knows to skip these, it will
   auto-mark students against that text. Ask the lead how `short_answer` /
   `fill_in_blank` are scored. It may need a manual-review state on
   `quiz_answers` (their table, their change).
   - **Related:** `multiple_choice` with several correct options, and
     `numerical` without tolerance (D3 table, Batch 2).
4. **`quizzes` has no draft status.**
   - Per-test draft / published lives only in our `quiz_admin`. The lead's
     student app sees every quiz on a published series, including drafts.
   - A real fix needs a lead-owned `quizzes.status` / `is_published` column. We
     may not add CHECK / NOT NULL constraints to lead tables.
5. **Smaller items:**
   - **Revoking another user's tokens:** Admin API `signOut` needs that user's
     own JWT.
   - **`EDUCATOR_DOCS_BUCKET`:** must name the lead's verification-docs bucket.
   - **Support tickets:** replies and status changes don't notify the submitter.
   - **Remaining mock screens:** listed in `docs/ADMIN_BACKEND_TODO.md`.
   - **`src/components/ui/icons copy.jsx`:** kept, because `icons.jsx`
     re-exports it. Merge the two before deleting it.

## 2026-11-30: QA 29 Nov (deleted accounts, explanation on written questions)

Finding: the tester's deleted account had only been banned in Supabase Auth, not soft-deleted. After a real soft delete, sign-in says "invalid credentials", no reset email is sent and the email can register again; the report showed the opposite. Either the Auth delete failed (the function then banned and still said "deleted") or the account went through Deletion Requests "Approve and block", which only banned.

- **Migration `20261130090000_admin_qa_nov29_fixes.sql`** (needs 20261129090000; NOT applied).
  - Rollback: `scripts/rollback_20261130090000_admin_qa_nov29_fixes.sql` (tested). Trial: `docs/trial_run_20261130090000.sql`.
  - `adm_account_delete_by_admin` (replaced, ours): safe to run again on a deleted account (one record; audited `account.deletion_completed`); educators too (suspended).
  - New `public_account_notice(text)` (anon + authenticated): `{deleted, by_admin, email_free}` only when every student / educator profile with that email is deleted; `{deleted: false}` otherwise (also for unknown emails). It reveals that an email belonged to a deleted account; accepted for the message.
- **Edge Function `admin-delete-student`** (redeploy): a failed Auth delete now returns `authDeleted: false` and `authError` (it said "deleted" before); a user already gone from Auth counts as done.
- **Frontend:**
  - **Bug 1:** the Explanation field is hidden for written questions (wizard and test editor) and saving one clears it; the AI builder's rubric field is "Marking guide (optional)".
  - **Bug 2:** sign-in of a deleted account: "This account was deleted by the administrator, ..." (or "has been deleted" for the user's own), plus whether the email can register again.
  - **Bug 3:** forgot password on a deleted account shows that message and sends no email. The reset page's failure reads "This link can't be used".
  - **Bug 4:** Deletion Requests "Approve" now removes the sign-in and frees the email (admin-delete-student), with "Remove sign-in" on approved requests to finish older approvals; sign-up with a deleted account's email explains instead of "already exists". The Users page shows the Auth error with Retry.
- **Tests:** `tests/qa-nov29.test.jsx`, `supabase/tests/qa_nov29.sql` (new); updated qa-nov11, auth-flow, `supabase/tests/qa_nov28.sql`.
- **Open (not code):** a reset email with no link is most likely Gmail hiding the repeated text of a second identical email in the same thread ("show trimmed content"); check Auth > Email Templates > Reset Password still contains `{{ .ConfirmationURL }}`. "Not received in one email ID": the default Supabase mailer is rate-limited and often lands in spam; set up custom SMTP.

## 2026-11-29: QA 28 Nov bug report + optional onboarding fields

- **Migration `20261129090000_admin_qa_nov28_fixes.sql`** (needs 20261128090000; applied 29 Nov with admin-delete-student).
  - Rollback: `scripts/rollback_20261129090000_admin_qa_nov28_fixes.sql` (tested on PGlite). Trial: `docs/trial_run_20261129090000.sql`.
  - **New:**
    - `adm_educator_students(uuid)` (admin only): the students of an educator's series (own and assigned; enrolled or attempted), with series, progress, last activity, status and counts.
    - `adm_account_delete_by_admin(uuid, uuid, text)` (service role only): students only, never yourself; records the deletion (decided by the admin), blocks, ends sessions, audits `account.deleted_by_admin`.
  - **Replaced (ours; copies marked `-- 20261129090000`):**
    - `list_students` / `get_student_stats`: deleted accounts (an approved `account_deletion_requests` row) are left out;
    - `adm_educator_validate` / `adm_educator_clean` / `educator_submit_onboarding`: only name, phone and location are required; qualifications, experience, subjects, languages, bio and the ID pictures are optional (checked when given, empty is saved as null).
- **Edge Function `admin-delete-student`** (new; deploy it; `verify_jwt = true` in config.toml): admin only; after the SQL step the Auth email becomes `deleted+<id>@deleted.invalid` and the user is soft-deleted (ban as fallback), as delete-account does.
- **Frontend:**
  - **Bug 1, no model answer:** removed from the question editor, wizard, CSV import (the correct column is ignored for written rows; template and notes updated), the editor preview, the student report (an old stored model answer isn't shown) and the marking screen (the marking guide stays). Saving a written question clears an old model answer (the server stores its "Manual grading" placeholder). The unrouted teacher builder (TestQuestionBuilder / TestSeriesManage) still has the field.
  - **Bug 2:** the answer sheet's Submit stays disabled until at least one file has finished uploading (and while a file is uploading or being removed). The auto-submit at 0 is unchanged.
  - **Bug 3:** the educator profile's Students tab and the Overview total read `adm_educator_students` (it was a hard-coded empty list with made-up series names).
  - **Bug 4:** Students: "Delete" in each row and "Delete Account" in Student Details, with a confirmation that needs DELETE typed.
  - **Onboarding:** steps 2 and 3 and the ID pictures are marked "(optional)"; the "complete your profile" prompt after approval asks only for the basic details.
- **Tests:** `tests/qa-nov28.test.jsx`, `supabase/tests/qa_nov28.sql` (new); updated: admin-question-types, answer-sheet-flow, educator-portal, educator-state, qa-nov07, wizard-csv, `supabase/tests/educator_onboarding.sql`, `supabase/tests/educator_series.sql`.
- **Open:**
  - the student report RPC still returns an old stored model answer in its JSON (hidden in the UI);
  - ID pictures being optional means admins may verify educators without an ID; turn `REQUIRED_DOCUMENTS` and the submit check back on when the trial period ends.

## 2026-11-28: answer sheet after the test (QA 22 Nov proposed flow) + QA fixes

Decisions (asked 28 Nov):
- adopt the proposed flow;
- the sheet is a PDF or photos;
- typing stays;
- per-test window, default 5 minutes, extra time;
- no window after a violation auto-submit.

- **Migration `20261128090000_admin_answer_sheet_flow.sql`** (needs 20261121090000; applied 28 Nov with the answer-uploads and delete-account functions).
  - Rollback: `scripts/rollback_20261128090000_admin_answer_sheet_flow.sql` (tested). Trial: `docs/trial_run_20261128090000.sql`.
  - Generated by a script: edited functions are verbatim copies marked `-- 20261128090000`.
  - **Flow:** no uploads during the test. After "Finish test", the answer-sheet window opens for the test's `answer_upload_minutes` (default now 5; tests on 15 moved to 5).
    - One sheet per attempt (`answer_uploads.question_id` null): a PDF or photos, up to 10 files.
    - The student's Submit (`student_submit_answer_sheet`, new table `answer_sheet_submissions`) closes it for good.
    - No window after `proctor_limit` or when the test has no written questions.
  - **New functions:** `student_sheet_status`, `student_sheet_upload_slot`, `student_register_sheet_upload`, `student_remove_sheet_upload`, `student_submit_answer_sheet`, `adm_sheet_problem`, `adm_sheet_files_json`.
  - **Replaced:**
    - `adm_answer_upload_window` (the new rule);
    - `adm_answer_upload_problem` (per-question uploads retired);
    - `adm_written_sync_rows` (a sheet counts for every written question);
    - `adm_report_with_images`: after publishing, the model answer and explanation follow "show answers" with the FINAL pass / fail;
    - `grading_get_attempt` (`sheet`: files, removed, submitted_at) and `grading_save`: publishing is possible as soon as the sheet is submitted.
- **Edge Functions (redeploy both):**
  - `answer-uploads`: `questionId` is optional (no question id = a sheet file, path `<student>/<attempt>/sheet/<uuid>.<ext>`).
  - `delete-account`: before the soft delete the Auth email becomes `deleted+<id>@deleted.invalid`, so the address can sign up again.
  - `scripts/release_deleted_account_emails.sql` frees the emails of accounts deleted before this (run with "approved:").
- **Frontend:**
  - **Runner:** typing only. The button reads "Finish test" when there are written questions; finishing goes to `/student/answer-sheet/:attemptId` (new `AnswerSheet` page: countdown, PDF / photos, Submit with confirmation, auto-submit at 0).
  - **Report:** "Your answer sheet" (continue link while open, files with in-page preview); "On your answer sheet"; "Model answer:" label.
  - **Marking:** the sheet panel next to the questions; "See the answer sheet" instead of "Not answered"; "Student uploading" in the queue.
  - **"Take a photo":** the in-page camera on computers (`CameraCapture`, getUserMedia; Permissions-Policy `camera=(self)`), the native camera on phones.
  - **Modal:** now has role="dialog", aria-modal and a name.
  - **Settings and editor:** default 5 and new wording; the model-answer hint no longer mentions AI.
- **Tests:**
  - `supabase/tests/answer_sheet_flow.sql` and `tests/answer-sheet-flow.test.jsx` replace the written-answers tests;
  - `tests/security.test.jsx` now expects `camera=(self)`.



- **Migration `20261121090000_admin_written_answers_fixes.sql`** (needs 20261120090000; NOT applied).
  - Rollback: `scripts/rollback_20261121090000_admin_written_answers_fixes.sql` (tested). Trial: `docs/trial_run_20261121090000.sql`. Tests: `supabase/tests/written_answers_fixes.sql`.
  - Generated from the earlier files: every replaced function is a verbatim copy with edits marked `-- 20261121090000`.
  - **Model answer before marking:** `adm_report_with_images` (every student report) blanks `correct_answer` / `explanation` of written questions until the marks are published, and sets `model_answer_pending`.
  - **No removing after submitting:** `student_remove_answer_upload` only works while the test is open. `answer_uploads.removed_at`: removed files are kept and marked, not deleted.
  - **History for the teacher:** `grading_get_attempt` returns `removed_uploads` and `after_submission` per file.
  - **Upload time per test:** `quiz_admin.answer_upload_minutes` (default 15, 0..120), saved as `answerUploadMinutes` through `adm_apply_test_fields`, returned by `adm_test_json` and used by `adm_answer_upload_window`.
    - The rule: N minutes after the student submits (after the deadline while still open); 0 = only during the test.
    - `student_list_answer_uploads` adds `grace_minutes`, `can_remove` and `submitted_at`.
- **Frontend:**
  - "View" previews in the page (`AnswerPreview`: photo as an image, PDF from a blob: URL in a frame), so there's no new tab. While a preview is open, only window_blur is ignored (`useProctor.pause(ms, types)`); tab switches and leaving full screen still count.
  - Remove only while the test is open.
  - **Report:** "Add your answer sheets" states the test's rule, counts down and closes by itself; written questions say the model answer comes after marking.
  - **Marking screen:** the rule, an "After submitting" badge with each file's time, and a "Removed by the student" history.
  - **Upload time field:** in the test edit form and the wizard.
  - vercel.json report-only CSP: `frame-src` adds `blob:`.
- **Tests:** `tests/written-answers-fixes.test.jsx` (9).
- **Notes:** duplicating a test doesn't copy the upload time (the copy gets 15). The QA's 01:17 vs 01:21 came from two different attempts: both screens read the same server time.

 (HttpOnly-cookie sessions, server-rendered public pages)

Decisions (asked 21 Nov):
- every Supabase call goes through our own Vercel functions;
- server HTML for the public pages only;
- behind a switch (`VITE_AUTH_MODE=cookie`).

- **Vercel functions** (3; Hobby allows 12):
  - `api/auth.js`: `/api/auth/<action>` for login, signup, logout, session, recover, user, oauth and callback. Tokens are only ever in HttpOnly, SameSite=Lax, Secure cookies scoped to `/api` (`ul_at`, `ul_rt`, plus `ul_pkce` for Google and email links).
  - `api/sb.js`: `/api/sb/<rest|functions|storage>/v1/...` forwards to Supabase with the anon key and the user's token from the cookie, refreshes it when it has expired, and answers `x-ul-session: expired` when it's gone.
  - `api/page.js` (+ `api/_lib/pages.js`): `/`, `/test-series` and `/test-series/:id` are server-rendered (content, title / description / Open Graph / canonical / JSON-LD) into the SPA shell; CDN cache 5 minutes (QA audit WEB-03).
- **Security:**
  - POSTs need the `x-ul-client: web` header and a same-site Origin;
  - the proxy refuses `auth/v1` and ignores any Authorization the browser sends;
  - post-login redirects are same-site paths only;
  - with `SUPABASE_SECRET_KEY` (new-style `sb_secret_`), Auth requests carry the user's IP in `sb-forwarded-for`, so Supabase's per-IP limits stay per user;
  - a legacy service_role key is never used.
- **Build:** `npm run build` runs `vite build`, then `scripts/postbuild-shell.mjs` (`dist/index.html` becomes `dist/app.html`, so "/" can reach the page function). vercel.json rewrites the auth, proxy and page routes, and everything else (except /api) to `/app.html`.
- **Frontend:**
  - `src/services/cookieAuth.js` stands in for `supabase.auth` (same methods and events, no tokens);
  - `supabaseClient.js` uses it when `VITE_AUTH_MODE=cookie`, otherwise the old localStorage session;
  - `vite.config.js` runs `/api/auth` and `/api/sb` in `npm run dev`;
  - the login page shows "Your email is confirmed" for a link opened on another device.
- **Tests:** `tests/server-layer.test.js` (27). The vercel.json / index.html tests are updated.
- **To switch on** (in order):
  1. Supabase, Auth → URL configuration: add `https://<site>/api/auth/callback**` to Redirect URLs.
  2. Supabase, API keys: create a new **secret** key, and set it in Vercel as `SUPABASE_SECRET_KEY` (server only, no VITE_ prefix).
  3. Enable `security_sb_forwarded_for_enabled` through the Management API.
  4. Vercel: set `VITE_AUTH_MODE=cookie` (and optionally `PUBLIC_SITE_URL`) and redeploy. A Vite variable is fixed at build time, so switching back also needs a redeploy.
  5. Test on a preview first: email + Google sign-in, sign-up confirmation, password reset, uploads, Edge Functions. On protected previews, enable "Protection Bypass for Automation" (`VERCEL_AUTOMATION_BYPASS_SECRET`) so `api/page.js` can read `/app.html`.
- **Open items:**
  - everyone signs in again once after the switch (old localStorage sessions aren't carried over);
  - remove the localStorage path once cookie mode is proven;
  - tighten the CSP `connect-src` afterwards: the browser only needs Supabase directly for signed uploads and the public settings / catalogue calls.

## 2026-11-20: written answers, typed or uploaded, marked by the teacher (client request)

Decisions (asked 20 Nov):
- teacher-only marking (the AI evaluation is switched off: `AI_EVALUATION_ENABLED = false`; do NOT deploy `evaluate-subjective`);
- uploads per written question, up to 5 files of 10 MB;
- uploads open during the test and for 15 minutes after it ends;
- the series educator and admins mark.

- **Migration `20261120090000_admin_written_answers.sql`** (needs 20261115090000; NOT applied).
  - Rollback: `scripts/rollback_20261120090000_admin_written_answers.sql` (tested; it leaves the bucket and published marks).
  - Trial: `docs/trial_run_20261120090000.sql`. Tests: `supabase/tests/written_answers.sql` (51 checks).
  - **Storage:** private bucket `answer-uploads` (10 MB; JPEG / PNG / WebP / PDF). No storage policies.
  - **Tables (ours; RLS on, no grants):** `answer_uploads`, `answer_upload_requests` (60 an hour), `written_answer_grades`, `written_evaluations`.
  - **Student RPCs:** `student_answer_upload_slot`, `student_register_answer_upload` (it checks the path shape and that the storage object exists), `student_remove_answer_upload`, `student_list_answer_uploads`.
  - **Grader RPCs** (`adm_can_manage_series`): `grading_list_attempts`, `grading_get_attempt`, `grading_save`.
    - Draft or publish. Publishing waits for the upload window, needs every answered question marked, then updates quiz_answers, quiz_attempts and the report (`teacher_evaluation` per question, `report.teacher`) and notifies the student (`assessment_result`, a link to the report).
    - Educators see a candidate code; admins also see the name.
  - `adm_answer_upload_access`: the student who uploaded the file, or a grader.
  - **Trigger** `attempt_reports_written_answers` (BEFORE INSERT on our `attempt_reports`): an upload-only answer becomes 'pending', not 'skipped'. A report without uploads is unchanged.
  - **Fixed** a 15 Nov leftover: `adm_series_content_problem` refused written questions when an educator submitted a series for approval.
- **New Edge Function `answer-uploads`** (`verify_jwt = true`, NOT deployed): `upload` gives a signed upload URL, `view` a 10-minute signed URL. Every check runs as the caller.
- **Frontend:**
  - **Test runner:** "Type answer" / "Upload answer sheet" on written questions (`AnswerUploader`: camera or files, resize to 2000 px, progress, view, remove). Uploads count as answered. Proctoring pauses while the picker is open (`useProctor` `pause` / `resume`), and a "Return to full screen" prompt follows.
  - **Report:** "Add your answer sheets" during the 15 minutes, the teacher's overall and per-question feedback, and the uploaded sheets.
  - **Marking:** `src/components/grading` (GradingQueue, GradingWorkspace) at `/teacher/evaluate` (new nav item "Evaluate") and `/admin/evaluations` (sidebar "Evaluate Answers").
- **Tests:** `tests/written-answers.test.jsx` (18). The AI report tests are updated: the AI isn't called.
- **Open items:**
  - deploy order: 20261111090000, 20261114090000, 20261115090000, 20261118090000, 20261120090000, then the `answer-uploads` function;
  - removed files stay in storage (Supabase blocks SQL deletes), so a cleanup job is a later item;
  - there's no AI reading of handwriting.

## 2026-11-19: independent tester's website and admin-portal audit (frontend only, no migration)

- **index.html:** real title, meta description, Open Graph / Twitter tags (absolute URLs use the vercel.app domain: change them when the custom domain is live), theme colour, a CSS loader inside #root, and a <noscript> message.
- **Indexing:** public/robots.txt disallows /admin, /teacher, /student, /regionalhead and /auth/. vercel.json sends X-Robots-Tag: noindex, nofollow for the portals. The usePageMeta hook (new) sets the title plus a robots noindex meta tag on the admin login, the admin layout and the 404 page.
- **Admin login:**
  - inline errors for an empty field or an invalid email (trimmed);
  - one generic message, "Invalid email or password.", also for a non-admin account;
  - network and other errors mapped by authErrorMessage;
  - one request at a time;
  - after 5 failed attempts, a 30-second pause (per tab; Supabase Auth's server rate limit stays the real protection);
  - a "session expired" notice and a return to the page the admin was on;
  - a signed-in admin opening /admin/login is sent to the dashboard.
- **AuthContext.sessionEnded** ("expired" / "user"): AdminLayout and ProtectedRoute pass it to the login pages. /login?expired=1 shows the notice.
- **Student / educator login:** the button stays enabled so an empty submit shows the inline errors, and there is a double-submit guard.
- **Other:**
  - footer: social icons without a URL are hidden;
  - html/body overflow-x: clip;
  - brand-logo.png resized from 715x1024 (605 KB) to 224x320 (127 KB).
- **Tests:** tests/qa-audit-nov19.test.jsx.

## 2026-11-18: QA batch (delete account, attempt limit, assigned tests, notification back link)

- **Migration `20261118090000_admin_qa_nov18.sql`** (needs 20261111090000; NOT applied). Rollback: `scripts/rollback_20261118090000_admin_qa_nov18.sql` (tested locally). Trial: `docs/trial_run_20261118090000.sql`. Tests: `supabase/tests/qa_nov18.sql`.
  - **Delete account without approval:** `account_deletion_requests.self_service` (new column, our table); `adm_account_delete_self(p_user, p_reason)`, **service role only**: records the deletion, closes a pending request, blocks the student or suspends the educator, ends sessions; refuses admins. `adm_account_deletion_json` returns `self_service`.
  - **Assigned number of tests:** `assignment_tests` (new, ours; FK to `quizzes` ON DELETE CASCADE, indexed; RLS on, no grants; backfilled from `test_assignments.test_id`); `adm_assignment_test_progress`, `adm_assignment_test_payload`; `educator_list_assignments` / `adm_educator_assignment_json` / `educator_start_assignment` replaced; new `educator_add_assignment_test`.
- **New Edge Function `delete-account`** (`verify_jwt = true`, NOT deployed): it re-checks the password with Supabase Auth (Google-only accounts: typed DELETE), calls `adm_account_delete_self`, then `auth.admin.deleteUser(id, true)` (soft delete; it falls back to a permanent ban).
- **Frontend:**
  - `DeleteAccountSection` now deletes directly, shows a confirmation and signs out. The admin Deletion Requests tab labels self-service rows "Deleted by user".
  - `AssignedWork`: "N tests to create · x created · y to go", a tests list, and "Add test k of N" (`utils/assignmentProgress.js`).
  - Notifications pass `state.from = "notifications"`, so the series page's back link returns to Notifications, with the scroll position restored.
- **Attempt limit (QA #2):** not reproduced. The wizard saves "Attempts allowed" into `quizzes.max_attempts`, and `student_start_attempt` refuses the attempt after the limit (end-to-end check in `qa_nov18.sql`: the 3rd attempt with limit 2 is refused). Needs QA's network response if it happens again.
- **Open items:**
  - Deploy order: push 20261111090000, then 20261114090000, 20261115090000 and 20261118090000. Then deploy `delete-account`.
  - Data erasure in the lead's tables (profiles and the rest) follows the retention policy; only Auth is soft-deleted.

## 2026-11-18: security audit

The full reports are in `security-audit/`.
**Assessment:** NOT READY until SEC-03 is verified (the lead's RLS on their
tables can't be seen from the repo; read-only queries are in
`security-audit/PENDING_ISSUES.md`).

### Fixed (verified)

- **SEC-01, stored XSS:** 17 raw-HTML renders plus the rich-text editor now go
  through `sanitizeRichHtml` (src/utils/richText.js); links keep only safe
  addresses.
- **SEC-02, headers:** `vercel.json` sets HSTS, nosniff, frame-deny,
  referrer, permissions, an enforced `frame-ancestors` CSP, and a full CSP in
  report-only mode.
- **SEC-06, Edge Functions:** constant-time secret comparison
  (`_shared/security.ts`).
- **SEC-07, CORS:** an optional `ALLOWED_ORIGINS` allow-list.
- **SEC-08, dependencies:** `npm audit fix` (follow-redirects, vite,
  source-map-js).

### New tests

- `supabase/tests/security_rbac_sweep.sql`: all 372 functions called as anon
  and as a student; RLS, grants and `search_path`.
- `supabase/tests/security_idor.sql`: 25 real-ID cross-user checks.
- `tests/security.test.jsx`: 21 tests.

### Checks

- `npm test`: 25 files, 327 tests.
- `npm run build` ✅.
- All SQL suites ✅, except `admin_rpcs.sql`, which already failed before the
  audit.

### Pending

- **Blockers until verified:** SEC-03, SEC-04 and SEC-05 (lead RLS, lead
  functions, Auth settings).
- **Deploy and config:** redeploy the Edge Functions and set
  `ALLOWED_ORIGINS`.
- **Dependencies:** dev-only vitest advisories, and the vite / picomatch build
  advisory.

## 2026-11-15: AI evaluation of written (subjective) answers

The lead asked for an OpenAI call in the background: the question and the
student's answer go in as context, and the report is generated by AI like the
MCQ one. Future scope: AI analysis for normal reports too.

### Flow

1. **Submit:** short, long and subjective answers stay "pending" in the stored
   report (`adm_finalize_attempt`, unchanged).
2. **Report page:** `useAiEvaluation` calls `evaluate-subjective` (idempotent).
   - The function claims the job as the student, answers 202, and in the
     background: `adm_ai_eval_context` (service role), then OpenAI (strict
     JSON schema), then `adm_ai_eval_complete` (service role).
   - The page polls `student_ai_eval_status` every 4 s, then reloads the
     report.
3. **Report:** a written answer is correct, partly correct or incorrect, with
   its marks, "Graded by AI" and its feedback (what was good, what to
   improve, points missed). An "AI evaluation of your written answers"
   section gives a summary, strengths, areas to improve and study tips. The
   score, pass / fail, breakdowns, rank and comparison are final.
4. **Failure:** "Try again", at most 3 tries per attempt. If the function isn't
   deployed or configured, the old "pending review" notice stays.

### Safety

- **No secrets in the browser:** the OpenAI key is only an Edge Function
  secret (`OPENAI_API_KEY`). Model answers and grades never pass through the
  browser: the context and save RPCs are service-role only.
- **Privacy:** no student name or email goes to OpenAI.
- **Prompt injection:** the student's answer is sent as data, and the prompt
  says to ignore instructions in it. Marks are clamped to 0..max on the server
  (in the function and again in SQL), and a blank answer gets 0.
- **Limits:** answers are cut at 6000 characters, at most 40 questions per
  call, 90 s timeout, `temperature` 0.2.
- Students can dispute a mark with the existing "Give feedback or report an
  issue".

### Authoring

- Subjective questions were "coming soon": `SUBJECTIVE_ENABLED` was false and
  the 20261027090000 server guard blocked them. They are now enabled.
- **Editor fields:** "Model answer" (required; stored as the question's answer
  and shown to students after the test when answers are shown) and "Marking
  guide (optional)" (`answer_instructions`, only the evaluator sees it).
- **CSV:** written rows need their model answer in the "correct" column.
- **Imports, the wizard and duplicate test** accept written questions.
- `mapQuestion` sets `kind` with `isWrittenType` (it used the "blocked" flag).

### Migration `20261115090000_student_ai_evaluation.sql` (not applied)

- **New:**
  - `ai_attempt_evaluations` (ours, RLS on, no grants);
  - `student_ai_eval_request` and `student_ai_eval_status` (authenticated);
  - `adm_ai_eval_context`, `adm_ai_eval_complete` and `adm_ai_eval_fail`
    (service_role only);
  - `adm_ai_pending_question_ids` (internal).
- **Replaced (marked edits):** `adm_assert_question_type_allowed` (now
  allows written types), `adm_insert_questions_bulk`, `update_question`,
  `adm_copy_quiz` (the guard is gone), and `adm_report_bucket` ('partial'
  counts as graded, weighted by marks).
- **Lead tables:** writes `quiz_answers.points_earned` / `is_correct` and
  `quiz_attempts` score / max_score / percentage / passed, the same columns
  `adm_finalize_attempt` writes. No schema, RLS or policy change.
- **Rollback:** `scripts/rollback_20261115090000_student_ai_evaluation.sql`.
- **Trial:** `docs/trial_run_20261115090000.sql`.
- **SQL test:** `supabase/tests/student_ai_evaluation.sql` (30 checks,
  without OpenAI).
- `admin_block_subjective.sql` and `admin_fast_publish.sql` were updated:
  written questions are now allowed.

### Edge Function `supabase/functions/evaluate-subjective/` (not deployed)

- `index.ts` and `evaluate.ts` (pure: prompt, schema, clean-up).
- `config.toml`: `verify_jwt = true`.
- **Secrets:** `OPENAI_API_KEY` (required), `OPENAI_MODEL` (optional,
  default `gpt-4o-mini`).

### Checks

- `npm test`: 24 files, 306 tests (`tests/ai-evaluation.test.jsx` 16;
  `admin-question-types` and `wizard-csv` updated for the enabled types).
- `npm run build` ✅.
- PGlite: every SQL test ✅, except `admin_rpcs.sql`, which already failed
  before this change (it expects discount RPCs that don't exist). The trial
  ✅; the rollback ✅.
- Parser: 497 bodies, 0 errors. Hardening: 467 functions, 0 problems.
- **Not tested:** a live OpenAI call (needs the deployed function and its
  secret).

## 2026-11-14: QA reports of 13 Nov (marks on publish, assignment form, badge, details popup, CMS, notifications)

The Supabase CLI wouldn't start in this environment ("spawn UNKNOWN"), so
whether 20261111090000 is applied wasn't confirmed. It was left untouched,
and the new SQL is a new migration that requires it.

### Publishing with mismatched marks (two reports: 10 of 40, 16 of 10)

- **Server:** `adm_validate_quiz_for_publish` (`set_test_status`) and
  `adm_series_publish_problem` (wizard publish, educator series approval)
  refuse a test whose questions' marks differ from its planned total, for
  example "the questions add up to 10 marks but the test's total is 40".
  Tests without a planned total are unchanged.
- **Frontend:** `validateTestForPublish` has the same rule (`marksMismatch`).
  Test Detail's card says "N marks still to add" or "N marks over the total".
  A test already published with a mismatch gets a red "Marks don't match the
  total" notice; it isn't unpublished automatically.
- **Existing test fixtures updated:** the educator flow and series SQL tests
  gave their assignments a total that matches their questions.

### Assignment form: scroll to the first problem

- `validateAssignmentForm` (`data/assignmentForm.js`) returns
  `{field, message}`. Each field shows its own message and is marked
  `aria-invalid`.
- On a failed Create or Save, the drawer scrolls to the first one and focuses
  it (`utils/scrollToFirstInvalid.js`, shared). Messages clear as fields
  are fixed, and typed values stay.
- The Edit Test drawer uses the same helper.

### Number of tests vs educators

- New Assignment has a "Who builds each test" list: Test 1 → ASHIKA,
  Test 2 → Ravi. By default the tests are spread one per selected educator;
  the admin can change them. A summary shows each educator's tests,
  questions and marks.
- More educators than tests is an error on the allocation. One educator with
  several tests is allowed and stated ("One educator builds all 2 tests").
- `create_assignments` takes `allocation`: one assignment per educator with
  their share of tests, questions and marks.

### Assign Educators badge

- **Count:** `get_admin_nav` counts open assignments (assigned, in progress,
  submitted, under review, revision requested) over `adm_assignment_rows()`,
  the rows the list shows.
- **Freshness:** the sidebar loaded the badges once at sign-in. It now
  refreshes on "assignments" / "educators" / "moderation" changes (the
  assignment and moderation APIs announce writes), on focus and every minute.
- **Tooltip:** each badge says what it counts.

### Assignment details popup wouldn't close

- **Cause:** a regression from 2026-11-11. `buildDetailAssignment` ignored a
  null id, so the cached detail response kept the popup open after X.
- **Fix:** a null id now means closed, and Escape also closes it.

### "The assign pop up should be in the educator side"

- **Before:** the admin's details popup listed the educator's messages ("New
  test assignment…", "mock, not delivered"); educators never saw them.
- **Admin:** that section is removed, and the "(mock)" wording is gone.
- **Educator:** the new RPCs `educator_list_assignment_notifications`,
  `educator_mark_assignment_notification_read` and
  `educator_mark_all_assignment_notifications_read` feed a popup for the
  newest unread message ("View assignment" / Dismiss, both mark it read) and
  an unread count on "Assigned".

### Same popup at every login

The student "your report was resolved" popup only hid itself for the browser
session. Dismissing it (X or "All notifications") now marks it read on the
server, so it doesn't come back; it stays listed in Notifications. The
educator popup works the same way.

### Content Moderation

- **Note styling:** the note to the student is green only once resolved;
  "still in review" is amber and dismissed is grey (`noteStyle`).
- **Actions:** they depend on the status (`actionsFor`). New: in review,
  resolve, dismiss. In review: resolve, dismiss. Resolved or dismissed:
  only "Reopen (mark in review)".

### New migration `20261114090000_admin_qa_nov14.sql` (not applied; needs 20261111090000)

- **Replaced (marked edits):** `adm_validate_quiz_for_publish`,
  `adm_series_publish_problem`, `get_admin_nav`, `create_assignments`.
- **New:** the 3 educator notification RPCs (verified educators, own rows).
- No lead table, schema, RLS or policy change.
- **Rollback:** `scripts/rollback_20261114090000_admin_qa_nov14.sql`.
- **Trial:** `docs/trial_run_20261114090000.sql`.
- **SQL test:** `supabase/tests/qa_nov14.sql`.

### Checks

- `npm test`: 23 files, 289 tests (`tests/qa-nov14.test.jsx` 19; the
  details-close test fails without the fix).
- `npm run build` ✅.
- PGlite: all migrations, then every SQL test ✅, except `admin_rpcs.sql`,
  which already failed before this change (it expects discount RPCs that
  don't exist). The trial on the 20261111 schema ✅; the rollback ✅.
- Parser: 485 bodies, 0 errors. Hardening: 456 functions, 0 problems.

## 2026-11-11: QA reports #15-#26 (02 Nov): blocking, test edit, marks, assignments, delete account

Live state checked first (`migration list`, `functions list`): every migration up
to 20261107090000 is applied and `set-user-ban` is deployed (since about 4
Nov). The 02 Nov reports predate both.

### Blocked student (#15, #16, #26)

- **Already live:** the SQL block (20261102090000) and the Auth ban
  (`set-user-ban`, called by Student Management after `block_student`).
- **Gap 1, open sessions:** the student portal re-checked only on load and
  focus, so a student sitting on the dashboard kept seeing it.
  `useAccountStatus` now also checks on `visibilitychange` and every 30 s
  while the tab is visible.
- **Gap 2, login:** the password login refused a blocked student only through
  the Auth ban. `refuseBlockedStudent` (authApi, called by Login after
  `ensureProfile`) reads `student_get_account_status`. A blocked student is
  signed out again and shown "This account has been blocked. Contact the
  administrator…". A failed check never locks anyone out.

### Edit test drawer (#17, #18, #20)

- **#17, buttons:** editing an existing test now has one "Save changes"
  button. No status is sent, so a published test stays published. Publish and
  Unpublish are the row actions. ("Save as Draft" used to unpublish a
  published test.)
- **#18, edits not saved:**
  - The saved total (`quiz_admin.total_marks_planned`) was hidden: the
    read-back's `total_marks` is the questions' sum.
  - The schedule came back as UTC ISO, which `datetime-local` can't show,
    so it looked blank.
  - Now `src/utils/datetimeLocal.js` converts both ways, and the schedule
    is sent as ISO, so the moment picked is the one stored.
  - Save errors (for example passing > total) show in the drawer.
- **#20, marks:**
  - `educator_start_assignment` already stored the assignment's total as
    the test's planned total.
  - `mapTest.totalMarks` is now that planned total (else the questions'
    sum), with a new `questionMarks`.
  - The drawer shows "Questions so far add up to 3 of 15 marks: 12 still to
    add" (warn, don't block: decision 2).
  - Test Detail's "Marks allocated" card now compares the right numbers.
- **#19, toast contrast:** already fixed by P1 (shared toast,
  `tests/shared-ui.test.jsx`); every page uses it.

### Assignments (#22-#25)

- **#22, cancelled assignments:** the row menu already offered only View
  Details for closed assignments (guard added 2026-11-03), and the server
  refuses edits. Now covered by tests.
- **#23, Number of Tests showed 1 instead of 5:**
  - `test_count`, `grade`, `exam` and `audience` were never stored.
    The new migration adds them to `test_assignments` (ours); the create
    and update RPCs write them, and the list and detail RPCs return them.
  - The edit form also didn't wait for the save: success showed before the
    save ran. It now awaits, and shows errors in the form.
- **#24, blank View Details:** the modal read
  `detailAssignment.history.slice()`, but `history` sits next to the
  assignment in the response, so it was always undefined and crashed.
  `buildDetailAssignment` merges the two safely. History rows carry the
  actor's name (`by`).
- **#25, sort:** "Recently assigned" sorts by `created_at` desc (it was the
  date-only `assigned_date`, then code), whatever the status.

### Delete account (#21): the request flow (decision 3, P9)

- **Student Account and educator Profile:** a "Delete account" section. The
  dialog explains the consequences, asks for the password again (Google-only
  accounts type DELETE) and an optional reason. A pending request can be
  withdrawn.
- **Admin, Help Desk > Deletion Requests:** list, search and status filter.
  "Approve and block" blocks a student (`block_student`) or suspends an
  educator (a system write through `adm_set_educator_state`), then calls
  `set-user-ban` (warning with Retry on failure). Reject notifies the user.
- **Data deletion** stays a manual step.

### Series description for buyers (follow-up, same day)

- **Cause:** the wizard's "About this series" is a rich-text box, so
  `test_series.description` holds HTML. The student detail page and the cards
  printed it as plain text, so buyers saw raw tags and `&nbsp;`.
- **Fix (frontend, works for every existing series):**
  - `src/utils/richText.js` (`sanitizeRichHtml`, `richTextToPlain`) and
    `components/common/RichTextBlock.jsx`.
  - The series page has an "About this series" section: the formatted
    description (safe allow-list), plus "Who it's for" and "Syllabus". The
    header shows a 2-line plain summary.
  - The cards, search and the admin quick-edit form show plain text.
- **Migration:** "Who it's for" and "Syllabus" were collected by the wizard
  but never sent to students. `adm_series_card` now returns `who_for` and
  `syllabus` (added to 20261111090000). Until it is applied, the section
  shows just the description.

### New migration `20261111090000_admin_qa_nov11.sql` (not applied)

- **Assignments:** the four columns on `test_assignments` (ours).
- **Replaced (marked edits):** `create_assignments`,
  `update_assignment_requirements`, `list_assignments`,
  `get_assignment_detail`, `adm_test_json` (adds `total_marks_planned` and
  `marks_sum`; `total_marks` unchanged), `adm_series_card` (adds `who_for` and
  `syllabus`).
- **New table** `account_deletion_requests` (RLS on, no policies, no grants;
  one pending request per user).
- **New RPCs:** `account_request_deletion`, `account_get_deletion_request`,
  `account_cancel_deletion_request` (authenticated, own row);
  `list_account_deletion_requests` and `resolve_account_deletion_request`
  (admin).
- **Lead:** `notifications` insert on reject (category `system`). No lead
  schema, RLS or policy change.
- **Rollback:** `scripts/rollback_20261111090000_admin_qa_nov11.sql`
  (restores the five functions verbatim).
- **Trial:** `docs/trial_run_20261111090000.sql`.
- **SQL test:** `supabase/tests/qa_nov11.sql` (30 checks).

### Checks

- `npm test`: 22 files, 270 tests (`tests/qa-nov11.test.jsx` 22).
- `npm run build` ✅.
- PGlite: all migrations plus `qa_nov11.sql` ✅; the trial on the 20261107
  schema ✅; the rollback, then `educator_series.sql` ✅.
- Parser: 477 bodies, 0 errors. Hardening: 449 functions, 0 problems.

### Apply

Only 20261111090000 is pending. Run its trial in the SQL editor, take a
backup, then `migration list`, `db push --dry-run`, `db push` (needs
"approved:"). No new Edge Function. The frontend works before the push:
- the blocking fixes, the edit drawer, the schedule and the details modal
  work fully;
- the planned total, test count and delete account need the migration (the
  delete-account section quietly shows nothing until then).

## 2026-11-08: QA reports of 07-08 Nov (onboarding school/grade, educator sidebar), frontend only

### School and grade from onboarding missing on the Account page

- **Cause:** the onboarding wizard pre-fills from the saved profile.
  - When that response arrived after the student had started typing, it
    overwrote grade, school, city, age and phone with "" (an empty profile on
    a new account).
  - "Finish" validated only the last step (interests), so the blanked values
    were saved.
- **Fix** (`StudentOnboarding.jsx`):
  - `prefillForm` fills only fields the student hasn't typed;
  - `firstInvalidStep` checks every step on Finish and jumps back to the
    first invalid one;
  - after saving, the wizard reads the profile back and shows an error
    unless grade, school and city match (`savedMatches`).
- **Unchanged:** the Account page reads the same rows.
- **No database change.**

### Educator sidebar stuck on Profile

- **Cause:** a regression from 2026-11-07. The `useProfileCompletion`
  redirect to `/teacher/profile?complete=1` was only hidden while on
  `/teacher/profile` and never cleared, so every sidebar link bounced back to
  Profile for an educator with missing details.
- **Fix:** the redirect is one-shot. It clears as soon as the educator is on
  the profile page.

### Checks

- `npm test`: 21 files, 248 tests (`tests/qa-nov08.test.jsx` 6; both sidebar
  tests fail without the fix).
- `npm run build` ✅.

## 2026-11-07: QA reports of 02-07 Nov (freeze, login copy, onboarding, tracker creator, resolution notice, CSV alert)

### Admin freeze between modules (P8 item 1, #2)

- **Cause:** `ManageDiscounts.jsx` (the default tab of Discount Management, in
  the Management section) passed an inline arrow to `useRpc`. Every render
  made a new request function, so `useRpc` refetched, the response rendered
  again, and the page sent requests without end. Leaving the page left
  hundreds of requests queued, so the next page (Reports Builder, Callback
  Requests) never loaded. In the test it blocked the JS thread outright.
- **Fix:** the request is a `useCallback` on (debounced search, status,
  page). `useRpc` refetches only when they change, and the pager no longer
  calls `refetch` by hand. Every other `useRpc` call site was checked, and
  all are stable.
- **Test:** `tests/admin-navigation.test.jsx` mounts the real `AdminLayout` with
  every admin route and clicks the sidebar through 7 module pairs. It checks
  that each page renders and nothing fetches again by itself. Before the fix
  the Discount Management pair hung the test run.

### Login copy for an unknown email

`authErrorMessage` maps "Invalid login credentials" to
`INVALID_CREDENTIALS_MESSAGE`: "Unable to sign in. Please check your
credentials or create a new account if you're new to Universal Learning."
- It is the same message for a wrong password and an unknown email.
- "Create a free account" stays above the form.

### CSV import alert despite valid rows

- **Cause:** the Source step error "Import at least one valid row…" showed
  while valid rows were validated but not imported yet, because
  `st.tests` stays empty until "Import N valid rows" is clicked.
- **Fix:**
  - `CsvImporter` reports the number of pending valid rows
    (`onPendingChange`).
  - In that state the wizard shows a neutral note: "4 valid rows ready.
    Click "Import 4 valid rows" above…" (`csvPendingMessage`).
  - The old message shows only when there is nothing valid to import.
- **Applies to:** the admin and teacher wizards (same component).

### Tracker creator for admin-created series

- **Change:** the Educators cell shows "Admin" with the Creator badge for
  `origin = 'admin'`, and `Created by Admin` in the detail modal. The full
  name is in the tooltip.
- **Data:** `adm_series_tracker_rows_ext` (20261104090000, not applied yet)
  already returns the origin.
- **Rows without an origin** (before that migration) never guess: they show
  "—" as before.
- **Frontend only.**

### Automatic onboarding after login (students and educators)

- **Students:**
  - `useOnboardingGate` in `StudentLayout` checks the profile once per
    browser session, however the student signed in (email, Google,
    callback).
  - Missing mandatory details (name, grade, school, city, phone; from
    `profiles` + `student_profiles`) send the student to
    `/student/onboarding?redirect=<where they were going>`.
  - The status comes from the saved profile, so it persists. "Skip for now"
    now lasts only for the session (sessionStorage), where before it was
    permanent (localStorage).
  - `needsGoogleOnboarding` (AuthCallback) now uses the same rule; there's
    no more "new Google account only" condition.
  - A failed check never blocks the portal.
- **Educators:**
  - `draft` already redirected to `/teacher/onboarding` (unchanged).
  - New: an approved educator whose editable profile fields fail the
    onboarding rules (phone, location, qualifications, experience, subjects,
    languages, bio) is sent once per session to
    `/teacher/profile?complete=1` (`useProfileCompletion`). The page lists
    what is missing and returns to the dashboard once complete.
  - The portal renders while the check runs. Documents are not part of this
    check, because the profile page can't upload them.

### Student notification after a resolved report

- **Cause:** `set_moderation_status` already wrote a lead `notifications` row
  on resolve, but the student portal never read the table: its Notifications
  page was sample data, and the route showed "Coming soon".
- **New migration `20261107090000_student_notifications.sql`** (not applied):
  - `student_list_notifications(p_unread_only, p_limit)` returns
    `{rows, unread}`;
  - `student_mark_notification_read(uuid)`;
  - `student_mark_all_notifications_read()`;
  - all three are SECURITY DEFINER, act only on the caller's own rows,
    refuse a blocked student (`adm_student_uid`), and return
    `action_url` only for `/student/` paths.
  - Preflight: the names are free, `adm_student_uid` exists, and the
    notifications columns exist.
  - Lead table: select and update of `is_read` / `read_at` on own rows
    only. No schema, RLS or policy change.
  - Rollback: `scripts/rollback_20261107090000_student_notifications.sql`.
  - Trial: `docs/trial_run_20261107090000.sql`.
  - SQL test: `supabase/tests/student_notifications.sql` (19 checks, end to
    end: report, resolve, inbox, read, other student, blocked).
- **Frontend:**
  - `notificationsApi` and `useStudentNotifications` (loads on mount,
    every 60 s, on focus, and on dataSync `student-notifications`);
  - the bell in the student navbar with an unread badge;
  - a `ResolutionNotice` popup on any student page for the newest unread
    resolution. "View test" marks it read and opens the series; hiding it
    keeps it unread for the session;
  - a real `/student/notifications` page (open, mark read, mark all read).

### Checks

- `npm test`: 19 files, 242 tests (`qa-nov07.test.jsx` 16,
  `admin-navigation.test.jsx` 7).
- `npm run build` ✅.
- PGlite: all migrations plus `student_notifications.sql` ✅, and the trial on
  the pre-migration schema ✅.
- Parser: 464 bodies, 0 errors. Hardening: 437 functions, 0 problems.
- No ESLint config in the repo, so there are no lint results.

### Apply order (unchanged gate, needs "approved:")

20261029100000, 20261029110000, 20261101090000, 20261102090000,
20261104090000, then **20261107090000**. Run its trial first.

## 2026-11-04: QA triage P8 items 2 and 3, the teacher wizard route and CSV import (frontend only)

The #11 console error wasn't provided. Item 1 (the freeze) was skipped as
asked; the cause below isn't related to it.

### Cause

- **CSV import (both portals):** `validateCsvRows` (`data/testSeriesWizard.js`)
  returned the built question under the key `question`, overwriting the row's
  `question` text column.
  - **Valid rows:** as soon as one row was valid, the preview rendered
    `{r.question}` (an object) in `TestSeriesWizardParts.jsx:286`, and React
    threw "Objects are not valid as a React child".
  - **Blank page:** with no error boundary before P1, that blanked the page,
    including on `/teacher/test-series/new` (the CSV start).
  - **Invalid rows:** the text became `null`, so the preview read "(empty)"
    and the Fix editor lost it.
  - **Fix editor:** its Type select still offered the legacy
    "objective / subjective".
  - **Why tests missed it:** the existing tests asserted the overwritten
    shape.
- **`/teacher/test-series/new`:** the route mounts and works for an approved
  educator (route-level test). The only crash found in the wizard is the CSV
  one above. If the browser console shows a different error, send it.

### Fix

- **Validator:** returns the built question as `parsed`; `question` stays the
  row text.
- **`CsvImporter`:**
  - imports `r.parsed`;
  - the preview shows the text;
  - non-CSV and >2 MB files are refused with a message;
  - a `FileReader` error shows a message;
  - the Fix editor's Type select lists the real question types (subjective
    ones disabled, "coming soon") with the row's type normalized.
  - Unchanged: the template download, quoting-aware parsing, per-row
    reasons, Coming soon for subjective rows, and importing only valid
    rows.
- **Error boundary:** the P1 boundary wraps the teacher and admin outlets, so
  any remaining render error shows a panel inside the portal.

### Checks

- **`tests/wizard-csv.test.jsx` (10):**
  - parsing (commas, escaped quotes, CRLF, BOM);
  - per-row reasons and Coming soon;
  - the template is valid;
  - the importer (preview, import only the valid rows, the rest stay; Fix
    keeps the text and a fixed row becomes valid; the file picker accepts
    `.csv` and refuses others; the template download);
  - `/teacher/test-series/new` for an approved educator, and the admin
    wizard, both doing a CSV start and import;
  - a crashing page shows the error panel inside the teacher portal.
- **`tests/admin-question-types.test.jsx`:** updated to `parsed`, and checks
  the text stays.
- **Totals:** `npm test` 219/219, build ✅.

## 2026-11-04: QA triage P3, P7, P4 item 5, P5 a/d/e (written, nothing applied)

The Network / Console captures for #4 and #14 weren't provided; each cause
below was found in the code and is covered by a test.

### Causes

- **#4 Activate after Deactivate:**
  - In `EducatorProfile.jsx:263` and `:616`, "Activate" called
    `updateEducator(...)` from the old mock store, which isn't even imported:
    a `ReferenceError` on click, and the RPC was never called.
  - In the list (`EducatorVerification.jsx:410`), Activate appeared only for
    suspended educators, so a deactivated one got "Suspend".
  - The server always allowed inactive → active.
- **#3 Active next to Rejected:** the header showed the account badge and the
  verification badge side by side (`EducatorProfile.jsx:248-249`), and
  Deactivate / Suspend depended only on the account status
  (`:260-266`), never on the review state. There was no single action
  matrix.
- **#14 wrong enrolled series:**
  - `UserManagement.jsx:433` showed `seriesNameFor(student.id, i)`, a made-up
    title hashed from the student id (the `SERIES_NAMES` sample list), instead
    of the real title.
  - `studentsApi.mapStudent` merged the lead's course enrolments into the
    "Enrolled Test Series" list.
  - Server side, `get_student_detail` also listed revoked enrolments, with
    progress always 0.
- **#6 tracker:** `adm_series_tracker_rows`
  (`20261025110800_admin_rpc_tracker.sql`) built Educators only from
  assignments and never read `origin` / `created_by`, so an educator's
  independent series showed no educator and "No Assignments Yet".
- **#1 "Not ready" on a published test:**
  - `validateTestForPublish` (`testSeriesMock.js:449`) kept the old mock's
    rules (a scheduled date/time, total and passing marks > 0); the server
    only needs questions with correct answers.
  - `TestDetail.jsx:268` showed the banner even when published.
- **P5 d stale status across portals:** no test series list uses the
  `useRpc` cache; the open views simply never refetched after a write in
  another view, tab or portal.
- **P5 e rejected series:** `TestDetail.jsx:252-256` showed a test-level
  "Submit for approval" next to the series-level "Resubmit" in
  `SeriesReviewBanner`. Question errors went to the old blank toast (#9),
  fixed in P1.

### Fix

- **`20261104090000_admin_qa_fixes.sql`** (generated by `gen_qa_fixes.cjs`,
  one preflight; requires 20261102090000):
  - **P3:**
    - `adm_educator_actions` (the matrix) and `adm_educator_action_for`;
    - `adm_set_educator_state` enforces the matrix for admin writes; a reject
      sets the account inactive, and leaving "rejected" reactivates it;
    - "rejected" wins over "inactive" in `adm_educator_effective_state`, and
      in the inline copies in `list_educators` and `get_educator_stats`
      (including the "suspended" filter);
    - `actions` are added to the list rows and the detail (plus
      `effective_state`);
    - the idempotent `adm_backfill_rejected_inactive()` runs once.
  - **P7:** `get_student_detail` returns the student's active
    `admin_series_enrollments` with `tests_total`, `tests_done`, `progress`,
    `best_score` and `attempts`.
  - **P4.5:** `adm_series_tracker_rows_ext()` adds `origin`, `creator_id`,
    `creator_name` and "Independent"; `list_series_tracker` and
    `get_series_tracker_detail` use it, and the educator filter matches the
    creator.
  - **Rollback:** `scripts/rollback_20261104090000_admin_qa_fixes.sql`. It
    keeps the backfill; the revert SQL is in its header.
  - **Trial:** `docs/trial_run_20261104090000.sql`.
- **Frontend:**
  - **P3:**
    - `statusMaps.js`: `EDUCATOR_ACTIONS`, `educatorActions()` and
      `educatorDisplay()` (one primary badge, plus the account badge only
      when approved);
    - `educatorsApi.perform` / `performAndSync`;
    - the profile header, review panel, account tab and the list row menu
      show only the server's actions, with a toast and refetch each time.
  - **P7:** the real titles, enrolled date, tests done, attempts and best
    score; courses kept separate.
  - **P4.5:** the tracker's Educators cell shows the creator with a
    "Creator" badge, plus the Independent status and filter.
  - **P5 a / e:**
    - readiness keeps only the real rules, and is shown only for
      unpublished tests;
    - no test-level submit for an educator's own series (the banner
      handles it);
    - Add Question is disabled, with a reason, while the series awaits
      approval.
  - **P5 d:**
    - `src/services/dataSync.js` provides `notifyChanged` and
      `useRefetchOnChange`, through a window event, `BroadcastChannel` and
      focus;
    - `testSeriesApi` announces every successful write;
    - the test series list and detail, the test page, approvals, the
      tracker and the teacher list refetch;
    - `useRpc` drops the cached entries for a changed topic.
- **Tests:**
  - **`educator_lifecycle_flow_editor.sql`:** now 41 steps. It adds:
    - the round trips reactivate → deactivate → activate → suspend →
      reactivate;
    - reject → reconsider → approve;
    - the matrix refusals (reject an approved educator; suspend a pending
      one; deactivate or approve a rejected one).
  - **`supabase/tests/admin_qa_fixes.sql`:** two students get different
    lists, a revoked enrolment is hidden, progress is real, and the tracker
    shows the creator, Independent and the filter.
  - **`educator_onboarding.sql`:** its approved → changes_requested step
    (now refused by the matrix) uses the system writer.
  - **`tests/qa-fixes.test.jsx` (12) and `tests/educator-state.test.jsx`
    (+2):** the fixtures carry `actions`.
- **Totals:** `npm test` 209/209, build ✅, all SQL tests pass, the flow is
  41/41, the rollback applies, parser 0 errors, hardening 0 problems, verify
  PASS (352 functions).

### Apply order

1. **Trial:** run `docs/trial_run_20261104090000.sql` in the SQL editor
   (rolled back).
2. **Push:** `supabase db push`, after the dry run, applies it after
   20261102090000.
3. **Check:** run `supabase/tests/educator_lifecycle_flow_editor.sql` in the
   SQL editor (expect PASS 41 of 41) and `scripts/admin_verify_push_editor.sql`.

## 2026-11-04: QA triage P2, blocking enforcement (written, nothing applied or deployed)

Bugs #15 / #16 / #26.

### Cause

Blocking was app-level only (D6). `block_student` set
`students.account_status = 'blocked'`, but:

- **Auth:** sign-in still succeeded.
- **RPCs:** only the write RPCs checked the block (`adm_student_writer_uid`).
  The read RPCs (dashboard, lists, series, intro, history, stats, report, my
  series, my feedback) took the caller from `adm_student_uid()`
  (`20261026100200_student_rpc_series.sql:56`), which never looked at it.

### Fix

- **`20261102090000_student_block_enforcement.sql`:**
  - **`adm_student_is_blocked(uuid)`:** new internal helper.
  - **`adm_student_uid()`:** refuses a blocked caller with SQLSTATE `UL403`,
    message and hint `account_blocked`, and a generic detail. All 15
    `student_*` RPCs go through it, so all of them refuse at once, existing
    tokens included.
  - **`student_get_account_status()`:** never refused for a block; returns
    `{blocked, status, reason_public}`, with a generic reason only.
  - **For `set-user-ban`:** `adm_user_ban_check(uuid)` and
    `adm_record_user_ban(...)`, both admin only (granted to authenticated
    and allow-listed in verify).
  - **`get_student_detail`:** adds `blocked_by`, `blocked_by_name` and
    `block_history` (the last 10 events).
  - **Rollback:** `scripts/rollback_20261102090000_student_block_enforcement.sql`.
  - **Trial:** `docs/trial_run_20261102090000.sql`.
- **Edge Function `set-user-ban`** (`verify_jwt = true`):
  - admin only;
  - `updateUserById(userId, {ban_duration: '876000h' | 'none'})`;
  - bans only an account already blocked in SQL, and lifts the ban only
    after the unblock;
  - never bans an admin, and refuses banning yourself;
  - audited.
  - **`revoke-user-sessions`:** its comments and note now describe how it
    coexists with the ban.
- **Frontend:**
  - **`src/services/accountBlock.js`:** detects `UL403` / `user_banned`, and
    broadcasts `ul:account-blocked` and `ul:access-denied`.
  - **Student RPC wrapper:** a blocked error becomes `code: account_blocked`,
    with the generic message.
  - **Admin / teacher wrapper:** the same, and a `42501` also broadcasts
    `access-denied`.
  - **Student layout:** `useAccountStatus` checks on load, on focus and on
    the event. A blocked student sees only `AccountBlockedScreen` (generic
    message, Log out, Check again); a network failure never locks anyone
    out.
  - **Login:** a banned account reads "This account has been blocked. Contact
    the administrator to restore access."
  - **Admin student page:**
    - block / unblock calls `set-user-ban` after the SQL action; a failure
      is a warning toast with Retry (`PageToast` now supports an action);
    - the detail shows the status, date, who, reason and history;
    - the list, stats and detail refetch.
  - **Educators:** the gate re-checks at once on `ul:account-blocked` or
    `ul:access-denied`, so a suspended or deactivated educator gets the
    full-page status screen mid-session.

### Checks

- **`supabase/tests/student_block.sql`:** all 15 RPCs refuse a blocked
  student with `UL403`; the status RPC still answers with a generic reason;
  another student is unaffected; the admin detail shows the block; the ban
  helpers are admin only; unblocking restores access; grants.
- **Other SQL tests:** all pass; the lifecycle flow is still 29/29.
- **Rollback:** applies, then `student_rpcs` passes.
- **`tests/student-block.test.jsx` (11):** validators and the ban decision,
  error mapping (student and admin wrappers, login), the blocked screen (on
  load, after any refused RPC, on focus), the ban call, and the educator gate
  re-check.
- **Totals:** `npm test` 195/195, build ✅, parser 0 errors, hardening 0
  problems, verify 14/14 PASS (348 functions).

### Apply order (each step needs "approved:")

1. **Trial:** run `docs/trial_run_20261102090000.sql` in the SQL editor
   (rolled back).
2. **Push:** `supabase migration list`, then `supabase db push --dry-run`,
   then `supabase db push`. The pending files apply in timestamp order:
   20261029100000, 20261029110000, 20261101090000, 20261102090000.
3. **Verify:** run `scripts/admin_verify_push_editor.sql` (expect all PASS).
4. **Deploy:** `npx supabase functions deploy set-user-ban --use-api`.

## 2026-11-03: QA triage P1, shared UI for every portal (frontend only)

QA bugs #1, #7, #9, #10, #12, #19, and the blank-screen part of #11 / #24.

### Causes

- **Blank popup (#1, #9, #19):** the toast markup used per-page classes.
  `.ul-set-toast` (used by the shared `TestDetail` / `TestSeriesDetail`, which
  the teacher portal hosts) was styled in `SettingsPermissions.css` with
  `background: var(--color-text-primary)`. Only the admin theme defines that
  variable, so in the teacher portal the toast was white text on a transparent
  background. The class was also below modal backdrops (`z-index` 95 vs
  1000) and had no close button. There were eight different toast classes,
  plus a Tailwind `ToastStack` for students.
- **Errors:** most pages did `setToast(error.message)`, so an error without a
  message showed an empty toast.
- **Menus (#7, #10):** four hand-rolled kebab menus. Two were absolutely
  positioned inside the scrolling table (clipped, or a scrollbar appeared
  instead); two used their own fixed positioning that opened only one way.
  Items didn't follow the row state: a published test offered Publish, a
  cancelled assignment offered Edit / Reassign (disabled) / Cancel.
- **Blank white screen:** only the student portal had an error boundary.
- **Logout (#12):** the admin, regional head and student layouts each had
  their own dialog; the teacher portal (sidebar, gate screens, onboarding,
  profile) logged out without asking.

### Fix

- **`src/styles/feedback.css`** (imported once in `src/main.jsx`): toast,
  row menu, logout dialog and error panel.
  - Colours are literal values, never portal theme variables.
  - Layers: menus 1300, logout dialog 1400, toasts 1500 (the highest page
    modal is 1200).
- **Toast:**
  - **`src/components/feedback/toastModel.js`:** the tones (success, error,
    warning, info), all AA or better. `toMessage` / `normalizeToast` take a
    string, an `Error`, a Supabase error or `{message, tone}`. An error is an
    error toast, an empty error reads "Something went wrong. Please try
    again.", and nothing ever shows `[object Object]`.
  - **`src/components/feedback/Toast.jsx`:** `PageToast` (`message`, `onDone`)
    and `ToastItem`, rendered into one viewport on `<body>`. Each toast has
    an icon and a close button and auto-dismisses (errors after 8 s, others
    4.5 s); errors use `role="alert"`.
  - **Pages:** every page's `{toast && <div className="ul-…-toast">}` is now
    `<PageToast/>` (26 render sites in 23 files: admin, teacher, regional
    head), and the student `ToastStack` uses the same toast.
  - **Errors passed as objects:** 35 calls `setToast(e.message)` became
    `setToast(e)`. Clear validation / readiness messages pass
    `{message, tone}`.
  - **Old CSS:** the per-page toast rules are removed from 8 stylesheets.
- **`src/components/common/RowActionsMenu.jsx`** (+ `menuPosition.js`, pure):
  - **Rendering:** a portal on `<body>` with fixed positioning that flips
    above / below and left / right, clamped to the viewport, and follows the
    trigger on scroll / resize.
  - **Closing:** an outside click, Escape (focus returns to the trigger),
    Tab, or picking an item.
  - **Keyboard and clicks:** Arrow keys, Home and End move between items;
    clicks never reach a clickable row.
  - **Items:** falsy items are skipped, so callers build them from the row
    state.
  - **Used by:**
    - **Test Series detail:** published → Unpublish; draft → Publish (unless
      the series awaits approval).
    - **Test Series list:** draft / scheduled → Publish; published →
      Unpublish.
    - **Assign Educators:** a completed / cancelled assignment shows only
      View Details.
    - **Also:** Regional Heads, and the discounts `RowMenu` (now a
      re-export), which Educator Verification uses.
  - **Cleanup:** Educator Verification's dead menu state is removed.
  - **Not affected:** the tracker and the teacher test list have no row
    menu.
- **`src/components/common/ErrorBoundary.jsx`:** shows "Something went wrong"
  with Reload and Go back, logs `[portal] render failure`, and resets when the
  route changes. It wraps the outlet (and so the lazy pages) of the admin,
  teacher, student, regional-head and public layouts, plus the whole app as a
  last resort. A failed lazy chunk gets its own message. It replaces
  `StudentErrorBoundary.jsx` (deleted).
- **`src/components/common/LogoutConfirm.jsx`:** `useLogoutConfirm(signOut)`
  gives a Cancel / Log out dialog, with Cancel focused and Escape cancelling.
  It is used by the admin sidebar, the regional-head sidebar, the student
  navbar, the landing header (desktop and mobile), the teacher sidebar and
  gate screens (`EducatorGate`), teacher onboarding and the teacher profile.

### Checks

- **`tests/shared-ui.test.jsx` (19):**
  - toast contrast (all tones ≥ 4.5:1, and the CSS matches the tokens);
  - message normalization;
  - `PageToast` (portal, close, auto-dismiss, error alert, never
    `[object Object]`);
  - `ToastStack`;
  - menu positioning (below / above / left / clamped / more room);
  - menu behaviour (outside the scroller, falsy items, keyboard, Escape,
    outside click, the row click not fired);
  - state-aware items on the Test Series detail page;
  - the error boundary (panel, logging, reset);
  - the logout dialog (cancel, Escape, confirm, the teacher sidebar).
- **Totals:** `npm test` 184/184, build ✅.
- **Lint:** the only new warning is a fast-refresh note on
  `LogoutConfirm.jsx` (it exports a hook next to the dialog).

### To verify in the browser (the triage gate before P2)

- **Toasts:** a success and an error toast in the educator portal (Test
  Series → a test → save, and a failing action) and in admin, with a modal
  open.
- **Menus:** the three-dot menu in the last row of a long table, and near
  the right edge on a narrow window.
- **Logout:** from each portal.

## 2026-11-01: content moderation "resolve again" bug, stable admin requests (frontend only)

### Cause (checked before changing anything)

Every call succeeded: the note reached `set_moderation_status`, the status
changed, and the list refetched without the item. That was reproduced with
the whole page against a fake RPC that behaves like 20261027100300. The page
just never showed that it had worked:

1. **Success message hidden:** the toast (`ContentModeration.jsx`, the
   `ul-set-toast` div) has `z-index: 95` (`SettingsPermissions.css`). The
   drawer's backdrop is `z-index: 1000` (`ContentModeration.css:506`), so the
   toast rendered under the dimmed overlay. The page didn't import
   `SettingsPermissions.css` at all, so the toast was only styled if another
   page had loaded it first.
2. **The drawer kept asking:** after success, `act` cleared the note and left
   the drawer open. The footer still said "Note to the student (required to
   resolve or dismiss)" and offered the other actions, even for a resolved
   item, so it looked unfinished.
3. **"Mark in review" wiped the typed note:** the following "Resolve" then
   failed the client check "Add a note for the student…".
4. **Smaller issues:**
   - the list and stats refetched only after the drawer's own refetch
     finished;
   - double clicks were guarded only by React state.

Ruled out:
- the note was not sent stale or empty;
- the statuses match what the RPC expects (`in_review` / `resolved` / `dismissed`);
- server errors were already shown;
- this page uses no `cacheKey`, so the useRpc cache isn't involved;
- no duplicate rows came from double submits.

No SQL change.

### Fix (`src/portals/admin/pages/ContentModeration.jsx`)

- **Resolve / dismiss:** the drawer closes, and `onChanged` refetches the list
  and the stats at once, so the item moves to Closed.
- **Success message:** it is visible, styled (the page imports
  `SettingsPermissions.css`) and drawn above the backdrop.
- **Mark in review:** the drawer stays open on the new status and keeps the
  note.
- **Closed items:** the drawer says "This item is resolved / dismissed.
  Nothing more is needed" instead of "required to resolve".
- **One request at a time:** a ref guard, with the buttons and the note box
  disabled while the request runs.
- **Errors:** the server's message is shown.

### Stable requests (no refetch on every render)

**Pages:** `CreateDiscount`, `DiscountAnalytics`, `FinancialAnalytics`,
`PaymentOversight`, `RegionalAnalytics`, `ReportsBuilder` and
`TransactionHistory`.

- **The bug:** each page passed an inline arrow to `useRpc`, so every render
  made a new request function, every response re-rendered, and the page
  fetched again forever.
- **The fix:** the requests are now `useCallback`s on their real inputs.
- **Duplicate refetches removed:** `ReportsBuilder` and `TransactionHistory`
  had manual "refetch when X changes" effects, which are now duplicates. They
  are removed: `TransactionHistory` debounces the search into
  `debouncedSearch`, and `ReportsBuilder` keys the run on `runId` / `page`.
- **`UserManagement`:** already stable since 8ddb2f8, so it is unchanged.
- **Found, not fixed:** in edit mode, `CreateDiscount` loads the discount
  but never fills the form with it.

### Checks

- **`tests/moderation-flow.test.jsx` (5):**
  - resolve closes the drawer, the list and stats refetch, the item moves to
    Closed and the success message shows;
  - a closed item doesn't ask again;
  - mark in review keeps the note;
  - a server error is shown in the drawer;
  - a double click sends one request, with the buttons disabled.
  - 4 of the 5 fail on the old page.
- **`tests/stable-requests.test.jsx` (7):** each page fetches once and then
  stops; a new range or a debounced search fetches once more. On the old
  pages the test worker runs out of memory (the loop).
- **`tests/feedback-moderation.test.jsx`:** the drawer test is updated
  (resolve closes the drawer).
- **Totals:** `npm test` 165/165, build ✅.

## 2026-11-01: test series banners and question figures (written, nothing applied or deployed)

### Cause (checked before changing anything)

- **Banner:** no UI and no writer. `test_series_admin.cover_path` existed
  (20261025110100) and was returned by `adm_series_rows` and `adm_series_card`,
  but no RPC ever set it, and neither the wizard nor the series settings had a
  banner field. The student card said so ("cover_path is a storage path, not a
  public URL") and always drew the colour block.
- **Question figure:** browser state only. `QuestionImageField` read the file
  with `FileReader.readAsDataURL` ("Stored on the question as a data URL until
  a real upload API exists"). The base64 text was then sent as `image` and
  saved as-is into `quiz_question_admin.image_path`. Nothing was ever
  uploaded, the 2 MB limit made rows huge, and the student runner and report
  never rendered `image_path`. The stored report didn't carry it either.

### Fix

- **`20261029110000_admin_test_assets.sql`** (generated by
  `gen_test_assets.cjs`: hand-written part plus 14 function bodies copied
  verbatim, each edit marked `-- 20261029110000`):
  - **Bucket `test-assets`:** public, 3 MB, JPEG / PNG / WebP; `on conflict do nothing`.
    There is no policy on `storage.objects`.
  - **Path rules:** `adm_test_asset_path(value, kind, keep)`.
    - The stored value is bucket-relative: `<uid>/<banner|question_image>/<uuid>.<jpg|png|webp>`.
    - A leading `test-assets/` is dropped; `''` / null removes the image.
    - `..`, any other shape, the wrong kind, and data: / blob: URLs are
      refused (`22023`).
    - The first folder must be the caller's uid (`42501`), unless the caller is
      an admin, or the path is already on the row / series being edited (so
      an assigned educator keeps an admin's image, and wizard re-saves and
      duplicates keep their paths).
  - **Writers:**
    - `create_test_series`, `update_test_series`, `upsert_test_series_full`
      (`coverPath`);
    - `upsert_test_series_full` checks every question image before inserting;
    - `adm_insert_question`, `update_question` (`image`, `imageAlt`).
  - **Copies:** `duplicate_test_series` copies `cover_path`; `adm_copy_quiz`
    (duplicate test / series) copies `image_alt` too.
  - **New column:** `quiz_question_admin.image_alt` (nullable, our table).
    `adm_question_json` and `adm_insert_questions_bulk` carry it.
  - **Reads:**
    - `list_pending_series_approvals` adds `cover_path`;
    - `student_get_test_intro` and `student_start_attempt` add `series_cover_path`;
    - `student_start_attempt` questions add `image_alt` (`image_path` was
      already there);
    - `student_submit_attempt` and `student_get_report` enrich the stored
      report when it's read (`adm_report_with_images`: `series_cover_path`,
      plus per question `image_path` and `image_alt`). The snapshot isn't
      rewritten, and no answer data is added.
  - **Upload slot:** `adm_claim_asset_upload_slot(kind, limit)` plus the table
    `test_asset_upload_requests` (`user_id` → profiles ON DELETE CASCADE,
    indexed, RLS on, no grants).
    - It checks the Edge Function's caller (`adm_actor_kind`: admin or
      verified educator) and rate limits it (default 60 per rolling hour).
    - It is granted to `authenticated` on purpose, and allow-listed in verify.
  - **Rollback:** `scripts/rollback_20261029110000_admin_test_assets.sql`.
    It restores the 14 bodies and drops the new functions and the table. It
    keeps the `image_alt` column and the bucket (storage objects can't be
    removed with SQL).
  - **Trial:** `docs/trial_run_20261029110000.sql`.
  - **Name:** the brief said `20261029110000_test_assets.sql`. It is
    `_admin_test_assets` because CLAUDE.md requires `_admin_<name>`, and the
    verify generator and the test harness only pick up
    `_(admin|student|feedback|educator)_` files.
- **Edge Function `asset-upload-url`** (`verify_jwt = true`, `config.toml`):
  - validates the request (`validate.ts`: kind, type, 2 MB banner / 3 MB
    question);
  - claims the slot with the caller's JWT;
  - signs an upload with the service role for `<uid>/<kind>/<uuid>.<ext>`
    (the extension comes from the content type);
  - returns `{path, signedUrl, token, publicUrl, bucket, expiresIn}`.
  - Optional secret: `ASSET_UPLOAD_LIMIT_PER_HOUR`.
- **Frontend:**
  - **Services:**
    - `src/services/assetPaths.js` (no imports): `assetUrl(path)`, the one
      place a path becomes a URL, plus `storedAssetPath`, `isUnsavedImage`
      and the limits;
    - `src/services/assetsApi.js`: `uploadImage(kind, file, {onProgress, signal})`,
      which resizes (1600 / 1200 px), re-encodes to WebP ~0.85 (JPEG / PNG
      fallback), calls the function and PUTs with progress; errors carry
      `.stage`;
    - `src/services/storageUpload.js`: `putToSignedUrl`, moved from the teacher
      `educatorApi`, which re-exports it.
  - **Components:**
    - `components/common/AssetImage.jsx` shows a neutral fallback on a missing
      or broken image;
    - `components/common/ImageUploadField.jsx` handles preview, replace,
      remove, progress, error and alt text, and warns about old data-URL
      images ("never uploaded").
  - **Wired in:**
    - wizard Details step: banner (`st.coverPath`, saved as `coverPath`;
      restored from `cover_path` for older drafts);
    - wizard question editor and `TestDetail` question editor: figure plus alt
      text;
    - admin series form (`TestSeries.jsx`): banner;
    - `TestSeriesDetail` (admin and teacher): `SeriesBannerEditor`, saved at
      once through `update_test_series`;
    - lists: admin list thumbnail, pending approvals thumbnail, teacher list
      thumbnail;
    - student: `SeriesCard` / `SeriesShowcaseCard` cover, series detail banner,
      test intro banner, runner thumbnail and question figure, report banner
      and figures (`student/components/TestImages.jsx`).
  - **Payload:** `wizardRpcPayload(st, ctx, publish)` (moved out of the wizard
    component, `data/testSeriesWizard.js`) carries `coverPath` and each
    question's `image` / `imageAlt`. `questionPayload` drops never-uploaded
    data URLs (the RPCs refuse them).
- **Not covered:**
  - **CSV / paste rows:** they have no image column, so there's nothing to
    wire.
  - **Teacher mock pages:** the old ones (`TestQuestionBuilder`,
    `QuestionImageUpload`, `TestSeriesManage`) aren't routed and keep their
    local data URLs.

### Checks

- **`supabase/tests/admin_test_assets.sql`:** all checks pass. They cover the
  bucket, the path rules, wizard create / re-save / refuse / remove,
  settings replace / keep / remove, the editor (replace, keep, remove, another
  uploader's path, an admin's path kept), `create_question`, duplicate series /
  test (also by an admin), the student intro / runner (no answers) / submit /
  stored report, the snapshot left as it was, the slot (limit, kinds,
  student, signed out) and grants.
- **Other SQL tests:** all pass on top of the new migration.
  `admin_rpcs.sql` fails the same way without it: it is a pre-port test
  expecting enum-typed discount RPCs.
- **Rollback:** applied in PGlite, then `admin_fast_publish`, `educator_series`,
  `student_rpcs` and `admin_block_subjective` pass again.
- **`tests/test-assets.test.jsx`:** 19 tests, covering the validators,
  `assetUrl`, resize, validation errors, upload success and failures, the
  field, the fallback, the banner editor, payloads and duplication.
- **Totals:** `npm test` 153/153, build ✅, parser 0 errors, hardening 0
  problems, verify 14/14 PASS (37 tables, 344 functions).

### To deploy (needs approval, one at a time)

1. **Migration:** `supabase db push --dry-run`, then push
   `20261029110000_admin_test_assets.sql`. It sorts before 20261101090000,
   and both are unapplied.
2. **Edge Function:** `supabase functions deploy asset-upload-url`.

## 2026-11-01: opening educator documents (written, nothing applied or deployed)

### Cause (checked before changing anything)

**The storage format was not the problem:**
- new uploads store `doc_url = '<educator id>/<docType>-<docName>-<ts>.<ext>'`
  (`20261028090100_educator_onboarding.sql:446-451`);
- `list_educator_documents` returns it as `file_path`
  (`20261025100800_admin_rpc_educators.sql:154`);
- the admin UI sends that value (`EducatorProfile.jsx:566`);
- `paths.ts` resolves a plain path in `EDUCATOR_DOCS_BUCKET`;
- the "owner's folder" check compares the path with the **document's**
  educator, not the caller, so it never rejected admins.

**What broke opening:**
1. **Popup blocked** (`EducatorProfile.jsx:566`): `View` called
   `window.open(url, "_blank", "noopener,noreferrer")` only **after** the
   function call resolved. Outside the click's user gesture, browsers block it
   as a popup: Safari always, Chrome and Firefox once the call is slow, as
   with a cold-start Edge Function. With `noopener`, `window.open` returns
   null, so the block went unnoticed.
2. **Errors swallowed** (`educatorsApi.js:105-106`): `normalizeRpcError(error)`
   kept only supabase-js's "Edge Function returned a non-2xx status code". The
   real reason never reached the admin: the function's `{error}`, a 404 when
   the function isn't deployed, or "EDUCATOR_DOCS_BUCKET is not configured".
3. **Download** (`:567`) set `window.location.href` to a view URL, which left
   the admin page to show the image instead of downloading it.
4. **Missing features:** the function served admins only (no owner access), had
   no audit, and its links lasted 5 minutes.
5. **CORS:** there was no explicit `Access-Control-Allow-Methods`, and newer
   supabase-js versions send `x-supabase-api-version`. Both are now allowed
   (`_shared/auth.ts`).

**Not checkable from here** (run the commands below): whether
`sign-educator-document` is deployed at its latest version, and whether
`EDUCATOR_DOCS_BUCKET` matches the bucket `educator-upload-url` writes to.

### Fix

- **`20261101090000_educator_document_access.sql`:**
  `adm_authorize_document_access(p_document_id, p_path, p_purpose)` (security
  definer, with the caller's JWT).
  - **Lookup:** finds the row by id, or by `doc_url` for older callers.
  - **Who:** an admin (`adm_is_platform_admin()`) for any document, the owning
    educator for their own; `42501` otherwise, `P0002` if it's unknown.
  - **Audit:** writes `audit_logs` (`educator.document_access`, the actor, the
    document, view or download).
  - **Files:** the trial is `docs/trial_run_20261101090000.sql`; the rollback is
    in the file header (one `drop function`).
- **`sign-educator-document`:**
  - calls that RPC, re-checks with `decideAccess`, and normalizes `doc_url`
    (`paths.ts`);
  - accepts bucket paths, a leading `/`, the bucket prefix, encoded characters,
    full storage URLs (with or without the
    `public` / `sign` / `authenticated` segment, with a token), and external
    URLs;
  - signs for 10 minutes (`EDUCATOR_DOCS_URL_TTL`, 60..3600);
  - returns `{signedUrl, expiresIn, contentType, fileName, docType, docName, access}`,
    and errors as `{error}` with 401 / 403 / 404 / 400.
- **`src/services/edgeFunctions.js` (`invokeFunction`):** surfaces the
  function's message and status. Admin and teacher services both use it.
- **`src/components/common/DocumentViewer.jsx` (`useDocumentViewer`):**
  - images show in a lightbox;
  - PDFs open a new tab inside the click (a link if it's still blocked);
  - other files get a link;
  - loading, error with "Try again", "Download", and Escape to close.
  - Used in the admin documents tab (View and Download) and in the teacher's
    onboarding ID step (View, for their own files).

### Checks

- `supabase/tests/educator_document_access.sql`: 9 checks, all pass, covering
  admin, owner, other educator, student, signed out, by path, the audit rows and
  grants.
- `tests/educator-documents.test.jsx`: 13 tests (the normalizer, the access
  decision, error unwrapping, the viewer).
- `npm test` 134/134, build ✅, parser 0 errors, hardening 399 definitions with
  0 problems, verify 341/341 PASS.
- `adm_authorize_document_access` is granted to `authenticated` on purpose and
  allow-listed in verify.

### To deploy (needs approval, one at a time)

See the hand-off: apply the migration, then check the bucket secret, then
redeploy `sign-educator-document`.

## 2026-11-01: educator state fix (written, nothing applied)

### Root causes (symptoms seen on the real project)

1. **The main cause, behind (2), (4) and (5):**
   `src/portals/admin/pages/EducatorProfile.jsx:166-173` (`runConfirmed`) built
   `const actions = { deactivate: educatorsApi.setAccountStatus(...), suspend: ..., delete: educatorsApi.delete(...), approve: ..., reject: ..., request_info: ... }`.
   - **Why it misfired:** the values were promises, not functions, so
     confirming ANY action fired all six RPCs at once.
   - **What one "Approve" click did:**
     - `set_educator_account_status(inactive)`, then `(suspended)`;
     - `delete_educator`, a soft delete: `account_status = 'deleted'`;
     - `set_educator_verification(verified)`;
     - `reject` and `request_info` too, which succeed whenever the dialog's
       reason box has text (the reject and request-info dialogs).
   - **(4) Not in the Educators list:** `adm_educator_base`
     (`20261025100800_admin_rpc_educators.sql:81`) excludes `account_status =
     'deleted'`.
   - **(5) Not in Assign Educators:** `adm_eligible_educators`
     (`20261025110400:639`, then `20261029090000`) requires an active account.
   - **(2) The teacher saw "rejected" after approval:**
     - the earlier reject or request-info click had also run `reject` with the
       reason, so the lead's value and our `review_state` ended as `rejected`;
     - with the account soft-deleted, nothing later reset it;
     - and see 3: the teacher's screen never re-checked.
2. **Vocabulary mismatch:**
   - **Request info sent the wrong value:** "Request info" sent
     `under_review` (`EducatorProfile.jsx:172`), and the badge showed
     `under_review` + note as "Changes requested" (`:67`).
   - **The teacher got the wrong screen:** on the server, `under_review` is
     "admin is reviewing". The teacher got the plain pending screen, with no
     note and no way to edit.
   - **Labels differed per screen:** `EducatorVerification.jsx:38` mapped
     `under_review` to "Pending"; `statusMaps.js` had a third mapping.
3. **No re-check after a decision:**
   `src/portals/teacher/hooks/useEducatorStatus.js:36` polled only while
   `pending`. A teacher on the rejected, changes-requested or suspended screen
   only saw a new decision after a window focus or a reload.
4. **Server-side inconsistency** (no wrong answer on its own, but three
   writers each did their own thing):
   - `set_educator_verification` (`20261028090200`) set `review_state` and the
     lead fields;
   - `educator_submit_onboarding` (`20261028090100:515-521`) wrote both
     separately;
   - `register_educator` (`20261025100800`) wrote only the lead value;
   - `set_educator_account_status` wrote only the account.
5. **Related, fixed on the educator pages:**
   - `useRpc(() => educatorsApi.detail(id))` (`EducatorProfile.jsx:120`) and
     `useRpc(() => educatorsApi.stats())` (`EducatorVerification.jsx:118`)
     passed a new request function every render, so `useRpc` refetched in a
     loop.
   - **The same pattern remains (not educator-related, not changed):**
     `CreateDiscount`, `DiscountAnalytics`, `FinancialAnalytics`,
     `PaymentOversight`, `RegionalAnalytics`, `ReportsBuilder`,
     `TransactionHistory`, `UserManagement`.

`educator_get_status` had no default `rejected` branch: its fallback was
`pending`. Assign Educators did not filter on any optional field; the server
list was the cause.

### Fix

**`20261029100000_educator_state_fix.sql`** (assembled by
`gen_state_fix.cjs`; applied files untouched; our functions only):
- **State machine:** `adm_educator_effective_state` /
  `adm_educator_review_state`, derived from `educator_admin_state`. The lead's
  value is a fallback only when there is no row, and a self-set `verified` never
  approves (it stays `pending`).
- **The one writer:** `adm_set_educator_state` handles review states and the
  account, keeps the lead fields consistent, and writes the audit row and the
  notification. `set_educator_verification` (with
  `adm_educator_decision_state`, which accepts every spelling the UI ever sent),
  `set_educator_account_status`, `educator_submit_onboarding` and
  `register_educator` all call it.
- **Readers moved onto it:** `adm_educator_status_json` (status `approved`),
  `adm_is_verified_educator`, `adm_educator_verified` (and through it
  `adm_eligible_educators` / `list_eligible_educators`), `adm_educator_base`,
  `list_educators` (status filter), `get_educator_stats` (+ `by_state`) and
  `adm_educator_verification_key`.
- **New `list_assignable_educators`:** approved and active; name, email,
  subjects, languages, rating and open assignments.
- **Backfill** (`adm_backfill_educator_state`, idempotent): a row for every
  educator; empty review states taken from the lead's value.
- **Files:** the rollback is
  `scripts/rollback_20261029100000_educator_state_fix.sql` (generated; 11
  previous bodies); the trial is `docs/trial_run_20261029100000.sql` (the last
  line is `rollback;`).

**Frontend:**
- **`statusMaps.js`:** the one vocabulary (DB state ↔ UI key ↔ label ↔ badge,
  decisions, filters).
- **`educatorsApi`:** maps statuses and decisions through it.
- **`EducatorProfile`:**
  - actions are thunks, so only the confirmed one runs;
  - Approve sends `approved`;
  - "Request changes" sends `changes_requested`, and the confirm button stays
    disabled until there's a reason;
  - toasts say what happened, then the detail refetches.
- **`EducatorVerification`:** shared badge and filter; the list and stats
  refetch on focus.
- **`AssignEducators`:** uses `list_assignable_educators` (shows languages,
  open count and rating, with an empty state).
- **Teacher gate:** accepts `approved`, and polls every 60 s on every waiting
  screen.

### Tests

- **`supabase/tests/educator_lifecycle_flow.sql`** (Supabase SQL editor; 29
  steps, rolled back), one row per step:
  - onboard, submit, the pending queue, approve, `approved` status, dashboard;
  - the admin list (approved), stats, assignable;
  - assign, list, start, add content, publish, assignment completed, the
    student sees the series;
  - the reject branch (a reason is required, then resubmit), the
    request-changes branch (edit, then resubmit), suspension.

  **Locally (PGlite): all 29 ok.** Some SQL editors show only the last
  statement's result: the final `select` comes just before `rollback;`. If
  your editor shows "no rows", run the file without the last line, read the
  result, then run `rollback;`.
- **`supabase/tests/educator_lifecycle_flow_editor.sql`** (added 2026-11-01;
  the file above is kept as it is): the same 29 steps in **one DO block**, for
  the Supabase SQL editor, which shows only one result.
  - **How it reports:** each step appends `{step, ok, detail}` to a jsonb
    array. At the end the block raises an exception whose message is line 1
    `PASS: n of n steps` or `FAIL: k of n steps failed`, then each failing
    step, then every step numbered.
  - **Rollback:** the raise aborts the transaction, so nothing is kept. The
    editor shows the run as an error even when it passes, so read line 1.
    The error code is `P0001` for a pass, `P0004` for a fail.
  - **Identity switching:**
    - educators and the student run with
      `EXECUTE 'set local role authenticated'` and `request.jwt.claims`;
    - admin steps run with `EXECUTE 'reset role'` and the admin's claims;
    - switches happen outside the `begin … exception` sub-blocks, because a
      caught error rolls the sub-block back, including a role change made
      inside it.
  - **Order:** the three educators onboard first, then the branches run.
  - **Checks:**
    - locally (PGlite): `PASS: 29 of 29 steps`;
    - parser: 0 errors.
    - The harness prints a stack trace for the deliberate raise: expected.
- **`tests/educator-state.test.jsx` (10):**
  - the vocabulary round trip for every DB state;
  - decisions and filters;
  - service mapping;
  - one RPC per click (Approve, Request changes) and no refetch loop;
  - the teacher sees a later approval within 60 s.
- **Older SQL tests:** they expect `status = 'approved'` now. All 7 SQL files
  pass.
- **Checks:**
  - `npm test`: 121/121; `npm run build` ✅;
  - the parser reports 0 errors; hardening 398 definitions with 0 problems;
  - verify: 36 tables and 340 functions, all PASS.

### Open items

1. **Push:** apply `20261029100000` after `20261029090000`. Run its trial
   first, then the flow file in the SQL editor.
2. **Data already damaged by the eager actions:**
   - **Find them:** educators soft-deleted that way have `account_status
     'deleted'` and an audit pair `educator.account_status` → `deleted` within
     a second of an `educator.verification` row.
   - **Restore one:** `update public.educator_admin_state set account_status =
     'active', deleted_at = null, status_reason = null where user_id = …`, then
     re-approve in the UI. Needs `approved: <command>`.
3. **Lead-side verifications:** educators created by the lead's own app after
   this migration have no state row until an admin acts on them. They read as
   `pending` even when the lead says `verified`, by design, so a self-edit can't
   approve.

## 2026-10-29: educator gate hardening (written, nothing applied)

**Problem:** `adm_is_verified_educator()` trusted
`educator_profiles.verification_status`, and the lead's RLS lets an educator
update their own row. A pending educator could set themselves `verified` and
use every verified-only RPC and the shared series authoring.

**Fix:** `20261029090000_educator_gate_hardening.sql`. The 20261028 files are
applied, so they weren't edited; this file uses only create or replace of our
own functions.

- **New `adm_educator_verified(user)`:** verified means `profiles.role` is
  `educator`, `educator_admin_state.review_state = 'approved'` (our table, RPC
  only), `verification_status = 'verified'`, and `account_status = 'active'`
  (the row is required).
- **Replaced to use it:**
  - `adm_is_verified_educator()` (all verified-only RPCs and the series guards);
  - `adm_educator_status_json` (the portal gate);
  - `adm_educator_verification_key` (admin lists and counts);
  - `adm_eligible_educators` (assignment targets).

  Gate and admin statuses now take `verified` / `rejected` from our review
  state. A self-set lead value shows as `pending`, and a self-set `rejected`
  doesn't reopen editing.
- **Backfill** (`adm_backfill_educator_approvals()`, run by the migration,
  idempotent):
  - educators verified before review states existed (no state row, or
    `review_state` null) become `approved`;
  - verified-looking rows in an onboarding state are left alone and reported
    in a NOTICE.

**Audit (no other change needed):**
- `set_educator_verification` (20261028090200) is the only writer of
  `verified`, and it sets `approved` in the same transaction.
- `register_educator` writes `pending` only; `create_educator_invites` and the
  import paths never write verification fields.
- Educator-callable functions write `review_state` only as `draft` / `submitted`
  and never write `account_status`. `educator_admin_state` has no browser
  grants.

**Open item:** if the lead's own app marks an educator `verified` directly,
they don't get access here until an admin approves them through
`set_educator_verification`. Running `adm_backfill_educator_approvals()` again
also approves such rows, but only while their `review_state` is null.

**Files:**
- `docs/trial_run_20261029090000.sql` (the last line is `rollback;`);
- `scripts/rollback_20261029090000_educator_gate_hardening.sql` (generated;
  restores the four previous bodies verbatim and re-opens the hole, so use it
  only if needed);
- `supabase/tests/educator_gate_hardening.sql` (19 checks);
- **test fixtures:** `educator_onboarding.sql` and `educator_series.sql` call
  the backfill for their pre-existing verified fixtures.

**Checks (PGlite, nothing applied):**
- all migrations apply, the trial succeeds, and the rollback restores the old
  functions;
- all 7 SQL test files pass;
- the parser reports 0 errors; hardening 381 definitions with 0 problems;
- verify: 36 tables and 334 functions, all PASS.

## 2026-10-28: teacher portal on the educator RPCs (frontend; needs 20261028* applied and educator-upload-url deployed)

### Auth and onboarding

- **`/teacher/register`** (`src/auth/pages/EducatorRegister.jsx`): email + password or Google.
  - Before sign-up starts, it sets the educator intent: `sessionStorage`
    `ul_educator_signup` and `user_metadata.signup_role = "educator"`.
  - **`profileService.ensureProfile`:** with that intent and no profile, it
    calls `educator_start_onboarding`, never the student insert.
  - **`AuthCallback`:** if the intent lands on an account with another role,
    it shows "This email is registered as a … account" and never changes the
    role.
  - **`/teacher/login`:** the same Supabase sign-in as everyone. A Google
    sign-in started there also sets the intent.
- **`/teacher/onboarding`** (`EducatorOnboarding.jsx`), full page, five steps:
  - **saving:** each step is saved with `educator_save_onboarding_step`, and a
    refresh resumes after the last saved step;
  - **validation:** client checks mirror the server (`utils/onboarding.js`),
    and server field errors (`error.details`) are shown on the fields;
  - **ID step:** front, back and selfie, plus optional certificates, with
    preview, upload progress, replace and remove. Uploads go
    `educator-upload-url` → signed upload (XHR, for progress) →
    `educator_register_document`;
  - **review and submit:** `educator_submit_onboarding`.
- **`educatorAccountStore`** (the localStorage accounts, with passwords) is no
  longer used by any mounted code. Logout clears its `ul.educator.*` keys.

### Gate (`src/layouts/TeacherLayout.jsx`)

- **Who gets in:**
  - not signed in → `/teacher/login`;
  - not an educator → their own home;
  - otherwise `educator_get_status`, on load, on window focus, and every 60 s
    while pending.
- **What each status shows:**
  - `draft` → onboarding;
  - pending / under review, changes requested (with the note and "Edit and
    resubmit"), rejected (with the reason and "Update and resubmit"), and
    suspended → a full-page screen with logout and no navigation, so a typed
    feature URL lands there too;
  - verified → the portal.

### Verified portal

The nav is Dashboard, Assigned, Test Series, Create Test Series, Stats and
Profile.

| Route | Page | Data |
|---|---|---|
| `/teacher/dashboard` | `EducatorDashboard` | `educator_get_dashboard` |
| `/teacher/assigned`, `/teacher/assigned/:id` | `AssignedWork` | `educator_list_assignments`, `_get_assignment`, `_start_assignment`, `_add_assignment_comment`; Publish = `adm_publish_test_series` |
| `/teacher/test-series` | `EducatorTestSeries` (tabs: Published, Drafts, Pending approval, Rejected with the reason) | `list_test_series` (role-aware) |
| `/teacher/test-series/new`, `/:seriesId`, `/:seriesId/tests/:testId` | the **admin** `TestSeriesWizard`, `TestSeriesDetail`, `TestDetail` | shared RPCs |
| `/teacher/stats` | `EducatorStats` (`TrendChart` and `DonutChart` reused) | `educator_get_stats` |
| `/teacher/profile` | `EducatorProfilePage` | `educator_get_profile` / `educator_update_profile` |

**Shared authoring code:** `src/portals/admin/context/authoringPortal.js`.
TeacherLayout provides `EDUCATOR_AUTHORING`; the admin portal uses the default.

- **What it parameterizes:** paths, back labels, and the publish action.
  - On an educator's own series, the publish action is **"Submit for
    approval"**. The wizard saves (`p_publish = false`), then calls
    `educator_submit_series_for_approval`, keeping the new id so a retry
    updates the same series.
  - Per-test publish is hidden until the series is approved.
- **`SeriesReviewBanner`:** "waiting for approval" (read-only), the rejection
  reason, and Submit / Resubmit.
- **`TestDetail`:**
  - a re-score notice ("Changing a correct answer or the marks re-scores N
    submitted attempts");
  - after saving, a toast with the number of attempts re-scored.
- **Unchanged:** the AI and subjective "Coming soon" flags, the progress steps,
  Retry and the double-submit guard.

### Admin additions

- **Test Series → Approvals tab** (`SeriesApprovals.jsx`):
  - `list_pending_series_approvals` with search and paging;
  - Review / Approve / Reject, where Reject requires a reason.
- **Pending badges:** on the tab and on the sidebar's Test Series item
  (`usePendingApprovals`, refreshed every minute and on focus).
- **Educator verification:**
  - document names read "Government ID (front)", "Selfie", …;
  - teaching languages and the application date are shown;
  - `statusMaps` labels `draft` as "Not submitted";
  - documents still open through `sign-educator-document`.
- **`testSeriesMock.js`** status labels add "Pending approval" and "Rejected".

### Unmounted (files kept, no route, no nav, not bundled)

- **`src/portals/teacher/pages/`:** `Analytics`, `AssignedSeries`,
  `BookingManage`, `ContentUpload`, `CourseBuilder`, `CourseManagement`,
  `CoursePreview`, `Dashboard`, `Earnings`, `EditProfile`, `Grading`,
  `LiveClasses`, `MentorshipHub`, `Messaging`, `MyCourses`,
  `NotificationPrefs`, `ProfileSetup`, `PublishFlow`, `Registration`,
  `Reviews`, `ReviewsAvailability`, `SessionRequests`, `StudentManagement`,
  `TestSeries`, `TestSeriesBuilder`, `TestSeriesDetail`, `TestSeriesEarnings`,
  `TestSeriesManage`, `TestSeriesStudentPreview`, and every component used
  only by them.
- **Providers:**
  - `TestSeriesProvider`, removed from `App.jsx` (`src/context/TestSeriesContext.jsx` kept);
  - `SessionRequestsProvider`, removed from `AppRoutes.jsx`;
  - the teacher course, mentorship, messaging and availability providers.
- **Data:** `src/portals/teacher/data/educatorAccountStore.js` and the other
  teacher mock data modules.
- **Removed files:** none.
- **Old URLs:**
  - `/teacher/testseries/*` → `/teacher/test-series`;
  - `/teacher/profilesetup` and `/teacher/editprofile` → `/teacher/profile`;
  - `/teacher/registration` → `/teacher/register`;
  - anything else → `/teacher/dashboard`.

### Checks

- `npm run build` ✅. `npm test` ✅ 111/111, including:
  - **`tests/educator-portal.test.jsx` (20):**
    - each gate status renders the right screen and blocks feature routes;
    - polling and focus re-check, and non-educators redirected;
    - onboarding validation, resume, server field errors and upload errors;
    - upload error stages;
    - the series tabs mapping;
    - role-based labels, including the wizard submitting for approval and
      never publishing.
  - **`tests/educator-upload-url.test.js` (8).**
- **Lint:** the new files have the codebase's usual `set-state-in-effect`
  (data loading) and `only-export-components` (route files) warnings; no
  others.

## 2026-10-28: educator document uploads (written, nothing deployed or applied)

- **`supabase/functions/educator-upload-url/`:**
  - `index.ts` (`verify_jwt` true) and `validate.ts` (pure validators: allow-list, content types, 5 MB, file-name sanitizing, path builder);
  - returns `{path, signedUrl, token, bucket, expiresIn}`;
  - the user id comes only from the JWT.
- **`20261028110000_educator_upload_limit.sql`:**
  - `educator_upload_requests` (ours, RLS on, FK CASCADE, indexed);
  - `adm_claim_educator_upload_slot`: 20 per hour; refuses non-educators; granted to `authenticated` and allow-listed in verify.
- **`20261028090100` (not applied yet, so edited in place):** `educator_register_document` also checks the stored object's size (≤ 5 MB) and MIME type.
- **`sign-educator-document`:**
  - path handling moved to `paths.ts`;
  - `<educator id>/…` paths must be in the document owner's folder; `..` segments are refused;
  - optional `download: true`;
  - older forms unchanged.
- **`_shared/auth.ts`:** "Educators only" is a 403.
- **`supabase/config.toml`:** `[functions.educator-upload-url] verify_jwt = true`.
- **`docs/EDGE_FUNCTIONS.md`:** the function, the secret `EDUCATOR_UPLOAD_LIMIT_PER_HOUR` and the deploy line.
- **Checks:**
  - `tests/educator-upload-url.test.js`: 8 tests (validators and the sign paths);
  - `educator_onboarding.sql`: + size, type and rate-limit checks.
  - Not type-checked with Deno, because there is no Deno in this environment; the pure modules are compiled and tested by Vitest.

## 2026-10-28: educators on the shared test series authoring (written, nothing applied)

The contract is in `docs/EDUCATOR_RPC_CONTRACT.md` → "Test series for
educators".

| File | What |
|---|---|
| `20261028100000_educator_series_preflight.sql` | Collects every clash: prerequisites, the 27 functions replaced, our columns, the status CHECK name, free new names. |
| `20261028100100_educator_series_access.sql` | **`test_series_admin` (our table):** + `origin`, `rejection_reason`, `submitted_at`, `approved_by` (FK SET NULL, indexed), `approved_at`; the status CHECK adds `pending_approval` / `rejected`. **Guards:** `adm_actor_kind`, `adm_can_create_series`, `adm_can_manage_series`, `adm_require_author`, `adm_require_series_access`, `_access_or_new`, `_owner`, `adm_educator_series_ids`, `adm_series_is_independent_educator`. **Regrade:** `adm_regrade_quiz` (set-based: answers, attempts, reports), `adm_rebuild_attempt_report`, `adm_attempt_latest_answers`, `adm_question_grading_key`, `adm_update_options_in_place`. |
| `20261028100200_educator_series_guards.sql` | **Generated.** The latest body of 26 shared RPCs, each with its `adm_require_admin()` line swapped for a guard, plus the marked edits (educator list filter, rejected drafts, per-test publish rule, in-place option edits and regrade in `update_question` / `update_question_option`, origin in `adm_new_house_series`). Also `adm_publish_test_series` → `adm_publish_series_core`, plus a role-aware wrapper. |
| `20261028100300_educator_series_approval.sql` | `educator_submit_series_for_approval`, `list_pending_series_approvals`, `approve_educator_series`, `reject_educator_series`, `adm_series_content_problem`, `adm_notify_series_decision`. |
| `20261028100400_educator_series_portal.sql` | `educator_list_assignments`, `_get_assignment`, `_start_assignment`, `_add_assignment_comment`, `educator_get_profile`, `_update_profile`, `_get_stats`, `_get_dashboard`. |
| `scripts/rollback_20261028_educator_series.sql` | **Generated.** Restores the 27 previous bodies verbatim and drops the rest. |
| `docs/trial_run_20261028_educator_series.sql` | All five files in `begin; … rollback;`. |
| `supabase/tests/educator_series.sql` | 35 checks and 29 expected errors, local only. |

**Generators** (scratchpad, kept for re-runs): `gen_educator_series.cjs` and
`gen_educator_series_rollback.cjs`. Each replacement asserts exactly one match,
so a changed source body fails loudly instead of being patched wrongly.

**Decisions and assumptions:**
- An **active assignment** is any status except `cancelled` / `rejected`. An
  assignee can manage the series (not delete it) even after completion.
- An **independent educator series** can't be published by
  `adm_publish_test_series`, for admins too; only `approve_educator_series`
  publishes it. After approval, the owner may edit it in place (brief 6) and
  unpublish it; publishing again needs another approval.
- **Regrade** covers only attempts with an `attempt_reports` row (graded by
  this port). Attempts graded by the lead's own app keep their scores.
- **Notifications:** series decisions use category `moderation`, which the
  lead's CHECK allows.

**Checks (PGlite, nothing applied):**
- all files apply, and the trial succeeds;
- `educator_series.sql` all passing (including regrade: the rebuilt report equals a
  fresh grading of the same answers), `educator_onboarding.sql` (its
  enforcement scan now covers the 9 verified-only RPCs and refuses a student on
  all 16 `educator_*`), and `admin_fast_publish`, `admin_block_subjective`,
  `feedback_rpcs` and `student_rpcs`, unchanged;
- **admin behaviour:** the 14-step admin wizard scenario is identical to the
  original, apart from the new columns;
- **rollback:** after it, the scenario is identical and the old tests pass;
- parser 0 errors, hardening 373 definitions with 0 problems, verify 35 tables
  and 330 functions all PASS. `adm_actor_kind` is granted to `authenticated` on
  purpose and allow-listed.

## 2026-10-28: educator self-registration and onboarding (written, nothing applied)

The contract is in `docs/EDUCATOR_RPC_CONTRACT.md`. `EDUCATOR_PORTAL_PLAN.md`
is not in the repository; the decisions come from the briefs.

| File | What |
|---|---|
| `20261028090000_educator_preflight.sql` | Collects every clash: lead columns, `storage.objects`, the `doc_type` CHECK values, our Batch 1 objects and the CHECK name, and free new names. |
| `20261028090100_educator_onboarding.sql` | **Guards:** `adm_is_educator`, `adm_is_verified_educator`, `adm_require_*`. **Table:** `educator_onboarding`. **`educator_admin_state`:** + `submitted_at`, and a wider `review_state` CHECK (our table). **RPCs:** `educator_start_onboarding`, `_save_onboarding_step`, `_register_document`, `_remove_document`, `_submit_onboarding`, `_get_status`, `_get_onboarding`. |
| `20261028090200_educator_admin_review.sql` | Replaces `adm_educator_verification_key` (draft key), `set_educator_verification` (review_state `approved` / `rejected`, notifications) and `get_educator_detail` (+ `review_state`, `submitted_at`, `onboarding_step`). |
| `scripts/rollback_20261028_educator_onboarding.sql` | Generated. Restores the three functions verbatim, then drops everything 090100 created. |
| `docs/trial_run_20261028_educator.sql` | The three files in `begin; … rollback;` (the last line is `rollback;`). |
| `supabase/tests/educator_onboarding.sql` | 39 checks, local only. |

**Mismatches found in the existing admin side (fixed in 090200):**

1. `review_state` allowed only `under_review` / `changes_requested`, so the
   onboarding states couldn't be stored. The CHECK is widened; existing values
   stay valid.
2. A self-registered educator who hadn't submitted yet would have read as
   `pending` and appeared in the verification queue.
   `adm_educator_verification_key` now returns `draft` for them. Drafts are
   left out of the `pending` filter and the pending count, and are listed with
   `p_verification = 'draft'`.
3. `set_educator_verification` cleared `review_state` on approve and reject,
   and notified nobody. It now writes `approved` / `rejected` and inserts the
   `verification` notification.
4. `get_educator_detail` had no submission date or review state. Both are
   added, and `history` includes submissions.
5. **Frontend (fixed in the frontend brief):** `statusMaps.js` has no label for
   `draft`.

**Unchanged:** `list_educators`, `get_educator_stats`,
`list_educator_documents` and `review_educator_document` already handled
self-registered rows. Documents are stored as `<uid>/<file>` storage paths,
which `sign-educator-document` already signs in `EDUCATOR_DOCS_BUCKET`.

**Assumptions:**
- An invited educator (`register_educator`, `review_state` null) reads as
  `pending` and can't edit, as before.
- `inactive` accounts count as suspended for the teacher portal.
- A selfie and certificates are optional; the front and back of the ID are
  required.

**Checks (PGlite, nothing applied):**
- all migrations apply, and the trial succeeds;
- the rollback restores the original CHECK and functions;
- `educator_onboarding.sql`, `admin_fast_publish`, `admin_block_subjective`,
  `feedback_rpcs` and `student_rpcs` all pass;
- the parser reports 0 errors, and hardening 315 definitions with 0 problems;
- the verify script passes (35 tables, 299 function names). The
  `adm_is_educator` / `adm_is_verified_educator` grants to `authenticated` are
  intentional and allow-listed.

## 2026-10-27: fast "Publish now" / "Save as draft" (written, nothing applied)

### Network calls (before → after)

- **Opening the wizard:**
  - **Before:** `list_test_series` (100 rows, with enrolment and attempt counts
    over every series), only for the hidden "Duplicate" start and a name
    warning.
  - **After:** loaded only when the Duplicate start is picked. The name warning
    uses `series_name_exists`, which was already being called (300 ms
    debounce).
- **Editing a draft:** `get_test_series` (full tree) is unchanged. A lighter
  read is an open item.
- **Publish now / Schedule go-live:** already one RPC,
  `upsert_test_series_full(p, true)`. It saves, validates and publishes in one
  transaction, and stays that way. Then the app goes to the list page, which
  loads its own page (`list_test_series` page 1, `get_test_series_stats`).
  Nothing reloads the list twice.
- **Save as draft:**
  - a saved series: one `save_wizard_draft` (stores the wizard state only);
  - a new series: one `upsert_test_series_full(p, false)`.

### Server: `20261027110000_admin_fast_publish.sql`

Same rows, same errors, set-based. No similarity or repeated-question scan runs
on save or publish: `detect_repeated_questions` runs only from the cron job and
the tracker's button.

| Was (per row) | Now |
|---|---|
| Duplicate-name check through `adm_series_rows()` (every series + courses + categories; a SECURITY DEFINER table function, so never inlined) | `adm_series_name_taken()`: one lookup on `test_series` / `test_series_admin`. Also behind `series_name_exists`. |
| `adm_ensure_series_admin` through `adm_series_rows()` (twice per publish) | Reads only that series |
| `adm_delete_quiz` per test | `adm_delete_series_quizzes`: three deletes for the whole series |
| Per question: section subquery, `adm_insert_question`, `adm_insert_options` option-by-option loop | `adm_insert_questions_bulk`: per test, one statement writes questions, admin rows and options (`adm_question_options` gives the same options as rows). The `20261027090000` guards are kept, with the same messages. |
| Section insert loop | One `insert … select` per test |
| `adm_validate_quiz_for_publish` per test (a `not exists` per question) | `adm_series_publish_problem`: one query; same first failing test, same message |
| `adm_complete_assignments_for_quiz` per test | `adm_complete_assignments_for_series` |

- **Double submits on the server:**
  - an existing series: `select … for update` on its `test_series` row;
  - a new series: `pg_advisory_xact_lock` on the lower-cased name.

  Before, two concurrent saves of one series could both insert their tests,
  doubling them.
- **Replaced (ours, same signatures and grants):**
  - `adm_ensure_series_admin`
  - `series_name_exists`
  - `adm_publish_test_series`
  - `upsert_test_series_full`
- **New internal helpers** (revoked from `anon` / `authenticated`):
  - `adm_series_name_taken`
  - `adm_question_options`
  - `adm_insert_questions_bulk`
  - `adm_delete_series_quizzes`
  - `adm_series_publish_problem`
  - `adm_complete_assignments_for_series`
- **Behaviour difference:** when a payload has several problems, the first one
  reported can differ, because each test's questions are checked before any
  are written. Still all-or-nothing.
- **Index (not a migration):** `scripts/admin_indexes_concurrently.sql` now
  also has `adm_quiz_question_options_question_idx` on
  `quiz_question_options (question_id)`, for the lead's approval.
  - Without it, every deleted question makes the FK check scan the whole
    options table, and so does every "has a correct option" check.
  - Check `pg_indexes` first, in case the lead already has one.
- **Rollback:** `scripts/rollback_20261027110000_admin_fast_publish.sql` (one
  transaction). It restores the four functions verbatim from the 20261025 files
  and drops the six helpers.
- **Trial:** `docs/trial_run_20261027110000.sql`.
- **Test:** `supabase/tests/admin_fast_publish.sql` (33 checks and 14 expected errors), local only.

### Frontend

- **`TestSeriesWizard.jsx`** (Publish now / Schedule go-live and Save as draft):
  - a ref blocks a second click before React re-renders;
  - both buttons, Back, the step pills and "← Test Series" are disabled while
    saving;
  - `beforeunload` warns before closing the tab;
  - the button reads "Publishing…" / "Scheduling…" / "Saving…" (`aria-busy`).
- **`components/SaveProgress.jsx`**, in the sticky footer:
  - **steps:** "Saving questions" → "Validating" → "Publishing" (or
    "Scheduling go-live"), "Saving questions" for a new draft, "Saving draft"
    for a saved one;
  - while the single request runs, the first step shows as in progress. On
    success the app goes to the list with the toast, as before;
  - **on error:** the failed step (publish-rule messages map to "Validating"),
    the server's message plus "Nothing was saved.", and Retry and Dismiss;
  - **without a server answer** (a dropped connection), it says the series may
    have been saved and to check the list before retrying.
- **`utils/saveProgress.js`:** steps, the failed step, and the messages.
- **Debug timing (`utils/debugTiming.js`):** off by default.
  - `callRpc` wraps every admin RPC in `console.time("rpc <name> #n")`.
  - The wizard also times the whole save, labelled with the number of tests and
    questions.
  - Turn it on with `localStorage.setItem("ul_debug_rpc_timing", "1")`, or
    `VITE_DEBUG_RPC_TIMING=true` at build time.
- **`data/testSeriesWizard.js`:** the review's "Another series already uses
  this name" warning also uses `ctx.nameTaken`.

### Checks run (nothing applied)

- **PGlite** (in memory):
  - all 42 migration files apply;
  - `admin_fast_publish.sql` passes;
  - `admin_block_subjective`, `feedback_rpcs` and `student_rpcs` still pass;
  - the trial succeeds.
  - **Old vs new:** the same 14-step scenario (draft, failed publish, publish
    with a window and limits, schedule, 6 error payloads, name check,
    unpublish) gives **identical** rows, audit entries and messages.
  - After the rollback script, the output is identical to the old one again.
- **PGlite timings** (10 tests × 100 questions × 4 options; WASM, so only
  relative):

  | | Old | New |
  |---|---|---|
  | Create draft | 451 ms | 300 ms |
  | Replace and publish | 1,121 ms | 374 ms |
  | Publish only | 420 ms | 5 ms |

- **Static checks:**
  - the Postgres 17 parser: 0 errors;
  - hardening: 295 definitions, 0 problems;
  - `scripts/admin_verify_push_editor.sql` regenerated: all PASS (34 tables,
    282 function names).
- **`npm run build`:** ✅. **`npm test`:** ✅ 83/83, including
  `tests/admin-fast-publish.test.jsx` (steps, messages, the timing flag, and
  the wizard: no list on open, the double-click lock, error and retry, and the
  draft error with dismiss).
- **Lint:** no new warnings in the changed files.

### Open items

1. **Push:** after `20261027090000` and the feedback files. Run
   `docs/trial_run_20261027110000.sql` first.
2. **The options index:** with the lead's approval, one statement at a time.
3. **Time on the real database:** see "SQL to time" in the hand-off.
4. **Lighter edit load:** the wizard only needs `wizard_state`, but
   `get_test_series` builds the whole tree. A small `adm_` read RPC would fix it.

## 2026-10-27: AI and subjective "coming soon", test feedback and moderation (written, nothing applied)

### 1. AI-assisted building: coming soon

- **Flag:** `src/portals/admin/utils/featureFlags.js` has `AI_ENABLED = false`.
- **AI Test Builder button** (`TestSeries.jsx`): disabled, with a "Coming soon"
  badge.
- **AI Test Builder page** (`/admin/testseries/ai-builder`; route and file
  kept):
  - a "Coming soon" badge and notice;
  - every control inside a disabled `<fieldset>`;
  - `handleGenerate`, `startManual`, `openSave` and `handleSaveConfirm` return
    early.
- **Wizard "AI-assisted outline" start:** a disabled card with the badge.
  `chooseMethod` refuses it, the outline panel is never rendered, and a saved
  draft with `startMethod: "ai"` restarts at the method step.
- **No code path starts an AI job:**
  - nothing in `src/` invokes the `ai-generate-test` Edge Function, which isn't
    deployed either;
  - the AI Test Builder's generator is the local template mock, now unreachable.

### 2. Subjective questions: coming soon (frontend)

- **`src/portals/admin/data/questionTypes.js`:** the question types.
  - Available: `mcq_single`, `mcq_multi`, `true_false`, `fill_blank`.
  - Coming soon: `short_answer`, `long_answer`, `subjective`.
  - Shared helpers: normalizing legacy names, `validateQuestionDraft`,
    `questionPayload`, `rejectBlockedQuestions`.
- **`components/QuestionTypePicker.jsx`:** cards or pills. The coming-soon types
  are disabled, carry the badge, and can't be selected. `QuestionAnswerFields`
  holds the per-type answer fields.
- **Question editor (`TestDetail.jsx`):**
  - uses the picker;
  - MCQ (multiple) has multi-select correct answers;
  - true / false has its own choice;
  - fill in the blank takes an accepted answer;
  - **the model-answer field is gone**;
  - existing subjective questions open read-only, and can still be deleted.
- **Wizard:** `TestSeriesWizardParts.jsx` (question editor) and
  `TestSeriesWizard.jsx`:
  - same picker;
  - legacy drafts are normalized (`objective` → `mcq_single`);
  - saving is blocked while a subjective question remains, with a "Remove the N
    … question(s)" message;
  - the payload comes from `questionPayload`.
- **Imports:**
  - **CSV** (`testSeriesWizard.js`): `mcq`, `mcq_multi` (`A|C`), `true_false`
    (True / False) and `fill_blank` (accepted answer in the `correct` column).
    `short_answer` / `long_answer` / `subjective` rows are **invalid** with the
    message "… is not supported yet. Short answer, long answer and subjective
    questions are coming soon …". The template is updated.
  - **AI and paste** (`aiTestBuilderMock.js`): the type options no longer
    include short / long answer. `generateTest` and `parseQuestionPaper` run
    `stripBlockedQuestions`, which removes those questions and adds a warning
    saying how many were rejected.
- **`services/testSeriesApi.js` `mapQuestion`:**
  - returns the real `type`: a stored `mcq` with several correct options is
    `mcq_multi`;
  - adds `kind`, `correctAnswers` and `acceptedAnswer`; `modelAnswer` is gone;
  - this also fixes a latent bug: fill-in-the-blank questions used to come back
    as "subjective", so re-saving them in the wizard turned them into
    manually graded short answers.
- **Student side:** unchanged. Existing subjective questions still show
  "pending review" in the runner and the report, and no new content can contain
  them.

### 3. Server guard: `20261027090000_admin_block_subjective.sql`

- **Preflight** (in the file): the replaced functions exist; the new helper
  names don't.
- **Helpers** (internal, revoked from every browser role):
  - `adm_is_subjective_type(text)`;
  - `adm_question_is_subjective(uuid)`: lead `short_answer`, a subjective
    `admin_type`, or `needs_manual_grading`;
  - `adm_assert_question_type_allowed(text)`.
- **Replaced (ours only).** The 20261025 bodies are copied verbatim, plus
  marked lines:
  - `adm_insert_question` (`create_question`, `create_test`,
    `upsert_test_series_full`): refuses subjective types. It also refuses a
    fill-in-the-blank question **without an accepted answer**, which used to get
    "Manual grading: see rubric" as its accepted answer.
  - `adm_copy_quiz` (`duplicate_test`, `duplicate_test_series`): refuses a
    source test that contains a subjective question.
  - `update_question`, `create_question_option`, `update_question_option`:
    refuse to edit an existing subjective question, or to change a question to
    a subjective type.
  - Errors are SQLSTATE `22023`. Existing rows stay readable, and
    `delete_question` is unchanged, so they can still be deleted.
- **Rollback:** `scripts/rollback_20261027090000_admin_block_subjective.sql`,
  generated from the original files. It restores the five functions and drops
  the helpers. **Checked:** after running it, the helpers are gone, all 5
  functions exist, and the guard is absent.
- **Trial:** `docs/trial_run_20261027090000.sql`.
- **Tests:** `supabase/tests/admin_block_subjective.sql` (10 checks), local
  only.

### 4. Demo series with subjective questions

- **`supabase/seed_dev.sql`:** written for the old standalone schema; 10
  single-answer MCQs, **no subjective questions**.
- **Frontend mock store `src/portals/admin/data/testSeriesMock.js`:** two demo
  series contain a subjective question.
  - "JEE Main Physics Test Series 2026": "Physics Full Mock Test 1 — Mechanics &
    Waves" ("Derive the expression for the time period of a simple pendulum.").
  - "Banking & SSC Reasoning Practice Series": "Practice Set 12 — Puzzles &
    Seating Arrangement" ("Explain the approach you would use to solve a
    circular seating arrangement puzzle.").

  Only the disabled AI Test Builder reads that store.
- **The live database:** I can't read it without approval. Run
  **`scripts/admin_list_subjective_questions_editor.sql`** in the SQL editor
  (read-only). It lists every series / test with short / long / subjective
  questions, and whether students have answered them. No rows means none.

### 5. Test feedback and moderation: `20261027100000`–`100300`

| File | What |
|---|---|
| `20261027100000_feedback_preflight.sql` | Columns, helpers, clashes (`test_feedback` + 8 function names). A NOTICE if `notifications.category` doesn't allow `support_ticket`. |
| `20261027100100_feedback_tables.sql` | `test_feedback` (columns as in the brief, plus `updated_at`). CHECKs on kind / rating / category / message length / status, and rating required for `feedback`. FKs: student → profiles CASCADE; series → test_series CASCADE; test, attempt and question SET NULL; reviewed_by SET NULL. All indexed. RLS on, no policies, no grants. |
| `20261027100200_feedback_rpc_student.sql` | `student_submit_feedback`, `student_my_feedback` (rules in `docs/STUDENT_RPC_CONTRACT.md`). |
| `20261027100300_feedback_rpc_admin.sql` | `list_moderation_items` (row_data, total_count), `get_moderation_stats`, `get_moderation_item`, `set_moderation_status`, `get_moderation_filter_options`, plus internal `adm_feedback_row`. |
| `docs/trial_run_20261027_feedback.sql` | The 4 files in `begin; … rollback;`. |
| `supabase/tests/feedback_rpcs.sql` | 19 checks, local only. |

- **Admin rules:**
  - every RPC calls `adm_require_admin()` first;
  - status values are `in_review` / `resolved` / `dismissed` (never back to
    `new`);
  - resolve and dismiss need a note;
  - every change writes `audit_logs` through `adm_audit` (`actor_id`,
    `actor_role`, `action` = `moderation.status`, `target_type` =
    `test_feedback`, `target_id`, `before_state`, `after_state`, `reason` = the
    note).
- **Notification:** a resolved item notifies the student (`notifications`,
  category `support_ticket`, `reference_type` `test_feedback`). If the lead's
  CHECK refused that category, only the notification would be skipped.
- **List filters:** `p_status` also accepts `open` (new + in review) and
  `closed` (resolved + dismissed).

**Frontend:**
- **Student:**
  - `services/feedbackApi.js`;
  - `components/FeedbackForm.jsx` (form and "Your feedback" list);
  - `utils/feedback.js` (options and validation);
  - `TestReport.jsx`: a "Give feedback or report an issue" strip after the
    summary;
  - `SeriesDetail.jsx`: "Your feedback" with status and reply, for enrolled
    students.
- **Admin:**
  - `services/moderationApi.js`;
  - `pages/ContentModeration.jsx`: rewritten on the RPCs, same layout and CSS.
    Stat cards (new / in review / resolved / dismissed / average rating), tabs
    (needs attention / closed), filters (search, kind, status, series),
    server-side pagination, and a detail modal (message, question, attempt,
    history, note, actions). No mock data; the old Regional Head content-issue
    mock is no longer shown there.

### Checks run (nothing applied)

- **Postgres 17 parser:** every new SQL file; 0 errors.
- **Hardening:** 285 function definitions; `search_path` pinned, and every
  non-`adm_` function is SECURITY DEFINER.
- **Executed in PGlite** (in-memory, scratchpad):
  - all migrations apply, 41 files in total;
  - `admin_block_subjective.sql` passes 10/10, `feedback_rpcs.sql` 19/19, and
    `student_rpcs.sql` still passes 34/34;
  - the rollback script restores cleanly;
  - `scripts/admin_verify_push_editor.sql` is all PASS (34 tables, 276 function
    names);
  - both trial files succeed against the state they will be applied on.
- **`npm run build`:** ✅ passes. **`npm test`:** ✅ 76/76, across:
  - `tests/admin-question-types.test.jsx` (picker, rules, CSV / AI / paste
    rejection, wizard drafts, mapping);
  - `tests/feedback-moderation.test.jsx` (form validation and states, list
    mapping, detail actions).
- **Lint:** no new warnings in the changed files.

### Open items

1. **Push order:** `20261027090000` (block subjective), then
   `20261027100000`–`100300` (feedback), after the student files
   `20261026100*`. Run each trial file first.
2. **Function names:** the new RPC names (`student_submit_feedback`,
   `list_moderation_items`, …) aren't in `docs/ADMIN_ON_EXISTING_DB.md` §4. The
   feedback preflight checks they don't clash.
3. **Re-enabling subjective questions:** needs a grading workflow, then
   `SUBJECTIVE_ENABLED = true` and the rollback script (or a new migration).
4. **Re-enabling AI:** needs `ai-generate-test` deployed with a provider key,
   then `AI_ENABLED = true`.

---

## Student test series, auth and student portal (written, nothing applied)

This covers three phases, all files only. None of the five `20261026100*_student_*`
migrations is applied.

**Assumption:** the five files were never applied. They were untracked and
uncommitted, so they were fixed in place. If `npx supabase migration list` shows
them as remote, the fixes must move to new files instead.

### A. Database: `20261026100000`–`100400` (student RPCs)

| File | What |
|---|---|
| `20261026100000_student_preflight.sql` | Read-only preflight. It collects every problem in one error: ~100 lead / admin columns; `quiz_answers.selected_option_ids` is an array; Batch 1–2 helpers exist; `quiz_attempts.status` allows in_progress / submitted / timed_out; clashes for both tables, all 26 function names (any overload) and the two `quiz_admin` columns. |
| `20261026100100_student_tables.sql` | `attempt_proctor_events` (FK to `quiz_attempts`, CASCADE, indexed `(attempt_id, occurred_at)`), `attempt_reports` (pk = FK, CASCADE). RLS on, no policies, no grants. `quiz_admin.max_violations int default 3`, `quiz_admin.instructions_extra text` (our table). |
| `20261026100200_student_rpc_series.sql` | Helpers `adm_student_uid`, `adm_student_writer_uid`, `adm_student_series`, `adm_student_is_enrolled`, `adm_live_series`, `adm_series_card`; RPCs `public_list_series`, `public_get_series`, `student_list_series`, `student_get_series`, `student_enroll`, `student_my_series`. |
| `20261026100300_student_rpc_exam.sql` | Helpers `adm_attempt_deadline`, `adm_test_window`, `adm_attempt_question_order`, `adm_report_bucket`, `adm_finalize_attempt`; RPCs `student_get_test_intro`, `student_start_attempt`, `student_save_answer`, `student_log_proctor_event`, `student_submit_attempt`, `student_get_report`. |
| `20261026100400_student_rpc_dashboard.sql` | `student_my_history`, `student_get_stats`, `student_dashboard`. |
| `supabase/tests/student_rpcs.sql` | 34 checks with fixtures, rolled back. **Local / disposable database only** (it inserts into `auth.users`). |
| `docs/trial_run.sql` | The five student files only, inside `begin; … rollback;`. The 29 admin files are applied, and their preflights would now fail on clashes. |
| `docs/STUDENT_RPC_CONTRACT.md` | Every RPC, its parameters, the returned JSON (captured from a real run), error codes, scoring and report rules. |
| `scripts/admin_indexes_concurrently.sql` | Adds 3 student indexes on lead tables: `quiz_attempts (student_id, quiz_id, started_at desc)`, `quiz_answers (attempt_id, question_id)`, `enrollments (student_id, course_id) where is_active`. |
| `scripts/admin_verify_push*.sql` | Regenerated from every `2026…_admin_*` and `2026…_student_*` file: 33 tables, 265 function names. Anon may call `submit_callback_request`, `public_list_series` and `public_get_series`. |

**Rules.**
- **Caller:** the student is always `auth.uid()`.
- **Grants:** every `student_*` RPC is revoked from public / anon and granted to
  authenticated. Every `adm_*` helper is revoked from all browser roles. The
  `public_*` pair is granted to anon.
- **What students can see:** live series only (published, active, admin status
  published or no admin row, not deleted, not past `available_until`), and
  published tests only.
- **Access:** a direct enrolment (not revoked, not expired) or a lead course
  enrolment (never the hidden house course). Admin-created series on the house
  course now reach students through these RPCs (this answers open item 2 of
  "Live status" for the student side).
- **Paid series:** `0A000`, STUB: needs payments model (F4).
- **Scoring and report rules:** in `docs/STUDENT_RPC_CONTRACT.md`.

**Bugs fixed in the earlier draft:**
- **Answer leak:** `student_start_attempt` returned the options of fill-in-blank
  and short-answer questions. Those options *are* the accepted / model answers,
  so the answer key went to the student.
- **Report submitted the test:** `student_get_report` was STABLE but called the
  submit function, which writes. It would fail at runtime, and if it had worked,
  merely opening a report would have submitted a running attempt.
- **Rolled-back timeout:** `student_save_answer` set `timed_out` and then raised
  an error, which rolled the update back.
- **Ungraded timeout:** `student_start_attempt` marked expired attempts
  `timed_out` without grading them.
- **Wrong order:** question and option order compared `sort_order` as text
  (10 before 2), and so did test order in `public_get_series`.
- **Multi-choice comparison:** sorted-array equality of option ids, which depends
  on collation. It's now a set comparison.
- **Short answers:** auto-marked by text match, including against the
  placeholder "Manual grading: see rubric". They're now always pending review.
- **Missing checks:** no check that the series was still published, of its
  availability window or the custom quiz window, of blocked accounts or of
  expired enrolments. Concurrent starts could exceed the attempt limit (now
  serialized with an advisory lock).
- **Revocations:** a revoked enrolment could be re-activated by the student.
- **Duplicate series:** `student_my_series` / `student_dashboard` listed a series
  twice for students with both kinds of access.
- **Search:** `%` and `_` acted as wildcards.
- **Stats:** accuracy counted pending answers as wrong; rank tie-break was
  arbitrary.
- **Answer visibility:** the lead's `quizzes.show_answers_after` was ignored. It
  now decides whether correct answers and explanations appear.
- **Double violations:** one tab switch (blur + visibilitychange) counted as two.
  There's now a 3-second debounce, and informational events aren't counted.
- **Unknown column type:** `quiz_answers.selected_option_ids` is shown only as
  `ARRAY` in the dump. Writes now use `::uuid[]`, which works for both `uuid[]`
  and `text[]` columns.

**Checks run (no real database).**
- **Postgres 17 parser:** 5 files plus the trial; 54 function / DO bodies,
  0 errors.
- **Hardening:** 269 function definitions; `search_path` pinned everywhere, and
  every non-`adm_` function is SECURITY DEFINER.
- **Executed in PGlite**, an in-memory WASM Postgres in the scratchpad that
  touches no real database:
  - lead schema from `existing_Schema.sql`, plus stand-ins for Supabase's roles,
    default grants, `auth.uid()`, storage and pg_cron;
  - **all 35 migrations apply** in order (29 admin + allowlist + 5 student);
  - `supabase/tests/student_rpcs.sql` passes all 34 checks, with
    `selected_option_ids` as `text[]` **and** as `uuid[]`;
  - `scripts/admin_verify_push_editor.sql` gives 14/14 PASS;
  - `docs/trial_run.sql` succeeds on a database at the live state (admin +
    allowlist applied).

  PGlite is not Supabase: the lead's RLS policies, real auth and pg_cron weren't
  exercised.

### B. Auth (frontend, Supabase Auth)

- **Files:**
  - `src/auth/services/authApi.js`: signUp (emailRedirectTo `/auth/callback`),
    signInWithPassword, Google (checks `/auth/v1/settings` first and shows a
    message if the provider is off), resetPasswordForEmail (to
    `/reset-password`), updateUser, logout; `authErrorMessage` maps errors.
  - `src/auth/pages/AuthCallback.jsx`: new, `/auth/callback`; routes by role.
  - `Login.jsx` (email only, Google), `Register.jsx` (password checklist),
    `ForgotPassword.jsx`, `ResetPassword.jsx` (states: loading / expired /
    form / success).
  - `src/auth/utils/validators.js`, `src/auth/routes.jsx`.
- **`src/services/profileService.js`:** `ensureProfile`. Insert-or-ignore,
  concurrent calls share one request, role is always `student`, Google name and
  avatar come from metadata.
- **`src/context/AuthContext.jsx`:** one `onAuthStateChange` source
  (INITIAL_SESSION covers reload). Profile work is deferred out of the callback
  (Supabase can deadlock if it's awaited there). It exposes `user`, `role`,
  `loading`, `recovery`, `error` and `logout` (signs out and clears per-user
  storage). `setUser` remains only for the mock teacher / regional-head flows.
- **Routing:**
  - `ProtectedRoute` waits for `loading` and redirects by role.
  - `utils/roles.homePathForUser`: student → `/student/dashboard`, admin /
    super_admin → `/admin/logindashboard` (`/admin` has no index route).
  - `Navbar`: "go to homepage" now really signs out.
- **Removed:** the OTP flow (`OtpVerification.jsx`, `auth/components/OtpInput.jsx`,
  `components/ui/OtpInput.jsx`, already deleted by the earlier attempt) and
  DEMO_MODE in auth. The Apple sign-in button is gone; the "App Store, coming
  soon" badges on the landing page and footer stay, since they aren't sign-in.
- **Docs:** `docs/AUTH_SETUP.md`. Google sign-in and forgot / reset password are
  marked **UNTESTED** until the dashboard is configured.

### C. Student portal (frontend)

- **Services:** `services/studentRpc.js` (admin-style error normalization, the
  builder is awaited), `studentSeriesApi.js`, `attemptApi.js`, `profileApi.js`
  (own `profiles` / `student_profiles` rows).
- **Hooks:** `useStudentData`, `useAttemptRunner` (state machine: server
  deadline + clock offset, debounced autosave, resume, auto-submit at zero,
  flushes pending saves before submit), `useProctor` (fullscreen,
  visibilitychange, blur, fullscreen exit, copy / cut / paste, contextmenu, each
  sent to `student_log_proctor_event`).
- **Pages:** `Dashboard`, `SeriesList` and `SeriesDetail` (student and public
  modes), `TestIntro` (the "I understand" checkbox gates Start), `TestRunner`
  (palette, mark for review, timer, blocking violation warning, submit
  confirmation), `TestReport`, `History`, `MyTests`, `Account`, `ComingSoon`.
- **Components:** `PageState`, `SeriesCard` (on `ColorBlockCard`).
- **Landing:** `FeaturedSeries` (`public_list_series`).
- **Routes:** `src/portals/student/routes.jsx`, `src/public/routes.jsx`. Old
  discovery URLs redirect to the series list and keep `?q=`.
- **Nav:** `StudentLayout` shows Dashboard, Test Series (Browse / My Tests /
  History) and Account.
- **Tests:** `tests/student-tests.test.jsx` (runner state machine, timer, resume,
  auto-submit, proctor handlers → API, report pending / skipped states) and
  `tests/auth-flow.test.jsx`. `npm test`: 49/49. `npm run build`: passes.

### Assumptions

1. **Streaks** use calendar days in Asia/Kolkata.
2. **Rank and percentile** cover every finished attempt of the test, including
   other attempts by the same student. They're a snapshot at submission.
3. **Unanswered subjective questions** count 0 toward `max_score`; answered ones
   are pending and left out.
4. **`multi_select`** in the start response reveals that a question has more than
   one correct option (for checkboxes), not which ones.
5. **Grace periods:** saves get 10 seconds past the deadline; a submit more than
   15 seconds after it is `timed_out`.

### Open items (need the lead)

1. **The lead's RLS on `quiz_question_options`, `quiz_attempts` and
   `quiz_answers`.** If students can select `quiz_question_options.is_correct`,
   or insert / update their own attempts and answers through PostgREST, they can
   bypass these RPCs: read answers or forge scores. Check the lead's policies.
   We may not change them.
2. **The profile insert depends on lead RLS.** The app inserts its own `profiles`
   row (role `student`) and `student_profiles` row. If the lead's RLS refuses
   that, sign-up fails with a clear message, and the lead needs an insert policy
   or a signup trigger (their decision).
3. **Manual grading:** pending answers stay pending. No educator / admin grading
   RPC exists yet.
4. **Payments (F4):** paid series can't be enrolled in.
5. **Per-question time** isn't tracked (`time_spent_secs` is always `null`).
6. **Indexes:** run the 3 new statements in `scripts/admin_indexes_concurrently.sql`
   after the push.
7. **Course quizzes** (`quizzes.series_id` null) aren't covered by the student
   RPCs.

---

## Admin allowlist (`20261026090000`, written, not applied)

### The problem

`adm_is_platform_admin()` trusted `profiles.role` alone, and the lead's RLS lets
users update their own `profiles` row, `role` included. Anyone could set their
own role to `admin` and pass every admin RPC.

### The fix

The fix changes only our own objects. A user is an admin only when **both** of
these hold:
1. they have a row in `public.adm_admin_users`;
2. their `profiles.role` is still `admin` or `super_admin`.

Removing either one revokes access.

### Files

| File | What |
|---|---|
| `supabase/migrations/20261026090000_admin_allowlist.sql` | See "Objects" below. |
| `docs/trial_run_20261026090000.sql` | This migration only, inside `begin; … rollback;`. |
| `supabase/functions/_shared/auth.ts` | `requireAdmin()` calls the `adm_is_platform_admin` RPC with the caller's JWT. It no longer reads `profiles.role`. |
| `supabase/functions/_shared/roles.ts` | Comment only: role values for display, not for authorization. No longer re-exported from `auth.ts`. |
| `src/layouts/AdminLayout.jsx` | Still routes on the role, then confirms with `adm_is_platform_admin()` before rendering. It renders nothing while checking, and redirects to `/` if the check is false or fails. |
| `tests/admin-roles.test.jsx` | Adds a test: a self-promoted user (role `admin`, server says no) is redirected. |
| `scripts/admin_verify_push*.sql` | Regenerated from every `2026…_admin_*` file: 31 tables, 239 function names. `adm_list_admins` is allowed for authenticated in check 6. |

### Objects in the migration

- **Preflight (read-only).** It aborts, listing every problem at once, if:
  - a function it replaces or calls is missing;
  - `auth.users`, one of our tables, or a `profiles` column it reads is
    missing;
  - `adm_admin_users`, `adm_is_admin_user` or `adm_list_admins` already exists;
  - no admin profile exists to backfill.
- **`adm_admin_users`:**
  - columns: `user_id` (pk, references `auth.users`, on delete cascade),
    `created_at`, and `created_by` (a plain uuid, audit only);
  - RLS is on, with no policies;
  - anon and authenticated have no table privileges;
  - backfilled from `profiles where role in ('admin', 'super_admin')`.
- **`adm_is_admin_user(uuid)`:** the single check (allowlist row and admin
  role). It's internal and revoked from every role.
- **`adm_is_platform_admin()`:** replaced. It now returns
  `adm_is_admin_user(auth.uid())`, with the same signature, SECURITY DEFINER,
  `search_path` and grants as before.
- **Updated automatically,** because they call `adm_require_admin()` /
  `adm_is_platform_admin()`:
  - every admin RPC, including `get_admin_me`, `record_login` and
    `touch_session`;
  - the two `question-images` storage policies.
- **Replaced, because they read `profiles.role` directly:**
  - `record_logout(text)`: admin auth events only for real admins;
  - `adm_resolve_audience(...)`: the `admins` audience uses the allowlist;
  - `assign_support_ticket(uuid, uuid)`: the assignee must pass the check.
- **`adm_list_admins()`:** a new read-only RPC, admin only. It returns
  `{admins: [...], role_without_allowlist: [...]}`:
  - `admins[].active = false` means the user is allowlisted but their role is no
    longer admin;
  - `role_without_allowlist` lists profiles that claim an admin role but aren't
    admins. Review it now and then.
- **Not changed:** the one-off house-course owner pick (`20261025110200`,
  already applied), and the preflights. Neither is an authorization check.

### How to add an admin

Both steps are needed, in the SQL editor, with the lead's approval. Order
doesn't matter, and the user has no admin access until both are done.

```sql
-- 1. the allowlist row (created_by = your own user id, for the audit trail)
insert into public.adm_admin_users (user_id, created_by)
values ('<new admin user uuid>', '<your user uuid>')
on conflict (user_id) do nothing;

-- 2. the profile role (a lead table)
update public.profiles set role = 'admin' where id = '<new admin user uuid>';  -- or 'super_admin'
```

The user must already exist in `auth.users` (they have signed up, or been
invited), because of the foreign key.

**To remove an admin:**
`delete from public.adm_admin_users where user_id = '<uuid>';`. That takes
effect on their next request. Changing their profile role back is optional,
because either step alone revokes access.

### Before applying

1. **Review the backfill.** Anyone who has already set their own role to admin
   would be allowlisted:
   `select id, email, full_name, role, created_at from public.profiles where role in ('admin', 'super_admin') order by created_at;`
2. **Run `docs/trial_run_20261026090000.sql`.** Expect "Success. No rows
   returned".
3. **Push.** With approval, `npx supabase db push` applies only this new
   version.
4. **Verify.** `scripts/admin_verify_push_editor.sql` should show every row
   PASS (31 tables, 239 function names). Then sign in to `/admin`, and check
   that `adm_list_admins()` returns the expected admins and an empty
   `role_without_allowlist`.

### Checks run (nothing applied)

- **SQL parser (Postgres 17, offline):** the migration has 23 statements and the
  trial file 25; 14 function / DO bodies across both, 0 errors.
- **Hardening:** 243 function definitions across all `2026…` files, 0 problems.
- **`npm run build`:** ✅ passes.
- **`npm test`:** ✅ 12/12.
- **`oxlint` on the changed files:** one warning, on the route-change effect
  that was already in `AdminLayout.jsx`, not on the new code.

### Rollback

Rollback SQL is in the migration header. It restores the four 20261025
definitions exactly, then drops `adm_list_admins`, `adm_is_admin_user` and the
table.

---

## Batch 1: foundation and people (written, awaiting review)

### Facts checked before writing

| Fact | Source | Result |
|---|---|---|
| F1 `profiles.role` values | `constraints.csv` line 2 | ✅ matches. The preflight re-checks it byte-for-byte. |
| F2 no CHECK on `educator_profiles.verification_status` | `constraints.csv` (no such row) | ✅ no CHECK. The "single 'verified' row" claim is data and isn't in any export; taken as given. |
| F3 no trigger on `auth.users` / `profiles` | — | ⚠️ No trigger export in `docs/db_inspection/`; taken as given. |
| F4 no orders/payments/refunds/payouts | `existing_Schema.sql` | ✅ none in the dump. Other schemas aren't exported; taken as given. |
| F5 quiz CHECKs | `constraints.csv` lines 25–27 | ✅ matches. Re-checked by the preflight. |
| F6 `notifications.category` | `constraints.csv` line 30 | ✅ matches. Re-checked by the preflight. |
| F7 callback / courses / doc_type / support statuses | `constraints.csv` lines 8, 35, 41, 42 | ✅ matches. Re-checked by the preflight. |
| F8 NOT NULLs | `existing_Schema.sql` (the CSV holds CHECK constraints only) | ✅ `test_series.course_id`, `educator_profiles.full_name/phone/location/verification_status` are NOT NULL. |
| F9 admin read-only RLS on authoring tables | — | ⚠️ No policy export; taken as given. Batch 1 doesn't touch those tables. |

Exports that are missing: functions, policies, triggers, storage buckets,
PK/FK/UNIQUE/NOT NULL constraints. `constraints.csv` contains CHECK
constraints only.

### Files written

| File | Contents |
|---|---|
| `supabase/migrations/20261025100000_admin_preflight.sql` | Read-only `do $$` assertions. Aborts if: any of ~110 lead columns are missing; 9 CHECK definitions differ from F1/F5/F6/F7; no `admin`/`super_admin` profile exists; any table, sequence, function or added column this batch creates already exists. |
| `20261025100100_admin_helpers.sql` | Sequences, `adm_*` helpers (access checks, audit, formatting, date ranges). |
| `20261025100200_admin_lookups.sql` | `regions` (+36 rows), `admin_nav_items` (+17 rows, routes from `routes.jsx`), `report_types` (+4 rows), `platform_settings.dashboard_quote` (`on conflict do nothing`). |
| `20261025100300_admin_extend_lead_tables.sql` | Nullable ADD COLUMNs on `callback_requests` (11), `institutions` (1), `educator_verification_docs` (2), plus the code/state backfills. |
| `20261025100400_admin_people_tables.sql` | 8 people tables, their triggers and indexes, 5 helpers that need them, RLS. |
| `20261025100500_admin_people_backfill.sql` | One-time `students` / `educator_admin_state` rows from `profiles`. |
| `20261025100600_admin_rpc_shell_dashboard.sql` | Login/session, sidebar, search, notepad, dashboard RPCs. |
| `20261025100700_admin_rpc_students.sql` | Student Management RPCs. |
| `20261025100800_admin_rpc_educators.sql` | Educator Management, documents and invite RPCs. |
| `20261025100900_admin_rpc_security.sql` | Sessions, revocation, auth-event log. |
| `scripts/admin_indexes_concurrently.sql` | 5 indexes on lead tables. Manual, outside a transaction, needs the lead's approval. |
| `src/portals/admin/services/studentsApi.js` | All direct table access replaced with RPCs. |
| `src/portals/admin/services/educatorsApi.js` | `updateDocument` now uses an RPC. The detail mapper supplies safe defaults for the profile tabs. |
| `src/portals/admin/services/securityApi.js` | `sessions` now uses an RPC (the table is RPC-only now). |

No page components changed.

### Objects created

- **Tables (11):** `regions`, `admin_nav_items`, `report_types`, `students`,
  `student_block_history`, `educator_admin_state`, `educator_invites`,
  `user_geo`, `admin_auth_events`, `user_sessions`, `admin_notes`.
  - All have RLS enabled with **no policies** and all privileges revoked from
    `anon` / `authenticated`. They are reachable only through SECURITY DEFINER
    RPCs.
- **Sequences (3):** `adm_student_code_seq`, `adm_educator_code_seq`,
  `adm_callback_code_seq`.
- **Internal helpers (21, not callable from the browser):**
  `adm_require_admin`, `adm_is_service_role`, `adm_actor_role`, `adm_audit`,
  `adm_touch_updated_at`, `adm_educator_verification_key`, `adm_initials`,
  `adm_like`, `adm_current_session_id`, `adm_normalize_phone`,
  `adm_phone_display`, `adm_resolve_date_range`, `adm_ensure_student`,
  `adm_ensure_educator_state`, `adm_is_account_blocked`,
  `adm_end_user_sessions`, `adm_open_assignment_count`,
  `adm_cumulative_counts`, `adm_stat_card`, `adm_grade_matches`,
  `adm_educator_base`.
  - Plus `adm_is_platform_admin`, which is granted to `authenticated` so it
    can be used in future policies on this port's own tables.
- **Browser-callable RPCs (38):** all SECURITY DEFINER, with
  `set search_path = public, extensions` and an admin check first.
  - Shell: `get_admin_me`, `record_login`, `record_logout` (any signed-in
    role), `touch_session`, `get_admin_nav`, `global_search`.
  - Notepad: `list_my_notes`, `add_admin_note`, `toggle_admin_note`,
    `update_admin_note`, `delete_admin_note`, `clear_done_notes`.
  - Dashboard: `get_admin_dashboard`, `get_dashboard_header`,
    `get_dashboard_stats`, `get_dashboard_revenue` (D1 stub),
    `get_pending_educator_verifications`, `get_series_approvals`,
    `get_top_series`, `get_students_by_region`.
  - Students: `get_student_stats`, `list_students`, `get_student_detail`,
    `block_student`, `unblock_student`.
  - Educators: `list_educators`, `get_educator_stats`, `get_educator_detail`,
    `set_educator_verification`, `set_educator_account_status`,
    `delete_educator` (soft), `create_educator_invites`,
    `list_educator_documents`, `review_educator_document`.
  - Security: `list_active_sessions`, `revoke_user_sessions`,
    `sign_out_other_devices`, `list_auth_events`.
- **Service-role only (1):** `register_educator`.

### Lead objects read

`profiles`, `student_profiles`, `educator_profiles`,
`educator_verification_docs`, `institutions`, `callback_requests`,
`moderation_reports`, `platform_settings`, `audit_logs`, `courses`,
`enrollments`, `lessons`, `lesson_progress`, `course_reviews`, `test_series`,
`quizzes`, `quiz_attempts`. The preflight also reads the catalogue:
`information_schema.columns`, `pg_constraint`, `pg_proc`.

### Lead objects touched

**By migrations:**
- `callback_requests`: +11 nullable columns (`code`, `organization`,
  `assigned_to`, `contacted_at`, `contacted_by`, `closed_at`, `closed_by`,
  `submitted_from`, `ip_hash`, `user_agent`, `updated_at`). `code` is
  backfilled as `CB-1001…` in `created_at` order.
- `institutions`: +`state_code`, backfilled where `state` matches a region
  name or code.
- `educator_verification_docs`: +`review_note`, +`verified_by`.
- `platform_settings`: one row `dashboard_quote` (`on conflict do nothing`).
- No constraints, defaults, FKs, indexes, triggers, RLS changes or grants on
  any lead table.

**At runtime, through RPCs:**
- `educator_profiles.verification_status`, `verified_at`, `verified_by`,
  `rejected_reason` (`set_educator_verification`; values limited to
  pending / verified / rejected).
- `educator_verification_docs.is_verified`, `verified_at`, `verified_by`,
  `review_note` (`review_educator_document`).
- `profiles` + `educator_profiles` inserts (`register_educator`, service role,
  D8).
- `audit_logs` inserts (`adm_audit`).

### Decisions applied and defects fixed

- **D5:** `adm_is_platform_admin()` (`admin`, `super_admin`) everywhere. The
  lead's `is_admin()` is never called or replaced.
- **D6:** block and suspend are app-level only. Sessions are ended in
  `user_sessions`; no SQL touches `auth`.
- **D7:** only pending / verified / rejected are written to
  `educator_profiles`. `under_review` / `changes_requested` live in
  `educator_admin_state.review_state`. Output keys match `statusMaps.js` and
  `EducatorVerification.jsx`, so the lead's existing 'verified' row reads as
  verified.
- **D8:** backfill plus lazy upserts (`adm_ensure_*`); list RPCs LEFT JOIN and
  treat a missing row as active. No triggers.
- **D9:** login/logout events go to `admin_auth_events`; business actions go to
  `audit_logs` (actor_id, actor_role, action, target_type, target_id,
  before_state, after_state, reason).
- **Appendix fixes:**
  - The callbacks badge counts `status = 'new'`.
  - The moderation badge reads `moderation_reports`.
  - Approvals use `deadline`, not `due_date`.
  - No `series_enrollments.user_id`.
  - `mark_notification_read` is not defined in this batch (it comes once, in
    Batch 3).
  - `get_educator_stats` now returns an object. The archived version returned a
    one-row table that `EducatorVerification.jsx` couldn't read.
- **`record_logout`** never fails for students or educators. It only records
  events for admins.

### Checks run

- `npm run build`: ✅ passes (only the existing chunk-size warning).
- `npm test`: ✅ 7/7 pass.
- `npx oxlint src/portals/admin/services`: ✅ no findings.
- **SQL parse check (no database):**
  - `@libpg-query/parser` (the real Postgres 17 parser, installed in the
    scratchpad only) parsed all 11 SQL files and **66 function/DO bodies**
    (PL/pgSQL, SQL, and the `$q$` dynamic-SQL strings) with 0 errors.
  - The checker was confirmed to catch planted syntax errors.
  - **This is syntax only.** Column names, types and privileges are first
    checked for real by `npx supabase db push --dry-run` / a disposable
    project.

### Assumptions (please confirm)

1. **A1. Definer RPCs bypass the lead's RLS.** SECURITY DEFINER RPCs run as the
   migration role (`postgres`), which owns or bypasses RLS on the lead's
   tables. If any lead table has `FORCE ROW LEVEL SECURITY`, these RPCs would
   be filtered by the lead's policies. Check with
   `select relname from pg_class where relforcerowsecurity;`.
2. **A2. Array element types.** `educator_profiles.subjects` / `languages` are
   text-compatible arrays (the dump only says `ARRAY`).
3. **A3. JWT session id.** Supabase JWTs carry a `session_id` claim (supabase-js
   v2). If one doesn't, session tracking is skipped silently; nothing fails.
4. **A4. Default function grants.** Supabase default privileges grant EXECUTE
   on new functions to `anon`/`authenticated`; every file revokes them
   explicitly per signature.
5. **A5. CHECK formatting.** The preflight compares CHECK text exactly. A
   different Postgres version could format them differently and make the
   preflight abort. That is a safe failure; the fix is to update the strings.
6. **A6. Registration date.** `profiles.created_at` is used as the
   registration / joined date.
7. **A7. Late callback rows.** Callback rows the lead's own code inserts after
   this migration have `code = NULL`. Batch 3's callback RPCs must assign a
   code on first admin action and display a fallback until then.

### Contracts later batches must honour

These are needed because `create or replace` is only allowed on names the
preflight proves new, so Batch 1 functions can't be rewritten later.

- **`test_assignments` (Batch 2)** must have `id`, `series_id`, `educator_id`,
  `test_name`, `deadline date`, and `status text` with the values `assigned`,
  `in_progress`, `submitted`, `under_review`, `revision_requested`,
  `approved`, `rejected`, `completed`, `cancelled`. `get_admin_nav`,
  `get_series_approvals` and `adm_open_assignment_count` read it dynamically.
- **`admin_series_enrollments` (Batch 2)** must have `series_id`, `student_id`
  and `enrolled_at`. `get_student_detail` reads it dynamically.
- **Series soft delete (Batch 2)** must also set `test_series.is_active =
  false`. `global_search`, the dashboard stats and `get_top_series` filter on
  `is_active`.
- **Batch 2 and Batch 3** each start with their own preflight file for the
  names they create.

### Unsupported or stubbed after Batch 1

- **Dashboard revenue:** zero buckets (D1).
- **Students by Region:** empty until `user_geo` rows exist. There is no UI to
  set them yet, and the lead's data has no student→state link.
- **Educator profile tabs:** Students, Performance, Payments and Communication
  are empty or zero.
- **Document "View/Download":** still calls storage directly; the
  signed-URL Edge Function comes in Batch 4.
- **Refresh-token revocation:** `revoke_user_sessions` and
  `sign_out_other_devices` only end sessions in the app's table. The real
  revocation goes in the Edge Function in Batch 4.
- **Bulk/individual educator invites:** the DB part is done; the Edge Function
  update is Batch 4.
- **Test-series parts:** approvals, the series badge and open-assignment counts
  read 0 until Batch 2.
- **Still calling `supabase.from(...)`:** `testSeriesApi.js` and
  `assignmentsApi.js`, which are Batch 2 scope.
- **Dead code:** `adminApi.js` still exports unused `studentsApi` /
  `educatorsApi` objects. Left untouched.

### Review checklist for Batch 1

- [ ] The preflight's column list matches what you expect the lead's database
      to have.
- [ ] The preflight's CHECK strings are identical to `constraints.csv`.
- [ ] You agree that no FK/default/constraint is added to lead tables (the
      `callback_requests.assigned_to` etc. integrity is enforced in RPCs).
- [ ] You agree the `callback_requests.code` backfill (`CB-1001…`) is
      acceptable on live rows.
- [ ] The `institutions.state_code` backfill rule (match by state name or
      2-letter code) is acceptable.
- [ ] RPC-only tables (RLS on, no policies) are acceptable for all 11 new
      tables.
- [ ] `register_educator` should be service-role only.
- [ ] Soft delete for educators (`account_status = 'deleted'`) is acceptable.
- [ ] `set_educator_verification` leaves `verified_at` / `verified_by` alone on
      rejection.
- [ ] Admin `record_logout` events are recorded for admins only.
- [ ] Run the A1 check: `select relname from pg_class where relforcerowsecurity;`.
- [ ] Before anything is applied: `npx supabase db push --dry-run` against the
      lead's project, with the lead's approval.

---

## Batch 2: test authoring (written, awaiting review)

### Files written

| File | Contents |
|---|---|
| `supabase/migrations/20261025110000_admin_b2_preflight.sql` | Read-only checks. Aborts if Batch 1 isn't applied, ~70 lead authoring/course columns are missing, or no admin profile exists. Then collects **every** clash (each overload of a taken function name with its signature, tables/sequences, house-course slug or setting, `question-images` bucket or policies) and raises one error listing them all. |
| `20261025110100_admin_b2_authoring_tables.sql` | `test_series_admin`, `quiz_admin`, `test_sections`, `ai_test_jobs`, `ai_generated_questions`, `quiz_question_admin`, `question_similarity_matches`, `admin_series_enrollments`, `adm_series_code_seq`; the `question-images` bucket with 2 policies for that bucket only. |
| `20261025110200_admin_b2_house_course.sql` | D2: one `courses` row plus the `platform_settings.admin_house_course_id` row. |
| `20261025110300_admin_b2_assignment_tables.sql` | `series_requests`, `test_assignments` (merged final shape), `assignment_status_progress` (+9 rows), `assignment_comments`, `assignment_history`, `assignment_notifications`, 2 sequences. |
| `20261025110400_admin_b2_authoring_helpers.sql` | 28 internal helpers: read models, type mapping, question/option writers, copy/delete, series→lead flag sync, availability writer. |
| `20261025110500_admin_rpc_test_series.sql` | 12 series RPCs. |
| `20261025110600_admin_rpc_tests_questions.sql` | 14 test/section/question/option RPCs. |
| `20261025110700_admin_rpc_assignments.sql` | 14 assignment RPCs. |
| `20261025110800_admin_rpc_tracker.sql` | 9 tracker/similarity RPCs + 2 helpers. |
| `20261025110900_admin_rpc_performance.sql` | 8 analytics RPCs + 2 helpers. |
| `scripts/admin_indexes_concurrently.sql` | +6 indexes on `quizzes`, `quiz_questions`, `quiz_attempts`, `quiz_answers`, `test_series`. |
| `src/portals/admin/services/testSeriesApi.js` | All direct table access replaced with RPCs. Mappers read the new JSON shape (`options` instead of `question_options`). Adds `duplicateTest`. |
| `src/portals/admin/services/assignmentsApi.js` | `requests`, `eligibleEducators` and `series` now use RPCs. |

`trackerApi.js` and `performanceApi.js` needed no change. **No admin service
file calls `supabase.from(...)` any more** (checked with grep). No page
components changed.

### RPCs (57 browser-callable, all SECURITY DEFINER with the admin check first)

- **Series:** `get_test_series_stats`, `list_test_series`, `get_test_series`
  (series + tests + sections + questions + options in one call),
  `create_test_series`, `update_test_series`, `delete_test_series` (soft),
  `adm_publish_test_series` (renamed, see Batch 2 revision 1),
  `duplicate_test_series`, `save_wizard_draft`,
  `discard_wizard_draft`, `series_name_exists`, `upsert_test_series_full`.
- **Tests:** `create_test`, `update_test`, `delete_test`, `duplicate_test`,
  `set_test_status` (publish / unpublish).
- **Sections:** `create_test_section`, `update_test_section`,
  `delete_test_section`.
- **Questions:** `create_question`, `update_question`, `delete_question`.
- **Options:** `create_question_option`, `update_question_option`,
  `delete_question_option`.
- **Assignments:** `list_assignments`, `get_assignment_detail`,
  `list_series_requests`, `list_eligible_educators`, `list_series_options`,
  `create_assignments`, `update_assignment_requirements`, `reassign_educator`,
  `extend_deadline`, `cancel_assignment`, `start_review`, `review_submission`,
  `assign_request`, `reject_request`.
- **Tracker:** `get_tracker_stats`, `list_series_tracker`,
  `get_series_tracker_detail`, `detect_repeated_questions`,
  `list_repeated_matches`, `get_match_counts`, `mark_match_reviewed`,
  `dismiss_match`, `flag_match_confirmed`.
- **Analytics:** `get_tpa_filter_options`, `get_tpa_summary`,
  `get_tpa_subject_scores`, `get_tpa_series_engagement`,
  `get_tpa_test_comparison`, `get_tpa_leaderboard`, `export_tpa_rows`,
  `log_export`.

**Changed against the archived contract.** The JSON callers still get the
same key names; these are the deliberate differences:

- `get_test_series_stats`, `get_tracker_stats` and `get_tpa_summary` return
  **objects**. The archived versions returned one-row tables, and the pages
  (`TestSeries.jsx`, `TestSeriesTracker.jsx`, `TestPerformanceAnalytics.jsx`)
  read objects, so those cards always showed 0.
- **The `p_educator` filter** in the analytics RPCs is now `text` and accepts
  an educator id *or* name, because the page sends names. Tracker rows carry an
  extra `seriesId` key, because the page looks rows up by `g.seriesId`.
- **New RPCs replace direct reads/writes** (D4): `list_series_requests`,
  `list_eligible_educators`, `list_series_options`, and all of the
  series/test/section/question/option CRUD functions.

### Lead objects touched

**By migrations:**
- `courses`: one row (slug `platform-test-series-house`, `status 'draft'`, all
  NOT NULL columns filled explicitly, `educator_id` = the oldest
  admin/super_admin). Guarded by `WHERE NOT EXISTS`.
- `platform_settings`: one row `admin_house_course_id` (`ON CONFLICT DO
  NOTHING`).
- `storage.buckets`: one row `question-images`, and two policies on
  `storage.objects` limited to that bucket.
- No DDL on any lead table.

**At runtime, through the RPCs only:**
- `test_series`: insert on the house course; update of `title`,
  `description`, `instructions`, `is_published`, `is_active`,
  `available_from`, `available_until`, `updated_at`.
- `quizzes`: insert / update / delete. Admin series only get deletes, and only
  when no attempts exist.
- `quiz_questions` and `quiz_question_options`: insert / update / delete.
  Refused once `quiz_answers` exist.
- `audit_logs`: insert.

### Lead objects read

`test_series`, `quizzes`, `quiz_questions`, `quiz_question_options`,
`quiz_attempts`, `quiz_answers`, `courses`, `categories`, `enrollments`,
`profiles`, `educator_profiles`, `platform_settings`, plus `storage.buckets`
and `pg_policies` in the preflight.

### Question-type mapping (D3)

The original type is kept in `quiz_question_admin.admin_type` and returned to
the UI unchanged.

| UI / archived type | Lead `question_type` | Lossy? |
|---|---|---|
| `objective`, `mcq`, `mcq_single`, `single` | `multiple_choice` (one correct) | no |
| `mcq_multi`, `multi_select` | `multiple_choice` with several `is_correct` options | **yes**: the lead's scorer may treat `multiple_choice` as single-answer |
| `true_false` | `true_false` (True/False options created if none are given) | no |
| `numerical`, `numeric`, `fill_blank` | `fill_in_blank` + one correct option (accepted answer, else model answer, else `Manual grading: see rubric`) | **yes** for `numerical`: no numeric tolerance or units |
| `short_answer` | `short_answer` + one correct option (same fallback) | no, unless the placeholder is used |
| `subjective`, `long_answer`, `descriptive` | `short_answer` + one correct option (model answer, else `Manual grading: see rubric`) + `needs_manual_grading = true` (our table only) | **yes**: the lead's app doesn't know it needs manual grading, and an auto-grader would compare against the model answer or placeholder |

**Other lossy points.** These live only in the extension tables and are
invisible to the lead's student app:
- Per-test `draft` / `published` status. **The lead's `quizzes` table has no
  status, so the student app shows every quiz of a published series, drafts
  included.**
- Negative marks.
- Sections.
- Question and option images.
- Difficulty, subject and topic per question.
- Shuffle options.
- Per-test open/close windows and `scheduled_at`.
- Monthly limits, access days and late-submission grace.

**Option letters** are derived from position, so skipped blank options shift
the letters. The text and correct flags are preserved.

**Passing marks** are stored as a percentage in `quizzes.passing_score`,
rounded to 2 decimals.

### Assumptions (please confirm)

1. **B2-A1. The house course stays hidden.** It is `draft` and owned by the
   oldest admin, so admin-created series on it are invisible in the lead's
   catalogue. Students have no lead-side path to these series yet;
   `admin_series_enrollments` waits for the payments port (D1).
2. **B2-A2. Editing the lead's own series.** Series on a real course are
   editable test by test. The wizard's "replace everything" mode is refused for
   them. An admin row is created lazily from their current state. Dates,
   description and instructions are written to the lead's own columns only
   when the admin changes them.
3. **B2-A3. Scheduled go-live needs cron** (revision 2). A series with a
   future `go_live_at` is `scheduled` with `is_published = false`.
   `release_scheduled_series()` publishes it once `go_live_at` has passed.
   **Batch 3's cron file must schedule it every 5 minutes.**
4. **B2-A4. Publish rule = the lead's rule** (revision 1). Same checks and
   messages as the lead's `publish_test_series(uuid, boolean)`. The archived
   extra requirements (audience, grade, exam, level, language, two options per
   objective question) are dropped.
5. **B2-A5. What counts as an attempt.** Analytics count `quiz_attempts` with
   status `submitted` or `timed_out` and a non-null `percentage`. Minutes come
   from `time_taken_secs`.
6. **B2-A6. Repeated-question detection** needs `pg_trgm`. It raises a clear
   error if the extension is missing, and only scans questions of series
   quizzes.
7. **B2-A7. `scheduledAt` strings** from `datetime-local` inputs carry no time
   zone, so they are read in the database session's time zone (UTC on
   Supabase).
8. **B2-A8. Index dependency.** `scripts/admin_indexes_concurrently.sql`
   creates an index on `quiz_questions` that uses `adm_norm_text()`. Drop that
   index before dropping the function.

### Unsupported / not wired after Batch 2

- **The test question editor is still on mock data.** `TestDetail.jsx` reads
  `testSeriesMock` and never calls the API. The RPCs and the
  `testSeriesApi.*Question` / `*Option` functions exist, but wiring them needs a
  page change, which is out of scope under D4.
- **The AI Test Builder is still on mock data.** `AITestBuilder.jsx` is
  mock-backed. The `ai_test_jobs` / `ai_generated_questions` tables exist; no
  save-to-series RPC was written because nothing calls one.
- **Educator-side assignment actions** (start, submit) belong to the teacher
  portal. Assignments can't reach `submitted` from the admin side alone.
- **Pre-existing page bug, not fixed (pages are off-limits).**
  `TestPerformanceAnalytics.jsx` line 217 reads `lbSeries` in a dependency
  array before `const [lbSeries, …] = useState(…)` on line 234. That throws a
  ReferenceError on every render, so the analytics page can't load whatever the
  backend does. The fix is moving line 234 above line 217. **Please approve
  that one-line page change.**
- **Batch 2 money parts:** series pricing is stored, but enrolments, revenue and
  amount-paid are zero until payments exist (D1).

### Checks run

- `npm run build`: ✅ passes.
- `npm test`: ✅ 7/7 pass.
- `npx oxlint src/portals/admin/services`: ✅ no findings.
- **SQL parse (Postgres 17 parser, no database):** all 20 migration files plus
  the index script; **159 function/DO bodies, 0 errors**.
  - It caught one real error: `position` used as a `RETURNS TABLE` column name
    is a syntax error. Renamed to `test_position`.
  - Column names, types and privileges still need
    `npx supabase db push --dry-run` / a disposable project.

### Review checklist for Batch 2

- [ ] The house course: draft, owned by the oldest admin, title
      "Platform test series (internal)".
- [ ] Per-test draft status not being visible to the lead's student app:
      accept, or ask the lead for a `quizzes` status column.
- [ ] The lossy type mappings above.
- [ ] The publish rule (B2-A4) and the revision 1 items below.
- [ ] Refusing deletes and option replacement once attempts or answers exist.
- [ ] Two storage policies on `storage.objects` for `question-images` only:
      admins write, any signed-in user reads.
- [ ] Approve the one-line fix in `TestPerformanceAnalytics.jsx`, and decide
      whether `TestDetail.jsx` should be wired to the question RPCs (page
      change).

### Batch 2 revision 1: the lead's `publish_test_series` clash

The Batch 2 preflight found `publish_test_series(uuid, boolean)` already in the
lead's database. That function is the lead's and is never created or
replaced. Nothing has been applied, so the Batch 2 files were edited in place.

**1. Rename to `adm_publish_test_series(p_id uuid, p_publish boolean default true)`.**
Every occurrence changed:

| File | Occurrence |
|---|---|
| `supabase/migrations/20261025110500_admin_rpc_test_series.sql` | header RPC list; ROLLBACK `drop function … adm_publish_test_series(uuid, boolean)`; the definition; the internal `perform public.adm_publish_test_series(sid, true)` in `upsert_test_series_full`; the `revoke` and the `grant` (now `(uuid, boolean)`); the `create_test_series` comment |
| `supabase/migrations/20261025110000_admin_b2_preflight.sql` | the name list (`publish_test_series` → `adm_publish_test_series`) |
| `src/portals/admin/services/testSeriesApi.js` | `publishSeries` calls `adm_publish_test_series` with `{ p_id, p_publish: true }` |
| `supabase/tests/admin_rpcs.sql` | the required-signature list and the missing-series guard (3 lines) |
| `docs/ADMIN_ON_EXISTING_DB.md` | the RPC support row |
| `docs/PORT_PROGRESS.md` | the Batch 2 RPC list (this file) |
| `docs/trial_run.sql` | regenerated from the migrations (it is their concatenation inside `begin … rollback`) |
| `supabase/functions/*` | **no occurrences**, nothing changed |

Bare `publish_test_series` now appears only in comments that name the lead's function.

**2. Same validation as the lead, both flags set.** Checks, in the lead's order
and with its messages: `Test series not found.`; `The closing time must be
after the opening time.`; `"<title>" has no questions.`; `"<title>" has N
question(s) without a correct answer.`; `Add at least one test before
publishing.`. It sets `test_series.is_published = p_publish` **and**
`test_series_admin.status` (`published` / `scheduled`, or `draft` when
`p_publish = false`). It inserts no notifications. It returns the lead's shape
`{series_id, is_published, tests}` plus `status`. `set_test_status('published')`
uses the same per-test messages, through `adm_validate_quiz_for_publish`.

Consequences:
- **Every question needs a correct option, as in the lead's rule.** As of
  revision 2, every text-answer question gets one automatically, so these
  questions no longer block publishing.
- The archived "at least two options" rule is gone. The lead doesn't have it.

**3. Lead columns are the source of truth.** All target columns exist in
`docs/existing_Schema.sql`; **none are missing**.

| Wizard / form field | Lead column |
|---|---|
| series description / about | `test_series.description` |
| series instructions | `test_series.instructions` (new optional `instructions` key; the wizard UI has no such field today) |
| availability start / end | `test_series.available_from` / `available_until` (Asia/Kolkata days, close day inclusive) |
| active / archived / soft-deleted | `test_series.is_active` (soft delete → `false`) |
| published | `test_series.is_published` (`scheduled` keeps it `false` until release, revision 2) |
| test instructions | `quizzes.description` (`quizzes` has no `instructions` column) |
| duration | `quizzes.time_limit_mins` |
| attempt limit | `quizzes.max_attempts` |
| pass percent | `quizzes.passing_score` |
| shuffle questions | `quizzes.shuffle_questions` |
| order | `quizzes.series_sort_order` (`position` key) |
| show answers | `quizzes.show_answers_after` (new `showAnswersAfter` key, checked against `submission` / `passing` / `never`; returned as `show_answers_after`) |

`test_series_admin` **lost** `availability_mode`, `start_date`, `end_date` and
the `test_series_admin_window` CHECK. The mode is derived (`window` when
`available_until` is set). `start_date` / `end_date` in the read model are the
lead columns' dates. It **keeps** only columns the lead's `test_series` has no
equivalent for: `code`, `status`, `pricing`, `price_inr`, `level`, `exam`,
`languages`, `build_deadline`, `wizard_state`, `go_live_mode` / `go_live_at`,
`deleted_at`, `subject_category_id`. Also kept, because the lead has no
column for them either: `subject_label`, `grade`, `who_for`, `audience`,
`syllabus`, `start_method`, `monthly_limit`, `access_days`, `late_allowed`,
`late_grace_minutes`, `cover_path`, `published_at`, `created_by`. Say if any of
these should go.

New helper `adm_set_series_availability(uuid, date, date)` writes the window.
`adm_sync_series_to_lead(uuid)` now syncs only `is_published` / `is_active`
(its date argument is gone).

*(Superseded by revision 2: go-live is no longer written into
`available_from`.)*

**4. Preflight collects every clash.** Both preflights
(`20261025100000`, `20261025110000`) now list every overload of every
taken function name as `name(args)` from `pg_proc` joined to `pg_namespace`.
They use no `to_regproc` / `to_regprocedure` (the Batch 1 presence check
moved to `pg_proc` too). The Batch 2 preflight reports function, table /
sequence, house-course, bucket and policy clashes in **one** error.

Offline coverage check (scratchpad `coverage.mjs`): every
`create function | table | sequence | view public.X` in all 18 non-preflight
`20261025*` files appears in its batch's preflight list. 181 names, 0 missing,
0 defined in two files. A live clash can only be found by the preflight
itself, because no inventory of the lead's functions is on disk
(`existing_Schema.sql` has tables only).

**Divergence to note:** the lead's version notifies a course's active
enrolments when a series is first published. Ours doesn't, as instructed.
For series on a **real** (lead) course, publishing from the admin portal
therefore sends no `course_update` notification.

**Checks:** `npm run build` ✅; `npm test` ✅ 7/7; SQL parse: 20 files, 158
function/DO bodies, 0 errors (one preflight DO block fewer, one helper more).
Nothing was applied to any database.

### Batch 2 revision 2: text answers always publishable; go-live kept out of `available_from`

Files edited in place, since nothing has been applied:
`20261025110000_admin_b2_preflight.sql`, `20261025110400_admin_b2_authoring_helpers.sql`,
`20261025110500_admin_rpc_test_series.sql`, `20261025110600_admin_rpc_tests_questions.sql`,
and the regenerated `docs/trial_run.sql`.

**1. Text-answer questions are always publishable.**
- **New helper `adm_text_answer(jsonb)`.** It picks the single correct option
  in this order:
  1. the accepted answer (`correctAnswer` / `answer` / `correctAnswers[0]`);
  2. the model answer (`modelAnswer` / `model_answer`);
  3. the literal `Manual grading: see rubric`.
- **It never returns null.** Every `fill_in_blank` / `short_answer` question,
  including those mapped from `subjective` / `long_answer` / `descriptive`, gets
  exactly one correct option. `needs_manual_grading` stays in
  `quiz_question_admin`.
- **Where it applies:**
  - `adm_insert_options`, used by `create_question`, `create_test` (with
    questions) and `upsert_test_series_full`. That covers wizard saves and
    CSV / AI / paste imports, which all go through the wizard RPC.
  - `update_question`, which rewrites the option when the type is (or becomes) a
    text type, or when `correctAnswer` / `answer` / `modelAnswer` /
    `model_answer` changes.
  - `adm_copy_quiz`, used by `duplicate_test` and `duplicate_test_series`. A
    copied text question with no correct option (for example, one written by the
    lead's app) gets the placeholder.
- **Guards:** `update_question_option` refuses to un-mark that option, and
  `delete_question_option` refuses to delete the last correct option of a text
  question. Without these, a later edit could make the question unpublishable
  again.
- **No model-answer field in the admin UI today.** `modelAnswer` is
  accepted, but the editor never sends it, so subjective questions currently
  get the placeholder.

**2. Go-live is separate from the access window.**
- **The access window only.** `available_from` / `available_until` hold just the
  access window. `adm_set_series_availability` no longer pushes
  `available_from` to `go_live_at`.
- **Go-live** lives only in `test_series_admin.go_live_at`.
- **`adm_publish_test_series`:**
  - A future go-live sets `status = 'scheduled'` and keeps
    `test_series.is_published = false`. Otherwise it sets `published` /
    `is_published = true`.
  - It returns the real `is_published`.
  - Assignment completion and `published_at` wait until the series is actually
    live.
- **`adm_sync_series_to_lead`** publishes only `status = 'published'`. Before,
  it also published `scheduled`.
- **The read model** reports `sa.status` as stored, so a series stays
  `scheduled` until it is released. The old "go_live_at passed → reads as
  published" shortcut is gone. Lead-owned rows without an admin row are no
  longer shown as `scheduled` because of a future `available_from`; that is now
  only the `upcoming` timeline.
- **`adm_ensure_series_admin`** seeds `go_live_mode = 'now'`, because the lead
  has no go-live concept.
- **New `release_scheduled_series() returns int`.** It is SECURITY DEFINER with
  no admin check, revoked from public / anon / authenticated, and granted to
  `postgres`, `service_role` only. For `scheduled`, non-deleted series with
  `go_live_at <= now()`, it:
  - sets `status = 'published'` and fills `published_at`;
  - sets `test_series.is_published = true`;
  - completes approved assignments for their quizzes;
  - returns how many series it released.
- **Batch 3's cron file must schedule `select public.release_scheduled_series();`
  every 5 minutes.** Until it exists, scheduled series stay unpublished, so
  go-live can lag by up to 5 minutes.
- **Preflight** now also checks `adm_text_answer` and `release_scheduled_series`.

**3. Checks**
- `docs/trial_run.sql` was regenerated: `begin;`, then all 20 `20261025*` files
  in order, then `rollback;`. Its last line is `rollback;` (verified).
- SQL parse: 20 migration files and the regenerated `trial_run.sql`, **160
  function/DO bodies, 0 errors**.
- Name coverage: 183 names, 0 missing from the preflights.
- `npm run build` ✅; `npm test` ✅ 7/7.
- Nothing was applied to any database.

---

## Batch 3: commerce stubs, reports, notifications, callbacks, support tickets, cron (written, awaiting review)

### Files written

| File | Contents |
|---|---|
| `supabase/migrations/20261025120000_admin_b3_preflight.sql` | Read-only checks. Aborts if: Batches 1–2 are missing; ~60 lead columns are missing (`notifications`, `support_tickets`, `support_ticket_replies`, `callback_requests` incl. Batch 1 ADDs, `enrollments`, `student_profiles`, `categories`, `profiles`); the `support_tickets` priority / category CHECKs differ from `constraints.csv`; or **pg_cron is not enabled**. Then it collects **every** clash: each overload of all 84 function names, plus the 5 table names, in one error. |
| `20261025120100_admin_b3_tables.sql` | `report_runs`, `notification_campaigns`, `notification_recipients` (delivery and email state, `campaign_id`), `notification_campaign_events`, `callback_activity`. RLS on, no policies, no table grants for anon / authenticated. |
| `20261025120200_admin_rpc_commerce_stubs.sql` | 32 D1 stubs plus 2 helpers (`adm_payments_stub`, `adm_range_options`). |
| `20261025120300_admin_rpc_reports.sql` | Reports Builder: 5 RPCs, 4 per-type helpers, and `purge_expired_report_results` (cron). |
| `20261025120400_admin_rpc_notifications.sql` | Campaigns (D10): 13 RPCs, 5 helpers, plus `dispatch_due_notifications` (cron) and `record_email_results` (service role). |
| `20261025120500_admin_rpc_callbacks.sql` | 7 admin callback RPCs, 3 helpers, and `submit_callback_request` (anon). |
| `20261025120600_admin_rpc_support_tickets.sql` | D11: 7 RPCs and 1 helper over the lead's `support_tickets` / `support_ticket_replies`. |
| `20261025120700_admin_maintenance.sql` | `purge_old_admin_auth_events()`: admin_auth_events older than 180 days, ended user_sessions older than 90 days. |
| `20261025120800_admin_cron.sql` | 5 pg_cron jobs, safe to run twice (see below). |
| `scripts/admin_indexes_concurrently.sql` | +4 lead-table indexes: `notifications` campaign rows (×2), `support_tickets`, `support_ticket_replies`. |
| `src/portals/admin/services/supportTicketsApi.js` | **New** service for the ticket RPCs. |
| `docs/ADMIN_BACKEND_TODO.md` | Batch 3 follow-ups, including the D11 tickets tab. |
| `docs/trial_run.sql` | Regenerated: `begin;`, all 29 files, then `rollback;` (last line verified). |

**Edits to earlier batches** (nothing has been applied):
- **Batch 2 tracker (`20261025110800`).** The detection body moved into
  `adm_detect_repeated_questions()`, which has no admin check and is executable
  by postgres / service_role only, so cron can run it.
  `detect_repeated_questions()` (the admin button) now checks admin, then calls
  it. The Batch 2 preflight lists the new name, and the ROLLBACK is updated.
- **Batch 1 dashboard (`20261025100600`).** The revenue stub and the nav
  `refunds` badge now carry the `STUB: needs payments model (F4)` comment. No
  logic changed.

**Frontend:** service files only. `supportTicketsApi.js` is new. No other
service needed changes; every Batch 3 RPC keeps the archived name and
parameter names. **No page components changed**, and no fields were renamed.

### D1 commerce stubs (each marked `STUB: needs payments model (F4)`)

All of them check admin first and read no tables otherwise. Reads return the
archived keys and columns with zeros, nulls or empty arrays. Writes raise
SQLSTATE `0A000` "… is not available yet: the platform has no payments model
(F4)". Archived enum parameters become `text`.

| Service | Reads (zero / empty, same shape) | Writes (raise 0A000) |
|---|---|---|
| `discountsApi.js` | `list_discounts` (table), `get_discount_stats` {total, active, scheduled, expired, inactive, archived, total_redemptions, total_discount_given_inr}, `get_discount` (null), `get_discount_analytics` {kpis{…5}, active_discounts, daily[], top_discounts[], by_series[], by_offer_type[]}, `list_discount_history` (table), `export_discount_redemptions` (10 columns) | `create_discount`, `update_discount`, `set_discount_status` |
| `transactionsApi.js` | `list_transactions`, `get_transaction_stats` {total_revenue_inr, total_transactions, avg_value_inr}, `get_transaction_filter_options` {educators[], series[], methods[], min/max_amount_inr, first/last_date}, `get_transaction` (null), `export_transactions` (12 columns) | `mark_payment_paid`, `mark_payment_refunded` |
| `refundsApi.js` | `list_pending_refunds`, `list_refund_history`, `get_refund_stats` {pending_count, pending_amount_inr, approved_count, approved_amount_inr, rejected_count, gateway_failed}, `export_refunds` (15 columns) | `request_refund`, `approve_refund`, `reject_refund` (`process` stays the Edge Function placeholder) |
| `financialApi.js` | `get_financial_summary` {range, gross_revenue_inr, transactions, refunds_inr, payouts_paid_inr, net_revenue_inr, platform_fees_inr, pending_payouts_inr, payment_performance{…}}, `get_revenue_trend` (zero buckets), `get_financial_analytics` (summary + trend), `get_financial_range_options` (static) | — |
| `regionalApi.js` | `get_regional_summary` {range, regions_tracked 0, institutions 0, total_revenue_inr 0, top_region null, avg_growth_pct null}, `get_regional_trend` (zero buckets), `get_revenue_by_region` (empty), `list_region_comparison` (empty), `get_regional_filter_options` (All India + ranges) | — |
| dashboard (Batch 1) | `get_dashboard_revenue` (zero buckets), nav `refunds` badge 0 | — |

### Reports (real data; revenue columns = 0)

| Report | Source | Revenue columns |
|---|---|---|
| enrollment | `admin_series_enrollments` plus the lead's `enrollments` for series on a real course (same access model as `adm_series_students`); educators from `adm_series_educators` | `amount_paid_inr` = 0 |
| test_series | `adm_series_rows` (`test_series`, `test_series_admin`, `courses`, `categories`); enrolments from `adm_series_students` | `revenue_inr` = 0 |
| educators | `adm_educator_base` (verification under_review / changes_requested reported as `pending`) plus `test_assignments` | `sales`, `earnings_inr` = 0 |
| students | `profiles`, `student_profiles.grade`, `students.account_status`; enrolments = lead `enrollments` + `admin_series_enrollments` | `total_spent_inr` = 0 |

- **Filter options:** series (`adm_series_rows`), educators, subjects (active
  `categories`) and grades (distinct `student_profiles.grade`).
- **Behaviour:** snapshots expire after 7 days, CSV export goes through
  `log_export`, and blank or `all` filters mean "All".

### Notification campaigns (D10)

- **Tables:** campaigns live in `notification_campaigns`. Publishing fans out
  one row per recipient into the **lead's `notifications`** (`user_id`, mapped
  `category`, `title`, `body`, `action_url`,
  `reference_type = 'notification_campaign'`, `reference_id = campaign id`), plus
  one delivery row in `notification_recipients`.
- **Category map:** announcement → announcement; system, policy, alert → system.
- **Audiences:**
  - learners: students not blocked;
  - educators: admin `account_status` active;
  - admins: admin + super_admin;
  - series_enrolled: `adm_series_students`;
  - selected_users: existing profiles.
- **Opened:** the lead's `is_read`.
- **The bell** (`NotificationsPanel.jsx`, `AdminTopbar.jsx`):
  - `list_notifications` rows add the caller's own `read_at` and `opened_count`.
  - `mark_notification_read(p_id = campaign id)` and
    `mark_all_notifications_read` touch only the caller's campaign rows.
  - `get_my_unread_notification_count` counts unread rows of published
    campaigns.
- **Scheduled campaigns** go out through `dispatch_due_notifications()` (cron,
  every minute). A failure (for example, an empty audience) puts the campaign
  back to draft and logs a `dispatch_failed` event.
- **`record_email_results(p_notification_id, p_results)`** is service-role only,
  for the email Edge Function (Batch 4 updates its embed to
  `notification_campaigns` / `campaign_id`).

### Callbacks (lead `callback_requests`, F7 statuses)

- **Codes (Batch 1 contract):** the public form assigns `CB-<n>` immediately.
  Rows the lead's own site inserts show the fallback `CB-NEW-xxxx` until the
  first admin action (status change or note) assigns a real code.
- **Sources:** the lead's `source` is free text. The four archived keys are
  recognised and anything else reads as `other`.
- **Phone:** search compares digits; display formatting applies to +91 numbers
  only.
- **`submit_callback_request`** is the only anon-callable RPC in this batch. It
  has a honeypot, phone / email / length validation, merges a repeat submission
  from the same phone within 7 days, and throttles to 3 per phone per 24h.
- **Every status change** is written to `callback_activity` and `audit_logs`.

### Support tickets (D11, F7 statuses)

- **RPCs:** stats, list (search / status / category / priority / assignee /
  sort), detail with the full thread (internal notes included), status
  (`resolved_at` set on resolved / closed and cleared on reopen; an optional
  note becomes an internal reply), priority, assign (admins only; null
  unassigns), and reply (public or internal).
- **Audit:** every write is audited.
- **No UI tab.** It needs a page change, so it is listed in
  `docs/ADMIN_BACKEND_TODO.md`.

### Cron (`20261025120800`)

| Job (all `adm_`-prefixed) | Schedule | Command |
|---|---|---|
| `adm_release_scheduled_series` (**required**) | `*/5 * * * *` | `select public.release_scheduled_series()` |
| `adm_dispatch_due_notifications` | `* * * * *` | `select public.dispatch_due_notifications()` |
| `adm_detect_repeated_questions` | `0 2 * * *` | `select public.adm_detect_repeated_questions()` |
| `adm_purge_expired_report_results` | `30 2 * * *` | `select public.purge_expired_report_results()` |
| `adm_purge_old_admin_auth_events` | `0 3 * * *` | `select public.purge_old_admin_auth_events()` |

- **Safe to run twice:** each job is removed with
  `cron.unschedule(jobid) from cron.job where jobname = <ours>`, then scheduled
  again.
- **No lead job is touched:** only these five names are read or changed.
- **No extension is created:** without pg_cron, the preflight (and the cron file
  itself) abort with a clear message.
- **Times are in pg_cron's time zone** (GMT by default): 02:00 GMT = 07:30 IST.
- **The cron-called functions** have no admin check and are executable only by
  `postgres` / `service_role`.

### Lead objects

**Touched by migrations:** none. There is no DDL on lead tables. The cron file
writes `cron.job` rows only for the five `adm_` jobs.

**Written at runtime, through the RPCs only:**
- `notifications`: fan-out inserts, and `is_read` / `read_at` on the caller's
  own campaign rows.
- `callback_requests`: public-form inserts, plus status / contact / close /
  `code` / `updated_at` updates.
- `support_tickets`: status, priority, `assigned_to`, `resolved_at`,
  `updated_at`.
- `support_ticket_replies`: inserts.
- `audit_logs`: inserts.

**Read:** `profiles`, `student_profiles`, `enrollments`, `courses`,
`categories`, `test_series`, `quizzes` (through the read models),
`educator_profiles`, `notifications`, `callback_requests`, `support_tickets`,
`support_ticket_replies`. The preflight also reads `pg_constraint` and
`pg_extension`.

### Assumptions (please confirm)

1. **B3-A1. pg_cron must be enabled before Batch 3.** It is required by Batch 2's
   scheduled go-live. If it isn't, the preflight stops the batch before anything
   is created.
2. **B3-A2. Notification preferences: resolved** in the final pass (section B
   below).
3. **B3-A3. The admin bell lists campaigns**, not every lead notification an
   admin has. This matches the archived contract.
4. **B3-A4. Archiving hides a campaign from the admin list and bell**, but
   recipients' inbox rows stay in the lead's table.
5. **B3-A5. Enrollment report rows.** A course enrolment gives one row per
   series on that course, so `enrollment_id` repeats.
6. **B3-A6. Foreign keys to lead tables.** Our tables have FKs to `profiles`,
   `callback_requests`, `test_series`, `quizzes` and others. This applies to
   Batches 1–3. Postgres implements an FK with *internal* referential-integrity
   triggers on the referenced table (`pg_trigger.tgisinternal = true`), so the
   lead will see them on `profiles` and `callback_requests`. They aren't user
   triggers (F3 / D8 are about user triggers), but confirm with the lead. The
   alternative is to drop the FKs and enforce references in the RPCs. The final
   pass audited every one of them (section A below).
7. **B3-A7. No views.** "Views over lead tables" were written as internal
   SECURITY DEFINER read-model functions (`adm_callback_rows`,
   `adm_ticket_rows`, …). Views in `public` would be exposed through PostgREST.

### Unsupported / not wired after Batch 3

- **Commerce:** every money screen shows zeros, and its actions raise
  `0A000` (D1).
- **Notifications:** no campaign create/edit form. `Notifications.jsx` renders the
  RPC-backed `NotificationsPanel`; the earlier "mock-backed" note was wrong (only
  its header comment is stale).
- **Support tickets:** the tab was added in the final pass (section D).
- **Unused export:** `adminApi.js` still exports an unused `educatorsApi` whose
  parameter names (`p_educator_id`, `p_status`) don't match the Batch 1 RPCs.
  Nothing imports it; `services/educatorsApi.js` is the one in use. It is left
  untouched.

### Checks run

- **SQL parse** (Postgres 17 parser, no database): 29 migration files and the
  regenerated `trial_run.sql`; **248 function/DO bodies, 0 errors**.
- **Name coverage:** 273 names, every one listed in its batch's preflight, none
  defined in two files.
- `npm run build` ✅; `npm test` ✅ 7/7; `npx oxlint src/portals/admin/services` ✅
  no findings.
- No admin service calls `supabase.from(...)`.
- **Not checked:** column names, types and privileges against a real database.
  They still need `npx supabase db push --dry-run` against the lead's project,
  with the lead's approval.
- Nothing was applied to any database.

### Review checklist for Batch 3

- [ ] Enable pg_cron (B3-A1), or accept that the preflight will stop Batch 3.
- [ ] The category mapping (policy / alert → system) and the audience
      definitions.
- [ ] The notification-preferences question (B3-A2).
- [ ] The internal FK triggers on lead tables (B3-A6).
- [ ] The cron times (GMT).
- [ ] Commerce write actions raising `0A000` rather than failing silently.
- [x] Tickets tab on `/admin/supporttickets` (added in the final pass).

---

## Final pass: FK audit, preferences, Batch 4, approved UI work (nothing applied)

The trial run of `docs/trial_run.sql` (`begin … rollback`) succeeded against the
lead's database. Since then, only the unapplied files below were changed.

**Missing inputs:**
- `CLAUDE.md` is empty (0 bytes), so it lists no forbidden commands. The rules
  from the port brief were followed: no `db push`, no `db reset`, no SQL against
  any database, no deploy.
- `COPILOT_PORT_TO_EXISTING_DB.md` doesn't exist in the repository.
- `docs/db_inspection/` has only `constraints.csv` (no `buckets.csv`).

### A. Foreign-key audit

- **Scope:** every FK from our tables to a lead table, 42 in total, checked by a
  scratchpad script (`fkcheck.mjs`).
- **ON DELETE:** each is now CASCADE, or SET NULL on a nullable column.
- **Indexes:** each referencing column is indexed in our own migration, either as
  the primary key, the leading column of a unique constraint or index, or a
  dedicated index.

**Changed ON DELETE (1):**
- `test_assignments.educator_id → profiles`: NO ACTION → **CASCADE**. It's
  NOT NULL, and assignments are our own rows. (`20261025110300`)

**New indexes on lead-FK columns (24):**

| File | Indexes |
|---|---|
| `20261025100400` | `students.blocked_by`, `student_block_history.by_admin`, `educator_invites.user_id`, `educator_invites.invited_by`, `user_geo.institution_id`, `user_sessions.user_id` (full; the existing index was partial on open sessions) |
| `20261025110100` | `test_series_admin.subject_category_id`, `.created_by`, `ai_test_jobs.subject_id`, `.series_id`, `.test_id`, `question_similarity_matches.question_a_id`, `.question_b_id`, `.reviewed_by` |
| `20261025110300` | `series_requests.series_id`, `test_assignments.created_by`, `assignment_comments.question_id`, `.author_id`, `assignment_history.by_user` |
| `20261025120100` | `notification_campaigns.created_by`, `.updated_by`, `notification_recipients.user_id`, `notification_campaign_events.actor_id`, `callback_activity.actor_id` |

Plus two on columns that reference our own tables, for the same reason:
`quiz_question_admin.ai_job_id` and `test_assignments.request_id`. The indexes
on nullable columns are partial (`where col is not null`); equality lookups
during FK actions can still use them.

**Already compliant:** the remaining FKs were already CASCADE / SET NULL with a
PK, unique or leading-column index. `notification_recipients.inbox_notification_id`
deliberately has no FK. Our-to-our FKs `user_geo.state_code → regions` and
`report_runs.report_type → report_types` keep NO ACTION, because lookup rows
must not disappear.

### B. Notification preferences

- **Where:** `adm_publish_campaign` (`20261025120400`) reads the lead's
  `notification_preferences(user_id, category, in_app, email)`.
- **In-app:**
  - `announcement` campaigns skip recipients whose row has `in_app = false`;
  - `system` notices (campaign category system / policy / alert) are always
    delivered.
- **Email:** follows `email` for the mapped category, for both kinds.
- **No preference row:** the column defaults apply (true).
- **No channel left:** a user gets no recipient row. If nobody remains, publishing
  fails with "No recipients … after notification preferences".
- **Counts:** `delivered_count` and `email_queued` are real counts.
- **Preflight:** checks the four preference columns.
- **At send time:** `send-notification-emails` re-checks `email`.

### C. Batch 4: frontend roles and Edge Functions (nothing deployed)

**Roles (D13):**
- `src/utils/roles.js` maps `super_admin → admin` and adds `ADMIN_DB_ROLES`,
  `isAdminDbRole` and `canUseAdminPortal`.
- `AuthContext` keeps `dbRole`.
- `AdminLayout` uses `canUseAdminPortal`.
- The Edge Functions' `_shared/auth.ts` `requireAdmin` accepts admin and
  super_admin through the new dependency-free `_shared/roles.ts`. `auth.ts` also
  gains `requireServiceRole`.
- **Tests:** `tests/admin-roles.test.jsx` adds 4 (mapping, portal check, Edge
  role check, `AdminLayout` rendering for a super_admin).

**Edge Functions:**

| Function | Change |
|---|---|
| `create-educator-invites` | Rewritten. `create_educator_invites` de-duplicates (existing profile or open invite → `skipped`). Then `inviteUserByEmail` (an existing auth user → `failed: An account with this email already exists in Auth.`). Then the service-role `register_educator`, which inserts `profiles` (role educator), `educator_profiles` (phone or `''`, `Not provided`, `pending`, 0 / 0) and `educator_admin_state`. If registration fails, the auth user is deleted again. Returns `{created, skipped, failed, results[]}`. It never writes `under_review`. |
| `revoke-user-sessions` | Uses the `revoke_user_sessions` RPC, plus Admin API `signOut` for the caller's own token (`scope` global / others). **Gap:** `signOut` needs the target user's access token, so another user's refresh tokens can't be revoked with it. The response says `tokens_revoked: false`. No SQL touches the auth schema. |
| `send-notification-emails` | Resend through `fetch` (`RESEND_API_KEY`, `EMAIL_FROM`). Reads `notification_campaigns` / `campaign_id`, re-checks the email preference (opted-out rows become `not_requested`), and records results with `record_email_results`. Auth: service-role bearer, or `x-cron-secret`. |
| `sign-educator-document` (new) | Admin check, then a service-role signed URL for `educator_verification_docs.doc_url` (by `documentId` or `path`; only paths in that table). The bucket comes from **`EDUCATOR_DOCS_BUCKET`** (no `buckets.csv`), unless `doc_url` is a full storage URL. A non-storage URL is returned unchanged. |
| `payment-webhook`, `process-refund`, `ai-generate-test` | Unchanged placeholders. `payment-webhook` would hit the D1 stubs (`0A000`); `process-refund` reads `refund_requests`, which doesn't exist. |
| `supabase/config.toml` | Entries for all 7 functions. `verify_jwt = false` only for `payment-webhook` (`send-notification-emails` changed to true). |

**Frontend service changes:**
- `educatorsApi.createInvites` throws the per-row reasons when nothing was
  created, so duplicates reach the existing toast.
- `educatorsApi.signedDocumentUrl` calls `sign-educator-document` instead of
  `storage.from("educator-documents")`, a bucket name that was never verified.
- `docs/EDGE_FUNCTIONS.md` is rewritten (secrets, deploy, scheduling).

### D. Approved admin UI work

- **`TestPerformanceAnalytics.jsx`:** the `lbSeries` bug was **not** fixed
  before. It is fixed now: the `useState` moved above its first use. No other
  change.
- **`TestDetail.jsx`:** it was still on mock data and is now wired.
  - It loads with `testSeriesApi.get`, and saves through `createQuestion`,
    `updateQuestion`, `deleteQuestion`, `setTestStatus` and `publishSeries`.
  - The mock module is now imported only for constants and the pure readiness
    checks. The series check gets `availability.mode`, so always-open series
    aren't flagged for missing dates.
  - A **Model Answer** field is added to the Subjective form, which the API maps
    to short_answer / fill_blank / long_answer. It is sent as `modelAnswer` and
    becomes the single correct option; blank means the manual-grading
    placeholder. Edits keep the stored type (no `type` key).
  - `testSeriesApi.mapQuestion` now returns `storedType` and `modelAnswer`.
  - The layout is unchanged apart from that one form row, a loading state and
    the save button disabling while saving.
- **`SupportTickets.jsx`:** tabs "Callback Requests" (the existing UI, unchanged,
  moved into `CallbacksTab`) and "Support Tickets" (`TicketsTab`). The tickets
  tab has stats, search, status / priority / category filters, pagination and a
  detail modal: the thread with internal notes, reply or internal note, status,
  priority, and assign to me. It reuses the same classes (`ul-tabs`, `ul-stats`,
  `ul-set-*`, `ul-audit-modal`).

**Pages importing `../data/*Mock`:**

| Kind | Pages |
|---|---|
| Intentionally mock (as agreed) | `CourseApproval`, `RegionalHeads`, `RegionalHeadActivity`, `RegionalHeadInvite`, `RegionalHeadTeam`, `Escalations`, `ContentModeration`, `SettingsPermissions`, `InstitutionManagement`, `RegionBranchHierarchy`, `ManagementDashboards`, `AITestBuilder` |
| RPC-backed, mock import is constants / pure helpers only | `AssignEducators`, `EducatorVerification` (`SUBJECT_OPTIONS`), `TestSeries`, `TestSeriesDetail`, `TestSeriesTracker`, `TestSeriesWizard`, `TestSeriesWizardParts`, `TestDetail`, `discounts/DiscountsShared` (labels, `can`) |
| **Still reading / writing mock data (not in the agreed list)** | `UserManagement` (`useOnboardedBy`: "onboarded by" column), `discounts/DiscountOverview` and `discounts/DiscountHistory` (`useDiscountState`; commerce is a D1 stub anyway), `components/BulkImportTeachers` (`addEducator`: bulk import writes to the mock), `components/AdminTopbar` (`startRegionalHeadSync`) |

### E. Checks

- `docs/trial_run.sql` was regenerated: `begin;`, all 29
  `20261025*_admin_*.sql` files in order, `rollback;`. The last line was
  verified to be `rollback;`.
- **SQL parse** (Postgres 17 parser, offline): migrations and `trial_run.sql`,
  **248 function/DO bodies, 0 errors**.
- **Name coverage:** 273 / 273.
- **FK audit:** 42 / 42.
- `npm run build` ✅; `npm test` ✅ **11/11** (7 existing + 4 new).
- `oxlint` on changed files: no errors; the warnings are in unchanged code.
- **Re-run needed:** the trial run must be repeated, because files changed
  after the successful one (see `docs/PUSH_RUNBOOK.md`).

### F. Push runbook

`docs/PUSH_RUNBOOK.md` has:
- **The commands to run:** link, before-snapshot, trial re-run, migration list,
  dry run, push, the index script, verification, after-snapshot diff, and the
  cron health check.
- **The rollback order:** 16 steps, newest file first, then
  `migration repair --status reverted`, only with the lead.

New read-only scripts:
- **`scripts/admin_verify_push.sql`**, generated from the migrations (30 tables,
  6 sequences, 237 function names). It checks:
  - every object exists;
  - RLS is on for every one of our tables;
  - no anon / authenticated table privileges;
  - no anon execute except `submit_callback_request`;
  - no internal or server-only function is callable by authenticated;
  - `search_path` is pinned and RPCs are SECURITY DEFINER;
  - the lead's `publish_test_series(uuid, boolean)` md5 is unchanged;
  - the 5 cron jobs and the house course exist.
- **`scripts/admin_snapshot_lead.sql`**, a before / after fingerprint of public
  functions, columns, constraints, RLS flags, policies, user triggers, grants and
  `cron.job`. Rule: `diff … | grep '^<'` must print nothing.

Both scripts parse offline. The things `admin_verify_push.sql` checks against
the database were also checked statically against the source:
- every `adm_*` helper and server-only function is revoked from authenticated;
- all 237 function definitions pin `search_path`;
- every non-`adm_` function is SECURITY DEFINER.

SQL editor versions (the runbook now uses these; the psql originals are kept):
- **`scripts/admin_verify_push_editor.sql`**, generated from the same name lists.
  It is one statement with no psql meta-commands, returning 14 rows of
  `check_name`, `status` (`PASS` / `FAIL`) and `detail`.
- **`scripts/admin_snapshot_lead_editor.sql`** is one statement returning one row
  per object (`kind`, `name`, `hash`), sorted, for CSV export and diffing. It
  adds a `lead_function_def` row with the `publish_test_series(uuid, boolean)`
  md5 that verify check 9 prints.
- **`scripts/admin_indexes_concurrently.sql`**: the header now says to run each
  statement separately (the editor wraps a multi-statement run in one
  transaction). The trigram index already uses `extensions.gin_trgm_ops`.

All three parse offline as 1, 1 and 15 statements, and no line starts with a
backslash.

**GATE: ready for the human trial run and push.**

## Student onboarding after Google sign-in (2026-10-26)
- New: `src/portals/student/pages/StudentOnboarding.jsx` (3 steps: Basics, Details, Interests; skippable), `src/portals/student/utils/onboarding.js`.
- `/student/onboarding/*` now renders the wizard for signed-in students (was a redirect to /student/account). Signed-out still goes to /register.
- `AuthCallback` sends a student whose Google account was just created (first sign-in) and who has no profile details (no grade, school, phone or city) and no prior skip to onboarding, then to `?redirect=` or the dashboard.
- Saves through the existing `profileApi.save` (profiles + student_profiles, own row, existing RLS). No migrations, no new columns. "Skipped" is a localStorage flag (`ul.onboarding.skipped.<userId>`).
- Not collected (no column): parent phone, learning goal, ID upload.

## Import a full test series from CSV or Word (2026-11-22)
- Create Test Series > "Import from file" (was "Import questions"). One CSV or Word (.docx) template carries every wizard field: series details (name, about, who it's for, audience, syllabus, free/paid + price, grade, subject, exam, level, languages, build deadline, go-live, availability window, monthly limit, access days, late submissions), a Tests table (name, duration, passing %, attempts, answer upload minutes, topics, time window) and a Questions table (test + the existing question columns).
- Upload shows the row-by-row validation report plus series warnings; "Create draft from file" fills every step and opens Review, where the admin can still edit, save as draft or publish. Nothing is saved until then (same RPCs as before).
- New: `src/portals/admin/data/seriesImport.js` (templates, CSV + docx parsing, value parsing), `src/portals/admin/utils/zip.js` (tiny zip reader/writer for .docx; no new dependency). Changed: `testSeriesWizard.js` (`tableToQuestionRows`, `test` column, `CSV_FULL_MESSAGE`), `TestSeriesWizard.jsx`, `TestSeriesWizardParts.jsx` (`CsvImporter` takes `onImportSeries`). The per-test "Import CSV" modal stays questions-only.
- A CSV without [SERIES]/[TESTS]/[QUESTIONS] markers is still the old questions-only import.
- Not importable (add in the wizard): banner image, question images. Test instructions have no wizard field, so no column.
- No database, migration or RPC changes. Tests: `tests/series-import.test.jsx`; two existing tests renamed the card label.
- Open: dates accept YYYY-MM-DD or day-first DD/MM/YYYY; Excel re-saving a CSV can reformat dates, so the template says YYYY-MM-DD.

## Subjective question in the import templates (2026-11-25)
- The CSV and Word import templates (full-series and questions-only) now include a `subjective` sample row (model answer in the `correct` column, marks 5, negative 0) and a note explaining it. The old "short, long and subjective are coming soon and are rejected" note is removed (stale: `SUBJECTIVE_ENABLED` is true). Short / long answer are deliberately not shown in the templates; the importer still accepts them.
- Changed: `testSeriesWizard.js` (`CSV_TEMPLATE`), `seriesImport.js` (`QUESTION_SAMPLE`, `QUESTION_NOTES`), `tests/series-import.test.jsx` (counts + subjective assertion). No database changes.

## Create Test Series import step: Word only (2026-11-25)
- The "Import from file" step (wizard step 2) now offers only the "Word template" download. The "CSV template" button and the "Or paste CSV text" box are removed from it; the copy and the file picker (`.docx`) say Word. The per-test "Import CSV" modal (questions-only) is unchanged.
- Changed: `TestSeriesWizardParts.jsx` (`CsvImporter`, full-series mode only), `TestSeriesWizard.jsx` (step copy). A .csv file is still read if one is sent to the importer directly; the UI no longer offers it. Tests updated to upload a file instead of pasting. No database changes.

## Landing page: Meet the founders section (2026-11-25)
- New `src/public/components/landing/FoundersSection.jsx` (id `founders`), added to `LandingPage.jsx` between the educators carousel and testimonials. Four founder cards (colour-block top, portrait, role, bio, quote, focus tags) plus a founding-story band with a 2018-to-today timeline, using only the existing `--lp-*` theme, `Reveal`, `SectionHead`, `Squiggle` and the shared icons.
- All names, bios, quotes and milestones are dummy copy; portraits are placeholder male portraits (Unsplash) that fall back to initials. Social icons are static marks (no real URLs). Replace `FOUNDERS` / `MILESTONES` before launch.
- Not added to the header nav (it already has five links). No routes, data or database changes. Test: `tests/founders-section.test.jsx`.

## QA 30 Nov: re-registering after an admin delete

- **Bug:** a student deleted by an admin signs up again with the same email and still sees "deleted by the administrator". The Auth soft delete had already freed the email (checked in Auth: deleted users carry scrambled emails), so the cause was `public_account_notice`, which only read `profiles`: the old profile keeps the real email and the new sign-up has no profile row with it yet (or can't sign in before confirming the email).
- **Migration `20261130100000_admin_qa_nov30_fixes.sql`** (needs 20261130090000; NOT applied): `public_account_notice` (ours) answers `deleted: false` when a live Auth user that is not itself a deleted account holds the email. No table, RLS or lead-table change. Rollback: `scripts/rollback_20261130100000_admin_qa_nov30_fixes.sql`.
- **Open:** apply with "approved:", then retest: delete a test student, register again with the same email, confirm, sign in.
- **Edited in place 2026-12-06** (`supabase migration list --remote` showed it NOT applied, so no new migration was needed; the teammate gave full authority over it). Header note and inline `2026-12-06` comments in the file.
  - **Root cause:** the last statement of `public_account_notice` returned `'email_free', true` unconditionally, on the assumption that the early "live sign-in" check had ruled out any Auth user holding the email. That check deliberately skips Auth users with an approved deletion, so an admin-deleted account whose Auth user was only banned (still holding the address; Approve before 29 Nov, or a failed soft delete that fell back to a ban) was reported free. Sign-in, forgot password and sign-up then said "You can create a new account with this email" while Auth still refused it. `supabase/tests/qa_nov29.sql` failed on exactly this ("admin-deleted, sign-in still holding the email ... not free").
  - **Rule (one place, used by every path):** an email is free only when no `auth.users` row holds the address at all (Auth user removed, or its email scrambled by the soft delete / `deleted+<id>@deleted.invalid`). A soft-deleted Auth user that kept the address is not free either (stricter than 20261130090000, which ignored `deleted_at` rows). Only the final `return` changed; the "registered again" branch and everything else are unchanged.
  - **Client:** sign-up (`register`, `src/auth/services/authApi.js`): when Auth refuses the address the message never says "create a new account", whatever the notice says. Sign-in and forgot password use the notice as is. Help Desk > Deletion Requests (`DeletionRequestsTab.jsx`): Approve, Remove sign-in and Retry no longer assume the email is free. After the sign-in removal they check it with `accountDeletionsApi.emailFree` (`public_account_notice`). Checked free: "the email can register again". Still taken: a warning naming the email. Unknown: no claim. No Edge Function change, so nothing to deploy for this.
  - **Tests:** `supabase/tests/qa_nov29.sql` passes again; new `supabase/tests/qa_nov30.sql` covers: banned only, soft-deleted but keeping the address, scrambled, registered again with no profile yet, self-deleted. It fails on the old body. Vitest: 3 new cases in `tests/qa-nov11.test.jsx` / `tests/qa-nov29.test.jsx`. Full chain on PGlite (71 migrations): every SQL test passes except `supabase/tests/admin_rpcs.sql`, which is stale since the port commit (it expects enum-typed `create_discount(..., discount_offer_type, ..., discount_scope, ...)`; the stubs have used `text` since 20261025120200) and fails the same way without the payment migrations.
  - **Rollback** (`scripts/rollback_20261130100000_admin_qa_nov30_fixes.sql`) unchanged: it restores the 20261130090000 body verbatim, which is still the previous version. **Trial:** included at the top of `docs/trial_run_20261206_payments.sql`.

- **Series detail header (30 Nov):** the description under the title was cut after 2 lines (`line-clamp-2`); it now shows two lines with a "See more" / "See less" toggle (`SeriesSummary` in `src/portals/student/pages/SeriesDetail.jsx`). The series cards in the lists keep their short preview.

- **Test series search (30 Nov):** the list search (landing hero, `?q=`, student and public lists) now matches ignoring case, accents and punctuation, partial words and any word order (`src/utils/searchMatch.js`, used in `SeriesList.jsx`). Student mode no longer sends the search text to `student_list_series` (it loads the whole small list and filters on the client, as public mode already did); no database change. Test: `tests/search-match.test.js`.

- **Founders section, six founders (30 Nov):** `src/public/components/landing/FoundersSection.jsx` is a compact team strip: six arch portraits in one row (three per row on phones); choosing one (click, or arrow keys / Home / End) opens that founder's quote, bio, focus and profile marks in one panel below (`role=tablist` / `tabpanel`). About one card tall instead of six. Tones in fixed order: yellow, cyan, blue, orange, ink, soft blue (no new hex; rotation-4 is still unconfirmed and unused). Two new PLACEHOLDER founders (Priya Nair, Ananya Iyer) with placeholder photos, bios and quotes; the stat tiles read 90+ / 6 / 2018. Replace all of it with the real team before launch. Test updated (six tabs, selection by click and keys).

- **Landing order (30 Nov):** "Meet the founders" now comes before the "Find your test series" (class picker) section and the Test Series showcase (`src/public/pages/LandingPage.jsx`, a one-block move; no route or content change).

- **Founders section (30 Nov):** the dark "Our mission" founding-story box (and its milestones list) was removed from `FoundersSection.jsx`; the section now ends with the founder strip and panel.

- **Landing page (30 Nov):** the dark "Practise anytime, anywhere" block (device mockup, "coming soon" store badges, feature chips and the closing "Join Universal Learning" button) was removed from `LandingPage.jsx`, with its now-unused imports. `components/landing/DeviceMockup.jsx` is left in the repo, unused.

- **Founders: Deepak Gupta (30 Nov):** moved to third place and filled from his founder form (`Deepak_Gupta_Founder_Details_Filled.docx`): name, role "Co-Founder – Universal Learning Platform", focus "Educational Platform Development", quote, and photo (`public/founders/deepak-gupta.jpg`). The bio is the "Short Bio (For Website)" text supplied in chat (20 years, Class 11/12 + competitive, test-series design); the form's own bio sentence is not used. His panel adds a facts strip (20 years / Class 11 & 12 / Mathematics), bold highlights in the bio and an Expertise list; other founders stay on the simple panel (`facts` / `expertise` / `marks` are optional per founder). Open: the form says Co-Founder, the bio says Co-Lead; LinkedIn was left blank (marks stay static). Test: Deepak is third and his details render.

- **Founders: Anuragi Raman (30 Nov):** fills the second slot (replacing the Muhammad Ahmed placeholder) from `Anuragi_Details_Filled.docx`: role "Mentor", focus "Education", subtitle "Co-founder & CEO, CollegeDoors", bio and quote verbatim, photo `public/founders/anuragi-raman.jpg`, and a real LinkedIn link (opens in a new tab). His panel highlights "30 years" plus a "Studied at" pair (IIT Kharagpur, IIM Ahmedabad) in the facts strip, bolds those phrases in the bio, and lists "Experience in" chips (Ed Tech, Education system management, Corporate leadership, Entrepreneurship). Facts tiles now take an optional `tone` (ink / blue). Open: his quote is 21 words (the form's guide says max 15); the section still says "founders" and the stat tile "6 founders" while his role is Mentor. Test added.

- **Founders panel (30 Nov):** removed the sparkle star on the quote block and the X (Twitter) mark from the founder panel; only the LinkedIn mark remains (a real link where a profile URL exists). Unused `Sparkle` / `XSocialIcon` imports dropped.

- **Founders panel (30 Nov):** the left-hand quote column was removed; the founder panel is now one full-width card (thin accent bar in the founder's colour, then name / role / focus, bio with bold highlights, facts strip, expertise chips). The quote is no longer shown (the `quote` fields stay in the data, unused). Tests updated.

- **Founders portraits (30 Nov):** the arch frame, colour blocks, rings and dot patterns were removed from the founder tiles. Each tile is now a clean 4:5 portrait card with the photo filling the frame (`object-position` near the top so faces stay framed), a soft bottom fade, a thin ring (ink ring when selected) and the name / focus below, so photos with different backgrounds sit the same way. The panel's top bar is a single brand blue. Per-founder tones were dropped.

- **Founders (30 Nov):** Anuragi's portrait card shows "Mentor" under his name (`tileLabel`); the other cards still show their focus area. His panel keeps role Mentor and the Education focus tag.

- **Founders (30 Nov):** detail panel redesigned: focus tag above name, divider, "About" column with yellow-marked highlights, uniform "at a glance" stat card on the right (stacks on mobile), expertise chips under a divider; removed the "select another founder" hint.
- **Founders (30 Nov):** panel v3: stats moved to a compact 3-column strip under the header (removes tall side card and vertical gap), full-width bio with underline highlights, expertise chips inline with their label.
- **Founders (30 Nov):** removed underline highlights (key phrases now semibold ink only); bio spans the full panel width.
- **Founders (30 Nov):** expertise chips restyled: no dot, rounded-lg tags with hairline border on light grey, ink text.
- **Founders (30 Nov):** Deepak portrait card shows "Co-Founder" under his name (`tileLabel`); his panel keeps the Educational Platform Development tag.
- **Founders (30 Nov):** compacted to fit one screen: square portraits on lg, tighter spacing, header merged (name; role · subtitle; focus tag beside LinkedIn), smaller padding/bio/chips.
- **Founders (30 Nov):** declutter pass: removed focus chip from panel header, stats as open hairline strip, medium-weight highlights, lighter expertise tags without divider.
- **Founders (30 Nov):** 4th founder renamed Muhammad Ahmad, 5th renamed Rehan (placeholder bios/photos unchanged).

## Payments core, gateway-agnostic (2026-12-06)

Replaces every commerce stub (D1, F4) with a real model. Nothing calls a payment gateway, reads a key or
depends on one; the gateway, keys and client rules are not decided. **Nothing is applied, deployed or
committed.** Full contract: `docs/PAYMENTS_CORE_CONTRACT.md`.

**Files**
- Migrations (new, apply in order, after `20261130100000`):
  - `20261206090000_admin_payments_tables.sql`: preflight; sequences `adm_payment_code_seq` (ORD-),
    `adm_discount_code_seq` (DSC-), `adm_refund_code_seq` (RFD-), `adm_payout_code_seq` (PO-); tables
    `discounts`, `discount_series`, `discount_events`, `payments`, `payment_events`, `discount_redemptions`,
    `refund_requests`, `payouts` (RLS on, no policies, nothing granted to anon / authenticated, money in
    integer paise, every FK indexed, user / series FKs `ON DELETE SET NULL` with snapshot columns); the 7
    `pay_*` platform_settings rows (`on conflict do nothing`).
  - `20261206090100_admin_payments_internal.sql`: helpers `adm_pay_setting`, `adm_paise_inr`, `adm_pay_amounts`,
    `adm_pay_coupon_check`, `adm_pay_quote`, `adm_pay_refund_block`, `adm_pay_order_json`, `adm_pay_notify`,
    `adm_pay_audit`; internal API (service_role + postgres only) `adm_create_pending_payment`,
    `adm_attach_gateway_order`, `adm_complete_payment` (idempotent), `adm_fail_payment`,
    `adm_expire_stale_payments`, `adm_record_webhook_event`, `adm_record_refund_result`; the stubs
    `mark_payment_paid` / `mark_payment_refunded` replaced by service-role-only wrappers (they were granted to
    authenticated).
  - `20261206090200_admin_payments_student.sql`: `student_validate_coupon`, `student_my_orders`,
    `student_get_order`, `student_request_refund` (authenticated only, user = auth.uid()); `student_enroll` and
    `student_get_series` replaced verbatim plus marked edits (paid series → `UL402` "Please buy this series.";
    `has_access` and `price`).
  - `20261206090300_admin_payments_admin.sql`: every commerce stub (discounts, transactions, refunds, financial,
    regional), `get_dashboard_revenue`, `get_admin_nav` (refunds badge) and the four `adm_report_*` builders
    (revenue columns), same names, parameters and keys (extra keys only; listed in the contract). Helpers
    `adm_pay_ist_start`, `adm_discount_display_status`, `adm_discount_json`, `adm_pay_regional_revenue`.
- Rollback: `scripts/rollback_20261206_admin_payments.sql` (generated; restores the previous bodies verbatim:
  stubs from 20261025120200, `get_dashboard_revenue` from 20261025100600, `get_admin_nav` from 20261114090000,
  `adm_report_*` from 20261025120300, `student_enroll` / `student_get_series` from 20261026100200; drops the new
  objects and the untouched `pay_*` rows). Tested on PGlite: rollback, then the four migrations re-apply.
- Trial: `docs/trial_run_20261206_payments.sql` (`begin;` + 20261130100000 + the four migrations + `rollback;`;
  regenerated 2026-12-06; last line checked; passes on PGlite against the state up to 20261130090000, which is
  the remote state).
- Cron: `scripts/admin_payments_cron.sql` (`adm_expire_stale_payments`, `*/5 * * * *`; safe to run twice).
- Tests: `supabase/tests/payments_core.sql` (PGlite), `tests/payments-core.test.jsx` (17 vitest).
- Verify: `scripts/admin_verify_push.sql` and `_editor.sql` regenerated (they were stale at 37 tables / 352
  names): now 53 tables, 10 sequences, 427 function names; check 5 allows `public_account_notice` (anon since
  20261130090000); check 6 allows `adm_answer_upload_access` and `adm_educator_students` (granted on purpose);
  check 7 adds `mark_payment_paid` / `mark_payment_refunded`; check 10 expects 6 cron jobs; check 11b expects
  the 9 settings rows. Editor version: all PASS on PGlite.
- Frontend: discount pages on the RPCs (`DiscountOverview`, `DiscountHistory`, `DiscountAnalytics`,
  `ManageDiscounts` with activate / deactivate / archive / restore, `CreateDiscount` prefilled on edit with every
  field, new `discountForm.js`), `data/discountsMock.js` deleted, `PaymentOversight` (approve / reject refunds,
  decided refunds, awaiting-gateway count), `TransactionHistory` (status, method, refunds, logged export),
  `FinancialAnalytics` (GST, fees, earnings, payouts, success rate); services: `markPaid` / `markRefunded` and
  `refundsApi.process` removed, `log_export` calls added. Toasts on every action, loading / empty / error
  states. Student: `isPaymentRequired` (UL402); the "can't be bought yet" notice stays (no checkout yet).
- Docs: this entry, `docs/PAYMENTS_CORE_CONTRACT.md`, `docs/STUDENT_RPC_CONTRACT.md` (UL402, UL412),
  `docs/EDGE_FUNCTIONS.md` (placeholders).

**Error codes:** `UL400` coupon, `UL402` payment required, `UL412` refund policy, `UL409` state conflict,
`UL422` amount mismatch, plus `P0002`, `22023`, `42501`. `UL403` was NOT reused: it already means "account
blocked" (20261102090000) and the clients sign a student out on it.

**Archive defects fixed** (ADMIN_ON_EXISTING_DB.md appendix): no `series_enrollments.user_id / created_at`
(access is `admin_series_enrollments`); `get_admin_nav` keeps `status = 'new'` callbacks and moderation
reports; unknown payment methods are stored as `other`.

**Assumptions (to confirm with the client)**
- GST 18 %, prices GST-inclusive; platform fee 0 % (so an educator gets 100 % of the net of GST; with no
  educator the platform keeps the net). Refund window 7 days; no refund after any test attempt since payment;
  pending orders expire after 30 minutes.
- Educator on a payment = the series creator if an educator, else the series' only educator, else none.
- Region = `user_geo.state_code`, else the institution's, at checkout.
- A capture after our expiry or a failure is accepted (the money is real); a second capture of the same order
  is refused (`UL409 duplicate_capture`) for a manual refund.
- `approve_refund` changes no money or access; a full refund revokes access only when the gateway confirms it
  (`adm_record_refund_result`); a partial refund keeps access.
- Dashboard / financial revenue is gross (charged, GST included); refunds are counted when processed.
- Payouts are a record only (no RPC, no automation).

**Open**
- Apply with "approved:" (`supabase db push --remote --yes`), then run `scripts/admin_payments_cron.sql` and
  `scripts/admin_verify_push_editor.sql` in the SQL editor.
- `20261130100000` (teammate, not applied) goes out first in the same push. Its `email_free` bug (qa_nov29.sql
  failed) was fixed in place on 2026-12-06; see "QA 30 Nov" above. The payment migrations don't depend on it.
- `process-refund` and `payment-webhook` Edge placeholders must be rewritten for the chosen gateway (see
  `docs/EDGE_FUNCTIONS.md`); nothing calls them now.
- Student checkout UI, order history and refund request screens are not built (the RPCs exist).

## Payments on Cashfree (2026-12-17, local only)

Gateway: Cashfree (lead's WhatsApp, 17 Dec; the decisions PDF said Razorpay). Branch `cashfree-test-series-payments`
from `upstream/master` 98f1581. **Not pushed to git.** Applied 17 Dec with the user's `approved:`: `db push` (20261215090000, 20261216090000,
20261217090000; remote now up to date), `functions deploy cashfree-checkout payment-webhook process-refund` (ACTIVE,
webhook verify_jwt off; unsigned or logged-out calls get 401), `secrets set --env-file supabase/functions/.env`
(CASHFREE_CLIENT_ID / CASHFREE_CLIENT_SECRET / CASHFREE_ENV=sandbox). Contract: `docs/PAYMENTS_CORE_CONTRACT.md` section 9.
Cashfree sandbox (17 Dec, adapter only, no Supabase): `node scripts/cashfree-sandbox-smoke.mjs` with test keys in the
git-ignored `supabase/functions/.env` passed 12 of 12: order with cc,dc,upi,nb; UPI success read back as paid, 100
paise, method upi; UPI failure read back as failed with the order still ACTIVE (retry); abandoned order with no
attempts; refund by our RFD- id accepted, readable by that id, and a second refund refused. Note: the sandbox took
about 60 s to fail a UPI collect, longer than PaymentReturn's ~30 s polling, so the page shows "pending" until the
webhook or a later verify updates it. Still untested end to end: enrolment, webhook, coupons, auto refunds (need the
approved push and deploy).

- Migration `20261217090000_admin_payments_cashfree.sql` (needs the 20261206 payments core, which is live):
  table `adm_series_prices` (ours; FK to test_series ON DELETE CASCADE, covered by the unique index; RLS on, no
  policies, no browser grants); columns `payments.country_code`, `refund_requests.refund_category`, `auto_approved`,
  `keep_access`, `outside_payment`, `gateway_payment_id` (our tables); settings `pay_default_country`,
  `pay_enabled_countries` (insert on conflict do nothing); functions `adm_series_price`, `adm_pay_capture`,
  `adm_auto_refund`, `adm_record_refund_outcome`, `adm_pay_refund_job`, `adm_pay_order_ref` (service role),
  `adm_refund_policy` (admin RPC); `student_request_refund` replaced (ours). No lead table, CHECK, trigger, RLS or
  policy changes. Rollback: `scripts/rollback_20261217090000_admin_payments_cashfree.sql` (restores the 20261206090200
  `student_request_refund` body verbatim).
- Edge Functions: new `cashfree-checkout` (verify_jwt true, added to config.toml); `payment-webhook` and
  `process-refund` rewritten for Cashfree; shared `_shared/cashfree.js` (pure, unit-tested) and `_shared/cashfreeApi.ts`.
  Secrets: `CASHFREE_CLIENT_ID`, `CASHFREE_CLIENT_SECRET`, `CASHFREE_ENV` (sandbox | production), optional `SITE_URL`.
- Student: `/student/test-series/:id/checkout` (`SeriesCheckout.jsx`: server price, coupon, GST, mobile number,
  Pay on Cashfree), `/student/payment/return` (`PaymentReturn.jsx`: confirms with `verify`, retries while pending,
  Try again on failure), `/student/orders` (`MyOrders.jsx`: orders, refund status, refund requests; auto-approved ones
  are sent to Cashfree at once). Paid series show "Buy · ₹…" and open the checkout (SeriesDetail, SeriesList);
  Account links to Payments & refunds. `services/paymentsApi.js`. The old mock `Checkout.jsx`, `Orders.jsx`,
  `PaymentResult.jsx` stay unmounted.
- Admin: Payment Oversight approves then sends the refund (`process-refund`), Retry for awaiting / failed refunds in
  Decided refunds, and "Policy refund" on a transaction (`adm_refund_policy`). `refundsApi.process`, `policyRefund`.
- Tests: `supabase/tests/payments_cashfree.sql` (prices, capture, double charge, duplicate payment, amount mismatch,
  policy refund, student requests, grants) and `payments_core.sql` (settings count now `>= 7`) pass on PGlite with all
  76 migrations; `student_rpcs`, `qa_nov30`, `security_rbac_sweep`, `security_idor` pass. Vitest: new
  `tests/payments-cashfree.test.jsx` (20); `payments-core.test.jsx` updated (approve now calls process-refund). Full
  suite: 546 pass, 8 fail, all failing on master too (2 `vercel.json`, 4 `founders-section` after the 98f1581 founders
  update, 2 `test-assets`). `npm run build` ✅.

**Assumptions (to confirm)**
- Cashfree needs a customer phone on every order: the checkout asks for a 10-digit Indian mobile (profile phone used
  when valid). It isn't saved to the profile.
- Order id at Cashfree = our `ORD-` code; Cashfree's order expiry = our pending-order expiry (at least 16 minutes).
- A student can self-report "charged twice" / "technical problem" any time; only a duplicate the database can see is
  auto-approved, the rest wait for an admin (a student's word alone doesn't move money).
- `approve_refund` counts unprocessed approved refunds (outside ones too) against what is left to refund: an admin
  may have to wait for an outside refund to finish before approving another on the same order.
- Duplicate-payment and double-charge refunds keep access; gateway-error and wrong-enrolment refunds end it.

**Sandbox run 18 Dec (live project, sandbox keys)**
- Test 1 (pay + enrol): draft series published for the test, checkout ₹1 (GST 18 % included shown), Cashfree page offered
  UPI (QR), card and netbanking; paid with Cashfree's test Visa + simulator SUCCESS. Return page "You're enrolled",
  access until +30 days, order ORD-100001 Paid / Card. PASS.
- BUG found: the same payment also got an automatic "double charge" refund (RFD-1001, sent to Cashfree, SUCCESS in the
  sandbox). Cause: Cashfree ids are 19-digit integers; the webhook sends cf_payment_id as a bare number, JSON.parse
  rounded it (…793408 -> …793400), so it differed from the exact string the verify step got from the API, and
  `adm_pay_capture` saw a second capture. Fix: `parseCashfreeJson` in `_shared/cashfree.js` quotes bare 16+ digit
  integers before parsing; used by `payment-webhook` and every Cashfree API call (`cashfreeApi.ts`). Test added.
  Redeployed 18 Dec with the user's `approved:` (functions v3). ORD-100001 stays as test data (refund recorded
  "pending" here, SUCCESS at Cashfree because the refund webhook URL isn't set in the dashboard yet); its two
  webhook events show the cause (ids …793408 and …793400).
- Re-test after the fix: second series "Cashfree sandbox test 2 - do not publish" (₹1), paid by sandbox net banking,
  ORD-100002: enrolled, one webhook event with the exact id, no refund at Cashfree or here. PASS.
- Remaining tests, 18 Dec, series "Cashfree sandbox test 3 - do not publish" (₹2) + coupon SBXHALF (DSC-1002,
  50 %, 1 use, that series only), published only for the run:
  - Abandoned (test 3): checkout opened, Cashfree page left -> ORD-100003 "Awaiting payment", no access. PASS.
  - Failure (test 2): same open order reused (ORD-100003), simulator FAILED -> return page "Payment failed" +
    Try again, no access; Cashfree order stays ACTIVE. PASS.
  - Coupon + retry (test 4): SBXHALF -> ₹2 - ₹1 = ₹1, Cashfree charged INR 1.00, ORD-100004 Paid, enrolled,
    coupon 1/1 used. PASS.
  - Student refund (test 5): RFD-1002 on ORD-100002 ("bought it by mistake") -> pending -> admin Approve -> sent
    to Cashfree (SUCCESS) -> admin Retry read the result -> Refunded, series 2 access ended. PASS.
  - Policy refund (test 7): admin "Payment gateway technical error" on ORD-100004 -> RFD-1003 sent (SUCCESS) ->
    Retry -> Refunded, series 3 access ended. PASS.
  - Reconciliation (test 9): Cashfree vs Payment Oversight match for ORD-100002/3/4. ORD-100001 differs (ours Paid,
    Cashfree refunded): leftover of the id bug, its refund was recorded as one for a second capture.
  - Not tested in the browser: auto refund for a duplicate payment (needs two paid orders for one series; covered
    by `supabase/tests/payments_cashfree.sql`), UPI (desktop checkout shows a QR only; the smoke script covered UPI).
  - All three test series unpublished again; the test student keeps series 1 (access kept by the double-charge rule).
- Findings from the run (not fixed here):
  - Refund status only updates when an admin presses Retry, because the refund webhook URL isn't set in the
    Cashfree dashboard (Developers > Webhooks). Set it before live, or refunds stay "Awaiting gateway".
  - FIXED (18 Dec): a failed order still offered "Try again" after the student bought the series with another
    order. `MyOrders.jsx` now hides it while another order for that series is paid / partly refunded (test in
    `tests/payments-cashfree.test.jsx`).
  - FIXED and LIVE (pushed 19 Dec with the user's approval; `migration list` shows 20261218090000 local = remote): a policy refund started by an admin was listed as decided by
    "Auto-approved (refund policy)". New migration `20261218090000_admin_policy_refund_decider.sql` replaces our own
    `adm_refund_policy` (same body + sets `decided_by_name` to the admin on a new row). Additive, no lead objects.
    Checked in `supabase/tests/payments_cashfree.sql` on PGlite (77 migrations). RFD-1003 (made before) keeps the
    old label.
  - Payment Oversight (pre-existing on master): its shared classes (`ul-card`, `ul-edu-table`, ...) live in other
    admin pages' CSS, so the page is unstyled when opened directly before visiting those pages.
- Desktop note: Cashfree's checkout shows UPI only as a QR code on desktop (no UPI id field); card and netbanking
  work directly. UPI collect was covered by the smoke script.

**Open**
- Correction (17 Dec, `migration list --remote`): `20261130100000` and the four 20261206 payment migrations are
  ALREADY live. Pending: `20261215090000`, `20261216090000` (live classes, on master) and `20261217090000`; one
  `db push` applies all three. No payment functions or `CASHFREE_*` secrets are deployed yet.
- Full sandbox test steps, approvals and test data: `docs/CASHFREE_SANDBOX_TEST.md`.
- Done 17 Dec (see top of this section). Left: webhook URL in the Cashfree dashboard for refund events; cron
  (`scripts/admin_payments_cron.sql`, needs approval) only for expiring stale orders; the 9 tests in
  `docs/CASHFREE_SANDBOX_TEST.md`.
- Checked 18 Dec on the live project: `adm_pay_quote` only sells series in `adm_live_series()` (published, active,
  not deleted, inside its window); a draft gives P0002 "Test series not found". So the sandbox test series has to be
  published for the test and unpublished afterwards.
- Sandbox test plan from the decisions PDF: success, failure, abandoned checkout, retry, coupons, access, refunds,
  reconciliation; review with Deepak before live mode. A real purchase and refund only after explicit approval.
- `vercel.json` report-only CSP doesn't list `sdk.cashfree.com` (script-src / connect-src) or Cashfree in
  `form-action`; it only reports today, but add them before the CSP is enforced. Left alone because Ansh edits that file.
- GST rate, platform commission, refund gateway fees: still the 6 Dec placeholders (18 % inclusive, 0 %).
- `adm_pay_quote` still prices from `price_inr`; switch to `adm_series_price` when a second country is enabled.

## Live class on 100ms (2026-12-05, local only)

Frontend only, no database or edge-function changes. `/teacher/live-class` and
`/student/live-class` join a 100ms room by room code (local `.env` codes for now).
New dependency `@100mslive/hms-video-store`. `vercel.json` Permissions-Policy now allows
microphone and display-capture for this site. Details, files and open items (server-side
tokens, link to `live_sessions`, attendance) in `docs/LIVE_CLASS_100MS.md`.
- 2026-12-05: dev-only live class demo page (`/dev/live-class-demo.html`, simulated classmates, no 100ms or Supabase). See docs/LIVE_CLASS_100MS.md.
- 2026-12-05: live classes reworked: students watch + chat only; Meet-style full-screen meeting; student dashboard reminders; Upcoming / My live classes; teacher scheduling. Edge functions `live-class` and `hms-webhook` (written, NOT deployed; use existing live_sessions / session_participants / enrollments, no migration). Recordings left out for now (no storage chosen). Modal now portals to the last [data-modal-root]. See docs/LIVE_CLASS_100MS.md.
- 2026-12-06: live class local demo mode (`VITE_LIVE_CLASS_LOCAL_DEMO=true`, dev only, `src/services/liveClassLocalDemo.js`) so the real student/teacher pages work on localhost without the function. Admin Live Classes page (`/admin/liveclasses`) and admin actions in `live-class` (`cancel` is new) built, then put on hold. Nothing deployed. See docs/LIVE_CLASS_100MS.md.
- 2026-12-09: live class in-class features on 100ms: raise hand, emoji reactions, polls and quizzes, device settings, be right back (ClassExtras.jsx, services/hms/classExtras.js). Local testing uses 100ms room codes in .env (LS template: broadcaster = teacher, viewer-realtime = student). See docs/LIVE_CLASS_100MS.md.
- 2026-12-09: admin Live Classes back on, as its own sidebar section (Classes Overview, Live Now, Past Classes, Schedule a Class). Admins can schedule, edit, cancel, delete (never-run classes only), join (teacher role, camera/mic off, attendance 'observer') and end classes. Teachers can edit / cancel / delete their own. `live-class` function: new `update` and `delete` actions, admin join. Local demo store supports the same. NOT deployed. See docs/LIVE_CLASS_100MS.md.
- 2026-12-10: live class eligibility by school class: students can only join classes for their grade (student_profiles.grade vs courses.target_grades / title); pop-up "You're not eligible for this class"; enforced in the `live-class` function (403 not_eligible). New `supabase/functions/_shared/classGrades.js`. No database change. Branch `live-classes` (local), merged with upstream master (payments core, QA 30 Nov). NOT pushed or deployed.
- 2026-12-11: live classes deployed. Branch `live-classes` pushed to the fork; PR EdTech-Teaching-Platform/Web-Application#2 open (not merged). Edge functions `live-class` and `hms-webhook` (hms-webhook with verify_jwt off, as in config.toml) deployed to the production project with user approval; 6 secrets set (HMS_ACCESS_KEY, HMS_APP_SECRET, HMS_TEMPLATE_ID, HMS_TEACHER_ROLE=broadcaster, HMS_STUDENT_ROLE=viewer-realtime, HMS_WEBHOOK_SECRET). No database change. Vercel Live Class page confirmed loading. Open: add the hms-webhook URL + secret in 100ms (Developer → Webhooks); turn demo mode off / room codes on Vercel; recordings storage.
- 2026-12-13: fix: a live class stayed hidden from students once it ran past its planned end (student list filtered on scheduled_end even for live classes). Now live classes always show; scheduled ones drop off after their end. `live-class` redeployed (v2) with user approval. Local demo store matches; test added.
- 2026-12-13: live classes are for a school class (Class 1-12), not a course. New table `live_class_grades` (migration 20261213090000_admin_live_class_grades.sql, ours, RLS on / no policies, FK to live_sessions ON DELETE CASCADE, rollback script added). `live-class` function: schedule/update take `grade` (+ `educator_id` for admins), students see and join only classes for their own grade (enrollment no longer used), admin list returns teachers instead of courses. Admin page: class + teacher pickers, Cancel/Delete/End in the row ⋯ menu only, no ✕ on the schedule pop-up (`ui/Modal` hideClose). Branch `live-class-grades` (local). NOT pushed, migration NOT applied, function NOT deployed. `db push --dry-run`: only this migration pending.
- 2026-12-13 (bug report): live class class is a text label (Pre-K..Class 12, College, Competitive Exams, or typed); migration 20261213090000 changed before applying (grade text, 1-60 chars). Admins can teach their own class ("Me", Start button). Typed duration, no title minimum, errors name only missing fields. Admin sidebar Live Now / Past Classes and the All tab removed. NOT pushed, migration NOT applied, function NOT deployed (live site still runs v2, which causes "Choose a course." and the empty teacher list).
- 2026-12-14: teachers are approved once by an admin before they can schedule live classes themselves (per-class approval dropped; migration 20261213090000 back to its merged form). New table `live_class_teachers` (migration 20261214090000_admin_live_class_teachers.sql, ours, RLS on / no policies, FK to profiles ON DELETE CASCADE, rollback script added). `live-class`: teacher list returns `access`, new actions `request_access` and `review_teacher`, teacher `schedule` needs approval, admin list returns `teacher_access`, Teacher list skips deleted educators. Admin page: Teacher access button + panel and a banner. Teacher page: Ask for approval card instead of the form until approved. Also: admin's own class opens with "Start your live class"; meeting chat panel starts closed on phone-width screens. Branch `live-class-approval` (PR #6). NOT pushed, migrations NOT applied, function NOT deployed.
- 2026-12-14: a live class is at most 1 hour: duration 15-60 minutes (was 15-360) in the form, the local demo and the `live-class` function (validateSchedule and update). Suggestions 15/30/45/60. Not deployed.

- 2026-12-14 (after PR #7 merged): applied migrations 20261213090000 and 20261214090000 to the linked project (`supabase db push`), and deployed the `live-class` function. Both approved in the conversation. Not committed or pushed.
- 2026-12-15: live-class UI polish (frontend only, no DB or function change). Compact, right-aligned dialog buttons in the class room and teacher page (Button `size="sm"`); matching "Back to live classes" / "Rejoin" buttons. Teacher approval moved from a pop-up to its own admin page, Live Classes → Teacher Approvals (/admin/liveclasses/teachers); the overview keeps a banner with Review. Not pushed.
- 2026-12-15: migration 20261215090000_admin_live_class_access_removed.sql adds nullable `live_class_teachers.access_removed_at` (our own table; rollback script included). The live-class function reports access 'removed' (status 'rejected' + access_removed_at) so "Access removed" is told apart from "Not approved". Admin Teacher Approvals: filter tabs with counts instead of big stat cards, a narrower table, no Approve button for teachers who haven't asked, "Give access again" for removed ones. "Past" tab renamed "Past classes". NOT applied, NOT deployed, not pushed.
- 2026-12-16: Teacher Approvals keeps All / Approved / Not approved / Haven't asked tabs (Waiting and Access removed tabs dropped); removed teachers show "Access removed" with a Re-approve button. Migration 20261216090000_admin_live_class_mark_removed.sql (data only, our table) marks teachers removed before access_removed_at existed: rejected + reviewed rows get access_removed_at = reviewed_at (this also catches a request that was turned down). Needs 20261215090000 first. NOT applied, NOT deployed, not pushed. Note: 2 tests (qa-audit-nov19, security) fail on master after the vercel.json change in 8211fd2; not touched here.
- 2026-12-18: Hostinger deploy returned 403 on /: the build renames dist/index.html to app.html (postbuild-shell.mjs), so public_html had no index file, and Hostinger ignores vercel.json. Added public/.htaccess (copied into dist/ by Vite, ignored by Vercel): DirectoryIndex app.html, /api/ and /assets/ never rewritten, other non-file paths fall back to /app.html. tests/htaccess.test.js added. Tests updated for the assets/ exclusion in vercel.json (qa-audit-nov19, security) and for the card-layout FoundersSection (founders-section). Hostinger cannot run the Vercel /api/* functions (auth, sb, page): the cookie auth mode and server-rendered public pages do not work there. Not deployed.
- 2026-12-18: SEO for the live domain. index.html og:url, og:image and twitter:image now use https://universallearningplatform.com (were the old vercel.app address). No canonical link in the shared shell on purpose (it is served for every route; the server-rendered pages in api/_lib/pages.js set their own). Added public/sitemap.xml (/, /test-series, /privacy, /terms; test-series detail pages are not listed) and a Sitemap line in public/robots.txt. tests/seo.test.js added. After deploy: submit the sitemap in Search Console. Not deployed.
- 2026-12-18: Public contact email changed from support@universallearning.app to universallearning608@gmail.com in SiteFooter (SUPPORT_EMAIL, used by the footer mail icon and Contact Support), FaqSection (Still curious card), LegalPageLayout (terms/privacy) and student PaymentResult. Mock data and form placeholder emails are unchanged; the dead LandingPage.v1-backup.jsx.txt is not shipped. tests/contact-email.test.js added. Not deployed.

## 2026-12-19 Cashfree branch: master merged, CSP checked
- Merged upstream/master (6 commits: Hostinger `.htaccess`, live domain universallearningplatform.com, support
  email, vitest 5). Clean merge; `npm ci`, build and all 571 tests pass.
- CSP: `vercel.json` only ENFORCES `frame-ancestors 'none'; base-uri 'self'; object-src 'none'`, so the Cashfree SDK
  was never blocked. The stricter Report-Only policy now lists Cashfree too (script-src `https://sdk.cashfree.com`,
  connect-src `https://*.cashfree.com`, form-action `https://*.cashfree.com`) so it stays right if it is ever enforced.
  Test in `tests/payments-cashfree.test.jsx`. Hostinger (`public/.htaccess`) sends no CSP, so nothing to change there.
- Checkout switch (21 Dec): `VITE_PAYMENTS_ENABLED` (build setting, `src/portals/student/services/paymentsFlag.js`),
  OFF unless exactly `true`. Off = the live site behaves as before payments: paid series show "Paid test series
  can't be bought yet" with the old "Enrol · ₹…" button, `/student/test-series/:id/checkout` goes back to the series
  page, `/student/payment/return` to the series list, `/student/orders` is Coming soon, and the Account
  "Payments & refunds" link is hidden. Admin refund pages are unchanged. A build without the variable compiles the
  switch to `false`. Turn it on (Vercel / Hostinger build env) only after Cashfree's PRODUCTION keys and
  `CASHFREE_ENV=production` are in the Edge Function secrets; the live database still has SANDBOX keys.
  Documented in `.env.example`; tests for off and on in `tests/payments-cashfree.test.jsx`. 573 tests pass.
