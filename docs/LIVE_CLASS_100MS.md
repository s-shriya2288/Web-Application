# Live class on 100ms

A teacher gives a live lecture, and students watch and chat. Students never turn on a camera or mic.
The video, screen share, chat and room run on 100ms. Our code decides who may join and keeps
the schedule and attendance in the lead's existing tables (no schema change).

## Pages

| URL | Who | What |
| --- | --- | --- |
| `/student/dashboard` | student | "Live classes" reminder: "<topic> live class at <time>", **Join now** when live |
| `/student/live-class` | student | **Upcoming** (classes of courses they're enrolled in) and **My live classes** (classes they attended) |
| `/student/live-class/:sessionId` | student | join screen, then the meeting (watch + chat only) |
| `/teacher/live-class` | educator | schedule a class for one of their courses, start / rejoin, past classes |
| `/teacher/live-class/:sessionId` | educator | start screen, then the meeting (mic, camera, present screen, people list, end class) |
| `/<portal>/live-class/join` | either | local testing with a 100ms room code (no edge function needed) |

`/student/liveclassjoin`, `/student/live-classes` and `/student/recorded-classes` redirect to `/student/live-class`.

The meeting is a full-screen Meet-style layout (`MeetingLayout.jsx`): a big stage (the teacher, or
their shared screen with the camera beside it), round icon controls, a red hang-up button, and a chat /
people panel. The Modal component now opens in the last `[data-modal-root]`, so dialogs show above
the meeting.

## How it works

- `supabase/functions/live-class` (JWT): actions `list`, `schedule`, `join`, `leave`, `end`.
  - `join` (teacher): on first start, creates the 100ms room through the 100ms REST API.
    Saves it in `live_sessions.meeting_id` with `video_provider = 'custom'`, and sets
    `status = 'live'`, `actual_start`.
  - `join` (student): needs an active enrolment in the class's course, and the class must be live.
  - Returns a 100ms app token (role `HMS_TEACHER_ROLE` / `HMS_STUDENT_ROLE`) and writes attendance
    to `session_participants`.
  - All reads and writes use the service role after these checks, so no RLS on the lead's tables is
    needed.
- `supabase/functions/hms-webhook` (no JWT, header `x-hms-webhook-secret`): `room.end.success`
  ends the class, and `peer.leave.success` sets `left_at`.
- Browser: `src/services/liveClassApi.js`, `src/services/hms/hmsClient.js` (`joinWithToken`),
  `src/components/liveclass/*`.

**Recordings: not done (left out on purpose for now).** No storage is chosen; AWS S3 and Bunny
Stream were both dropped. 100ms only keeps recordings in its own storage for 15 days. Nothing in the
app records or saves classes, and `live_sessions.recording_*` is unused.

## Setup (nothing of this is done yet; deploying needs approval per CLAUDE.md)

1. **100ms dashboard:**
   - Create an app with two roles: `teacher` (publishes audio, video and screen; can end the room)
     and `student` (publishes nothing; can only receive and chat).
   - Note the template id, the access key and the app secret.
   - Under Developer > Webhooks: set the URL to `<supabase>/functions/v1/hms-webhook`, and add a
     custom header `x-hms-webhook-secret` with a random value.
2. Supabase secrets: `HMS_ACCESS_KEY`, `HMS_APP_SECRET`, `HMS_TEMPLATE_ID`, `HMS_WEBHOOK_SECRET`,
   optional `HMS_TEACHER_ROLE` / `HMS_STUDENT_ROLE` (default `teacher` / `student`).
3. Deploy `live-class` and `hms-webhook`.

Local testing without the functions: put a room's codes in `.env` as `VITE_HMS_TEACHER_ROOM_CODE`
and `VITE_HMS_STUDENT_ROOM_CODE`, then open `/<portal>/live-class/join`.

## Demo without 100ms (dev only)

`npm run dev`, then open http://localhost:5173/dev/live-class-demo.html.

It shows both portals with sample data and simulated students. It uses the real student navbar, an
Educator Studio shell, and the real list, reminder and meeting components. It needs no Supabase or
100ms keys and isn't part of `npm run build`.

## Local demo mode in the real portals (dev only)

Set `VITE_LIVE_CLASS_LOCAL_DEMO=true` in `.env` and run `npm run dev`. The real
student and teacher Live Class pages (and the student dashboard reminder) then
use `src/services/liveClassLocalDemo.js` instead of the `live-class` function:
sample classes kept in memory by the Vite dev server (`POST /__live-class-demo`,
vite.config.js) and the simulated meeting. Two logins at once: sign in as the
teacher in one window and as the student in a private window (each window keeps
its own sign-in); both see the same classes. Restarting `npm run dev` resets them. Nothing is sent to Supabase or 100ms. Production
builds and tests never use it (the flag needs `import.meta.env.DEV`, and the demo
code is left out of `npm run build`).

### Real audio and video locally (100ms room codes, no server needed)

Without room codes the local meeting is simulated (fixed slide, sample
classmates, no audio). To get a real class between two windows:

1. Create a free account at https://dashboard.100ms.live (you do this yourself).
2. Create a template from "Video Conferencing". In its Roles, make two roles:
   - `teacher` (or keep `host`): can publish audio, video and screen, and can end the room.
   - `student` (or keep `guest`): publishes nothing (no audio, video or screen), can chat.
3. Create a room with that template. Its "Join room" / room codes screen shows
   one code per role (like `abc-defg-hij`).
4. Put them in `.env` yourself (never commit it):
   `VITE_HMS_TEACHER_ROOM_CODE=` the teacher/host code,
   `VITE_HMS_STUDENT_ROOM_CODE=` the student/guest code.
5. Restart `npm run dev`. Start class (teacher) and Join class (student) now use
   that one real 100ms room for every local class. Allow camera and microphone
   for localhost in the browser when asked.

## In-class features (100ms)

Built 2026-12-09 into the real meeting (LiveClassRoom.jsx, ClassExtras.jsx,
src/services/hms/classExtras.js). Not in the simulated meeting.

- Raise hand (students): raiseLocalPeerHand / lowerLocalPeerHand. The teacher
  gets a notice, a count on the People button and a "Raised hands" list with
  Lower hand (lowerRemotePeerHand).
- Emoji reactions (everyone): broadcast messages of type EMOJI_REACTION, shown
  floating; never shown in chat. Only the fixed emoji list is accepted.
- Polls and quizzes: side panel. Teacher creates one single-choice question,
  for a quiz ticks the correct option, starts and ends it (interactivityCenter
  startPoll / stopPoll). Students answer once (addResponsesToPoll) and see
  results after answering; quiz answers and leaderboard after it ends.
- Settings: camera and microphone (teacher), speaker (everyone, where the
  browser allows choosing it; Safari usually doesn't).
- Be right back (teacher): peer metadata { isBRBOn }, shown over the tile.

100ms role permissions needed: broadcaster can create polls (poll write);
viewer-realtime can read and answer polls. If a button says the role isn't
allowed, check the template's role permissions in the 100ms dashboard.

## Bug report fixes (2026-12-13, second pass)

- Class is a label, not a number: Pre-K, Kindergarten, Class 1-12, College /
  University, Competitive Exams, or "Other (type it)" (`CLASS_OPTIONS`,
  `cleanClass`, `classKey`, `liveClassEligibility` in `_shared/classGrades.js`).
  "10th Grade" / "Class 10" / "10" match; KG/UKG = Kindergarten; typed labels
  match case- and space-insensitively. `live_class_grades.grade` is text (1-60).
- Admins can teach a class themselves: the Teacher list has "Me (name)",
  picked by default. Their own scheduled class shows a Start button in the
  overview (`is_mine` from the function), and join treats them as the teacher.
- Duration is typed (15-60 minutes: a class is at most 1 hour) with suggestions. Titles just can't be
  empty (no 3-character minimum). The form error names only what's missing.
- Admin sidebar: Live Now and Past Classes removed (tabs on the page);
  the All tab removed (`/admin/liveclasses/all` redirects to the overview).
- "Choose a teacher" with an empty list and "Choose a course." on the live site
  were the old function (v2) still deployed; fixed by deploying this version.

## Classes are for a school class, not a course (2026-12-13)

Replaces the course-based rule below for new classes.

- Scheduling picks a **Class (1 to 12)**, no course. Teachers schedule for
  themselves; admins also pick the **Teacher** (profiles with role educator /
  head_teacher). Editing can change class and teacher while the class is
  scheduled, not once it's live.
- Storage: new table `live_class_grades (session_id PK -> live_sessions ON DELETE
  CASCADE, grade 1-12)`, migration `20261213090000_admin_live_class_grades.sql`
  (RLS on, no policies; only the function reads/writes it). `live_sessions.course_id`
  stays empty for new classes. Rollback: `scripts/rollback_20261213090000_admin_live_class_grades.sql`.
- Students: `list` returns only upcoming classes whose grade equals their
  `student_profiles.grade` (plus `my_grade`; null shows "Add your class to see
  live classes"). Enrollment no longer matters. `join` refuses other classes with
  403 `not_eligible`, and classes with no grade ("This class isn't open to
  students yet"). Admins and the class's teacher can always join.
- Older classes (scheduled for a course, no grade) show "No class set" to admins
  and teachers and are hidden from students until someone edits them and picks a class.
- Admin page: Join and Edit are buttons; Cancel class / Delete class / End class
  are in the row ⋯ menu only. The schedule / edit pop-up has no ✕ (Cancel button
  only); the shared `ui/Modal` got an optional `hideClose`.

## Who can join: class eligibility (2026-12-10) (superseded 2026-12-13)

A student may only join a live class meant for their school class. Before this,
any student enrolled in the course could join (e.g. a Class 10 student enrolled in
a Class 12 course).

- Student's class: `student_profiles.grade` (onboarding saves "10th Grade").
- Class's grades: the course's `target_grades` (["12th Grade"], ["11", "12"],
  ["Class 9-10"]...); if empty, a class number in the course title ("Class 12 Physics").
  A course with neither is open to every enrolled student.
- One rule for everyone: `supabase/functions/_shared/classGrades.js` (plain JS),
  used by the `live-class` function, the local demo store and the pages
  (`src/services/liveClassEligibility.js` re-exports it).
- Server: `join` refuses with 403 `{ code: "not_eligible", error }`; a student
  with no class on their profile is refused too (asked to add it). `list` marks
  each upcoming class `eligible` / `not_eligible_message` / `course_grades`.
  Admins and the class's teacher are never checked.
- Pages: the student list shows "For Class 12" and "Not for your class"; Join on
  such a class opens the pop-up "You're not eligible for this class". Opening the
  class link directly shows the same pop-up (from the server's answer). Dashboard
  reminders skip those classes. Teacher and admin forms show which class each
  course is for.
- Local demo: the browser sends the signed-in student's real grade; sample
  courses are Class 10 (Maths, Science) and Class 12 (Physics).

## Admin

Own sidebar section **Live Classes** (2026-12-09):

| Sidebar item | Route | What it shows |
|---|---|---|
| Classes Overview | `/admin/liveclasses` | stats, live banner, upcoming and live classes |
| Live Now | `/admin/liveclasses/live` | classes live right now |
| Past Classes | `/admin/liveclasses/past` | ended and cancelled classes |
| Schedule a Class | `/admin/liveclasses/schedule` | opens the schedule form |
| (from Join) | `/admin/liveclasses/room/:id` | the class itself (LiveClassRoom, portal "admin") |

What an admin can do (checked with `adm_is_platform_admin()` in the function):
- **Schedule** a class for any course; it goes to the course's teacher.
- **Edit** a scheduled class (course, title, description, start, duration) or a
  live one (title, description, duration only).
- **Cancel** a class that hasn't started (stays in Past as cancelled).
- **Delete** a class that never ran (scheduled or cancelled, never started).
  Classes that ran can't be deleted: `session_participants`, `session_polls`,
  `session_chat_messages`, `hand_raise_queue`, `session_ratings` and
  `session_join_tokens` reference `live_sessions` with no ON DELETE CASCADE, and
  attendance is history. If a never-run class somehow has linked rows, the delete
  fails with "Cancel it instead" and nothing changes.
- **Join** a live class with the teacher's 100ms role, camera and mic off
  (attendance row `role_in_session = 'observer'`): see everyone, lower hands,
  run polls, chat, end the class. A scheduled class can only be started by its teacher.
- **End** a live class for everyone (also closes the 100ms room).

Teachers can also **edit**, **cancel** and **delete** their own classes from
`/teacher/live-class` (same rules; they can only move a class to their own courses).

Function actions added: `update`, `delete`; `join` accepts admins. Not deployed.

## Open items

- Not tested against real 100ms or the deployed functions yet (needs the keys and a deploy).
- Recordings (see above).
- Chat isn't stored (100ms keeps it only during the class). `session_chat_messages` is unused.
- The 100ms webhook payload fields (`room_id`, `user_id`, `left_at`) follow the 100ms docs. Check
  them against the first real webhook.

## Teacher approval, once (2026-12-14)

- A teacher needs the admin's approval **once** before they can schedule live
  classes themselves. Until then their Live Class page shows "Ask the admin to
  take live classes" with an **Ask for approval** button instead of the
  schedule form; classes the admin scheduled for them still show and run.
- The admin sees a yellow "Teacher access" bar when someone is waiting, and a
  **Teacher access** button (with the number waiting). The panel lists every
  teacher: Approve / Reject a request, Approve a teacher who hasn't asked, or
  Remove access later. Removing access stops new classes only.
- After approval the teacher schedules as many classes as they like; students
  of that class see each one straight away (no approval per class).
- Admins can always schedule a class for any teacher, approved or not.
- Storage: table `live_class_teachers (user_id PK -> profiles ON DELETE CASCADE,
  status pending | approved | rejected, requested_at, reviewed_at, reviewed_by)`,
  migration `20261214090000_admin_live_class_teachers.sql` (RLS on, no policies),
  rollback `scripts/rollback_20261214090000_admin_live_class_teachers.sql`.
- Function: teacher `list` returns `access` ('none' | 'pending' | 'approved' |
  'rejected'); new actions `request_access` (teacher) and `review_teacher
  { user_id, decision: approve | reject | remove }` (admin); `schedule` by a
  teacher needs `approved`. The admin `list` returns `teacher_access`.
- The Teacher list leaves out educators deleted in Educator Management.
- Also: the admin's own class opens with "Start your live class", and in the
  meeting the chat panel starts closed on phone-width screens (it covered End class).
