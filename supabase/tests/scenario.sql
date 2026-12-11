-- End-to-end scenario for the database layer: accounts, groups, uploads, storage policies,
-- row-level security, admin functions, tracking and the verification trigger.
-- Run by scripts/test-db.sh after stubs.sql and the migration. Stops at the first failure.
\set ON_ERROR_STOP 1
\set QUIET 1
\o /dev/null

-- Expect a statement to fail with a message containing a given text.
create or replace function public.t_expect_error(p_sql text, p_contains text) returns void
language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when others then
    if position(lower(p_contains) in lower(sqlerrm)) = 0 then
      raise exception 'expected an error containing "%", got "%" from: %', p_contains, sqlerrm, p_sql;
    end if;
    return;
  end;
  raise exception 'expected an error containing "%", but it succeeded: %', p_contains, p_sql;
end $$;
grant execute on function public.t_expect_error(text, text) to anon, authenticated, service_role;

create or replace function public.t_assert(p_ok boolean, p_what text) returns void
language plpgsql as $$
begin
  if p_ok is not true then raise exception 'assertion failed: %', p_what; end if;
end $$;
grant execute on function public.t_assert(boolean, text) to anon, authenticated, service_role;

create table public.t_vars (k text primary key, v text);
grant all on public.t_vars to anon, authenticated, service_role;
alter table public.t_vars disable row level security;

-- ------------------------------------------------------------------ fixtures (as the owner)
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000000a', 'admin@example.org'),
  ('00000000-0000-0000-0000-000000000001', 's1@example.org'),
  ('00000000-0000-0000-0000-000000000002', 's2@example.org'),
  ('00000000-0000-0000-0000-000000000003', 's3@example.org'),
  ('00000000-0000-0000-0000-00000000000b', 'viewer@example.org');
insert into public.profiles (user_id, full_name, email, student_id, role, must_change_password) values
  ('00000000-0000-0000-0000-00000000000a', 'Admin', 'admin@example.org', null, 'admin', false),
  ('00000000-0000-0000-0000-000000000001', 'Student One', 's1@example.org', '0522500001', 'student', true),
  ('00000000-0000-0000-0000-000000000002', 'Student Two', 's2@example.org', '0522500002', 'student', true),
  ('00000000-0000-0000-0000-000000000003', 'Student Three', 's3@example.org', '0522500003', 'student', true),
  ('00000000-0000-0000-0000-00000000000b', 'Viewer', 'viewer@example.org', null, 'viewer', false);

-- ------------------------------------------------------------------ anonymous
set role anon;
select set_config('request.jwt.claims', '', false);
select public.t_assert(public.ping() = 'ok', 'anon can ping');
select public.t_expect_error('select public.me()', 'permission denied');
select public.t_expect_error('select * from public.uploads', 'permission denied');
reset role;

-- ------------------------------------------------------------------ student 1
set role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000001","role":"authenticated"}', false);
select set_config('request.headers', '{"x-forwarded-for":"203.0.113.7, 10.0.0.1","user-agent":"TestAgent/1.0"}', false);

select public.t_assert((public.me() -> 'profile' ->> 'full_name') = 'Student One', 'me() returns the profile');
select public.t_assert((public.me() -> 'group')::text = 'null', 'no group yet');
select public.t_expect_error($$select public.begin_upload('n', 'f.json', 10, 5, 'ab', '1.7', '{}'::jsonb, 'r', 1, 's')$$, 'Change your password first');
select public.mark_password_changed('sess-1');
select public.t_expect_error($$select public.begin_upload('n', 'f.json', 10, 5, 'ab', '1.7', '{}'::jsonb, 'r', 1, 's')$$, 'Join or create a group first');
select public.t_assert((public.create_group('  Team A  ', 'sess-1') -> 'group' ->> 'name') = 'Team A', 'create_group trims the name');
insert into public.t_vars select 'teamA', (public.me() -> 'group' ->> 'id');
insert into public.t_vars select 'codeA', (public.me() -> 'group' ->> 'join_code');
select public.t_expect_error($$select public.begin_upload('   ', 'f.json', 10, 5, 'ab', '1.7', '{}'::jsonb, 'r', 1, 's')$$, 'A note is required');
select public.t_expect_error($$select public.begin_upload('n', 'f.json', 200000000, 5, 'ab', '1.7', '{}'::jsonb, 'r', 1, 's')$$, 'larger than 100 MB');
select public.t_expect_error($$select public.begin_upload('n', 'f.json', 1000, 60000000, 'ab', '1.7', '{}'::jsonb, 'r', 1, 's')$$, 'larger than 50 MB');

