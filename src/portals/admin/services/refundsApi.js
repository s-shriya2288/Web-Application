import { callRpc, listResult } from "./adminApi";
import { invokeFunction } from "../../../services/edgeFunctions";
// approve_refund only approves (20261206090300): no money or access changes.
// process() then asks the process-refund Edge Function to send it to Cashfree
// (20261217090000); Cashfree's refund webhook finishes a pending one. Until it
// is processed the request shows "Awaiting gateway" (Retry calls process again).
// policyRefund: the lead's always-allowed cases (duplicate payment, gateway
// error, double charge, wrong enrolment by a platform error), approved at once.
// Contract: docs/PAYMENTS_CORE_CONTRACT.md.
export const refundsApi = {
  pending: async (page = 1, size = 20) => listResult(await callRpc("list_pending_refunds", { p_page: page, p_size: size })),
  history: async (f = {}) => listResult(await callRpc("list_refund_history", { p_status: f.status && f.status !== "all" ? f.status : null, p_from: f.from || null, p_to: f.to || null, p_page: f.page || 1, p_size: f.size || 10 })),
  stats: () => callRpc("get_refund_stats"),
  export: (f = {}) => callRpc("export_refunds", { p_status: f.status && f.status !== "all" ? f.status : null, p_from: f.from || null, p_to: f.to || null }),
  request: (paymentId, reasonCode, reasonText, amount) => callRpc("request_refund", { p_payment_id: paymentId, p_reason_code: reasonCode, p_reason_text: reasonText || null, p_amount: amount ?? null }),
  approve: (id, note) => callRpc("approve_refund", { p_id: id, p_note: note || null }),
  reject: (id, note) => callRpc("reject_refund", { p_id: id, p_note: note }),
  // -> {refund_id, code, gateway_status: processed | pending | failed, message?}
  process: (id) => invokeFunction("process-refund", { refundId: id }),
  policyRefund: (paymentId, category, note) => callRpc("adm_refund_policy", { p_payment_id: paymentId, p_category: category, p_note: note }),
  logExport: (filters, rows) => callRpc("log_export", { p_page: "payment-oversight", p_filters: filters || {}, p_rows: rows }),
};
