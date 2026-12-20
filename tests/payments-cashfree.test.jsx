/** @vitest-environment jsdom */
// Cashfree payments (20261217090000): the pure gateway helpers shared with the
// Edge Functions (_shared/cashfree.js), the student checkout, payment return
// and orders pages, and the admin refund flow that sends refunds to Cashfree.
import React from "react";
globalThis.React = React;
import { createHmac } from "node:crypto";
import "@testing-library/jest-dom/vitest";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";

const handlers = {};
const invoke = vi.fn();
const rpc = vi.fn(async (name, args) => {
  const h = handlers[name];
  if (!h) return { data: null, error: null };
  try { return { data: await h(args), error: null }; } catch (e) { return { data: null, error: e }; }
});
vi.mock("../src/services/supabaseClient", () => ({
  supabase: { rpc: (...a) => rpc(...a), functions: { invoke: (...a) => invoke(...a) }, auth: { onAuthStateChange: () => {} } },
}));
vi.mock("../src/hooks/useAuth", () => ({ useAuth: () => ({ user: { role: "admin", name: "Asha Admin" } }) }));

import {
  PAYMENT_METHODS, buildOrderBody, cashfreeBaseUrl, interpretCashfreeWebhook, latestPaymentState, methodFromGroup,
  normalizeIndianPhone, orderExpiry, parseCashfreeJson, refundCodeFrom, returnUrlFor, siteUrlFor, toPaise, toRupees, verifyCashfreeSignature,
} from "../supabase/functions/_shared/cashfree.js";
import { normalizePhone, refundReasonsFor, rupees } from "../src/portals/student/services/paymentsApi";
import SeriesCheckout from "../src/portals/student/pages/SeriesCheckout";
import PaymentReturn from "../src/portals/student/pages/PaymentReturn";
import MyOrders from "../src/portals/student/pages/MyOrders";
import PaymentOversight from "../src/portals/admin/pages/PaymentOversight";

beforeAll(() => { window.scrollTo = vi.fn(); });
beforeEach(() => { rpc.mockClear(); invoke.mockReset(); for (const k of Object.keys(handlers)) delete handlers[k]; });
afterEach(() => cleanup());