insert into public.t_vars
select 'up1', (public.begin_upload('first try', 'bom.json', 1234, 300, 'abcd', '1.7', '{"compliance": 50}'::jsonb, 'rules-x', 42, 'sess-1') ->> 'id');
select public.t_assert(
  (select storage_path = (select v from public.t_vars where k = 'teamA') || '/' || (select v from public.t_vars where k = 'up1') || '.json.gz'
   from public.uploads where id = (select v::uuid from public.t_vars where k = 'up1')),
  'storage path is <group>/<upload>.json.gz');
select public.t_assert((select ip = '203.0.113.7' and user_agent = 'TestAgent/1.0' and session_id = 'sess-1' and status = 'uploading'
  from public.uploads where id = (select v::uuid from public.t_vars where k = 'up1')), 'IP, user agent and session are recorded');

-- finish before the file exists: refused
select public.t_expect_error(format('select public.finish_upload(%L)', (select v from public.t_vars where k = 'up1')), 'has not arrived');
-- storage: own path allowed, any other path refused
insert into storage.objects (bucket_id, name)
select 'boms', storage_path from public.uploads where id = (select v::uuid from public.t_vars where k = 'up1');
select public.t_expect_error($$insert into storage.objects (bucket_id, name) values ('boms', 'someone/else.json.gz')$$, 'row-level security');
select public.t_expect_error(format($$insert into storage.objects (bucket_id, name) values ('results', %L)$$, (select v || '/x.result.json.gz' from public.t_vars where k = 'teamA')), 'row-level security');
select public.t_assert((public.finish_upload((select v::uuid from public.t_vars where k = 'up1')) ->> 'status') = 'uploaded', 'finish_upload marks the upload');
select public.t_assert((select count(*) from storage.objects where bucket_id = 'boms') = 1, 'student 1 can read its stored file');

-- tables cannot be written directly
select public.t_expect_error($$update public.uploads set note = 'x'$$, 'permission denied');
select public.t_expect_error($$insert into public.events (kind) values ('forged')$$, 'permission denied');
select public.t_expect_error($$update public.profiles set role = 'admin'$$, 'permission denied');
-- internal and privileged functions are not callable
select public.t_expect_error($$select public.leave_current_group(null)$$, 'permission denied');
select public.t_expect_error($$select public.set_vault_secret('a', 'b')$$, 'permission denied');
select public.t_expect_error($$select public.log_event('forged')$$, 'permission denied');
select public.t_expect_error(format('select public.admin_set_group_lock(%L, true)', (select v from public.t_vars where k = 'teamA')), 'Administrators only');

select public.log_events('[{"kind":"page_visible","at":"2026-12-11T10:00:00Z","session":"sess-1","detail":{"a":1}},{"kind":"heartbeat"}]'::jsonb);
select public.t_assert((select count(*) from public.events) = 0, 'students cannot read events');
reset role;
select public.t_assert((select count(*) from public.events where kind in ('page_visible', 'heartbeat') and ip = '203.0.113.7') = 2, 'events stored with IP');
select public.t_assert((select count(*) from public.events where kind = 'group_created') = 1, 'group creation logged');
select public.t_assert((select count(*) from net.calls) = 0, 'no dispatch without the Vault secrets');

-- ------------------------------------------------------------------ student 2 joins team A
set role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000002","role":"authenticated"}', false);
select public.mark_password_changed(null);
select public.t_expect_error($$select public.join_group('NOPE99')$$, 'No group has the code');
select public.t_assert((public.join_group(lower((select v from public.t_vars where k = 'codeA'))) -> 'group' ->> 'name') = 'Team A', 'join by code, case-insensitive');
select public.t_assert(json_array_length(public.me() -> 'members') = 2, 'two members');
select public.t_assert((select count(*) from public.uploads) = 1, 'group members see the group uploads');
select public.t_assert((select count(*) from public.profiles) = 2, 'members see each other');
select public.t_assert((select count(*) from storage.objects where bucket_id = 'boms') = 1, 'group members can read the group files');
reset role;

-- ------------------------------------------------------------------ student 3 in team B
set role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000003","role":"authenticated"}', false);
select public.mark_password_changed(null);
insert into public.t_vars select 'teamB', (public.create_group('Team B') -> 'group' ->> 'id');
insert into public.t_vars select 'codeB', (public.me() -> 'group' ->> 'join_code');
select public.t_assert((select count(*) from public.uploads) = 0, 'other groups uploads are hidden');
select public.t_assert((select count(*) from public.profiles) = 1, 'other students are hidden');
select public.t_assert((select count(*) from public.groups) = 1, 'other groups are hidden');
select public.t_assert((select count(*) from storage.objects) = 0, 'other groups files are hidden');
reset role;

