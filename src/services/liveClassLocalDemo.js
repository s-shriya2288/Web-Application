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
// Each class is for one school class (`grade` 1-12). The browser sends the
// signed-in student's real grade (student_profiles.grade) as `student_grade`;
// students only see and join classes for their own class (same rule as the function).
import { classEligibility, gradeNumber } from "../../supabase/functions/_shared/classGrades.js";

const TEACHERS = [
  { id: "demo-t1", name: "Ms. Priya Sharma" },
  { id: "demo-t2", name: "Mr. Arjun Verma" },
];

const iso = (now, min) => new Date(now + min * 60000).toISOString();

export function seed(now = Date.now()) {
  const make = (id, title, grade, educatorId, startMin, extra = {}) => ({
    id, title, description: null, grade, educator_id: educatorId,
    scheduled_start: iso(now, startMin), scheduled_end: iso(now, startMin + 60),
    actual_start: null, actual_end: null, status: "scheduled", chat_enabled: true, ...extra,
  });
  return {
    sessions: [
      make("demo-s1", "Quadratic equations: live problem solving", 10, "demo-t1", -8, { status: "live", actual_start: iso(now, -8) }),
      make("demo-s2", "Light: reflection and refraction", 10, "demo-t2", 25),
      make("demo-s3", "Arithmetic progressions", 10, "demo-t1", 60 * 26),
      make("demo-s4", "Electrostatics: Coulomb's law", 12, "demo-t2", 60 * 50),
      make("demo-s8", "Fractions and decimals", 8, "demo-t1", 60 * 3),
      make("demo-s5", "Polynomials: zeroes and coefficients", 10, "demo-t1", -60 * 48, { status: "ended", actual_start: iso(now, -60 * 48), actual_end: iso(now, -60 * 47) }),
      make("demo-s6", "Chemical reactions and equations", 10, "demo-t2", -60 * 24, { status: "ended", actual_start: iso(now, -60 * 24), actual_end: iso(now, -60 * 23) }),
      make("demo-s7", "Current electricity (moved)", 12, "demo-t2", -60 * 30, { status: "cancelled" }),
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
  if (body.portal === "student" && (action === "list" || action === "join")) body = { ...body, student_grade: await myGrade() };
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

const teacherOf = (id) => TEACHERS.find((t) => t.id === id)?.name ?? null;
const view = (s) => ({ ...s });
const validGrade = (value) => {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > 12) throw new Error("Choose which class this is for.");
  return n;
};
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
      const mine = gradeNumber(body.student_grade);
      return {
        my_grade: mine,
        upcoming: mine === null ? [] : db.sessions
          .filter((s) => open(s) && (s.status === "live" || new Date(s.scheduled_end) > now) && s.grade === mine)
          .sort(byStart).map((s) => ({ ...view(s), eligible: true })),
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
      ...(body.portal === "admin" ? { teachers: TEACHERS } : {}),
      upcoming: rows.filter(open).sort(byStart),
      past: rows.filter((s) => !open(s)).sort((a, b) => byStart(b, a)),
    };
  }

  if (action === "schedule") {
    const grade = validGrade(body.grade);
    const educatorId = body.portal === "admin" || body.educator_id ? String(body.educator_id || "") : "demo-t1";
    if (!teacherOf(educatorId)) throw new Error("Choose a teacher.");
    const title = String(body.title || "").trim();
    if (title.length < 3 || title.length > 150) throw new Error("Title must be 3 to 150 characters.");
    const start = new Date(body.scheduled_start);
    if (Number.isNaN(start.getTime())) throw new Error("Choose a valid start time.");
    const minutes = Math.min(360, Math.max(15, Number(body.duration_minutes) || 60));
    const session = {
      id: `demo-${Date.now().toString(36)}`, title, description: String(body.description || "").trim() || null, grade, educator_id: educatorId,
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
    if (body.grade !== undefined && Number(body.grade) !== s.grade) {
      if (live) throw new Error("This class is already live, so its class can't change.");
      next.grade = validGrade(body.grade);
    }
    if (body.educator_id !== undefined && body.educator_id !== s.educator_id) {
      if (live) throw new Error("This class is already live, so its teacher can't change.");
      if (!teacherOf(body.educator_id)) throw new Error("Choose a teacher.");
      next.educator_id = body.educator_id;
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
      const check = s.grade ? classEligibility(body.student_grade, [s.grade]) : { eligible: false, message: "This class isn't open to students yet." };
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
