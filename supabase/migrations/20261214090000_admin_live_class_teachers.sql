-- =====================================================================
-- 20261214090000_admin_live_class_teachers.sql
--
-- A teacher needs the admin's approval once before they can schedule live
-- classes themselves. They ask from their Live Class page; an admin approves
-- (or rejects, or later removes) it. After that they schedule freely.
-- Classes an admin schedules for a teacher don't need this.
--
--   live_class_teachers  user_id (PK, -> profiles ON DELETE CASCADE),
--                        status ('pending' | 'approved' | 'rejected'),
--                        requested_at, reviewed_at, reviewed_by (no FK)
-- RLS on, no policies, no grants to anon / authenticated: only the live-class
-- edge function (service role) reads and writes it.
--
-- No lead table, column, CHECK, trigger, RLS or policy is changed.
--
-- ROLLBACK: scripts/rollback_20261214090000_admin_live_class_teachers.sql
-- =====================================================================
set search_path = public, extensions;

do $pre$
begin
  if to_regclass('public.profiles') is null then
    raise exception 'live class teachers preflight: missing table profiles';
  end if;
  if to_regclass('public.live_class_teachers') is not null then
    raise exception 'live class teachers preflight: name in use: live_class_teachers';
  end if;
end $pre$;

create table public.live_class_teachers (
  user_id      uuid primary key references public.profiles(id) on delete cascade,
  status       text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  requested_at timestamptz not null default now(),
  reviewed_at  timestamptz,
  reviewed_by  uuid,
  updated_at   timestamptz not null default now()
);

create index live_class_teachers_pending_idx on public.live_class_teachers (requested_at) where status = 'pending';

alter table public.live_class_teachers enable row level security;
revoke all on public.live_class_teachers from anon, authenticated;

comment on table public.live_class_teachers is
  'Teachers allowed to schedule live classes themselves (approved once by an admin). Written only by the live-class edge function.';
