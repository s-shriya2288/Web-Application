// /student/orders: the student's payments (student_my_orders) with the
// refund status, and "Request a refund". "I was charged twice" and "Payment or
// technical problem" are always allowed (no refund window, even after a test
// was started). A duplicate the server can see is approved at once and sent
// to Cashfree straight away (process-refund); other requests wait for an admin.
import { useState } from "react";
import { Link } from "react-router-dom";
import Button from "../../../components/ui/Button";
import StatusBadge from "../../../components/ui/StatusBadge";
import { EmptyPanel, ErrorState, LoadingState } from "../components/PageState";
import { useStudentData } from "../hooks/useStudentData";
import { ORDER_STATUS, paymentsApi, refundReasonsFor, rupees } from "../services/paymentsApi";

const WIDE = "mx-auto w-full max-w-4xl space-y-6 px-4 py-4 sm:space-y-8 sm:px-6 sm:py-6 lg:px-8";
const SURFACE = "rounded-2xl bg-white ring-1 ring-(--lp-line) shadow-[0_1px_2px_rgb(15_17_21/0.04)]";
const METHOD = { upi: "UPI", card: "Card", netbanking: "Netbanking", wallet: "Wallet", other: "Other" };
const REFUND_STATUS = {
  pending: "Refund requested, waiting for review",
  approved: "Refund approved",
  rejected: "Refund declined",
  cancelled: "Refund request cancelled",
};

function when(iso) {
  return iso ? new Date(iso).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "";
}

function refundLine(refund) {
  if (!refund) return null;
  if (refund.status === "approved") {
    if (refund.gateway_status === "processed") return `Refunded ${rupees(refund.amount_inr)} (${refund.code})`;
    if (refund.gateway_status === "failed") return `Refund ${refund.code} approved; sending it failed, our team will retry`;
    return `Refund of ${rupees(refund.amount_inr)} approved (${refund.code}); it reaches you in 5-7 working days`;
  }
  return `${REFUND_STATUS[refund.status] ?? refund.status} (${refund.code})${refund.status === "rejected" && refund.note ? `: ${refund.note}` : ""}`;
}

function RefundForm({ order, api, onDone, onCancel }) {
  const reasons = refundReasonsFor(order);
  const [reason, setReason] = useState(reasons[0]?.value ?? "");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const res = await api.requestRefund(order.id, reason, text.trim());
      let message = `Refund requested (${res.code}). We'll let you know when it's reviewed.`;
      if (res.auto_approved) {
        message = `Refund ${res.code} approved automatically.`;
        try {
          await api.sendRefund(res.id);
          message += " It reaches you in 5-7 working days.";
        } catch {
          message += " Our team will send it to your bank shortly.";
        }
      }
      onDone(message);
    } catch (err) {
      setError(err?.message || "Couldn't request the refund.");
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="mt-4 space-y-3 rounded-xl bg-(--lp-grey)/60 p-4" aria-label={`Refund for ${order.order_code}`}>
      <fieldset>
        <legend className="mb-2 text-sm font-semibold text-(--lp-ink)">Why do you want a refund?</legend>
        <div className="space-y-1.5">
          {reasons.map((r) => (
            <label key={r.value} className="flex items-center gap-2 text-sm text-(--lp-ink)">
              <input type="radio" name={`reason-${order.id}`} value={r.value} checked={reason === r.value} onChange={() => setReason(r.value)} />
              {r.label}
            </label>
          ))}
        </div>
      </fieldset>
      <label className="block text-sm text-(--lp-ink)">
        <span className="mb-1 block font-semibold">Details (optional)</span>
        <textarea className="w-full rounded-xl border border-(--lp-line) bg-white px-3 py-2 text-sm" rows={3} maxLength={1000}
          value={text} onChange={(e) => setText(e.target.value)} />
      </label>
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" fullWidth={false} disabled={busy || !reason}>{busy ? "Sending…" : "Request refund"}</Button>
        <Button type="button" size="sm" variant="secondary" fullWidth={false} onClick={onCancel} disabled={busy}>Cancel</Button>
      </div>
    </form>
  );
}

