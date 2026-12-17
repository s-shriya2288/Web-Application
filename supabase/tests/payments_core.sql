-- =====================================================================
-- supabase/tests/payments_core.sql
--
-- Tests for 20261206090000..20261206090300 (payments core).
-- LOCAL / DISPOSABLE DATABASE ONLY. Never run it against the lead's project:
-- it inserts fixture rows into auth.users and lead tables. Everything runs in
-- one transaction and is rolled back.
--
-- Covers
--   1. settings and price maths (GST inclusive, coupon cap)
--   2. pending -> attach -> complete twice (the second is a no-op) -> enrolment
--      with the right expiry; amount mismatch refused; other capture refused
--   3. wrong status refused (attach on failed, complete on refunded)
--   4. coupon limits hold under repeated attempts; released on expiry and failure
--   5. webhook events dedupe
--   6. refunds: outside the window / after an attempt refused; one open request;
--      approve changes nothing until the gateway result; full refund revokes
--      access, partial keeps it
--   7. a student can't read another student's order
--   8. anon / authenticated can't execute the internal functions
--   9. student_enroll on a paid series: UL402 "Please buy this series.";
--      student_get_series price + has_access
--  10. admin RPCs: admin only, real numbers (transactions, refunds, financial,
--      regional, dashboard, nav badge, discounts, reports)
--  11. deleting the account (the real admin path, then a hard profile delete)
--      keeps the payments and their snapshots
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

