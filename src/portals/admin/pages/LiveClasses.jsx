// Admin > Live Classes (its own sidebar section). Every live class on the platform.
//   /admin/liveclasses            upcoming and live classes, with stats
//   /admin/liveclasses/live       classes live right now (the page's "Live now" tab)
//   /admin/liveclasses/past       ended and cancelled classes (the "Past classes" tab)
//   /admin/liveclasses/schedule   opens the schedule form
// (The sidebar has one Live Classes entry; the tabs are on the page.)
//   /admin/liveclasses/room/:id   join a live class (LiveClassRoom, portal="admin")
// Admins schedule a class for a class (Class 1-12, Pre-K, College... or one they
// type) and pick its teacher or teach it themselves ("Me", then Start); only
// students in that class see it. They can edit a scheduled class (class,
// teacher, title, description, time, duration) or a live one (title,
// description, duration), cancel or delete (row ⋯ menu) a class that hasn't
// started, join a live class with the teacher's controls and end it for everyone
// (this also closes the 100ms room). Classes that already ran can't be deleted:
// they keep their attendance history.
// Teacher approval: a teacher asks once to take live classes; the admin approves
// on the Teacher Approvals page (/admin/liveclasses/teachers; the overview shows a banner). After that the teacher schedules classes
// themselves. Classes the admin schedules for a teacher don't need it.
// Data: the live-class edge function, which checks adm_is_platform_admin() like
// every admin RPC.
import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Modal, Tabs, useToast } from "./discounts/DiscountsShared";
import ConfirmModal from "../components/ConfirmModal";
import RowActionsMenu from "../../../components/common/RowActionsMenu";
import { cancelLiveClass, deleteLiveClass, endLiveClass, listLiveClasses, reviewLiveClassTeacher, scheduleLiveClass, updateLiveClass } from "../../../services/liveClassApi";
import { classChanges, classLabel, durationMinutes, formProblem, toLocalInput, whenLabel } from "../../../services/liveClassTime";
import { ClassPicker, DurationInput } from "../../../components/liveclass/LiveClassFields";
import { IconSearch } from "../components/icons";
import "../components/AdminChrome.css";
import "./AdminDashboard.css";
import "./InstitutionManagement.css";
import "./EducatorVerification.css"; // .ul-edu-toolbar / .ul-edu-search / .ul-edu-table
import "./EducatorProfile.css"; // .ul-edp-tabs (the Tabs component's styles)
import "./LiveClasses.css";

const TABS = [
  { key: "upcoming", label: "Upcoming & live" },
  { key: "live", label: "Live now" },
  { key: "past", label: "Past classes" },
];
const TAB_PATHS = { upcoming: "/admin/liveclasses", live: "/admin/liveclasses/live", past: "/admin/liveclasses/past" };

function StatusPill({ session, now }) {
  if (session.status === "live") return <span className="ul-lc-pill is-live"><span className="ul-lc-dot" />Live now</span>;
  if (session.status === "scheduled") return <span className="ul-lc-pill is-scheduled">{whenLabel(session, now)}</span>;
  if (session.status === "cancelled") return <span className="ul-lc-pill is-cancelled">Cancelled</span>;
  return <span className="ul-lc-pill is-ended">Ended</span>;
}

