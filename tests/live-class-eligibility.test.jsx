/** @vitest-environment jsdom */
// Live class eligibility: a student may only join a class meant for their
// school class (e.g. a Class 10 student can't join a Class 12 class).
import React from "react";
globalThis.React = React;
import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { classEligibility, courseGrades, gradeNumber, gradesLabel } from "../src/services/liveClassEligibility";
import { run, seed } from "../src/services/liveClassLocalDemo";
import { pickReminders } from "../src/services/liveClassTime";
import { StudentLiveClassesView } from "../src/components/liveclass/LiveClassLists";

const invoke = vi.fn();
vi.mock("../src/services/supabaseClient", () => ({ supabase: { functions: { invoke: (...a) => invoke(...a) } } }));
vi.mock("../src/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: "u1", name: "Asha Rao" } }) }));

afterEach(() => { cleanup(); invoke.mockReset(); });

describe("class grades", () => {
  it("reads a student's grade however it was written", () => {
    expect(gradeNumber("10th Grade")).toBe(10);
    expect(gradeNumber("Grade 12")).toBe(12);
    expect(gradeNumber("Class 9")).toBe(9);
    expect(gradeNumber("")).toBeNull();
    expect(gradeNumber("College")).toBeNull();
    expect(gradeNumber("13")).toBeNull();
  });

  it("reads a course's classes from target_grades, else from its title", () => {
    expect(courseGrades({ target_grades: ["12th Grade"] })).toEqual([12]);
    expect(courseGrades({ target_grades: ["11", "12"] })).toEqual([11, 12]);
    expect(courseGrades({ target_grades: ["Class 9-10"] })).toEqual([9, 10]);
    expect(courseGrades({ target_grades: ["9 to 12"] })).toEqual([9, 10, 11, 12]);
    expect(courseGrades({ target_grades: [], title: "Class 12 Physics" })).toEqual([12]);
    expect(courseGrades({ title: "10th Mathematics" })).toEqual([10]);
    expect(courseGrades({ title: "Spoken English" })).toEqual([]);
    expect(courseGrades(undefined)).toEqual([]);
  });

  it("labels classes for people", () => {
    expect(gradesLabel([12])).toBe("Class 12");
    expect(gradesLabel([11, 12])).toBe("Classes 11 and 12");
    expect(gradesLabel([9, 10, 11, 12])).toBe("Classes 9 to 12");
  });

  it("blocks a Class 10 student from a Class 12 class, and the other way round", () => {
    const class12 = { title: "Class 12 Physics", target_grades: ["12th Grade"] };
    const class10 = { title: "Class 10 Mathematics", target_grades: ["10th Grade"] };
    expect(classEligibility("10th Grade", class12)).toMatchObject({ eligible: false, reason: "wrong_grade" });
    expect(classEligibility("10th Grade", class12).message).toMatch(/only for Class 12 students. You're in Class 10/);
    expect(classEligibility("12th Grade", class10)).toMatchObject({ eligible: false, reason: "wrong_grade" });
    expect(classEligibility("12th Grade", class12).eligible).toBe(true);
    expect(classEligibility("11th Grade", { target_grades: ["11", "12"] }).eligible).toBe(true);
  });

  it("asks a student with no class on their profile to add it, and lets anyone into a course with no class", () => {
    expect(classEligibility(null, { target_grades: ["12th Grade"] })).toMatchObject({ eligible: false, reason: "no_grade" });
    expect(classEligibility(null, { title: "Spoken English" }).eligible).toBe(true);
    expect(classEligibility("10th Grade", { title: "Spoken English" }).eligible).toBe(true);
  });
});

describe("local demo store: classes are for one school class", () => {
  let db;
  beforeEach(() => { db = seed(); });
  const startClass12 = () => run(db, "join", { session_id: "demo-s4", portal: "teacher" }); // Class 12 Physics
  const ids = (grade) => run(db, "list", { portal: "student", student_grade: grade }).upcoming.map((s) => s.id);

  it("refuses a Class 10 student and lets a Class 12 student in", () => {
    startClass12();
    expect(() => run(db, "join", { session_id: "demo-s4", portal: "student", student_grade: "10th Grade" })).toThrow(/only for Class 12 students/);
    try { run(db, "join", { session_id: "demo-s4", portal: "student", student_grade: "10th Grade" }); } catch (e) { expect(e.code).toBe("not_eligible"); }
    expect(run(db, "join", { session_id: "demo-s4", portal: "student", student_grade: "12th Grade" })).toMatchObject({ role: "student" });
  });

  it("shows each student only the classes for their own class", () => {
    expect(ids("10th Grade")).toEqual(expect.arrayContaining(["demo-s1", "demo-s2", "demo-s3"]));
    expect(ids("10th Grade")).not.toContain("demo-s4"); // Class 12
    expect(ids("10th Grade")).not.toContain("demo-s8"); // Class 8
    expect(ids("8th Grade")).toEqual(["demo-s8"]);
    expect(ids("12th Grade")).toEqual(["demo-s4"]);
    expect(run(db, "list", { portal: "student", student_grade: "10th Grade" }).my_grade).toBe("Class 10");
  });

  it("a student with no class on their profile sees nothing and is told why", () => {
    const res = run(db, "list", { portal: "student", student_grade: null });
    expect(res).toMatchObject({ my_grade: null, upcoming: [] });
  });

  it("keeps a live class on the student's list after its planned end time", () => {
    const late = db.sessions.find((s) => s.id === "demo-s1");
    late.scheduled_end = new Date(Date.now() - 5 * 60000).toISOString(); // running over time
    expect(ids("10th Grade")).toContain("demo-s1");
    late.status = "scheduled"; // a class that never started and is past its end is gone
    expect(ids("10th Grade")).not.toContain("demo-s1");
  });

  it("an admin can still join any live class", () => {
    startClass12();
    expect(run(db, "join", { session_id: "demo-s4", portal: "admin" })).toMatchObject({ role: "admin" });
  });

  it("schedules for a class and a teacher; admins get the teacher list", () => {
    const { session } = run(db, "schedule", { portal: "admin", grade: "Class 8", educator_id: "demo-t2", title: "Ratios", scheduled_start: new Date(Date.now() + 3600000).toISOString(), duration_minutes: 45 });
    expect(session).toMatchObject({ grade: "Class 8", educator_id: "demo-t2" });
    expect(ids("8th Grade")).toContain(session.id);
    expect(() => run(db, "schedule", { portal: "admin", grade: "", educator_id: "demo-t2", title: "Ratios", scheduled_start: new Date().toISOString() })).toThrow("Choose which class this is for.");
    expect(() => run(db, "schedule", { portal: "admin", grade: "Class 8", educator_id: "nobody", title: "Ratios", scheduled_start: new Date().toISOString() })).toThrow("Choose a teacher.");
    const admin = run(db, "list", { portal: "admin" });
    expect(admin.teachers.map((t) => t.id)).toEqual(["demo-t1", "demo-t2"]);
    expect(admin.me).toMatchObject({ id: "demo-admin" });
  });

  it("an admin can teach a class themselves: it shows in the overview as theirs and they start it", () => {
    const start = new Date(Date.now() + 3600000).toISOString();
    const { session } = run(db, "schedule", { portal: "admin", grade: "Class 9", title: "Admin's own class", scheduled_start: start, duration_minutes: 30 });
    expect(session.educator_id).toBe("demo-admin");
    const row = run(db, "list", { portal: "admin" }).upcoming.find((s) => s.id === session.id);
    expect(row).toMatchObject({ is_mine: true, educator_name: "You (admin)", grade: "Class 9" });
    expect(run(db, "list", { portal: "admin" }).upcoming.find((s) => s.id === "demo-s2").is_mine).toBe(false);
    expect(run(db, "join", { session_id: session.id, portal: "admin" })).toMatchObject({ role: "teacher" }); // starts it
    expect(db.sessions.find((s) => s.id === session.id).status).toBe("live");
    expect(run(db, "join", { session_id: session.id, portal: "student", student_grade: "9th Grade" })).toMatchObject({ role: "student" });
  });

  it("a teacher's class waits for an admin: hidden from students and can't start until approved", () => {
    const start = new Date(Date.now() + 3600000).toISOString();
    const { session } = run(db, "schedule", { portal: "teacher", grade: "Class 10", title: "Hi", scheduled_start: start, duration_minutes: 45 });
    expect(session.approval).toBe("pending");
    expect(ids("10th Grade")).not.toContain(session.id);
    expect(run(db, "list", { portal: "admin" }).upcoming.find((s) => s.id === session.id)).toMatchObject({ approval: "pending", educator_name: "Ms. Priya Sharma" });
    expect(() => run(db, "join", { session_id: session.id, portal: "teacher" })).toThrow(/waiting for an admin/);
    expect(() => run(db, "review", { portal: "teacher", session_id: session.id, decision: "approve" })).toThrow(/only an admin/);

    run(db, "review", { portal: "admin", session_id: session.id, decision: "approve" });
    expect(ids("10th Grade")).toContain(session.id);
    expect(run(db, "join", { session_id: session.id, portal: "teacher" })).toMatchObject({ role: "teacher" });
    expect(run(db, "join", { session_id: session.id, portal: "student", student_grade: "10th Grade" })).toMatchObject({ role: "student" });
  });

  it("rejecting a teacher's class cancels it; an admin's own class needs no approval", () => {
    const start = new Date(Date.now() + 3600000).toISOString();
    const { session } = run(db, "schedule", { portal: "teacher", grade: "Class 10", title: "Draft", scheduled_start: start, duration_minutes: 30 });
    run(db, "review", { portal: "admin", session_id: session.id, decision: "reject" });
    const past = run(db, "list", { portal: "teacher" }).past.find((s) => s.id === session.id);
    expect(past).toMatchObject({ status: "cancelled", approval: "rejected" });
    expect(ids("10th Grade")).not.toContain(session.id);
    expect(() => run(db, "review", { portal: "admin", session_id: session.id, decision: "approve" })).toThrow(/hasn't started/);

    const { session: own } = run(db, "schedule", { portal: "admin", grade: "Class 10", title: "Mine", scheduled_start: start, duration_minutes: 30 });
    expect(own.approval).toBe("approved");
    expect(ids("10th Grade")).toContain(own.id);
  });

  it("classes can be any level or a typed label, matched to the student's class", () => {
    const start = new Date(Date.now() + 3600000).toISOString();
    const { session: kg } = run(db, "schedule", { portal: "teacher", grade: "Kindergarten", title: "Colours", scheduled_start: start, duration_minutes: 20 });
    const { session: jee } = run(db, "schedule", { portal: "teacher", grade: "JEE batch", title: "Kinematics", scheduled_start: start, duration_minutes: 75 });
    for (const s of [kg, jee]) run(db, "review", { portal: "admin", session_id: s.id, decision: "approve" });
    expect(ids("KG")).toContain(kg.id);
    expect(ids("jee  Batch")).toContain(jee.id);
    expect(ids("10th Grade")).not.toContain(kg.id);
  });
});

const liveClass = (extra) => ({
  id: "s1", title: "Electrostatics", status: "live", grade: "Class 12",
  scheduled_start: "2026-12-10T10:00:00Z", scheduled_end: "2026-12-10T11:00:00Z", ...extra,
});

describe("student pages", () => {
  it("shows a pop-up instead of joining a class that isn't for their class", () => {
    const onJoin = vi.fn();
    const blocked = liveClass({ eligible: false, not_eligible_message: "This class is only for Class 12 students. You're in Class 10, so you can't join this class." });
    render(<StudentLiveClassesView upcoming={[blocked]} onJoin={onJoin} />);
    expect(screen.getByText("Not for your class")).toBeInTheDocument();
    expect(screen.getByText("Class 12")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Join class" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("You're not eligible for this class")).toBeInTheDocument();
    expect(within(dialog).getByText(/You're in Class 10/)).toBeInTheDocument();
    expect(onJoin).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "OK" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("joins normally when the class is for them", () => {
    const onJoin = vi.fn();
    render(<StudentLiveClassesView upcoming={[liveClass({ eligible: true })]} onJoin={onJoin} />);
    expect(screen.queryByText("Not for your class")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Join class" }));
    expect(onJoin).toHaveBeenCalled();
  });

  it("asks a student with no class on their profile to add it", () => {
    render(<StudentLiveClassesView upcoming={[]} myGrade={null} onJoin={vi.fn()} />);
    expect(screen.getByText("Add your class to see live classes")).toBeInTheDocument();
    cleanup();
    render(<StudentLiveClassesView upcoming={[]} myGrade="Class 8" onJoin={vi.fn()} />);
    expect(screen.getByText(/schedules a class for Class 8/)).toBeInTheDocument();
  });

  it("doesn't remind a student about classes that aren't for them", () => {
    const now = new Date("2026-12-10T10:10:00Z");
    expect(pickReminders([liveClass({ eligible: false }), liveClass({ id: "s2", eligible: true })], now).map((s) => s.id)).toEqual(["s2"]);
  });

  it("opening the class link directly also shows the pop-up when the server refuses", async () => {
    invoke.mockResolvedValue({
      data: null,
      error: { name: "FunctionsHttpError", message: "Edge Function returned a non-2xx status code",
        context: { status: 403, json: async () => ({ error: "This class is only for Class 12 students. You're in Class 10, so you can't join this class.", code: "not_eligible" }) } },
    });
    const { default: LiveClassRoom } = await import("../src/components/liveclass/LiveClassRoom");
    render(
      <MemoryRouter initialEntries={["/student/live-class/11111111-1111-1111-1111-111111111111"]}>
        <Routes><Route path="/student/live-class/:sessionId" element={<LiveClassRoom portal="student" />} /></Routes>
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Join class" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("You're not eligible for this class")).toBeInTheDocument();
    expect(within(dialog).getByRole("link", { name: "Back to live classes" })).toHaveAttribute("href", "/student/live-class");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});
