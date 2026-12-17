-- =====================================================================
-- scripts/rollback_20261217090000_admin_payments_cashfree.sql
--
-- Undoes 20261217090000_admin_payments_cashfree.sql. Run in the SQL editor
-- only with the lead's approval. Refund rows made by the new code keep their
-- data until the columns are dropped below (that drops the auto-approval
-- flags and categories, not the refunds themselves).
-- Afterwards: delete from supabase_migrations.schema_migrations where version = '20261217090000';
-- =====================================================================
begin;
set search_path = public, extensions;

drop function if exists public.adm_refund_policy(uuid, text, text);
drop function if exists public.adm_pay_order_ref(text, text, text);
drop function if exists public.adm_pay_refund_job(uuid, text);
drop function if exists public.adm_pay_capture(text, text, text, text, integer, text);
drop function if exists public.adm_record_refund_outcome(uuid, boolean, text, text);
drop function if exists public.adm_auto_refund(uuid, text, text, integer, boolean, boolean, text, uuid, text);
drop function if exists public.adm_series_price(uuid, text);

-- student_request_refund: the 20261206090200 body, verbatim
create or replace function public.student_request_refund(p_payment_id uuid, p_reason_code text default 'other', p_reason_text text default null)
returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare
  v_uid    uuid := public.adm_student_writer_uid();
  p        public.payments;
  v_block  text;
  v_reason text := coalesce(nullif(btrim(p_reason_code), ''), 'other');
  v_text   text := nullif(left(btrim(coalesce(p_reason_text, '')), 1000), '');
  r        public.refund_requests;
begin
  if v_reason not in ('duplicate_charge', 'technical_issue', 'not_as_described', 'accidental_purchase', 'other') then
    raise exception 'Unknown refund reason: %', v_reason using errcode = '22023';
  end if;
  select * into p from public.payments where id = p_payment_id and user_id = v_uid for update;
  if not found then raise exception 'Order not found.' using errcode = 'P0002'; end if;
  v_block := public.adm_pay_refund_block(p.id, v_uid);
  if v_block = 'already_requested' then
    raise exception 'A refund request for this order is already open.' using errcode = 'UL409', hint = v_block;
  elsif v_block = 'not_paid' then
    raise exception 'Only a paid order can be refunded.' using errcode = 'UL409', hint = v_block;
  elsif v_block = 'window_passed' then
    raise exception 'The refund window of % days has passed.', (public.adm_pay_setting('pay_refund_window_days') #>> '{}')
      using errcode = 'UL412', hint = v_block;
  elsif v_block = 'attempted' then
    raise exception 'A refund isn''t possible after you have started a test in this series.' using errcode = 'UL412', hint = v_block;
  end if;

  insert into public.refund_requests (payment_id, user_id, student_name, item_title, educator_name, amount_paise,
                                      reason_code, reason_text, requested_by, requested_by_role, requested_by_name)
  values (p.id, v_uid, p.student_name, p.series_title, p.educator_name, p.total_paise - p.refunded_paise,
          v_reason, v_text, v_uid, 'student', p.student_name)
  returning * into r;
  perform public.adm_pay_audit(v_uid, 'refund.requested', p.id,
    jsonb_build_object('refund_code', r.code, 'amount_paise', r.amount_paise, 'reason_code', v_reason), v_text);
  return jsonb_build_object('id', r.id, 'code', r.code, 'status', r.status, 'amount_inr', public.adm_paise_inr(r.amount_paise),
                            'payment_id', p.id, 'order_code', p.order_code);
end $$;
revoke all on function public.student_request_refund(uuid, text, text) from public, anon;
grant execute on function public.student_request_refund(uuid, text, text) to authenticated;

drop index if exists public.refund_requests_capture_uidx;
alter table public.refund_requests
  drop column if exists gateway_payment_id,
  drop column if exists outside_payment,
  drop column if exists keep_access,
  drop column if exists auto_approved,
  drop column if exists refund_category;
alter table public.payments drop column if exists country_code;
drop table if exists public.adm_series_prices;
delete from public.platform_settings where key in ('pay_default_country', 'pay_enabled_countries');

commit;
