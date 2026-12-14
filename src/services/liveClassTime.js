// Pure date helper for live class lists (no Supabase import, so the dev demo can use it).
// "Live now" / "Starts in 25 min" / "Tomorrow, 5:00 PM".
export function whenLabel(session, now = new Date()) {
  if (session?.status === "live") return "Live now";
  const start = new Date(session?.scheduled_start);
  if (Number.isNaN(start.getTime())) return "";
  const end = new Date(session?.scheduled_end);
  if (end.getTime() <= now.getTime()) return "Not started"; // its time passed and the teacher never went live
  const minutes = Math.round((start - now) / 60000);
  if (minutes <= 0) return "Starting soon";
  if (minutes < 60) return `Starts in ${minutes} min`;
  const time = start.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const sameDay = start.toDateString() === now.toDateString();
  const tomorrow = new Date(now); tomorrow.setDate(now.getDate() + 1);
  if (sameDay) return `Today, ${time}`;
  if (start.toDateString() === tomorrow.toDateString()) return `Tomorrow, ${time}`;
  return `${start.toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" })}, ${time}`;
}

const DAY = 24 * 60 * 60 * 1000;

// "Class 8" / "Pre-K" / a typed label; "No class set" for older classes without one.
export const classLabel = (s) => {
  const g = s?.grade;
  if (g === null || g === undefined || g === "") return "No class set";
  return /^\d{1,2}$/.test(String(g)) ? `Class ${g}` : String(g);
};

// Live classes first, then the soonest ones in the next 7 days; at most `limit`.
export function pickReminders(upcoming = [], now = new Date(), limit = 3) {
  // Classes that aren't for the student's class aren't reminded about.
  const soon = upcoming.filter((s) => s.eligible !== false).filter((s) => s.status === "live" || (new Date(s.scheduled_start) - now < 7 * DAY && new Date(s.scheduled_end) > now));
  return soon.sort((a, b) => (a.status === "live") === (b.status === "live")
    ? new Date(a.scheduled_start) - new Date(b.scheduled_start)
    : a.status === "live" ? -1 : 1).slice(0, limit);
}


// Form helpers shared by the teacher and admin schedule / edit forms.
export const DURATIONS = [15, 30, 45, 60]; // suggestions; any 15-60 minutes can be typed (a class is at most 1 hour)
export const MIN_DURATION = 15;
export const MAX_DURATION = 60;

// What's missing in a schedule / edit form, as one sentence naming only those
// things ("Choose a teacher."), or "" when the form can be sent.
export function formProblem(form, { needTeacher = false } = {}) {
  const missing = [];
  if (!String(form.grade || "").trim()) missing.push("choose the class");
  if (needTeacher && !form.educator_id) missing.push("choose a teacher");
  if (!String(form.title || "").trim()) missing.push("add a title");
  if (!form.scheduled_start) missing.push("pick a start time");
  if (missing.length) {
    const text = missing.length === 1 ? missing[0] : `${missing.slice(0, -1).join(", ")} and ${missing.at(-1)}`;
    return `${text[0].toUpperCase()}${text.slice(1)}.`;
  }
  const minutes = Number(form.duration_minutes);
  if (!Number.isInteger(minutes) || minutes < MIN_DURATION || minutes > MAX_DURATION) return `A class can be ${MIN_DURATION} to ${MAX_DURATION} minutes long.`;
  return "";
}
export const durationMinutes = (s) => Math.max(0, Math.round((new Date(s?.scheduled_end) - new Date(s?.scheduled_start)) / 60000)) || 60;
// ISO time -> value for <input type="datetime-local"> (local time, no seconds).
export function toLocalInput(value) {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
// What to send for an edit: only the fields that changed (a live class can't
// move its start, class or teacher).
export function classChanges(session, form) {
  const out = {};
  const title = form.title.trim();
  if (title !== session.title) out.title = title;
  const description = (form.description || "").trim();
  if (description !== (session.description || "")) out.description = description;
  if (session.status !== "live") {
    const grade = String(form.grade || "").trim();
    if (grade && grade !== String(session.grade ?? "")) out.grade = grade;
    if (form.educator_id && form.educator_id !== session.educator_id) out.educator_id = form.educator_id;
    if (form.scheduled_start && form.scheduled_start !== toLocalInput(session.scheduled_start)) out.scheduled_start = new Date(form.scheduled_start).toISOString();
  }
  if (Number(form.duration_minutes) !== durationMinutes(session)) out.duration_minutes = Number(form.duration_minutes);
  return out;
}
