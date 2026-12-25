-- 플로우보드 데이터베이스 구조와 접근 권한.
-- Supabase 화면의 SQL Editor에 전체를 붙여 넣고 Run을 누른다. 여러 번 실행해도 데이터는 지워지지 않는다.
--
-- 원칙
--  · 로그인한 사람은 자신이 팀원인 프로젝트만 읽는다(행 단위 권한).
--  · 표에 직접 쓰는 권한은 주지 않는다. 쓰기는 아래 함수로만 하고, 함수가 권한과 형식을 확인한다.
--  · 저장할 때마다 revision을 확인해 다른 사람이 먼저 저장한 내용을 덮어쓰지 않는다.
begin;

create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated;

-- 표 -------------------------------------------------------------------
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 100),
  created_at timestamptz not null default now()
);

create table if not exists public.projects (
  id uuid primary key default gen_random_uuid(),
  state jsonb not null,
  revision integer not null default 1,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now()
);

create table if not exists public.project_members (
  project_id uuid not null references public.projects (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  role text not null default 'member' check (role in ('owner', 'member')),
  joined_at timestamptz not null default now(),
  primary key (project_id, user_id)
);
create index if not exists project_members_user on public.project_members (user_id);

-- 프로젝트마다 유효한 초대 링크는 하나. 새로 만들면 이전 링크는 못 쓴다.
create table if not exists public.project_invites (
  project_id uuid primary key references public.projects (id) on delete cascade,
  code text not null unique,
  expires_at timestamptz not null
);

-- 무료 요금제에는 자동 백업이 없어 최근 저장본을 남긴다(최대 50개, 프로젝트마다 약 5MB까지).
create table if not exists public.project_history (
  project_id uuid not null references public.projects (id) on delete cascade,
  revision integer not null,
  state jsonb not null,
  saved_by uuid references auth.users (id) on delete set null,
  saved_at timestamptz not null default now(),
  primary key (project_id, revision)
);

-- 권한 확인 함수 -----------------------------------------------------------
create or replace function private.is_member(pid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.project_members m
                 where m.project_id = pid and m.user_id = (select auth.uid()));
$$;

create or replace function private.is_owner(pid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.project_members m
                 where m.project_id = pid and m.user_id = (select auth.uid()) and m.role = 'owner');
$$;

create or replace function private.shares_project(other uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.project_members a
                 join public.project_members b on b.project_id = a.project_id
                 where a.user_id = (select auth.uid()) and b.user_id = other);
$$;

-- 달력에 있는 날짜만 날짜로 바꾸고, 아니면 null을 돌려준다.
create or replace function private.valid_day(t text) returns date
language plpgsql immutable set search_path = '' as $$
begin
  if t is null or t !~ '^\d{4}-\d{2}-\d{2}$' then return null; end if;
  return make_date(left(t, 4)::int, substr(t, 6, 2)::int, right(t, 2)::int);
exception when datetime_field_overflow then
  return null;
end;
$$;

-- 형식 확인. 자세한 규칙(선행 작업 순환 등)은 앱이 확인하고, 여기서는 화면을 깨뜨릴 값과 과도한 크기를 막는다.
create or replace function private.clean_state(s jsonb) returns jsonb
language plpgsql immutable set search_path = '' as $$
declare
  k text;
  first_day date;
  last_day date;
begin
  if s is null or jsonb_typeof(s) <> 'object' or s->'version' is distinct from '1'::jsonb
     or jsonb_typeof(s->'project') is distinct from 'object' then
    raise exception '지원하는 대시보드 형식(version 1)이 아닙니다.';
  end if;
  if octet_length(s::text) > 2000000 then
    raise exception '저장할 데이터는 2MB 이하여야 합니다.';
  end if;
  foreach k in array array['title', 'purpose', 'success', 'start', 'end'] loop
    if jsonb_typeof(s->'project'->k) is distinct from 'string' then
      raise exception '프로젝트 정보의 형식이 올바르지 않습니다.';
    end if;
  end loop;
  if btrim(s->'project'->>'title') = '' or private.valid_day(s->'project'->>'start') is null
     or private.valid_day(s->'project'->>'end') is null then
    raise exception '프로젝트 제목과 날짜를 확인하세요.';
  end if;
  foreach k in array array['goals', 'tasks', 'decisions'] loop
    if jsonb_typeof(s->k) is distinct from 'array' then
      raise exception '항목 형식이 올바르지 않습니다.';
    end if;
    if jsonb_array_length(s->k) > 500 then
      raise exception '항목은 종류별 500개까지 저장할 수 있습니다.';
    end if;
    if exists (
      select 1 from jsonb_array_elements(s->k) i
      where jsonb_typeof(i) <> 'object'
         or jsonb_typeof(i->'id') is distinct from 'string'
         or jsonb_typeof(i->'title') is distinct from 'string'
         or case when k = 'tasks'
              then private.valid_day(i->>'start') is null or private.valid_day(i->>'end') is null
                   or coalesce(i->>'status', '') not in ('예정', '진행 중', '완료', '차단')
                   or jsonb_typeof(coalesce(i->'owner', '""')) <> 'string'
              else private.valid_day(i->>'due') is null or jsonb_typeof(i->'done') is distinct from 'boolean' end
    ) then
      raise exception '항목 형식이 올바르지 않습니다.';
    end if;
  end loop;
  -- 앱은 하루마다 눈금을 그린다. 기간이 지나치게 길면 팀원 모두의 화면이 멈추므로 앱과 같은 10년으로 막는다.
  select min(d), max(d) into first_day, last_day from (
    select private.valid_day(x->>f) as d
    from (select s->'project' as x union all select jsonb_array_elements(s->'tasks')) items,
         unnest(array['start', 'end']) f) days;
  if last_day - first_day > 3650 then
    raise exception '전체 시간 범위는 10년 이내여야 합니다.';
  end if;
  return jsonb_build_object('version', 1, 'project', s->'project', 'goals', s->'goals',
                            'tasks', s->'tasks', 'decisions', s->'decisions');
end;
$$;

-- 한 프로젝트가 무료 저장 공간(500MB)을 다 쓰지 못하게 이력을 줄인다. 방금 저장한 내용은 항상 남긴다.
create or replace function private.trim_history(pid uuid, rev integer) returns void
language sql set search_path = '' as $$
  delete from public.project_history h using (
    select o.revision, sum(pg_column_size(o.state)) over (order by o.revision desc) as total
    from public.project_history o where o.project_id = pid) sizes
   where h.project_id = pid and h.revision = sizes.revision and h.revision < rev
     and (h.revision <= rev - 50 or sizes.total > 5000000);
$$;

-- 처음 로그인하면 Discord 표시 이름으로 프로필을 만든다 ---------------------------
create or replace function private.discord_name(meta jsonb) returns text
language sql immutable set search_path = '' as $$
  select left(coalesce(nullif(btrim(meta->'custom_claims'->>'global_name'), ''),
                       nullif(btrim(meta->>'full_name'), ''),
                       nullif(btrim(meta->>'name'), ''), '이름 없음'), 100);
$$;

create or replace function private.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, name) values (new.id, private.discord_name(new.raw_user_meta_data))
  on conflict (id) do nothing;
  return new;
