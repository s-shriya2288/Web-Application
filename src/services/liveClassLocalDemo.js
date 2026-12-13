// Local demo mode for live classes: stands in for the live-class edge function
// so the real student / teacher pages can be clicked through on localhost
// before the function is deployed. Only active when `npm run dev` AND
// VITE_LIVE_CLASS_LOCAL_DEMO=true (see liveClassApi.js); a production build
// never uses it.
// The sample classes are kept by the Vite dev server (vite.config.js,
// POST /__live-class-demo), so a student and a teacher signed in in two
// different windows (e.g. one private) see the same classes. Restarting
// `npm run dev` starts again from the sample data. Nothing is sent to
// Supabase or 100ms.
// Same answers as the edge function: list / schedule / update / delete / join / leave / end / cancel.
// Class eligibility: the browser sends the signed-in student's real grade
// (student_profiles.grade) as `grade`, and the same rule as the function decides.
import { classEligibility, courseGrades } from "../../supabase/functions/_shared/classGrades.js";

const COURSES = [
  { id: "demo-c1", title: "Class 10 Mathematics", educator_id: "demo-t1", educator_name: "Ms. Priya Sharma", target_grades: ["10th Grade"] },
  { id: "demo-c2", title: "Class 10 Science", educator_id: "demo-t2", educator_name: "Mr. Arjun Verma", target_grades: ["10th Grade"] },
  { id: "demo-c3", title: "Class 12 Physics", educator_id: "demo-t2", educator_name: "Mr. Arjun Verma", target_grades: ["12th Grade"] },
];

const iso = (now, min) => new Date(now + min * 60000).toISOString();

export function seed(now = Date.now()) {
  const make = (id, title, course, startMin, extra = {}) => ({
    id, title, description: null, course_id: course.id, educator_id: course.educator_id,
    scheduled_start: iso(now, startMin), scheduled_end: iso(now, startMin + 60),
    actual_start: null, actual_end: null, status: "scheduled", chat_enabled: true, ...extra,
  });
  return {
    sessions: [
      make("demo-s1", "Quadratic equations: live problem solving", COURSES[0], -8, { status: "live", actual_start: iso(now, -8) }),
      make("demo-s2", "Light: reflection and refraction", COURSES[1], 25),
      make("demo-s3", "Arithmetic progressions", COURSES[0], 60 * 26),
      make("demo-s4", "Electrostatics: Coulomb's law", COURSES[2], 60 * 50),
      make("demo-s5", "Polynomials: zeroes and coefficients", COURSES[0], -60 * 48, { status: "ended", actual_start: iso(now, -60 * 48), actual_end: iso(now, -60 * 47) }),
      make("demo-s6", "Chemical reactions and equations", COURSES[1], -60 * 24, { status: "ended", actual_start: iso(now, -60 * 24), actual_end: iso(now, -60 * 23) }),
      make("demo-s7", "Current electricity (moved)", COURSES[2], -60 * 30, { status: "cancelled" }),
    ],
    // student attendance: you (the signed-in student) + other students per class
    attended: { "demo-s5": iso(now, -60 * 48 + 2), "demo-s6": iso(now, -60 * 24 + 1) },
    others: { "demo-s1": 23, "demo-s5": 31, "demo-s6": 27 },
  };
}

// The signed-in student's grade, read from their own student_profiles row
// (browser only; the dev server has no Supabase session).
async function myGrade() {
  try {
    const { supabase } = await import("./supabaseClient");
    const { data: { session } } = await supabase.auth.getSession();
    if (!session?.user?.id) return null;
    const { data } = await supabase.from("student_profiles").select("grade").eq("user_id", session.user.id).maybeSingle();
    return data?.grade ?? null;
  } catch { return null; }
}

// Browser side: ask the dev server.
export async function handle(action, body = {}) {
  if (body.portal === "student" && (action === "list" || action === "join")) body = { ...body, grade: await myGrade() };
  const res = await fetch("/__live-class-demo", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, body }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || "Local demo server isn't running. Restart npm run dev.");
    err.code = data.code;
    err.status = res.status;
    throw err;
  }
  return data;
}

const courseOf = (id) => COURSES.find((c) => c.id === id);
const titleOf = (id) => courseOf(id)?.title ?? null;
const teacherOf = (id) => COURSES.find((c) => c.educator_id === id)?.educator_name ?? null;
const view = (s) => ({ ...s, course_title: titleOf(s.course_id) });
const open = (s) => ["scheduled", "live"].includes(s.status);
const byStart = (a, b) => new Date(a.scheduled_start) - new Date(b.scheduled_start);

function find(db, id) {
  const s = db.sessions.find((x) => x.id === id);
  if (!s) throw new Error("Class not found");
  return s;
}

