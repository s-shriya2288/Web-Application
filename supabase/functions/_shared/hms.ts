// 100ms helpers for the live-class and hms-webhook functions.
// (Recording storage is out of scope for now: nothing here saves recordings.)
// WebCrypto only; the one import is plain JS, so tests/live-class-api.test.js can run these in Node.
import { cleanClass } from "./classGrades.js";

const enc = new TextEncoder();

function b64url(bytes: Uint8Array | string) {
  const data = typeof bytes === "string" ? enc.encode(bytes) : bytes;
  let bin = "";
  for (const b of data) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function hmac(key: Uint8Array | string, data: string) {
  const raw = typeof key === "string" ? enc.encode(key) : key;
  const k = await crypto.subtle.importKey("raw", raw, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", k, enc.encode(data)));
}



// HS256 JWT, the format 100ms uses for both app (join) and management tokens.
export async function signJwt(payload: Record<string, unknown>, secret: string) {
  const head = b64url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const body = b64url(JSON.stringify(payload));
  const sig = b64url(await hmac(secret, `${head}.${body}`));
  return `${head}.${body}.${sig}`;
}

type HmsKeys = { accessKey: string; secret: string };

// Token a browser joins a room with. Valid for `ttlSeconds` (default 2 hours).
export function hmsAppToken({ accessKey, secret }: HmsKeys, { roomId, userId, role }: { roomId: string; userId: string; role: string }, now = Date.now(), ttlSeconds = 7200) {
  const iat = Math.floor(now / 1000);
  return signJwt({ access_key: accessKey, room_id: roomId, user_id: userId, role, type: "app", version: 2, iat, nbf: iat, exp: iat + ttlSeconds, jti: crypto.randomUUID() }, secret);
}

// Token for the 100ms REST API (creating rooms). Short-lived.
export function hmsManagementToken({ accessKey, secret }: HmsKeys, now = Date.now()) {
  const iat = Math.floor(now / 1000);
  return signJwt({ access_key: accessKey, type: "management", version: 2, iat, nbf: iat, exp: iat + 600, jti: crypto.randomUUID() }, secret);
}

// What a 100ms webhook means for live_sessions / session_participants.
export type WebhookAction =
  | { kind: "room-closed"; roomId: string; at: string | null }
  | { kind: "peer-left"; roomId: string; userId: string; at: string | null }
  | { kind: "ignore" };

export function interpretWebhook(event: { type?: string; data?: Record<string, unknown> } | null): WebhookAction {
  const type = String(event?.type ?? "");
  const data = (event?.data ?? {}) as Record<string, unknown>;
  const roomId = String(data.room_id ?? "");
  if (!roomId) return { kind: "ignore" };
  // Only an explicit end. session.close.success also fires when the last peer
  // drops (e.g. the teacher's network), which must not end a class.
  if (type === "room.end.success") {
    return { kind: "room-closed", roomId, at: String(data.session_stopped_at ?? data.room_ended_at ?? "") || null };
  }
  if (type === "peer.leave.success" && data.user_id) {
    return { kind: "peer-left", roomId, userId: String(data.user_id), at: String(data.left_at ?? "") || null };
  }
  return { kind: "ignore" };
}

// Validates the teacher's "schedule a class" input.
export function validateSchedule(body: Record<string, unknown> | null) {
  const title = String(body?.title ?? "").trim();
  const grade = cleanClass(body?.grade);
  const start = new Date(String(body?.scheduled_start ?? ""));
  const minutes = Number(body?.duration_minutes ?? 60);
  if (!grade) throw new Error("Choose which class this is for.");
  if (!title || title.length > 150) throw new Error("Add a title (up to 150 characters).");
  if (Number.isNaN(start.getTime())) throw new Error("Choose a start time.");
  if (!Number.isInteger(minutes) || minutes < 15 || minutes > 60) throw new Error("A class can be 15 to 60 minutes long."); // at most 1 hour
  const description = String(body?.description ?? "").trim().slice(0, 2000) || null;
  return { grade, title, description, start, end: new Date(start.getTime() + minutes * 60000) };
}
