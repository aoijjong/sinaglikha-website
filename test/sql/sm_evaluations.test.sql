-- Behaviour tests for supabase/sm_evaluations.sql: evaluations of Senior Managers (self-assessment, employees' anonymous upward
-- evaluation, the HR Director's evaluation), who can read and write each, and that the evaluations that already existed (self, peer,
-- manager) still follow the same rules. Run by scripts/test-sql-evaluations.sh against a database that already holds the schema of
-- schema.sql and phase2 ... phase10 (see that script). Each check prints a NOTICE starting "ok:"; any failure stops with an error.
\set ON_ERROR_STOP on
\i supabase/sm_evaluations.sql
\i supabase/sm_evaluations.sql
-- people
insert into auth.users (id,email) values
 ('a1000000-0000-4000-8000-000000000001','owner@x.test'),('b1000000-0000-4000-8000-000000000001','hr@x.test'),
 ('c1000000-0000-4000-8000-000000000001','staffing@x.test'),('c2000000-0000-4000-8000-000000000001','rewards@x.test'),('c3000000-0000-4000-8000-000000000001','legal@x.test')
 on conflict do nothing;
insert into public.profiles (id,email,full_name,role,department,active,hidden) values
 ('a1000000-0000-4000-8000-000000000001','owner@x.test','Owner','admin',null,true,true),
 ('b1000000-0000-4000-8000-000000000001','hr@x.test','Hira HR','admin',null,true,false),
 ('c1000000-0000-4000-8000-000000000001','staffing@x.test','Sam Staffing','senior_manager','staffing',true,false),
 ('c2000000-0000-4000-8000-000000000001','rewards@x.test','Rea Rewards','senior_manager','rewards',true,false),
 ('c3000000-0000-4000-8000-000000000001','legal@x.test','Lea Legal','senior_manager','legal',true,false)
 on conflict (id) do update set role=excluded.role, department=excluded.department, active=true, hidden=excluded.hidden, full_name=excluded.full_name;
insert into public.employees (id, employee_no, full_name, position, department) values
 ('e1000000-0000-4000-8000-000000000001','SNG-0101','Emp Legal','Analyst','legal'),('e2000000-0000-4000-8000-000000000001','SNG-0102','Emp Staffing','Analyst','staffing');
insert into public.scorecards (id,title,category,period,department,scale_max,criteria) values
 ('f1000000-0000-4000-8000-000000000001','SM self','sm_self','2026',null, 5, '[{"id":"q1","type":"rating","title":"Q","weight":10}]'),
 ('f2000000-0000-4000-8000-000000000001','Upward legal','upward','2026','legal', 5, '[{"id":"q1","type":"rating","title":"Q","weight":10}]'),
 ('f3000000-0000-4000-8000-000000000001','Director','director','2026',null, 5, '[{"id":"q1","type":"rating","title":"Q","weight":10}]'),
 ('f4000000-0000-4000-8000-000000000001','Mgr legal','manager','2026','legal', 5, '[{"id":"q1","type":"rating","title":"Q","weight":10}]')
 on conflict do nothing;
