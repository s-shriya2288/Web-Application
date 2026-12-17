// Sends an approved refund to Cashfree and records the answer
// (adm_record_refund_outcome). verify_jwt = true.
// POST {refundId}
//   * an admin: any approved refund (after approve_refund, or Retry after a
//     gateway failure);
//   * a student: only their own auto-approved refund (the always-allowed
//     cases, e.g. a duplicate payment), right after student_request_refund.
// -> {refund_id, code, gateway_status: processed | pending | failed, message?}
// pending: Cashfree accepted it; REFUND_STATUS_WEBHOOK finishes it.
import { clients, fail, json, options, requireUser } from "../_shared/auth.ts";
import { processRefund } from "../_shared/cashfreeApi.ts";

Deno.serve(async (req) => {
  const preflight = options(req); if (preflight) return preflight;
  if (req.method !== "POST") return json({ error: "Use POST" }, 405);
  try {
    const { userClient, admin } = clients(req);
    const user = await requireUser(req, userClient);
    const { refundId } = await req.json().catch(() => ({}));
    if (!/^[0-9a-f-]{36}$/i.test(String(refundId ?? ""))) throw new Error("refundId is required");

    const { data: isAdmin } = await userClient.rpc("adm_is_platform_admin");
    if (isAdmin !== true) {
      const { data: job, error } = await admin.rpc("adm_pay_refund_job", { p_refund_id: refundId, p_code: null });
      if (error) throw new Error(error.message);
      if (!job || job.user_id !== user.id || !job.auto_approved) return json({ error: "Admins only" }, 403);
    }
    return json(await processRefund(admin, refundId));
  } catch (error) {
    return fail(error);
  }
});
