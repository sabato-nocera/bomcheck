-- bomcheck database: accounts, groups, uploads, tracking events, storage buckets and
-- row-level security. Clients never write tables directly: every change goes through
-- the security-definer functions below, which also record IP address and user agent.

create extension if not exists pg_net with schema extensions;

-- ------------------------------------------------------------------ tables

create type public.app_role as enum ('student', 'admin', 'viewer');
create type public.upload_status as enum ('uploading', 'uploaded', 'verified', 'failed');

create table public.profiles (
  user_id uuid primary key references auth.users (id) on delete cascade,
  full_name text not null,
  email text not null unique,
  student_id text,
  role public.app_role not null default 'student',
  must_change_password boolean not null default true,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz
);

create table public.groups (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) between 1 and 80),
  join_code text not null unique,
  locked boolean not null default false,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);

create table public.memberships (
  id bigint generated always as identity primary key,
  group_id uuid not null references public.groups (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  joined_at timestamptz not null default now(),
  left_at timestamptz,
  added_by uuid references auth.users (id) on delete set null,
  removed_by uuid references auth.users (id) on delete set null
);
create unique index memberships_one_current on public.memberships (user_id) where left_at is null;
create index memberships_group on public.memberships (group_id);

create table public.uploads (
  id uuid primary key default gen_random_uuid(),
  group_id uuid references public.groups (id) on delete set null,
  user_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  note text not null,
  file_name text,
  bytes bigint not null,
  gz_bytes bigint,
  sha256 text not null,
  spec_version text,
  storage_path text not null unique,
  status public.upload_status not null default 'uploading',
  -- What the student's browser computed and showed.
  client_summary jsonb,
  client_rules text,
  client_ms integer,
  -- Official re-check by the GitHub Actions job.
  verified_summary jsonb,
  verified_at timestamptz,
  verify_error text,
  result_path text,
  previous_upload uuid references public.uploads (id) on delete set null,
  diff jsonb,
  ip text,
  user_agent text,
  session_id text
);
create index uploads_group on public.uploads (group_id, created_at);
create index uploads_status on public.uploads (status);

create table public.events (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  client_at timestamptz,
  user_id uuid references auth.users (id) on delete set null,
  group_id uuid references public.groups (id) on delete set null,
  session_id text,
  kind text not null,
  detail jsonb,
  ip text,
  user_agent text
);
create index events_user on public.events (user_id, created_at);

-- ------------------------------------------------------------------ helpers

create or replace function public.my_role() returns public.app_role
language sql stable security definer set search_path = public as $$
  select role from profiles where user_id = auth.uid()
$$;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select role = 'admin' from profiles where user_id = auth.uid()), false)
$$;

create or replace function public.is_staff() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select role in ('admin', 'viewer') from profiles where user_id = auth.uid()), false)
$$;

create or replace function public.my_group_id() returns uuid
language sql stable security definer set search_path = public as $$
  select group_id from memberships where user_id = auth.uid() and left_at is null
$$;

create or replace function public.request_ip() returns text
language sql stable as $$
  select nullif(trim(coalesce(
    split_part(current_setting('request.headers', true)::json ->> 'x-forwarded-for', ',', 1),
    current_setting('request.headers', true)::json ->> 'cf-connecting-ip',
    current_setting('request.headers', true)::json ->> 'x-real-ip'
  )), '')
$$;

create or replace function public.request_user_agent() returns text
language sql stable as $$
  select current_setting('request.headers', true)::json ->> 'user-agent'
$$;

create or replace function public.log_event(p_kind text, p_detail jsonb default null, p_session text default null)
returns void language sql security definer set search_path = public as $$
  insert into events (user_id, group_id, session_id, kind, detail, ip, user_agent)
  values (auth.uid(), my_group_id(), p_session, p_kind, p_detail, request_ip(), request_user_agent())
$$;

-- ------------------------------------------------------------------ row-level security

alter table public.profiles enable row level security;
alter table public.groups enable row level security;
alter table public.memberships enable row level security;
alter table public.uploads enable row level security;
alter table public.events enable row level security;

