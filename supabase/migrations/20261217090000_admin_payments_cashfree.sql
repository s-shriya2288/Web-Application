-- =====================================================================
-- 20261217090000_admin_payments_cashfree.sql
--
-- Payments core, part 5: what the Cashfree adapter needs, prices ready for
-- more currencies, and the refunds that are always allowed and auto-approved.
-- Needs 20261206090000..090300 (payments core). Still gateway-agnostic: no SQL
-- here calls Cashfree or reads a key; the Edge Functions do (cashfree-checkout,
-- payment-webhook, process-refund).
--
-- Decisions (lead, 17 Dec 2026)
--   * Launch in INR only, but store name, price, currency and country so other
--     countries need no rework: new table adm_series_prices (one price per
--     series and country), payments.country_code, settings pay_default_country
--     and pay_enabled_countries. Phase 1 prices still come from
--     test_series_admin.price_inr (= the IN / INR price).
--   * Refunds always allowed and auto-approved for: duplicate payment, payment
--     gateway technical error, double charge, wrong enrolment caused by a
--     platform error. refund_requests gets refund_category, auto_approved,
--     keep_access, outside_payment, gateway_payment_id.
--
-- New objects (all ours)
--   table    adm_series_prices
--   columns  payments.country_code; refund_requests.refund_category,
--            auto_approved, keep_access, outside_payment, gateway_payment_id
--   service  adm_series_price, adm_pay_capture, adm_auto_refund,
--            adm_record_refund_outcome, adm_pay_refund_job, adm_pay_order_ref
--   admin    adm_refund_policy (auto-approved refund for one of the 4 cases)
--   replaced student_request_refund (ours, 20261206090200): the 4 cases skip
--            the refund window and the "no test started" rule; a duplicate
--            payment the database can see is auto-approved.
--
-- Nothing on a lead table changes except two platform_settings rows
-- (insert ... on conflict do nothing).
-- ROLLBACK: scripts/rollback_20261217090000_admin_payments_cashfree.sql
-- =====================================================================
set search_path = public, extensions;

do $pre$
declare
  v_problems text[] := '{}';
  v_sig text;
begin
  foreach v_sig in array array['public.payments', 'public.refund_requests', 'public.test_series_admin'] loop
    if to_regclass(v_sig) is null then v_problems := v_problems || ('missing table ' || v_sig); end if;
  end loop;
  foreach v_sig in array array['public.adm_complete_payment(text,text,text,text,integer,text)',
                               'public.adm_record_refund_result(uuid,boolean,text,text)',
                               'public.adm_pay_refund_block(uuid,uuid)', 'public.adm_pay_setting(text)',
                               'public.student_request_refund(uuid,text,text)', 'public.adm_require_admin()'] loop
    if to_regprocedure(v_sig) is null then v_problems := v_problems || ('missing ' || v_sig); end if;
  end loop;
  if to_regclass('public.adm_series_prices') is not null then
    v_problems := v_problems || 'table adm_series_prices already exists'::text;
  end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
              where n.nspname = 'public' and p.proname in (
                'adm_series_price', 'adm_pay_capture', 'adm_auto_refund', 'adm_record_refund_outcome',
                'adm_pay_refund_job', 'adm_pay_order_ref', 'adm_refund_policy')) then
    v_problems := v_problems || 'a new adm_ payment function name is already in use'::text;
  end if;
  if cardinality(v_problems) > 0 then
    raise exception 'payments preflight (cashfree): %', array_to_string(v_problems, '; ');
  end if;
end $pre$;

-- ------------------------------------------------- prices per country
-- One price per series and country, in the currency's minor unit (paise for
-- INR). Not used for INR in Phase 1 (test_series_admin.price_inr is the IN
-- price); adding a country = adding rows here and the country to
-- pay_enabled_countries.
create table public.adm_series_prices (
  id            uuid primary key default gen_random_uuid(),
  series_id     uuid not null references public.test_series(id) on delete cascade,
  country_code  text not null check (country_code ~ '^[A-Z]{2}$'),
  currency      text not null check (currency ~ '^[A-Z]{3}$'),
  price_minor   integer not null check (price_minor > 0),
  is_active     boolean not null default true,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  constraint adm_series_prices_one unique (series_id, country_code)
);
alter table public.adm_series_prices enable row level security;
revoke all on table public.adm_series_prices from public, anon, authenticated;