// Schedule a new class, or edit one (`session` given). A class is for one
// class; only students in that class can see and join it. The teacher is a
// teacher account or the admin themselves (`me`, the default for a new class).
function ClassFormModal({ teachers, me, session, onClose, onSave }) {
  const editing = Boolean(session);
  const live = session?.status === "live";
  const [form, setForm] = useState(() => editing
    ? { grade: session.grade ? classLabel(session) : "", educator_id: session.educator_id || "", title: session.title || "", description: session.description || "", scheduled_start: toLocalInput(session.scheduled_start), duration_minutes: durationMinutes(session) }
    : { grade: "", educator_id: me?.id || "", title: "", description: "", scheduled_start: "", duration_minutes: 60 });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));
  const setValue = (key) => (value) => setForm((f) => ({ ...f, [key]: value }));
  // "Me" first, then the teachers; a class's current teacher is always listed.
  const known = [me, ...teachers].filter(Boolean);
  const teacherOptions = editing && session.educator_id && !known.some((t) => t.id === session.educator_id)
    ? [{ id: session.educator_id, name: session.educator_name || "Current teacher" }, ...teachers] : teachers;
  const teachingMyself = Boolean(me) && form.educator_id === me.id;

  async function submit(event) {
    event?.preventDefault();
    const problem = formProblem(form, { needTeacher: true });
    if (problem) { setError(problem); return; }
    setSaving(true); setError("");
    try {
      if (editing) {
        const changes = classChanges(session, form);
        if (Object.keys(changes).length === 0) { onClose(); return; }
        await onSave(changes);
      } else {
        await onSave({ ...form, grade: form.grade.trim(), title: form.title.trim(), description: form.description.trim(), scheduled_start: new Date(form.scheduled_start).toISOString(), duration_minutes: Number(form.duration_minutes) });
      }
      onClose();
    } catch (err) { setError(err?.message || (editing ? "Couldn't save the changes." : "Couldn't schedule the class.")); } finally { setSaving(false); }
  }

  const saveLabel = editing ? (saving ? "Saving…" : "Save changes") : (saving ? "Scheduling…" : "Schedule class");
  return (
    <Modal title={editing ? "Edit live class" : "Schedule a live class"} subtitle="Live classes" onClose={onClose} hideClose
      footer={<>
        <button type="button" className="ul-btn ul-btn--ghost" onClick={onClose}>Cancel</button>
        <button type="button" className="ul-btn ul-btn--primary" onClick={submit} disabled={saving}>{saveLabel}</button>
      </>}>
      <form className="ul-inst-form-grid" onSubmit={submit} noValidate>
        {live && <p className="ul-lc-hint ul-inst-field--full">This class is live, so only the title, description and duration can change.</p>}
        <div className="ul-inst-field">
          <span className="ul-inst-field__label">Class</span>
          <ClassPicker value={form.grade} onChange={setValue("grade")} disabled={live} />
        </div>
        <label className="ul-inst-field">
          <span className="ul-inst-field__label">Teacher</span>
          <select value={form.educator_id} onChange={set("educator_id")} disabled={live} aria-label="Teacher">
            <option value="">Choose a teacher</option>
            {me && <option value={me.id}>Me ({me.name})</option>}
            {teacherOptions.filter((t) => t.id !== me?.id).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </label>
        {form.grade.trim() && !live && <p className="ul-lc-hint ul-inst-field--full">Only {form.grade.trim()} students will see this class and can join it. {teachingMyself ? "You teach it: start it from this page when it's time." : "The teacher starts it."}</p>}
        <label className="ul-inst-field ul-inst-field--full">
          <span className="ul-inst-field__label">Title</span>
          <input value={form.title} onChange={set("title")} maxLength={150} placeholder="e.g. Chapter 4: Quadratic equations" />
        </label>
        <label className="ul-inst-field ul-inst-field--full">
          <span className="ul-inst-field__label">Description (optional)</span>
          <textarea value={form.description} onChange={set("description")} maxLength={2000} rows={3} placeholder="What the class covers, what to bring" />
        </label>
        <label className="ul-inst-field">
          <span className="ul-inst-field__label">Starts at</span>
          <input type="datetime-local" value={form.scheduled_start} onChange={set("scheduled_start")} disabled={live} />
        </label>
        <div className="ul-inst-field">
          <span className="ul-inst-field__label">Duration (minutes)</span>
          <DurationInput value={form.duration_minutes} onChange={setValue("duration_minutes")} />
        </div>
        {error && <p className="ul-inst-field__error ul-inst-field--full" role="alert">{error}</p>}
      </form>
    </Modal>
  );
}

const CONFIRM = {
  cancel: {
    title: "Cancel this class?",
    body: (s) => `"${s.title}" won't happen. Students will no longer see it under Upcoming. It stays in Past as cancelled.`,
    label: "Cancel class", done: (s) => `"${s.title}" was cancelled.`,
  },
  end: {
    title: "End this class for everyone?",
    body: (s) => `"${s.title}" is live. The teacher and every student watching will be removed from the class.`,
    label: "End class", done: (s) => `"${s.title}" was ended for everyone.`,
  },
  delete: {
    title: "Delete this class?",
    body: (s) => `"${s.title}" will be removed completely and can't be brought back. To keep a record, cancel it instead.`,
    label: "Delete class", done: (s) => `"${s.title}" was deleted.`,
  },
};

