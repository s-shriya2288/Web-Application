// Live classes on 100ms. One function, POST { action, ... }:
// Live classes are for a class, not a course: a label such as "Class 10",
// "Pre-K" or one the teacher typed (live_class_grades.grade, one row per class;
// live_sessions.course_id stays empty for new classes, a course is never
// needed). Older classes with no class set are visible to admins
// and their teacher only, until someone edits them and picks a class.
//   list      { portal: 'student' | 'teacher' | 'admin' }
//             student: upcoming classes for their own class (student_profiles.grade)
//             and the classes they attended ("My live classes"). my_grade is
//             null when their profile has no class.
//             teacher: their classes.
//             admin: every class on the platform, teacher names, how many
//             students attended each class, the teachers to choose from, and
//             `me` (the admin, who can also teach a class themselves).
//             teacher list also returns `access` (see request_access).
//   schedule  { grade, title, description?, scheduled_start, duration_minutes, educator_id? }
//             a teacher (role educator / head_teacher) schedules for themselves,
//             once an admin has approved them (live_class_teachers.status
//             'approved'); an admin picks a teacher (educator_id) or teaches it
//             themselves (no educator_id, or their own id), then starts it like
//             a teacher. Classes an admin schedules need no teacher approval.
//   request_access {}   teacher: asks the admin, once, to take live classes
//             (status 'pending'). access: 'none' | 'pending' | 'approved' | 'rejected' | 'removed'
//             ('removed': the admin took back an approval; stored as 'rejected' + access_removed_at).
//   review_teacher { user_id, decision: 'approve' | 'reject' | 'remove' }   admin only.
//             The admin list returns `teacher_access` (requests and approved teachers).
//   update    { session_id, title?, description?, scheduled_start?, duration_minutes?, grade?, educator_id? }
//             educator or admin. A scheduled class: everything (teacher: admin
//             only). A live class: title, description and duration only.
//   delete    { session_id }   educator or admin: deletes a class that never ran
//             (scheduled or cancelled, never started). Classes that ran keep
//             their attendance history, so they can't be deleted.
//   join      { session_id } -> { token, role, session }
//             educator of the session: creates the 100ms room on first start
//             (meeting_id), marks the class live, gets the teacher role.
//             admin: only while the class is live, gets the teacher role with
//             camera and mic off (to watch, moderate, run polls or end it);
//             attendance row role 'observer'.
//             student: only while the class is live, and only if the class is
//             for their class (student_profiles.grade vs the class's label,
//             liveClassEligibility in _shared/classGrades.js). Otherwise 403
//             { code: "not_eligible", error } and the page shows a pop-up.
//             Gets the viewer role.
//             Attendance is written to session_participants.
//   leave     { session_id }   sets left_at on the caller's attendance row
//   cancel    { session_id }   educator or admin: cancels a class that hasn't started
//   end       { session_id }   educator or admin: marks the class ended and
//             closes the 100ms room so everyone still in it is removed
// Admin = adm_is_platform_admin() with the caller's JWT, the same check as
// every admin RPC (requireAdmin in _shared/auth.ts).
// Recordings: out of scope for now (no storage chosen); nothing is saved.
// The user id comes from the JWT only. All reads/writes use the service role
// after these checks, so nothing depends on RLS on the lead's tables.
// Secrets: HMS_ACCESS_KEY, HMS_APP_SECRET, HMS_TEMPLATE_ID, HMS_TEACHER_ROLE
// (default "teacher"), HMS_STUDENT_ROLE (default "student").
import { clients, fail, json, options, requireUser } from "../_shared/auth.ts";
import { hmsAppToken, hmsManagementToken, validateSchedule } from "../_shared/hms.ts";
import { classKey, cleanClass, liveClassEligibility } from "../_shared/classGrades.js";

const SESSION_COLUMNS = "id, title, description, course_id, educator_id, scheduled_start, scheduled_end, actual_start, actual_end, status, meeting_id, chat_enabled";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TEACHER_ROLES = ["educator", "head_teacher"];
const OPEN = (now: string) => `status.eq.live,and(status.eq.scheduled,scheduled_end.gt.${now})`;