update public.scorecards set department = null where id = 'f1000000-0000-4000-8000-000000000001';
update public.profiles set hr_director = true where id = 'b1000000-0000-4000-8000-000000000001';
grant select on all tables in schema public to authenticated;
do $$ declare n int; begin
  -- the HR Director label
  begin update public.profiles set hr_director = true where id = 'c3000000-0000-4000-8000-000000000001'; raise exception 'allowed'; exception when check_violation then raise notice 'ok: only an administrator account can be the HR Director'; end;
  -- a server-written upward evaluation: written by an employee, about a Senior Manager, with the employee's name recorded
  insert into public.evaluations (scorecard_id, scorecard_title, period, scale_max, subject_profile_id, evaluator_employee_id, criteria, status)
    values ('f2000000-0000-4000-8000-000000000001','Upward legal','2026',5,'c3000000-0000-4000-8000-000000000001','e1000000-0000-4000-8000-000000000001','[{"id":"q1","type":"rating","title":"Q","weight":10,"rating":4}]','final');
  insert into public.evaluations (scorecard_id, scorecard_title, period, scale_max, subject_profile_id, evaluator_employee_id, criteria, status)
    values ('f2000000-0000-4000-8000-000000000001','Upward legal','2026',5,'c3000000-0000-4000-8000-000000000001','e2000000-0000-4000-8000-000000000001','[{"id":"q1","type":"rating","title":"Q","weight":10,"rating":5}]','final');
  select count(*) into n from public.evaluations where category='upward'; if n<>2 then raise exception 'two upward rows expected, got %', n; end if;
  raise notice 'ok: several employees can each evaluate the same Senior Manager';
  select count(*) into n from public.evaluations where category='upward' and evaluator_name in ('Emp Legal','Emp Staffing') and employee_id is null;
  if n<>2 then raise exception 'names not recorded'; end if; raise notice 'ok: each upward evaluation records the employee''s name';
  begin insert into public.evaluations (scorecard_id, scorecard_title, period, scale_max, subject_profile_id, evaluator_employee_id, criteria, status) values ('f2000000-0000-4000-8000-000000000001','Upward legal','2026',5,'c3000000-0000-4000-8000-000000000001','e1000000-0000-4000-8000-000000000001','[{"id":"q1","type":"rating","title":"Q","weight":10,"rating":3}]','final'); raise exception 'allowed'; exception when unique_violation then raise notice 'ok: an employee can evaluate a Senior Manager only once per form and period'; end;
  begin insert into public.evaluations (scorecard_id, scorecard_title, period, scale_max, employee_id, subject_profile_id, criteria, status) values ('f2000000-0000-4000-8000-000000000001','Upward legal','2026',5,'e1000000-0000-4000-8000-000000000001','c3000000-0000-4000-8000-000000000001','[{"id":"q1","type":"rating","title":"Q","weight":10,"rating":4}]','final'); raise exception 'allowed'; exception when check_violation then raise notice 'ok: an evaluation has an employee or a Senior Manager as its subject, not both'; end;
  begin insert into public.evaluations (scorecard_id, scorecard_title, period, scale_max, subject_profile_id, criteria, status) values ('f2000000-0000-4000-8000-000000000001','Upward legal','2026',5,'b1000000-0000-4000-8000-000000000001','[{"id":"q1","type":"rating","title":"Q","weight":10,"rating":4}]','final'); raise exception 'allowed'; exception when others then if sqlerrm like '%not an active Senior Manager%' then raise notice 'ok: the subject must be an active Senior Manager'; else raise; end if; end;
  begin insert into public.evaluations (scorecard_id, scorecard_title, period, scale_max, employee_id, criteria, status) values ('f2000000-0000-4000-8000-000000000001','Upward legal','2026',5,'e1000000-0000-4000-8000-000000000001','[{"id":"q1","type":"rating","title":"Q","weight":10,"rating":4}]','final'); raise exception 'allowed'; exception when others then if sqlerrm like '%needs a Senior Manager%' then raise notice 'ok: an upward evaluation must be about a Senior Manager'; else raise; end if; end;
