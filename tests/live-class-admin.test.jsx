/** @vitest-environment jsdom */
import React from "react";
globalThis.React = React;
import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { AdminLiveClassesView, AdminTeacherApprovalsView } from "../src/portals/admin/pages/LiveClasses";
import { run, seed } from "../src/services/liveClassLocalDemo";
import { LIVE_CLASS_LOCAL_DEMO } from "../src/services/liveClassApi";
import { classChanges, toLocalInput } from "../src/services/liveClassTime";
import { TeacherLiveClassesView } from "../src/components/liveclass/LiveClassLists";

vi.mock("../src/services/supabaseClient", () => ({ supabase: { functions: { invoke: vi.fn() } } }));
vi.mock("../src/hooks/useAuth", () => ({ useAuth: () => ({ user: { name: "Admin" } }) }));

afterEach(cleanup);

const now = new Date("2026-12-06T10:00:00Z");
const row = (id, title, status, extra = {}) => ({
  id, title, status, grade: "Class 10", educator_id: "t1", educator_name: "Ms. Priya Sharma",
  scheduled_start: "2026-12-06T11:00:00Z", scheduled_end: "2026-12-06T12:00:00Z", attendee_count: 0, ...extra,
});

// The row's ⋯ menu: open it and return the items' names.
const openMenu = (title) => {
  fireEvent.click(screen.getByRole("button", { name: `More actions for ${title}` }));
  return screen.queryAllByRole("menuitem").map((m) => m.textContent);
};