function env(name: string, fallback?: string) {
  const value = Deno.env.get(name) ?? fallback;
  if (!value) throw new Error(`Live classes aren't set up yet (${name} missing).`);
  return value;
}

// What the browser may see about a session (never the 100ms room id).
function publicSession(s: Record<string, unknown>, grades: Map<string, string>) {
  const { meeting_id: _room, course_id: _course, ...rest } = s;
  return { ...rest, grade: grades.get(String(s.id)) ?? null };
}

function validGrade(value: unknown) {
  const label = cleanClass(value);
  if (!label) throw new Error("Choose which class this is for.");
  return label;
}

Deno.serve(async (req) => {
  const preflight = options(req); if (preflight) return preflight;
  try {
    if (req.method !== "POST") return json({ error: "Use POST" }, 405);
    const { userClient, admin } = clients(req);
    const user = await requireUser(req, userClient);
    let body: Record<string, unknown> = {};
    try { body = (await req.json()) ?? {}; } catch { body = {}; }
    const action = String(body.action ?? "");

    let adminCheck: Promise<boolean> | null = null;
    function isAdmin() {
      adminCheck ??= Promise.resolve(userClient.rpc("adm_is_platform_admin")).then(({ data, error }) => !error && data === true, () => false);
      return adminCheck;
    }

    // session id -> class label ("Class 10"), for the given sessions.
    async function gradesOf(ids: string[]) {
      const unique = [...new Set(ids.filter(Boolean))];
      if (!unique.length) return new Map<string, string>();
      const { data, error } = await admin.from("live_class_grades").select("session_id, grade").in("session_id", unique);
      if (error) throw new Error(error.message);
      return new Map((data ?? []).map((g) => [g.session_id as string, String(g.grade)]));
    }

    async function setGrade(sessionId: string, grade: string) {
      const { error } = await admin.from("live_class_grades")
        .upsert({ session_id: sessionId, grade, updated_at: new Date().toISOString() }, { onConflict: "session_id" });
      if (error) throw new Error(error.message);
    }

    async function myGrade() {
      const { data } = await admin.from("student_profiles").select("grade").eq("user_id", user.id).maybeSingle();
      return (data?.grade as string | null) ?? null;
    }

    async function isTeacherAccount(id: string) {
      const { data } = await admin.from("profiles").select("role").eq("id", id).maybeSingle();
      return TEACHER_ROLES.includes(String(data?.role ?? ""));
    }

    // Whether the admin has let this teacher schedule live classes themselves.
    async function accessOf(id: string) {
      const { data, error } = await admin.from("live_class_teachers").select("status, access_removed_at").eq("user_id", id).maybeSingle();
      if (error) throw new Error(error.message);
      return data ? accessStatus(data) : "none";
    }
    // 'rejected' plus access_removed_at means the admin removed an approval.
    function accessStatus(row: { status: unknown; access_removed_at?: unknown }) {
      return row.status === "rejected" && row.access_removed_at ? "removed" : String(row.status);
    }

    // Teacher accounts Educator Management would list (deleted ones left out).
    async function activeTeachers() {
      const [{ data: teachers }, { data: deleted }] = await Promise.all([
        admin.from("profiles").select("id, full_name, email").in("role", TEACHER_ROLES).order("full_name").limit(1000),
        admin.from("educator_admin_state").select("user_id").eq("account_status", "deleted"),
      ]);
      const gone = new Set((deleted ?? []).map((d) => d.user_id as string));
      return (teachers ?? []).filter((t) => !gone.has(t.id as string)).map((t) => ({ id: t.id as string, name: (t.full_name || t.email || "Teacher") as string }));
    }

    async function names(ids: string[]) {
      const unique = [...new Set(ids.filter(Boolean))];
      if (!unique.length) return new Map<string, string>();
      const { data } = await admin.from("profiles").select("id, full_name, email").in("id", unique);
      return new Map((data ?? []).map((p) => [p.id as string, (p.full_name || p.email || "Teacher") as string]));
    }

    async function loadSession() {
      const id = String(body.session_id ?? "");
      if (!UUID.test(id)) throw new Error("session_id is required");
      const { data, error } = await admin.from("live_sessions").select(SESSION_COLUMNS).eq("id", id).maybeSingle();
      if (error) throw new Error(error.message);
      if (!data) throw new Error("Class not found");
      return data as Record<string, unknown>;
    }

    if (action === "list") {
      const now = new Date().toISOString();
      if (body.portal === "admin") {
        if (!(await isAdmin())) throw new Error("Admins only");
        const [{ data: sessions, error }, teachers, myName, { data: access }] = await Promise.all([
          admin.from("live_sessions").select(SESSION_COLUMNS).order("scheduled_start", { ascending: false }).limit(300),
          activeTeachers(),
          names([user.id]),
          admin.from("live_class_teachers").select("user_id, status, access_removed_at, requested_at, reviewed_at").order("requested_at").limit(1000),
        ]);
        if (error) throw new Error(error.message);
        const list = sessions ?? [];
        const sessionIds = list.map((s) => s.id as string);
        const [grades, teacherNames, { data: attendance }] = await Promise.all([
          gradesOf(sessionIds),
          names(list.map((s) => s.educator_id as string)),
          sessionIds.length ? admin.from("session_participants").select("session_id, user_id").in("session_id", sessionIds).eq("role_in_session", "student") : Promise.resolve({ data: [] }),
        ]);
        const attended = new Map<string, Set<string>>();
        for (const a of attendance ?? []) {
          const set = attended.get(a.session_id as string) ?? new Set<string>();
          set.add(a.user_id as string);
          attended.set(a.session_id as string, set);
        }
        const rows = list.map((s) => ({
          ...publicSession(s, grades),
          educator_name: teacherNames.get(s.educator_id as string) ?? null,
          attendee_count: attended.get(s.id as string)?.size ?? 0,
          is_mine: s.educator_id === user.id, // the admin teaches it, so they start it
        }));
        return json({
          me: { id: user.id, name: myName.get(user.id) ?? "Me" },
          teachers,
          // Teachers who asked to take live classes, and the ones already allowed.
          teacher_access: (access ?? []).filter((a) => teachers.some((t) => t.id === a.user_id)).map((a) => ({
            id: a.user_id, name: teachers.find((t) => t.id === a.user_id)?.name ?? "Teacher",
            status: accessStatus(a), requested_at: a.requested_at, reviewed_at: a.reviewed_at,
          })),
          upcoming: rows.filter((s) => ["scheduled", "live"].includes(String(s.status))).reverse(),
          past: rows.filter((s) => !["scheduled", "live"].includes(String(s.status))),
        });
      }
      if (body.portal === "teacher") {
        const { data: sessions, error } = await admin.from("live_sessions").select(SESSION_COLUMNS).eq("educator_id", user.id).order("scheduled_start", { ascending: false }).limit(200);
        if (error) throw new Error(error.message);
        const [grades, access] = await Promise.all([gradesOf((sessions ?? []).map((s) => s.id as string)), accessOf(user.id)]);
        const list = (sessions ?? []).map((s) => publicSession(s, grades));
        return json({
          access,
          upcoming: list.filter((s) => ["scheduled", "live"].includes(String(s.status))).reverse(),
          past: list.filter((s) => !["scheduled", "live"].includes(String(s.status))),
        });
      }

      // Student: upcoming classes for their own class, and the classes they attended.
      const mine = cleanClass(await myGrade());
      const { data: attended } = await admin.from("session_participants").select("session_id, joined_at").eq("user_id", user.id);
      const attendedIds = [...new Set((attended ?? []).map((a) => a.session_id as string))];
      const [{ data: open }, { data: past }] = await Promise.all([
        mine === null ? Promise.resolve({ data: [] })
          : admin.from("live_sessions").select(SESSION_COLUMNS).or(OPEN(now)).order("scheduled_start").limit(300),
        attendedIds.length
          ? admin.from("live_sessions").select(SESSION_COLUMNS).in("id", attendedIds).order("scheduled_start", { ascending: false }).limit(200)
          : Promise.resolve({ data: [] }),
      ]);
      const grades = await gradesOf([...(open ?? []), ...(past ?? [])].map((s) => s.id as string));
      const firstJoin = new Map<string, string>();
      for (const a of attended ?? []) if (a.joined_at && !firstJoin.has(a.session_id as string)) firstJoin.set(a.session_id as string, a.joined_at as string);
      return json({
        my_grade: mine,
        upcoming: (open ?? []).filter((s) => classKey(grades.get(s.id as string)) === classKey(mine)).map((s) => ({ ...publicSession(s, grades), eligible: true })),
        mine: (past ?? []).filter((s) => s.status !== "live").map((s) => ({ ...publicSession(s, grades), attended_at: firstJoin.get(s.id as string) ?? null })),
      });
    }

    if (action === "schedule") {
      const input = validateSchedule(body);
      let educatorId = user.id;
      if (await isAdmin()) {
        // An admin picks a teacher, or teaches the class themselves (no teacher / their own id).
        const chosen = String(body.educator_id ?? "");
        if (chosen && chosen !== user.id) {
          if (!UUID.test(chosen) || !(await isTeacherAccount(chosen))) throw new Error("Choose a teacher.");
          educatorId = chosen;
        }
      } else if (!(await isTeacherAccount(user.id))) {
        throw new Error("forbidden: only teachers and admins can schedule live classes");
      } else if ((await accessOf(user.id)) !== "approved") {
        throw new Error("You need the admin's approval before you can schedule live classes. Ask for it on this page.");
      }
      const { data, error } = await admin.from("live_sessions").insert({
        educator_id: educatorId, course_id: null, title: input.title, description: input.description,
        scheduled_start: input.start.toISOString(), scheduled_end: input.end.toISOString(),
        session_type: "group_class", max_participants: 500, video_provider: "custom", is_recorded: false, chat_enabled: true,
      }).select(SESSION_COLUMNS).single();
      if (error) throw new Error(error.message);
      try { await setGrade(data.id as string, input.grade); } catch (err) {
        await admin.from("live_sessions").delete().eq("id", data.id); // don't leave a class with no class set
        throw err;
      }
      return json({ session: publicSession(data, new Map([[data.id as string, input.grade]])) });
    }

    if (action === "join") {
      const session = await loadSession();
      const isTeacher = session.educator_id === user.id;
      if (["ended", "cancelled"].includes(String(session.status))) throw new Error("This class has ended.");
      let asAdmin = false;
      if (!isTeacher) {
        asAdmin = await isAdmin();
        if (!asAdmin) {
          const [grades, grade] = await Promise.all([gradesOf([session.id as string]), myGrade()]);
          const check = liveClassEligibility(grade, grades.get(session.id as string));
          if (!check.eligible) return json({ error: check.message, code: "not_eligible", reason: check.reason }, 403);
        }
        if (session.status !== "live" || !session.meeting_id) throw new Error(asAdmin ? "The class hasn't started yet. You can join once the teacher goes live." : "The class hasn't started yet. Join when your teacher goes live.");
      }
      const keys = { accessKey: env("HMS_ACCESS_KEY"), secret: env("HMS_APP_SECRET") };

      let roomId = session.meeting_id as string | null;
      if (isTeacher && !roomId) {
        const res = await fetch("https://api.100ms.live/v2/rooms", {
          method: "POST",
          headers: { Authorization: `Bearer ${await hmsManagementToken(keys)}`, "Content-Type": "application/json" },
          body: JSON.stringify({ name: `class-${session.id}`, description: String(session.title).slice(0, 100), template_id: env("HMS_TEMPLATE_ID") }),
        });
        const room = await res.json().catch(() => ({}));
        if (!res.ok || !room.id) throw new Error(`Couldn't create the 100ms room (${room.message ?? res.status}).`);
        roomId = room.id as string;
      }
      if (isTeacher && session.status !== "live") {
        const { error } = await admin.from("live_sessions").update({
          meeting_id: roomId, video_provider: "custom", status: "live", actual_start: session.actual_start ?? new Date().toISOString(), updated_at: new Date().toISOString(),
        }).eq("id", session.id);
        if (error) throw new Error(error.message);
      }

      const { data: existing } = await admin.from("session_participants").select("id").eq("session_id", session.id).eq("user_id", user.id).limit(1);
      if (existing?.length) {
        await admin.from("session_participants").update({ left_at: null }).eq("id", existing[0].id);
      } else {
        await admin.from("session_participants").insert({ session_id: session.id, user_id: user.id, role_in_session: isTeacher ? "host" : asAdmin ? "observer" : "student", joined_at: new Date().toISOString() });
      }

      const role = isTeacher || asAdmin ? env("HMS_TEACHER_ROLE", "teacher") : env("HMS_STUDENT_ROLE", "student");
      const token = await hmsAppToken(keys, { roomId: roomId!, userId: user.id, role });
      return json({ token, role: isTeacher ? "teacher" : asAdmin ? "admin" : "student", session: publicSession({ ...session, status: "live" }, await gradesOf([session.id as string])) });
    }

    if (action === "leave") {
      const session = await loadSession();
      await admin.from("session_participants").update({ left_at: new Date().toISOString() }).eq("session_id", session.id).eq("user_id", user.id).is("left_at", null);
      return json({ ok: true });
    }

    if (action === "update") {
      const session = await loadSession();
      if (session.educator_id !== user.id && !(await isAdmin())) throw new Error("forbidden: only the class's teacher or an admin can edit it");
      if (session.status !== "scheduled" && session.status !== "live") throw new Error("This class has finished, so it can't be edited.");
      const live = session.status === "live";
      const changes: Record<string, unknown> = { updated_at: new Date().toISOString() };
      if (body.title !== undefined) {
        const title = String(body.title ?? "").trim();
        if (!title || title.length > 150) throw new Error("Add a title (up to 150 characters).");
        changes.title = title;
      }
      if (body.description !== undefined) changes.description = String(body.description ?? "").trim().slice(0, 2000) || null;
      let start = new Date(String(session.scheduled_start));
      if (body.scheduled_start !== undefined && body.scheduled_start !== session.scheduled_start) {
        if (live) throw new Error("This class is already live, so its start time can't change.");
        start = new Date(String(body.scheduled_start));
        if (Number.isNaN(start.getTime())) throw new Error("Choose a start time.");
        changes.scheduled_start = start.toISOString();
      }
      let minutes = Math.round((new Date(String(session.scheduled_end)).getTime() - new Date(String(session.scheduled_start)).getTime()) / 60000);
      if (body.duration_minutes !== undefined) {
        minutes = Number(body.duration_minutes);
        if (!Number.isInteger(minutes) || minutes < 15 || minutes > 60) throw new Error("A class can be 15 to 60 minutes long.");
      }
      if (changes.scheduled_start || body.duration_minutes !== undefined) changes.scheduled_end = new Date(start.getTime() + minutes * 60000).toISOString();
      if (body.educator_id !== undefined && body.educator_id !== session.educator_id) {
        if (!(await isAdmin())) throw new Error("forbidden: only an admin can change a class's teacher");
        if (live) throw new Error("This class is already live, so its teacher can't change.");
        const chosen = String(body.educator_id ?? "") || user.id; // empty: the admin teaches it
        if (chosen !== user.id && (!UUID.test(chosen) || !(await isTeacherAccount(chosen)))) throw new Error("Choose a teacher.");
        changes.educator_id = chosen;
      }
      let grade: string | null = null;
      if (body.grade !== undefined) {
        grade = validGrade(body.grade);
        const current = (await gradesOf([session.id as string])).get(session.id as string);
        if (grade === current) grade = null;
        else if (live) throw new Error("This class is already live, so its class can't change.");
      }
      const { data, error } = await admin.from("live_sessions").update(changes).eq("id", session.id).in("status", ["scheduled", "live"]).select(SESSION_COLUMNS).maybeSingle();
      if (error) throw new Error(error.message);
      if (!data) throw new Error("This class has finished, so it can't be edited.");
      if (grade !== null) await setGrade(data.id as string, grade);
      return json({ session: publicSession(data, await gradesOf([data.id as string])) });
    }

    if (action === "request_access") {
      if (!(await isTeacherAccount(user.id))) throw new Error("forbidden: only teachers can ask to take live classes");
      const current = await accessOf(user.id);
      if (current === "approved" || current === "pending") return json({ access: current });
      const now = new Date().toISOString();
      const { error } = await admin.from("live_class_teachers").upsert({
        user_id: user.id, status: "pending", requested_at: now, reviewed_at: null, reviewed_by: null, access_removed_at: null, updated_at: now,
      }, { onConflict: "user_id" });
      if (error) throw new Error(error.message);
      return json({ access: "pending" });
    }

    if (action === "review_teacher") {
      if (!(await isAdmin())) throw new Error("forbidden: only an admin can approve teachers");
      const teacherId = String(body.user_id ?? "");
      const decision = String(body.decision ?? "");
      if (!UUID.test(teacherId) || !(await isTeacherAccount(teacherId))) throw new Error("Teacher not found");
      const status = { approve: "approved", reject: "rejected", remove: "rejected" }[decision];
      if (!status) throw new Error("decision must be approve, reject or remove");
      const now = new Date().toISOString();
      const { error } = await admin.from("live_class_teachers").upsert({
        user_id: teacherId, status, reviewed_at: now, reviewed_by: user.id, updated_at: now,
        access_removed_at: decision === "remove" ? now : null,
      }, { onConflict: "user_id" });
      if (error) throw new Error(error.message);
      return json({ ok: true, access: decision === "remove" ? "removed" : status });
    }

    if (action === "delete") {
      const session = await loadSession();
      if (session.educator_id !== user.id && !(await isAdmin())) throw new Error("forbidden: only the class's teacher or an admin can delete it");
      if (session.status === "live") throw new Error("This class is live. End it first.");
      if (session.status === "ended" || session.actual_start || session.meeting_id) throw new Error("This class has already taken place. It stays in the history with its attendance, so it can't be deleted.");
      // Tables that point at live_sessions have no ON DELETE CASCADE. A class that
      // never ran has no rows in them; if one does, the delete fails and nothing changes.
      const { error } = await admin.from("live_sessions").delete().eq("id", session.id).in("status", ["scheduled", "cancelled"]).is("actual_start", null);
      if (error) throw new Error(error.code === "23503" ? "This class has activity linked to it, so it can't be deleted. Cancel it instead." : error.message);
      return json({ ok: true });
    }

    if (action === "cancel") {
      const session = await loadSession();
      if (session.educator_id !== user.id && !(await isAdmin())) throw new Error("forbidden: only the class's teacher or an admin can cancel it");
      if (session.status !== "scheduled") throw new Error(session.status === "live" ? "This class is live. End it instead." : "This class can't be cancelled any more.");
      const { error } = await admin.from("live_sessions").update({ status: "cancelled", updated_at: new Date().toISOString() })
        .eq("id", session.id).eq("status", "scheduled");
      if (error) throw new Error(error.message);
      return json({ ok: true });
    }

    if (action === "end") {
      const session = await loadSession();
      const byTeacher = session.educator_id === user.id;
      if (!byTeacher && !(await isAdmin())) throw new Error("forbidden: only the class's teacher or an admin can end it");
      if (session.status !== "live" && session.status !== "scheduled") throw new Error("This class has already ended.");
      // An admin ending a class has to close the 100ms room too, or the teacher
      // and students stay connected. (The teacher's own app ends the room itself.)
      if (!byTeacher && session.meeting_id) {
        try {
          const keys = { accessKey: env("HMS_ACCESS_KEY"), secret: env("HMS_APP_SECRET") };
          await fetch(`https://api.100ms.live/v2/active-rooms/${encodeURIComponent(String(session.meeting_id))}/end-room`, {
            method: "POST",
            headers: { Authorization: `Bearer ${await hmsManagementToken(keys)}`, "Content-Type": "application/json" },
            body: JSON.stringify({ reason: "Class ended by an admin", lock: false }),
          });
        } catch { /* room already closed or 100ms not set up: the class is still marked ended */ }
      }
      const { error } = await admin.from("live_sessions").update({
        status: "ended", actual_end: new Date().toISOString(), updated_at: new Date().toISOString(),
      }).eq("id", session.id);
      if (error) throw new Error(error.message);
      await admin.from("session_participants").update({ left_at: new Date().toISOString() }).eq("session_id", session.id).is("left_at", null);
      return json({ ok: true });
    }

    return json({ error: "Unknown action" }, 400);
  } catch (error) {
    return fail(error);
  }
});
