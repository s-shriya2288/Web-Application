-- =====================================================================
-- supabase/tests/payments_cashfree.sql
--
-- Tests for 20261217090000_admin_payments_cashfree.sql.
-- LOCAL / DISPOSABLE DATABASE ONLY (fixture rows in auth.users and lead
-- tables). One transaction, rolled back.
--
-- Covers
--   1. adm_series_price: default IN / INR; a country row is used only when
--      the country is enabled
--   2. adm_pay_capture: normal capture = adm_complete_payment (country IN stored)
--   3. double charge: a second capture on a paid order -> auto refund outside
--      the payment, access kept; asked twice -> the same refund
--   4. duplicate payment (two tabs): the late capture of a superseded order is
--      refunded in full automatically, the newer order's access stays
--   5. amount differs from the order -> order failed, gateway_error refund
--   6. adm_refund_policy: admins only, a note is required; a wrong enrolment by
--      a platform error is refunded and ends access
--   7. student_request_refund: duplicate_charge / technical_issue skip the
--      window; a duplicate the database sees is auto-approved
--   8. grants: the new service functions aren't callable by anon / authenticated
-- =====================================================================
begin;

create function pg_temp.expect_error(p_sql text, p_code text) returns void
language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when others then
    if sqlstate <> p_code then
      raise exception 'expected SQLSTATE % but got % (%) for: %', p_code, sqlstate, sqlerrm, p_sql;
    end if;
    return;
  end;
  raise exception 'expected SQLSTATE % but the call succeeded: %', p_code, p_sql;
end $$;

create function pg_temp.ok(p_cond boolean, p_what text) returns void
language plpgsql as $$
begin
  if not coalesce(p_cond, false) then raise exception 'FAILED: %', p_what; end if;
  raise notice 'ok: %', p_what;
end $$;

create function pg_temp.id(p_key text) returns uuid
language sql as $$ select nullif(current_setting('test.' || p_key, true), '')::uuid $$;

create function pg_temp.remember(p_key text, p_id uuid) returns uuid
language sql as $$ select set_config('test.' || p_key, p_id::text, true)::uuid $$;

create function pg_temp.as_user(p_user uuid) returns void
language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
$$;

create function pg_temp.as_service() returns void
language sql as $$
  select set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);
$$;

-- ------------------------------------------------------------- fixtures
do $fx$
declare
  v_admin uuid := gen_random_uuid(); v_edu uuid := gen_random_uuid();
  v_s1 uuid := gen_random_uuid(); v_s2 uuid := gen_random_uuid(); v_s3 uuid := gen_random_uuid();
  v_ser1 uuid := gen_random_uuid(); v_ser2 uuid := gen_random_uuid(); v_quiz uuid := gen_random_uuid();
  u uuid;
begin
  foreach u in array array[v_admin, v_edu, v_s1, v_s2, v_s3] loop
    insert into auth.users (id, email) values (u, 'pay-' || u || '@test.local');
  end loop;
  insert into public.profiles (id, role, full_name, email) values
    (v_admin, 'admin', 'Pay Admin', 'pay-' || v_admin || '@test.local'),
    (v_edu, 'educator', 'Asha Educator', 'pay-' || v_edu || '@test.local'),
    (v_s1, 'student', 'Riya Student', 'pay-' || v_s1 || '@test.local'),
    (v_s2, 'student', 'Kabir Student', 'pay-' || v_s2 || '@test.local'),
    (v_s3, 'student', 'Meera Student', 'pay-' || v_s3 || '@test.local');
  insert into public.adm_admin_users (user_id) values (v_admin);
  insert into public.educator_profiles (user_id, full_name, phone, location, verification_status)
  values (v_edu, 'Asha Educator', '9000000071', 'Pune', 'verified');
  perform public.adm_backfill_educator_approvals();
  insert into public.user_geo (user_id, state_code, source) values (v_s1, 'MH', 'admin');

  insert into public.test_series (id, course_id, title, is_published, is_active)
  values (v_ser1, public.adm_house_course_id(), 'JEE Mains Full Mocks', true, true),
         (v_ser2, public.adm_house_course_id(), 'NEET Biology Sprint', true, true);
  insert into public.test_series_admin (series_id, status, pricing, price_inr, access_days, created_by)
  values (v_ser1, 'published', 'paid', 499, 30, v_edu),
         (v_ser2, 'published', 'paid', 199, null, null);
  insert into public.quizzes (id, course_id, series_id, title) values (v_quiz, public.adm_house_course_id(), v_ser1, 'Mock 1');

  insert into public.discounts (name, coupon_code, offer_type, percent_off, max_discount_paise, per_user_limit)
  values ('Ten off', 'SAVE10', 'percentage', 10, 3000, 1);
  insert into public.discounts (name, coupon_code, offer_type, amount_off_paise, usage_limit, per_user_limit)
  values ('Only one', 'ONE', 'fixed', 5000, 1, 1);

  perform pg_temp.remember('admin', v_admin); perform pg_temp.remember('edu', v_edu);
  perform pg_temp.remember('s1', v_s1); perform pg_temp.remember('s2', v_s2); perform pg_temp.remember('s3', v_s3);
  perform pg_temp.remember('ser1', v_ser1); perform pg_temp.remember('ser2', v_ser2); perform pg_temp.remember('quiz', v_quiz);
