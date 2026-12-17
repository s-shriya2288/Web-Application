// Student payments on Cashfree. Prices and order status always come from the
// server (student_validate_coupon / student_get_order and the cashfree-checkout
// Edge Function); nothing here computes an amount. The Cashfree JS SDK only
// opens Cashfree's hosted checkout with the payment_session_id the function
// returns; card / UPI / bank details never reach our pages.
// Contract: docs/PAYMENTS_CORE_CONTRACT.md (section "Cashfree").
import { callRpc } from "./studentRpc";
import { invokeFunction } from "../../../services/edgeFunctions";

export const CASHFREE_SDK_URL = "https://sdk.cashfree.com/js/v3/cashfree.js";

// UPI, cards and netbanking (the methods enabled on every order).
export const PAYMENT_METHODS_LABEL = "UPI, debit / credit cards and netbanking";

export const REFUND_REASONS = [
  { value: "duplicate_charge", label: "I was charged twice", always: true },
  { value: "technical_issue", label: "Payment or technical problem", always: true },
  { value: "accidental_purchase", label: "I bought it by mistake", always: false },
  { value: "not_as_described", label: "Not what was described", always: false },
  { value: "other", label: "Something else", always: false },
];

export const ORDER_STATUS = {
  pending: { label: "Awaiting payment", tone: "warning" },
  created: { label: "Awaiting payment", tone: "warning" },
  paid: { label: "Paid", tone: "success" },
  failed: { label: "Failed", tone: "danger" },
  expired: { label: "Expired", tone: "neutral" },
  partially_refunded: { label: "Partly refunded", tone: "neutral" },
  refunded: { label: "Refunded", tone: "neutral" },
};

export function rupees(value) {
  const n = Number(value ?? 0);
  return `₹${n.toLocaleString("en-IN", { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;
}

// Mirrors _shared/cashfree.js normalizeIndianPhone (the server checks again).
export function normalizePhone(value) {
  let digits = String(value ?? "").replace(/\D/g, "");
  if (digits.length === 12 && digits.startsWith("91")) digits = digits.slice(2);
  if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
  return /^[6-9]\d{9}$/.test(digits) ? digits : null;
}

// What a refund request may ask for, given the order's refund_block:
// the always-allowed reasons stay open after the refund window or a test attempt.
export function refundReasonsFor(order) {
  if (!order) return [];
  const block = order.refund_block;
  if (!["paid", "partially_refunded"].includes(order.status)) return [];
  if (block === "already_requested") return [];
  if (!block) return REFUND_REASONS;
  if (block === "window_passed" || block === "attempted" || block === "not_paid") return REFUND_REASONS.filter((r) => r.always);
  return [];
}

let sdkPromise = null;
export function loadCashfree(doc = typeof document === "undefined" ? null : document) {
  if (typeof window !== "undefined" && window.Cashfree) return Promise.resolve(window.Cashfree);
  if (!doc) return Promise.reject(new Error("Payments need a browser."));
  if (!sdkPromise) {
    sdkPromise = new Promise((resolve, reject) => {
      const script = doc.createElement("script");
      script.src = CASHFREE_SDK_URL;
      script.async = true;
      script.onload = () => (window.Cashfree ? resolve(window.Cashfree) : reject(new Error("Couldn't load the payment page.")));
      script.onerror = () => { sdkPromise = null; reject(new Error("Couldn't load the payment page. Check your connection and try again.")); };
      doc.head.appendChild(script);
    });
  }
  return sdkPromise;
}

export const paymentsApi = {
  // -> {base_inr, discount_inr, gst_inr, total_inr, gst_percent, gst_inclusive, currency, valid, reason, coupon_code, ...}
  quote: (seriesId, code) => callRpc("student_validate_coupon", { p_series_id: seriesId, p_code: code || null }),
  myOrders: (page = 1, size = 20) => callRpc("student_my_orders", { p_page: page, p_size: size }),
  getOrder: (orderCode) => callRpc("student_get_order", { p_order_code: orderCode }),
  requestRefund: (paymentId, reasonCode, reasonText) =>
    callRpc("student_request_refund", { p_payment_id: paymentId, p_reason_code: reasonCode, p_reason_text: reasonText || null }),
  // -> {order_code, payment_session_id, mode, order}
  startCheckout: ({ seriesId, coupon, phone }) =>
    invokeFunction("cashfree-checkout", { action: "create", seriesId, coupon: coupon || null, phone: phone || null }),
  // -> {order, state: paid | failed | pending | expired | refunded}
  verify: (orderCode) => invokeFunction("cashfree-checkout", { action: "verify", orderCode }),
  // An auto-approved refund of the student's own order: send it to Cashfree now.
  sendRefund: (refundId) => invokeFunction("process-refund", { refundId }),
};

// Opens Cashfree's hosted checkout in this tab; Cashfree sends the student
// back to /student/payment/return?order=ORD-... when they finish.
export async function openCashfreeCheckout({ paymentSessionId, mode }, load = loadCashfree) {
  const Cashfree = await load();
  const cashfree = Cashfree({ mode: mode === "production" ? "production" : "sandbox" });
  return cashfree.checkout({ paymentSessionId, redirectTarget: "_self" });
}
