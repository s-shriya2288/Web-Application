-- Rollback for 20261216090000_admin_live_class_mark_removed.sql
-- Turns removed teachers back into "Not approved". Note: removals made through
-- the app also set access_removed_at = reviewed_at, so this unmarks those too.
update public.live_class_teachers
   set access_removed_at = null
 where status = 'rejected'
   and access_removed_at = reviewed_at;