end $fx$;

-- ------------------------------------------------ 1. prices per country
do $$
declare v jsonb;
begin
  v := public.adm_series_price(pg_temp.id('ser1'), null);
  perform pg_temp.ok(v ->> 'country_code' = 'IN' and v ->> 'currency' = 'INR' and (v ->> 'price_minor')::int = 49900
                     and v ->> 'source' = 'default', 'default price: IN, INR, 49900 paise');
  insert into public.adm_series_prices (series_id, country_code, currency, price_minor) values (pg_temp.id('ser1'), 'US', 'USD', 999);
  v := public.adm_series_price(pg_temp.id('ser1'), 'us');
  perform pg_temp.ok(v ->> 'source' = 'default', 'a country that is not enabled gets the default price');
  update public.platform_settings set value = '["IN", "US"]' where key = 'pay_enabled_countries';
  v := public.adm_series_price(pg_temp.id('ser1'), 'US');
  perform pg_temp.ok(v ->> 'currency' = 'USD' and (v ->> 'price_minor')::int = 999, 'enabled country: its own currency and price');
  perform pg_temp.expect_error(format('insert into public.adm_series_prices (series_id, country_code, currency, price_minor) values (%L, ''US'', ''USD'', 5)', pg_temp.id('ser1')), '23505');
  perform pg_temp.expect_error(format('insert into public.adm_series_prices (series_id, country_code, currency, price_minor) values (%L, ''usa'', ''USD'', 5)', pg_temp.id('ser1')), '23514');
  update public.platform_settings set value = '["IN"]' where key = 'pay_enabled_countries';
end $$;

-- ------------------------------------------------ 2-3. capture and double charge
do $$
declare v jsonb; v_pay uuid; v_ref uuid;
begin
  perform pg_temp.as_service();
  set local role service_role;
  v := public.adm_create_pending_payment(pg_temp.id('s1'), pg_temp.id('ser1'), null);
  v_pay := (v ->> 'payment_id')::uuid;
  perform pg_temp.remember('pay1', v_pay);
  perform public.adm_attach_gateway_order(v_pay, 'cashfree', v ->> 'order_code');
  perform pg_temp.ok((public.adm_pay_order_ref(v ->> 'order_code') ->> 'gateway_order_id') = v ->> 'order_code', 'adm_pay_order_ref by order code');
  v := public.adm_pay_capture('cashfree', v ->> 'order_code', '5001', 'upi', 49900, null);
  perform pg_temp.ok(v ->> 'status' = 'paid' and v -> 'refund' = 'null'::jsonb and v ->> 'auto_refund_case' is null, 'normal capture: paid, no refund');
  v := public.adm_pay_capture('cashfree', v ->> 'order_code', '5001', 'upi', 49900, null);
  perform pg_temp.ok((v ->> 'already_processed')::boolean, 'same capture again: already processed');

  v := public.adm_pay_capture('cashfree', v ->> 'order_code', '5002', 'card', 49900, null);
  perform pg_temp.ok(v ->> 'auto_refund_case' = 'double_charge' and (v -> 'refund' ->> 'auto_approved')::boolean
                     and v -> 'refund' ->> 'status' = 'approved', 'second capture: auto-approved double_charge refund');
  v_ref := (v -> 'refund' ->> 'refund_id')::uuid;
  v := public.adm_pay_capture('cashfree', v ->> 'order_code', '5002', 'card', 49900, null);
  perform pg_temp.ok((v -> 'refund' ->> 'refund_id')::uuid = v_ref and (v ->> 'already_processed')::boolean,
                     'the same second capture again: the same refund');
  v := public.adm_record_refund_outcome(v_ref, true, 'cf_ref_1', null);
  perform pg_temp.ok(v ->> 'gateway_status' = 'processed', 'double charge refund processed');
  v := public.adm_record_refund_outcome(v_ref, true, 'cf_ref_1', null);
  perform pg_temp.ok((v ->> 'already_processed')::boolean, 'recording it again is a no-op');
  reset role;
  perform pg_temp.ok((select status = 'paid' and refunded_paise = 0 and country_code = 'IN' from public.payments where id = v_pay),
                     'the paid order is untouched by the outside refund; country IN stored');
  perform pg_temp.ok(public.adm_student_is_enrolled(pg_temp.id('ser1'), pg_temp.id('s1')), 'access kept');
  perform pg_temp.ok((select refund_category = 'double_charge' and outside_payment and keep_access and gateway_payment_id = '5002'
                        from public.refund_requests where id = v_ref), 'refund row: category, outside, keep access, capture id');
