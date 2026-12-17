// /student/test-series/:seriesId/checkout: buy a paid test series on Cashfree.
// The summary (price, coupon, GST, total) comes from student_validate_coupon;
// "Pay" asks the cashfree-checkout function for an order and opens Cashfree's
// hosted checkout (UPI, cards, netbanking). Cashfree sends the student back to
// /student/payment/return, which confirms the payment and the enrolment.
import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import Button from "../../../components/ui/Button";
import { ErrorState, LoadingState } from "../components/PageState";
import { useStudentData } from "../hooks/useStudentData";
import { studentSeriesApi } from "../services/studentSeriesApi";
import { isNotFound } from "../services/studentRpc";
import { PAYMENT_METHODS_LABEL, normalizePhone, openCashfreeCheckout, paymentsApi, rupees } from "../services/paymentsApi";

const WIDE = "mx-auto w-full max-w-3xl space-y-6 px-4 py-4 sm:px-6 sm:py-6 lg:px-8";
const SURFACE = "rounded-2xl bg-white ring-1 ring-(--lp-line) shadow-[0_1px_2px_rgb(15_17_21/0.04)]";
const INPUT = "w-full rounded-xl border border-(--lp-line) bg-white px-4 py-3 text-sm text-(--lp-ink) outline-none focus:border-(--lp-blue-deep) focus:ring-2 focus:ring-(--lp-blue-deep)/20";
const BACK_LINK = "inline-flex items-center gap-1 text-sm font-semibold text-(--lp-muted) hover:text-(--lp-ink)";

const COUPON_REASONS = {
  not_found: "This coupon doesn't exist.",
  inactive: "This coupon isn't active.",
  not_started: "This coupon isn't valid yet.",
  expired: "This coupon has expired.",
  usage_limit_reached: "This coupon has been used up.",
  below_min_purchase: "The order is below this coupon's minimum.",
  not_applicable: "This coupon doesn't apply to this series.",
  already_used: "You've already used this coupon.",
};

function couponMessage(reason, minInr) {
  if (reason === "below_min_purchase" && minInr) return `This coupon needs an order of at least ${rupees(minInr)}.`;
  return COUPON_REASONS[reason] ?? "This coupon can't be used.";
}

