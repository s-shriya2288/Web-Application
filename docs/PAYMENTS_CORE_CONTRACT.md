# Payments core: database contract

Migrations `20261206090000` to `20261206090300` (`supabase/migrations/2026120609xxxx_admin_payments_*.sql`).
Rollback: `scripts/rollback_20261206_admin_payments.sql`. Trial: `docs/trial_run_20261206_payments.sql`.
Cron: `scripts/admin_payments_cron.sql`. Tests: `supabase/tests/payments_core.sql`, `tests/payments-core.test.jsx`.

The core is **gateway-agnostic**: no SQL here calls a gateway, reads a key or knows a gateway's
payload format. A later gateway adapter (an Edge Function holding the service-role key and the
gateway secret) translates gateway calls and webhooks into the internal functions below.

Conventions

- Money is stored as **integer paise** (`*_paise`). RPCs that the admin pages already use return
  **rupees** (numeric, 2 decimals) under the existing `*_inr` keys. The internal API returns both.
- Dates in filters are IST calendar dates (`date`); a range `p_from..p_to` covers
  `[p_from 00:00 IST, p_to + 1 00:00 IST)`.
- Every function is `SECURITY DEFINER` with `search_path = public, extensions`.
- Paginated admin lists return `table (row_data jsonb, total_count bigint)` (same as the stubs).

---

## 1. Flow

```
checkout   adm_create_pending_payment(user, series, coupon)        -> order (pending, coupon reserved)
           [adapter creates the gateway order with amount_paise, receipt, notes]
           adm_attach_gateway_order(payment_id, gateway, order_id)
webhook    adm_record_webhook_event(gateway, event_id, type, payload)  -> is_new? (dedupe)
           adm_complete_payment(gateway, order_id, payment_id, method, amount_paise, event_id)
             -> paid, coupon redeemed, access granted / extended, student notified
           adm_fail_payment(gateway, order_id, reason, event_id)  -> failed, coupon released
cron       adm_expire_stale_payments()  every 5 min                 -> expired, coupon released
refund     student_request_refund(...) or request_refund(...) (admin)   -> refund_requests pending
           approve_refund(id, note) (admin)        -> approved, gateway_status pending, returns what to refund
           [adapter calls the gateway refund API]
           adm_record_refund_result(refund_id, ok, gateway_refund_id, error)
             full    -> payment refunded, access revoked, coupon use released, earning/fee zeroed
             partial -> payment partially_refunded, access kept, earning/fee scaled down
           reject_refund(id, note) (admin)          -> rejected, student notified
```

Payment statuses: `created` (reserved for a future two-step create; nothing writes it today),
`pending` (order made, waiting for the gateway), `paid`, `failed`, `expired`,
`partially_refunded`, `refunded`.

Transitions: `pending -> paid | failed | expired`; `failed | expired -> paid` (a late capture is
real money and is accepted); `paid -> partially_refunded -> refunded`; `paid -> refunded`.

---

## 2. Error codes

Errors are raised as Postgres exceptions. supabase-js puts the SQLSTATE in `error.code`, the
text in `error.message` and the hint in `error.hint`. Messages are readable and safe to show.

