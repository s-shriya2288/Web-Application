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
// Each class is for one class (`grade`: a label such as "Class 10" or "Pre-K"). The browser sends the
// signed-in student's real grade (student_profiles.grade) as `student_grade`;
// students only see and join classes for their own class (same rule as the function).
import { classKey, cleanClass, liveClassEligibility } from "../../supabase/functions/_shared/classGrades.js";

const TEACHERS = [
  { id: "demo-t1", name: "Ms. Priya Sharma" },
  { id: "demo-t2", name: "Mr. Arjun Verma" },
];
// The signed-in admin in demo mode (an admin can teach a class themselves).
const ME = { id: "demo-admin", name: "You (admin)" };
const DEMO_TEACHER = "demo-t1"; // who the teacher portal is signed in as
const PEOPLE = [
  ...TEACHERS, ME,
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
      make("demo-s1", "Quadratic equations: live problem solving", "Class 10", "demo-t1", -8, { status: "live", actual_start: iso(now, -8) }),
      make("demo-s2", "Light: reflection and refraction", "Class 10", "demo-t2", 25),
      make("demo-s3", "Arithmetic progressions", "Class 10", "demo-t1", 60 * 26),
      make("demo-s4", "Electrostatics: Coulomb's law", "Class 12", "demo-t2", 60 * 50),
      make("demo-s8", "Fractions and decimals", "Class 8", "demo-t1", 60 * 3),
      make("demo-s5", "Polynomials: zeroes and coefficients", "Class 10", "demo-t1", -60 * 48, { status: "ended", actual_start: iso(now, -60 * 48), actual_end: iso(now, -60 * 47) }),
      make("demo-s6", "Chemical reactions and equations", "Class 10", "demo-t2", -60 * 24, { status: "ended", actual_start: iso(now, -60 * 24), actual_end: iso(now, -60 * 23) }),
      make("demo-s7", "Current electricity (moved)", "Class 12", "demo-t2", -60 * 30, { status: "cancelled" }),
    ],
    // student attendance: you (the signed-in student) + other students per class
    attended: { "demo-s5": iso(now, -60 * 48 + 2), "demo-s6": iso(now, -60 * 24 + 1) },
    others: { "demo-s1": 23, "demo-s5": 31, "demo-s6": 27 },
    // Teachers the admin allowed to schedule classes themselves (asked once).
    // The demo teacher portal signs in as demo-t1.
    access: { "demo-t1": { status: "approved", requested_at: iso(now, -60 * 72) }, "demo-t2": { status: "pending", requested_at: iso(now, -90) } },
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

