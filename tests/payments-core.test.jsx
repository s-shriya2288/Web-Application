/** @vitest-environment jsdom */
// Payments core (20261206090000-090300): the admin money pages on the real
// RPCs, discount edit prefill, refund decisions with toasts, and the error
// codes the clients rely on (UL402 payment required, UL412 refund policy;
// UL403 stays "account blocked").
import React from "react";
globalThis.React = React;
import "@testing-library/jest-dom/vitest";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

const handlers = {};
const rpc = vi.fn(async (name, args) => {
  const h = handlers[name];
  if (!h) return { data: null, error: null };
  try { return { data: await h(args), error: null }; } catch (e) { return { data: null, error: e }; }
});
vi.mock("../src/services/supabaseClient", () => ({
  supabase: { rpc: (...a) => rpc(...a), functions: { invoke: vi.fn() }, auth: { onAuthStateChange: () => {} } },
}));
vi.mock("../src/hooks/useAuth", () => ({ useAuth: () => ({ user: { role: "admin", name: "Asha Admin" } }) }));

import CreateDiscount from "../src/portals/admin/pages/discounts/CreateDiscount";
import ManageDiscounts from "../src/portals/admin/pages/discounts/ManageDiscounts";
import DiscountHistory from "../src/portals/admin/pages/discounts/DiscountHistory";
import DiscountOverview from "../src/portals/admin/pages/discounts/DiscountOverview";
import PaymentOversight from "../src/portals/admin/pages/PaymentOversight";
import TransactionHistory from "../src/portals/admin/pages/TransactionHistory";
import FinancialAnalytics from "../src/portals/admin/pages/FinancialAnalytics";
import { DiscountNavProvider, setFlash } from "../src/portals/admin/pages/discounts/DiscountsShared";
import { formFromDiscount, validateDiscountForm, describeEvent, EMPTY_DISCOUNT_FORM } from "../src/portals/admin/pages/discounts/discountForm";
import { refundsApi } from "../src/portals/admin/services/refundsApi";
import { transactionsApi } from "../src/portals/admin/services/transactionsApi";
import { isAccountBlockedError } from "../src/services/accountBlock";
import { isPaymentRequired, normalizeRpcError } from "../src/portals/student/services/studentRpc";

beforeAll(() => { window.scrollTo = vi.fn(); });
beforeEach(() => { rpc.mockClear(); for (const k of Object.keys(handlers)) delete handlers[k]; });
afterEach(() => cleanup());

const calls = (name) => rpc.mock.calls.filter(([n]) => n === name).map(([, a]) => a);
const pgError = (code, message, hint) => Object.assign(new Error(message), { code, message, hint });
const nav = (params = "", navigate = vi.fn()) => ({ navigate, params: new URLSearchParams(params), setParams: vi.fn() });
const rows = (list) => list.map((row_data) => ({ row_data, total_count: list.length }));

const DISCOUNT = {
  id: "d1", code: "DSC-7", name: "Diwali offer", description: "Festive", coupon_code: "DIWALI20", offer_type: "percentage",
  value: 20, max_discount_inr: 150, min_purchase_inr: 99, usage_limit: 50, per_user_limit: 2, used_count: 0, reserved_count: 0,
  starts_at: "2026-12-01T04:30:00.000Z", expires_at: "2026-12-31T18:29:00.000Z", scope: "all_test_series", series_ids: [],
  stored_status: "active", display_status: "active", value_label: "20%", applies_to: "All test series",
};

