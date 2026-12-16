-- =====================================================================
-- 20261216090000_admin_live_class_mark_removed.sql
--
-- Teachers whose access an admin took away before access_removed_at existed
-- (20261215090000) show "Not approved". Mark them as removed, so the admin
-- sees "Access removed" with a Re-approve button. A teacher counts as one of
-- these when their row is 'rejected', reviewed by an admin, and not yet marked.
--
-- Data only, in our own table (live_class_teachers). No lead table is touched.
--
-- ROLLBACK: scripts/rollback_20261216090000_admin_live_class_mark_removed.sql
-- =====================================================================
set search_path = public, extensions;

do $pre$
begin
  if not exists (select 1 from information_schema.columns
                 where table_schema = 'public' and table_name = 'live_class_teachers' and column_name = 'access_removed_at') then
    raise exception 'live class mark removed preflight: run 20261215090000 first (access_removed_at missing)';
  end if;
end $pre$;

update public.live_class_teachers
   set access_removed_at = reviewed_at
 where status = 'rejected'
   and reviewed_at is not null
   and access_removed_at is null;
