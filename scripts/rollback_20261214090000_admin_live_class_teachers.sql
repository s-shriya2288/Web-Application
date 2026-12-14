-- Rollback for 20261214090000_admin_live_class_teachers.sql
-- Removes the teacher approvals (classes stay; teachers would need approving again).
drop table if exists public.live_class_teachers;