end $$;

-- ------------------------------------------------ 4. duplicate payment (two tabs)
do $$
declare v jsonb; a jsonb; b jsonb; v_ref uuid;
begin
  perform pg_temp.as_service();
  set local role service_role;
  a := public.adm_create_pending_payment(pg_temp.id('s2'), pg_temp.id('ser2'), null);
  perform public.adm_attach_gateway_order((a ->> 'payment_id')::uuid, 'cashfree', a ->> 'order_code');
  b := public.adm_create_pending_payment(pg_temp.id('s2'), pg_temp.id('ser2'), 'SAVE10');   -- supersedes A
  perform public.adm_attach_gateway_order((b ->> 'payment_id')::uuid, 'cashfree', b ->> 'order_code');
  v := public.adm_pay_capture('cashfree', b ->> 'order_code', '6001', 'upi', (b ->> 'amount_paise')::int, null);
  perform pg_temp.ok(v ->> 'status' = 'paid' and v ->> 'auto_refund_case' is null, 'newer order B paid normally');
  v := public.adm_pay_capture('cashfree', a ->> 'order_code', '6002', 'netbanking', (a ->> 'amount_paise')::int, null);
  perform pg_temp.ok(v ->> 'auto_refund_case' = 'duplicate_payment' and v ->> 'status' = 'paid', 'late capture of A: duplicate_payment');
  perform pg_temp.ok((v -> 'refund' ->> 'amount_paise')::int = (a ->> 'amount_paise')::int, 'refund = all of A');
  v_ref := (v -> 'refund' ->> 'refund_id')::uuid;
  v := public.adm_record_refund_outcome(v_ref, true, 'cf_ref_2', null);
  reset role;
  perform pg_temp.ok((select status = 'refunded' and educator_earning_paise = 0 and platform_fee_paise = 0
                        from public.payments where id = (a ->> 'payment_id')::uuid), 'A refunded, no fee or earning');
  perform pg_temp.ok(public.adm_student_is_enrolled(pg_temp.id('ser2'), pg_temp.id('s2')), 'access from B kept');
  perform pg_temp.ok((select status from public.payments where id = (b ->> 'payment_id')::uuid) = 'paid', 'B still paid');
end $$;

-- ------------------------------------------------ 5. amount differs
do $$
declare v jsonb; c jsonb;
begin
  perform pg_temp.as_service();
  set local role service_role;
  c := public.adm_create_pending_payment(pg_temp.id('s3'), pg_temp.id('ser1'), null);
  perform public.adm_attach_gateway_order((c ->> 'payment_id')::uuid, 'cashfree', c ->> 'order_code');
  v := public.adm_pay_capture('cashfree', c ->> 'order_code', '7001', 'upi', 100, null);
  perform pg_temp.ok(v ->> 'auto_refund_case' = 'gateway_error' and (v -> 'refund' ->> 'amount_paise')::int = 100,
                     'wrong amount: gateway_error refund of what was taken');
  reset role;
  perform pg_temp.ok((select status from public.payments where id = (c ->> 'payment_id')::uuid) = 'failed', 'order failed');
  perform pg_temp.ok(not public.adm_student_is_enrolled(pg_temp.id('ser1'), pg_temp.id('s3')), 'no access granted');
end $$;