end $$;
-- as Lea Legal (the evaluated Senior Manager)
do $$ declare n int; begin
  set local role authenticated; perform set_config('request.jwt.claim.sub','c3000000-0000-4000-8000-000000000001',true);
  select count(*) into n from public.evaluations where category='upward'; if n<>0 then raise exception 'the evaluated SM saw % upward rows', n; end if;
  raise notice 'ok: the Senior Manager who was evaluated cannot read what employees wrote';
  insert into public.evaluations (scorecard_id, scorecard_title, period, scale_max, subject_profile_id, criteria, status)
    values ('f1000000-0000-4000-8000-000000000001','SM self','2026',5,'c3000000-0000-4000-8000-000000000001','[{"id":"q1","type":"rating","title":"Q","weight":10,"rating":4}]','final');
  raise notice 'ok: a Senior Manager can write their own self-assessment';
  begin insert into public.evaluations (scorecard_id, scorecard_title, period, scale_max, subject_profile_id, criteria, status) values ('f1000000-0000-4000-8000-000000000001','SM self','2026',5,'c3000000-0000-4000-8000-000000000001','[{"id":"q1","type":"rating","title":"Q","weight":10,"rating":3}]','final'); raise exception 'allowed'; exception when unique_violation then raise notice 'ok: only one self-assessment per form and period'; end;
  begin insert into public.evaluations (scorecard_id, scorecard_title, period, scale_max, subject_profile_id, criteria, status) values ('f1000000-0000-4000-8000-000000000001','SM self','2026',5,'c1000000-0000-4000-8000-000000000001','[{"id":"q1","type":"rating","title":"Q","weight":10,"rating":3}]','final'); raise exception 'allowed'; exception when others then if sqlerrm like '%only for yourself%' or sqlstate='42501' then raise notice 'ok: a self-assessment cannot be written for someone else'; else raise; end if; end;
  begin insert into public.evaluations (scorecard_id, scorecard_title, period, scale_max, subject_profile_id, criteria, status) values ('f3000000-0000-4000-8000-000000000001','Director','2026',5,'c1000000-0000-4000-8000-000000000001','[{"id":"q1","type":"rating","title":"Q","weight":10,"rating":4}]','final'); raise exception 'allowed'; exception when others then if sqlstate in ('42501') or sqlerrm like '%HR Director%' then raise notice 'ok: a Senior Manager cannot write the HR Director''s evaluation'; else raise; end if; end;
  begin insert into public.evaluations (scorecard_id, scorecard_title, period, scale_max, subject_profile_id, criteria, status) values ('f2000000-0000-4000-8000-000000000001','Upward legal','2026',5,'c3000000-0000-4000-8000-000000000001','[{"id":"q1","type":"rating","title":"Q","weight":10,"rating":5}]','final'); raise exception 'allowed'; exception when insufficient_privilege or others then if sqlstate='42501' or sqlerrm like '%send these themselves%' then raise notice 'ok: a signed-in person cannot write an upward evaluation (employees send them through the server)'; else raise; end if; end;
end $$;
-- as Rea Rewards (Total Rewards)
do $$ declare n int; begin
  set local role authenticated; perform set_config('request.jwt.claim.sub','c2000000-0000-4000-8000-000000000001',true);
  select count(*) into n from public.evaluations where category='upward'; if n<>2 then raise exception 'rewards saw % upward', n; end if;
  raise notice 'ok: Total Rewards reads the upward evaluations';
  select count(*) into n from public.evaluations where category='sm_self'; if n<>0 then raise exception 'rewards saw sm_self'; end if;
  raise notice 'ok: ...but not another Senior Manager''s self-assessment';
  select count(*) into n from public.evaluations where category='director'; if n<>0 then raise exception 'rewards saw director'; end if;
  raise notice 'ok: ...nor the HR Director''s evaluation';
end $$;
-- as the HR Director
do $$ declare n int; begin
  set local role authenticated; perform set_config('request.jwt.claim.sub','b1000000-0000-4000-8000-000000000001',true);
  insert into public.evaluations (scorecard_id, scorecard_title, period, scale_max, subject_profile_id, criteria, status)
    values ('f3000000-0000-4000-8000-000000000001','Director','2026',5,'c3000000-0000-4000-8000-000000000001','[{"id":"q1","type":"rating","title":"Q","weight":10,"rating":4}]','final');
  raise notice 'ok: the HR Director can write a Senior Manager evaluation';
  select count(*) into n from public.evaluations where category in ('upward','director','sm_self'); if n<>4 then raise exception 'hr saw %', n; end if;
  raise notice 'ok: and reads upward, director and self-assessment evaluations (administrator access)';
  select count(*) into n from public.senior_manager_options(); if n<>3 then raise exception 'options %', n; end if;
  raise notice 'ok: the list of Senior Managers has the three (not the administrators)';