end;
$$;

create or replace trigger pm_new_user after insert on auth.users
  for each row execute function private.handle_new_user();

insert into public.profiles (id, name)
  select u.id, private.discord_name(u.raw_user_meta_data) from auth.users u
  on conflict (id) do nothing;

-- 앱이 부르는 함수 ----------------------------------------------------------
create or replace function public.create_project(p_state jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := (select auth.uid());
  clean jsonb;
  pid uuid;
begin
  if uid is null then raise exception '로그인이 필요합니다.'; end if;
  if (select count(*) from public.projects p where p.created_by = uid) >= 20 then
    raise exception '프로젝트는 20개까지 만들 수 있습니다.';
  end if;
  clean := private.clean_state(p_state);
  insert into public.projects (state, created_by, updated_by) values (clean, uid, uid) returning id into pid;
  insert into public.project_members (project_id, user_id, role) values (pid, uid, 'owner');
  insert into public.project_history (project_id, revision, state, saved_by) values (pid, 1, clean, uid);
  return jsonb_build_object('id', pid, 'state', clean || jsonb_build_object('revision', 1));
end;
$$;

create or replace function public.save_project(p_id uuid, p_state jsonb, p_revision integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := (select auth.uid());
  clean jsonb;
  rev integer;
begin
  if uid is null or not private.is_member(p_id) then
    raise exception '이 프로젝트의 팀원이 아닙니다.';
  end if;
  clean := private.clean_state(p_state);
  update public.projects p
     set state = clean, revision = p.revision + 1, updated_by = uid, updated_at = now()
   where p.id = p_id and p.revision = p_revision
   returning p.revision into rev;
  if rev is null then
    raise exception '다른 팀원이 먼저 저장했습니다.' using errcode = 'PM409';
  end if;
  insert into public.project_history (project_id, revision, state, saved_by) values (p_id, rev, clean, uid);
  perform private.trim_history(p_id, rev);
  return clean || jsonb_build_object('revision', rev);
end;
$$;

create or replace function public.create_invite(p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  c text := replace(gen_random_uuid()::text, '-', '');
  e timestamptz := now() + interval '7 days';
begin
  if not private.is_owner(p_id) then raise exception '팀장만 초대 링크를 만들 수 있습니다.'; end if;
  insert into public.project_invites (project_id, code, expires_at) values (p_id, c, e)
  on conflict (project_id) do update set code = excluded.code, expires_at = excluded.expires_at;
  return jsonb_build_object('code', c, 'expires_at', e);
end;
$$;

create or replace function public.revoke_invite(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_owner(p_id) then raise exception '팀장만 초대 링크를 취소할 수 있습니다.'; end if;
  delete from public.project_invites i where i.project_id = p_id;
end;
$$;

create or replace function public.join_project(p_code text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := (select auth.uid());
  pid uuid;
begin
  if uid is null then raise exception '로그인이 필요합니다.'; end if;
  select i.project_id into pid from public.project_invites i where i.code = p_code and i.expires_at > now();
  if pid is null then
    raise exception '초대 링크가 만료되었거나 취소되었습니다. 팀장에게 새 링크를 받으세요.';
  end if;
  insert into public.project_members (project_id, user_id) values (pid, uid) on conflict do nothing;
  return pid;
end;
$$;

-- 팀장은 다른 팀원을 내보낼 수 있고, 팀원은 스스로 나갈 수 있다. 팀장은 나갈 수 없다.
create or replace function public.remove_member(p_id uuid, p_user uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not (private.is_owner(p_id) or (private.is_member(p_id) and p_user = (select auth.uid()))) then
    raise exception '팀원을 내보낼 권한이 없습니다.';
  end if;
  delete from public.project_members m
   where m.project_id = p_id and m.user_id = p_user and m.role <> 'owner';
  if not found then raise exception '팀장이거나 이미 나간 팀원입니다.'; end if;
  -- 내보낸 사람이 전에 받은 링크로 다시 들어오지 못하게 초대 링크도 취소한다.
  if p_user is distinct from (select auth.uid()) then
    delete from public.project_invites i where i.project_id = p_id;
  end if;
end;
$$;

-- 행 단위 권한 -------------------------------------------------------------
alter table public.profiles enable row level security;
alter table public.projects enable row level security;
alter table public.project_members enable row level security;
alter table public.project_invites enable row level security;
alter table public.project_history enable row level security;

drop policy if exists "나와 같은 프로젝트 사람 보기" on public.profiles;
create policy "나와 같은 프로젝트 사람 보기" on public.profiles for select to authenticated
  using (id = (select auth.uid()) or private.shares_project(id));
drop policy if exists "내 이름 바꾸기" on public.profiles;
create policy "내 이름 바꾸기" on public.profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));
drop policy if exists "팀원만 프로젝트 보기" on public.projects;
create policy "팀원만 프로젝트 보기" on public.projects for select to authenticated using (private.is_member(id));
drop policy if exists "팀원만 팀원 목록 보기" on public.project_members;
create policy "팀원만 팀원 목록 보기" on public.project_members for select to authenticated using (private.is_member(project_id));
drop policy if exists "팀장만 초대 보기" on public.project_invites;
create policy "팀장만 초대 보기" on public.project_invites for select to authenticated using (private.is_owner(project_id));
drop policy if exists "팀원만 저장본 보기" on public.project_history;
create policy "팀원만 저장본 보기" on public.project_history for select to authenticated using (private.is_member(project_id));

-- 기본으로 넓게 열릴 수 있는 권한을 모두 거두고 필요한 것만 준다.
revoke all on public.profiles, public.projects, public.project_members, public.project_invites, public.project_history
  from public, anon, authenticated;
grant select on public.profiles, public.projects, public.project_members, public.project_invites, public.project_history
  to authenticated;
grant update (name) on public.profiles to authenticated;

revoke all on all functions in schema private from public, anon, authenticated;
grant execute on function private.is_member(uuid), private.is_owner(uuid), private.shares_project(uuid) to authenticated;

revoke all on function public.create_project(jsonb), public.save_project(uuid, jsonb, integer), public.create_invite(uuid),
  public.revoke_invite(uuid), public.join_project(text), public.remove_member(uuid, uuid) from public, anon;
grant execute on function public.create_project(jsonb), public.save_project(uuid, jsonb, integer), public.create_invite(uuid),
  public.revoke_invite(uuid), public.join_project(text), public.remove_member(uuid, uuid) to authenticated;

commit;
notify pgrst, 'reload schema';