-- ------------------------------------------------------------------ admin locks team A
set role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000000a","role":"authenticated"}', false);
select public.admin_set_group_lock((select v::uuid from public.t_vars where k = 'teamA'), true);
select public.t_assert((select count(*) from public.uploads) = 1 and (select count(*) from public.profiles) = 5, 'admin sees everything');
select public.t_assert((select count(*) from public.events) > 0, 'admin reads events');
reset role;

set role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000002","role":"authenticated"}', false);
select public.t_expect_error('select public.leave_group()', 'locked');
select public.t_expect_error(format('select public.join_group(%L)', (select v from public.t_vars where k = 'codeB')), 'locked');
select public.t_expect_error(format('select public.join_group(%L)', (select v from public.t_vars where k = 'codeA')), 'locked');
reset role;

set role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000000a","role":"authenticated"}', false);
select public.admin_move_member('00000000-0000-0000-0000-000000000002', (select v::uuid from public.t_vars where k = 'teamB'));
select public.admin_rename_group((select v::uuid from public.t_vars where k = 'teamB'), 'Team Bee');
select public.admin_set_role('00000000-0000-0000-0000-000000000003', 'viewer');
select public.admin_set_role('00000000-0000-0000-0000-000000000003', 'student');
select public.t_expect_error($$select public.admin_set_role('00000000-0000-0000-0000-00000000000a', 'student')$$, 'own admin role');
select public.t_assert(public.admin_create_group('Spare') is not null, 'admin creates a group');
reset role;
select public.t_assert((select count(*) from public.memberships where user_id = '00000000-0000-0000-0000-000000000002') = 2, 'membership history kept');
select public.t_assert((select count(*) from public.memberships where user_id = '00000000-0000-0000-0000-000000000002' and left_at is null) = 1, 'one current membership');
select public.t_assert((select removed_by = '00000000-0000-0000-0000-00000000000a' from public.memberships where user_id = '00000000-0000-0000-0000-000000000002' and left_at is not null), 'removal attributed to the admin');

-- ------------------------------------------------------------------ viewer is read-only
set role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000000b","role":"authenticated"}', false);
select public.t_assert((select count(*) from public.uploads) = 1, 'viewer sees uploads');
select public.t_assert((select count(*) from storage.objects) = 1, 'viewer reads files');
select public.t_expect_error(format('select public.admin_set_group_lock(%L, false)', (select v from public.t_vars where k = 'teamA')), 'Administrators only');
reset role;

-- ------------------------------------------------------------------ verification dispatch
set role service_role;
select public.set_vault_secret('bomcheck_dispatch_token', 'tok-1');
select public.set_vault_secret('bomcheck_dispatch_token', 'tok-2');
select public.set_vault_secret('bomcheck_github_repo', 'owner/bomcheck');
reset role;

set role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000001","role":"authenticated"}', false);
insert into public.t_vars
select 'up2', (public.begin_upload('second try', 'bom.json', 1234, 300, 'abcd', '1.7', '{}'::jsonb, 'rules-x', 42, 'sess-1') ->> 'id');
insert into storage.objects (bucket_id, name)
select 'boms', storage_path from public.uploads where id = (select v::uuid from public.t_vars where k = 'up2');
select public.finish_upload((select v::uuid from public.t_vars where k = 'up2'));
select public.finish_upload((select v::uuid from public.t_vars where k = 'up2'));
reset role;
select public.t_assert((select count(*) from net.calls) = 1, 'one dispatch per completed upload');
select public.t_assert((select url = 'https://api.github.com/repos/owner/bomcheck/dispatches' and headers ->> 'Authorization' = 'Bearer tok-2'
  and body -> 'client_payload' ->> 'upload' = (select v from public.t_vars where k = 'up2') from net.calls), 'dispatch request is well formed');

-- the verification job (service role) writes results
set role service_role;
update public.uploads set status = 'verified', verified_at = now(), verified_summary = '{"compliance": 60}'::jsonb,
  result_path = group_id::text || '/' || id::text || '.result.json.gz'
where id = (select v::uuid from public.t_vars where k = 'up2');
insert into storage.objects (bucket_id, name) select 'results', result_path from public.uploads where id = (select v::uuid from public.t_vars where k = 'up2');
reset role;

set role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000001","role":"authenticated"}', false);
select public.t_assert((select count(*) from storage.objects where bucket_id = 'results') = 1, 'student reads the official result of the group');
reset role;
set role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000003","role":"authenticated"}', false);
select public.t_assert((select count(*) from storage.objects where bucket_id = 'results') = 0, 'other groups cannot read the result');
reset role;

\o
\echo 'database scenario: all checks passed'
