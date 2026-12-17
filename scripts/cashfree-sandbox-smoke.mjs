#!/usr/bin/env node
// Cashfree SANDBOX smoke test for the payment adapter (no Supabase, no live
// database). Uses the same helpers as the Edge Functions
// (supabase/functions/_shared/cashfree.js) and Cashfree's sandbox test UPI ids:
//   1. success: order of Rs 1, paid with UPI collect testsuccess@gocash -> SUCCESS, method upi
//   2. failure: order paid with testfailure@gocash -> FAILED (the student can retry)
//   3. abandoned: order created, never paid -> no attempts
//   4. refund: refund of order 1 with our RFD- style id -> PENDING / SUCCESS
//   5. a refund retry with the same refund_id is refused or returns the same refund
//
// Keys: supabase/functions/.env (git-ignored) with CASHFREE_CLIENT_ID,
// CASHFREE_CLIENT_SECRET, CASHFREE_ENV=sandbox. Refuses to run with any other env.
// Never prints the keys. Usage: node scripts/cashfree-sandbox-smoke.mjs
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  CASHFREE_API_VERSION, buildOrderBody, cashfreeBaseUrl, latestPaymentState, methodFromGroup, toPaise,
} from "../supabase/functions/_shared/cashfree.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const env = {};
try {
  for (const line of readFileSync(path.join(root, "supabase/functions/.env"), "utf8").split("\n")) {
    const m = /^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
} catch {
  console.error("Missing supabase/functions/.env (see the comment at the top of this script).");
  process.exit(2);
}
if (!env.CASHFREE_CLIENT_ID || !env.CASHFREE_CLIENT_SECRET) {
  console.error("CASHFREE_CLIENT_ID / CASHFREE_CLIENT_SECRET are empty in supabase/functions/.env.");
  process.exit(2);
}
if ((env.CASHFREE_ENV || "sandbox") !== "sandbox") {
  console.error("This script only runs against the Cashfree sandbox (CASHFREE_ENV=sandbox).");
  process.exit(2);
}
if (/^\s*$/.test(env.CASHFREE_CLIENT_ID) || /prod/i.test(env.CASHFREE_CLIENT_SECRET.slice(0, 12))) {
  console.error("These look like production keys. Use the Test environment keys.");
  process.exit(2);
}

const BASE = cashfreeBaseUrl("sandbox");
async function cf(method, p, body) {
  const res = await fetch(`${BASE}${p}`, {
    method,
    headers: {
      "x-client-id": env.CASHFREE_CLIENT_ID, "x-client-secret": env.CASHFREE_CLIENT_SECRET,
      "x-api-version": CASHFREE_API_VERSION, "Content-Type": "application/json", Accept: "application/json",
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, ok: res.ok, data };
}

const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const stamp = Date.now();

async function createOrder(n) {
  const order = {
    order_code: `ORD-SBX${stamp}${n}`, amount_paise: 100, currency: "INR", user_id: "sandbox-student-1",
    student_name: "Sandbox Student", student_email: "sandbox.student@example.com", series_title: "Sandbox test series",
    payment_id: `sbx-${n}`, expires_at: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
  };
  const body = buildOrderBody(order, { phone: "9999999999", returnUrl: "https://example.com/student/payment/return?order={order_id}" });
  const r = await cf("POST", "/orders", body);
  return { order, r };
}

async function payUpi(sessionId, upiId) {
  return cf("POST", "/orders/sessions", { payment_session_id: sessionId, payment_method: { upi: { channel: "collect", upi_id: upiId } } });
}

async function waitForState(orderId, want, tries = 12) {
  let last = null;
  for (let i = 0; i < tries; i += 1) {
    const r = await cf("GET", `/orders/${orderId}/payments`);
    last = { r, state: r.ok ? latestPaymentState(r.data) : null };
    if (last.state && last.state.state === want) return last;
    await sleep(2500);
  }
  return last;
}

console.log(`Cashfree sandbox, API ${CASHFREE_API_VERSION}\n`);

// 1. success
const a = await createOrder(1);
check("create order (methods cc,dc,upi,nb, Rs 1)", a.r.ok && Boolean(a.r.data.payment_session_id),
  a.r.ok ? `order ${a.r.data.order_id}, status ${a.r.data.order_status}` : `${a.r.status} ${a.r.data.message ?? ""}`);
if (a.r.ok) {
  const pay = await payUpi(a.r.data.payment_session_id, "testsuccess@gocash");
  check("pay with test UPI (success id)", pay.ok, pay.ok ? `action ${pay.data.action ?? pay.data.channel ?? "ok"}` : `${pay.status} ${pay.data.message ?? ""}`);
  const st = await waitForState(a.order.order_code, "paid");
  const p = st?.state?.payment;
  check("payment SUCCESS read back like the verify step", st?.state?.state === "paid", st?.state?.state ?? `HTTP ${st?.r?.status}`);
  if (p) {
    check("amount matches the order (100 paise)", toPaise(p.payment_amount) === 100, `${toPaise(p.payment_amount)} paise`);
    check("method maps to upi", methodFromGroup(p.payment_group) === "upi", p.payment_group);
    const order = await cf("GET", `/orders/${a.order.order_code}`);
    check("order status PAID", order.data.order_status === "PAID", order.data.order_status);
  }
}

// 2. failure
const b = await createOrder(2);
if (b.r.ok) {
  await payUpi(b.r.data.payment_session_id, "testfailure@gocash");
  const st = await waitForState(b.order.order_code, "failed", 36); // the sandbox can take ~60 s to fail a UPI collect
  check("failed payment read back as failed (retry allowed)", st?.state?.state === "failed",
    `${st?.state?.state ?? "?"}${st?.state?.payment?.payment_message ? `: ${st.state.payment.payment_message}` : ""}`);
  const order = await cf("GET", `/orders/${b.order.order_code}`);
  check("failed order stays ACTIVE so the student can retry", order.data.order_status === "ACTIVE", order.data.order_status);
} else check("create order for the failure test", false, `${b.r.status} ${b.r.data.message ?? ""}`);

// 3. abandoned
const c = await createOrder(3);
if (c.r.ok) {
  const r = await cf("GET", `/orders/${c.order.order_code}/payments`);
  check("abandoned checkout: no attempts", r.ok && latestPaymentState(r.data).state === "none", `${(r.data ?? []).length ?? 0} attempts`);
} else check("create order for the abandoned test", false, `${c.r.status} ${c.r.data.message ?? ""}`);

// 4-5. refund of order 1
if (a.r.ok && results.find((x) => x.name.startsWith("payment SUCCESS"))?.ok) {
  const refundId = `RFD-${stamp}`;
  const r = await cf("POST", `/orders/${a.order.order_code}/refunds`, { refund_id: refundId, refund_amount: 1, refund_note: `${refundId} smoke`, refund_speed: "STANDARD" });
  check("refund accepted", r.ok, r.ok ? `status ${r.data.refund_status}, cf_refund_id ${r.data.cf_refund_id}` : `${r.status} ${r.data.message ?? ""}`);
  if (r.ok) {
    await sleep(3000);
    const g = await cf("GET", `/orders/${a.order.order_code}/refunds/${refundId}`);
    check("refund readable by our refund_id (what process-refund looks up first)", g.ok && g.data.refund_id === refundId, g.data.refund_status);
    const again = await cf("POST", `/orders/${a.order.order_code}/refunds`, { refund_id: refundId, refund_amount: 1, refund_speed: "STANDARD" });
    check("the same refund_id again does not refund twice", !again.ok || String(again.data.cf_refund_id) === String(r.data.cf_refund_id),
      again.ok ? "same refund returned" : `${again.status} ${again.data.message ?? ""}`);
  }
} else {
  check("refund test", false, "skipped: no successful payment");
}

const failed = results.filter((x) => !x.ok).length;
console.log(`\n${results.length - failed} of ${results.length} checks passed.`);
process.exit(failed ? 1 : 0);
