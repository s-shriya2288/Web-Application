// Live class lists, shared by the real pages (data from services/liveClassApi)
// and the dev demo (sample data). Views only: no data loading here.
import { useState } from "react";
import Button from "../ui/Button";
import Modal from "../ui/Modal";
import { VideoIcon } from "../ui/icons";
import { classChanges, classLabel, durationMinutes, formProblem, toLocalInput, whenLabel } from "../../services/liveClassTime";
import { ClassPicker, DurationInput } from "./LiveClassFields";

// Shown when a student tries to join a class that isn't for their school class
// (the live-class function refuses it too: code "not_eligible").
export function NotEligibleModal({ open, message, onClose, action }) {
  return (
    <Modal open={open} onClose={onClose} title="You're not eligible for this class"
      footer={<div className="flex flex-wrap justify-end gap-2">{action || <Button size="sm" fullWidth={false} onClick={onClose}>OK</Button>}</div>}>
      <div className="flex gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-danger/10 text-lg text-danger" aria-hidden="true">!</span>
        <div className="text-sm leading-6 text-text/70">
          <p>{message || "This live class isn't for your class, so you can't join it."}</p>
          <p className="mt-2 text-text/55">If your class is wrong, update it in your profile. If you think this is a mistake, contact your teacher.</p>
        </div>
      </div>
    </Modal>
  );
}