end $$;
-- as Sam Staffing (another Senior Manager)
do $$ declare n int; begin
  set local role authenticated; perform set_config('request.jwt.claim.sub','c1000000-0000-4000-8000-000000000001',true);
  select count(*) into n from public.evaluations where category in ('upward','director','sm_self'); if n<>0 then raise exception 'sam saw %', n; end if;
  raise notice 'ok: another Senior Manager sees none of these';
  select count(*) into n from public.scorecards where category = 'director'; if n<>0 then raise exception 'sam saw director forms'; end if;
  select count(*) into n from public.scorecards where category = 'sm_self'; if n<>1 then raise exception 'sam should see the sm_self form'; end if;
  raise notice 'ok: a Senior Manager sees the self-assessment form, not the HR Director''s forms';
  -- cannot change who a self-assessment is about, nor read others'
  begin update public.evaluations set subject_profile_id = 'c1000000-0000-4000-8000-000000000001' where category = 'sm_self'; exception when others then null; end;
end $$;
do $$ declare n int; begin
  select count(*) into n from public.evaluations where category='sm_self' and subject_profile_id = 'c3000000-0000-4000-8000-000000000001'; if n<>1 then raise exception 'subject changed'; end if;
  raise notice 'ok: the person evaluated cannot be changed afterwards';
end $$;
-- regression: the evaluations that already existed still follow the same rules
update public.scorecards set category = 'self' where id = 'f4000000-0000-4000-8000-000000000001';
do $$ declare n int; begin
  -- a self evaluation, as the server writes it (no signed-in user)
  insert into public.evaluations (employee_id, evaluator_employee_id, scorecard_id, scorecard_title, period, scale_max, criteria, status)
    values ('e1000000-0000-4000-8000-000000000001','e1000000-0000-4000-8000-000000000001','f4000000-0000-4000-8000-000000000001','Mgr legal','2026',5,'[{"id":"q1","type":"rating","title":"Q","weight":10,"rating":4}]','final');
end $$;
insert into public.scorecards (id,title,category,period,department,scale_max,criteria) values ('f5000000-0000-4000-8000-000000000001','Mgr legal 2','manager','2026','legal',5,'[{"id":"q1","type":"rating","title":"Q","weight":10}]');
do $$ declare n int; begin
  set local role authenticated; perform set_config('request.jwt.claim.sub','c3000000-0000-4000-8000-000000000001',true);
  insert into public.evaluations (employee_id, scorecard_id, scorecard_title, period, scale_max, criteria, status)
    values ('e1000000-0000-4000-8000-000000000001','f5000000-0000-4000-8000-000000000001','Mgr legal 2','2026',5,'[{"id":"q1","type":"rating","title":"Q","weight":10,"rating":5}]','final');
  raise notice 'ok: (before) a Senior Manager still evaluates an employee of their own department';
  select count(*) into n from public.evaluations where category = 'self'; if n<>0 then raise exception 'SM saw a self evaluation'; end if;
  raise notice 'ok: (before) a Senior Manager still cannot read employees'' self-assessments';
  select count(*) into n from public.evaluations where category = 'manager'; if n<>1 then raise exception 'SM manager rows %', n; end if;
  raise notice 'ok: (before) every Senior Manager still reads manager evaluations';
end $$;
do $$ declare n int; begin
  set local role authenticated; perform set_config('request.jwt.claim.sub','c1000000-0000-4000-8000-000000000001',true);
  begin insert into public.evaluations (employee_id, scorecard_id, scorecard_title, period, scale_max, criteria, status)
    values ('e1000000-0000-4000-8000-000000000001','f5000000-0000-4000-8000-000000000001','Mgr legal 2','2026',5,'[{"id":"q1","type":"rating","title":"Q","weight":10,"rating":5}]','final'); raise exception 'allowed';
  exception when others then if sqlerrm like '%own department%' or sqlerrm like '%not in the department%' then raise notice 'ok: (before) a Senior Manager of another department still cannot evaluate that employee'; else raise; end if; end;
  select count(*) into n from public.evaluations where category = 'manager'; if n<>1 then raise exception 'staffing SM manager rows %', n; end if;