-- ------------------------------------------------ 1. settings and price maths
do $$
declare v jsonb;
begin
  perform pg_temp.ok((select count(*) from public.platform_settings where key like 'pay\_%' escape '\') >= 7, 'the seven pay_ settings (20261217090000 adds two)');
  perform pg_temp.ok((public.adm_pay_setting('pay_gst_percent') #>> '{}')::numeric = 18, 'GST default 18');
  v := public.adm_pay_amounts(49900, 0);
  perform pg_temp.ok((v ->> 'gst_paise')::int = 7612 and (v ->> 'total_paise')::int = 49900, 'GST inclusive: 7612 of 49900 paise');
  update public.platform_settings set value = 'false' where key = 'pay_gst_inclusive';
  v := public.adm_pay_amounts(10000, 1000);
  perform pg_temp.ok((v ->> 'gst_paise')::int = 1620 and (v ->> 'total_paise')::int = 10620, 'GST exclusive is added on top');
  update public.platform_settings set value = 'true' where key = 'pay_gst_inclusive';

  perform pg_temp.as_user(pg_temp.id('s1'));
  set local role authenticated;
  v := public.student_validate_coupon(pg_temp.id('ser1'), ' save10 ');
  perform pg_temp.ok((v ->> 'valid')::boolean and (v ->> 'discount_paise')::int = 3000 and (v ->> 'total_inr')::numeric = 469,
                     'coupon: 10% capped at Rs 30 -> Rs 469');
  v := public.student_validate_coupon(pg_temp.id('ser1'), 'NOPE');
  perform pg_temp.ok(not (v ->> 'valid')::boolean and v ->> 'reason' = 'not_found' and (v ->> 'total_inr')::numeric = 499,
                     'unknown coupon: full price, reason not_found');
  perform pg_temp.expect_error(format('select public.student_enroll(%L)', pg_temp.id('ser1')), 'UL402');
  begin
    perform public.student_enroll(pg_temp.id('ser1'));
  exception when others then
    perform pg_temp.ok(sqlerrm = 'Please buy this series.', 'student_enroll message: Please buy this series.');
  end;
  v := public.student_get_series(pg_temp.id('ser1'));
  perform pg_temp.ok(not (v ->> 'has_access')::boolean and (v -> 'price' ->> 'total_inr')::numeric = 499
                     and (v -> 'price' ->> 'gst_inr')::numeric = 76.12, 'student_get_series: price breakdown, no access');
  reset role;
end $$;

-- ------------------------------------------ 2. pending -> complete (twice)
do $$
declare v jsonb; v2 jsonb; v_pay uuid; v_exp timestamptz;
begin
  perform pg_temp.as_service();
  set local role service_role;
  v := public.adm_create_pending_payment(pg_temp.id('s1'), pg_temp.id('ser1'), 'save10');
  v_pay := (v ->> 'payment_id')::uuid;
  perform pg_temp.remember('pay1', v_pay);
  perform pg_temp.ok(v ->> 'status' = 'pending' and (v ->> 'amount_paise')::int = 46900 and not (v ->> 'reused')::boolean
                     and v ->> 'order_code' like 'ORD-%', 'pending payment: Rs 469 with SAVE10');
  v2 := public.adm_create_pending_payment(pg_temp.id('s1'), pg_temp.id('ser1'), 'SAVE10');
  perform pg_temp.ok((v2 ->> 'reused')::boolean and (v2 ->> 'payment_id')::uuid = v_pay, 'the same checkout again reuses the order');
  perform pg_temp.ok((select count(*) from public.discount_redemptions where payment_id = v_pay and status = 'reserved') = 1,
                     'the coupon is reserved once');

  v := public.adm_attach_gateway_order(v_pay, 'TestPay', 'order_A');
  perform pg_temp.ok(not (v ->> 'already_attached')::boolean, 'gateway order attached');
  v := public.adm_attach_gateway_order(v_pay, 'testpay', 'order_A');
  perform pg_temp.ok((v ->> 'already_attached')::boolean, 'attaching the same order again is a no-op');
  perform pg_temp.expect_error(format('select public.adm_attach_gateway_order(%L, %L, %L)', v_pay, 'testpay', 'order_B'), 'UL409');

  perform pg_temp.expect_error('select public.adm_complete_payment(''testpay'', ''order_A'', ''pay_1'', ''upi'', 49900, null)', 'UL422');
  perform pg_temp.expect_error('select public.adm_complete_payment(''testpay'', ''order_X'', ''pay_1'', ''upi'', 46900, null)', 'P0002');

  perform public.adm_record_webhook_event('testpay', 'evt_1', 'payment.captured', '{"x":1}');
  v := public.adm_complete_payment('testpay', 'order_A', 'pay_1', 'UPI', 46900, 'evt_1');
  perform pg_temp.ok(v ->> 'status' = 'paid' and not (v ->> 'already_processed')::boolean, 'completed: paid');
  reset role;

  select expires_at into v_exp from public.admin_series_enrollments where series_id = pg_temp.id('ser1') and student_id = pg_temp.id('s1');
  perform pg_temp.ok(v_exp between now() + interval '29 days 23 hours' and now() + interval '30 days 1 hour',
                     'enrolment expires after access_days (30)');
  perform pg_temp.ok((select amount_paid from public.admin_series_enrollments
                       where series_id = pg_temp.id('ser1') and student_id = pg_temp.id('s1')) = 469, 'enrolment amount_paid Rs 469');
  perform pg_temp.ok((select status from public.discount_redemptions where payment_id = v_pay) = 'redeemed', 'coupon redeemed');
  perform pg_temp.ok((select method = 'upi' and platform_fee_paise = 0 and educator_earning_paise = total_paise - gst_paise
                        and educator_id = pg_temp.id('edu') and state_code = 'MH'
                        from public.payments where id = v_pay), 'fee 0% -> the educator earns the net of GST; state MH snapshot');
  perform pg_temp.ok((select processed_at is not null and payment_id = v_pay from public.payment_events where event_id = 'evt_1'),
                     'webhook event marked processed');
  perform pg_temp.ok(exists (select 1 from public.audit_logs where action = 'payment.completed' and target_id = v_pay),
                     'audited payment.completed');
  perform pg_temp.ok(exists (select 1 from public.notifications where reference_id = v_pay and category = 'payment'),
                     'student notified (category payment)');

  perform pg_temp.as_service();
  set local role service_role;
  v := public.adm_complete_payment('testpay', 'order_A', 'pay_1', 'upi', 46900, 'evt_1');
  perform pg_temp.ok((v ->> 'already_processed')::boolean and v ->> 'order_code' = (v2 ->> 'order_code'), 'second completion: a no-op');
  perform pg_temp.expect_error('select public.adm_complete_payment(''testpay'', ''order_A'', ''pay_2'', ''upi'', 46900, null)', 'UL409');
  v := public.adm_fail_payment('testpay', 'order_A', 'late failure', null);
  perform pg_temp.ok(not (v ->> 'changed')::boolean and v ->> 'status' = 'paid', 'a failure after success changes nothing');
  perform pg_temp.expect_error(format('select public.adm_create_pending_payment(%L, %L, null)', pg_temp.id('s1'), pg_temp.id('ser1')), 'UL409');
  reset role;
  perform pg_temp.ok((select count(*) from public.admin_series_enrollments
                       where series_id = pg_temp.id('ser1') and student_id = pg_temp.id('s1')) = 1
                     and (select expires_at from public.admin_series_enrollments
                           where series_id = pg_temp.id('ser1') and student_id = pg_temp.id('s1')) = v_exp,
                     'still one enrolment, expiry unchanged');
end $$;

-- ------------------------------------------------- 3 + 4. status and coupons
do $$
declare v jsonb; v_p2 uuid; v_p3 uuid;
begin
  perform pg_temp.as_service();
  set local role service_role;
  v := public.adm_create_pending_payment(pg_temp.id('s2'), pg_temp.id('ser1'), 'ONE');
  v_p2 := (v ->> 'payment_id')::uuid;
  perform pg_temp.ok((v ->> 'discount_paise')::int = 5000, 'ONE: Rs 50 off');
  v := public.adm_create_pending_payment(pg_temp.id('s2'), pg_temp.id('ser1'), 'ONE');
  perform pg_temp.ok((v ->> 'reused')::boolean, 'repeated attempt by the same student reuses the order');
  perform pg_temp.expect_error(format('select public.adm_create_pending_payment(%L, %L, %L)', pg_temp.id('s3'), pg_temp.id('ser1'), 'ONE'), 'UL400');
  perform pg_temp.expect_error(format('select public.adm_create_pending_payment(%L, %L, %L)', pg_temp.id('s3'), pg_temp.id('ser1'), 'ONE'), 'UL400');
  reset role;
  perform pg_temp.ok((select count(*) from public.discount_redemptions r join public.discounts d on d.id = r.discount_id
                       where d.coupon_code = 'ONE' and r.status in ('reserved', 'redeemed')) = 1,
                     'usage limit 1 holds: one reservation after repeated attempts');

  update public.payments set expires_at = now() - interval '1 minute' where id = v_p2;
  perform pg_temp.ok(public.adm_expire_stale_payments() = 1, 'cron expires the stale order');
  perform pg_temp.ok((select status from public.payments where id = v_p2) = 'expired'
                     and (select status from public.discount_redemptions where payment_id = v_p2) = 'released',
                     'expiry releases the coupon');

  perform pg_temp.as_service();
  set local role service_role;
  v := public.adm_create_pending_payment(pg_temp.id('s3'), pg_temp.id('ser1'), 'ONE');
  v_p3 := (v ->> 'payment_id')::uuid;
  perform public.adm_attach_gateway_order(v_p3, 'testpay', 'order_C');
  v := public.adm_fail_payment('testpay', 'order_C', 'card declined', 'evt_fail');
  perform pg_temp.ok((v ->> 'changed')::boolean and v ->> 'status' = 'failed', 'payment failed');
  perform pg_temp.expect_error(format('select public.adm_attach_gateway_order(%L, %L, %L)', v_p3, 'testpay', 'order_D'), 'UL409');
  reset role;
  perform pg_temp.ok((select status from public.discount_redemptions where payment_id = v_p3) = 'released', 'failure releases the coupon');
  perform pg_temp.ok((select count(*) from public.discount_redemptions r join public.discounts d on d.id = r.discount_id
                       where d.coupon_code = 'ONE' and r.status in ('reserved', 'redeemed')) = 0, 'ONE is free again');
end $$;

-- ------------------------------------------------------- 5. webhook dedupe
do $$
declare a jsonb; b jsonb;
begin
  perform pg_temp.as_service();
  set local role service_role;
  a := public.adm_record_webhook_event('testpay', 'evt_dup', 'payment.captured', '{}');
  b := public.adm_record_webhook_event('testpay', 'evt_dup', 'payment.captured', '{}');
  reset role;
  perform pg_temp.ok((a ->> 'is_new')::boolean and not (b ->> 'is_new')::boolean and a ->> 'id' = b ->> 'id', 'the same event is new only once');
end $$;

-- ---------------------------------------------------------------- 6. refunds
do $$
declare v jsonb; v_pay uuid := pg_temp.id('pay1'); v_r uuid; v_p4 uuid;
begin
  -- outside the window
  update public.payments set paid_at = now() - interval '8 days' where id = v_pay;
  perform pg_temp.as_user(pg_temp.id('s1'));
  set local role authenticated;
  perform pg_temp.expect_error(format('select public.student_request_refund(%L, %L, null)', v_pay, 'other'), 'UL412');
  reset role;
  update public.payments set paid_at = now() - interval '1 hour' where id = v_pay;
  -- after an attempt
  insert into public.quiz_attempts (quiz_id, student_id, attempt_number, started_at)
  values (pg_temp.id('quiz'), pg_temp.id('s1'), 1, now());
  set local role authenticated;
  perform pg_temp.expect_error(format('select public.student_request_refund(%L, %L, null)', v_pay, 'other'), 'UL412');
  reset role;
  delete from public.quiz_attempts where student_id = pg_temp.id('s1');
  -- another student's payment is not found
  perform pg_temp.as_user(pg_temp.id('s2'));
  set local role authenticated;
  perform pg_temp.expect_error(format('select public.student_request_refund(%L, %L, null)', v_pay, 'other'), 'P0002');
  reset role;

  perform pg_temp.as_user(pg_temp.id('s1'));
  set local role authenticated;
  v := public.student_request_refund(v_pay, 'accidental_purchase', 'Bought the wrong one');
  perform pg_temp.ok(v ->> 'status' = 'pending' and (v ->> 'amount_inr')::numeric = 469, 'refund requested: Rs 469');
  perform pg_temp.expect_error(format('select public.student_request_refund(%L, %L, null)', v_pay, 'other'), 'UL409');
  reset role;
  v_r := (v ->> 'id')::uuid;

  -- a student is not an admin
  perform pg_temp.as_user(pg_temp.id('s1'));
  set local role authenticated;
  perform pg_temp.expect_error(format('select public.approve_refund(%L, null)', v_r), '42501');
  reset role;

  perform pg_temp.as_user(pg_temp.id('admin'));
  set local role authenticated;
  perform pg_temp.ok((public.get_refund_stats() ->> 'pending_count')::int = 1, 'admin sees one pending refund');
  perform pg_temp.ok(exists (select 1 from jsonb_array_elements(public.get_admin_nav()) x
                              where x ->> 'key' = 'refund_management' and (x ->> 'badge')::int = 1), 'nav: refunds badge 1');
  perform pg_temp.ok(exists (select 1 from public.list_pending_refunds(1, 20) x where x.row_data ->> 'code' like 'RFD-%'
                               and x.row_data ->> 'txn_code' like 'ORD-%'), 'pending list has the request and its order code');
  v := public.approve_refund(v_r, 'OK');
  perform pg_temp.ok(v ->> 'next_step' = 'process_refund' and v ->> 'gateway_payment_id' = 'pay_1' and (v ->> 'amount_paise')::int = 46900
                     and (v ->> 'full_refund')::boolean, 'approve returns what process-refund needs');
  reset role;
  perform pg_temp.ok((select status from public.payments where id = v_pay) = 'paid'
                     and public.adm_student_is_enrolled(pg_temp.id('ser1'), pg_temp.id('s1')),
                     'approve alone changes neither the payment nor access');

  perform pg_temp.as_service();
  set local role service_role;
  v := public.adm_record_refund_result(v_r, false, null, 'gateway timeout');
  perform pg_temp.ok(v ->> 'gateway_status' = 'failed', 'a failed gateway refund is recorded');
  v := public.adm_record_refund_result(v_r, true, 'rfnd_1', null);
  perform pg_temp.ok((v ->> 'full_refund')::boolean and v ->> 'payment_status' = 'refunded', 'full refund recorded');
  v := public.adm_record_refund_result(v_r, true, 'rfnd_1', null);
  perform pg_temp.ok((v ->> 'already_processed')::boolean, 'recording the result again is a no-op');
  perform pg_temp.expect_error('select public.adm_complete_payment(''testpay'', ''order_A'', ''pay_9'', ''upi'', 46900, null)', 'UL409');
  reset role;
  perform pg_temp.ok(not public.adm_student_is_enrolled(pg_temp.id('ser1'), pg_temp.id('s1')), 'full refund revokes access');
  perform pg_temp.ok((select educator_earning_paise = 0 and platform_fee_paise = 0 and refunded_paise = total_paise
                        from public.payments where id = v_pay), 'full refund reverses the educator earning');
  perform pg_temp.ok((select status from public.discount_redemptions where payment_id = v_pay) = 'released', 'full refund gives the coupon use back');

  -- partial refund keeps access (s2 buys series 2, no coupon, no expiry)
  perform pg_temp.as_service();
  set local role service_role;
  v := public.adm_create_pending_payment(pg_temp.id('s2'), pg_temp.id('ser2'), null);
  v_p4 := (v ->> 'payment_id')::uuid;
  perform pg_temp.remember('pay4', v_p4);
  perform public.adm_attach_gateway_order(v_p4, 'testpay', 'order_E');
  perform public.adm_complete_payment('testpay', 'order_E', 'pay_4', 'online', (v ->> 'amount_paise')::int, null);
  reset role;
  perform pg_temp.ok((select method from public.payments where id = v_p4) = 'other', 'an unknown method ("online") is stored as other');
  perform pg_temp.ok((select educator_id is null and platform_fee_paise = total_paise - gst_paise and educator_earning_paise = 0
                        from public.payments where id = v_p4), 'no educator: the platform keeps the net');
  perform pg_temp.as_user(pg_temp.id('admin'));
  set local role authenticated;
  v_r := public.request_refund(v_p4, 'technical_issue', 'Partial goodwill', 50);
  perform public.approve_refund(v_r, null);
  perform pg_temp.expect_error(format('select public.reject_refund(%L, %L)', v_r, 'no'), '22023');
  reset role;
  perform pg_temp.as_service();
  set local role service_role;
  v := public.adm_record_refund_result(v_r, true, 'rfnd_2', null);
  reset role;
  perform pg_temp.ok(v ->> 'payment_status' = 'partially_refunded' and not (v ->> 'full_refund')::boolean, 'partial refund recorded');
  perform pg_temp.ok(public.adm_student_is_enrolled(pg_temp.id('ser2'), pg_temp.id('s2')), 'partial refund keeps access');
end $$;

-- --------------------------------------------- 7. orders are private
do $$
declare v jsonb; v_code text := (select order_code from public.payments where id = pg_temp.id('pay1'));
begin
  perform pg_temp.as_user(pg_temp.id('s2'));
  set local role authenticated;
  perform pg_temp.expect_error(format('select public.student_get_order(%L)', v_code), 'P0002');
  v := public.student_my_orders(1, 10);
  perform pg_temp.ok(not exists (select 1 from jsonb_array_elements(v -> 'items') x where x ->> 'order_code' = v_code),
                     'another student''s order is not in my orders');
  reset role;
  perform pg_temp.as_user(pg_temp.id('s1'));
  set local role authenticated;
  v := public.student_get_order(lower(v_code));
  perform pg_temp.ok(v ->> 'status' = 'refunded' and v -> 'refund' ->> 'gateway_status' = 'processed'
                     and not (v ? 'gateway_payment_id') and not (v ? 'educator_earning_inr'),
                     'the owner reads the order, without gateway ids or earnings');
  reset role;
end $$;

-- --------------------------------------------- 8. internal functions locked
do $$
declare f text;
begin
  foreach f in array array[
    'public.adm_create_pending_payment(uuid,uuid,text)', 'public.adm_attach_gateway_order(uuid,text,text)',
    'public.adm_complete_payment(text,text,text,text,integer,text)', 'public.adm_fail_payment(text,text,text,text)',
    'public.adm_expire_stale_payments()', 'public.adm_record_webhook_event(text,text,text,jsonb)',
    'public.adm_record_refund_result(uuid,boolean,text,text)', 'public.mark_payment_paid(uuid,text,text,timestamp with time zone,numeric)',
    'public.mark_payment_refunded(uuid,numeric,text)', 'public.adm_pay_quote(uuid,uuid,text,boolean,uuid)'] loop
    perform pg_temp.ok(not has_function_privilege('anon', f, 'execute') and not has_function_privilege('authenticated', f, 'execute'),
                       'anon and authenticated cannot execute ' || f);
  end loop;
  perform pg_temp.ok(has_function_privilege('service_role', 'public.adm_complete_payment(text,text,text,text,integer,text)', 'execute'),
                     'service_role can complete payments');
  foreach f in array array['public.student_validate_coupon(uuid,text)', 'public.student_my_orders(integer,integer)',
                           'public.student_get_order(text)', 'public.student_request_refund(uuid,text,text)'] loop
    perform pg_temp.ok(not has_function_privilege('anon', f, 'execute') and has_function_privilege('authenticated', f, 'execute'),
                       'student RPC is authenticated only: ' || f);
  end loop;
  perform pg_temp.ok(not has_table_privilege('authenticated', 'public.payments', 'select')
                     and not has_table_privilege('anon', 'public.discounts', 'select'), 'no table grants to browser roles');

  perform pg_temp.as_user(pg_temp.id('s1'));
  set local role authenticated;
  perform pg_temp.expect_error('select public.adm_complete_payment(''testpay'', ''order_A'', ''pay_1'', ''upi'', 46900, null)', '42501');
  perform pg_temp.expect_error(format('select public.mark_payment_paid(%L, %L)', pg_temp.id('pay1'), 'x'), '42501');
  perform pg_temp.expect_error('select * from public.list_transactions()', '42501');
  reset role;
end $$;

-- ------------------------------------------------------ 10. admin RPCs
do $$
declare v jsonb; v_id uuid; n int;
begin
  perform pg_temp.as_user(pg_temp.id('admin'));
  set local role authenticated;
  select count(*) into n from public.list_transactions();
  perform pg_temp.ok(n = 2, 'ledger: two paid payments');
  v := public.get_transaction_stats();
  perform pg_temp.ok((v ->> 'total_transactions')::int = 2 and (v ->> 'total_revenue_inr')::numeric = 668, 'stats: Rs 469 + Rs 199');
  v := public.get_transaction(pg_temp.id('pay1'));
  perform pg_temp.ok(v ->> 'status' = 'refunded' and (v -> 'amounts' ->> 'gst_inr')::numeric > 0
                     and jsonb_array_length(v -> 'events') = 1, 'transaction detail with GST and its webhook event');
  v := public.get_transaction_filter_options();
  perform pg_temp.ok(jsonb_array_length(v -> 'series') = 2 and (v ->> 'max_amount_inr')::numeric = 469, 'filter options');
  select count(*) into n from public.export_transactions(p_search => 'riya');
  perform pg_temp.ok(n = 1, 'export filters by student name');

  v := public.get_financial_summary('last_30_days');
  perform pg_temp.ok((v ->> 'gross_revenue_inr')::numeric = 668 and (v ->> 'refunds_inr')::numeric = 519
                     and (v ->> 'net_revenue_inr')::numeric = 149
                     and (v -> 'payment_performance' ->> 'failed')::int = 1, 'financial summary: gross 668, refunds 519, net 149');
  perform pg_temp.ok(jsonb_array_length(public.get_financial_analytics('last_7_days') -> 'trend') = 7, 'trend has 7 daily buckets');
  v := public.get_regional_summary('last_30_days');
  perform pg_temp.ok((v ->> 'total_revenue_inr')::numeric = 469 and v -> 'top_region' ->> 'code' = 'MH', 'regional: Maharashtra Rs 469');
  perform pg_temp.ok(exists (select 1 from public.get_revenue_by_region('last_30_days') r where r.state_code = 'MH' and r.pct_of_max = 100),
                     'revenue by region');
  perform pg_temp.ok(exists (select 1 from public.list_region_comparison('last_30_days') x where x.row_data ->> 'state_code' = 'MH'),
                     'region comparison');
  perform pg_temp.ok(public.get_regional_filter_options() -> 'regions' @> '[{"code": "MH"}]', 'regional filter options list MH');
  perform pg_temp.ok(exists (select 1 from public.get_regional_trend('last_7_days', null, null, 'MH') t where t.revenue_inr = 469),
                     'regional trend for MH');
  v := public.get_dashboard_revenue(60, 'week');
  perform pg_temp.ok((v ->> 'total_inr')::numeric = 668, 'dashboard revenue Rs 668');

  -- refund badge
  perform pg_temp.ok(not exists (select 1 from jsonb_array_elements(public.get_admin_nav()) x
                                  where x ->> 'key' = 'refund_management' and x ->> 'badge' is not null), 'no pending refunds: no badge');

  -- discounts
  v_id := public.create_discount('Diwali', 'diwali25', 'percentage', 25, 100, 0, 10, 1, null, null, 'selected_series',
                                 array[pg_temp.id('ser1')], 'Festive', true);
  v := public.get_discount(v_id);
  perform pg_temp.ok(v ->> 'coupon_code' = 'DIWALI25' and (v ->> 'value')::numeric = 25 and (v ->> 'max_discount_inr')::numeric = 100
                     and v ->> 'display_status' = 'active' and v ->> 'applies_to' = 'JEE Mains Full Mocks', 'create_discount + get_discount');
  perform pg_temp.expect_error(format('select public.create_discount(%L, %L, %L, 10)', 'Dup', 'DIWALI25', 'fixed'), 'UL409');
  perform pg_temp.expect_error(format('select public.create_discount(%L, %L, %L, 120)', 'Bad', 'BAD120', 'percentage'), '22023');
  perform public.update_discount(v_id, '{"name": "Diwali Sale", "value": 20, "usage_limit": null}');
  v := public.get_discount(v_id);
  perform pg_temp.ok(v ->> 'name' = 'Diwali Sale' and (v ->> 'value')::numeric = 20 and v -> 'usage_limit' = 'null'::jsonb, 'update_discount');
  perform public.set_discount_status(v_id, 'deactivate', 'pause');
  perform pg_temp.ok(public.get_discount(v_id) ->> 'display_status' = 'inactive', 'deactivated');
  perform public.set_discount_status(v_id, 'archive', null);
  perform pg_temp.expect_error(format('select public.update_discount(%L, %L)', v_id, '{"name":"x y"}'), 'UL409');
  perform public.set_discount_status(v_id, 'restore', null);
  perform pg_temp.ok((public.get_discount_stats() ->> 'total_redemptions')::int = 0, 'stats: no redemption left (SAVE10 given back)');
  select count(*) into n from public.list_discounts(p_search => 'diwali');
  perform pg_temp.ok(n = 1, 'list_discounts search');
  select count(*) into n from public.list_discount_history(p_discount_id => v_id);
  perform pg_temp.ok(n = 5, 'history: created, edited, deactivated, archived, restored');
  perform pg_temp.ok(exists (select 1 from public.list_discount_history(p_event_type => 'released')), 'history shows the refunded coupon use');
  select count(*) into n from public.export_discount_redemptions();
  perform pg_temp.ok(n = 1, 'redemption export');
  perform pg_temp.ok((public.get_discount_analytics(current_date - 1, current_date) -> 'kpis' ->> 'redemptions')::int = 0,
                     'analytics counts only uses that still stand');
  reset role;

  -- reports (internal builders; admin check is in generate_report)
  perform pg_temp.ok(exists (select 1 from public.adm_report_test_series(current_date - 1, current_date, '{}') r
                              where r ->> 'title' = 'NEET Biology Sprint' and (r ->> 'revenue_inr')::numeric = 149), 'report: series revenue net of refunds');
  perform pg_temp.ok(exists (select 1 from public.adm_report_educators(current_date - 1, current_date, '{}') r
                              where r ->> 'educator' = 'Asha Educator' and (r ->> 'sales')::int = 1 and (r ->> 'earnings_inr')::numeric = 0),
                     'report: educator sales, earnings after the full refund');
  perform pg_temp.ok(exists (select 1 from public.adm_report_students(current_date - 1, current_date, '{}') r
                              where r ->> 'student' = 'Kabir Student' and (r ->> 'total_spent_inr')::numeric = 149), 'report: student total spent');
  perform pg_temp.ok(exists (select 1 from public.adm_report_enrollment(current_date - 1, current_date, '{}') r
                              where r ->> 'student' = 'Kabir Student' and (r ->> 'amount_paid_inr')::numeric = 149), 'report: enrolment amount paid');
end $$;

-- ------------------------------------- 11. deletion keeps the payments
do $$
declare v_pay uuid := pg_temp.id('pay4');
begin
  -- the real admin path (Auth soft delete follows in the Edge Function; profiles are kept)
  perform pg_temp.as_service();
  set local role service_role;
  perform public.adm_account_delete_by_admin(pg_temp.id('admin'), pg_temp.id('s2'), 'test');
  reset role;
  perform pg_temp.ok((select count(*) from public.payments where user_id = pg_temp.id('s2')) = 2, 'deleted account: payments kept');
  perform pg_temp.as_service();
  set local role service_role;
  perform pg_temp.expect_error(format('select public.adm_create_pending_payment(%L, %L, null)', pg_temp.id('s2'), pg_temp.id('ser1')), '42501');
  reset role;
  -- a hard delete of the profile (lead tables first) only nulls the reference
  delete from public.audit_logs where actor_id = pg_temp.id('s2');
  delete from public.notifications where user_id = pg_temp.id('s2');
  delete from public.profiles where id = pg_temp.id('s2');
  perform pg_temp.ok((select user_id is null and student_name = 'Kabir Student' and series_title = 'NEET Biology Sprint'
                        from public.payments where id = v_pay), 'profile gone: payment kept with its snapshots');
  perform pg_temp.ok((select count(*) from public.refund_requests where payment_id = v_pay and user_id is null) = 1,
                     'refund request kept');
end $$;

do $$ begin raise notice 'ok: all payments core checks passed'; end $$;
rollback;