describe("admin live classes page", () => {
  const props = () => ({
    teachers: [{ id: "t1", name: "Ms. Priya Sharma" }, { id: "t2", name: "Mr. Arjun Verma" }],
    me: { id: "admin1", name: "Ananya" },
    upcoming: [row("s1", "Quadratic equations", "live", { attendee_count: 12 }), row("s2", "Light", "scheduled")],
    past: [row("s3", "Polynomials", "ended", { attendee_count: 30 }), row("s4", "Moved class", "cancelled")],
    now, onRetry: vi.fn(), onSchedule: vi.fn().mockResolvedValue(), onCancel: vi.fn().mockResolvedValue(), onEnd: vi.fn().mockResolvedValue(),
    onUpdate: vi.fn().mockResolvedValue(), onDelete: vi.fn().mockResolvedValue(), onJoin: vi.fn(),
  });

  it("shows Join / Edit as buttons and Cancel / Delete / End only in the ⋯ menu", () => {
    const { rerender } = render(<AdminLiveClassesView {...props()} tab="upcoming" />);
    expect(screen.getByRole("button", { name: "Join Quadratic equations" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Edit Quadratic equations" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Cancel" })).not.toBeInTheDocument(); // no duplicate Cancel button
    expect(screen.queryByRole("button", { name: "End class" })).not.toBeInTheDocument();
    expect(openMenu("Quadratic equations")).toEqual(["End class"]);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(openMenu("Light")).toEqual(["Cancel class", "Delete class"]);
    fireEvent.keyDown(document, { key: "Escape" });
    rerender(<AdminLiveClassesView {...props()} tab="past" />);
    expect(openMenu("Moved class")).toEqual(["Delete class"]);
    expect(screen.queryByRole("button", { name: "More actions for Polynomials" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Edit Polynomials" })).not.toBeInTheDocument();
  });

  it("the overview points to Teacher Approvals when a teacher is waiting", () => {
    const onOpenApprovals = vi.fn();
    render(<AdminLiveClassesView {...props()} onOpenApprovals={onOpenApprovals}
      teacherAccess={[{ id: "t2", name: "Mr. Arjun Verma", status: "pending" }]} />);
    expect(screen.queryByRole("button", { name: /Teacher access/ })).not.toBeInTheDocument();
    expect(screen.getByText("Mr. Arjun Verma asked to take live classes.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Review" }));
    expect(onOpenApprovals).toHaveBeenCalled();
  });

  it("approves a teacher once on the Teacher Approvals page", async () => {
    const onReview = vi.fn().mockResolvedValue();
    render(<AdminTeacherApprovalsView teachers={[{ id: "t1", name: "Ms. Priya Sharma" }, { id: "t2", name: "Mr. Arjun Verma" }, { id: "t3", name: "Ms. Neha Rao" }, { id: "t4", name: "Mr. Dev Joshi" }]} onReview={onReview}
      teacherAccess={[{ id: "t2", status: "pending" }, { id: "t1", status: "approved" }, { id: "t4", status: "removed" }]} />);
    expect(screen.getByRole("heading", { name: "Teacher Approvals" })).toBeInTheDocument();
    expect(screen.getAllByRole("columnheader").map((h) => h.textContent)).toEqual(["Teacher", "Status", "Asked on", "Last updated", ""]);
    expect(screen.getAllByRole("row").slice(1)[0].textContent).toContain("Mr. Arjun Verma"); // waiting first
    expect(screen.getByRole("tab", { name: "Waiting (1)" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Access removed (1)" })).toBeInTheDocument();
    // A teacher who hasn't asked has no button: they ask first.
    const neha = screen.getByText("Ms. Neha Rao").closest("tr");
    expect(within(neha).getByText("Hasn't asked")).toBeInTheDocument();
    expect(within(neha).queryByRole("button")).not.toBeInTheDocument();
    expect(within(screen.getByText("Mr. Dev Joshi").closest("tr")).getByText("Access removed")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Give access again Mr. Dev Joshi" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Remove access Ms. Priya Sharma" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Approve Mr. Arjun Verma" }));
    await waitFor(() => expect(onReview).toHaveBeenCalledWith({ id: "t2", name: "Mr. Arjun Verma" }, "approve"));
    expect(await screen.findByText("Mr. Arjun Verma can now schedule live classes.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: "Waiting (1)" }));
    expect(screen.getAllByRole("row")).toHaveLength(2);
    fireEvent.click(screen.getByRole("tab", { name: "All (4)" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Search teachers" }), { target: { value: "neha" } });
    expect(screen.getAllByRole("row")).toHaveLength(2);
  });

  it("removing access shows Access removed, and the teacher can ask again", () => {
    const db = seed();
    run(db, "review_teacher", { portal: "admin", user_id: "demo-t1", decision: "remove" });
    expect(run(db, "list", { portal: "admin" }).teacher_access.find((a) => a.id === "demo-t1").status).toBe("removed");
    expect(run(db, "list", { portal: "teacher" }).access).toBe("removed");
    expect(run(db, "request_access", { portal: "teacher" }).access).toBe("pending");
  });


  it("shows which class each live class is for", () => {
    render(<AdminLiveClassesView {...props()} upcoming={[row("s9", "Fractions", "scheduled", { grade: "Class 8" }), row("s10", "Old one", "scheduled", { grade: null })]} />);
    const table = screen.getByRole("table");
    expect(within(table).getByText("Class 8")).toBeInTheDocument();
    expect(within(table).getByText("No class set")).toBeInTheDocument();
  });

  it("joins a live class from the live banner and the table", () => {
    const p = props();
    render(<AdminLiveClassesView {...p} />);
    fireEvent.click(screen.getByRole("button", { name: "Join" }));
    fireEvent.click(screen.getByRole("button", { name: "Join Quadratic equations" }));
    expect(p.onJoin).toHaveBeenCalledTimes(2);
    expect(p.onJoin).toHaveBeenCalledWith(p.upcoming[0]);
  });

  it("the Live now tab lists only live classes", () => {
    render(<AdminLiveClassesView {...props()} tab="live" />);
    const table = screen.getByRole("table");
    expect(within(table).getByText("Quadratic equations")).toBeInTheDocument();
    expect(within(table).queryByText("Light")).not.toBeInTheDocument();
  });

  it("edits a scheduled class and sends only what changed", async () => {
    const p = props();
    render(<AdminLiveClassesView {...p} />);
    fireEvent.click(screen.getByRole("button", { name: "Edit Light" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByRole("textbox", { name: "Title" })).toHaveValue("Light");
    expect(within(dialog).getByRole("combobox", { name: "Class" })).toHaveValue("Class 10");
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Title" }), { target: { value: "Light and optics" } });
    fireEvent.change(within(dialog).getByRole("combobox", { name: "Class" }), { target: { value: "Class 8" } });
    fireEvent.change(within(dialog).getByRole("combobox", { name: "Teacher" }), { target: { value: "t2" } });
    fireEvent.change(within(dialog).getByRole("spinbutton", { name: "Duration (minutes)" }), { target: { value: "45" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(p.onUpdate).toHaveBeenCalledWith(p.upcoming[1], { title: "Light and optics", grade: "Class 8", educator_id: "t2", duration_minutes: 45 }));
  });

  it("locks class, teacher and start time when editing a live class", () => {
    render(<AdminLiveClassesView {...props()} />);
    fireEvent.click(screen.getByRole("button", { name: "Edit Quadratic equations" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText(/only the title, description and duration/)).toBeInTheDocument();
    expect(within(dialog).getByLabelText("Starts at")).toBeDisabled();
    expect(within(dialog).getByRole("combobox", { name: "Class" })).toBeDisabled();
    expect(within(dialog).getByRole("combobox", { name: "Teacher" })).toBeDisabled();
  });

  it("deletes a class after confirming and shows the server's reason when it can't", async () => {
    const p = props();
    p.onDelete.mockRejectedValueOnce(new Error("This class has activity linked to it"));
    render(<AdminLiveClassesView {...p} />);
    openMenu("Light");
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete class" }));
    expect(screen.getByText("Delete this class?")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Delete class" }));
    expect(await screen.findByText(/activity linked/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Delete class" }));
    await waitFor(() => expect(p.onDelete).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByText("Delete this class?")).not.toBeInTheDocument());
  });

  it("opens the schedule form straight away from the Schedule a Class link, with no ✕ (Cancel only)", () => {
    render(<AdminLiveClassesView {...props()} scheduleOpen />);
    const dialog = screen.getByRole("dialog", { name: "Schedule a live class" });
    expect(within(dialog).queryByRole("button", { name: "Close" })).not.toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Cancel" })).toBeInTheDocument();
  });

  it("shows stats and the upcoming classes with teacher and status", () => {
    render(<AdminLiveClassesView {...props()} />);
    expect(screen.getByRole("heading", { name: "Live Classes" })).toBeInTheDocument();
    expect(screen.getByText("Live now", { selector: ".ul-lc-stat span" }).nextSibling).toHaveTextContent("1");
    expect(screen.getByText("Classes held").nextSibling).toHaveTextContent("1");
    expect(screen.getByText("Student attendances").nextSibling).toHaveTextContent("30");
    const table = screen.getByRole("table");
    expect(within(table).getByText("Quadratic equations")).toBeInTheDocument();
    expect(within(table).getByText("Light")).toBeInTheDocument();
    expect(within(table).queryByText("Polynomials")).not.toBeInTheDocument();
    expect(within(table).getAllByText("Ms. Priya Sharma")).toHaveLength(2);
  });

  it("ends a live class after confirming", async () => {
    const p = props();
    render(<AdminLiveClassesView {...p} />);
    openMenu("Quadratic equations");
    fireEvent.click(screen.getByRole("menuitem", { name: "End class" }));
    expect(screen.getByText("End this class for everyone?")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "End class" }));
    await waitFor(() => expect(p.onEnd).toHaveBeenCalledWith(p.upcoming[0]));
  });

  it("cancels a scheduled class after confirming", async () => {
    const p = props();
    render(<AdminLiveClassesView {...p} />);
    openMenu("Light");
    fireEvent.click(screen.getByRole("menuitem", { name: "Cancel class" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel class" }));
    await waitFor(() => expect(p.onCancel).toHaveBeenCalledWith(p.upcoming[1]));
  });

  it("lists past classes and filters by search", () => {
    render(<AdminLiveClassesView {...props()} />);
    fireEvent.click(screen.getByRole("tab", { name: "Past classes" }));
    expect(screen.getByText("Polynomials")).toBeInTheDocument();
    expect(screen.getByText("Cancelled", { selector: ".ul-lc-pill" })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Search live classes"), { target: { value: "moved" } });
    expect(screen.queryByText("Polynomials")).not.toBeInTheDocument();
    expect(screen.getByText("Moved class")).toBeInTheDocument();
  });

  it("schedules a class for a class and a teacher; the error names only what's missing", async () => {
    const p = props();
    render(<AdminLiveClassesView {...p} />);
    fireEvent.click(screen.getByRole("button", { name: "+ Schedule class" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).queryByRole("combobox", { name: "Course" })).not.toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Schedule class" }));
    expect(within(dialog).getByRole("alert")).toHaveTextContent("Choose the class, add a title and pick a start time.");
    const classes = within(within(dialog).getByRole("combobox", { name: "Class" })).getAllByRole("option").map((o) => o.textContent);
    expect(classes).toEqual(expect.arrayContaining(["Pre-K", "Kindergarten", "Class 1", "Class 12", "College / University", "Competitive Exams", "Other (type it)"]));
    fireEvent.change(within(dialog).getByRole("combobox", { name: "Class" }), { target: { value: "Class 12" } });
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Title" }), { target: { value: "F" } }); // 1 character is fine
    fireEvent.change(within(dialog).getByLabelText("Starts at"), { target: { value: "2026-12-07T10:00" } });
    fireEvent.change(within(dialog).getByRole("combobox", { name: "Teacher" }), { target: { value: "" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Schedule class" }));
    expect(within(dialog).getByRole("alert")).toHaveTextContent(/^Choose a teacher\.$/); // only the missing thing
    fireEvent.change(within(dialog).getByRole("combobox", { name: "Teacher" }), { target: { value: "t1" } });
    expect(within(dialog).getByText(/Only Class 12 students will see this class/)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Schedule class" }));
    await waitFor(() => expect(p.onSchedule).toHaveBeenCalledWith(expect.objectContaining({ grade: "Class 12", educator_id: "t1", title: "F", duration_minutes: 60 })));
  });

  it("an admin can teach the class themselves (Me is picked by default) and type a class and duration", async () => {
    const p = props();
    render(<AdminLiveClassesView {...p} />);
    fireEvent.click(screen.getByRole("button", { name: "+ Schedule class" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByRole("combobox", { name: "Teacher" })).toHaveValue("admin1");
    expect(within(dialog).getByRole("option", { name: "Me (Ananya)" })).toBeInTheDocument();
    fireEvent.change(within(dialog).getByRole("combobox", { name: "Class" }), { target: { value: "__other" } });
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Type the class" }), { target: { value: "JEE batch" } });
    expect(within(dialog).getByText(/You teach it/)).toBeInTheDocument();
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Title" }), { target: { value: "Kinematics" } });
    fireEvent.change(within(dialog).getByLabelText("Starts at"), { target: { value: "2026-12-07T10:00" } });
    fireEvent.change(within(dialog).getByRole("spinbutton", { name: "Duration (minutes)" }), { target: { value: "5" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Schedule class" }));
    expect(within(dialog).getByRole("alert")).toHaveTextContent("A class can be 15 to 60 minutes long.");
    fireEvent.change(within(dialog).getByRole("spinbutton", { name: "Duration (minutes)" }), { target: { value: "40" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Schedule class" }));
    await waitFor(() => expect(p.onSchedule).toHaveBeenCalledWith(expect.objectContaining({ grade: "JEE batch", educator_id: "admin1", duration_minutes: 40 })));
  });

  it("shows a Start button on the admin's own scheduled class in the overview", () => {
    const p = props();
    const mine = row("s20", "My own class", "scheduled", { is_mine: true, educator_id: "admin1", educator_name: "Ananya" });
    render(<AdminLiveClassesView {...p} upcoming={[...p.upcoming, mine]} />);
    const table = screen.getByRole("table");
    expect(within(table).getByText("My own class")).toBeInTheDocument();
    expect(within(table).getByText("Ananya")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Start My own class" }));
    expect(p.onJoin).toHaveBeenCalledWith(mine);
    expect(screen.queryByRole("button", { name: "Start Light" })).not.toBeInTheDocument(); // someone else's class
  });

  it("has Upcoming & live, Live now and Past classes tabs, no All", () => {
    render(<AdminLiveClassesView {...props()} />);
    expect(screen.getAllByRole("tab").map((t) => t.textContent)).toEqual(["Upcoming & live", "Live now", "Past classes"]);
  });

  it("shows the error with a retry", () => {
    const p = props();
    render(<AdminLiveClassesView {...p} upcoming={[]} past={[]} error="Admins only" />);
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(p.onRetry).toHaveBeenCalled();
  });
});

describe("live class local demo mode", () => {
  let db;
  const handle = async (action, body) => run(db, action, body);
  beforeEach(() => { db = seed(); });

  it("is off unless the flag is set", () => {
    expect(LIVE_CLASS_LOCAL_DEMO).toBe(false);
  });

  it("walks a class through schedule, start, attend and end", async () => {
    const before = await handle("list", { portal: "admin" });
    expect(before.teachers.length).toBeGreaterThan(0);
    const teacher = before.teachers[0];
    const { session } = await handle("schedule", { portal: "admin", grade: "Class 10", educator_id: teacher.id, title: "Test class", scheduled_start: new Date(Date.now() + 60000).toISOString(), duration_minutes: 30 });

    await expect(handle("join", { session_id: session.id, portal: "student", student_grade: "10th Grade" })).rejects.toThrow(/hasn't started/);
    const teacherJoin = await handle("join", { session_id: session.id, portal: "teacher" });
    expect(teacherJoin).toMatchObject({ demo: true, role: "teacher" });
    expect(await handle("join", { session_id: session.id, portal: "student", student_grade: "10th Grade" })).toMatchObject({ demo: true, role: "student" });

    await handle("end", { session_id: session.id });
    const student = await handle("list", { portal: "student", student_grade: "10th Grade" });
    expect(student.upcoming.find((s) => s.id === session.id)).toBeUndefined();
    expect(student.mine.find((s) => s.id === session.id)).toMatchObject({ status: "ended", grade: "Class 10" });
    const admin = await handle("list", { portal: "admin" });
    expect(admin.past.find((s) => s.id === session.id).attendee_count).toBeGreaterThan(0);
  });

  it("edits a class: everything while scheduled, not the start once live", async () => {
    const { upcoming } = await handle("list", { portal: "admin" });
    const live = upcoming.find((s) => s.status === "live");
    const scheduled = upcoming.find((s) => s.status === "scheduled");
    const start = new Date(Date.now() + 3 * 3600000).toISOString();
    const { session } = await handle("update", { session_id: scheduled.id, title: "Renamed", scheduled_start: start, duration_minutes: 50, grade: "Class 12", educator_id: "demo-t2" });
    expect(session).toMatchObject({ title: "Renamed", scheduled_start: start, grade: "Class 12", educator_id: "demo-t2" });
    expect(new Date(session.scheduled_end) - new Date(start)).toBe(50 * 60000);
    await expect(handle("update", { session_id: live.id, scheduled_start: start })).rejects.toThrow(/already live/);
    await expect(handle("update", { session_id: live.id, grade: "Class 9" })).rejects.toThrow(/already live/);
    expect((await handle("update", { session_id: live.id, duration_minutes: 30 })).session.title).toBe(live.title);
    await expect(handle("update", { session_id: "demo-s5", title: "Nope" })).rejects.toThrow(/finished/);
  });

  it("deletes only classes that never ran", async () => {
    await expect(handle("delete", { session_id: "demo-s1" })).rejects.toThrow(/End it first/);
    await expect(handle("delete", { session_id: "demo-s5" })).rejects.toThrow(/already taken place/);
    await handle("delete", { session_id: "demo-s2" });
    await handle("delete", { session_id: "demo-s7" });
    const { upcoming, past } = await handle("list", { portal: "admin" });
    expect([...upcoming, ...past].map((s) => s.id)).not.toEqual(expect.arrayContaining(["demo-s2"]));
    expect(past.find((s) => s.id === "demo-s7")).toBeUndefined();
  });

  it("lets an admin join only a live class", async () => {
    await expect(handle("join", { session_id: "demo-s2", portal: "admin" })).rejects.toThrow(/once the teacher goes live/);
    expect(await handle("join", { session_id: "demo-s1", portal: "admin" })).toMatchObject({ demo: true, role: "admin" });
  });

  it("only cancels classes that haven't started", async () => {
    const { upcoming } = await handle("list", { portal: "admin" });
    const live = upcoming.find((s) => s.status === "live");
    const scheduled = upcoming.find((s) => s.status === "scheduled");
    await expect(handle("cancel", { session_id: live.id })).rejects.toThrow(/End it instead/);
    await handle("cancel", { session_id: scheduled.id });
    const after = await handle("list", { portal: "admin" });
    expect(after.past.find((s) => s.id === scheduled.id).status).toBe("cancelled");
  });
});

describe("edit helpers", () => {
  const session = { status: "scheduled", grade: "Class 10", educator_id: "t1", title: "Light", description: null, scheduled_start: "2026-12-06T11:00:00Z", scheduled_end: "2026-12-06T12:00:00Z" };
  const form = (extra = {}) => ({ grade: "Class 10", educator_id: "t1", title: "Light", description: "", scheduled_start: toLocalInput(session.scheduled_start), duration_minutes: 60, ...extra });

  it("sends nothing when nothing changed", () => {
    expect(classChanges(session, form())).toEqual({});
  });
  it("sends only the changed fields, and never start, class or teacher for a live class", () => {
    expect(classChanges(session, form({ title: " New ", grade: "Class 8" }))).toEqual({ title: "New", grade: "Class 8" });
    expect(classChanges(session, form({ educator_id: "t2" }))).toEqual({ educator_id: "t2" });
    expect(classChanges({ ...session, status: "live" }, form({ grade: "Class 8", educator_id: "t2", scheduled_start: "2026-12-08T10:00", duration_minutes: 45 }))).toEqual({ duration_minutes: 45 });
  });
});

describe("teacher live classes: edit, cancel, delete", () => {
  const teacherProps = () => ({
    upcoming: [row("s1", "Quadratic equations", "live"), row("s2", "Light", "scheduled")],
    past: [row("s3", "Polynomials", "ended"), row("s4", "Moved class", "cancelled")],
    now, onSchedule: vi.fn(), onStart: vi.fn(), onUpdate: vi.fn().mockResolvedValue(), onCancel: vi.fn().mockResolvedValue(), onDelete: vi.fn().mockResolvedValue(),
  });

  it("offers edit on upcoming classes, cancel / delete only before the class starts", () => {
    render(<TeacherLiveClassesView {...teacherProps()} />);
    expect(screen.getByRole("button", { name: "Edit Quadratic equations" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Delete Quadratic equations" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cancel Light" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Delete Moved class" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Delete Polynomials" })).not.toBeInTheDocument();
  });

  it("edits a class", async () => {
    const p = teacherProps();
    render(<TeacherLiveClassesView {...p} />);
    fireEvent.click(screen.getByRole("button", { name: "Edit Light" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).queryByRole("button", { name: "Close" })).not.toBeInTheDocument(); // Cancel only, no ✕
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Title" }), { target: { value: "Light: lenses" } });
    fireEvent.change(within(dialog).getByRole("combobox", { name: "Class" }), { target: { value: "Class 9" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(p.onUpdate).toHaveBeenCalledWith(p.upcoming[1], { title: "Light: lenses", grade: "Class 9" }));
  });

  it("schedules a class for a school class", async () => {
    const p = teacherProps();
    p.onSchedule.mockResolvedValue();
    render(<TeacherLiveClassesView {...p} />);
    expect(screen.queryByRole("combobox", { name: /Course/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Schedule class" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Choose the class, add a title and pick a start time.");
    fireEvent.change(screen.getByRole("combobox", { name: /Class/ }), { target: { value: "Class 12" } });
    expect(screen.getByText("Only Class 12 students will see this class and can join it.")).toBeInTheDocument();
    fireEvent.change(screen.getByRole("textbox", { name: "Title" }), { target: { value: "Optics" } });
    fireEvent.change(screen.getByLabelText("Starts at"), { target: { value: "2026-12-07T10:00" } });
    fireEvent.click(screen.getByRole("button", { name: "Schedule class" }));
    await waitFor(() => expect(p.onSchedule).toHaveBeenCalledWith(expect.objectContaining({ grade: "Class 12", title: "Optics" })));
  });

  it("asks the admin for approval once before the first class", async () => {
    const p = teacherProps();
    const onRequestAccess = vi.fn().mockResolvedValue();
    const { rerender } = render(<TeacherLiveClassesView {...p} access="none" onRequestAccess={onRequestAccess} />);
    expect(screen.queryByRole("button", { name: "Schedule class" })).not.toBeInTheDocument();
    expect(screen.getByText("Ask the admin to take live classes")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Edit Light" })).toBeInTheDocument(); // classes the admin made still show
    fireEvent.click(screen.getByRole("button", { name: "Ask for approval" }));
    await waitFor(() => expect(onRequestAccess).toHaveBeenCalled());
    rerender(<TeacherLiveClassesView {...p} access="pending" onRequestAccess={onRequestAccess} />);
    expect(screen.getByText("Waiting for the admin")).toBeInTheDocument();
    rerender(<TeacherLiveClassesView {...p} access="approved" onRequestAccess={onRequestAccess} />);
    expect(screen.getByRole("button", { name: "Schedule class" })).toBeInTheDocument();
    expect(screen.queryByText("Waiting for the admin")).not.toBeInTheDocument();
  });

  it("deletes a cancelled class after confirming", async () => {
    const p = teacherProps();
    render(<TeacherLiveClassesView {...p} />);
    fireEvent.click(screen.getByRole("button", { name: "Delete Moved class" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete class" }));
    await waitFor(() => expect(p.onDelete).toHaveBeenCalledWith(p.past[1]));
  });
});
