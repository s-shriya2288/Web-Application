// /student/payment/return?order=ORD-...: where Cashfree sends the student back.
// Asks cashfree-checkout (action verify) for the real outcome. It records the
// payment the same way the webhook does, so the enrolment is there even when
// the webhook is late. While Cashfree still reports the payment as pending,
// it asks again a few times.
import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import Button from "../../../components/ui/Button";
import { LoadingState } from "../components/PageState";
import { paymentsApi, rupees } from "../services/paymentsApi";

const WIDE = "mx-auto w-full max-w-xl space-y-6 px-4 py-8 sm:px-6";
const SURFACE = "rounded-2xl bg-white p-6 text-center ring-1 ring-(--lp-line) shadow-[0_1px_2px_rgb(15_17_21/0.04)] sm:p-8";

const POLL_DELAYS_MS = [0, 2000, 3000, 5000, 8000, 12000];

export default function PaymentReturn({ api = paymentsApi, delays = POLL_DELAYS_MS }) {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const orderCode = String(params.get("order") ?? "").toUpperCase();
  const [result, setResult] = useState(null); // {order, state}
  const [error, setError] = useState(null);
  const [tries, setTries] = useState(0);
  const alive = useRef(true);

  const validCode = /^ORD-\d+$/.test(orderCode);

  useEffect(() => {
    alive.current = true;
    if (!validCode) return undefined;
    let timer = null;
    const check = async (i) => {
      try {
        const res = await api.verify(orderCode);
        if (!alive.current) return;
        setResult(res);
        setError(null);
        setTries(i + 1);
        if (res?.state === "pending" && i + 1 < delays.length) timer = setTimeout(() => check(i + 1), delays[i + 1]);
      } catch (err) {
        if (!alive.current) return;
        setError(err);
      }
    };
    timer = setTimeout(() => check(0), delays[0]);
    return () => { alive.current = false; clearTimeout(timer); };
  }, [api, delays, orderCode, validCode]);

  const order = result?.order;
  const state = result?.state;
  const seriesPath = order?.series_id ? `/student/my-tests/${order.series_id}` : "/student/my-tests";
  const retryPath = order?.series_id ? `/student/test-series/${order.series_id}/checkout` : "/student/test-series";

  const shownError = validCode ? error : new Error("This payment link is missing its order number.");
  if (shownError) {
    return (
      <div className={WIDE}>
        <section role="alert" className={SURFACE}>
          <h1 className="font-display text-xl font-semibold text-(--lp-ink)">We couldn't check this payment</h1>
          <p className="mt-2 text-sm text-(--lp-muted)">{shownError.message}</p>
          <p className="mt-2 text-sm text-(--lp-muted)">If money left your account, it is safe: the payment is matched automatically, or refunded. See Payments for the status.</p>
          <div className="mt-5 flex flex-wrap justify-center gap-3">
            <Button fullWidth={false} onClick={() => window.location.reload()}>Check again</Button>
            <Button variant="secondary" fullWidth={false} onClick={() => navigate("/student/orders")}>Payments</Button>
          </div>
        </section>
      </div>
    );
  }
  if (!result) return <div className={WIDE}><LoadingState label="Confirming your payment" rows={2} /></div>;

  if (state === "paid") {
    return (
      <div className={WIDE}>
        <section className={SURFACE} aria-live="polite">
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-success">Payment successful</p>
          <h1 className="mt-2 font-display text-2xl font-semibold text-(--lp-ink)">You're enrolled</h1>
          <p className="mt-2 text-sm text-(--lp-muted)">{rupees(order.total_inr)} paid for {order.series_title}. Order {order.order_code}.</p>
          <div className="mt-5 flex flex-wrap justify-center gap-3">
            <Button fullWidth={false} onClick={() => navigate(seriesPath, { replace: true })}>Start the series</Button>
            <Button variant="secondary" fullWidth={false} onClick={() => navigate("/student/orders")}>Payments</Button>
          </div>
        </section>
      </div>
    );
  }
  if (state === "pending") {
    const stillWaiting = tries < delays.length;
    return (
      <div className={WIDE}>
        <section className={SURFACE} aria-live="polite">
          <h1 className="font-display text-xl font-semibold text-(--lp-ink)">Waiting for your bank</h1>
          <p className="mt-2 text-sm text-(--lp-muted)">
            {stillWaiting ? "Your payment is being confirmed. This page updates by itself." : "Your bank hasn't confirmed the payment yet. You'll be enrolled automatically as soon as it does; if it fails, any money taken is returned."}
          </p>
          <p className="mt-1 text-xs text-(--lp-muted)">Order {order?.order_code}</p>
          {!stillWaiting && (
            <div className="mt-5 flex flex-wrap justify-center gap-3">
              <Button fullWidth={false} onClick={() => window.location.reload()}>Check again</Button>
              <Button variant="secondary" fullWidth={false} onClick={() => navigate("/student/orders")}>Payments</Button>
            </div>
          )}
        </section>
      </div>
    );
  }
  // failed, expired, refunded
  return (
    <div className={WIDE}>
      <section role="alert" className={SURFACE}>
        <p className="text-xs font-semibold uppercase tracking-[0.14em] text-danger">{state === "expired" ? "Order expired" : state === "refunded" ? "Refunded" : "Payment failed"}</p>
        <h1 className="mt-2 font-display text-xl font-semibold text-(--lp-ink)">{state === "refunded" ? "This order was refunded" : "The payment didn't go through"}</h1>
        <p className="mt-2 text-sm text-(--lp-muted)">
          {order?.failed_reason || "No money was taken. If your bank shows a debit, it is reversed automatically."}
        </p>
        <div className="mt-5 flex flex-wrap justify-center gap-3">
          {state !== "refunded" && <Button fullWidth={false} onClick={() => navigate(retryPath, { replace: true })}>Try again</Button>}
          <Link to="/student/orders" className="inline-flex items-center rounded-full px-5 py-3 text-sm font-semibold text-(--lp-ink) ring-1 ring-(--lp-line) hover:bg-(--lp-grey)">Payments</Link>
        </div>
      </section>
    </div>
  );
}