describe("Cashfree helpers (_shared/cashfree.js)", () => {
  it("keeps 19-digit Cashfree ids exact, so one payment never looks like two", () => {
    const raw = '{"type":"PAYMENT_SUCCESS_WEBHOOK","data":{"order":{"order_id":"ORD-100001","order_amount":1.00},'
      + '"payment":{"cf_payment_id":1487486760451793408,"payment_status":"SUCCESS","payment_amount":1.00,"payment_group":"debit_card",'
      + '"payment_message":"note: 1234567890123456789, kept"}}}';
    expect(String(JSON.parse(raw).data.payment.cf_payment_id)).not.toBe("1487486760451793408");
    const event = parseCashfreeJson(raw);
    expect(event.data.payment.cf_payment_id).toBe("1487486760451793408");
    expect(event.data.payment.payment_amount).toBe(1);
    expect(event.data.payment.payment_message).toBe("note: 1234567890123456789, kept");
    expect(interpretCashfreeWebhook(event).paymentId).toBe("1487486760451793408");
    // the API's string form and the webhook's number form now give the same id
    expect(latestPaymentState(parseCashfreeJson('[{"cf_payment_id":"1487486760451793408","payment_status":"SUCCESS","payment_amount":1}]')).payment.cf_payment_id)
      .toBe("1487486760451793408");
    expect(parseCashfreeJson('{"a":[-12345678901234567890,42,"x\\"y"],"b":1e3}')).toEqual({ a: ["-12345678901234567890", 42, 'x"y'], b: 1000 });
  });

  it("money: paise <-> rupees without float drift", () => {
    expect(toPaise(499)).toBe(49900);
    expect(toPaise("469.10")).toBe(46910);
    expect(toPaise(0.29)).toBe(29);
    expect(toRupees(46910)).toBe(469.1);
  });

  it("sandbox unless CASHFREE_ENV is production", () => {
    expect(cashfreeBaseUrl("production")).toBe("https://api.cashfree.com/pg");
    expect(cashfreeBaseUrl(undefined)).toBe("https://sandbox.cashfree.com/pg");
    expect(cashfreeBaseUrl("live")).toBe("https://sandbox.cashfree.com/pg");
  });

  it("payment groups map to our methods; UPI, cards and netbanking are the only methods offered", () => {
    expect(PAYMENT_METHODS).toBe("cc,dc,upi,nb");
    expect(methodFromGroup("upi")).toBe("upi");
    expect(methodFromGroup("credit_card")).toBe("card");
    expect(methodFromGroup("debit_card")).toBe("card");
    expect(methodFromGroup("net_banking")).toBe("netbanking");
    expect(methodFromGroup("wallet")).toBe("wallet");
    expect(methodFromGroup("paylater")).toBe("other");
  });

  it("phone numbers: 10-digit Indian mobiles only", () => {
    expect(normalizeIndianPhone("+91 98765 43210")).toBe("9876543210");
    expect(normalizeIndianPhone("098765 43210")).toBe("9876543210");
    expect(normalizeIndianPhone("12345")).toBeNull();
    expect(normalizeIndianPhone("5876543210")).toBeNull();
    expect(normalizePhone("+919876543210")).toBe("9876543210");
  });

  it("builds the order: our order code, rupees, methods, return URL, tags, expiry at least 15 minutes ahead", () => {
    const now = Date.parse("2026-12-17T10:00:00Z");
    const body = buildOrderBody({
      order_code: "ORD-100004", amount_paise: 46910, currency: "INR", user_id: "1b2c3d4e-0000-4000-8000-000000000001",
      student_name: "Riya", student_email: "riya@example.test", series_title: "JEE Mocks", payment_id: "p1",
      expires_at: "2026-12-17T10:05:00Z",
    }, { phone: "9876543210", returnUrl: returnUrlFor("https://app.example.test/"), notifyUrl: "https://x.supabase.co/functions/v1/payment-webhook", now });
    expect(body).toMatchObject({
      order_id: "ORD-100004", order_amount: 469.1, order_currency: "INR",
      customer_details: { customer_id: "1b2c3d4e-0000-4000-8000-000000000001", customer_phone: "9876543210", customer_email: "riya@example.test" },
      order_meta: { return_url: "https://app.example.test/student/payment/return?order={order_id}", payment_methods: "cc,dc,upi,nb",
        notify_url: "https://x.supabase.co/functions/v1/payment-webhook" },
      order_tags: { payment_id: "p1", order_code: "ORD-100004" },
    });
    expect(Date.parse(body.order_expiry_time) - now).toBeGreaterThanOrEqual(15 * 60 * 1000);
    expect(orderExpiry("2026-12-17T10:30:00Z", now)).toBe("2026-12-17T10:30:00.000Z");
  });

  it("return URL site: SITE_URL, else an allowed origin; never an unknown http site", () => {
    expect(siteUrlFor("https://evil.test", { siteUrl: "https://app.example.test/" })).toBe("https://app.example.test");
    expect(siteUrlFor("https://a.test", { allowedOrigins: "https://a.test,https://b.test" })).toBe("https://a.test");
    expect(siteUrlFor("https://evil.test", { allowedOrigins: "https://a.test" })).toBe("https://a.test");
    expect(siteUrlFor("http://localhost:5173", {})).toBe("http://localhost:5173");
    expect(siteUrlFor("http://evil.test", {})).toBeNull();
  });

  it("webhook signature: base64 HMAC-SHA256 of timestamp + raw body with the client secret", async () => {
    const rawBody = JSON.stringify({ type: "PAYMENT_SUCCESS_WEBHOOK", data: {} });
    const timestamp = "1734430000";
    const signature = createHmac("sha256", "test_secret").update(timestamp + rawBody).digest("base64");
    expect(await verifyCashfreeSignature({ rawBody, timestamp, signature, secret: "test_secret" })).toBe(true);
    expect(await verifyCashfreeSignature({ rawBody: rawBody + " ", timestamp, signature, secret: "test_secret" })).toBe(false);
    expect(await verifyCashfreeSignature({ rawBody, timestamp, signature, secret: "other" })).toBe(false);
    expect(await verifyCashfreeSignature({ rawBody, timestamp, signature: "", secret: "test_secret" })).toBe(false);
    // replay protection: a delivery older than maxAgeSeconds is refused
    expect(await verifyCashfreeSignature({ rawBody, timestamp, signature, secret: "test_secret", nowMs: 1734430000 * 1000 + 3 * 86400000, maxAgeSeconds: 86400 })).toBe(false);
  });

  it("reads payment and refund webhooks into one action with a stable event id", () => {
    const success = interpretCashfreeWebhook({ type: "PAYMENT_SUCCESS_WEBHOOK", data: {
      order: { order_id: "ORD-100004", order_amount: 469.1 },
      payment: { cf_payment_id: 5114915, payment_status: "SUCCESS", payment_amount: 469.1, payment_group: "upi" } } });
    expect(success).toMatchObject({ kind: "payment", outcome: "success", orderId: "ORD-100004", paymentId: "5114915",
      amountPaise: 46910, method: "upi", eventId: "PAYMENT_SUCCESS_WEBHOOK:5114915:SUCCESS" });
    const failed = interpretCashfreeWebhook({ type: "PAYMENT_FAILED_WEBHOOK", data: {
      order: { order_id: "ORD-1" }, payment: { cf_payment_id: 9, payment_status: "FAILED", payment_message: "Insufficient funds" } } });
    expect(failed).toMatchObject({ outcome: "failed", message: "Insufficient funds" });
    expect(interpretCashfreeWebhook({ type: "PAYMENT_USER_DROPPED_WEBHOOK", data: { order: { order_id: "ORD-1" }, payment: { payment_status: "USER_DROPPED" } } }).outcome).toBe("dropped");
    const refund = interpretCashfreeWebhook({ type: "REFUND_STATUS_WEBHOOK", data: {
      refund: { cf_refund_id: 77, refund_id: "RFD-100003", order_id: "ORD-1", refund_amount: 499, refund_status: "SUCCESS" } } });
    expect(refund).toMatchObject({ kind: "refund", outcome: "success", refundId: "RFD-100003", cfRefundId: "77", amountPaise: 49900 });
    expect(interpretCashfreeWebhook({ type: "SETTLEMENT_WEBHOOK", data: {} }).kind).toBe("ignore");
  });

  it("refund codes: ours (also a retry suffix) or null for dashboard refunds", () => {
    expect(refundCodeFrom("RFD-100003")).toBe("RFD-100003");
    expect(refundCodeFrom("rfd-100003-k2x9a")).toBe("RFD-100003");
    expect(refundCodeFrom("refund_123")).toBeNull();
  });

  it("an order's attempts: any SUCCESS is paid; else the newest attempt decides", () => {
    expect(latestPaymentState([{ payment_status: "FAILED" }, { payment_status: "SUCCESS", cf_payment_id: 1 }]).state).toBe("paid");
    expect(latestPaymentState([]).state).toBe("none");
    expect(latestPaymentState([{ payment_status: "PENDING", payment_time: "2026-12-17T10:01:00Z" }, { payment_status: "FAILED", payment_time: "2026-12-17T10:00:00Z" }]).state).toBe("pending");
    expect(latestPaymentState([{ payment_status: "USER_DROPPED", payment_time: "2026-12-17T10:02:00Z" }]).state).toBe("failed");
  });
});