export default function SeriesCheckout({ api = paymentsApi, seriesApi = studentSeriesApi, openCheckout = openCashfreeCheckout }) {
  const { seriesId } = useParams();
  const navigate = useNavigate();
  const [couponInput, setCouponInput] = useState("");
  const [coupon, setCoupon] = useState("");
  const [couponError, setCouponError] = useState("");
  const [phone, setPhone] = useState("");
  const [phoneError, setPhoneError] = useState("");
  const [paying, setPaying] = useState(false);
  const [payError, setPayError] = useState("");

  const { data: series, error: seriesError, loading: seriesLoading } = useStudentData(() => seriesApi.get(seriesId), seriesId);
  const { data: quote, error: quoteError, loading: quoteLoading, reload: reloadQuote } = useStudentData(
    () => api.quote(seriesId, coupon),
    `${seriesId}|${coupon}`,
  );

  const backTo = `/student/test-series/${seriesId}`;

  if (seriesLoading) return <div className={WIDE}><LoadingState label="Loading checkout" /></div>;
  if (seriesError) {
    return (
      <div className={WIDE}>
        <ErrorState error={isNotFound(seriesError) ? { message: "This test series isn't available." } : seriesError}
          title={isNotFound(seriesError) ? "Test series not found" : "Couldn't load the checkout"} />
        <Link to="/student/test-series" className={BACK_LINK}>Back to all test series</Link>
      </div>
    );
  }
  if (series.is_enrolled) {
    return (
      <div className={WIDE}>
        <section className={`${SURFACE} p-6 text-center sm:p-8`}>
          <h1 className="font-display text-xl font-semibold text-(--lp-ink)">You already have this series</h1>
          <p className="mt-2 text-sm text-(--lp-muted)">{series.title} is in My Tests.</p>
          <div className="mt-5 flex justify-center"><Button fullWidth={false} onClick={() => navigate(`/student/my-tests/${seriesId}`)}>Open the series</Button></div>
        </section>
      </div>
    );
  }
  if (series.is_free) {
    return (
      <div className={WIDE}>
        <section className={`${SURFACE} p-6 text-center sm:p-8`}>
          <h1 className="font-display text-xl font-semibold text-(--lp-ink)">This series is free</h1>
          <p className="mt-2 text-sm text-(--lp-muted)">Enrol from the series page; no payment is needed.</p>
          <div className="mt-5 flex justify-center"><Button fullWidth={false} onClick={() => navigate(backTo)}>Go to the series</Button></div>
        </section>
      </div>
    );
  }

  const applyCoupon = (e) => {
    e.preventDefault();
    setCouponError("");
    setCoupon(couponInput.trim().toUpperCase());
  };
  // A rejected coupon comes back as valid: false with a reason; the price stays without it.
  const couponRejected = coupon && quote && quote.coupon_code === coupon && !quote.valid;
  const effectiveCoupon = coupon && quote?.valid ? coupon : "";

  const pay = async () => {
    setPayError("");
    setPhoneError("");
    const cleanPhone = normalizePhone(phone);
    if (!cleanPhone) {
      setPhoneError("Enter a 10-digit Indian mobile number. Cashfree needs it for the payment.");
      return;
    }
    setPaying(true);
    try {
      const session = await api.startCheckout({ seriesId, coupon: effectiveCoupon, phone: cleanPhone });
      await openCheckout({ paymentSessionId: session.payment_session_id, mode: session.mode });
      // redirectTarget _self: the page leaves for Cashfree; nothing more to do here.
    } catch (err) {
      if (err?.code === "already_owned") { navigate(`/student/my-tests/${seriesId}`, { replace: true }); return; }
      if (err?.code === "phone_required") setPhoneError(err.message);
      else if (err?.code === "coupon") { setCouponError(err.message); setCoupon(""); }
      else setPayError(err?.message || "Couldn't start the payment. Please try again.");
      setPaying(false);
    }
  };

  return (
    <div className={`${WIDE} pb-12`}>
      <Link to={backTo} className={BACK_LINK}>← Back to the series</Link>

      <header className={`${SURFACE} p-5 sm:p-8`}>
        <p className="text-xs font-semibold uppercase tracking-[0.14em] text-(--lp-muted)">Checkout</p>
        <h1 className="mt-2 break-words font-display text-[1.6rem] font-semibold leading-tight tracking-tight text-(--lp-ink) sm:text-[2rem]">{series.title}</h1>
        <p className="mt-2 text-sm text-(--lp-muted)">
          {series.access_days ? `Access for ${series.access_days} days after payment.` : "Access with no end date."} You're enrolled as soon as the payment succeeds.
        </p>
      </header>

      <section className={`${SURFACE} space-y-4 p-5 sm:p-8`} aria-labelledby="ul-checkout-summary">
        <h2 id="ul-checkout-summary" className="font-display text-lg font-semibold text-(--lp-ink)">Order summary</h2>
        {quoteLoading && !quote ? <LoadingState label="Working out the price" rows={2} /> : quoteError ? (
          <ErrorState error={quoteError} onRetry={reloadQuote} title="Couldn't work out the price" />
        ) : quote && (
          <dl className="space-y-2 text-sm">
            <div className="flex justify-between"><dt className="text-(--lp-muted)">Price</dt><dd className="text-(--lp-ink)">{rupees(quote.base_inr)}</dd></div>
            {Number(quote.discount_inr) > 0 && (
              <div className="flex justify-between"><dt className="text-(--lp-muted)">Coupon {quote.coupon_code}</dt><dd className="text-success">− {rupees(quote.discount_inr)}</dd></div>
            )}
            {Number(quote.gst_inr) > 0 && (
              <div className="flex justify-between"><dt className="text-(--lp-muted)">GST {Number(quote.gst_percent)}%{quote.gst_inclusive ? " (included)" : ""}</dt><dd className="text-(--lp-ink)">{rupees(quote.gst_inr)}</dd></div>
            )}
            <div className="flex justify-between border-t border-(--lp-line) pt-3 text-base font-semibold"><dt className="text-(--lp-ink)">Total</dt><dd className="text-(--lp-ink)" data-testid="checkout-total">{rupees(quote.total_inr)}</dd></div>
          </dl>
        )}

        <form onSubmit={applyCoupon} className="flex flex-col gap-2 sm:flex-row" aria-label="Coupon">
          <label htmlFor="ul-coupon" className="sr-only">Coupon code</label>
          <input id="ul-coupon" className={INPUT} placeholder="Coupon code" value={couponInput} maxLength={40}
            onChange={(e) => setCouponInput(e.target.value)} autoComplete="off" />
          <Button type="submit" variant="secondary" fullWidth={false} disabled={!couponInput.trim() || paying}>Apply</Button>
        </form>
        {(couponError || couponRejected) && (
          <p role="alert" className="text-sm text-danger">{couponError || couponMessage(quote.reason, quote.min_purchase_inr)}</p>
        )}
        {coupon && quote?.valid && <p className="text-sm text-success">Coupon {coupon} applied.</p>}
      </section>

      <section className={`${SURFACE} space-y-4 p-5 sm:p-8`} aria-labelledby="ul-checkout-pay">
        <h2 id="ul-checkout-pay" className="font-display text-lg font-semibold text-(--lp-ink)">Pay</h2>
        <div>
          <label htmlFor="ul-phone" className="mb-1.5 block text-sm font-semibold text-(--lp-ink)">Mobile number</label>
          <input id="ul-phone" className={INPUT} inputMode="tel" autoComplete="tel" placeholder="10-digit mobile number"
            value={phone} onChange={(e) => setPhone(e.target.value)} aria-invalid={Boolean(phoneError)} />
          {phoneError ? <p role="alert" className="mt-1.5 text-sm text-danger">{phoneError}</p>
            : <p className="mt-1.5 text-xs text-(--lp-muted)">Used by Cashfree for the payment and receipt.</p>}
        </div>
        <p className="text-sm text-(--lp-muted)">Pay securely on Cashfree with {PAYMENT_METHODS_LABEL}. Your card and bank details never reach our site.</p>
        {payError && <p role="alert" className="rounded-xl bg-danger/10 px-4 py-3 text-sm text-danger">{payError}</p>}
        <Button onClick={pay} disabled={paying || !quote || quoteLoading}>
          {paying ? "Opening Cashfree…" : quote ? `Pay ${rupees(quote.total_inr)}` : "Pay"}
        </Button>
      </section>
    </div>
  );
}