end $$;
do $$ declare n int; begin
  set local role authenticated; perform set_config('request.jwt.claim.sub','c2000000-0000-4000-8000-000000000001',true);
  select count(*) into n from public.evaluations where category in ('self','manager'); if n<>2 then raise exception 'rewards rows %', n; end if;
  raise notice 'ok: (before) Total Rewards still reads self and manager evaluations';
  delete from public.evaluations where category = 'self'; get diagnostics n = row_count; if n<>1 then raise exception 'rewards could not delete self'; end if;
  raise notice 'ok: (before) Total Rewards can still remove a self-assessment';
end $$;
-- an earlier draft left an unused list behind: an empty one is removed on the next run, one that holds rows is kept
create table public.evaluation_submissions (scorecard_id uuid);
\i supabase/sm_evaluations.sql
do $$ begin
  if to_regclass('public.evaluation_submissions') is not null then raise exception 'the empty leftover table was not removed'; end if;
  raise notice 'ok: an empty leftover list from an earlier draft is removed';
end $$;
create table public.evaluation_submissions (scorecard_id uuid);
insert into public.evaluation_submissions values (gen_random_uuid());
\i supabase/sm_evaluations.sql
do $$ begin
  if to_regclass('public.evaluation_submissions') is null then raise exception 'a table with rows was dropped'; end if;
  raise notice 'ok: a leftover list that has rows is kept';
end $$;

-- employee photos on the evaluation pages (supabase/evaluation_photos.sql): only the photos a person may evaluate
\i supabase/employees_avatar.sql
\i supabase/evaluation_photos.sql
\i supabase/evaluation_photos.sql
update public.employees set avatar = 'data:image/jpeg;base64,AAAA' where id in ('e1000000-0000-4000-8000-000000000001', 'e2000000-0000-4000-8000-000000000001');
insert into public.employees (id, employee_no, full_name, position, department, avatar) values ('e3000000-0000-4000-8000-000000000001','SNG-0103','No Photo','Analyst','legal', null) on conflict do nothing;
-- as on the real site, the browser may read these employee columns one by one, and not the photo (employees.sql, employees_avatar.sql)
revoke select on public.employees from authenticated;
grant select (id, employee_no, full_name, position, active, department) on public.employees to authenticated;
do $$ declare n int; begin
  set local role authenticated; perform set_config('request.jwt.claim.sub','c3000000-0000-4000-8000-000000000001',true);   -- Lea Legal, a Senior Manager
  select count(*) into n from public.employee_photos_for_evaluation();
  if n <> 1 then raise exception 'a Legal Senior Manager should get 1 photo (Legal only), got %', n; end if;
  if not exists (select 1 from public.employee_photos_for_evaluation() where id = 'e1000000-0000-4000-8000-000000000001') then raise exception 'wrong person'; end if;
  raise notice 'ok: a Senior Manager gets the photos of their own department''s employees only';
  begin perform avatar from public.employees; raise exception 'the photo column was readable'; exception when insufficient_privilege then raise notice 'ok: the photo column itself stays closed to the browser'; end;
end $$;
do $$ declare n int; begin
  set local role authenticated; perform set_config('request.jwt.claim.sub','c1000000-0000-4000-8000-000000000001',true);   -- Sam Staffing
  select count(*) into n from public.employee_photos_for_evaluation();
  if n <> 1 or not exists (select 1 from public.employee_photos_for_evaluation() where id = 'e2000000-0000-4000-8000-000000000001') then raise exception 'staffing should see only the Staffing employee'; end if;
  raise notice 'ok: another department''s Senior Manager gets their own department''s photos, not Legal''s';
end $$;
do $$ declare n int; begin
  set local role authenticated; perform set_config('request.jwt.claim.sub','b1000000-0000-4000-8000-000000000001',true);   -- the HR Director / an administrator
  select count(*) into n from public.employee_photos_for_evaluation();
  if n <> 2 then raise exception 'an administrator should get both photos, got %', n; end if;
  raise notice 'ok: an administrator gets every employee''s photo';