describe("refund reasons a student may pick", () => {
  it("inside the window: all; after the window or a test attempt: only the always-allowed ones", () => {
    expect(refundReasonsFor({ status: "paid", refund_block: null }).length).toBe(5);
    expect(refundReasonsFor({ status: "paid", refund_block: "window_passed" }).map((r) => r.value)).toEqual(["duplicate_charge", "technical_issue"]);
    expect(refundReasonsFor({ status: "paid", refund_block: "attempted" }).map((r) => r.value)).toEqual(["duplicate_charge", "technical_issue"]);
    expect(refundReasonsFor({ status: "paid", refund_block: "already_requested" })).toEqual([]);
    expect(refundReasonsFor({ status: "failed", refund_block: "not_paid" })).toEqual([]);
    expect(rupees(469.1)).toBe("₹469.10");
  });
});

const SERIES = { id: "s1", title: "JEE Mains Full Mocks", is_free: false, is_enrolled: false, price_inr: 499, access_days: 30 };
const QUOTE = { base_inr: 499, discount_inr: 0, gst_inr: 76.12, total_inr: 499, gst_percent: 18, gst_inclusive: true, valid: false, reason: "no_code", coupon_code: null };

function renderCheckout(api, open = vi.fn()) {
  const seriesApi = { get: vi.fn(async () => SERIES) };
  render(
    <MemoryRouter initialEntries={["/student/test-series/s1/checkout"]}>
      <Routes>
        <Route path="/student/test-series/:seriesId/checkout" element={<SeriesCheckout api={api} seriesApi={seriesApi} openCheckout={open} />} />
        <Route path="/student/my-tests/:seriesId" element={<p>my tests page</p>} />
      </Routes>
    </MemoryRouter>,
  );
  return { open, seriesApi };
}