const dateTime = (value) => {
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleString([], { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
};
const minutesBetween = (a, b) => Math.max(0, Math.round((new Date(b) - new Date(a)) / 60000));

function Badge({ live, children }) {
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ${live ? "bg-danger text-white" : "bg-primary/10 text-primary"}`}>
      {live && <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-white" />}{children}
    </span>
  );
}

function Empty({ title, body }) {
  return (
    <div className="rounded-2xl border border-dashed border-text/15 bg-white px-6 py-12 text-center">
      <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-primary/10 text-primary"><VideoIcon /></span>
      <p className="mt-3 font-semibold text-text">{title}</p>
      <p className="mt-1 text-sm text-text/55">{body}</p>
    </div>
  );
}

function ClassCard({ session, right, meta }) {
  return (
    <li className="flex flex-col gap-3 rounded-2xl bg-white p-4 shadow-sm sm:flex-row sm:items-center sm:justify-between sm:p-5">
      <div className="min-w-0">
        <p className="text-xs font-semibold uppercase tracking-wide text-text/45">{classLabel(session)}</p>
        <p className="mt-0.5 truncate font-display text-lg font-semibold text-text">{session.title}</p>
        <p className="mt-1 text-sm text-text/55">{meta}</p>
      </div>
      <div className="flex shrink-0 items-center gap-2">{right}</div>
    </li>
  );
}

function Status({ loading, error, onRetry }) {
  if (loading) return <p className="py-10 text-center text-sm text-text/50" role="status">Loading live classes…</p>;
  if (error) return (
    <div className="rounded-2xl bg-danger/10 px-5 py-4 text-sm text-danger" role="alert">
      {error} {onRetry && <button type="button" className="ml-2 font-semibold underline" onClick={onRetry}>Try again</button>}
    </div>
  );
  return null;
}

// ---- Student view -------------------------------------------------------
// Same look as the student Dashboard / Test series / My tests pages: white
// header card, hairline-bordered cards, quiet tinted icon tiles, pill buttons.
// Presentation only: data, tabs, join and eligibility handling are unchanged.
const S_PAGE = "mx-auto w-full max-w-7xl space-y-6 px-4 py-4 pb-12 sm:space-y-8 sm:px-6 sm:py-6 lg:px-8";
const S_SURFACE = "rounded-2xl bg-white ring-1 ring-(--lp-line) shadow-[0_1px_2px_rgb(15_17_21/0.04)]";
const S_FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--lp-blue-deep)";
const S_TINTS = [
  "bg-(--lp-blue-soft) text-(--lp-blue-deep)",
  "bg-(--lp-yellow-soft) text-(--lp-ink)",
  "bg-(--lp-grey) text-(--lp-ink)",
];

function StudentChip({ live, children }) {
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold ${live ? "bg-danger text-white" : "bg-(--lp-blue-soft) text-(--lp-blue-deep)"}`}>
      {live && <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-white" aria-hidden="true" />}{children}
    </span>
  );
}

function StudentEmpty({ title, body }) {
  return (
    <div className={`${S_SURFACE} flex flex-col items-center px-6 py-14 text-center`}>
      <span className="grid h-16 w-16 place-items-center rounded-full bg-(--lp-blue-soft) text-(--lp-blue-deep)" aria-hidden="true"><VideoIcon className="h-7 w-7" /></span>
      <p className="mt-5 font-display text-lg font-semibold text-(--lp-ink)">{title}</p>
      <p className="mt-1.5 max-w-sm text-sm leading-relaxed text-(--lp-muted)">{body}</p>
    </div>
  );
}

function StudentStatus({ loading, error, onRetry }) {
  if (loading) {
    return (
      <div role="status" aria-live="polite" className="flex items-center justify-center gap-3 py-10 text-sm font-semibold text-(--lp-muted)">
        <span className="flex items-center gap-1.5" aria-hidden="true">
          {[0, 1, 2].map((i) => <span key={i} className="h-2.5 w-2.5 rounded-full bg-(--lp-blue) motion-safe:animate-pulse" style={{ animationDelay: `${i * 180}ms` }} />)}
        </span>
        Loading live classes…
      </div>
    );
  }
  if (error) {
    return (
      <div role="alert" className="rounded-2xl bg-danger/10 px-5 py-4 text-sm text-danger ring-1 ring-danger/15">
        {error} {onRetry && <button type="button" className={`ml-2 rounded font-semibold underline ${S_FOCUS}`} onClick={onRetry}>Try again</button>}
      </div>
    );
  }
  return null;
}

function StudentClassCard({ session, meta, right, index }) {
  return (
    <li className={`flex flex-col gap-4 p-4 transition-[transform,box-shadow] duration-200 ease-out hover:-translate-y-0.5 hover:shadow-[0_14px_30px_-18px_rgb(15_17_21/0.28)] sm:flex-row sm:items-center sm:justify-between sm:p-5 ${S_SURFACE}`}>
      <div className="flex min-w-0 items-start gap-3.5">
        <span className={`grid h-11 w-11 shrink-0 place-items-center rounded-xl ${S_TINTS[index % S_TINTS.length]}`} aria-hidden="true"><VideoIcon className="h-5 w-5" /></span>
        <div className="min-w-0">
          <p className="truncate text-[11px] font-semibold uppercase tracking-[0.12em] text-(--lp-muted)">{session.grade ? classLabel(session) : "Live class"}</p>
          <p className="mt-0.5 truncate font-display text-[17px] font-semibold leading-snug tracking-tight text-(--lp-ink)">{session.title}</p>
          <p className="mt-1 text-sm text-(--lp-muted)">{meta}</p>
        </div>
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-2">{right}</div>
    </li>
  );
}

// Student: "Upcoming" (classes for their own school class) and "My live classes"
// (classes they attended). myGrade null = their profile has no class yet.
export function StudentLiveClassesView({ upcoming = [], mine = [], myGrade, loading, error, onRetry, onJoin, now = new Date(), initialTab = "upcoming" }) {
  const [tab, setTab] = useState(initialTab);
  const [blocked, setBlocked] = useState(null); // the class a student can't join
  const join = (s) => (s.eligible === false ? setBlocked(s) : onJoin(s));
  const tabClass = (key) => `rounded-full px-4 py-2 text-sm font-semibold transition-colors duration-150 ${S_FOCUS} ${tab === key ? "bg-(--lp-ink) text-white" : "text-(--lp-muted) hover:text-(--lp-ink)"}`;
  return (
    <div className={S_PAGE}>
      <header className={`${S_SURFACE} flex flex-col gap-5 p-5 sm:p-8 md:flex-row md:items-center md:justify-between`}>
        <div className="min-w-0">
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-(--lp-muted)">Learn live</p>
          <h1 className="mt-2 font-display text-[1.75rem] font-semibold leading-tight tracking-tight text-(--lp-ink) sm:text-[2.25rem]">Live classes</h1>
          <p className="mt-2 max-w-xl text-sm leading-relaxed text-(--lp-muted) sm:text-[15px]">Watch your teacher live and ask questions in the chat. Classes you attend are listed under My live classes.</p>
        </div>
        <div className="inline-flex shrink-0 gap-1 self-start rounded-full bg-(--lp-grey) p-1 ring-1 ring-(--lp-line) md:self-auto" role="tablist">
          <button type="button" role="tab" aria-selected={tab === "upcoming"} className={tabClass("upcoming")} onClick={() => setTab("upcoming")}>Upcoming ({upcoming.length})</button>
          <button type="button" role="tab" aria-selected={tab === "mine"} className={tabClass("mine")} onClick={() => setTab("mine")}>My live classes ({mine.length})</button>
        </div>
      </header>
      <div>
        <StudentStatus loading={loading} error={error} onRetry={onRetry} />
        {!loading && !error && tab === "upcoming" && (upcoming.length === 0
          ? (myGrade === null
            ? <StudentEmpty title="Add your class to see live classes" body="Live classes are for one class each (for example Class 10). Add your class in Account, then come back here." />
            : <StudentEmpty title="No upcoming live classes" body={myGrade ? `When a teacher schedules a class for ${classLabel({ grade: myGrade })}, it shows up here.` : "When a teacher schedules a class for your class, it shows up here."} />)
          : <ul className="space-y-3">{upcoming.map((s, i) => (
            <StudentClassCard key={s.id} session={s} index={i}
              meta={`${dateTime(s.scheduled_start)} · ${minutesBetween(s.scheduled_start, s.scheduled_end)} min`}
              right={<>
                {s.eligible === false && <span className="rounded-full bg-(--lp-grey) px-3 py-1 text-xs font-semibold text-(--lp-muted) ring-1 ring-(--lp-line)">Not for your class</span>}
                {s.status === "live"
                  ? <><StudentChip live>Live</StudentChip><button type="button" onClick={() => join(s)} className={`inline-flex items-center justify-center rounded-full bg-(--lp-ink) px-5 py-2.5 text-sm font-semibold text-white transition-colors duration-200 hover:bg-(--lp-blue-deep) ${S_FOCUS}`}>Join class</button></>
                  : <StudentChip>{whenLabel(s, now)}</StudentChip>}
              </>} />
          ))}</ul>)}
        {!loading && !error && tab === "mine" && (mine.length === 0
          ? <StudentEmpty title="No live classes yet" body="Classes you join appear here." />
          : <ul className="space-y-3">{mine.map((s, i) => (
            <StudentClassCard key={s.id} session={s} index={i}
              meta={`Attended ${dateTime(s.attended_at || s.actual_start || s.scheduled_start)}`}
              right={<span className="rounded-full bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-700">Attended</span>} />
          ))}</ul>)}
      </div>
      <NotEligibleModal open={Boolean(blocked)} message={blocked?.not_eligible_message} onClose={() => setBlocked(null)} />
    </div>
  );
}

const fieldClass = "mt-1.5 w-full rounded-xl border border-text/15 px-3 py-2.5 text-sm outline-none focus:border-primary focus:ring-2 focus:ring-primary/30 disabled:opacity-60";

// Teacher: edit one of their classes. A live class keeps its class and start time.
function EditClassModal({ session, onClose, onSave }) {
  const live = session.status === "live";
  const [form, setForm] = useState({ grade: session.grade ? classLabel(session) : "", title: session.title || "", description: session.description || "", scheduled_start: toLocalInput(session.scheduled_start), duration_minutes: durationMinutes(session) });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));
  const setValue = (key) => (value) => setForm((f) => ({ ...f, [key]: value }));

  async function save() {
    const problem = formProblem(form);
    if (problem) { setError(problem); return; }
    const changes = classChanges(session, form);
    if (Object.keys(changes).length === 0) { onClose(); return; }
    setSaving(true); setError("");
    try { await onSave(changes); onClose(); } catch (err) { setError(err?.message || "Couldn't save the changes."); } finally { setSaving(false); }
  }

  return (
    <Modal open onClose={onClose} hideClose title="Edit live class" footer={<div className="flex flex-wrap justify-end gap-2">
      <Button variant="secondary" size="sm" fullWidth={false} onClick={onClose}>Cancel</Button>
      <Button size="sm" fullWidth={false} onClick={save} disabled={saving}>{saving ? "Saving…" : "Save changes"}</Button>
    </div>}>
      <div className="grid gap-3 sm:grid-cols-2">
        {live && <p className="text-sm text-text/60 sm:col-span-2">This class is live, so only the title, description and duration can change.</p>}
        <div className="block text-sm font-semibold text-text sm:col-span-2">Class
          <ClassPicker value={form.grade} onChange={setValue("grade")} disabled={live} className={fieldClass} />
        </div>
        <label className="block text-sm font-semibold text-text sm:col-span-2">Title
          <input value={form.title} onChange={set("title")} maxLength={150} className={fieldClass} />
        </label>
        <label className="block text-sm font-semibold text-text sm:col-span-2">Description (optional)
          <textarea value={form.description} onChange={set("description")} maxLength={2000} rows={3} className={fieldClass} />
        </label>
        <label className="block text-sm font-semibold text-text">Starts at
          <input type="datetime-local" value={form.scheduled_start} onChange={set("scheduled_start")} disabled={live} className={fieldClass} />
        </label>
        <label className="block text-sm font-semibold text-text">Duration (minutes)
          <DurationInput value={form.duration_minutes} onChange={setValue("duration_minutes")} className={fieldClass} />
        </label>
        {error && <p className="rounded-xl bg-danger/10 px-4 py-3 text-sm text-danger sm:col-span-2" role="alert">{error}</p>}
      </div>
    </Modal>
  );
}

