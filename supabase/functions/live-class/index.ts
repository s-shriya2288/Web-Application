// Live classes on 100ms. One function, POST { action, ... }:
//   list      { portal: 'student' | 'teacher' | 'admin' }
//             student: upcoming classes of courses they're enrolled in (each with
//             eligible / not_eligible_message for their class), and the
//             classes they attended ("My live classes").
//             teacher: their classes and their courses (for scheduling).
//             admin: every class on the platform, all courses, teacher names
//             and how many students attended each class.
//   schedule  { course_id, title, description?, scheduled_start, duration_minutes }
//             course's educator, or an admin (the class goes to the course's educator)
//   update    { session_id, title?, description?, scheduled_start?, duration_minutes?, course_id? }
//             educator or admin. A scheduled class: everything (course: admin
//             only, the class moves to that course's educator). A live class:
//             title, description and duration only.
//   delete    { session_id }   educator or admin: deletes a class that never ran
//             (scheduled or cancelled, never started). Classes that ran keep
//             their attendance history, so they can't be deleted.
//   join      { session_id } -> { token, role, session }
//             educator of the session: creates the 100ms room on first start
//             (meeting_id), marks the class live, gets the teacher role.
//             admin: only while the class is live, gets the teacher role with
//             camera and mic off (to watch, moderate, run polls or end it);
//             attendance row role 'observer'.
//             enrolled student: only while the class is live, and only if the
//             class is for their school class (student_profiles.grade vs the
//             course's target_grades / title, _shared/classGrades.js). Otherwise
//             403 { code: "not_eligible", error } and the page shows a pop-up.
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
import { classEligibility, courseGrades } from "../_shared/classGrades.js";

const SESSION_COLUMNS = "id, title, description, course_id, educator_id, scheduled_start, scheduled_end, actual_start, actual_end, status, meeting_id, chat_enabled";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function env(name: string, fallback?: string) {
  const value = Deno.env.get(name) ?? fallback;
  if (!value) throw new Error(`Live classes aren't set up yet (${name} missing).`);
  return value;
}