end $$;
do $$ declare n int; begin
  update public.employees set active = false where id = 'e1000000-0000-4000-8000-000000000001';
  set local role authenticated; perform set_config('request.jwt.claim.sub','c3000000-0000-4000-8000-000000000001',true);
  select count(*) into n from public.employee_photos_for_evaluation();
  if n <> 0 then raise exception 'a deactivated employee''s photo was sent'; end if;
  raise notice 'ok: a deactivated employee''s photo is not sent';
end $$;

-- a Senior Manager can delete their own self-assessment even when it is final; another Senior Manager cannot; the Administrator can
do $$ declare n int; begin
  set local role authenticated; perform set_config('request.jwt.claim.sub','c1000000-0000-4000-8000-000000000001',true);   -- Sam Staffing
  delete from public.evaluations where category = 'sm_self'; get diagnostics n = row_count;
  if n <> 0 then raise exception 'another Senior Manager deleted a self-assessment'; end if;
  raise notice 'ok: another Senior Manager cannot delete a self-assessment';
  perform set_config('request.jwt.claim.sub','c3000000-0000-4000-8000-000000000001',true);   -- Lea Legal, who wrote it
  if (select count(*) from public.evaluations where category = 'sm_self' and status = 'final') = 0 then raise exception 'test needs a final self-assessment'; end if;
  delete from public.evaluations where category = 'sm_self'; get diagnostics n = row_count;
  if n <> 1 then raise exception 'the author could not delete their final self-assessment (deleted %)', n; end if;
  raise notice 'ok: a Senior Manager can delete their own self-assessment, even when it is final';
end $$;
do $$ declare n int; begin
  insert into public.evaluations (scorecard_id, scorecard_title, period, scale_max, subject_profile_id, criteria, status)
    values ('f1000000-0000-4000-8000-000000000001','SM self','2026 Q4',5,'c3000000-0000-4000-8000-000000000001','[{"id":"q1","type":"rating","title":"Q","weight":10,"rating":4}]','final');
  set local role authenticated; perform set_config('request.jwt.claim.sub','b1000000-0000-4000-8000-000000000001',true);   -- the HR Director / an administrator
  delete from public.evaluations where category = 'sm_self'; get diagnostics n = row_count;
  if n <> 1 then raise exception 'an administrator could not delete a self-assessment (deleted %)', n; end if;
  raise notice 'ok: the Administrator can delete a Senior Manager''s self-assessment';
end $$;

-- the same access as the other evaluations: the author, and the Administrator, can remove the HR Director's evaluations; Total Rewards is
-- allowed by the rule but cannot read another Senior Manager's self-assessment, so there is nothing of theirs for it to delete
do $$ declare n int; begin
  insert into public.evaluations (scorecard_id, scorecard_title, period, scale_max, subject_profile_id, criteria, status)
    values ('f1000000-0000-4000-8000-000000000001','SM self','2027 Q1',5,'c3000000-0000-4000-8000-000000000001','[{"id":"q1","type":"rating","title":"Q","weight":10,"rating":4}]','final');
  set local role authenticated; perform set_config('request.jwt.claim.sub','c2000000-0000-4000-8000-000000000001',true);   -- Rea Rewards (Total Rewards)
  delete from public.evaluations where category = 'sm_self'; get diagnostics n = row_count;
  if n <> 0 then raise exception 'Total Rewards deleted a self-assessment it cannot read'; end if;
  raise notice 'ok: Total Rewards cannot read (so cannot delete) another Senior Manager''s self-assessment';
  perform set_config('request.jwt.claim.sub','b1000000-0000-4000-8000-000000000001',true);   -- the administrator
  delete from public.evaluations where category = 'director'; get diagnostics n = row_count;
  if n < 1 then raise exception 'the administrator could not delete the HR Director''s evaluation'; end if;
  raise notice 'ok: the Administrator can delete the HR Director''s evaluations';
end $$;
