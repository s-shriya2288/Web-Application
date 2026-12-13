-- Rollback for 20261213090000_admin_live_class_grades.sql
-- Removes the grade of every live class (the classes themselves stay).
drop table if exists public.live_class_grades;
