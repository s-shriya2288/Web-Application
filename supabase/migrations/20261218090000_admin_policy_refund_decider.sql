-- A policy refund an admin starts (adm_refund_policy) is decided by that admin.
-- 20261217090000 recorded every policy refund as "Auto-approved (refund policy)",
-- so Payment Oversight never showed which admin sent it. Same function plus one
-- update of the new row; refunds the system starts (webhook duplicates) and
-- the student's auto-approved duplicates keep the policy label.
create or replace function public.adm_refund_policy(p_payment_id uuid, p_category text, p_note text default null) returns jsonb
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
  if not coalesce((v_out ->> 'already_exists')::boolean, false) then
    update public.refund_requests
       set decided_by_name = coalesce((select full_name from public.profiles where id = auth.uid()), 'Admin')
     where id = (v_out ->> 'refund_id')::uuid;
  end if;
  perform public.adm_audit('refund.auto_approved', 'refund', (v_out ->> 'refund_id')::uuid, null,
                           jsonb_build_object('payment_id', p_payment_id, 'category', p_category,
                                              'amount_paise', (v_out ->> 'amount_paise')::integer), left(v_note, 1000));
  return v_out;
end $$;

revoke all on function public.adm_refund_policy(uuid, text, text) from public, anon;
grant execute on function public.adm_refund_policy(uuid, text, text) to authenticated;
