-- Rollback for 20261215090000_admin_live_class_access_removed.sql
-- Removed teachers then show as "Not approved" again.
alter table if exists public.live_class_teachers drop column if exists access_removed_at;
