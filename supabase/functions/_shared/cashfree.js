// Cashfree Payment Gateway (PG API version 2023-08-01): the pure parts, with
// no network and no Deno APIs, so the Edge Functions (cashfree-checkout,
// payment-webhook, process-refund) and the vitest suite use the same code
// (tests/payments-cashfree.test.jsx).
//
// Money: the database works in integer paise; Cashfree takes and returns
// rupees with 2 decimals. Convert only through toPaise / toRupees.
//
// Secrets (Edge Function secrets, never in src/ or git):
//   CASHFREE_CLIENT_ID, CASHFREE_CLIENT_SECRET, CASHFREE_ENV = sandbox | production
// The webhook signature is signed with the client secret.

export const CASHFREE_API_VERSION = "2023-08-01";
export const GATEWAY = "cashfree";
// UPI, credit cards, debit cards and netbanking (lead, 17 Dec 2026).
export const PAYMENT_METHODS = "cc,dc,upi,nb";

export function cashfreeBaseUrl(env) {
  return String(env ?? "").toLowerCase() === "production" ? "https://api.cashfree.com/pg" : "https://sandbox.cashfree.com/pg";
}

export function toPaise(rupees) {
  const n = Number(rupees);
  if (!Number.isFinite(n)) return NaN;
  return Math.round(n * 100);
}

export function toRupees(paise) {
  return Math.round(Number(paise)) / 100;
}

// Cashfree payment_group -> payments.method ('upi', 'card', 'netbanking', 'wallet', 'other').
export function methodFromGroup(group) {
  const g = String(group ?? "").toLowerCase();
  if (g.includes("upi")) return "upi";
  if (g.includes("card")) return "card"; // credit_card, debit_card, prepaid_card, *_card_emi
  if (g.includes("net_banking") || g === "netbanking" || g === "nb") return "netbanking";
  if (g.includes("wallet") || g.includes("app")) return "wallet";
  return "other";
}

// Cashfree needs a 10-digit Indian mobile number on every order.
// Returns "9876543210" or null.
export function normalizeIndianPhone(value) {
  let digits = String(value ?? "").replace(/\D/g, "");
  if (digits.length === 12 && digits.startsWith("91")) digits = digits.slice(2);
  if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
  return /^[6-9]\d{9}$/.test(digits) ? digits : null;
}

// Cashfree customer_id: alphanumeric, '_' and '-' (max 50).
export function customerId(userId) {
  return String(userId ?? "").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 50) || "student";
}

// order_expiry_time must be at least 15 minutes ahead; ours is the order's
// expires_at (pay_pending_order_ttl_minutes, 30 by default).
export function orderExpiry(expiresAt, now = Date.now()) {
  const min = now + 16 * 60 * 1000;
  const at = Date.parse(expiresAt ?? "");
  return new Date(Number.isFinite(at) && at > min ? at : min).toISOString();
}

// POST /orders body for one pending order from adm_create_pending_payment.
export function buildOrderBody(order, { phone, returnUrl, notifyUrl, now } = {}) {
  const body = {
    order_id: order.order_code,
    order_amount: toRupees(order.amount_paise),
    order_currency: order.currency || "INR",
    customer_details: {
      customer_id: customerId(order.user_id),
      customer_name: String(order.student_name ?? "").slice(0, 100) || undefined,
      customer_email: order.student_email || undefined,
      customer_phone: phone,
    },
    order_meta: { return_url: returnUrl, payment_methods: PAYMENT_METHODS },
    order_expiry_time: orderExpiry(order.expires_at, now),
    order_note: String(order.series_title ?? "").slice(0, 200) || undefined,
    order_tags: { payment_id: String(order.payment_id ?? ""), order_code: String(order.order_code ?? "") },
  };
  if (notifyUrl) body.order_meta.notify_url = notifyUrl;
  return body;
}

// Where Cashfree sends the student back. {order_id} is filled in by Cashfree.
export function returnUrlFor(siteUrl) {
  return `${String(siteUrl ?? "").replace(/\/+$/, "")}/student/payment/return?order={order_id}`;
}

// The site the request came from, if it may be used for the return URL:
// SITE_URL wins; else the request's Origin when it is in ALLOWED_ORIGINS
// (or, with no allow-list, any https origin and http://localhost for dev).
export function siteUrlFor(origin, { siteUrl, allowedOrigins } = {}) {
  if (siteUrl) return String(siteUrl).replace(/\/+$/, "");
  const o = String(origin ?? "");
  const list = String(allowedOrigins ?? "").split(",").map((x) => x.trim()).filter(Boolean);
  if (list.length) return list.includes(o) ? o : list[0];
  if (/^https:\/\/[^/]+$/.test(o) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(o)) return o;
  return null;
}

