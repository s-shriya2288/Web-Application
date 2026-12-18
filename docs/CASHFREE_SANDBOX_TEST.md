# Cashfree sandbox: full test checklist

Checked 17 Dec 2026 with read-only commands (`migration list --remote`, `db push --dry-run --remote`,
`functions list`, `secrets list` names only):

- Live already: `20261130100000` and the four `20261206` payment migrations (tables, RPCs).
- Pending, a push applies all three, in this order:
  1. `20261215090000_admin_live_class_access_removed.sql` (live classes, merged on master, not payments)
  2. `20261216090000_admin_live_class_mark_removed.sql` (live classes, data only, merged on master)
  3. `20261217090000_admin_payments_cashfree.sql` (this branch)
- Functions `cashfree-checkout`, `payment-webhook`, `process-refund`: not deployed.
- Secrets: no `CASHFREE_*`. `SITE_URL` and `ALLOWED_ORIGINS` are not set either.
- The sandbox accepts `http://localhost:5173/...` as a return URL (checked), so the website runs locally
  against the live project; the public site is unchanged because this branch isn't merged or deployed.
- Each order sends `notify_url` = `.../functions/v1/payment-webhook`, so payment webhooks need no dashboard setting.
  Refund status webhooks need the URL in the dashboard (step 4); without it the refund is still read back by
  `process-refund` and the admin Retry button.

## Steps that change the live project (each needs `approved: <command>`)

Run from `Web-Application-cashfree`.

1. `supabase db push`: applies the 3 migrations above (additive; rollback scripts exist for each).
2. `supabase functions deploy cashfree-checkout payment-webhook process-refund`
3. `supabase secrets set --env-file supabase/functions/.env`: reads the sandbox keys from the git-ignored file,
   so they never appear in chat or commands. Don't set `SITE_URL` for this test (the return URL then follows the
   page's origin, `http://localhost:5173`).
4. (User, in the Cashfree dashboard, Test mode) Developers > Webhooks: add
   `https://vorgbpfwwodshxzljnyf.supabase.co/functions/v1/payment-webhook`, API version 2023-08-01, payment and
   refund events.

Not needed for the test: `scripts/admin_payments_cron.sql` (expires stale orders every few minutes; whether it
already ran can't be checked without SQL).

## Test data

- A test series: created as a draft (₹1, Paid, 30 days, one question), then **published only for the test run** and
  unpublished straight after. Payments only accept published series (`adm_live_series()`); a draft checkout says
  "Test series not found". While it's published, students can see it in the series list.
- A test student account you own (not a real student).
- A coupon for the coupon test, e.g. 50 % off, 1 use, limited to that series.

## Test run (local website: `npm run dev` with `.env` pointing at the live project)

| # | Test | How | Expect |
|---|---|---|---|
| 1 | Success + enrolment | Checkout, pay with UPI `testsuccess@gocash` or test card | Return page "Payment successful", series appears under My Test Series, order Paid in Payments & refunds |
| 2 | Failure + retry | New checkout on a second test series, UPI `testfailure@gocash` | "Payment failed" (may take ~60 s; reload the return page), no access; paying again then works |
| 3 | Abandoned | Open checkout, close the Cashfree page | Order shows "Awaiting payment"; it becomes Expired after 30 min only once the cron job runs (otherwise the next checkout replaces it) |
| 4 | Coupon | Apply the coupon, pay | Charged amount = discounted price; coupon use counted once |
| 5 | Student refund | Payments & refunds > Request refund (normal reason) | Pending in admin Payment Oversight; Approve sends it to Cashfree; status Refunded, access ends |
| 6 | Auto refund | Request refund with "I was charged twice" after paying the same series twice (second order) | Approved at once, sent to Cashfree, access kept |
| 7 | Policy refund | Admin > Payment Oversight > Policy refund (gateway error) | Refund sent, access ends, note recorded |
| 8 | Webhook | After test 1, check `payment_events` via the admin page / Cashfree dashboard webhook logs | Event recorded once, status 200 |
| 9 | Reconciliation | Compare Cashfree dashboard (Test) transactions with Payment Oversight | Every order and refund matches |

## Afterwards

- Unpublish the test series (or delete it).
- Before live mode: Deepak reviews; production keys and `CASHFREE_ENV=production` go in with a separate approval;
  set `SITE_URL` to the real site; add `sdk.cashfree.com` to the CSP in `vercel.json`.