describe("discount form helpers", () => {
  it("prefills every field from get_discount", () => {
    const f = formFromDiscount(DISCOUNT);
    expect(f).toMatchObject({ name: "Diwali offer", couponCode: "DIWALI20", offerType: "percentage", value: "20", maxDiscount: "150",
      minPurchase: "99", usageLimit: "50", perUserLimit: "2", scope: "all_test_series", description: "Festive" });
    expect(f.startsAt).toMatch(/^2026-12-0\dT\d\d:\d\d$/);
    expect(formFromDiscount(null)).toBe(EMPTY_DISCOUNT_FORM);
  });

  it("mirrors the server's checks", () => {
    const ok = { ...EMPTY_DISCOUNT_FORM, name: "Offer", couponCode: "SAVE10", value: "10" };
    expect(validateDiscountForm(ok)).toEqual({});
    expect(validateDiscountForm({ ...ok, value: "120" }).value).toMatch(/100/);
    expect(validateDiscountForm({ ...ok, couponCode: "a b" }).couponCode).toBeTruthy();
    expect(validateDiscountForm({ ...ok, usageLimit: "0" }).usageLimit).toBeTruthy();
    expect(validateDiscountForm({ ...ok, scope: "selected_series" }).seriesIds).toBeTruthy();
    expect(validateDiscountForm({ ...ok, startsAt: "2026-12-10T10:00", expiresAt: "2026-12-09T10:00" }).expiresAt).toBeTruthy();
  });

  it("describes history events in words", () => {
    expect(describeEvent({ event_type: "edited", detail: { usage_limit: { from: 50, to: 80 } } })).toBe("usage limit: 50 → 80");
    expect(describeEvent({ event_type: "redeemed", student_name: "Ravi", detail: { series_title: "JEE Mock", order_amount_inr: 500, final_amount_inr: 400 } }))
      .toContain("Ravi · JEE Mock");
    expect(describeEvent({ event_type: "archived", detail: { from: "active", to: "archived" } })).toBe("active → archived");
  });
});

describe("CreateDiscount", () => {
  it("edit opens prefilled and saves the whole patch", async () => {
    handlers.get_discount = () => DISCOUNT;
    handlers.update_discount = () => null;
    const navigate = vi.fn();
    render(<MemoryRouter><DiscountNavProvider value={nav("edit=d1", navigate)}><CreateDiscount /></DiscountNavProvider></MemoryRouter>);
    expect(await screen.findByDisplayValue("Diwali offer")).toBeInTheDocument();
    expect(screen.getByDisplayValue("DIWALI20")).toBeInTheDocument();
    expect(screen.getByDisplayValue("50")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(calls("update_discount")).toHaveLength(1));
    expect(calls("update_discount")[0]).toMatchObject({ p_id: "d1", p_patch: expect.objectContaining({ name: "Diwali offer", coupon_code: "DIWALI20",
      value: 20, max_discount_inr: 150, usage_limit: 50, per_user_limit: 2, min_purchase_inr: 99, scope: "all_test_series" }) });
    expect(navigate).toHaveBeenCalledWith("/admin/discounts");
  });

  it("locks the coupon code after it has been used", async () => {
    handlers.get_discount = () => ({ ...DISCOUNT, used_count: 3 });
    render(<MemoryRouter><DiscountNavProvider value={nav("edit=d1")}><CreateDiscount /></DiscountNavProvider></MemoryRouter>);
    expect(await screen.findByDisplayValue("DIWALI20")).toBeDisabled();
  });

  it("shows the server error as a toast and keeps the form", async () => {
    handlers.create_discount = () => { throw pgError("UL409", "Coupon code SAVE10 already exists.", "coupon_exists"); };
    render(<MemoryRouter><DiscountNavProvider value={nav()}><CreateDiscount /></DiscountNavProvider></MemoryRouter>);
    const inputs = screen.getAllByRole("textbox");
    fireEvent.change(inputs[0], { target: { value: "Ten off" } });
    fireEvent.change(inputs[1], { target: { value: "save10" } });
    fireEvent.change(screen.getAllByRole("spinbutton")[0], { target: { value: "10" } });
    fireEvent.click(screen.getByRole("button", { name: "Create and activate" }));
    expect((await screen.findAllByText(/already exists/)).length).toBeGreaterThan(0);
    expect(calls("create_discount")[0]).toMatchObject({ p_coupon_code: "SAVE10", p_value: 10, p_activate: true });
  });
});