create policy profiles_read on public.profiles for select to authenticated using (
  user_id = auth.uid()
  or public.is_staff()
  or user_id in (select m.user_id from public.memberships m where m.group_id = public.my_group_id() and m.left_at is null)
);
create policy groups_read on public.groups for select to authenticated using (public.is_staff() or id = public.my_group_id());
create policy memberships_read on public.memberships for select to authenticated using (
  public.is_staff() or user_id = auth.uid() or group_id = public.my_group_id()
);
create policy uploads_read on public.uploads for select to authenticated using (
  public.is_staff() or user_id = auth.uid() or group_id = public.my_group_id()
);
create policy events_read on public.events for select to authenticated using (public.is_staff());

-- ------------------------------------------------------------------ student functions

create or replace function public.me() returns json
language plpgsql security definer set search_path = public as $$
declare
  result json;
begin
  update profiles set last_seen_at = now() where user_id = auth.uid();
  select json_build_object(
    'profile', (select row_to_json(p) from (select user_id, full_name, email, student_id, role, must_change_password from profiles where user_id = auth.uid()) p),
    'group', (select row_to_json(g) from (select id, name, join_code, locked, created_at from groups where id = my_group_id()) g),
    'members', coalesce((
      select json_agg(json_build_object('user_id', pr.user_id, 'full_name', pr.full_name, 'joined_at', m.joined_at) order by m.joined_at)
      from memberships m join profiles pr on pr.user_id = m.user_id
      where m.group_id = my_group_id() and m.left_at is null
    ), '[]'::json)
  ) into result;
  return result;
end $$;