function bytesToBase64(bytes) {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

function timingSafeEqual(a, b) {
  const x = new TextEncoder().encode(String(a));
  const y = new TextEncoder().encode(String(b));
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i += 1) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

// x-webhook-signature = base64(HMAC-SHA256(x-webhook-timestamp + raw body, client secret)).
export async function cashfreeSignature(timestamp, rawBody, secret) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${timestamp}${rawBody}`));
  return bytesToBase64(new Uint8Array(mac));
}

// maxAgeSeconds: refuse replays of old deliveries (Cashfree retries for ~24h,
// each retry has a new timestamp). 0 = don't check.
export async function verifyCashfreeSignature({ rawBody, timestamp, signature, secret, nowMs = Date.now(), maxAgeSeconds = 0 }) {
  if (!secret || !signature || !timestamp) return false;
  if (maxAgeSeconds > 0) {
    const ts = Number(timestamp);
    const ms = ts > 1e12 ? ts : ts * 1000;
    if (!Number.isFinite(ms) || Math.abs(nowMs - ms) > maxAgeSeconds * 1000) return false;
  }
  const expected = await cashfreeSignature(timestamp, rawBody, secret);
  return timingSafeEqual(expected, signature);
}

// JSON.parse for Cashfree bodies. Cashfree ids (cf_payment_id, cf_refund_id,
// ...) are 19-digit integers; webhooks send some as bare numbers, and
// JSON.parse rounds anything past 2^53 (1487486760451793408 -> ...793400).
// The rounded id then differs from the exact one the API returns as a string,
// which made one payment look like a double charge (sandbox, 18 Dec 2026).
// This quotes every bare integer of 16+ digits outside strings, then parses.
export function parseCashfreeJson(text) {
  const s = String(text ?? "");
  let out = "";
  let i = 0;
  let inString = false;
  while (i < s.length) {
    const c = s[i];
    if (inString) {
      out += c;
      if (c === "\\") { out += s[i + 1] ?? ""; i += 2; continue; }
      if (c === "\"") inString = false;
      i += 1;
      continue;
    }
    if (c === "\"") { inString = true; out += c; i += 1; continue; }
    if (c === "-" || (c >= "0" && c <= "9")) {
      let j = i + 1;
      while (j < s.length && /[0-9.eE+-]/.test(s[j])) j += 1;
      const token = s.slice(i, j);
      out += /^-?\d{16,}$/.test(token) ? `"${token}"` : token;
      i = j;
      continue;
    }
    out += c;
    i += 1;
  }
  return JSON.parse(out);
}

// One webhook payload -> what to do.
//   {kind: 'payment', outcome: 'success' | 'failed' | 'dropped' | 'other', orderId, paymentId, amountPaise, method, message, eventId, type}
//   {kind: 'refund', outcome: 'success' | 'cancelled' | 'pending', orderId, refundId, cfRefundId, amountPaise, message, eventId, type}
//   {kind: 'ignore', type}
export function interpretCashfreeWebhook(event) {
  const type = String(event?.type ?? "");
  const data = event?.data ?? {};
  if (type.startsWith("PAYMENT_")) {
    const payment = data.payment ?? {};
    const orderId = data.order?.order_id ?? null;
    const paymentId = payment.cf_payment_id != null ? String(payment.cf_payment_id) : null;
    const status = String(payment.payment_status ?? "").toUpperCase();
    const outcome = type === "PAYMENT_SUCCESS_WEBHOOK" && status === "SUCCESS" ? "success"
      : type === "PAYMENT_FAILED_WEBHOOK" || status === "FAILED" ? "failed"
      : type === "PAYMENT_USER_DROPPED_WEBHOOK" || status === "USER_DROPPED" ? "dropped" : "other";
    if (!orderId) return { kind: "ignore", type };
    return {
      kind: "payment", type, outcome, orderId, paymentId,
      amountPaise: toPaise(payment.payment_amount ?? data.order?.order_amount),
      method: methodFromGroup(payment.payment_group),
      message: payment.payment_message || data.error_details?.error_description || null,
      eventId: `${type}:${paymentId ?? orderId}:${status || "NA"}`,
    };
  }
  if (type.startsWith("REFUND_")) {
    const refund = data.refund ?? {};
    const status = String(refund.refund_status ?? "").toUpperCase();
    const outcome = status === "SUCCESS" ? "success" : status === "CANCELLED" ? "cancelled" : "pending";
    return {
      kind: "refund", type, outcome, orderId: refund.order_id ?? null,
      refundId: refund.refund_id ?? null, cfRefundId: refund.cf_refund_id != null ? String(refund.cf_refund_id) : null,
      amountPaise: toPaise(refund.refund_amount), message: refund.status_description || null,
      eventId: `${type}:${refund.cf_refund_id ?? refund.refund_id ?? "NA"}:${status || "NA"}`,
    };
  }
  return { kind: "ignore", type };
}

// Our refund code from a Cashfree refund_id ("RFD-100003" or a retry "RFD-100003-k2x9"); null for refunds made elsewhere.
export function refundCodeFrom(refundId) {
  const m = /^(RFD-\d+)(?:-[a-z0-9]+)?$/i.exec(String(refundId ?? ""));
  return m ? m[1].toUpperCase() : null;
}

// The newest attempt of an order (GET /orders/{id}/payments) -> what it means for us.
//   {state: 'paid', payment} | {state: 'failed', payment} | {state: 'pending'} | {state: 'none'}
export function latestPaymentState(payments) {
  const list = Array.isArray(payments) ? payments : [];
  const success = list.find((p) => String(p?.payment_status).toUpperCase() === "SUCCESS");
  if (success) return { state: "paid", payment: success };
  if (!list.length) return { state: "none" };
  const newest = [...list].sort((a, b) => Date.parse(b?.payment_time ?? 0) - Date.parse(a?.payment_time ?? 0))[0];
  const status = String(newest?.payment_status ?? "").toUpperCase();
  if (["FAILED", "USER_DROPPED", "CANCELLED", "VOID"].includes(status)) return { state: "failed", payment: newest };
  return { state: "pending" };
}