export default function MyOrders({ api = paymentsApi }) {
  const [openId, setOpenId] = useState(null);
  const [notice, setNotice] = useState("");
  const { data, error, loading, reload } = useStudentData(() => api.myOrders(1, 50), "orders");

  if (loading && !data) return <div className={WIDE}><LoadingState label="Loading your payments" /></div>;
  if (error) return <div className={WIDE}><ErrorState error={error} onRetry={reload} title="Couldn't load your payments" /></div>;
  const items = data?.items ?? [];
  // A failed order for a series the student already bought on another order needs no "Try again".
  const owned = new Set(items.filter((o) => ["paid", "partially_refunded"].includes(o.status)).map((o) => o.series_id));

  return (
    <div className={`${WIDE} pb-12`}>
      <header className={`${SURFACE} p-5 sm:p-8`}>
        <p className="text-xs font-semibold uppercase tracking-[0.14em] text-(--lp-muted)">Account</p>
        <h1 className="mt-2 font-display text-[1.75rem] font-semibold leading-tight tracking-tight text-(--lp-ink) sm:text-[2.25rem]">Payments</h1>
        <p className="mt-2 text-sm text-(--lp-muted)">Your test series orders and refunds.</p>
      </header>
      {notice && <p role="status" className="rounded-xl bg-success/10 px-4 py-3 text-sm text-text">{notice}</p>}

      {items.length === 0 ? (
        <EmptyPanel heading="No payments yet" message="Paid test series you buy show up here."
          action={<Link to="/student/test-series" className="text-sm font-semibold text-(--lp-blue-deep)">Browse test series</Link>} />
      ) : (
        <ul className="space-y-3">
          {items.map((o) => {
            const st = ORDER_STATUS[o.status] ?? { label: o.status, tone: "neutral" };
            const canRefund = refundReasonsFor(o).length > 0;
            return (
              <li key={o.id} className={`${SURFACE} p-5`}>
                <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0">
                    <p className="break-words font-semibold text-(--lp-ink)">{o.series_title}</p>
                    <p className="mt-0.5 text-xs text-(--lp-muted)">
                      {o.order_code} · {when(o.paid_at || o.created_at)}{o.method ? ` · ${METHOD[o.method] ?? o.method}` : ""}{o.coupon_code ? ` · ${o.coupon_code}` : ""}
                    </p>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="font-semibold text-(--lp-ink)">{rupees(o.total_inr)}</span>
                    <StatusBadge status={st.tone}>{st.label}</StatusBadge>
                  </div>
                </div>
                {o.status === "failed" && o.failed_reason && <p className="mt-2 text-sm text-(--lp-muted)">{o.failed_reason}</p>}
                {o.refund && <p className="mt-2 text-sm text-(--lp-muted)">{refundLine(o.refund)}</p>}
                <div className="mt-3 flex flex-wrap gap-3 text-sm font-semibold">
                  {o.series_id && ["paid", "partially_refunded"].includes(o.status) && (
                    <Link to={`/student/my-tests/${o.series_id}`} className="text-(--lp-blue-deep)">Open series</Link>
                  )}
                  {o.series_id && ["failed", "expired"].includes(o.status) && !owned.has(o.series_id) && (
                    <Link to={`/student/test-series/${o.series_id}/checkout`} className="text-(--lp-blue-deep)">Try again</Link>
                  )}
                  {canRefund && openId !== o.id && (
                    <button type="button" className="text-(--lp-muted) hover:text-(--lp-ink)" onClick={() => { setOpenId(o.id); setNotice(""); }}>Request a refund</button>
                  )}
                </div>
                {openId === o.id && (
                  <RefundForm order={o} api={api} onCancel={() => setOpenId(null)}
                    onDone={(message) => { setOpenId(null); setNotice(message); reload(); }} />
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