const TEACHER_CONFIRM = {
  cancel: { title: "Cancel this class?", body: "Students will no longer see it under Upcoming. It stays in Past classes as cancelled.", label: "Cancel class" },
  delete: { title: "Delete this class?", body: "It will be removed completely and can't be brought back. To keep a record, cancel it instead.", label: "Delete class" },
};

const smallButton = "rounded-xl border border-text/15 px-3 py-2 text-sm font-semibold text-text/70 hover:bg-text/5";
const smallDanger = "rounded-xl border border-danger/30 px-3 py-2 text-sm font-semibold text-danger hover:bg-danger/10";

// Teacher: schedule a class for a class (picked or typed), start, edit, cancel or
// delete it, see past classes.
// Shown instead of the schedule form until the admin has approved the teacher
// (once). access: "none" | "pending" | "rejected" | "removed".
function AccessCard({ access, onRequestAccess }) {
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  async function ask() {
    setSending(true); setError("");
    try { await onRequestAccess?.(); } catch (err) { setError(err?.message || "Couldn't send the request. Try again."); } finally { setSending(false); }
  }
  const text = {
    none: { title: "Ask the admin to take live classes", body: "Before you schedule your first live class, an admin approves you once. After that you can schedule classes yourself." },
    pending: { title: "Request sent", body: "The admin will approve you to take live classes. Once approved, you can schedule classes here. Classes the admin schedules for you still show below." },
    rejected: { title: "Not approved yet", body: "The admin hasn't allowed you to schedule live classes. You can ask again, or contact the admin." },
    removed: { title: "Your access was removed", body: "The admin removed your access to schedule live classes. You can ask again, or contact the admin." },
  }[access] || { title: "", body: "" };
  return (
    <section className="mt-6 rounded-2xl bg-white p-5 shadow-sm" aria-label="Live class access">
      <h2 className="font-semibold text-text">{text.title}</h2>
      <p className="mt-1 text-sm text-text/60">{text.body}</p>
      {error && <p className="mt-3 rounded-xl bg-danger/10 px-4 py-3 text-sm text-danger" role="alert">{error}</p>}
      {access === "pending"
        ? <span className="mt-4 inline-block rounded-full bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-800">Waiting for the admin</span>
        : <div className="mt-4"><Button size="sm" fullWidth={false} onClick={ask} disabled={sending}>{sending ? "Sending…" : access === "rejected" || access === "removed" ? "Ask again" : "Ask for approval"}</Button></div>}
    </section>
  );
}