describe("ManageDiscounts", () => {
  it("archives from the row menu with a toast, then refetches", async () => {
    handlers.list_discounts = () => rows([DISCOUNT]);
    handlers.get_discount_stats = () => ({ total: 1, active: 1, total_redemptions: 0, total_discount_given_inr: 0 });
    handlers.set_discount_status = () => null;
    render(<MemoryRouter><DiscountNavProvider value={nav()}><ManageDiscounts /></DiscountNavProvider></MemoryRouter>);
    expect(await screen.findByText("Diwali offer")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /more actions/i }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Archive" }));
    await waitFor(() => expect(calls("set_discount_status")[0]).toMatchObject({ p_id: "d1", p_action: "archive" }));
    expect(await screen.findByText(/"Diwali offer" archived/)).toBeInTheDocument();
    expect(calls("list_discounts").length).toBe(2);
  });

  it("shows the flash left by the form", async () => {
    handlers.list_discounts = () => [];
    setFlash('Discount "Ten off" created and active.');
    render(<MemoryRouter><DiscountNavProvider value={nav()}><ManageDiscounts /></DiscountNavProvider></MemoryRouter>);
    expect(await screen.findByText(/"Ten off" created and active/)).toBeInTheDocument();
    expect(await screen.findByText(/No discounts yet/)).toBeInTheDocument();
  });
});

