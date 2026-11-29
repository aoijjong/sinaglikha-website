-- Employee profile photos on the Senior Manager's evaluation pages. Run in Supabase: SQL Editor -> New query -> paste -> Run. Safe to run again.
-- Needs supabase/employees.sql, employees_avatar.sql and phase10.sql (departments) to have been run first.
--
-- The photo column of public.employees is not readable from the browser (employees_avatar.sql), on purpose. This function hands
-- the photos to exactly the people who evaluate employees, and only the ones they may evaluate: a Senior Manager gets the photos of
-- the active employees of THEIR OWN department, and the Administrator (who can evaluate any department) gets all of them. Anyone else
-- gets nothing back, and the photo column itself stays closed.
create or replace function public.employee_photos_for_evaluation()
returns table (id uuid, avatar text)
language sql stable security definer set search_path = public as $$
  select e.id, e.avatar
  from public.employees e
  where e.avatar is not null and e.active
    and (public.is_admin()
         or (public.is_senior_manager() and e.department is not null and e.department = public.my_department()));
$$;
revoke all on function public.employee_photos_for_evaluation() from public, anon;
grant execute on function public.employee_photos_for_evaluation() to authenticated;