export function TeacherLiveClassesView({ upcoming = [], past = [], access = "approved", loading, error, onRetry, onSchedule, onRequestAccess, onStart, onUpdate, onCancel, onDelete, now = new Date() }) {
  const [editing, setEditing] = useState(null);
  const [confirm, setConfirm] = useState(null); // { kind: "cancel" | "delete", session }
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState("");
  async function runConfirm() {
    setBusy(true); setActionError("");
    try { await (confirm.kind === "cancel" ? onCancel : onDelete)(confirm.session); setConfirm(null); }
    catch (err) { setActionError(err?.message || "That didn't work. Try again."); } finally { setBusy(false); }
  }
  const ask = (kind, session) => { setActionError(""); setConfirm({ kind, session }); };
  const [form, setForm] = useState({ grade: "", title: "", description: "", scheduled_start: "", duration_minutes: 60 });
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));
  const setValue = (key) => (value) => setForm((f) => ({ ...f, [key]: value }));

  async function submit(event) {
    event.preventDefault();
    const problem = formProblem(form);
    if (problem) { setFormError(problem); return; }
    setSaving(true); setFormError("");
    try {
      await onSchedule({ ...form, grade: form.grade.trim(), title: form.title.trim(), description: form.description.trim(), scheduled_start: new Date(form.scheduled_start).toISOString(), duration_minutes: Number(form.duration_minutes) });
      setForm((f) => ({ ...f, title: "", description: "", scheduled_start: "" }));
    } catch (err) { setFormError(err?.message || "Couldn't schedule the class."); } finally { setSaving(false); }
  }

  const field = fieldClass;
  return (
    <div className="mx-auto max-w-5xl px-4 py-8 sm:px-6">
      <h1 className="font-display text-2xl font-bold text-text">Live classes</h1>
      <p className="mt-1 text-sm text-text/55">Schedule a lecture for a class (Class 1 to 12, Pre-K, College, or type your own). Students of that class see it under Upcoming, then watch live and chat.</p>

      {!loading && !error && ["none", "pending", "rejected", "removed"].includes(access) && <AccessCard access={access} onRequestAccess={onRequestAccess} />}
      {access === "approved" && <form onSubmit={submit} className="mt-6 grid gap-3 rounded-2xl bg-white p-5 shadow-sm sm:grid-cols-2" noValidate>
        <h2 className="font-semibold text-text sm:col-span-2">Schedule a class</h2>
        <div className="block text-sm font-semibold text-text">Class
          <ClassPicker value={form.grade} onChange={setValue("grade")} className={field} />
          {form.grade.trim() ? <span className="mt-1 block text-xs font-normal text-text/55">Only {form.grade.trim()} students will see this class and can join it.</span> : null}
        </div>
        <label className="block text-sm font-semibold text-text">Title
          <input value={form.title} onChange={set("title")} maxLength={150} placeholder="e.g. Chapter 4: Quadratic equations" className={field} />
        </label>
        <label className="block text-sm font-semibold text-text">Starts at
          <input type="datetime-local" value={form.scheduled_start} onChange={set("scheduled_start")} className={field} />
        </label>
        <label className="block text-sm font-semibold text-text">Duration (minutes)
          <DurationInput value={form.duration_minutes} onChange={setValue("duration_minutes")} className={field} />
        </label>
        <label className="block text-sm font-semibold text-text sm:col-span-2">Description (optional)
          <textarea value={form.description} onChange={set("description")} maxLength={2000} rows={2} placeholder="What the class covers" className={field} />
        </label>
        {formError && <p className="rounded-xl bg-danger/10 px-4 py-3 text-sm text-danger sm:col-span-2" role="alert">{formError}</p>}
        <div className="flex justify-end sm:col-span-2"><Button type="submit" size="sm" fullWidth={false} disabled={saving}>{saving ? "Scheduling…" : "Schedule class"}</Button></div>
      </form>}

      <div className="mt-6">
        <Status loading={loading} error={error} onRetry={onRetry} />
        {!loading && !error && (
          <>
            <h2 className="mb-3 font-semibold text-text">Upcoming</h2>
            {upcoming.length === 0 ? <Empty title="Nothing scheduled" body="Schedule a class above." /> : (
              <ul className="space-y-3">{upcoming.map((s) => (
                <ClassCard key={s.id} session={s} meta={`${dateTime(s.scheduled_start)} · ${minutesBetween(s.scheduled_start, s.scheduled_end)} min`}
                  right={<>{s.status === "live" ? <Badge live>Live</Badge> : <Badge>{whenLabel(s, now)}</Badge>}
                    {onUpdate && <button type="button" className={smallButton} onClick={() => setEditing(s)} aria-label={`Edit ${s.title}`}>Edit</button>}
                    {s.status === "scheduled" && onCancel && <button type="button" className={smallButton} onClick={() => ask("cancel", s)} aria-label={`Cancel ${s.title}`}>Cancel</button>}
                    {s.status === "scheduled" && onDelete && <button type="button" className={smallDanger} onClick={() => ask("delete", s)} aria-label={`Delete ${s.title}`}>Delete</button>}
                    <Button size="sm" fullWidth={false} onClick={() => onStart(s)}>{s.status === "live" ? "Rejoin" : "Start class"}</Button></>} />
              ))}</ul>
            )}
            <h2 className="mb-3 mt-8 font-semibold text-text">Past classes</h2>
            {past.length === 0 ? <Empty title="No past classes" body="Ended classes appear here." /> : (
              <ul className="space-y-3">{past.map((s) => (
                <ClassCard key={s.id} session={s} meta={`${s.status === "cancelled" ? "Cancelled" : "Held"} ${dateTime(s.actual_start || s.scheduled_start)}`}
                  right={<>
                    <span className="rounded-full bg-text/5 px-2.5 py-1 text-xs font-semibold text-text/60">{s.status === "cancelled" ? "Cancelled" : "Ended"}</span>
                    {s.status === "cancelled" && onDelete && <button type="button" className={smallDanger} onClick={() => ask("delete", s)} aria-label={`Delete ${s.title}`}>Delete</button>}
                  </>} />
              ))}</ul>
            )}
          </>
        )}
      </div>

      {editing && <EditClassModal session={editing} onClose={() => setEditing(null)} onSave={(changes) => onUpdate(editing, changes)} />}
      <Modal open={Boolean(confirm)} onClose={() => !busy && setConfirm(null)} title={confirm ? TEACHER_CONFIRM[confirm.kind].title : ""} footer={<div className="flex flex-wrap justify-end gap-2">
        <Button variant="secondary" size="sm" fullWidth={false} onClick={() => setConfirm(null)} disabled={busy}>Keep it</Button>
        <Button size="sm" fullWidth={false} onClick={runConfirm} disabled={busy}>{busy ? "Working…" : confirm ? TEACHER_CONFIRM[confirm.kind].label : ""}</Button>
      </div>}>
        <p className="text-sm text-text/60">{confirm ? `"${confirm.session.title}": ${TEACHER_CONFIRM[confirm.kind].body}` : ""}</p>
        {actionError && <p className="mt-3 rounded-xl bg-danger/10 px-4 py-3 text-sm text-danger" role="alert">{actionError}</p>}
      </Modal>
    </div>
  );
}