// What the browser may see about a session (never the 100ms room id).
function publicSession(s: Record<string, unknown>, courseTitles: Map<string, string>) {
  const { meeting_id: _room, ...rest } = s;
  return { ...rest, course_title: courseTitles.get(String(s.course_id)) ?? null };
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

    async function courseTitles(ids: string[]) {
      const unique = [...new Set(ids.filter(Boolean))];
      if (!unique.length) return new Map<string, string>();
      const { data } = await admin.from("courses").select("id, title").in("id", unique);
      return new Map((data ?? []).map((c) => [c.id as string, c.title as string]));
    }

    async function activeEnrollment(courseId: string | null) {
      if (!courseId) return false;
      const { data } = await admin.from("enrollments").select("id, expiry_date")
        .eq("student_id", user.id).eq("course_id", courseId).eq("is_active", true);
      return (data ?? []).some((e) => !e.expiry_date || new Date(e.expiry_date as string) > new Date());
    }

    async function myGrade() {
      const { data } = await admin.from("student_profiles").select("grade").eq("user_id", user.id).maybeSingle();
      return (data?.grade as string | null) ?? null;
    }

    async function coursesById(ids: string[]) {
      const unique = [...new Set(ids.filter(Boolean))];
      if (!unique.length) return new Map<string, Record<string, unknown>>();
      const { data } = await admin.from("courses").select("id, title, target_grades").in("id", unique);
      return new Map((data ?? []).map((c) => [c.id as string, c as Record<string, unknown>]));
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
        const [{ data: sessions, error }, { data: courses }] = await Promise.all([
          admin.from("live_sessions").select(SESSION_COLUMNS).order("scheduled_start", { ascending: false }).limit(300),
          admin.from("courses").select("id, title, educator_id, target_grades").order("title").limit(1000),
        ]);
        if (error) throw new Error(error.message);
        const list = sessions ?? [];
        const educatorIds = [...new Set([...list.map((s) => s.educator_id), ...(courses ?? []).map((c) => c.educator_id)].filter(Boolean) as string[])];
        const sessionIds = list.map((s) => s.id as string);
        const [{ data: people }, { data: attendance }] = await Promise.all([
          educatorIds.length ? admin.from("profiles").select("id, full_name, email").in("id", educatorIds) : Promise.resolve({ data: [] }),
          sessionIds.length ? admin.from("session_participants").select("session_id, user_id").in("session_id", sessionIds).eq("role_in_session", "student") : Promise.resolve({ data: [] }),
        ]);
        const names = new Map((people ?? []).map((p) => [p.id as string, (p.full_name || p.email || "Teacher") as string]));
        const attended = new Map<string, Set<string>>();
        for (const a of attendance ?? []) {
          const set = attended.get(a.session_id as string) ?? new Set<string>();
          set.add(a.user_id as string);
          attended.set(a.session_id as string, set);
        }
        const titles = new Map((courses ?? []).map((c) => [c.id as string, c.title as string]));
        const rows = list.map((s) => ({
          ...publicSession(s, titles),
          educator_name: names.get(s.educator_id as string) ?? null,
          attendee_count: attended.get(s.id as string)?.size ?? 0,
        }));
        return json({
          courses: (courses ?? []).map((c) => ({ id: c.id, title: c.title, educator_id: c.educator_id, educator_name: names.get(c.educator_id as string) ?? null, grades: courseGrades(c) })),
          upcoming: rows.filter((s) => ["scheduled", "live"].includes(String(s.status))).reverse(),
          past: rows.filter((s) => !["scheduled", "live"].includes(String(s.status))),
        });
      }
      if (body.portal === "teacher") {
        const [{ data: sessions, error }, { data: courses }] = await Promise.all([
          admin.from("live_sessions").select(SESSION_COLUMNS).eq("educator_id", user.id).order("scheduled_start", { ascending: false }).limit(200),
          admin.from("courses").select("id, title, target_grades").eq("educator_id", user.id).order("title"),
        ]);
        if (error) throw new Error(error.message);
        const titles = new Map((courses ?? []).map((c) => [c.id as string, c.title as string]));
        const list = (sessions ?? []).map((s) => publicSession(s, titles));
        return json({
          courses: (courses ?? []).map((c) => ({ id: c.id, title: c.title, grades: courseGrades(c) })),
          upcoming: list.filter((s) => ["scheduled", "live"].includes(String(s.status))).reverse(),
          past: list.filter((s) => !["scheduled", "live"].includes(String(s.status))),
        });
      }

      const { data: enrolls } = await admin.from("enrollments").select("course_id, expiry_date").eq("student_id", user.id).eq("is_active", true);
      const courseIds = (enrolls ?? []).filter((e) => !e.expiry_date || new Date(e.expiry_date as string) > new Date()).map((e) => e.course_id as string);
      const { data: attended } = await admin.from("session_participants").select("session_id, joined_at, left_at, duration_seconds").eq("user_id", user.id);
      const attendedIds = [...new Set((attended ?? []).map((a) => a.session_id as string))];

      const [{ data: upcoming }, { data: mine }] = await Promise.all([
        courseIds.length
          ? admin.from("live_sessions").select(SESSION_COLUMNS).in("course_id", courseIds).or(`status.eq.live,and(status.eq.scheduled,scheduled_end.gt.${now})`).order("scheduled_start").limit(100)
          : Promise.resolve({ data: [] }),
        attendedIds.length
          ? admin.from("live_sessions").select(SESSION_COLUMNS).in("id", attendedIds).order("scheduled_start", { ascending: false }).limit(200)
          : Promise.resolve({ data: [] }),
      ]);
      const [courseMap, grade] = await Promise.all([
        coursesById([...(upcoming ?? []), ...(mine ?? [])].map((s) => s.course_id as string)),
        myGrade(),
      ]);
      const titles = new Map([...courseMap].map(([id, c]) => [id, c.title as string]));
      const firstJoin = new Map<string, string>();
      for (const a of attended ?? []) if (a.joined_at && !firstJoin.has(a.session_id as string)) firstJoin.set(a.session_id as string, a.joined_at as string);
      return json({
        upcoming: (upcoming ?? []).map((s) => {
          const check = classEligibility(grade, courseMap.get(s.course_id as string));
          return { ...publicSession(s, titles), course_grades: check.course_grades, eligible: check.eligible, not_eligible_message: check.eligible ? null : check.message };
        }),
        mine: (mine ?? []).filter((s) => s.status !== "live").map((s) => ({ ...publicSession(s, titles), attended_at: firstJoin.get(s.id as string) ?? null })),
      });
    }

    if (action === "schedule") {
      const input = validateSchedule(body);
      const { data: course } = await admin.from("courses").select("id, educator_id").eq("id", input.courseId).maybeSingle();
      if (!course) throw new Error("Course not found");
      if (course.educator_id !== user.id && !(await isAdmin())) throw new Error("forbidden: not your course");
      if (!course.educator_id) throw new Error("This course has no teacher yet. Assign one before scheduling a class.");
      const { data, error } = await admin.from("live_sessions").insert({
        educator_id: course.educator_id, course_id: input.courseId, title: input.title, description: input.description,
        scheduled_start: input.start.toISOString(), scheduled_end: input.end.toISOString(),
        session_type: "group_class", max_participants: 500, video_provider: "custom", is_recorded: false, chat_enabled: true,
      }).select(SESSION_COLUMNS).single();
      if (error) throw new Error(error.message);
      return json({ session: publicSession(data, await courseTitles([input.courseId])) });
    }

    if (action === "join") {
      const session = await loadSession();
      const isTeacher = session.educator_id === user.id;
      if (["ended", "cancelled"].includes(String(session.status))) throw new Error("This class has ended.");
      let asAdmin = false;
      if (!isTeacher) {
        const enrolled = await activeEnrollment(session.course_id as string);
        asAdmin = !enrolled && (await isAdmin());
        if (!enrolled && !asAdmin) throw new Error("forbidden: you're not enrolled in this course");
        if (!asAdmin) {
          const [courseMap, grade] = await Promise.all([coursesById([session.course_id as string]), myGrade()]);
          const check = classEligibility(grade, courseMap.get(session.course_id as string));
          if (!check.eligible) return json({ error: check.message, code: "not_eligible", reason: check.reason, course_grades: check.course_grades }, 403);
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
      return json({ token, role: isTeacher ? "teacher" : asAdmin ? "admin" : "student", session: publicSession({ ...session, status: "live" }, await courseTitles([session.course_id as string])) });
    }

    if (action === "leave") {
      const session = await loadSession();
      await admin.from("session_participants").update({ left_at: new Date().toISOString() }).eq("session_id", session.id).eq("user_id", user.id).is("left_at", null);
      return json({ ok: true });
    }

    if (action === "update") {
      const session = await loadSession();
      const byAdmin = session.educator_id !== user.id && (await isAdmin());
      if (session.educator_id !== user.id && !byAdmin) throw new Error("forbidden: only the class's teacher or an admin can edit it");
      if (session.status !== "scheduled" && session.status !== "live") throw new Error("This class has finished, so it can't be edited.");
      const live = session.status === "live";
      const changes: Record<string, unknown> = { updated_at: new Date().toISOString() };
      if (body.title !== undefined) {
        const title = String(body.title ?? "").trim();
        if (title.length < 3 || title.length > 150) throw new Error("Title must be 3 to 150 characters.");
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
        if (!Number.isInteger(minutes) || minutes < 15 || minutes > 360) throw new Error("Duration must be 15 to 360 minutes.");
      }
      if (changes.scheduled_start || body.duration_minutes !== undefined) changes.scheduled_end = new Date(start.getTime() + minutes * 60000).toISOString();
      if (body.course_id !== undefined && body.course_id !== session.course_id) {
        if (live) throw new Error("This class is already live, so its course can't change.");
        const courseId = String(body.course_id ?? "");
        if (!UUID.test(courseId)) throw new Error("Choose a course.");
        const { data: course } = await admin.from("courses").select("id, educator_id").eq("id", courseId).maybeSingle();
        if (!course) throw new Error("Course not found");
        if (!byAdmin && !(await isAdmin()) && course.educator_id !== user.id) throw new Error("forbidden: not your course");
        if (!course.educator_id) throw new Error("This course has no teacher yet. Assign one before moving a class to it.");
        changes.course_id = courseId;
        changes.educator_id = course.educator_id;
      }
      const { data, error } = await admin.from("live_sessions").update(changes).eq("id", session.id).in("status", ["scheduled", "live"]).select(SESSION_COLUMNS).maybeSingle();
      if (error) throw new Error(error.message);
      if (!data) throw new Error("This class has finished, so it can't be edited.");
      return json({ session: publicSession(data, await courseTitles([data.course_id as string])) });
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