describe("Discount analytics and history read the RPCs", () => {
  it("overview asks for this window and the previous one", async () => {
    handlers.get_discount_analytics = () => ({ kpis: { redemptions: 3, discount_given_inr: 120, revenue_after_discount_inr: 880, unique_students: 2 },
      active_discounts: 1, daily: [], top_discounts: [{ discount_id: "d1", name: "Diwali offer", coupon_code: "DIWALI20", redemptions: 3, discount_inr: 120, revenue_inr: 880 }] });
    render(<MemoryRouter><DiscountOverview /></MemoryRouter>);
    expect(await screen.findByText("DIWALI20")).toBeInTheDocument();
    expect(calls("get_discount_analytics")).toHaveLength(2);
  });

  it("history pages on the server with filters", async () => {
    handlers.list_discount_history = () => rows([{ id: "e1", event_type: "created", discount_name: "Diwali offer", coupon_code: "DIWALI20",
      actor_name: "Asha Admin", detail: { from: null, to: "active" }, occurred_at: "2026-12-01T05:00:00Z" }]);
    handlers.list_discounts = () => rows([DISCOUNT]);
    render(<MemoryRouter><DiscountNavProvider value={nav()}><DiscountHistory /></DiscountNavProvider></MemoryRouter>);
    expect(await screen.findByText("Created")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Event"), { target: { value: "redeemed" } });
    await waitFor(() => expect(calls("list_discount_history").at(-1)).toMatchObject({ p_event_type: "redeemed", p_page: 1 }));
  });
});

describe("PaymentOversight refund decisions", () => {
  const REFUND = { id: "r1", code: "RFD-1", student_name: "Ravi", item_title: "JEE Mock", reason: "Accidental Purchase", amount_inr: 499,
    requested_at: "2026-12-05T05:00:00Z", requested_by_role: "student", order_code: "ORD-100001", paid_inr: 499 };
  const setup = () => {
    handlers.list_transactions = () => [];
    handlers.get_refund_stats = () => ({ pending_count: 1, pending_amount_inr: 499, awaiting_gateway: 0, gateway_failed: 0 });
    handlers.list_pending_refunds = () => rows([REFUND]);
    render(<MemoryRouter><PaymentOversight /></MemoryRouter>);
  };

  it("approve records the decision, then sends the refund to Cashfree (process-refund)", async () => {
    handlers.approve_refund = () => ({ id: "r1", code: "RFD-1", status: "approved", gateway_status: "pending", next_step: "process_refund", amount_inr: 499 });
    setup();
    fireEvent.click(await screen.findByRole("button", { name: "Approve" }));
    fireEvent.click(within_dialog("Approve"));
    await waitFor(() => expect(calls("approve_refund")[0]).toMatchObject({ p_id: "r1" }));
    expect(await screen.findByText(/Approved RFD-1/)).toBeInTheDocument();
    // process-refund isn't reachable in this test (invoke returns nothing): the admin is told to retry.
    expect(screen.getByText(/couldn't be sent to Cashfree yet/)).toBeInTheDocument();
    expect(rpc.mock.calls.some(([n]) => n === "process-refund")).toBe(false);
  });

  it("reject needs a reason of 3+ characters", async () => {
    handlers.reject_refund = () => null;
    setup();
    fireEvent.click(await screen.findByRole("button", { name: "Reject" }));
    const confirm = within_dialog("Reject");
    expect(confirm).toBeDisabled();
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Test already attempted" } });
    expect(confirm).not.toBeDisabled();
    fireEvent.click(confirm);
    await waitFor(() => expect(calls("reject_refund")[0]).toMatchObject({ p_id: "r1", p_note: "Test already attempted" }));
    expect(await screen.findByText(/Rejected RFD-1/)).toBeInTheDocument();
  });

  it("a failed decision shows an error toast", async () => {
    handlers.approve_refund = () => { throw pgError("UL409", "This request is already approved.", "status"); };
    setup();
    fireEvent.click(await screen.findByRole("button", { name: "Approve" }));
    fireEvent.click(within_dialog("Approve"));
    expect(await screen.findByText(/Couldn't approve RFD-1: This request is already approved/)).toBeInTheDocument();
  });
});

// The confirm button inside the open dialog (the row has a button with the same name).
function within_dialog(name) {
  const dialog = screen.getByRole("alertdialog");
  return [...dialog.querySelectorAll("button")].find((b) => b.textContent === name);
}

describe("ledger pages", () => {
  it("TransactionHistory shows status, method and refunds; export is logged", async () => {
    handlers.list_transactions = () => rows([{ id: "p1", txn_code: "ORD-100001", order_code: "ORD-100001", paid_at: "2026-12-05T05:00:00Z", student_name: "Ravi",
      series_title: "JEE Mock", educator_name: "Meera", amount_inr: 499, status: "partially_refunded", method: "upi", refunded_inr: 100 }]);
    handlers.get_transaction_stats = () => ({ total_revenue_inr: 499, total_transactions: 1, avg_value_inr: 499, refunded_inr: 100 });
    handlers.export_transactions = () => [{ transaction_id: "ORD-100001", amount_inr: 499 }];
    URL.createObjectURL = vi.fn(() => "blob:x"); URL.revokeObjectURL = vi.fn();
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});   // jsdom can't download
    render(<MemoryRouter><TransactionHistory /></MemoryRouter>);
    expect(await screen.findByText("Partly refunded")).toBeInTheDocument();
    expect(screen.getByText("UPI")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Export CSV" }));
    expect(await screen.findByText(/Exported 1 transaction/)).toBeInTheDocument();
    expect(calls("log_export")[0]).toMatchObject({ p_page: "transaction-history", p_rows: 1 });
    expect(click).toHaveBeenCalledTimes(1);
    click.mockRestore();
  });

  it("FinancialAnalytics shows the new totals and an empty period", async () => {
    handlers.get_financial_analytics = () => ({ gross_revenue_inr: 0, net_revenue_inr: 0, transactions: 0, refunds_inr: 0, payouts_paid_inr: 0,
      gst_inr: 0, educator_earnings_inr: 0, payment_performance: { attempts: 0 }, trend: [] });
    render(<MemoryRouter><FinancialAnalytics /></MemoryRouter>);
    expect(await screen.findByText("GST collected")).toBeInTheDocument();
    expect(screen.getByText(/No payments, refunds or payouts/)).toBeInTheDocument();
  });
});

describe("contract details the clients rely on", () => {
  it("the browser has no call that marks a payment paid or refunded; refunds go through process-refund", () => {
    expect(transactionsApi.markPaid).toBeUndefined();
    expect(transactionsApi.markRefunded).toBeUndefined();
    // 20261217090000: process() asks the process-refund Edge Function (Cashfree); it records nothing itself.
    expect(typeof refundsApi.process).toBe("function");
  });

  it("UL402 is 'payment required'; UL412 (refund policy) is not a blocked account; UL403 still is", async () => {
    const e = normalizeRpcError({ code: "UL402", message: "Please buy this series.", hint: "payment_required" });
    expect(isPaymentRequired(e)).toBe(true);
    expect(e.message).toBe("Please buy this series.");
    expect(isAccountBlockedError({ code: "UL412", message: "The refund window of 7 days has passed.", hint: "window_passed" })).toBe(false);
    expect(isAccountBlockedError({ code: "UL403", message: "account_blocked" })).toBe(true);
  });
});

