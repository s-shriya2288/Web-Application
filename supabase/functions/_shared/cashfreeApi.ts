// Cashfree PG REST calls and the refund step shared by cashfree-checkout,
// payment-webhook and process-refund. Secrets: CASHFREE_CLIENT_ID,
// CASHFREE_CLIENT_SECRET, CASHFREE_ENV (sandbox | production). They are read
// here only; nothing is ever returned to the browser except the order's
// payment_session_id.
import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { CASHFREE_API_VERSION, GATEWAY, cashfreeBaseUrl, parseCashfreeJson, toRupees } from "./cashfree.js";

export class CashfreeError extends Error {
  status: number;
  code: string | null;
  constructor(message: string, status: number, code: string | null) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function cashfreeMode() {
  return String(Deno.env.get("CASHFREE_ENV") ?? "sandbox").toLowerCase() === "production" ? "production" : "sandbox";
}

export async function cf(path: string, init: { method?: string; body?: unknown; idempotencyKey?: string } = {}) {
  const id = Deno.env.get("CASHFREE_CLIENT_ID");
  const secret = Deno.env.get("CASHFREE_CLIENT_SECRET");
  if (!id || !secret) throw new Error("Payments are not set up yet (Cashfree keys missing).");
  const headers: Record<string, string> = {
    "x-client-id": id, "x-client-secret": secret, "x-api-version": CASHFREE_API_VERSION,
    "Content-Type": "application/json", Accept: "application/json",
  };
  if (init.idempotencyKey) headers["x-idempotency-key"] = init.idempotencyKey;
  const res = await fetch(`${cashfreeBaseUrl(cashfreeMode())}${path}`, {
    method: init.method ?? "GET", headers, body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  // Keeps 19-digit ids exact (see parseCashfreeJson).
  const data = await res.text().then(parseCashfreeJson).catch(() => ({}));
  if (!res.ok) throw new CashfreeError(data?.message || `Cashfree returned ${res.status}`, res.status, data?.code ?? data?.type ?? null);
  return data;
}

export const cashfree = {
  createOrder: (body: unknown, key: string) => cf("/orders", { method: "POST", body, idempotencyKey: key }),
  getOrder: (orderId: string) => cf(`/orders/${encodeURIComponent(orderId)}`),
  getPayments: (orderId: string) => cf(`/orders/${encodeURIComponent(orderId)}/payments`),
  createRefund: (orderId: string, body: unknown) => cf(`/orders/${encodeURIComponent(orderId)}/refunds`, { method: "POST", body }),
  getRefund: (orderId: string, refundId: string) => cf(`/orders/${encodeURIComponent(orderId)}/refunds/${encodeURIComponent(refundId)}`),
};

async function rpc(admin: SupabaseClient, name: string, args: Record<string, unknown>) {
  const { data, error } = await admin.rpc(name, args);
  if (error) throw Object.assign(new Error(error.message), { code: error.code, hint: error.hint });
  return data;
}

// Send one approved refund to Cashfree and record the answer.
// -> {refund_id, code, gateway_status: 'processed' | 'pending' | 'failed', message?}
// Safe to call again: an earlier Cashfree refund for the same code is looked
// up first; a cancelled one is sent again under a new refund_id (code-<suffix>).
export async function processRefund(admin: SupabaseClient, refundId: string) {
  const job = await rpc(admin, "adm_pay_refund_job", { p_refund_id: refundId, p_code: null });
  if (!job) throw new Error("Refund request not found.");
  if (job.status !== "approved") throw new Error(`This refund is ${job.status}, not approved.`);
  if (job.gateway_status === "processed") return { refund_id: job.refund_id, code: job.code, gateway_status: "processed" };
  if (job.gateway !== GATEWAY || !job.gateway_order_id) {
    throw new Error("This payment wasn't made through Cashfree; refund it on the gateway it used.");
  }

  const record = (ok: boolean, gatewayRefundId: string | null, error: string | null) =>
    rpc(admin, "adm_record_refund_outcome", { p_refund_id: job.refund_id, p_ok: ok, p_gateway_refund_id: gatewayRefundId, p_error: error });

  let refundIdToUse = job.code as string;
  try {
    const existing = await cashfree.getRefund(job.gateway_order_id, job.code);
    const status = String(existing?.refund_status ?? "").toUpperCase();
    if (status === "SUCCESS") {
      await record(true, existing.cf_refund_id != null ? String(existing.cf_refund_id) : null, null);
      return { refund_id: job.refund_id, code: job.code, gateway_status: "processed" };
    }
    if (status === "PENDING" || status === "ONHOLD") return { refund_id: job.refund_id, code: job.code, gateway_status: "pending" };
    if (status === "CANCELLED") refundIdToUse = `${job.code}-${Date.now().toString(36)}`;
  } catch (e) {
    if (!(e instanceof CashfreeError) || e.status !== 404) throw e;
  }

  try {
    const res = await cashfree.createRefund(job.gateway_order_id, {
      refund_id: refundIdToUse,
      refund_amount: toRupees(job.amount_paise),
      refund_note: `${job.code}${job.refund_category ? ` ${job.refund_category}` : ""}`.slice(0, 100),
      refund_speed: "STANDARD",
    });
    const status = String(res?.refund_status ?? "").toUpperCase();
    if (status === "SUCCESS") {
      await record(true, res.cf_refund_id != null ? String(res.cf_refund_id) : null, null);
      return { refund_id: job.refund_id, code: job.code, gateway_status: "processed" };
    }
    if (status === "CANCELLED") {
      await record(false, res.cf_refund_id != null ? String(res.cf_refund_id) : null, res.status_description || "Refund cancelled by Cashfree");
      return { refund_id: job.refund_id, code: job.code, gateway_status: "failed", message: res.status_description || "Refund cancelled" };
    }
    // PENDING / ONHOLD: the REFUND_STATUS_WEBHOOK finishes it.
    return { refund_id: job.refund_id, code: job.code, gateway_status: "pending" };
  } catch (e) {
    if (!(e instanceof CashfreeError)) throw e;
    await record(false, null, e.message);
    return { refund_id: job.refund_id, code: job.code, gateway_status: "failed", message: e.message };
  }
}

// After adm_pay_capture: send any auto-approved refund straight away (best
// effort; a failure stays visible to admins as "gateway failed", with Retry).
export async function sendAutoRefund(admin: SupabaseClient, captureResult: { refund?: { refund_id?: string } | null }) {
  const id = captureResult?.refund?.refund_id;
  if (!id) return null;
  try {
    return await processRefund(admin, id);
  } catch (e) {
    console.error("auto refund not sent", id, e instanceof Error ? e.message : e);
    return null;
  }
}