| SQLSTATE | Meaning | `hint` values |
|---|---|---|
| `UL400` | coupon can't be used (only `adm_create_pending_payment`; `student_validate_coupon` returns `valid: false` instead) | `not_found`, `inactive`, `not_started`, `expired`, `usage_limit_reached`, `below_min_purchase`, `not_applicable`, `already_used` |
| `UL402` | payment required: `student_enroll` on a paid series. Message: "Please buy this series." | `payment_required` |
| `UL412` | refund policy refuses the request (`UL403` is the existing "account blocked" code, 20261102090000) | `window_passed`, `attempted` |
| `UL409` | state conflict | `series_free`, `already_owned`, `order_attached`, `order_in_use`, `no_order`, `status`, `payment_status`, `duplicate_capture`, `already_requested`, `not_paid`, `over_refund`, `coupon_exists`, `code_used`, `archived`, `expired` |
| `UL422` | gateway amount differs from the order total | `amount_mismatch` |
| `P0002` | not found (also: another student's order) | |
| `22023` | invalid input (message says which) | |
| `42501` | not allowed: not an admin, not a student, account blocked, access revoked by an admin | `account_blocked`, `access_revoked` (when set) |

---

## 3. Settings (`platform_settings`, inserted with `on conflict do nothing`)

| key | default | meaning |
|---|---|---|
| `pay_gst_percent` | `18` | GST rate. **Confirm with the client.** |
| `pay_gst_inclusive` | `true` | `true`: the series price already includes GST; `false`: GST is added on top |
| `pay_platform_fee_percent` | `0` | platform share of the net (after GST) of a sale that has an educator. **Confirm.** |
| `pay_refund_window_days` | `7` | days after `paid_at` a student may ask for a refund |
| `pay_refund_requires_no_attempts` | `true` | no refund after the student started any test of the series since paying |
| `pay_pending_order_ttl_minutes` | `30` | a pending order expires after this |
| `pay_currency` | `"INR"` | currency code stored on each payment |

`adm_pay_setting(key) -> jsonb` returns the row's value, or the default above when the row is
missing. Changing a setting affects new orders only; each payment stores its GST rate and mode.

GST arithmetic (`adm_pay_amounts(base_paise, discount_paise)`), after = base - discount:
inclusive `gst = after - round(after * 100 / (100 + rate))`, `total = after`;
exclusive `gst = round(after * rate / 100)`, `total = after + gst`.
Platform fee: net = total - gst; no educator: fee = net, earning = 0; otherwise
fee = round(net * fee% / 100), earning = net - fee.

---

## 4. Tables

All ours, RLS on, no policies, no grants to `anon` / `authenticated` (all access is through
the functions). Every foreign key is indexed. References to `profiles` and `test_series` are
`ON DELETE SET NULL` with snapshot columns, so payments, refunds and redemptions **survive
account and series deletion**. Code sequences: `adm_payment_code_seq` (`ORD-100001`…),
`adm_discount_code_seq` (`DSC-`), `adm_refund_code_seq` (`RFD-`), `adm_payout_code_seq` (`PO-`).

### payments
| column | type | notes |
|---|---|---|
| id | uuid pk | |
| order_code | text unique | `ORD-100001`; shown to students and admins |
| user_id | uuid → profiles, set null | |
| series_id | uuid → test_series, set null | |
| student_name, student_email, series_title | text not null | snapshots at checkout |
| price_paise | int > 0 | list price at checkout |
| access_days | int | null = no expiry |
| state_code | text | `regions.code` at checkout (from `user_geo` or the institution); regional analytics |
| educator_id | uuid → profiles, set null | series creator if an educator, else the series' only educator, else null |
| educator_name | text | snapshot |
| gateway | text | null until attached; `^[a-z0-9_-]{2,30}$` |
| gateway_order_id | text | unique per gateway when set |
| gateway_payment_id | text | unique per gateway when set |
| status | text | see §1 |
| currency | text | from `pay_currency` |
| base_paise, discount_paise, gst_paise, total_paise | int | total = what the gateway must charge |
| gst_percent, gst_inclusive | numeric(5,2), bool | snapshot of the settings |
| coupon_code | text | as entered (upper case) |
| discount_id | uuid → discounts, set null | |
| method | text | `upi`, `card`, `netbanking`, `wallet`, `other` (unknown values are stored as `other`) |
| platform_fee_paise, educator_earning_paise | int | set at completion; scaled on partial refund, 0 on full refund |
| failed_reason | text | |
| expires_at, paid_at, refunded_at | timestamptz | |
| refunded_paise | int | total refunded so far (≤ total_paise) |
| created_at, updated_at | timestamptz | |

### payment_events
`id`, `gateway`, `event_id` (unique with gateway), `type`, `payload jsonb`, `payment_id` (→ payments,
set null), `received_at`, `processed_at`, `result jsonb` (the internal function's return value).

### discounts
`id`, `code` (`DSC-…`), `name` (2–120), `description` (≤1000), `coupon_code` (unique,
`^[A-Z0-9_-]{3,20}$`), `offer_type` (`percentage` | `fixed`), `percent_off` (0–100, percentage
only), `amount_off_paise` (fixed only), `max_discount_paise` (percentage only), `min_purchase_paise`,
`usage_limit` (null = unlimited), `per_user_limit` (default 1), `starts_at`, `expires_at` (null =
never), `scope` (`all_test_series` | `selected_series`), `status` (`active` | `inactive` |
`archived`), `archived_at`, `created_by` (→ profiles, set null), `created_at`, `updated_at`.
Discounts are archived, never deleted.

### discount_series
`(discount_id → discounts cascade, series_id → test_series cascade)`: the series of a
`selected_series` discount.

### discount_events
Admin actions on a discount: `event_type` `created` | `edited` | `activated` | `deactivated` |
`archived` | `restored`, `from_status`, `to_status`, `changes jsonb` (`{key: {from, to}}` for
edits), `note`, `actor_id`, `actor_name`, `created_at`.

### discount_redemptions
One per payment that used a coupon. `discount_id` (→ discounts, restrict), `payment_id` (unique),
`user_id`, `series_id`, snapshots `coupon_code`, `discount_name`, `student_name`, `series_title`,
`order_paise`, `discount_paise`, `final_paise`, `status` `reserved` → `redeemed` | `released`,
`reserved_at`, `redeemed_at`, `released_at`, `release_reason` (`superseded`, `payment_failed`,
`order_expired`, `refund RFD-…`). **Reserved and redeemed both count** against `usage_limit` and
`per_user_limit`, so limits hold while orders are open.

### refund_requests
`id`, `code` (`RFD-…`), `payment_id`, `user_id`, snapshots `student_name`, `item_title`,
`educator_name`, `amount_paise`, `reason_code` (`duplicate_charge`, `technical_issue`,
`not_as_described`, `accidental_purchase`, `other`), `reason_text`, `requested_by`,
`requested_by_role` (`student` | `admin` | `system`), `requested_by_name`, `status` (`pending` |
`approved` | `rejected` | `cancelled`), `decided_by`, `decided_by_name`, `decided_at`,
`decision_note`, `gateway_status` (`not_started` | `pending` | `processed` | `failed`),
`gateway_refund_id`, `gateway_error`, `processed_at`, `requested_at`, `updated_at`.
At most one `pending` request per payment.

### payouts (record only; no RPC and no automation yet)
`id`, `code` (`PO-…`), `educator_id`, `educator_name`, `period_start`, `period_end`,
`amount_paise`, `status` (`pending` | `processing` | `paid` | `failed` | `cancelled`),
`reference`, `failure_reason`, `paid_at`, `created_by`, `created_at`, `updated_at`.
Financial analytics read it (`payouts_paid_inr`, `pending_payouts_inr`).

---

## 5. Internal API (service_role and postgres only)

`revoke all … from public, anon, authenticated`. The browser can never call these.

### adm_create_pending_payment(p_user uuid, p_series uuid, p_coupon text default null) → jsonb
Checks: student profile exists, role student, not blocked or deleted (`42501 account_blocked`);
series exists, live and paid (`P0002`, `UL409 series_free`); not already owned (`UL409
already_owned`); not revoked by an admin (`42501 access_revoked`); coupon valid (`UL400 <reason>`).
Serialised per (user, series). If an open order already exists with the same coupon and amounts it is
**reused** (`reused: true`); otherwise the old order is expired and its coupon released.

Returns the student order JSON (§6) plus:
`reused`, `payment_id`, `amount_paise` (= total; send this to the gateway), `user_id`,
`base_paise`, `discount_paise`, `gst_paise`, `total_paise`, `student_name`, `student_email`,
`gateway`, `gateway_order_id` (null on a new order), `receipt` (= order_code),
`notes` `{payment_id, order_code}` (pass to the gateway so webhooks can be matched).

### adm_attach_gateway_order(p_payment_id uuid, p_gateway text, p_order_id text) → jsonb
`{payment_id, order_code, gateway, gateway_order_id, already_attached}`. Same order again:
`already_attached: true`. Different order: `UL409 order_attached`. Order id used by another
payment: `UL409 order_in_use`. Payment not created/pending: `UL409 status`. Bad gateway name or
order id: `22023`.

### adm_complete_payment(p_gateway text, p_order_id text, p_gateway_payment_id text, p_method text, p_amount_paise integer, p_event_id text default null) → jsonb
**Idempotent.** `{payment_id, order_code, status, already_processed, user_id, series_id,
amount_paise, access_expires_at}`.
- Already paid with the same gateway payment id: same result, `already_processed: true`, nothing changes.
- Already paid with a different id: `UL409 duplicate_capture` (refund the duplicate at the gateway).
- `p_amount_paise <> total_paise`: `UL422 amount_mismatch`; nothing changes.
- Accepted from `created`, `pending`, `failed`, `expired`.
- Effects: status `paid`, `paid_at`, method, platform fee and educator earning; redemption →
  `redeemed`; `admin_series_enrollments` row created, or renewed (an active expiry is extended by
  `access_days`; a revocation is cleared); `audit_logs` `payment.completed` (actor = the student);
  notification category `payment` (best effort, never fails the payment); the `payment_events`
  row (if `p_event_id`) gets `payment_id`, `processed_at`, `result`.

### adm_fail_payment(p_gateway text, p_order_id text, p_reason text default null, p_event_id text default null) → jsonb
`{payment_id, order_code, status, changed}`. Only `created`/`pending` change (to `failed`, coupon
released); a failure after success or expiry changes nothing (`changed: false`).

### adm_expire_stale_payments() → int
Unpaid (`created`/`pending`) orders past `expires_at` → `expired`, reservations released. Returns
the number expired. Uses `skip locked`. Scheduled every 5 minutes by `scripts/admin_payments_cron.sql`.

### adm_record_webhook_event(p_gateway text, p_event_id text, p_type text, p_payload jsonb default '{}') → jsonb
`{is_new, id, processed_at, payment_id}`. `is_new: false` with `processed_at` set means "already
handled: answer 200 and stop". `is_new: false` with `processed_at` null means an earlier delivery
failed midway; process it again (the internal functions are idempotent).

### adm_record_refund_result(p_refund_id uuid, p_ok boolean, p_gateway_refund_id text default null, p_error text default null) → jsonb
Only for an `approved` request (`UL409 status` otherwise). Idempotent once processed
(`already_processed: true`).
- `p_ok = false`: `gateway_status = failed`, `gateway_error`; returns `{refund_id, code, gateway_status: 'failed', already_processed: false, payment_id}`. The admin can retry the process step.
- `p_ok = true`: returns `{refund_id, code, gateway_status: 'processed', already_processed, payment_id, payment_status, full_refund, refunded_inr}`.
  Full (nothing left to refund): payment `refunded`, enrolment revoked (`revoke_reason = 'refund RFD-…'`;
  the student can buy again), redemption released, earning and fee set to 0.
  Partial: `partially_refunded`, access kept, earning and fee scaled by the share left,
  `admin_series_enrollments.amount_paid` updated. Over-refund: `UL409 over_refund`.
  Audit `payment.refunded`; notification category `refund`.

### mark_payment_paid(p_payment_id uuid, p_gateway_payment_id text, p_method text, p_paid_at timestamptz, p_platform_fee_inr numeric) → text
Replaced stub; **now service_role only** (was granted to authenticated). Wrapper over
`adm_complete_payment` for an attached order (`UL409 no_order` otherwise). `p_paid_at` and
`p_platform_fee_inr` are ignored. Returns the order code.

### mark_payment_refunded(p_payment_id uuid, p_amount numeric default null, p_reason text default null) → void
Replaced stub; **service_role only**. For a refund made outside the admin flow (e.g. on the gateway
dashboard): records an approved `system` refund of `p_amount` rupees (null = everything left) and
its processed result.

### Helpers (no browser grants)
`adm_pay_setting(text)`, `adm_paise_inr(numeric)`, `adm_pay_amounts(int, int)`,
`adm_pay_coupon_check(discount uuid, user uuid, series uuid, base_paise int, exclude_payment uuid)`
→ `{valid, reason, discount_paise, min_purchase_inr?}`,
`adm_pay_quote(user, series, code, lock bool, exclude_payment uuid)` → `adm_pay_amounts` keys +
`{series_id, series_title, access_days, price_paise, price_inr, coupon: {code, discount_id, valid, reason, min_purchase_inr} | null}`,
`adm_pay_refund_block(payment, user)` → null | `not_paid` | `already_requested` | `window_passed` | `attempted`,
`adm_pay_order_json(uuid)`, `adm_pay_notify(...)`, `adm_pay_audit(...)`,
`adm_pay_ist_start(date)`, `adm_discount_display_status(uuid)`, `adm_discount_json(uuid)`,
`adm_pay_regional_revenue(date, date)`.

---

## 6. Student RPCs (authenticated only; the student is always `auth.uid()`)

Writes and checkout steps use `adm_student_writer_uid()` (signed in, has a profile, not blocked:
`42501` otherwise), as the other student write RPCs do.

**Order JSON** (`adm_pay_order_json`; no gateway ids, fees or earnings):
`id, order_code, status, series_id, series_title, base_inr, discount_inr, gst_inr, total_inr,
refunded_inr, gst_percent, gst_inclusive, currency, coupon_code, method, access_days, created_at,
paid_at, expires_at, refunded_at, failed_reason,
refund: {id, code, status, gateway_status, amount_inr, requested_at, decided_at, note} | null` (latest request),
`refund_block`: null (may request) or a reason from `adm_pay_refund_block`.

### student_validate_coupon(p_series_id uuid, p_code text) → jsonb
Nothing is reserved. Returns `adm_pay_amounts` keys (`base_paise, discount_paise, gst_paise,
total_paise, base_inr, discount_inr, gst_inr, total_inr, gst_percent, gst_inclusive, currency`) +
`series_id, series_title, access_days, price_paise, price_inr, coupon_code, valid, reason
('no_code' when empty, else a UL400 hint value), min_purchase_inr`. An invalid coupon gives
`valid: false` and the undiscounted amounts. Series problems raise as in
`adm_create_pending_payment`.

### student_my_orders(p_page int default 1, p_size int default 10) → jsonb
`{items: [order JSON], total, page, size (1–50), total_pages}`, newest first.

### student_get_order(p_order_code text) → jsonb
Order JSON. Case-insensitive code. Another student's order or an unknown code: `P0002`.

### student_request_refund(p_payment_id uuid, p_reason_code text default 'other', p_reason_text text default null) → jsonb
`{id, code, status: 'pending', amount_inr, payment_id, order_code}`; amount = everything not yet
refunded. Refused: not own (`P0002`), `UL409 not_paid`, `UL409 already_requested`,
`UL412 window_passed`, `UL412 attempted`, unknown reason `22023`. Audit `refund.requested`.

### student_get_series(p_series_id uuid) → jsonb (replaced; previous keys unchanged)
Adds `has_access` (bool: an active enrolment) and `price` (`adm_pay_amounts` JSON for a paid
series with no discount; null when free).

### student_enroll(p_series_id uuid) → jsonb (replaced)
Unchanged for free series. A paid series raises `UL402` "Please buy this series." (hint
`payment_required`); it was `0A000`. The student pages detect it with `isPaymentRequired(error)`.

---

## 7. Admin RPCs

All start with `adm_require_admin()` (`adm_is_platform_admin()`, `42501` otherwise). Names,
parameters and return keys are the stubs' (20261025120200 etc.). **Extra** keys are marked
with +. Admin writes are audited with `adm_audit`. Exports return rows; the pages call `log_export`
after the download, as before.

### Discounts
**Discount JSON** (`adm_discount_json`): `id, code, name, description, coupon_code, offer_type,
value` (percent, or rupees for fixed), `max_discount_inr, min_purchase_inr, usage_limit,
per_user_limit+, used_count` (redeemed), `reserved_count+, left_count, discount_given_inr+,
starts_at, expires_at, scope, stored_status, display_status` (`active` | `scheduled` | `expired` |
`inactive` | `archived`; a used-up limit shows `expired`), `value_label` (`20%`, `₹100`),
`applies_to` (`All test series` or the titles), `series_ids, created_by, created_at, updated_at, archived_at`.

| function | returns |
|---|---|
| `list_discounts(p_search, p_status, p_offer_type, p_value_min, p_value_max, p_sort, p_page, p_size)` | rows of discount JSON. `p_status` filters `display_status`; sort `created_desc` (default), `created_asc`, `name_asc`, `expires_asc`, `expires_desc`, `value_desc`, `usage_desc` |
| `get_discount_stats()` | `{total` (not archived)`, active, scheduled, expired, inactive, archived, total_redemptions, total_discount_given_inr}` |
| `get_discount(p_id)` | discount JSON (null if missing) |
| `get_discount_analytics(p_from, p_to)` | `{kpis: {redemptions, discount_given_inr, revenue_after_discount_inr, avg_discount_inr, unique_students}, active_discounts, daily: [{day, redemptions, discount_inr}], top_discounts: [{discount_id, name, coupon_code, redemptions, discount_inr, revenue_inr}], by_series: [{series_id, title, redemptions, discount_inr}], by_offer_type: [{offer_type, redemptions, discount_inr}]}` |
| `create_discount(p_name, p_coupon_code, p_offer_type, p_value, p_max_discount_inr, p_min_purchase_inr, p_usage_limit, p_per_user_limit, p_starts_at, p_expires_at, p_scope, p_series_ids uuid[], p_description, p_activate)` | uuid. `22023` validation messages; `UL409 coupon_exists`; `P0002` unknown series |
| `update_discount(p_id, p_patch jsonb)` | void. Patch keys: `name, description, coupon_code, offer_type, value, max_discount_inr, min_purchase_inr, usage_limit, per_user_limit, starts_at, expires_at, scope, series_ids`; only present keys change; null clears `expires_at`, `usage_limit`, `max_discount_inr`. `UL409 archived`, `UL409 code_used` (code change after a use), `UL409 coupon_exists` |
| `set_discount_status(p_id, p_action, p_note)` | void. `activate` (`UL409 archived`, `UL409 expired`), `deactivate`, `archive`, `restore` (→ inactive; `UL409 status` if not archived). No-op when already in that state |
| `list_discount_history(p_search, p_event_type, p_discount_id, p_from, p_to, p_page, p_size)` | rows `{id, discount_id, discount_code, discount_name, coupon_code, event_type, actor_name, student_name, detail, amount, note, occurred_at}`; event types: the six admin events + `redeemed`, `released` (a redeemed use given back by a refund) |
| `export_discount_redemptions(p_from, p_to)` | table `code, name, coupon_code, student, series, order_amount_inr, discount_amount_inr, final_amount_inr, status, redeemed_at` |

### Transactions (paid, partially_refunded, refunded)
| function | returns |
|---|---|
| `list_transactions(p_search, p_from, p_to, p_educator_id, p_series_id, p_min_amount, p_max_amount, p_method, p_sort, p_page, p_size)` | rows `{id, txn_code` (= order code)`, order_code+, paid_at, student_name, series_title, educator_name, amount_inr` (total charged incl. GST)`, status+, method+, refunded_inr+}`; sort `newest`, `oldest`, `amount_asc`, `amount_desc` |
| `get_transaction_stats(same filters)` | `{total_revenue_inr, total_transactions, avg_value_inr, refunded_inr+}` |
| `get_transaction_filter_options()` | `{educators: [{id, name}], series: [{id, title}], methods: [...], min_amount_inr, max_amount_inr, first_date, last_date}` |
| `get_transaction(p_id)` (any status) | `{id, txn_code, order_code+, status+, paid_at, created_at+, expires_at+, failed_reason+, student: {id, name, email}, series: {id, title, access_days}, educator: {id, name}, amounts: {list_price_inr, discount_inr, gst_inr+, gst_percent+, gst_inclusive+, paid_inr, platform_fee_inr, educator_earning_inr, refunded_inr+, currency+}, coupon: {code, discount_id} \| null, method, gateway, gateway_order_id, gateway_payment_id, refund: {at, amount_inr} \| null, refund_requests+: [{id, code, status, gateway_status, amount_inr, requested_at}], events+: [{type, at, event_id, processed_at}]}` |
| `export_transactions(filters, p_sort)` | table `transaction_id, paid_at, student, student_email, test_series, educator, list_price_inr, discount_inr, coupon, amount_inr, method, gateway_payment_id` |

### Refunds
| function | returns |
|---|---|
| `list_pending_refunds(p_page, p_size)` | rows `{id, code, student_name, item_type ('test_series'), item_title, reason, reason_code+, educator_name, amount_inr, requested_at, requested_by_role, payment_id, txn_code+, order_code+, paid_inr+, paid_at+}`, oldest first |
| `list_refund_history(p_status, p_from, p_to, p_page, p_size)` | approved and rejected: `{id, code, item_title, item_type, student_name, requested_by_role, requested_by_name, amount_inr, requested_at, decided_at, decided_by_name, status, note, gateway_status, gateway_error, processed_at, txn_code+, order_code+}` |
| `get_refund_stats()` | `{pending_count, pending_amount_inr, approved_count, approved_amount_inr, rejected_count, gateway_failed, awaiting_gateway+}` |
| `export_refunds(p_status, p_from, p_to)` | table `refund_id, transaction_id, student, item_type, item, educator, amount_inr, reason, requested_by, requested_at, status, decided_by, decided_at, note, gateway_status` |
| `request_refund(p_payment_id, p_reason_code, p_reason_text, p_amount)` | uuid. Admin-raised (no window). `p_amount` rupees, null = all left. `UL409 status`, `UL409 already_requested`, `22023` amount |
| `approve_refund(p_id, p_note)` | **No gateway call, no money or access change.** `{id, code, status: 'approved', gateway_status: 'pending', next_step: 'process_refund', payment_id, order_code, gateway, gateway_order_id, gateway_payment_id, amount_paise, amount_inr, currency, full_refund, student_name, item_title}`. `UL409 status`, `UL409 payment_status`, `UL409 over_refund` |
| `reject_refund(p_id, p_note)` | void. Note ≥ 3 characters (`22023`). `UL409 status`. Student notified |

The `process-refund` Edge Function (not built; needs the gateway) takes `approve_refund`'s
result, calls the gateway and then `adm_record_refund_result`. Until it exists, an approved
refund stays at `gateway_status = 'pending'` and the Payment Oversight page shows "Awaiting gateway".

### Financial analytics
Gross = charged in range (a later-refunded sale still counts); refunds = processed in range;
net = gross - refunds - payouts paid.

| function | returns |
|---|---|
| `get_financial_summary(p_range, p_from, p_to)` | `{range: {key, from, to}, gross_revenue_inr, transactions, refunds_inr, payouts_paid_inr, net_revenue_inr, platform_fees_inr, pending_payouts_inr, gst_inr+, educator_earnings_inr+, payment_performance: {attempts, successful, failed, success_rate_pct}}` |
| `get_revenue_trend(p_range, p_from, p_to, p_granularity)` | table `bucket, revenue_inr, refunds_inr, payouts_inr, net_inr, transactions` |
| `get_financial_analytics(p_range, p_from, p_to)` | summary + `trend: [rows of get_revenue_trend]` |

### Regional analytics (by `payments.state_code`)
| function | returns |
|---|---|
| `get_regional_summary(p_range, p_from, p_to)` | `{range, regions_tracked, institutions, total_revenue_inr, top_region: {code, name, revenue_inr} \| null, avg_growth_pct}` |
| `get_regional_trend(p_range, p_from, p_to, p_state_code)` | table `bucket, revenue_inr, cumulative_inr, transactions` |
| `get_revenue_by_region(p_range, p_from, p_to, p_limit)` | table `state_code, region, revenue_inr, pct_of_max, pct_of_total` |
| `list_region_comparison(p_range, p_from, p_to, p_search, p_sort, p_page, p_size)` | rows `{state_code, region, city, institutions, revenue_inr, mom_pct, yoy_pct}` |
| `get_regional_filter_options()` | `{regions: [{code, name}] (first 'all'), ranges}` |

### Dashboard, navigation, reports
- `get_dashboard_revenue(p_days, p_granularity)` → `{total_inr, previous_inr, change_pct, series: [{bucket, revenue_inr}]}` (gross).
- `get_admin_nav()` → unchanged, with the `refunds` badge = pending refund requests.
- `adm_report_enrollment`, `adm_report_test_series`, `adm_report_educators`, `adm_report_students`:
  unchanged columns, revenue columns now filled from `payments` (gross, in range).

---

## 8. Account deletion

Deleting a profile (`adm_account_delete_self`, `adm_account_delete_by_admin`, the
`delete-account` / `admin-delete-student` Edge Functions) keeps every payment, refund request and
redemption: `user_id` becomes null and the snapshots keep the name, email and series title. The
enrolment row is removed with the profile (its foreign key cascades), as before.

---

## 9. Cashfree, prices per country, always-allowed refunds (20261217090000)

Gateway: **Cashfree** (lead, 17 Dec 2026; replaces the Razorpay preference in the decisions PDF).
Hosted checkout only: the browser gets a `payment_session_id` and opens Cashfree's page with the JS SDK
(`https://sdk.cashfree.com/js/v3/cashfree.js`, `redirectTarget: "_self"`). Methods offered on every order:
UPI, credit cards, debit cards, netbanking (`order_meta.payment_methods = "cc,dc,upi,nb"`).
Edge Functions: `cashfree-checkout`, `payment-webhook`, `process-refund` (docs/EDGE_FUNCTIONS.md).
Pure helpers shared with the tests: `supabase/functions/_shared/cashfree.js`.

### Flow
```
checkout  cashfree-checkout create: adm_create_pending_payment -> Cashfree POST /orders (order_id = ORD-…)
          -> adm_attach_gateway_order('cashfree', ORD-…) -> payment_session_id -> Cashfree hosted page
return    /student/payment/return?order=ORD-… -> cashfree-checkout verify (GET /orders/{id}/payments)
          -> adm_pay_capture / adm_fail_payment (same as the webhook; whichever comes first wins, both idempotent)
webhook   PAYMENT_SUCCESS -> adm_pay_capture; PAYMENT_FAILED / USER_DROPPED -> adm_fail_payment;
          REFUND_STATUS -> adm_record_refund_outcome
refund    approve_refund / adm_refund_policy / student auto-approval -> process-refund
          -> Cashfree POST /orders/{id}/refunds (refund_id = RFD-…) -> adm_record_refund_outcome (now or by webhook)
```

### Multi-currency readiness
- `adm_series_prices (series_id → test_series cascade, country_code ^[A-Z]{2}$, currency ^[A-Z]{3}$, price_minor > 0,
  is_active, unique (series_id, country_code))`: RLS on, no browser grants. Empty in Phase 1.
- `payments.country_code` (default `IN`); `payments.currency` already existed. Money columns named `*_paise` hold
  the currency's minor unit.
- Settings `pay_default_country` (`"IN"`), `pay_enabled_countries` (`["IN"]`).
- `adm_series_price(series, country) → {country_code, currency, price_minor, source}` (service role): an enabled
  country's active row, else the default (`test_series_admin.price_inr`, `pay_currency`). Phase 1 checkout still
  prices from `price_inr`; switching `adm_pay_quote` to `adm_series_price` is the step when a second country is added.

### Always-allowed, auto-approved refunds
Categories (`refund_requests.refund_category`): `duplicate_payment`, `gateway_error`, `double_charge`,
`platform_wrong_enrolment`. New columns: `auto_approved`, `keep_access` (the refund doesn't end access),
`outside_payment` (money the gateway took that isn't on the payment's totals), `gateway_payment_id` (which capture;
one refund per capture).

| Case | Who detects it | Refund | Access |
|---|---|---|---|
| Second capture on a paid order | `adm_pay_capture` | the capture, outside the payment | kept |
| Captured amount ≠ order total | `adm_pay_capture` (order → failed) | what was taken, outside the payment | none granted |
| Late capture of an older order for a series bought through a newer one (two tabs) | `adm_pay_capture` (order → paid, fee/earning 0) | all of it | kept (newer order) |
| Student: "charged twice" with another paid order for the series within a day | `student_request_refund` | all of it | kept |
| Admin: any of the four ("Policy refund" in Payment Oversight) | `adm_refund_policy` (note required) | everything not yet refunded | kept for duplicate / double charge; ended for gateway error / wrong enrolment |

`duplicate_charge` and `technical_issue` student requests skip the refund window and the "test started" rule;
when the database can't confirm a duplicate they wait for an admin as before.

### Functions (service role unless noted)
- `adm_pay_capture(gateway, order_id, gateway_payment_id, method, amount_paise, event_id)` → `adm_complete_payment`'s
  JSON plus `auto_refund_case` (`double_charge` | `gateway_error` | `duplicate_payment` | null) and `refund`
  (`adm_auto_refund`'s JSON or null). The adapter sends `refund.refund_id` to `process-refund` at once.
- `adm_auto_refund(payment, category, note, amount_paise, keep_access, outside, gateway_payment_id, requested_by, role)`
  → approve_refund-style JSON plus `refund_id`, `auto_approved`, `already_exists` (same capture again).
- `adm_record_refund_outcome(refund, ok, gateway_refund_id, error)`: `adm_record_refund_result` for ordinary refunds;
  keep_access / outside refunds are recorded without touching access.
- `adm_pay_refund_job(refund_id | code)`, `adm_pay_order_ref(order_code | gateway + gateway_order_id)`: lookups for the adapter.
- `adm_refund_policy(payment, category, note)` (authenticated; admins only inside) → auto-approved refund JSON.
- `student_request_refund` (replaced): returns `auto_approved` too.

Error codes are unchanged (`UL409 over_refund` / `status`, `22023` for an unknown category or a missing note).
