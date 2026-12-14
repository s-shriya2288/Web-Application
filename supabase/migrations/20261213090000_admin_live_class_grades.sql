-- =====================================================================
-- 20261213090000_admin_live_class_grades.sql
--
-- Live classes are scheduled for a class ("Class 10", "Pre-K", "College /
-- University" or a typed label) instead of a
-- course. Only students whose student_profiles.grade is that class can see
-- and join it (checked in the live-class edge function).
--
-- live_sessions (lead table) has no grade column, so the grade lives in a new
-- table of ours, one row per class:
--   live_class_grades  session_id (PK, -> live_sessions ON DELETE CASCADE), grade (text label),
--                      approval ('pending' | 'approved' | 'rejected'), reviewed_at
-- A class a teacher schedules starts 'pending': students don't see it and the
-- teacher can't start it until an admin approves it. Classes an admin
-- schedules are 'approved'. Rejecting also cancels the class (live_sessions.status).
-- RLS on, no policies, no grants to anon / authenticated: only the live-class
-- edge function (service role) reads and writes it.
--
-- No lead table, column, CHECK, trigger, RLS or policy is changed.
-- live_sessions.course_id is already nullable; new classes leave it empty.
--
-- ROLLBACK: scripts/rollback_20261213090000_admin_live_class_grades.sql
-- =====================================================================
set search_path = public, extensions;

do $pre$
begin
  if to_regclass('public.live_sessions') is null then
    raise exception 'live class grades preflight: missing table live_sessions';
  end if;
  if to_regclass('public.live_class_grades') is not null then
    raise exception 'live class grades preflight: name in use: live_class_grades';
  end if;
end $pre$;

create table public.live_class_grades (
  session_id  uuid primary key references public.live_sessions(id) on delete cascade,
  grade       text not null check (char_length(btrim(grade)) between 1 and 60),
  approval    text not null default 'approved' check (approval in ('pending', 'approved', 'rejected')),
  reviewed_at timestamptz,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index live_class_grades_grade_idx on public.live_class_grades (grade);
create index live_class_grades_pending_idx on public.live_class_grades (approval) where approval = 'pending';

alter table public.live_class_grades enable row level security;
revoke all on public.live_class_grades from anon, authenticated;

comment on table public.live_class_grades is
  'Which class each live class is for (a label such as Class 10 or Pre-K) and whether an admin approved it. Written only by the live-class edge function.';
