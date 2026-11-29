-- SINAGLIKHA Performance Management System, part 5: evaluations OF Senior Managers, and the HR Director.
-- Run in Supabase: SQL Editor -> New query -> paste -> Run. Safe to run again.
-- Needs supabase/phase5.sql ... phase10.sql (the evaluation forms and evaluations) and schema.sql (accounts).
--
-- Three new kinds of form, next to Self, Peer and Manager (which are for Likhains):
--   sm_self   a Senior Manager's evaluation of themselves. Only that Senior Manager (and the Administrator) can read it.
--   upward    employees evaluate the Senior Manager(s) of THEIR OWN department ("Direct Report's Evaluation"). It is
--             anonymous: the answers are saved with no employee attached (a separate list only records that an employee has
--             sent theirs, so nobody can send twice). Total Rewards and the Administrator / HR Director read the results.
--             The Senior Manager who was evaluated does not.
--   director  the HR Director's evaluation of each Senior Manager. Only the Administrator / HR Director can read it.
--
-- The HR Director is an administrator account with a label: role 'admin' plus hr_director = true. Every rule in the
-- database that gives the Administrator access therefore gives it to the HR Director too, with no other change.
-- An evaluation of a Senior Manager points at their account (subject_profile_id) instead of an employee (employee_id).

-- ---------------------------------------------------------------------------
-- 1. The HR Director: an administrator account with a label
-- ---------------------------------------------------------------------------
alter table public.profiles add column if not exists hr_director boolean not null default false;
grant update (hr_director) on public.profiles to authenticated;

create or replace function public.is_hr_director() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles p where p.id = auth.uid() and p.active and p.role = 'admin' and p.hr_director);
$$;
revoke all on function public.is_hr_director() from public, anon;
grant execute on function public.is_hr_director() to authenticated;

-- only an Administrator can give or take the HR Director label, and only an administrator account can carry it
create or replace function public.profiles_hr_guard() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.hr_director and new.role is distinct from 'admin' then
    raise exception 'Only an administrator account can be the HR Director.' using errcode = '23514';
  end if;
  if auth.uid() is not null and new.hr_director is distinct from old.hr_director and not public.is_admin() then
    raise exception 'Only an administrator can set the HR Director.';
  end if;
  return new;
end $$;
drop trigger if exists profiles_hr_guard on public.profiles;
create trigger profiles_hr_guard before update on public.profiles
  for each row execute function public.profiles_hr_guard();

-- ---------------------------------------------------------------------------
-- 2. The new form and evaluation categories
-- ---------------------------------------------------------------------------
alter table public.scorecards drop constraint if exists scorecards_category_check;
alter table public.scorecards add constraint scorecards_category_check
  check (category in ('self', 'peer', 'manager', 'sm_self', 'upward', 'director'));
alter table public.evaluations drop constraint if exists evaluations_category_check;
alter table public.evaluations add constraint evaluations_category_check
  check (category in ('self', 'peer', 'manager', 'sm_self', 'upward', 'director'));

-- ---------------------------------------------------------------------------
-- 3. An evaluation of a Senior Manager points at their account, not at an employee
-- ---------------------------------------------------------------------------
alter table public.evaluations alter column employee_id drop not null;
alter table public.evaluations add column if not exists subject_profile_id uuid references public.profiles (id) on delete cascade;
alter table public.evaluations drop constraint if exists evaluations_one_subject;
alter table public.evaluations add constraint evaluations_one_subject
  check ((employee_id is not null)::int + (subject_profile_id is not null)::int = 1);
create index if not exists evaluations_subject_idx on public.evaluations (subject_profile_id) where subject_profile_id is not null;
-- Evaluation permissions are given column by column (phase5.sql), so the new column needs its own, or a Senior Manager could not
-- save an evaluation of a Senior Manager. (The person evaluated is fixed once saved: see evaluations_sm_after below.)
grant insert (subject_profile_id) on public.evaluations to authenticated;

-- one evaluation per evaluator for each form, period and person evaluated. Upward evaluations are anonymous (nobody is
-- attached), so they are left out here: the list below stops anyone sending twice instead.
drop index if exists public.evaluations_one_per_evaluator;
create unique index evaluations_one_per_evaluator on public.evaluations
  (coalesce(employee_id::text, subject_profile_id::text), scorecard_title, period, coalesce(evaluator_id::text, evaluator_employee_id::text, ''))
  where category <> 'upward';

