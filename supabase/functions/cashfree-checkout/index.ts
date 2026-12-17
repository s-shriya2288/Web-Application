// Student checkout on Cashfree (hosted checkout; card / UPI / bank details
// never touch our site). verify_jwt = true; the caller is the student.
//
// POST {action: 'create', seriesId, coupon?, phone?}
//   adm_create_pending_payment (reuses an open order for the same series and
//   coupon) -> Cashfree POST /orders (order_id = our ORD- code) ->
//   adm_attach_gateway_order. -> {order_code, payment_session_id, mode, order}
//   Errors: {error, code}: phone_required, already_owned, series_free,
//   coupon (UL400 + hint), account_blocked, access_revoked, not_found.
// POST {action: 'verify', orderCode}
//   After Cashfree sends the student back (or while waiting). Reads the
//   order's attempts from Cashfree and records the outcome the same way the
//   webhook does (adm_pay_capture / adm_fail_payment), so access is granted
//   even if the webhook is late. -> {order: student_get_order, state}
//   state: paid | failed | pending | expired | refunded
import { clients, fail, json, options, requireUser } from "../_shared/auth.ts";
import { GATEWAY, buildOrderBody, latestPaymentState, methodFromGroup, normalizeIndianPhone, returnUrlFor, siteUrlFor, toPaise } from "../_shared/cashfree.js";
import { CashfreeError, cashfree, cashfreeMode, sendAutoRefund } from "../_shared/cashfreeApi.ts";

const CODES: Record<string, string> = {
  already_owned: "already_owned", series_free: "series_free", account_blocked: "account_blocked", access_revoked: "access_revoked",
};

function errorOut(error: unknown) {
  const e = error as { message?: string; code?: string; hint?: string; status?: number };
  if (e?.code === "UL400") return json({ error: e.message, code: "coupon", reason: e.hint ?? null }, 400);
  if (e?.code === "UL409" || e?.code === "42501") {
    const code = CODES[e.hint ?? ""] ?? "conflict";
    return json({ error: e.message, code }, e.code === "42501" ? 403 : 409);
  }
  if (e?.code === "P0002") return json({ error: e.message ?? "Not found", code: "not_found" }, 404);
  if (error instanceof CashfreeError) {
    console.error("cashfree", error.status, error.code, error.message);
    return json({ error: "The payment gateway didn't accept the order. Please try again in a minute.", code: "gateway" }, 502);
  }
  return fail(error);
}

Deno.serve(async (req) => {
  const preflight = options(req); if (preflight) return preflight;
  if (req.method !== "POST") return json({ error: "Use POST" }, 405);
  try {
    const { userClient, admin } = clients(req);
    const user = await requireUser(req, userClient);
    const body = await req.json().catch(() => ({}));

    if (body.action === "create") {
      const seriesId = String(body.seriesId ?? "");
      if (!/^[0-9a-f-]{36}$/i.test(seriesId)) return json({ error: "seriesId is required", code: "bad_request" }, 400);
      const { data: profile } = await admin.from("profiles").select("phone").eq("id", user.id).maybeSingle();
      const phone = normalizeIndianPhone(body.phone) ?? normalizeIndianPhone(profile?.phone);
      if (!phone) return json({ error: "Enter a 10-digit mobile number for the payment.", code: "phone_required", field: "phone" }, 400);
      const site = siteUrlFor(req.headers.get("Origin"), { siteUrl: Deno.env.get("SITE_URL"), allowedOrigins: Deno.env.get("ALLOWED_ORIGINS") });
      if (!site) return json({ error: "Open the checkout from the website.", code: "bad_origin" }, 400);

      const { data: order, error } = await admin.rpc("adm_create_pending_payment", {
        p_user: user.id, p_series: seriesId, p_coupon: body.coupon ? String(body.coupon).slice(0, 40) : null,
      });
      if (error) return errorOut(error);

      if (order.gateway_order_id) {
        // Reused order already on Cashfree: hand back its session while it is open.
        const cfOrder = await cashfree.getOrder(order.gateway_order_id);
        if (String(cfOrder.order_status).toUpperCase() === "ACTIVE") {
          return json({ order_code: order.order_code, payment_session_id: cfOrder.payment_session_id, mode: cashfreeMode(), order });
        }
        return json({ error: "This order can't be paid any more. Please start the checkout again in a minute.", code: "order_closed", order_code: order.order_code }, 409);
      }

      const cfOrder = await cashfree.createOrder(buildOrderBody(order, {
        phone, returnUrl: returnUrlFor(site), notifyUrl: `${Deno.env.get("SUPABASE_URL")}/functions/v1/payment-webhook`,
      }), order.payment_id);
      const { error: attachError } = await admin.rpc("adm_attach_gateway_order", {
        p_payment_id: order.payment_id, p_gateway: GATEWAY, p_order_id: cfOrder.order_id ?? order.order_code,
      });
      if (attachError) return errorOut(attachError);
      return json({ order_code: order.order_code, payment_session_id: cfOrder.payment_session_id, mode: cashfreeMode(), order });
    }

    if (body.action === "verify") {
      const orderCode = String(body.orderCode ?? "").trim().toUpperCase();
      if (!/^ORD-\d+$/.test(orderCode)) return json({ error: "orderCode is required", code: "bad_request" }, 400);
      const { data: ref, error: refError } = await admin.rpc("adm_pay_order_ref", { p_order_code: orderCode, p_gateway: null, p_gateway_order_id: null });
      if (refError) return errorOut(refError);
      // Another student's order is "not found", as in student_get_order.
      if (!ref || ref.user_id !== user.id) return json({ error: "Order not found.", code: "not_found" }, 404);

      if (ref.gateway === GATEWAY && ref.gateway_order_id && ["created", "pending", "failed", "expired"].includes(ref.status)) {
        const attempts = await cashfree.getPayments(ref.gateway_order_id);
        const latest = latestPaymentState(attempts);
        if (latest.state === "paid") {
          const p = latest.payment;
          const { data: captured, error: capError } = await admin.rpc("adm_pay_capture", {
            p_gateway: GATEWAY, p_order_id: ref.gateway_order_id, p_gateway_payment_id: String(p.cf_payment_id),
            p_method: methodFromGroup(p.payment_group), p_amount_paise: toPaise(p.payment_amount), p_event_id: null,
          });
          if (capError) return errorOut(capError);
          await sendAutoRefund(admin, captured);
        } else if (latest.state === "failed" && ["created", "pending"].includes(ref.status)) {
          await admin.rpc("adm_fail_payment", {
            p_gateway: GATEWAY, p_order_id: ref.gateway_order_id,
            p_reason: latest.payment?.payment_message || latest.payment?.error_details?.error_description || "Payment failed", p_event_id: null,
          });
        }
      }

      const { data: mine, error: orderError } = await userClient.rpc("student_get_order", { p_order_code: orderCode });
      if (orderError) return errorOut(orderError);
      const s = mine?.status;
      const state = s === "paid" || s === "partially_refunded" ? "paid" : s === "refunded" ? "refunded"
        : s === "failed" ? "failed" : s === "expired" ? "expired" : "pending";
      return json({ order: mine, state });
    }

    return json({ error: "Unknown action", code: "bad_request" }, 400);
  } catch (error) {
    return errorOut(error);
  }
});
