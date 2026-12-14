// Live classes (100ms), through the live-class edge function
// (supabase/functions/live-class). The browser never sees 100ms secrets,
// room ids: it gets a join token.
// Local demo mode: with `npm run dev` and VITE_LIVE_CLASS_LOCAL_DEMO=true the
// calls go to liveClassLocalDemo.js (sample classes in localStorage, simulated
// meeting) so the pages work before the function is deployed. A production
// build ignores the flag.
import { invokeFunction } from "./edgeFunctions";

// Never under tests (vitest also reads .env): they check the real path.
export const LIVE_CLASS_LOCAL_DEMO = Boolean(import.meta.env.DEV) && import.meta.env.MODE !== "test" && import.meta.env.VITE_LIVE_CLASS_LOCAL_DEMO === "true";

// import.meta.env.DEV is written out again here so a production build drops the demo code.
const call = (action, body = {}) => (import.meta.env.DEV && LIVE_CLASS_LOCAL_DEMO
  ? import("./liveClassLocalDemo").then((m) => m.handle(action, body))
  : invokeFunction("live-class", { action, ...body }));

export const listLiveClasses = (portal) => call("list", { portal });
export const scheduleLiveClass = (input) => call("schedule", input);
// `portal` is only read by local demo mode (the function decides the role itself).
export const joinLiveClass = (sessionId, portal) => call("join", { session_id: sessionId, ...(LIVE_CLASS_LOCAL_DEMO ? { portal } : {}) });
export const leaveLiveClass = (sessionId) => call("leave", { session_id: sessionId });
export const endLiveClass = (sessionId) => call("end", { session_id: sessionId });
export const cancelLiveClass = (sessionId) => call("cancel", { session_id: sessionId });
// input: { grade (1-12), title, description?, scheduled_start, duration_minutes, educator_id? (admin) }
// changes: any of title, description, scheduled_start, duration_minutes, grade, educator_id (admin)
export const updateLiveClass = (sessionId, changes) => call("update", { session_id: sessionId, ...changes });
export const deleteLiveClass = (sessionId) => call("delete", { session_id: sessionId });
// Teacher: ask the admin, once, to take live classes. -> { access: "pending" | "approved" }
export const requestLiveClassAccess = () => call("request_access", { portal: "teacher" });
// Admin: decision "approve" | "reject" | "remove" for a teacher's access.
export const reviewLiveClassTeacher = (userId, decision) => call("review_teacher", { user_id: userId, decision, portal: "admin" });

export { whenLabel } from "./liveClassTime";