const teacherOf = (id) => PEOPLE.find((t) => t.id === id)?.name ?? null;
const view = (s) => ({ ...s });
const validGrade = (value) => {
  const label = cleanClass(value);
  if (!label) throw new Error("Choose which class this is for.");
  return label;
};
const validTitle = (value) => {
  const title = String(value || "").trim();
  if (!title || title.length > 150) throw new Error("Add a title (up to 150 characters).");
  return title;
};
let nextId = 0; // two classes made in the same millisecond still get different ids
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
      const mine = cleanClass(body.student_grade);
      return {
        my_grade: mine,
        upcoming: mine === null ? [] : db.sessions
          .filter((s) => open(s) && (s.status === "live" || new Date(s.scheduled_end) > now) && classKey(s.grade) === classKey(mine))
          .sort(byStart).map((s) => ({ ...view(s), eligible: true })),
        mine: db.sessions.filter((s) => db.attended[s.id] && s.status !== "live").sort((a, b) => byStart(b, a))
          .map((s) => ({ ...view(s), attended_at: db.attended[s.id] })),
      };
    }
    const rows = db.sessions.map((s) => ({
      ...view(s),
      educator_name: teacherOf(s.educator_id),
      attendee_count: (db.others[s.id] || 0) + (db.attended[s.id] ? 1 : 0),
      ...(body.portal === "admin" ? { is_mine: s.educator_id === ME.id } : {}),
    }));
    const access = db.access || (db.access = {});
    return {
      ...(body.portal === "admin" ? {
        me: ME, teachers: TEACHERS,
        teacher_access: Object.entries(access).map(([id, a]) => ({ id, name: teacherOf(id), ...a })),
      } : {}),
      ...(body.portal === "teacher" ? { access: access[DEMO_TEACHER]?.status ?? "none" } : {}),
      upcoming: rows.filter(open).sort(byStart),
      past: rows.filter((s) => !open(s)).sort((a, b) => byStart(b, a)),
    };
  }

  if (action === "schedule") {
    const grade = validGrade(body.grade);
    // An admin picks a teacher or teaches it themselves (no educator_id); a teacher schedules for themselves.
    const educatorId = body.portal === "admin" ? String(body.educator_id || ME.id) : String(body.educator_id || DEMO_TEACHER);
    if (!teacherOf(educatorId)) throw new Error("Choose a teacher.");
    // A teacher schedules for themselves only once the admin has approved them.
    if (body.portal !== "admin" && db.access?.[educatorId]?.status !== "approved") throw new Error("You need the admin's approval before you can schedule live classes. Ask for it on this page.");
    const title = validTitle(body.title);
    const start = new Date(body.scheduled_start);
    if (Number.isNaN(start.getTime())) throw new Error("Choose a valid start time.");
    const minutes = Number(body.duration_minutes ?? 60);
    if (!Number.isInteger(minutes) || minutes < 15 || minutes > 60) throw new Error("A class can be 15 to 60 minutes long.");
    const session = {
      id: `demo-${Date.now().toString(36)}-${(nextId += 1)}`, title, description: String(body.description || "").trim() || null, grade, educator_id: educatorId,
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
      next.title = validTitle(body.title);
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
      if (!Number.isInteger(minutes) || minutes < 15 || minutes > 60) throw new Error("A class can be 15 to 60 minutes long.");
    }
    if (next.scheduled_start || body.duration_minutes !== undefined) next.scheduled_end = new Date(start.getTime() + minutes * 60000).toISOString();
    if (body.grade !== undefined && cleanClass(body.grade) !== s.grade) {
      if (live) throw new Error("This class is already live, so its class can't change.");
      next.grade = validGrade(body.grade);
    }
    if (body.educator_id !== undefined && body.educator_id !== s.educator_id) {
      if (live) throw new Error("This class is already live, so its teacher can't change.");
      const chosen = body.educator_id || ME.id;
      if (!teacherOf(chosen)) throw new Error("Choose a teacher.");
      next.educator_id = chosen;
    }
    Object.assign(s, next);
    return { session: view(s) };
  }

  if (action === "request_access") {
    const access = db.access || (db.access = {});
    const current = access[DEMO_TEACHER]?.status;
    if (current === "approved" || current === "pending") return { access: current };
    access[DEMO_TEACHER] = { status: "pending", requested_at: now.toISOString() }; // also clears "removed"
    return { access: "pending" };
  }

  if (action === "review_teacher") {
    if (body.portal !== "admin") throw new Error("forbidden: only an admin can approve teachers");
    if (!TEACHERS.some((t) => t.id === body.user_id)) throw new Error("Teacher not found");
    const status = { approve: "approved", reject: "rejected", remove: "removed" }[body.decision]; // the function stores "removed" as rejected + access_removed_at
    if (!status) throw new Error("decision must be approve, reject or remove");
    const access = db.access || (db.access = {});
    access[body.user_id] = { requested_at: now.toISOString(), ...access[body.user_id], status, reviewed_at: now.toISOString() };
    return { ok: true, access: status };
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
    // An admin who teaches this class joins as its teacher (starts it).
    const asTeacher = body.portal === "teacher" || (body.portal === "admin" && s.educator_id === ME.id);
    const asAdmin = body.portal === "admin" && !asTeacher;
    if (!asTeacher && !asAdmin) {
      const check = liveClassEligibility(body.student_grade, s.grade);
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
