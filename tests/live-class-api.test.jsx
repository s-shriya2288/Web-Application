/** @vitest-environment jsdom */
import React from "react";
globalThis.React = React;
import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { hmsAppToken, interpretWebhook, signJwt, validateSchedule } from "../supabase/functions/_shared/hms.ts";
import { whenLabel } from "../src/services/liveClassApi";
import { StudentLiveClassesView } from "../src/components/liveclass/LiveClassLists";
import { LiveClassRemindersView } from "../src/components/liveclass/LiveClassReminders";
import { pickReminders } from "../src/services/liveClassTime";

vi.mock("../src/services/supabaseClient", () => ({ supabase: { functions: { invoke: vi.fn() } } }));
vi.mock("../src/hooks/useAuth", () => ({ useAuth: () => ({ user: null }) }));

const decode = (part) => JSON.parse(Buffer.from(part.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString());

describe("100ms tokens", () => {
  it("signs an HS256 JWT that verifies with the secret", async () => {
    const token = await signJwt({ a: 1 }, "secret");
    const [head, body, sig] = token.split(".");
    expect(decode(head)).toEqual({ alg: "HS256", typ: "JWT" });
    expect(decode(body)).toEqual({ a: 1 });
    const { createHmac } = await import("node:crypto");
    const expected = createHmac("sha256", "secret").update(`${head}.${body}`).digest("base64url");
    expect(sig).toBe(expected);
  });
  it("builds an app token with room, user, role and a 2 hour expiry", async () => {
    const token = await hmsAppToken({ accessKey: "ak", secret: "s" }, { roomId: "room1", userId: "u1", role: "student" }, 1_700_000_000_000);
    const p = decode(token.split(".")[1]);
    expect(p).toMatchObject({ access_key: "ak", room_id: "room1", user_id: "u1", role: "student", type: "app", version: 2, iat: 1_700_000_000, exp: 1_700_007_200 });
    expect(p.jti).toBeTruthy();
  });
});

describe("100ms webhooks", () => {
  it("ignores recording events (recordings aren't saved yet)", () => {
    expect(interpretWebhook({ type: "beam.recording.success", data: { room_id: "r1", recording_presigned_url: "https://x" } })).toEqual({ kind: "ignore" });
  });
  it("ends the class only on an explicit room end, and tracks leavers", () => {
    expect(interpretWebhook({ type: "session.close.success", data: { room_id: "r1" } })).toEqual({ kind: "ignore" });
    expect(interpretWebhook({ type: "room.end.success", data: { room_id: "r1" } })).toMatchObject({ kind: "room-closed", roomId: "r1" });
    expect(interpretWebhook({ type: "peer.leave.success", data: { room_id: "r1", user_id: "u1" } })).toMatchObject({ kind: "peer-left", userId: "u1" });
    expect(interpretWebhook({ type: "peer.leave.success", data: {} })).toEqual({ kind: "ignore" });
  });
});

describe("scheduling input", () => {
  const ok = { grade: "Class 8", title: "Algebra", scheduled_start: "2026-12-10T10:00:00Z", duration_minutes: 60 };
  it("accepts a valid class and computes the end", () => {
    const v = validateSchedule(ok);
    expect(v.end.toISOString()).toBe("2026-12-10T11:00:00.000Z");
    expect(v.grade).toBe("Class 8");
    expect(validateSchedule({ ...ok, grade: "8th Grade" }).grade).toBe("Class 8");
    expect(validateSchedule({ ...ok, grade: "JEE batch" }).grade).toBe("JEE batch"); // a typed class
    expect(validateSchedule({ ...ok, title: "A" }).title).toBe("A"); // no minimum length
    expect(validateSchedule({ ...ok, duration_minutes: 35 }).end.toISOString()).toBe("2026-12-10T10:35:00.000Z"); // any typed duration up to 1 hour
    expect(() => validateSchedule({ ...ok, duration_minutes: 61 })).toThrow("A class can be 15 to 60 minutes long.");
    expect(() => validateSchedule({ ...ok, duration_minutes: 90 })).toThrow("A class can be 15 to 60 minutes long.");
  });
  it("rejects bad input, and never asks for a course", () => {
    expect(() => validateSchedule({ ...ok, grade: undefined })).toThrow("Choose which class this is for.");
    expect(() => validateSchedule({ ...ok, grade: "   " })).toThrow("Choose which class this is for.");
    expect(() => validateSchedule({ ...ok, title: "  " })).toThrow(/Add a title/);
    expect(() => validateSchedule({ ...ok, duration_minutes: 5 })).toThrow("A class can be 15 to 60 minutes long.");
    expect(() => validateSchedule(ok)).not.toThrow();
  });
});

describe("live class helpers and student list", () => {
  afterEach(cleanup);
  const now = new Date("2026-12-05T10:00:00");
  it("labels when a class starts", () => {
    expect(whenLabel({ status: "live" }, now)).toBe("Live now");
    expect(whenLabel({ status: "scheduled", scheduled_start: "2026-12-05T10:20:00" }, now)).toBe("Starts in 20 min");
    expect(whenLabel({ status: "scheduled", scheduled_start: "2026-12-06T09:00:00" }, now)).toMatch(/^Tomorrow, /);
    expect(whenLabel({ status: "scheduled", scheduled_start: "2026-12-05T09:50:00", scheduled_end: "2026-12-05T10:50:00" }, now)).toBe("Starting soon");
    expect(whenLabel({ status: "scheduled", scheduled_start: "2026-12-05T08:00:00", scheduled_end: "2026-12-05T09:00:00" }, now)).toBe("Not started");
  });
  it("shows Join only for live classes, and attended classes under My live classes", () => {
    const onJoin = vi.fn();
    const live = { id: "a", title: "Algebra live", course_title: "Maths", status: "live", scheduled_start: "2026-12-05T09:50:00", scheduled_end: "2026-12-05T10:50:00" };
    const later = { id: "b", title: "Geometry", course_title: "Maths", status: "scheduled", scheduled_start: "2026-12-05T10:30:00", scheduled_end: "2026-12-05T11:30:00" };
    const past = { id: "c", title: "Polynomials", course_title: "Maths", status: "ended", attended_at: "2026-12-03T10:00:00" };
    render(<StudentLiveClassesView upcoming={[live, later]} mine={[past]} onJoin={onJoin} now={now} />);
    expect(screen.getAllByRole("button", { name: "Join class" })).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Join class" }));
    expect(onJoin).toHaveBeenCalledWith(live);
    expect(screen.getByText("Starts in 30 min")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: /My live classes/ }));
    expect(screen.getByText("Polynomials")).toBeInTheDocument();
    expect(screen.getByText("Attended")).toBeInTheDocument();
  });

  it("student meeting has chat only: no mic, camera or people controls", async () => {
    const { default: MeetingLayout } = await import("../src/components/liveclass/MeetingLayout");
    const { ChatView } = await import("../src/components/liveclass/RoomSidePanel");
    const sent = [];
    render(<MeetingLayout title="Algebra" watching={5} stage={<div>stage</div>}
      chat={<ChatView messages={[]} onSend={(t) => sent.push(t)} />} people={null}
      controls={[]} leave={{ label: "Leave class", text: "Leave", onClick: () => {} }} />);
    expect(screen.queryByRole("button", { name: /microphone/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /camera/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /people/i })).toBeNull();
    fireEvent.change(screen.getByLabelText("Message the class"), { target: { value: "Hello ma'am" } });
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    expect(sent).toEqual(["Hello ma'am"]);
    expect(screen.getByRole("button", { name: "Leave class" })).toBeInTheDocument();
  });

  it("dashboard reminders: live first, then soonest; hidden when nothing is coming up", () => {
    const live = { id: "l", title: "Algebra", course_title: "Maths", status: "live", scheduled_start: "2026-12-05T09:50:00", scheduled_end: "2026-12-05T10:50:00" };
    const soon = { id: "s", title: "Light", course_title: "Science", status: "scheduled", scheduled_start: "2026-12-05T10:25:00", scheduled_end: "2026-12-05T11:25:00" };
    const far = { id: "f", title: "Far away", status: "scheduled", scheduled_start: "2026-12-20T10:00:00", scheduled_end: "2026-12-20T11:00:00" };
    expect(pickReminders([soon, far, live], now).map((s) => s.id)).toEqual(["l", "s"]);
    const onJoin = vi.fn();
    render(<LiveClassRemindersView upcoming={[soon, live]} now={now} onJoin={onJoin} onOpenAll={() => {}} />);
    expect(screen.getByText("Live now: Algebra")).toBeInTheDocument();
    expect(screen.getByText(/^Light live class at /)).toBeInTheDocument();
    expect(screen.getByText("Starts in 25 min")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Join now" }));
    expect(onJoin).toHaveBeenCalledWith(live);
    cleanup();
    const { container } = render(<LiveClassRemindersView upcoming={[far]} now={now} onJoin={onJoin} onOpenAll={() => {}} />);
    expect(container).toBeEmptyDOMElement();
  });
});