const ACCESS_LABEL = { pending: "Asked for approval", approved: "Approved", rejected: "Not approved", removed: "Access removed", none: "Hasn't asked" };
const ACCESS_PILL = { pending: "is-pending", approved: "is-ended", rejected: "is-cancelled", removed: "is-removed", none: "is-muted" };
const shortDate = (value) => {
  const d = value ? new Date(value) : null;
  return d && !Number.isNaN(d.getTime()) ? d.toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" }) : "—";
};
const ACCESS_TABS = [
  // Waiting teachers are listed first under All (and bannered on the overview);
  // removed ones show "Access removed" in the Status column.
  { key: "all", label: "All" },
  { key: "approved", label: "Approved" },
  { key: "rejected", label: "Not approved" },
  { key: "none", label: "Haven't asked" },
];

// Teacher Approvals page (/admin/liveclasses/teachers): approve a teacher once
// to take live classes, turn a request down, or remove access later.
export function AdminTeacherApprovalsView({ teachers = [], teacherAccess = [], loading, error, onRetry, onReview }) {
  const [busy, setBusy] = useState("");
  const [actionError, setActionError] = useState("");
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("all");
  const [, flash, toastEl] = useToast();
  const accessOf = (id) => teacherAccess.find((a) => a.id === id);
  const statusOf = (id) => accessOf(id)?.status ?? "none";
  const order = { pending: 0, approved: 1, rejected: 2, removed: 3, none: 4 };
  const q = search.trim().toLowerCase();
  const rows = [...teachers]
    .filter((t) => (filter === "all" || statusOf(t.id) === filter) && (!q || t.name.toLowerCase().includes(q)))
    .sort((a, b) => order[statusOf(a.id)] - order[statusOf(b.id)] || a.name.localeCompare(b.name));
  const count = (status) => teachers.filter((t) => statusOf(t.id) === status).length;
  async function review(teacher, decision) {
    setBusy(`${teacher.id}:${decision}`); setActionError("");
    try {
      await onReview(teacher, decision);
      flash(decision === "approve" ? `${teacher.name} can now schedule live classes.` : decision === "remove" ? `${teacher.name}'s access was removed.` : `${teacher.name}'s request was turned down.`);
    } catch (err) { setActionError(err?.message || "That didn't work. Try again."); } finally { setBusy(""); }
  }
  const button = (t, decision, label, primary) => (
    <button type="button" className={`ul-btn ${primary ? "ul-btn--primary" : "ul-btn--ghost"}`} disabled={Boolean(busy)}
      onClick={() => review(t, decision)} aria-label={`${label} ${t.name}`}>{busy === `${t.id}:${decision}` ? "Saving…" : label}</button>
  );
  return (
    <div className="ul-lc-approvals">
      <div className="ul-edu-header">
        <div>
          <h2 className="ul-edu-header__title">Teacher Approvals</h2>
          <p className="ul-edu-header__subtitle">A teacher is approved once. After that they schedule live classes themselves. You can still schedule classes for any teacher.</p>
        </div>
      </div>

      {/* Filter by status; each tab shows how many teachers are in it. */}
      <Tabs value={filter} onChange={setFilter}
        tabs={ACCESS_TABS.map((t) => ({ ...t, label: `${t.label} (${t.key === "all" ? teachers.length : count(t.key)})` }))} />

      <div className="ul-edu-toolbar">
        <label className="ul-edu-search">
          <IconSearch size={14} color="var(--color-text-muted)" />
          <input type="text" placeholder="Search teachers…" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search teachers" />
        </label>
      </div>
      {actionError && <p className="ul-inst-field__error" role="alert">{actionError}</p>}

      <div className="ul-card ul-edu-table-card">
        {loading ? <div className="ul-edu-empty" role="status">Loading teachers…</div>
          : error ? <div className="ul-edu-empty" role="alert">{error} <button type="button" className="ul-btn ul-btn--ghost" onClick={onRetry}>Retry</button></div>
          : rows.length === 0 ? <div className="ul-edu-empty">{q ? "No teachers match your search." : teachers.length ? "No teachers here." : "No teacher accounts yet."}</div>
          : (
            <table className="ul-edu-table">
              <thead><tr><th>Teacher</th><th>Status</th><th>Asked on</th><th>Last updated</th><th aria-label="Actions" /></tr></thead>
              <tbody>
                {rows.map((t) => {
                  const status = statusOf(t.id);
                  return (
                    <tr key={t.id}>
                      <td><div className="ul-lc-title">{t.name}</div></td>
                      <td><span className={`ul-lc-pill ${ACCESS_PILL[status]}`}>{ACCESS_LABEL[status]}</span></td>
                      <td>{shortDate(accessOf(t.id)?.requested_at)}</td>
                      <td>{shortDate(accessOf(t.id)?.reviewed_at)}</td>
                      {/* No button for a teacher who hasn't asked: they ask from their Live Class page first. */}
                      <td className="ul-lc-actions">
                        {status === "pending" && <>{button(t, "approve", "Approve", true)}{button(t, "reject", "Reject")}</>}
                        {status === "approved" && button(t, "remove", "Remove access")}
                        {status === "rejected" && button(t, "approve", "Approve")}
                        {status === "removed" && button(t, "approve", "Re-approve", true)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
      </div>
      {toastEl}
    </div>
  );
}

export function AdminLiveClassesView({
  teachers = [], me = null, teacherAccess = [], upcoming = [], past = [], loading, error, onRetry,
  onSchedule, onUpdate, onCancel, onDelete, onEnd, onJoin, onOpenApprovals,
  tab: tabProp, onTabChange, scheduleOpen = false, onScheduleClose, now = new Date(),
}) {
  const [ownTab, setOwnTab] = useState("upcoming");
  const tab = tabProp ?? ownTab;
  const setTab = onTabChange ?? setOwnTab;
  const [search, setSearch] = useState("");
  const [scheduling, setScheduling] = useState(false);
  const [editing, setEditing] = useState(null);
  const waiting = teacherAccess.filter((a) => a.status === "pending");
  const [confirm, setConfirm] = useState(null); // { kind: "cancel" | "end" | "delete", session }
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState("");
  const [, flash, toastEl] = useToast();

  const showSchedule = scheduling || scheduleOpen; // scheduleOpen: /admin/liveclasses/schedule
  const closeSchedule = () => { setScheduling(false); onScheduleClose?.(); };

  const rows = useMemo(() => {
    const list = tab === "live" ? upcoming.filter((s) => s.status === "live")
      : tab === "past" ? past : upcoming;
    const q = search.trim().toLowerCase();
    return q ? list.filter((s) => [s.title, classLabel(s), s.educator_name].some((v) => String(v || "").toLowerCase().includes(q))) : list;
  }, [tab, upcoming, past, search]);

  const liveNow = upcoming.filter((s) => s.status === "live");
  const held = past.filter((s) => s.status === "ended");
  const attended = held.reduce((n, s) => n + (s.attendee_count || 0), 0);

  const ask = (kind, session) => { setActionError(""); setConfirm({ kind, session }); };
  async function runConfirm() {
    if (!confirm) return;
    const handler = { cancel: onCancel, end: onEnd, delete: onDelete }[confirm.kind];
    setBusy(true); setActionError("");
    try {
      await handler?.(confirm.session);
      flash(CONFIRM[confirm.kind].done(confirm.session));
      setConfirm(null);
    } catch (err) { setActionError(err?.message || "That didn't work. Try again."); } finally { setBusy(false); }
  }

  const emptyText = search ? "No classes match your search."
    : tab === "past" ? "No past classes yet."
    : tab === "live" ? "No class is live right now."
    : "No live classes scheduled. Use Schedule class to add one.";

  return (
    <div>
      <div className="ul-edu-header">
        <div>
          <h2 className="ul-edu-header__title">Live Classes</h2>
          <p className="ul-edu-header__subtitle">Every live class on the platform. Schedule a class for any class, teach it yourself or pick a teacher, edit, cancel or delete it, and join or end one that's live.</p>
        </div>
        <button type="button" className="ul-btn ul-btn--primary ul-lc-header-btn" onClick={() => setScheduling(true)}>+ Schedule class</button>
      </div>

      <div className="ul-lc-stats">
        <div className="ul-stat-card ul-lc-stat"><span>Live now</span><strong>{liveNow.length}</strong></div>
        <div className="ul-stat-card ul-lc-stat"><span>Scheduled</span><strong>{upcoming.length - liveNow.length}</strong></div>
        <div className="ul-stat-card ul-lc-stat"><span>Classes held</span><strong>{held.length}</strong></div>
        <div className="ul-stat-card ul-lc-stat"><span>Student attendances</span><strong>{attended}</strong></div>
      </div>

      {!loading && !error && liveNow.length > 0 && tab !== "live" && (
        <div className="ul-lc-livebar" role="status">
          <span className="ul-lc-pill is-live"><span className="ul-lc-dot" />Live now</span>
          <span className="ul-lc-livebar__text">{liveNow.length === 1 ? `"${liveNow[0].title}" with ${liveNow[0].educator_name || "its teacher"}` : `${liveNow.length} classes are live`}</span>
          {liveNow.length === 1 && onJoin
            ? <button type="button" className="ul-btn ul-btn--primary" onClick={() => onJoin(liveNow[0])}>Join</button>
            : <button type="button" className="ul-btn ul-btn--ghost" onClick={() => setTab("live")}>See live classes</button>}
        </div>
      )}

      {!loading && !error && onOpenApprovals && waiting.length > 0 && (
        <div className="ul-lc-livebar ul-lc-approvebar">
          <span className="ul-lc-pill is-pending">Teacher approval</span>
          <span className="ul-lc-livebar__text">{waiting.length === 1 ? `${waiting[0].name} asked to take live classes.` : `${waiting.length} teachers asked to take live classes.`}</span>
          <button type="button" className="ul-btn ul-btn--primary" onClick={onOpenApprovals}>Review</button>
        </div>
      )}

      <Tabs value={tab} onChange={setTab} tabs={TABS} />
      <div className="ul-edu-toolbar">
        <label className="ul-edu-search">
          <IconSearch size={14} color="var(--color-text-muted)" />
          <input type="text" placeholder="Search title, class or teacher…" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search live classes" />
        </label>
      </div>

      <div className="ul-card ul-edu-table-card">
        {loading ? <div className="ul-edu-empty" role="status">Loading live classes…</div>
          : error ? <div className="ul-edu-empty" role="alert">{error} <button type="button" className="ul-btn ul-btn--ghost" onClick={onRetry}>Retry</button></div>
          : rows.length === 0 ? <div className="ul-edu-empty">{emptyText}</div>
          : (
            <table className="ul-edu-table">
              <thead><tr><th>Class</th><th>Teacher</th><th>Duration</th><th>Status</th><th>Students</th><th aria-label="Actions" /></tr></thead>
              <tbody>
                {rows.map((s) => (
                  <tr key={s.id}>
                    <td><div className="ul-lc-title">{s.title}</div><div className="ul-lc-sub">{classLabel(s)}</div></td>
                    <td>{s.educator_name || "—"}</td>
                    <td>{durationMinutes(s)} min</td>
                    <td><StatusPill session={s} now={now} /></td>
                    <td>{s.status === "scheduled" || s.status === "cancelled" ? "—" : s.attendee_count ?? 0}</td>
                    <td className="ul-lc-actions">
                      {s.status === "scheduled" && s.is_mine && onJoin && <button type="button" className="ul-btn ul-btn--primary" onClick={() => onJoin(s)} aria-label={`Start ${s.title}`}>Start</button>}
                      {s.status === "live" && onJoin && <button type="button" className="ul-btn ul-btn--primary" onClick={() => onJoin(s)} aria-label={`Join ${s.title}`}>Join</button>}
                      {(s.status === "scheduled" || s.status === "live") && onUpdate && <button type="button" className="ul-btn ul-btn--ghost" onClick={() => setEditing(s)} aria-label={`Edit ${s.title}`}>Edit</button>}
                      {/* Cancel, Delete and End class live in the ⋯ menu only (no duplicate buttons). */}
                      <RowActionsMenu label={`More actions for ${s.title}`} items={[
                        s.status === "scheduled" && onCancel && { label: "Cancel class", onClick: () => ask("cancel", s) },
                        (s.status === "scheduled" || s.status === "cancelled") && onDelete && { label: "Delete class", danger: true, onClick: () => ask("delete", s) },
                        s.status === "live" && onEnd && { label: "End class", danger: true, onClick: () => ask("end", s) },
                      ]} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
      </div>

      {showSchedule && <ClassFormModal teachers={teachers} me={me} onClose={closeSchedule}
        onSave={async (input) => { await onSchedule(input); flash(`Class scheduled. ${input.grade} students can see it now.`); }} />}
      {editing && <ClassFormModal teachers={teachers} me={me} session={editing} onClose={() => setEditing(null)}
        onSave={async (changes) => { await onUpdate(editing, changes); flash(`"${changes.title || editing.title}" was updated.`); }} />}

      <ConfirmModal open={!!confirm} tone="danger" confirmDisabled={busy}
        title={confirm ? CONFIRM[confirm.kind].title : ""}
        description={confirm ? CONFIRM[confirm.kind].body(confirm.session) : ""}
        confirmLabel={busy ? "Working…" : confirm ? CONFIRM[confirm.kind].label : ""}
        onConfirm={runConfirm} onCancel={() => !busy && setConfirm(null)}>
        {actionError && <p className="ul-inst-field__error" role="alert">{actionError}</p>}
      </ConfirmModal>
      {toastEl}
    </div>
  );
}

export default function AdminLiveClasses({ view = "upcoming" }) {
  const navigate = useNavigate();
  const [state, setState] = useState({ loading: true, error: "", data: {} });
  const load = useCallback(() => {
    listLiveClasses("admin")
      .then((data) => setState({ loading: false, error: "", data: data || {} }))
      .catch((err) => setState({ loading: false, error: err?.message || "Couldn't load live classes.", data: {} }));
  }, []);
  useEffect(() => {
    load();
    const timer = window.setInterval(load, 30000); // live / ended changes show up without a reload
    return () => window.clearInterval(timer);
  }, [load]);
  const reload = () => { setState((s) => ({ ...s, loading: true, error: "" })); load(); };
  const after = (fn) => async (...args) => { await fn(...args); load(); };
  const { teachers, me, upcoming, past, teacher_access: teacherAccess } = state.data;
  const scheduleOpen = view === "schedule";
  if (view === "teachers") {
    return <AdminTeacherApprovalsView teachers={teachers} teacherAccess={teacherAccess} loading={state.loading} error={state.error} onRetry={reload}
      onReview={after((t, decision) => reviewLiveClassTeacher(t.id, decision))} />;
  }
  return (
    <AdminLiveClassesView teachers={teachers} me={me} teacherAccess={teacherAccess} upcoming={upcoming} past={past} loading={state.loading} error={state.error} onRetry={reload}
      tab={TAB_PATHS[view] ? view : "upcoming"} onTabChange={(key) => navigate(TAB_PATHS[key])}
      scheduleOpen={scheduleOpen} onScheduleClose={() => { if (scheduleOpen) navigate(TAB_PATHS.upcoming, { replace: true }); }}
      onSchedule={after((input) => scheduleLiveClass({ ...input, portal: "admin" }))}
      onUpdate={after((s, changes) => updateLiveClass(s.id, changes))}
      onCancel={after((s) => cancelLiveClass(s.id))}
      onDelete={after((s) => deleteLiveClass(s.id))}
      onEnd={after((s) => endLiveClass(s.id))}
      onOpenApprovals={() => navigate("/admin/liveclasses/teachers")}
      onJoin={(s) => navigate(`/admin/liveclasses/room/${s.id}`, { state: { ownClass: Boolean(s.is_mine) } })} />
  );
}