// Dev server side: apply one action to the shared sample data (`db` is changed in place).
export function run(db, action, body = {}) {
  const now = new Date();

  if (action === "list") {
    if (body.portal === "student") {
      return {
        upcoming: db.sessions.filter((s) => open(s) && (s.status === "live" || new Date(s.scheduled_end) > now)).sort(byStart).map((s) => {
          const check = classEligibility(body.grade, courseOf(s.course_id));
          return { ...view(s), course_grades: check.course_grades, eligible: check.eligible, not_eligible_message: check.eligible ? null : check.message };
        }),
        mine: db.sessions.filter((s) => db.attended[s.id] && s.status !== "live").sort((a, b) => byStart(b, a))
          .map((s) => ({ ...view(s), attended_at: db.attended[s.id] })),
      };
    }
    const rows = db.sessions.map((s) => ({
      ...view(s),
      educator_name: teacherOf(s.educator_id),
      attendee_count: (db.others[s.id] || 0) + (db.attended[s.id] ? 1 : 0),
    }));
    return {
      courses: COURSES.map(({ target_grades: _t, ...c }) => (body.portal === "admin"
        ? { ...c, grades: courseGrades({ ...c, target_grades: _t }) }
        : { id: c.id, title: c.title, grades: courseGrades({ ...c, target_grades: _t }) })),
      upcoming: rows.filter(open).sort(byStart),
      past: rows.filter((s) => !open(s)).sort((a, b) => byStart(b, a)),
    };
  }

  if (action === "schedule") {
    const course = COURSES.find((c) => c.id === body.course_id);
    if (!course) throw new Error("Choose a course.");
    const title = String(body.title || "").trim();
    if (title.length < 3 || title.length > 150) throw new Error("Title must be 3 to 150 characters.");
    const start = new Date(body.scheduled_start);
    if (Number.isNaN(start.getTime())) throw new Error("Choose a valid start time.");
    const minutes = Math.min(360, Math.max(15, Number(body.duration_minutes) || 60));
    const session = {
      id: `demo-${Date.now().toString(36)}`, title, description: String(body.description || "").trim() || null, course_id: course.id, educator_id: course.educator_id,
      scheduled_start: start.toISOString(), scheduled_end: new Date(start.getTime() + minutes * 60000).toISOString(),
      actual_start: null, actual_end: null, status: "scheduled", chat_enabled: true,
    };
    db.sessions.push(session);
    return { session: view(session) };
  }

  if (action === "update") {
    const s = find(db, body.session_id);
    if (!open(s)) throw new Error("This class has finished, so it can't be edited.");
    const live = s.status === "live";
    const next = {};
    if (body.title !== undefined) {
      const title = String(body.title || "").trim();
      if (title.length < 3 || title.length > 150) throw new Error("Title must be 3 to 150 characters.");
      next.title = title;
    }
    if (body.description !== undefined) next.description = String(body.description || "").trim() || null;
    let start = new Date(s.scheduled_start);
    if (body.scheduled_start !== undefined) {
      if (live) throw new Error("This class is already live, so its start time can't change.");
      start = new Date(body.scheduled_start);
      if (Number.isNaN(start.getTime())) throw new Error("Choose a start time.");
      next.scheduled_start = start.toISOString();
    }
    let minutes = Math.round((new Date(s.scheduled_end) - new Date(s.scheduled_start)) / 60000);
    if (body.duration_minutes !== undefined) {
      minutes = Number(body.duration_minutes);
      if (!Number.isInteger(minutes) || minutes < 15 || minutes > 360) throw new Error("Duration must be 15 to 360 minutes.");
    }
    if (next.scheduled_start || body.duration_minutes !== undefined) next.scheduled_end = new Date(start.getTime() + minutes * 60000).toISOString();
    if (body.course_id !== undefined && body.course_id !== s.course_id) {
      if (live) throw new Error("This class is already live, so its course can't change.");
      const course = COURSES.find((c) => c.id === body.course_id);
      if (!course) throw new Error("Choose a course.");
      Object.assign(next, { course_id: course.id, educator_id: course.educator_id });
    }
    Object.assign(s, next);
    return { session: view(s) };
  }

  if (action === "delete") {
    const s = find(db, body.session_id);
    if (s.status === "live") throw new Error("This class is live. End it first.");
    if (s.status === "ended" || s.actual_start) throw new Error("This class has already taken place. It stays in the history with its attendance, so it can't be deleted.");
    db.sessions = db.sessions.filter((x) => x.id !== s.id);
    return { ok: true };
  }

  if (action === "join") {
    const s = find(db, body.session_id);
    if (!open(s)) throw new Error("This class has ended.");
    const asTeacher = body.portal === "teacher";
    const asAdmin = body.portal === "admin";
    if (!asTeacher && !asAdmin) {
      const check = classEligibility(body.grade, courseOf(s.course_id));
      if (!check.eligible) throw Object.assign(new Error(check.message), { code: "not_eligible", status: 403 });
    }
    if (!asTeacher && s.status !== "live") throw new Error(asAdmin ? "The class hasn't started yet. You can join once the teacher goes live." : "The class hasn't started yet. Join when your teacher goes live.");
    if (asAdmin) return { demo: true, role: "admin", session: { ...view(s), educator_name: teacherOf(s.educator_id) } };
    if (asTeacher && s.status !== "live") Object.assign(s, { status: "live", actual_start: s.actual_start || now.toISOString() });
    if (!asTeacher && !db.attended[s.id]) db.attended[s.id] = now.toISOString();
    if (asTeacher) db.others[s.id] = db.others[s.id] || 18;
    return { demo: true, role: asTeacher ? "teacher" : "student", session: { ...view(s), educator_name: teacherOf(s.educator_id) } };
  }

  if (action === "leave") return { ok: true };

  if (action === "end") {
    const s = find(db, body.session_id);
    if (!open(s)) throw new Error("This class has already ended.");
    Object.assign(s, { status: "ended", actual_start: s.actual_start || now.toISOString(), actual_end: now.toISOString() });
    return { ok: true };
  }

  if (action === "cancel") {
    const s = find(db, body.session_id);
    if (s.status !== "scheduled") throw new Error(s.status === "live" ? "This class is live. End it instead." : "This class can't be cancelled any more.");
    s.status = "cancelled";
    return { ok: true };
  }

  throw new Error("Unknown action");
}
