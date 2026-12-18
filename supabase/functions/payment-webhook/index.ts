// Cashfree webhooks (Developers > Webhooks, version 2023-08-01; also sent to
// each order's notify_url). verify_jwt = false: Cashfree signs every delivery
// with the client secret: x-webhook-signature = base64(HMAC-SHA256(
// x-webhook-timestamp + raw body)). Unsigned or stale deliveries get 401.
//
// PAYMENT_SUCCESS_WEBHOOK       -> adm_pay_capture (paid + enrolment, or an
//                                  auto-approved refund for a duplicate /
//                                  double charge / wrong amount, sent at once)
// PAYMENT_FAILED_WEBHOOK,
// PAYMENT_USER_DROPPED_WEBHOOK  -> adm_fail_payment (the student can retry)
// REFUND_STATUS_WEBHOOK         -> adm_record_refund_outcome for our RFD- refunds;
//                                  a SUCCESS refund made on the Cashfree
//                                  dashboard -> mark_payment_refunded
// Every delivery is deduplicated with adm_record_webhook_event. Business
// errors (unknown order, refused state change) answer 200 so Cashfree stops
// retrying; they stay in payment_events for admins. Other errors answer 500.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { json, options } from "../_shared/auth.ts";
import { GATEWAY, interpretCashfreeWebhook, parseCashfreeJson, refundCodeFrom, verifyCashfreeSignature } from "../_shared/cashfree.js";
import { sendAutoRefund } from "../_shared/cashfreeApi.ts";

const BUSINESS = new Set(["P0002", "UL409", "UL422", "22023"]);

Deno.serve(async (req) => {
  const preflight = options(req); if (preflight) return preflight;
  if (req.method !== "POST") return json({ error: "Use POST" }, 405);

  const rawBody = await req.text();
  const valid = await verifyCashfreeSignature({
    rawBody, timestamp: req.headers.get("x-webhook-timestamp"), signature: req.headers.get("x-webhook-signature"),
    secret: Deno.env.get("CASHFREE_CLIENT_SECRET"), maxAgeSeconds: 24 * 60 * 60,
  });
  if (!valid) return json({ error: "Invalid signature" }, 401);

  let event: unknown;
  try { event = parseCashfreeJson(rawBody); } catch { return json({ error: "Bad JSON" }, 400); }
  const action = interpretCashfreeWebhook(event);
  if (action.kind === "ignore") return json({ received: true, ignored: action.type || "unknown" });

  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const call = async (name: string, args: Record<string, unknown>) => {
    const { data, error } = await admin.rpc(name, args);
    if (error) throw Object.assign(new Error(error.message), { code: error.code });
    return data;
  };

  try {
    const seen = await call("adm_record_webhook_event", { p_gateway: GATEWAY, p_event_id: action.eventId, p_type: action.type, p_payload: event });
    if (!seen.is_new && seen.processed_at) return json({ received: true, duplicate: true });

    if (action.kind === "payment") {
      if (action.outcome === "success") {
        const result = await call("adm_pay_capture", {
          p_gateway: GATEWAY, p_order_id: action.orderId, p_gateway_payment_id: action.paymentId,
          p_method: action.method, p_amount_paise: action.amountPaise, p_event_id: action.eventId,
        });
        await sendAutoRefund(admin, result);
        return json({ received: true, status: result.status, auto_refund: result.auto_refund_case ?? null });
      }
      if (action.outcome === "failed" || action.outcome === "dropped") {
        const result = await call("adm_fail_payment", {
          p_gateway: GATEWAY, p_order_id: action.orderId,
          p_reason: action.outcome === "dropped" ? "Payment not completed" : (action.message ?? "Payment failed"), p_event_id: action.eventId,
        });
        return json({ received: true, status: result.status });
      }
      return json({ received: true, ignored: "payment status" });
    }

    // refunds
    if (action.outcome === "pending") return json({ received: true, pending: true });
    const code = refundCodeFrom(action.refundId);
    if (code) {
      const job = await call("adm_pay_refund_job", { p_refund_id: null, p_code: code });
      if (!job) return json({ received: true, ignored: "unknown refund" });
      const result = await call("adm_record_refund_outcome", {
        p_refund_id: job.refund_id, p_ok: action.outcome === "success", p_gateway_refund_id: action.cfRefundId,
        p_error: action.outcome === "success" ? null : (action.message ?? "Refund cancelled"),
      });
      return json({ received: true, refund: result.gateway_status });
    }
    if (action.outcome === "success" && action.orderId) {
      // A refund made on the Cashfree dashboard: record it so reports match.
      const ref = await call("adm_pay_order_ref", { p_order_code: null, p_gateway: GATEWAY, p_gateway_order_id: action.orderId });
      if (!ref) return json({ received: true, ignored: "unknown order" });
      await call("mark_payment_refunded", { p_payment_id: ref.payment_id, p_amount: action.amountPaise / 100, p_reason: `Cashfree refund ${action.refundId ?? ""}`.trim() });
      return json({ received: true, refund: "recorded" });
    }
    return json({ received: true });
  } catch (error) {
    const e = error as { code?: string; message?: string };
    console.error("payment-webhook", action.type, e.code, e.message);
    if (e.code && BUSINESS.has(e.code)) return json({ received: true, error: e.message }, 200);
    return json({ error: "Webhook processing failed" }, 500);
  }
});