describe("student checkout", () => {
  it("shows the server's total, applies a coupon, then opens Cashfree with the session", async () => {
    const api = {
      quote: vi.fn(async (_id, code) => (code === "SAVE10"
        ? { ...QUOTE, discount_inr: 49.9, total_inr: 449.1, valid: true, reason: null, coupon_code: "SAVE10" }
        : QUOTE)),
      startCheckout: vi.fn(async () => ({ order_code: "ORD-1", payment_session_id: "session_abc", mode: "sandbox" })),
    };
    const { open } = renderCheckout(api);
    expect(await screen.findByTestId("checkout-total")).toHaveTextContent("₹499");
    fireEvent.change(screen.getByPlaceholderText("Coupon code"), { target: { value: "save10" } });
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    await waitFor(() => expect(screen.getByTestId("checkout-total")).toHaveTextContent("₹449.10"));
    expect(screen.getByText("Coupon SAVE10 applied.")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Pay ₹449.10/ }));
    expect(await screen.findByText(/10-digit Indian mobile number/)).toBeInTheDocument();
    expect(api.startCheckout).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText("Mobile number"), { target: { value: "+91 98765 43210" } });
    fireEvent.click(screen.getByRole("button", { name: /Pay ₹449.10/ }));
    await waitFor(() => expect(open).toHaveBeenCalledWith({ paymentSessionId: "session_abc", mode: "sandbox" }));
    expect(api.startCheckout).toHaveBeenCalledWith({ seriesId: "s1", coupon: "SAVE10", phone: "9876543210" });
  });

  it("a rejected coupon says why and is not sent", async () => {
    const api = {
      quote: vi.fn(async (_id, code) => (code ? { ...QUOTE, coupon_code: code, valid: false, reason: "expired" } : QUOTE)),
      startCheckout: vi.fn(async () => ({ payment_session_id: "s", mode: "sandbox" })),
    };
    const { open } = renderCheckout(api);
    await screen.findByTestId("checkout-total");
    fireEvent.change(screen.getByPlaceholderText("Coupon code"), { target: { value: "OLD" } });
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    expect(await screen.findByText("This coupon has expired.")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Mobile number"), { target: { value: "9876543210" } });
    fireEvent.click(screen.getByRole("button", { name: /Pay ₹499/ }));
    await waitFor(() => expect(open).toHaveBeenCalled());
    expect(api.startCheckout.mock.calls[0][0].coupon).toBe("");
  });

  it("already owned (bought in another tab) goes to My Tests; a gateway error is shown", async () => {
    const owned = Object.assign(new Error("You already have access to this test series."), { code: "already_owned" });
    const api = { quote: vi.fn(async () => QUOTE), startCheckout: vi.fn().mockRejectedValueOnce(new Error("The payment gateway didn't accept the order.")).mockRejectedValueOnce(owned) };
    renderCheckout(api);
    await screen.findByTestId("checkout-total");
    fireEvent.change(screen.getByLabelText("Mobile number"), { target: { value: "9876543210" } });
    fireEvent.click(screen.getByRole("button", { name: /Pay/ }));
    expect(await screen.findByText(/didn't accept the order/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Pay/ }));
    expect(await screen.findByText("my tests page")).toBeInTheDocument();
  });
});

function renderReturn(api, url = "/student/payment/return?order=ORD-100004") {
  render(
    <MemoryRouter initialEntries={[url]}>
      <Routes>
        <Route path="/student/payment/return" element={<PaymentReturn api={api} delays={[0, 0, 0]} />} />
        <Route path="/student/my-tests/:seriesId" element={<p>series opened</p>} />
        <Route path="/student/test-series/:seriesId/checkout" element={<p>checkout again</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

describe("payment return", () => {
  const ORDER = { order_code: "ORD-100004", series_id: "s1", series_title: "JEE Mains Full Mocks", total_inr: 499 };

  it("waits while Cashfree says pending, then shows the enrolment", async () => {
    const api = { verify: vi.fn()
      .mockResolvedValueOnce({ state: "pending", order: { ...ORDER, status: "pending" } })
      .mockResolvedValueOnce({ state: "paid", order: { ...ORDER, status: "paid" } }) };
    renderReturn(api);
    expect(await screen.findByText("You're enrolled")).toBeInTheDocument();
    expect(api.verify).toHaveBeenCalledTimes(2);
    expect(api.verify).toHaveBeenCalledWith("ORD-100004");
    fireEvent.click(screen.getByRole("button", { name: "Start the series" }));
    expect(await screen.findByText("series opened")).toBeInTheDocument();
  });

  it("a failed payment says so and offers to try again at once", async () => {
    const api = { verify: vi.fn(async () => ({ state: "failed", order: { ...ORDER, status: "failed", failed_reason: "Insufficient funds" } })) };
    renderReturn(api);
    expect(await screen.findByText("The payment didn't go through")).toBeInTheDocument();
    expect(screen.getByText("Insufficient funds")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("checkout again")).toBeInTheDocument();
  });

  it("a link without an order number doesn't call the server", async () => {
    const api = { verify: vi.fn() };
    renderReturn(api, "/student/payment/return");
    expect(await screen.findByText(/missing its order number/)).toBeInTheDocument();
    expect(api.verify).not.toHaveBeenCalled();
  });
});

describe("student orders and refunds", () => {
  const PAID = { id: "p1", order_code: "ORD-1", status: "paid", series_id: "s1", series_title: "JEE Mains Full Mocks", total_inr: 499,
    method: "upi", paid_at: "2026-12-01T10:00:00Z", refund_block: "window_passed", refund: null };

  it("after the window only the always-allowed reasons show; an auto-approved refund is sent to Cashfree at once", async () => {
    const api = {
      myOrders: vi.fn(async () => ({ items: [PAID], total: 1 })),
      requestRefund: vi.fn(async () => ({ id: "r1", code: "RFD-7", status: "approved", auto_approved: true })),
      sendRefund: vi.fn(async () => ({ gateway_status: "pending" })),
    };
    render(<MemoryRouter><MyOrders api={api} /></MemoryRouter>);
    fireEvent.click(await screen.findByRole("button", { name: "Request a refund" }));
    const form = screen.getByRole("form", { name: "Refund for ORD-1" });
    expect(within(form).getAllByRole("radio").length).toBe(2);
    expect(within(form).queryByLabelText("I bought it by mistake")).toBeNull();
    fireEvent.click(within(form).getByRole("button", { name: "Request refund" }));
    await waitFor(() => expect(api.requestRefund).toHaveBeenCalledWith("p1", "duplicate_charge", ""));
    expect(api.sendRefund).toHaveBeenCalledWith("r1");
    expect(await screen.findByText(/RFD-7 approved automatically/)).toBeInTheDocument();
  });

  it("a request that needs review is not sent to Cashfree", async () => {
    const api = {
      myOrders: vi.fn(async () => ({ items: [{ ...PAID, refund_block: null }], total: 1 })),
      requestRefund: vi.fn(async () => ({ id: "r2", code: "RFD-8", status: "pending", auto_approved: false })),
      sendRefund: vi.fn(),
    };
    render(<MemoryRouter><MyOrders api={api} /></MemoryRouter>);
    fireEvent.click(await screen.findByRole("button", { name: "Request a refund" }));
    fireEvent.click(screen.getByLabelText("I bought it by mistake"));
    fireEvent.click(screen.getByRole("button", { name: "Request refund" }));
    expect(await screen.findByText(/Refund requested \(RFD-8\)/)).toBeInTheDocument();
    expect(api.sendRefund).not.toHaveBeenCalled();
  });

  it("a failed order offers Try again only while the series isn't bought on another order", async () => {
    const FAILED = { ...PAID, id: "p0", order_code: "ORD-0", status: "failed", method: null, failed_reason: "Declined" };
    const OTHER = { ...FAILED, id: "p9", order_code: "ORD-9", series_id: "s2" };
    render(<MemoryRouter><MyOrders api={{ myOrders: vi.fn(async () => ({ items: [PAID, FAILED, OTHER], total: 3 })) }} /></MemoryRouter>);
    const links = await screen.findAllByRole("link", { name: "Try again" });
    expect(links).toHaveLength(1);
    expect(links[0]).toHaveAttribute("href", "/student/test-series/s2/checkout");
  });
});

describe("admin: refunds go to Cashfree", () => {
  const rows = (list) => list.map((row_data) => ({ row_data, total_count: list.length }));
  const TX = { id: "p1", order_code: "ORD-1", paid_at: "2026-12-01T10:00:00Z", student_name: "Riya", series_title: "JEE Mocks", amount_inr: 499, status: "paid" };

  it("a policy refund needs a category and a note, then is sent to Cashfree", async () => {
    handlers.list_transactions = () => rows([TX]);
    handlers.list_pending_refunds = () => [];
    handlers.get_refund_stats = () => ({});
    handlers.adm_refund_policy = () => ({ refund_id: "r9", code: "RFD-9", amount_inr: 499, status: "approved" });
    invoke.mockResolvedValue({ data: { gateway_status: "processed", code: "RFD-9" }, error: null });
    render(<MemoryRouter><PaymentOversight /></MemoryRouter>);
    fireEvent.click(await screen.findByRole("button", { name: "Policy refund" }));
    const dialog = screen.getByRole("alertdialog");
    const confirm = within(dialog).getByRole("button", { name: "Refund" });
    expect(confirm).toBeDisabled();
    fireEvent.change(within(dialog).getByRole("combobox"), { target: { value: "platform_wrong_enrolment" } });
    fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "Enrolled in the wrong series by a bug" } });
    fireEvent.click(confirm);
    await waitFor(() => expect(rpc.mock.calls.find(([n]) => n === "adm_refund_policy")?.[1]).toEqual({
      p_payment_id: "p1", p_category: "platform_wrong_enrolment", p_note: "Enrolled in the wrong series by a bug" }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("process-refund", { body: { refundId: "r9" } }));
    expect(await screen.findByText(/RFD-9 refunded on Cashfree/)).toBeInTheDocument();
  });
});

describe("vercel.json lets the Cashfree checkout load", () => {
  it("the report-only policy allows the Cashfree SDK, its API calls and its checkout redirect", async () => {
    const fs = await import("node:fs");
    const cfg = JSON.parse(fs.readFileSync(`${process.cwd()}/vercel.json`, "utf8"));
    const all = Object.fromEntries(cfg.headers.flatMap((h) => h.headers).map((x) => [x.key, x.value]));
    const csp = Object.fromEntries(all["Content-Security-Policy-Report-Only"].split(";").map((d) => d.trim().split(/\s+/)).map(([k, ...v]) => [k, v]));
    expect(csp["script-src"]).toContain("https://sdk.cashfree.com");
    expect(csp["connect-src"]).toContain("https://*.cashfree.com");
    expect(csp["form-action"]).toContain("https://*.cashfree.com");
    // the enforced policy blocks no scripts, so the checkout works on Vercel today
    expect(all["Content-Security-Policy"]).not.toMatch(/script-src/);
  });
});

describe("VITE_PAYMENTS_ENABLED switch (off unless set to true)", () => {
  const PAID_SERIES = { id: "s1", title: "JEE Mocks", description: "", is_free: false, pricing: "paid", price_inr: 499, is_enrolled: false, tests: [] };
  const page = async () => {
    const { default: SeriesDetail } = await import("../src/portals/student/pages/SeriesDetail");
    render(<MemoryRouter initialEntries={["/student/test-series/s1"]}><Routes>
      <Route path="/student/test-series/:seriesId" element={<SeriesDetail />} />
      <Route path="/student/test-series/:seriesId/checkout" element={<p>checkout page</p>} />
    </Routes></MemoryRouter>);
  };
  afterEach(() => vi.unstubAllEnvs());

  it("off (live default): a paid series keeps the old notice and never opens the checkout", async () => {
    vi.stubEnv("VITE_PAYMENTS_ENABLED", "");
    const { paymentsEnabled } = await import("../src/portals/student/services/paymentsFlag");
    expect(paymentsEnabled()).toBe(false);
    handlers.student_get_series = () => PAID_SERIES;
    await page();
    fireEvent.click(await screen.findByRole("button", { name: "Enrol · ₹499" }));
    expect(await screen.findByText(/Paid test series can't be bought yet/)).toBeInTheDocument();
    expect(screen.queryByText("checkout page")).toBeNull();
    expect(rpc.mock.calls.some(([n]) => n === "student_enroll")).toBe(false);
  });

  it("on: the same button says Buy and opens the Cashfree checkout", async () => {
    vi.stubEnv("VITE_PAYMENTS_ENABLED", "true");
    handlers.student_get_series = () => PAID_SERIES;
    await page();
    fireEvent.click(await screen.findByRole("button", { name: "Buy · ₹499" }));
    expect(await screen.findByText("checkout page")).toBeInTheDocument();
  });
});
