-- =====================================================================
-- 20261215090000_admin_live_class_access_removed.sql
--
-- Tells "the admin removed this teacher's access" apart from "the admin
-- turned the request down". Both keep status 'rejected'; a removal also sets
-- access_removed_at. Asking again or being approved clears it.
--
--   live_class_teachers.access_removed_at  timestamptz, nullable
--
-- Only our own table (live_class_teachers) changes: one nullable column.
-- No lead table, CHECK, trigger, RLS or policy is changed.
--
-- ROLLBACK: scripts/rollback_20261215090000_admin_live_class_access_removed.sql
-- =====================================================================
set search_path = public, extensions;

do $pre$
begin
  if to_regclass('public.live_class_teachers') is null then
    raise exception 'live class access removed preflight: missing table live_class_teachers';
  end if;
  if exists (select 1 from information_schema.columns
             where table_schema = 'public' and table_name = 'live_class_teachers' and column_name = 'access_removed_at') then
    raise exception 'live class access removed preflight: column access_removed_at already exists';
  end if;
end $pre$;

alter table public.live_class_teachers add column access_removed_at timestamptz;

comment on column public.live_class_teachers.access_removed_at is
  'Set when an admin removes an approved teacher''s live class access (status is then rejected). Cleared when they ask again or are approved.';