-- ------------------------------------------------ 6. admin: always-allowed refund
do $$
declare v jsonb;
begin
  perform pg_temp.as_user(pg_temp.id('s1'));
  set local role authenticated;
  perform pg_temp.expect_error(format('select public.adm_refund_policy(%L, ''platform_wrong_enrolment'', ''oops'')', pg_temp.id('pay1')), '42501');
  reset role;
  perform pg_temp.as_user(pg_temp.id('admin'));
  set local role authenticated;
  perform pg_temp.expect_error(format('select public.adm_refund_policy(%L, ''platform_wrong_enrolment'', '''')', pg_temp.id('pay1')), '22023');
  perform pg_temp.expect_error(format('select public.adm_refund_policy(%L, ''changed_mind'', ''note'')', pg_temp.id('pay1')), '22023');
  v := public.adm_refund_policy(pg_temp.id('pay1'), 'platform_wrong_enrolment', 'Enrolled in JEE instead of NEET by a bug');
  perform pg_temp.ok(v ->> 'status' = 'approved' and (v ->> 'auto_approved')::boolean and (v ->> 'amount_paise')::int = 49900,
                     'admin policy refund: approved at once, everything paid');
  reset role;
  perform pg_temp.ok((select decided_by_name from public.refund_requests where id = (v ->> 'refund_id')::uuid) = 'Pay Admin',
                     'admin policy refund: decided by the admin who sent it (20261218090000)');
  perform pg_temp.as_service();
  set local role service_role;
  v := public.adm_record_refund_outcome((v ->> 'refund_id')::uuid, true, 'cf_ref_3', null);
  reset role;
  perform pg_temp.ok(v ->> 'payment_status' = 'refunded' and (v ->> 'full_refund')::boolean, 'wrong enrolment refunded in full');
  perform pg_temp.ok(not public.adm_student_is_enrolled(pg_temp.id('ser1'), pg_temp.id('s1')), 'the wrong enrolment ends');
end $$;

-- ------------------------------------------------ 7. student requests
do $$
declare v jsonb; v_x uuid; v_y uuid;
begin
  perform pg_temp.as_service();
  set local role service_role;
  v := public.adm_create_pending_payment(pg_temp.id('s3'), pg_temp.id('ser2'), null);
  v_x := (v ->> 'payment_id')::uuid;
  perform public.adm_attach_gateway_order(v_x, 'cashfree', v ->> 'order_code');
  perform public.adm_pay_capture('cashfree', v ->> 'order_code', '8001', 'upi', (v ->> 'amount_paise')::int, null);
  reset role;
  update public.payments set paid_at = now() - interval '30 days' where id = v_x;   -- outside the 7-day window

  perform pg_temp.as_user(pg_temp.id('s3'));
  set local role authenticated;
  perform pg_temp.expect_error(format('select public.student_request_refund(%L, ''other'', null)', v_x), 'UL412');
  v := public.student_request_refund(v_x, 'technical_issue', 'Charged but the page crashed');
  perform pg_temp.ok(v ->> 'status' = 'pending' and not (v ->> 'auto_approved')::boolean,
                     'technical_issue after the window: allowed, waits for an admin');
  reset role;
  update public.refund_requests set status = 'cancelled' where id = (v ->> 'id')::uuid;

  -- a second paid order for the same series a few minutes later (two tabs, older code path)
  insert into public.payments (user_id, series_id, student_name, student_email, series_title, price_paise, status,
                               base_paise, total_paise, gateway, gateway_order_id, gateway_payment_id, paid_at)
  select user_id, series_id, student_name, student_email, series_title, price_paise, 'paid', base_paise, total_paise,
         'cashfree', 'ORD-dup', '8002', paid_at + interval '5 minutes'
    from public.payments where id = v_x
  returning id into v_y;
  perform pg_temp.as_user(pg_temp.id('s3'));
  set local role authenticated;
  v := public.student_request_refund(v_y, 'duplicate_charge', null);
  perform pg_temp.ok(v ->> 'status' = 'approved' and (v ->> 'auto_approved')::boolean, 'a duplicate the database sees: auto-approved');
  reset role;
  perform pg_temp.ok((select keep_access and refund_category = 'duplicate_payment' and requested_by_role = 'student'
                        from public.refund_requests where id = (v ->> 'id')::uuid), 'keeps access, category duplicate_payment');
end $$;

-- ------------------------------------------------ 8. grants
do $$
declare v_fn text;
begin
  foreach v_fn in array array['public.adm_series_price(uuid,text)', 'public.adm_pay_capture(text,text,text,text,integer,text)',
                              'public.adm_auto_refund(uuid,text,text,integer,boolean,boolean,text,uuid,text)',
                              'public.adm_record_refund_outcome(uuid,boolean,text,text)', 'public.adm_pay_refund_job(uuid,text)',
                              'public.adm_pay_order_ref(text,text,text)'] loop
    perform pg_temp.ok(not has_function_privilege('authenticated', v_fn, 'execute')
                       and not has_function_privilege('anon', v_fn, 'execute')
                       and has_function_privilege('service_role', v_fn, 'execute'), 'service only: ' || v_fn);
  end loop;
  perform pg_temp.ok(has_function_privilege('authenticated', 'public.adm_refund_policy(uuid,text,text)', 'execute')
                     and not has_function_privilege('anon', 'public.adm_refund_policy(uuid,text,text)', 'execute'),
                     'adm_refund_policy: authenticated (admin check inside), not anon');
  perform pg_temp.ok(not has_table_privilege('authenticated', 'public.adm_series_prices', 'select'), 'adm_series_prices: no browser access');
end $$;

do $$ begin raise notice 'ok: all cashfree payment checks passed'; end $$;
rollback;