create or replace function public.mark_password_changed(p_session text default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  update profiles set must_change_password = false where user_id = auth.uid();
  perform log_event('password_changed', null, p_session);
end $$;

create or replace function public.new_join_code() returns text
language plpgsql as $$
declare
  alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  code text;
begin
  loop
    code := '';
    for i in 1..6 loop
      code := code || substr(alphabet, 1 + floor(random() * length(alphabet))::int, 1);
    end loop;
    exit when not exists (select 1 from groups where join_code = code);
  end loop;
  return code;
end $$;

create or replace function public.leave_current_group(p_by uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  g groups;
begin
  select * into g from groups where id = (select group_id from memberships where user_id = auth.uid() and left_at is null);
  if g.id is null then return; end if;
  if g.locked then raise exception 'Your group % is locked.', g.name using errcode = 'P0001'; end if;
  update memberships set left_at = now(), removed_by = p_by where user_id = auth.uid() and left_at is null;
end $$;

create or replace function public.create_group(p_name text, p_session text default null) returns json
language plpgsql security definer set search_path = public as $$
declare
  gid uuid;
begin
  if auth.uid() is null then raise exception 'Not signed in.'; end if;
  perform leave_current_group(auth.uid());
  insert into groups (name, join_code, created_by) values (trim(p_name), new_join_code(), auth.uid()) returning id into gid;
  insert into memberships (group_id, user_id, added_by) values (gid, auth.uid(), auth.uid());
  perform log_event('group_created', json_build_object('group_id', gid, 'name', trim(p_name))::jsonb, p_session);
  return me();
end $$;

create or replace function public.join_group(p_code text, p_session text default null) returns json
language plpgsql security definer set search_path = public as $$
declare
  g groups;
begin
  if auth.uid() is null then raise exception 'Not signed in.'; end if;
  select * into g from groups where join_code = upper(trim(p_code));
  if g.id is null then raise exception 'No group has the code %.', upper(trim(p_code)) using errcode = 'P0001'; end if;
  if g.locked then raise exception 'The group % is locked.', g.name using errcode = 'P0001'; end if;
  if g.id = my_group_id() then return me(); end if;
  perform leave_current_group(auth.uid());
  insert into memberships (group_id, user_id, added_by) values (g.id, auth.uid(), auth.uid());
  perform log_event('group_joined', json_build_object('group_id', g.id)::jsonb, p_session);
  return me();
end $$;

create or replace function public.leave_group(p_session text default null) returns json
language plpgsql security definer set search_path = public as $$
declare
  gid uuid := my_group_id();
begin
  perform leave_current_group(auth.uid());
  perform log_event('group_left', json_build_object('group_id', gid)::jsonb, p_session);
  return me();
end $$;

create or replace function public.begin_upload(
  p_note text,
  p_file_name text,
  p_bytes bigint,
  p_gz_bytes bigint,
  p_sha256 text,
  p_spec_version text,
  p_client_summary jsonb,
  p_client_rules text,
  p_client_ms integer,
  p_session text default null
) returns json
language plpgsql security definer set search_path = public as $$
declare
  prof profiles;
  gid uuid := my_group_id();
  uid uuid := gen_random_uuid();
  path text;
begin
  select * into prof from profiles where user_id = auth.uid();
  if prof.user_id is null then raise exception 'No profile for this account.' using errcode = 'P0001'; end if;
  if prof.must_change_password then raise exception 'Change your password first.' using errcode = 'P0001'; end if;
  if gid is null then raise exception 'Join or create a group first.' using errcode = 'P0001'; end if;
  if coalesce(length(trim(p_note)), 0) = 0 then raise exception 'A note is required.' using errcode = 'P0001'; end if;
  if p_bytes > 100 * 1024 * 1024 then raise exception 'The file is larger than 100 MB.' using errcode = 'P0001'; end if;
  if p_gz_bytes > 50 * 1024 * 1024 then raise exception 'The compressed file is larger than 50 MB.' using errcode = 'P0001'; end if;
  path := gid::text || '/' || uid::text || '.json.gz';
  insert into uploads (id, group_id, user_id, note, file_name, bytes, gz_bytes, sha256, spec_version, storage_path,
                       client_summary, client_rules, client_ms, ip, user_agent, session_id)
  values (uid, gid, auth.uid(), trim(p_note), p_file_name, p_bytes, p_gz_bytes, p_sha256, p_spec_version, path,
          p_client_summary, p_client_rules, p_client_ms, request_ip(), request_user_agent(), p_session);
  return json_build_object('id', uid, 'storage_path', path);
end $$;

create or replace function public.finish_upload(p_id uuid) returns json
language plpgsql security definer set search_path = public, storage as $$
declare
  u uploads;
begin
  select * into u from uploads where id = p_id and user_id = auth.uid();
  if u.id is null then raise exception 'Unknown upload.' using errcode = 'P0001'; end if;
  if u.status <> 'uploading' then return json_build_object('id', u.id, 'status', u.status); end if;
  if not exists (select 1 from storage.objects o where o.bucket_id = 'boms' and o.name = u.storage_path) then
    raise exception 'The file has not arrived in storage.' using errcode = 'P0001';
  end if;
  update uploads set status = 'uploaded' where id = p_id;
  return json_build_object('id', u.id, 'status', 'uploaded');
end $$;

create or replace function public.log_events(p_events jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare
  e jsonb;
  n int := 0;
begin
  if auth.uid() is null or jsonb_typeof(p_events) <> 'array' then return; end if;
  for e in select * from jsonb_array_elements(p_events) loop
    n := n + 1;
    exit when n > 200;
    insert into events (client_at, user_id, group_id, session_id, kind, detail, ip, user_agent)
    values (
      nullif(e ->> 'at', '')::timestamptz,
      auth.uid(),
      my_group_id(),
      e ->> 'session',
      coalesce(left(e ->> 'kind', 64), 'unknown'),
      e -> 'detail',
      request_ip(),
      request_user_agent()
    );
  end loop;
end $$;

create or replace function public.ping() returns text language sql as $$ select 'ok' $$;

-- ------------------------------------------------------------------ admin functions

create or replace function public.require_admin() returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'Administrators only.' using errcode = '42501'; end if;
end $$;

create or replace function public.admin_set_group_lock(p_group uuid, p_locked boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform require_admin();
  update groups set locked = p_locked where id = p_group;
  perform log_event(case when p_locked then 'admin_group_locked' else 'admin_group_unlocked' end, json_build_object('group_id', p_group)::jsonb);
end $$;

create or replace function public.admin_rename_group(p_group uuid, p_name text) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform require_admin();
  update groups set name = trim(p_name) where id = p_group;
  perform log_event('admin_group_renamed', json_build_object('group_id', p_group, 'name', trim(p_name))::jsonb);
end $$;

create or replace function public.admin_create_group(p_name text) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  gid uuid;
begin
  perform require_admin();
  insert into groups (name, join_code, created_by) values (trim(p_name), new_join_code(), auth.uid()) returning id into gid;
  return gid;
end $$;

-- Move a user to a group (or out of every group when p_group is null), ignoring locks.
create or replace function public.admin_move_member(p_user uuid, p_group uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform require_admin();
  update memberships set left_at = now(), removed_by = auth.uid() where user_id = p_user and left_at is null;
  if p_group is not null then
    insert into memberships (group_id, user_id, added_by) values (p_group, p_user, auth.uid());
  end if;
  perform log_event('admin_member_moved', json_build_object('user_id', p_user, 'group_id', p_group)::jsonb);
end $$;

create or replace function public.admin_set_role(p_user uuid, p_role public.app_role) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform require_admin();
  if p_user = auth.uid() and p_role <> 'admin' then raise exception 'You cannot remove your own admin role.'; end if;
  update profiles set role = p_role where user_id = p_user;
  perform log_event('admin_role_changed', json_build_object('user_id', p_user, 'role', p_role)::jsonb);
end $$;

-- ------------------------------------------------------------------ storage

insert into storage.buckets (id, name, public, file_size_limit)
values ('boms', 'boms', false, 52428800), ('results', 'results', false, 52428800)
on conflict (id) do nothing;

create policy boms_insert on storage.objects for insert to authenticated with check (
  bucket_id = 'boms'
  and exists (select 1 from public.uploads u where u.storage_path = name and u.user_id = auth.uid() and u.status = 'uploading')
);

create policy bomcheck_read on storage.objects for select to authenticated using (
  bucket_id in ('boms', 'results')
  and (
    public.is_staff()
    or exists (
      select 1 from public.uploads u
      where (u.storage_path = name or u.result_path = name)
        and (u.user_id = auth.uid() or u.group_id = public.my_group_id())
    )
  )
);

-- ------------------------------------------------------------------ verification dispatch

-- Called by the deploy workflow (secret key only) to store values in Vault.
create or replace function public.set_vault_secret(p_name text, p_value text) returns void
language plpgsql security definer set search_path = public, vault as $$
declare
  sid uuid;
begin
  select id into sid from vault.secrets where name = p_name;
  if sid is null then
    perform vault.create_secret(p_value, p_name);
  else
    perform vault.update_secret(sid, p_value, p_name);
  end if;
end $$;
revoke all on function public.set_vault_secret(text, text) from public, anon, authenticated;
grant execute on function public.set_vault_secret(text, text) to service_role;

-- Ask GitHub Actions to verify as soon as an upload is complete (needs the dispatch token in Vault).
create or replace function public.dispatch_verify() returns trigger
language plpgsql security definer set search_path = public, extensions as $$
declare
  token text;
  repo text;
begin
  if new.status = 'uploaded' and old.status is distinct from 'uploaded' then
    select decrypted_secret into token from vault.decrypted_secrets where name = 'bomcheck_dispatch_token';
    select decrypted_secret into repo from vault.decrypted_secrets where name = 'bomcheck_github_repo';
    if token is not null and repo is not null then
      perform net.http_post(
        url := 'https://api.github.com/repos/' || repo || '/dispatches',
        body := jsonb_build_object('event_type', 'verify-upload', 'client_payload', jsonb_build_object('upload', new.id)),
        headers := jsonb_build_object(
          'Authorization', 'Bearer ' || token,
          'Accept', 'application/vnd.github+json',
          'X-GitHub-Api-Version', '2022-11-28',
          'User-Agent', 'bomcheck',
          'Content-Type', 'application/json'
        )
      );
    end if;
  end if;
  return new;
end $$;

create trigger uploads_dispatch_verify after update of status on public.uploads
for each row execute function public.dispatch_verify();

-- ------------------------------------------------------------------ grants

-- PostgreSQL lets everyone (PUBLIC) execute new functions, and Supabase also grants them to
-- anon and authenticated: start from nothing and grant only what the web app calls.
revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on function public.ping() to anon, authenticated;
-- Used inside row-level security policies, which run as the caller.
grant execute on function public.my_role(), public.is_admin(), public.is_staff(), public.my_group_id() to authenticated;
grant execute on function
  public.me(),
  public.mark_password_changed(text),
  public.create_group(text, text),
  public.join_group(text, text),
  public.leave_group(text),
  public.begin_upload(text, text, bigint, bigint, text, text, jsonb, text, integer, text),
  public.finish_upload(uuid),
  public.log_events(jsonb),
  public.admin_set_group_lock(uuid, boolean),
  public.admin_rename_group(uuid, text),
  public.admin_create_group(text),
  public.admin_move_member(uuid, uuid),
  public.admin_set_role(uuid, public.app_role)
to authenticated;
grant execute on all functions in schema public to service_role;

-- Tables are read through row-level security; every change goes through the functions above.
revoke all on all tables in schema public from anon;
revoke insert, update, delete, truncate, references, trigger on all tables in schema public from authenticated;