alter table public.payments add column if not exists country_code text not null default 'IN'
  check (country_code ~ '^[A-Z]{2}$');

alter table public.refund_requests
  add column if not exists refund_category text
    check (refund_category in ('duplicate_payment', 'gateway_error', 'double_charge', 'platform_wrong_enrolment')),
  add column if not exists auto_approved boolean not null default false,
  -- true: the refund does not end the student's access (a duplicate of a payment that keeps it)
  add column if not exists keep_access boolean not null default false,
  -- true: money the gateway took that is not on the payment's totals (a second capture,
  -- or a capture whose amount didn't match the order); the payment row isn't changed
  add column if not exists outside_payment boolean not null default false,
  add column if not exists gateway_payment_id text;
create unique index if not exists refund_requests_capture_uidx on public.refund_requests (payment_id, gateway_payment_id)
  where gateway_payment_id is not null and status <> 'cancelled';

insert into public.platform_settings (key, value, description) values
  ('pay_default_country', '"IN"'::jsonb, 'Payments: country of the default price (test_series_admin.price_inr).'),
  ('pay_enabled_countries', '["IN"]'::jsonb, 'Payments: countries that can buy. Add a country together with its adm_series_prices rows.')
on conflict (key) do nothing;

-- The price of a series for a country -> {country_code, currency, price_minor, source}.
-- A country without an active row (or not enabled) gets the default price.
create function public.adm_series_price(p_series uuid, p_country text default null) returns jsonb
language plpgsql stable security definer set search_path = public, extensions as $$
declare
  v_default text := coalesce(public.adm_pay_setting('pay_default_country') #>> '{}', 'IN');
  v_country text := upper(btrim(coalesce(p_country, '')));
  v_row     public.adm_series_prices;
  v_price   numeric;
begin
  if v_country <> '' and v_country <> v_default
     and coalesce(public.adm_pay_setting('pay_enabled_countries'), '[]'::jsonb) ? v_country then
    select * into v_row from public.adm_series_prices
     where series_id = p_series and country_code = v_country and is_active;
    if found then
      return jsonb_build_object('country_code', v_row.country_code, 'currency', v_row.currency,
                                'price_minor', v_row.price_minor, 'source', 'adm_series_prices');
    end if;
  end if;
  select sa.price_inr into v_price from public.test_series_admin sa where sa.series_id = p_series;
  return jsonb_build_object('country_code', v_default,
                            'currency', coalesce(public.adm_pay_setting('pay_currency') #>> '{}', 'INR'),
                            'price_minor', round(coalesce(v_price, 0) * 100)::integer, 'source', 'default');
end $$;

-- ---------------------------------------------------- auto refunds
-- An approved refund that needs no admin decision (the lead's 4 cases).
-- Returns what process-refund needs (same keys as approve_refund, plus refund_id).
-- p_outside = true: refund money that is not on the payment's totals (amount required).
create function public.adm_auto_refund(
  p_payment_id uuid, p_category text, p_note text default null, p_amount_paise integer default null,
  p_keep_access boolean default false, p_outside boolean default false, p_gateway_payment_id text default null,
  p_requested_by uuid default null, p_requested_role text default 'system'
) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare
  p        public.payments;
  r        public.refund_requests;
  v_left   integer;
  v_amount integer;
  v_gpid   text := nullif(btrim(coalesce(p_gateway_payment_id, '')), '');
  v_role   text := coalesce(nullif(btrim(p_requested_role), ''), 'system');
begin
  if p_category is null or p_category not in ('duplicate_payment', 'gateway_error', 'double_charge', 'platform_wrong_enrolment') then
    raise exception 'Unknown refund category: %', p_category using errcode = '22023';
  end if;
  if v_role not in ('student', 'admin', 'system') then raise exception 'Unknown requester role.' using errcode = '22023'; end if;
  select * into p from public.payments where id = p_payment_id for update;
  if not found then raise exception 'Payment not found.' using errcode = 'P0002'; end if;

  -- the same capture is refunded once
  if v_gpid is not null then
    select * into r from public.refund_requests
     where payment_id = p.id and gateway_payment_id = v_gpid and status <> 'cancelled';
    if found then
      return jsonb_build_object('refund_id', r.id, 'id', r.id, 'code', r.code, 'status', r.status,
        'gateway_status', r.gateway_status, 'already_exists', true, 'payment_id', p.id, 'order_code', p.order_code,
        'gateway', p.gateway, 'gateway_order_id', p.gateway_order_id, 'amount_paise', r.amount_paise,
        'amount_inr', public.adm_paise_inr(r.amount_paise), 'currency', p.currency, 'auto_approved', r.auto_approved);
    end if;
  end if;

  if p_outside then
    if p_amount_paise is null or p_amount_paise <= 0 then
      raise exception 'Amount is required for a refund outside the payment.' using errcode = '22023';
    end if;
    v_amount := p_amount_paise;
  else
    if p.status not in ('paid', 'partially_refunded') then
      raise exception 'Only a paid payment can be refunded.' using errcode = 'UL409', hint = 'status';
    end if;
    v_left := p.total_paise - p.refunded_paise - coalesce((select sum(amount_paise) from public.refund_requests
                where payment_id = p.id and status = 'approved' and gateway_status <> 'processed' and not outside_payment), 0);
    v_amount := coalesce(p_amount_paise, v_left);
    if v_amount <= 0 or v_amount > v_left then
      raise exception 'Refund amount must be between ₹0.01 and ₹%.', public.adm_paise_inr(greatest(v_left, 0))
        using errcode = 'UL409', hint = 'over_refund';
    end if;
  end if;

  insert into public.refund_requests (payment_id, user_id, student_name, item_title, educator_name, amount_paise,
                                      reason_code, reason_text, requested_by, requested_by_role, requested_by_name,
                                      status, decided_at, decided_by_name, decision_note, gateway_status,
                                      refund_category, auto_approved, keep_access, outside_payment, gateway_payment_id)
  values (p.id, p.user_id, p.student_name, p.series_title, p.educator_name, v_amount,
          case when p_category in ('duplicate_payment', 'double_charge') then 'duplicate_charge' else 'technical_issue' end,
          nullif(left(btrim(coalesce(p_note, '')), 1000), ''), p_requested_by, v_role,
          case when p_requested_by is null then 'System' else (select full_name from public.profiles where id = p_requested_by) end,
          'approved', now(), 'Auto-approved (refund policy)',
          'Always refunded: ' || replace(p_category, '_', ' ') || '.', 'pending',
          p_category, true, coalesce(p_keep_access, false), coalesce(p_outside, false), v_gpid)
  returning * into r;

  perform public.adm_pay_audit(coalesce(p_requested_by, p.user_id), 'refund.auto_approved', p.id,
    jsonb_build_object('refund_code', r.code, 'amount_paise', v_amount, 'category', p_category,
                       'keep_access', r.keep_access, 'outside_payment', r.outside_payment, 'gateway_payment_id', v_gpid));
  perform public.adm_pay_notify(p.user_id, 'refund', 'Refund approved',
    format('A refund of ₹%s for order %s was approved automatically (%s). It usually reaches you in 5-7 working days.',
           to_char(public.adm_paise_inr(v_amount), 'FM999999990.00'), p.order_code, replace(p_category, '_', ' ')),
    null, p.id);

  return jsonb_build_object('refund_id', r.id, 'id', r.id, 'code', r.code, 'status', 'approved', 'gateway_status', 'pending',
    'already_exists', false, 'next_step', 'process_refund', 'payment_id', p.id, 'order_code', p.order_code,
    'gateway', p.gateway, 'gateway_order_id', p.gateway_order_id, 'gateway_payment_id', coalesce(v_gpid, p.gateway_payment_id),
    'amount_paise', v_amount, 'amount_inr', public.adm_paise_inr(v_amount), 'currency', p.currency,
    'auto_approved', true, 'category', p_category);
end $$;

-- The gateway's answer to an approved refund. Normal refunds go to
-- adm_record_refund_result unchanged; keep_access and outside_payment refunds
-- are recorded here without touching the student's access.
create function public.adm_record_refund_outcome(p_refund_id uuid, p_ok boolean, p_gateway_refund_id text default null,
                                                 p_error text default null) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare
  r public.refund_requests;
  p public.payments;
  v_before integer;
  v_after  integer;
  v_full   boolean;
begin
  select * into r from public.refund_requests where id = p_refund_id for update;
  if not found then raise exception 'Refund request not found.' using errcode = 'P0002'; end if;
  if not coalesce(p_ok, false) or not (r.keep_access or r.outside_payment) then
    return public.adm_record_refund_result(p_refund_id, p_ok, p_gateway_refund_id, p_error);
  end if;
  if r.status <> 'approved' then
    raise exception 'Only an approved refund can be recorded (this one is %).', r.status using errcode = 'UL409', hint = 'status';
  end if;
  if r.gateway_status = 'processed' then
    return jsonb_build_object('refund_id', r.id, 'code', r.code, 'gateway_status', r.gateway_status,
                              'already_processed', true, 'payment_id', r.payment_id);
  end if;

  select * into p from public.payments where id = r.payment_id for update;
  if not found then raise exception 'The payment of this refund no longer exists.' using errcode = 'P0002'; end if;

  if not r.outside_payment then
    if p.refunded_paise + r.amount_paise > p.total_paise then
      raise exception 'Refund exceeds the amount paid.' using errcode = 'UL409', hint = 'over_refund';
    end if;
    v_before := p.total_paise - p.refunded_paise;
    v_after := v_before - r.amount_paise;
    v_full := v_after = 0;
    update public.payments
       set refunded_paise = refunded_paise + r.amount_paise, refunded_at = now(),
           status = case when v_full then 'refunded' else 'partially_refunded' end,
           educator_earning_paise = case when v_full then 0 else round(educator_earning_paise::numeric * v_after / v_before)::integer end,
           platform_fee_paise = case when v_full then 0 else round(platform_fee_paise::numeric * v_after / v_before)::integer end
     where id = p.id
    returning * into p;
    if v_full then
      update public.discount_redemptions set status = 'released', released_at = now(), release_reason = 'refund ' || r.code
       where payment_id = p.id and status in ('reserved', 'redeemed');
    end if;
  end if;

  update public.refund_requests
     set gateway_status = 'processed', processed_at = now(), gateway_error = null,
         gateway_refund_id = coalesce(nullif(btrim(p_gateway_refund_id), ''), gateway_refund_id)
   where id = r.id;

  perform public.adm_pay_audit(coalesce(r.requested_by, p.user_id), 'payment.refunded', p.id,
    jsonb_build_object('refund_code', r.code, 'amount_paise', r.amount_paise, 'full_refund', coalesce(v_full, false),
                       'keep_access', r.keep_access, 'outside_payment', r.outside_payment,
                       'gateway_refund_id', p_gateway_refund_id));
  perform public.adm_pay_notify(p.user_id, 'refund', 'Refund processed',
    format('₹%s (order %s) has been refunded. Your access to "%s" is not affected.',
           to_char(public.adm_paise_inr(r.amount_paise), 'FM999999990.00'), p.order_code, p.series_title),
    null, p.id);

  return jsonb_build_object('refund_id', r.id, 'code', r.code, 'gateway_status', 'processed', 'already_processed', false,
                            'payment_id', p.id, 'payment_status', p.status, 'full_refund', coalesce(v_full, false),
                            'refunded_inr', public.adm_paise_inr(p.refunded_paise));
end $$;

-- ------------------------------------------------ gateway capture
-- The adapter's entry point for a successful gateway payment. Before
-- adm_complete_payment it catches the money that must go back on its own:
--   * a second capture on an order that is already paid  -> double_charge
--   * a capture whose amount differs from the order        -> gateway_error
--   * a capture on an older order of a series the student
--     already bought through a newer order (two tabs)      -> duplicate_payment
-- Each makes an auto-approved refund (returned under "refund") and keeps the
-- student's access as it is. Everything else is adm_complete_payment.
create function public.adm_pay_capture(
  p_gateway text, p_order_id text, p_gateway_payment_id text, p_method text,
  p_amount_paise integer, p_event_id text default null
) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare
  p        public.payments;
  v_gw     text := lower(btrim(coalesce(p_gateway, '')));
  v_gpid   text := nullif(btrim(coalesce(p_gateway_payment_id, '')), '');
  v_method text := lower(btrim(coalesce(p_method, 'other')));
  v_refund jsonb;
  v_result jsonb;
  v_case   text;
begin
  if v_gpid is null then raise exception 'Gateway payment id is required.' using errcode = '22023'; end if;
  if p_amount_paise is null or p_amount_paise <= 0 then raise exception 'Amount must be positive paise.' using errcode = '22023'; end if;
  if v_method not in ('upi', 'card', 'netbanking', 'wallet', 'other') then v_method := 'other'; end if;

  select * into p from public.payments where gateway = v_gw and gateway_order_id = btrim(coalesce(p_order_id, '')) for update;
  if not found then raise exception 'No payment for this gateway order.' using errcode = 'P0002'; end if;

  if p.status in ('paid', 'partially_refunded', 'refunded') and p.gateway_payment_id is distinct from v_gpid then
    v_case := 'double_charge';
    v_refund := public.adm_auto_refund(p.id, 'double_charge', 'Second capture ' || v_gpid || ' on a paid order.',
                                       p_amount_paise, true, true, v_gpid);
  elsif p.status in ('created', 'pending', 'failed', 'expired') and p_amount_paise <> p.total_paise then
    v_case := 'gateway_error';
    update public.payments
       set status = case when status in ('created', 'pending') then 'failed' else status end,
           failed_reason = format('Gateway charged %s paise for a %s paise order; refunded automatically.', p_amount_paise, p.total_paise)
     where id = p.id returning * into p;
    update public.discount_redemptions set status = 'released', released_at = now(), release_reason = 'payment_failed'
     where payment_id = p.id and status = 'reserved';
    v_refund := public.adm_auto_refund(p.id, 'gateway_error', 'Captured amount differs from the order.',
                                       p_amount_paise, true, true, v_gpid);
  elsif p.status in ('created', 'pending', 'failed', 'expired') and p.user_id is not null and p.series_id is not null
        and exists (select 1 from public.payments o
                     where o.user_id = p.user_id and o.series_id = p.series_id and o.id <> p.id
                       and o.status in ('paid', 'partially_refunded') and o.paid_at >= p.created_at) then
    v_case := 'duplicate_payment';
    update public.payments
       set status = 'paid', paid_at = now(), gateway_payment_id = v_gpid, method = v_method,
           platform_fee_paise = 0, educator_earning_paise = 0,
           failed_reason = 'Duplicate payment for a series already bought; refunded automatically.'
     where id = p.id returning * into p;
    update public.discount_redemptions set status = 'released', released_at = now(), release_reason = 'duplicate payment'
     where payment_id = p.id and status in ('reserved', 'redeemed');
    v_refund := public.adm_auto_refund(p.id, 'duplicate_payment', 'The series was already bought with another order.',
                                       null, true, false, v_gpid);
  else
    return public.adm_complete_payment(p_gateway, p_order_id, p_gateway_payment_id, p_method, p_amount_paise, p_event_id)
           || jsonb_build_object('refund', null, 'auto_refund_case', null);
  end if;

  v_result := jsonb_build_object('payment_id', p.id, 'order_code', p.order_code, 'status', p.status,
                                 'already_processed', coalesce((v_refund ->> 'already_exists')::boolean, false),
                                 'user_id', p.user_id, 'series_id', p.series_id, 'amount_paise', p_amount_paise,
                                 'auto_refund_case', v_case, 'refund', v_refund);
  if p_event_id is not null then
    update public.payment_events set payment_id = p.id, processed_at = now(), result = v_result
     where gateway = v_gw and event_id = p_event_id;
  end if;
  return v_result;
end $$;

-- What process-refund needs to send a refund (by id, or by code from a
-- gateway refund webhook). -> null when not found.
create function public.adm_pay_refund_job(p_refund_id uuid default null, p_code text default null) returns jsonb
language sql stable security definer set search_path = public, extensions as $$
  select jsonb_build_object('refund_id', r.id, 'code', r.code, 'status', r.status, 'gateway_status', r.gateway_status,
           'amount_paise', r.amount_paise, 'amount_inr', public.adm_paise_inr(r.amount_paise),
           'auto_approved', r.auto_approved, 'refund_category', r.refund_category, 'user_id', r.user_id,
           'gateway_refund_id', r.gateway_refund_id, 'reason_code', r.reason_code,
           'payment_id', p.id, 'order_code', p.order_code, 'gateway', p.gateway, 'gateway_order_id', p.gateway_order_id,
           'currency', p.currency)
    from public.refund_requests r left join public.payments p on p.id = r.payment_id
   where (p_refund_id is not null and r.id = p_refund_id)
      or (p_refund_id is null and p_code is not null and r.code = upper(btrim(p_code)))
   limit 1;
$$;

-- One payment by order code or gateway order id (for the adapter). -> null when not found.
create function public.adm_pay_order_ref(p_order_code text default null, p_gateway text default null,
                                         p_gateway_order_id text default null) returns jsonb
language sql stable security definer set search_path = public, extensions as $$
  select jsonb_build_object('payment_id', p.id, 'order_code', p.order_code, 'user_id', p.user_id, 'series_id', p.series_id,
           'status', p.status, 'gateway', p.gateway, 'gateway_order_id', p.gateway_order_id,
           'gateway_payment_id', p.gateway_payment_id, 'total_paise', p.total_paise, 'currency', p.currency,
           'expires_at', p.expires_at,
           'open_refunds', (select coalesce(jsonb_agg(r.id), '[]'::jsonb) from public.refund_requests r
                             where r.payment_id = p.id and r.status = 'approved' and r.gateway_status in ('pending', 'failed')))
    from public.payments p
   where (p_order_code is not null and p.order_code = upper(btrim(p_order_code)))
      or (p_order_code is null and p.gateway = lower(btrim(coalesce(p_gateway, ''))) and p.gateway_order_id = btrim(coalesce(p_gateway_order_id, '')))
   limit 1;
$$;

-- ------------------------------------------------------- admin RPC
-- An admin records one of the 4 always-allowed cases: the refund is approved
-- at once (no second review). Everything not yet refunded is refunded.
-- Duplicate payment / double charge keep the student's access; a gateway
-- error or a wrong enrolment by a platform error ends the access it bought.
create function public.adm_refund_policy(p_payment_id uuid, p_category text, p_note text default null) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare
  v_note text := btrim(coalesce(p_note, ''));
  v_out  jsonb;
begin
  perform public.adm_require_admin();
  if p_category is null or p_category not in ('duplicate_payment', 'gateway_error', 'double_charge', 'platform_wrong_enrolment') then
    raise exception 'Choose one of: duplicate payment, gateway error, double charge, wrong enrolment (platform error).'
      using errcode = '22023';
  end if;
  if char_length(v_note) < 3 then raise exception 'Add a short note on what happened.' using errcode = '22023'; end if;
  v_out := public.adm_auto_refund(p_payment_id, p_category, v_note, null,
                                  p_category in ('duplicate_payment', 'double_charge'), false, null, auth.uid(), 'admin');
  perform public.adm_audit('refund.auto_approved', 'refund', (v_out ->> 'refund_id')::uuid, null,
                           jsonb_build_object('payment_id', p_payment_id, 'category', p_category,
                                              'amount_paise', (v_out ->> 'amount_paise')::integer), left(v_note, 1000));
  return v_out;
end $$;

-- ---------------------------------------- student refund (replaced)
-- 20261206090200 version plus: the 4 always-allowed reasons. A student may
-- pick duplicate_charge / technical_issue at any time (no refund window, no
-- "test started" rule). A duplicate the database can see (another paid order
-- for the same series) is auto-approved and keeps access; otherwise the
-- request waits for an admin as before.
-- -> {id, code, status, amount_inr, payment_id, order_code, auto_approved}
create or replace function public.student_request_refund(p_payment_id uuid, p_reason_code text default 'other', p_reason_text text default null)
returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare
  v_uid    uuid := public.adm_student_writer_uid();
  p        public.payments;
  v_block  text;
  v_reason text := coalesce(nullif(btrim(p_reason_code), ''), 'other');
  v_text   text := nullif(left(btrim(coalesce(p_reason_text, '')), 1000), '');
  v_always boolean;
  v_auto   jsonb;
  r        public.refund_requests;
begin
  if v_reason not in ('duplicate_charge', 'technical_issue', 'not_as_described', 'accidental_purchase', 'other') then
    raise exception 'Unknown refund reason: %', v_reason using errcode = '22023';
  end if;
  v_always := v_reason in ('duplicate_charge', 'technical_issue');
  select * into p from public.payments where id = p_payment_id and user_id = v_uid for update;
  if not found then raise exception 'Order not found.' using errcode = 'P0002'; end if;
  v_block := public.adm_pay_refund_block(p.id, v_uid);
  if v_block = 'not_paid' and p.status = 'partially_refunded' and v_always then
    v_block := null;
  end if;
  if v_block = 'already_requested' then
    raise exception 'A refund request for this order is already open.' using errcode = 'UL409', hint = v_block;
  elsif v_block = 'not_paid' then
    raise exception 'Only a paid order can be refunded.' using errcode = 'UL409', hint = v_block;
  elsif v_block = 'window_passed' and not v_always then
    raise exception 'The refund window of % days has passed.', (public.adm_pay_setting('pay_refund_window_days') #>> '{}')
      using errcode = 'UL412', hint = v_block;
  elsif v_block = 'attempted' and not v_always then
    raise exception 'A refund isn''t possible after you have started a test in this series.' using errcode = 'UL412', hint = v_block;
  end if;

  if v_reason = 'duplicate_charge' and p.series_id is not null and exists (
       select 1 from public.payments o
        where o.user_id = v_uid and o.series_id = p.series_id and o.id <> p.id
          and o.status in ('paid', 'partially_refunded')
          and o.paid_at between p.paid_at - interval '1 day' and p.paid_at + interval '1 day') then
    v_auto := public.adm_auto_refund(p.id, 'duplicate_payment', coalesce(v_text, 'Student: charged twice for this series.'),
                                     null, true, false, null, v_uid, 'student');
    return jsonb_build_object('id', v_auto ->> 'refund_id', 'code', v_auto ->> 'code', 'status', 'approved',
                              'amount_inr', (v_auto ->> 'amount_inr')::numeric, 'payment_id', p.id,
                              'order_code', p.order_code, 'auto_approved', true);
  end if;

  insert into public.refund_requests (payment_id, user_id, student_name, item_title, educator_name, amount_paise,
                                      reason_code, reason_text, requested_by, requested_by_role, requested_by_name)
  values (p.id, v_uid, p.student_name, p.series_title, p.educator_name, p.total_paise - p.refunded_paise,
          v_reason, v_text, v_uid, 'student', p.student_name)
  returning * into r;
  perform public.adm_pay_audit(v_uid, 'refund.requested', p.id,
    jsonb_build_object('refund_code', r.code, 'amount_paise', r.amount_paise, 'reason_code', v_reason), v_text);
  return jsonb_build_object('id', r.id, 'code', r.code, 'status', r.status, 'amount_inr', public.adm_paise_inr(r.amount_paise),
                            'payment_id', p.id, 'order_code', p.order_code, 'auto_approved', false);
end $$;

-- ------------------------------------------------------------ grants
revoke all on function public.adm_series_price(uuid, text) from public, anon, authenticated;
revoke all on function public.adm_auto_refund(uuid, text, text, integer, boolean, boolean, text, uuid, text) from public, anon, authenticated;
revoke all on function public.adm_record_refund_outcome(uuid, boolean, text, text) from public, anon, authenticated;
revoke all on function public.adm_pay_capture(text, text, text, text, integer, text) from public, anon, authenticated;
revoke all on function public.adm_pay_refund_job(uuid, text) from public, anon, authenticated;
revoke all on function public.adm_pay_order_ref(text, text, text) from public, anon, authenticated;
revoke all on function public.adm_refund_policy(uuid, text, text) from public, anon;

grant execute on function public.adm_series_price(uuid, text) to service_role;
grant execute on function public.adm_auto_refund(uuid, text, text, integer, boolean, boolean, text, uuid, text) to service_role;
grant execute on function public.adm_record_refund_outcome(uuid, boolean, text, text) to service_role;
grant execute on function public.adm_pay_capture(text, text, text, text, integer, text) to service_role;
grant execute on function public.adm_pay_refund_job(uuid, text) to service_role;
grant execute on function public.adm_pay_order_ref(text, text, text) to service_role;
grant execute on function public.adm_refund_policy(uuid, text, text) to authenticated;
revoke all on function public.student_request_refund(uuid, text, text) from public, anon;
grant execute on function public.student_request_refund(uuid, text, text) to authenticated;
