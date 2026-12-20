// Cashfree checkout switch. Off unless the build sets VITE_PAYMENTS_ENABLED=true.
// Off: students see the old "Paid test series can't be bought yet" notice, and the
// checkout, payment return and Payments pages are not reachable. Turn it on only
// with Cashfree's PRODUCTION keys in the Edge Function secrets (CASHFREE_ENV).
export const PAYMENTS_OFF_NOTICE = "Paid test series can't be bought yet. Free series are open now.";

export function paymentsEnabled() {
  return String(import.meta.env.VITE_PAYMENTS_ENABLED ?? "").trim().toLowerCase() === "true";
}