-- Who has sent an upward evaluation (and for whom), kept apart from the answers so the answers stay anonymous.
-- Only the server (service key) uses this; there is no browser access.
create table if not exists public.evaluation_submissions (
  scorecard_id       uuid not null references public.scorecards (id) on delete cascade,
  period             text not null,
  employee_id        uuid not null references public.employees (id) on delete cascade,
  subject_profile_id uuid not null references public.profiles (id) on delete cascade,
  sent_on            date not null default current_date,
  primary key (scorecard_id, period, employee_id, subject_profile_id)
);
alter table public.evaluation_submissions enable row level security;
revoke all on public.evaluation_submissions from anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. Rules for who may write which new evaluation (a last line of defence behind the screens)
-- ---------------------------------------------------------------------------
create or replace function public.evaluations_sm_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare f record; subj record;
begin
  select s.category into f from public.scorecards s where s.id = new.scorecard_id;
  if f.category is null then return new; end if;
  -- an evaluation of a Senior Manager has a Senior Manager as its subject, and the other kinds never do
  if f.category in ('sm_self', 'upward', 'director') then
    if new.subject_profile_id is null then raise exception 'This evaluation needs a Senior Manager.'; end if;
    select p.role, p.active into subj from public.profiles p where p.id = new.subject_profile_id;
    if subj.role is distinct from 'senior_manager' or not subj.active then
      raise exception 'That person is not an active Senior Manager.';
    end if;
  elsif new.subject_profile_id is not null then
    raise exception 'Only evaluations of Senior Managers can point at an account.';
  end if;
  if auth.uid() is null then return new; end if;       -- the server (employees' evaluations) checks its own rules
  if f.category = 'sm_self' and (new.subject_profile_id is distinct from auth.uid() or not public.is_senior_manager()) then
    raise exception 'A self-assessment is only for yourself.';
  end if;
  if f.category = 'director' and not public.is_admin() then
    raise exception 'Only the HR Director evaluates Senior Managers this way.';
  end if;
  if f.category = 'upward' then
    raise exception 'Employees send these themselves.';
  end if;
  return new;
end $$;
revoke all on function public.evaluations_sm_guard() from public, anon, authenticated;
drop trigger if exists evaluations_sm_guard on public.evaluations;
create trigger evaluations_sm_guard before insert on public.evaluations
  for each row execute function public.evaluations_sm_guard();

-- after the usual stamping: the person evaluated cannot be changed, and an upward evaluation keeps only the day it was
-- sent (an exact time could be matched with the time an employee pressed send)
create or replace function public.evaluations_sm_after() returns trigger
language plpgsql set search_path = public as $$
begin
  if tg_op = 'UPDATE' then new.subject_profile_id := old.subject_profile_id; end if;
  if new.category = 'upward' then
    new.created_at := date_trunc('day', new.created_at);
    new.updated_at := date_trunc('day', new.updated_at);
  end if;
  return new;
end $$;
drop trigger if exists evaluations_zz_sm_after on public.evaluations;
create trigger evaluations_zz_sm_after before insert or update on public.evaluations
  for each row execute function public.evaluations_sm_after();

-- ---------------------------------------------------------------------------
-- 5. Who can read, add, change and delete (replaces the policies of phase6.sql and phase8.sql)
-- ---------------------------------------------------------------------------
-- forms: Total Rewards and the Administrator see and build them all (phase5.sql). Senior Managers also see the open forms
-- they fill in: Manager forms, and their own Self-assessment form. The HR Director's forms are for administrators only.
drop policy if exists "scorecards: evaluators read" on public.scorecards;
create policy "scorecards: evaluators read" on public.scorecards for select to authenticated
  using (public.can_evaluate() or (category in ('manager', 'sm_self') and active and public.is_manager()));

drop policy if exists "evaluations: evaluators read"   on public.evaluations;
drop policy if exists "evaluations: evaluators add"    on public.evaluations;
drop policy if exists "evaluations: evaluators change" on public.evaluations;
drop policy if exists "evaluations: evaluators delete" on public.evaluations;

-- read: Total Rewards and the Administrator read the answers about employees and what employees wrote about their Senior
-- Managers; every Senior Manager reads Manager evaluations; a Senior Manager reads their own Self-assessment only; the HR
-- Director's evaluations and Senior Managers' Self-assessments are otherwise for administrators.
create policy "evaluations: evaluators read" on public.evaluations for select to authenticated
  using (
    (category in ('self', 'peer', 'manager', 'upward') and public.can_evaluate())
    or (category = 'manager' and public.is_manager())
    or (category = 'sm_self' and (evaluator_id = auth.uid() or public.is_admin()))
    or (category = 'director' and public.is_admin())
  );
create policy "evaluations: evaluators add" on public.evaluations for insert to authenticated
  with check (
    (category = 'manager' and scorecard_id is not null and public.is_manager() and evaluator_id = auth.uid())
    or (category = 'sm_self' and scorecard_id is not null and public.is_manager() and subject_profile_id = auth.uid())
    or (category = 'director' and scorecard_id is not null and public.is_admin())
  );
create policy "evaluations: evaluators change" on public.evaluations for update to authenticated
  using (
    (category = 'manager' and public.is_manager() and (evaluator_id = auth.uid() or public.can_evaluate()))
    or (category = 'sm_self' and evaluator_id = auth.uid())
    or (category = 'director' and public.is_admin())
  )
  with check (
    (category = 'manager' and public.is_manager() and (evaluator_id = auth.uid() or public.can_evaluate()))
    or (category = 'sm_self' and evaluator_id = auth.uid())
    or (category = 'director' and public.is_admin())
  );
create policy "evaluations: evaluators delete" on public.evaluations for delete to authenticated
  using (
    (category = 'manager' and public.is_manager() and (evaluator_id = auth.uid() or public.can_evaluate()))
    or (category in ('self', 'peer', 'upward') and public.can_evaluate())
    or (category = 'sm_self' and status = 'draft' and evaluator_id = auth.uid())
    or (category = 'director' and public.is_admin())
  );

-- The Senior Managers' names, for the screens that list who is evaluated: just the active Senior Managers, with their department
create or replace function public.senior_manager_options()
returns table (id uuid, full_name text, department text, active boolean)
language sql stable security definer set search_path = public as $$
  select p.id, coalesce(nullif(btrim(p.full_name), ''), p.email, '') as full_name, p.department, p.active
  from public.profiles p
  where p.role = 'senior_manager' and not p.hidden and (public.is_manager() or public.is_admin())
  order by 2;
$$;
revoke all on function public.senior_manager_options() from public, anon;
grant execute on function public.senior_manager_options() to authenticated;
