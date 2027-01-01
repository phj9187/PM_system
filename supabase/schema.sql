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

-- 이름과 계정의 연결. 작업의 담당자는 이름으로 적고, 그 이름이 누구의 계정인지는 여기서 찾는다.
-- main은 그 팀원이 이 프로젝트에서 보이는 이름이고, 나머지는 대화에서 불리는 이름처럼 팀장이 이어 둔 이름이다.
create table if not exists public.project_names (
  project_id uuid not null,
  name text not null check (name = btrim(name) and char_length(name) between 1 and 100 and position(',' in name) = 0),
  user_id uuid not null,
  main boolean not null default false,
  primary key (project_id, name),
  foreign key (project_id, user_id) references public.project_members (project_id, user_id) on delete cascade
);
create unique index if not exists project_names_main on public.project_names (project_id, user_id) where main;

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

-- Discord 대화 자동 인식 -------------------------------------------------------
-- 프로젝트마다 Discord 채널 하나를 연결한다. 대화 원문은 저장하지 않고 어디까지 읽었는지(cursor)만 남긴다.
create table if not exists public.project_discord (
  project_id uuid primary key references public.projects (id) on delete cascade,
  channel_id text not null check (channel_id ~ '^\d{5,25}$'),
  channel_name text not null default '',
  guild_id text not null default '',
  cursor text not null default '',
  linked_by uuid references auth.users (id) on delete set null,
  last_try timestamptz,
  last_sync timestamptz,
  last_error text not null default '',
  syncing_until timestamptz
);

alter table public.project_discord add column if not exists notice_error text not null default '';

-- 연결한 채널로 보낼 알림(막힘 보고, 결정 요청). 내용은 적지 않고 무엇이 생겼는지만 적어 두며, 보내면 지운다.
create table if not exists private.notices (
  id bigint generated always as identity primary key,
  project_id uuid not null references public.projects (id) on delete cascade,
  kind text not null check (kind in ('blocked', 'decision')),
  item_id text not null,
  made_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  locked_until timestamptz,
  unique (project_id, kind, item_id)
);

-- Gemini가 대화에서 찾은 제안. 사람이 추가하거나 거절해야 대시보드가 바뀐다.
create table if not exists public.proposals (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects (id) on delete cascade,
  kind text not null check (kind in ('goal', 'task', 'conflict')),
  status text not null default 'proposed' check (status in ('proposed', 'accepted', 'rejected', 'resolved')),
  title text not null check (char_length(title) between 1 and 500),
  title_key text not null,
  fields jsonb not null default '{}',
  evidence jsonb not null default '[]',
  created_at timestamptz not null default now(),
  decided_by uuid references auth.users (id) on delete set null,
  decided_at timestamptz,
  unique (project_id, kind, title_key)
);
create index if not exists proposals_recent on public.proposals (project_id, created_at desc);

-- 10분마다 수집 기능을 부르는 예약 작업임을 확인하는 값. 처음 실행할 때 무작위로 만들어지고 화면·코드에는 나오지 않는다.
create table if not exists private.settings (name text primary key, value text not null);
insert into private.settings (name, value)
  values ('cron_secret', replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''))
  on conflict (name) do nothing;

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

-- 팀원이 들어오거나 이름을 바꾸면 그 이름을 계정과 잇는다. 이미 다른 팀원의 이름이면 뒤에 번호를 붙인다.
-- 전에 쓰던 이름도 이어진 채로 남으므로 이미 배정된 작업은 그대로 그 사람의 것이다.
create or replace function private.set_main_name(pid uuid, uid uuid, wanted text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  base text := left(btrim(regexp_replace(replace(wanted, ',', ' '), '\s+', ' ', 'g')), 90);
  pick text;
  n integer := 1;
begin
  if base = '' then base := '이름 없음'; end if;
  base := btrim(base);
  pick := base;
  perform 1 from public.projects p where p.id = pid for update; -- 같은 이름이 동시에 들어오지 않게 한다.
  while exists (select 1 from public.project_names x where x.project_id = pid and x.name = pick and x.user_id <> uid) loop
    n := n + 1;
    pick := base || ' (' || n || ')';
  end loop;
  update public.project_names x set main = false where x.project_id = pid and x.user_id = uid and x.main and x.name <> pick;
  insert into public.project_names (project_id, name, user_id, main) values (pid, pick, uid, true)
    on conflict (project_id, name) do update set main = true;
end;
$$;

create or replace function private.handle_member_name() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_table_name = 'project_members' then
    perform private.set_main_name(new.project_id, new.user_id, (select p.name from public.profiles p where p.id = new.user_id));
  else
    perform private.set_main_name(m.project_id, new.id, new.name)
      from (select x.project_id from public.project_members x where x.user_id = new.id order by x.project_id) m;
  end if;
  return new;
end;
$$;

create or replace trigger pm_member_name after insert on public.project_members
  for each row execute function private.handle_member_name();
create or replace trigger pm_profile_name after update of name on public.profiles
  for each row when (old.name is distinct from new.name) execute function private.handle_member_name();

-- 이 기능보다 먼저 들어온 팀원의 이름을 채운다.
select private.set_main_name(m.project_id, m.user_id, p.name)
  from public.project_members m join public.profiles p on p.id = m.user_id
 where not exists (select 1 from public.project_names x where x.project_id = m.project_id and x.user_id = m.user_id and x.main)
 order by m.joined_at;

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

-- 작업에 적힌 이름을 팀원 계정과 잇는다. p_user가 null이면 연결을 푼다. 팀원이 지금 쓰는 이름은 바꿀 수 없다.
create or replace function public.link_name(p_id uuid, p_name text, p_user uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  wanted text := btrim(coalesce(p_name, ''));
begin
  if not private.is_owner(p_id) then raise exception '팀장만 이름을 계정과 연결할 수 있습니다.'; end if;
  if char_length(wanted) not between 1 and 100 or position(',' in wanted) > 0 then
    raise exception '이름은 쉼표 없이 1~100자여야 합니다.';
  end if;
  perform 1 from public.projects p where p.id = p_id for update;
  if exists (select 1 from public.project_names x where x.project_id = p_id and x.name = wanted and x.main) then
    raise exception '팀원이 지금 쓰고 있는 이름이라 바꿀 수 없습니다.';
  end if;
  delete from public.project_names x where x.project_id = p_id and x.name = wanted;
  if p_user is null then return; end if;
  if not exists (select 1 from public.project_members m where m.project_id = p_id and m.user_id = p_user) then
    raise exception '이 프로젝트의 팀원이 아닙니다.';
  end if;
  if (select count(*) from public.project_names x where x.project_id = p_id) >= 500 then
    raise exception '이름은 프로젝트마다 500개까지 연결할 수 있습니다.';
  end if;
  insert into public.project_names (project_id, name, user_id) values (p_id, wanted, p_user);
end;
$$;

-- Discord 제안을 처리하는 함수 -------------------------------------------------
-- 수집 기능(discord-sync)이 요청한 사람을 확인할 때 쓴다. Discord 계정 번호는 본인이 바꿀 수 없는 로그인 기록에서 읽는다.
create or replace function public.my_discord_access(p_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('user_id', (select auth.uid()), 'member', private.is_member(p_id),
    'owner', private.is_owner(p_id),
    'discord_id', (select i.provider_id from auth.identities i
                   where i.user_id = (select auth.uid()) and i.provider = 'discord' limit 1));
$$;

create or replace function public.unlink_discord(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_owner(p_id) then raise exception '팀장만 채널 연결을 바꿀 수 있습니다.'; end if;
  delete from public.project_discord d where d.project_id = p_id;
end;
$$;

-- 제안을 목표·작업으로 추가한다. 그 순간의 최신 상태 뒤에 붙이므로 다른 팀원의 저장을 덮어쓰지 않는다.
create or replace function public.accept_proposal(p_proposal uuid, p_item jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := (select auth.uid());
  prop public.proposals;
  cur jsonb;
  grp text;
  item jsonb;
  rev integer;
begin
  select * into prop from public.proposals p where p.id = p_proposal;
  if uid is null or prop.id is null or not private.is_member(prop.project_id) then
    raise exception '제안을 찾을 수 없습니다.';
  end if;
  -- 저장과 같은 순서로 프로젝트를 먼저 잠근 뒤 제안 상태를 다시 확인한다.
  select p.state into cur from public.projects p where p.id = prop.project_id for update;
  select * into prop from public.proposals p where p.id = p_proposal for update;
  if prop.status is distinct from 'proposed' or prop.kind not in ('goal', 'task') then
    raise exception '이미 처리한 제안입니다.';
  end if;
  if jsonb_typeof(p_item) is distinct from 'object' then raise exception '항목 형식이 올바르지 않습니다.'; end if;
  grp := prop.kind || 's';
  item := p_item || jsonb_build_object('id', 'dc_' || prop.id);
  if grp = 'tasks' and not exists (select 1 from jsonb_array_elements(cur->'goals') g where g->>'id' = item->>'goal') then
    item := item || '{"goal": ""}';
  end if;
  cur := private.clean_state(jsonb_set(cur, array[grp], (cur->grp) || jsonb_build_array(item)));
  update public.projects p set state = cur, revision = p.revision + 1, updated_by = uid, updated_at = now()
   where p.id = prop.project_id returning p.revision into rev;
  insert into public.project_history (project_id, revision, state, saved_by) values (prop.project_id, rev, cur, uid);
  perform private.trim_history(prop.project_id, rev);
  update public.proposals p set status = 'accepted', decided_by = uid, decided_at = now() where p.id = prop.id;
  return cur || jsonb_build_object('revision', rev);
end;
$$;

-- 제안은 거절, '확인 필요'는 확인함으로 닫는다. 닫은 내용은 다시 올라오지 않는다.
create or replace function public.close_proposal(p_proposal uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.proposals p
     set status = case when p.kind = 'conflict' then 'resolved' else 'rejected' end,
         decided_by = (select auth.uid()), decided_at = now()
   where p.id = p_proposal and p.status = 'proposed' and private.is_member(p.project_id);
  if not found then raise exception '이미 처리했거나 찾을 수 없는 제안입니다.'; end if;
end;
$$;

-- 아래 네 함수와 notice_begin, notice_finish는 수집 기능(discord-sync)만 부른다. 로그인한 사람에게는 권한을 주지 않는다.
create or replace function public.check_cron_secret(p_secret text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from private.settings s where s.name = 'cron_secret' and s.value = p_secret);
$$;

create or replace function public.link_discord(p_id uuid, p_user uuid, p_channel text, p_name text, p_guild text) returns void
language sql security definer set search_path = '' as $$
  insert into public.project_discord as d (project_id, channel_id, channel_name, guild_id, linked_by)
  values (p_id, p_channel, left(p_name, 100), p_guild, p_user)
  on conflict (project_id) do update set channel_name = excluded.channel_name, guild_id = excluded.guild_id,
    linked_by = excluded.linked_by, last_error = '',
    cursor = case when d.channel_id = excluded.channel_id then d.cursor else '' end,
    last_try = case when d.channel_id = excluded.channel_id then d.last_try end,
    last_sync = case when d.channel_id = excluded.channel_id then d.last_sync end,
    syncing_until = case when d.channel_id = excluded.channel_id then d.syncing_until end,
    channel_id = excluded.channel_id;
$$;

-- 가져올 차례인 프로젝트를 골라 '가져오는 중'으로 표시한다. 두 번 겹쳐 실행되지 않고, 중간에 멈춰도 4분 뒤 다시 시도한다.
create or replace function public.sync_begin(p_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  ids uuid[];
begin
  with due as (
    select d.project_id from public.project_discord d
     where (d.syncing_until is null or d.syncing_until < now())
       and case when p_id is null then d.last_try is null or d.last_try < now() - interval '9 minutes'
                else d.project_id = p_id and (d.last_try is null or d.last_try < now() - interval '20 seconds') end
     order by d.last_try nulls first limit 5 for update skip locked),
  claimed as (
    update public.project_discord d set syncing_until = now() + interval '4 minutes', last_try = now()
      from due where d.project_id = due.project_id returning d.project_id)
  select array_agg(c.project_id) into ids from claimed c;
  return coalesce((select jsonb_agg(jsonb_build_object('project_id', d.project_id, 'channel_id', d.channel_id,
      'guild_id', d.guild_id, 'cursor', d.cursor, 'state', p.state,
      'discord_id', (select i.provider_id from auth.identities i
                     where i.user_id = d.linked_by and i.provider = 'discord' limit 1),
      'known', coalesce((select jsonb_agg(jsonb_build_object('kind', k.kind, 'title', k.title, 'status', k.status))
                         from (select * from public.proposals q where q.project_id = d.project_id
                               order by q.created_at desc limit 200) k), '[]')))
    from public.project_discord d join public.projects p on p.id = d.project_id where d.project_id = any (ids)), '[]');
end;
$$;

create or replace function public.sync_finish(p_id uuid, p_channel text, p_cursor text, p_proposals jsonb, p_error text)
returns integer
language plpgsql security definer set search_path = '' as $$
declare
  added integer := 0;
begin
  -- 가져오는 동안 채널이 바뀌었거나 연결이 풀렸으면 결과를 버린다.
  update public.project_discord d
     set syncing_until = null, last_error = left(p_error, 300),
         cursor = case when p_error = '' then coalesce(nullif(p_cursor, ''), d.cursor) else d.cursor end,
         last_sync = case when p_error = '' then now() else d.last_sync end
   where d.project_id = p_id and d.channel_id = p_channel;
  if not found or p_error <> '' then return 0; end if;
  insert into public.proposals (project_id, kind, title, title_key, fields, evidence)
    select p_id, x->>'kind', x->>'title', x->>'title_key', coalesce(x->'fields', '{}'), coalesce(x->'evidence', '[]')
      from jsonb_array_elements(p_proposals) x
    on conflict (project_id, kind, title_key) do nothing;
  get diagnostics added = row_count;
  return added;
end;
$$;

-- Discord 알림 ---------------------------------------------------------------
-- 저장할 때 새로 막힌 작업과 새 결정 요청을 찾아 알림 목록에 넣는다. 채널을 연결한 프로젝트만 한다.
create or replace function private.find_notices() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.project_discord d where d.project_id = new.id) then return null; end if;
  insert into private.notices (project_id, kind, item_id, made_by)
    select new.id, 'blocked', t->>'id', new.updated_by from jsonb_array_elements(new.state->'tasks') t
     where t->>'status' = '차단' and not exists (
       select 1 from jsonb_array_elements(old.state->'tasks') o where o->>'id' = t->>'id' and o->>'status' = '차단')
    union
    select new.id, 'decision', d->>'id', new.updated_by from jsonb_array_elements(new.state->'decisions') d
     where d->'done' = 'false' and not exists (
       select 1 from jsonb_array_elements(old.state->'decisions') o where o->>'id' = d->>'id')
    on conflict (project_id, kind, item_id) do nothing;
  return null;
end;
$$;

create or replace trigger pm_find_notices after update of state on public.projects
  for each row when (old.state is distinct from new.state) execute function private.find_notices();

-- 보낼 알림을 골라 지금 상태로 내용을 채운다. 그사이 풀리거나 정해진 것은 보내지 않는다.
-- 부를 사람: 막힘은 작업 담당자와 팀장, 결정은 결정할 사람(없거나 계정과 연결되지 않았으면 팀장). 직접 올린 사람은 부르지 않는다.
create or replace function public.notice_begin() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  picked bigint[];
  n record;
  item jsonb;
  who text;
  uids uuid[];
  result jsonb := '[]';
begin
  delete from private.notices x
   where (x.locked_until is null or x.locked_until < now())
     and (x.created_at < now() - interval '1 day'
          or not exists (select 1 from public.project_discord d where d.project_id = x.project_id));
  with due as (
    select x.id from private.notices x where x.locked_until is null or x.locked_until < now()
     order by x.id limit 50 for update skip locked),
  claimed as (
    update private.notices x set locked_until = now() + interval '2 minutes' from due where x.id = due.id returning x.id)
  select array_agg(c.id) into picked from claimed c;
  for n in
    select x.*, d.channel_id, p.state from private.notices x
      join public.project_discord d on d.project_id = x.project_id
      join public.projects p on p.id = x.project_id
     where x.id = any (picked) order by x.id
  loop
    item := null;
    if n.kind = 'blocked' then
      select t into item from jsonb_array_elements(n.state->'tasks') t where t->>'id' = n.item_id and t->>'status' = '차단' limit 1;
      who := item->>'owner';
    else
      select d into item from jsonb_array_elements(n.state->'decisions') d where d->>'id' = n.item_id and d->'done' = 'false' limit 1;
      who := item->>'to';
    end if;
    if item is null then
      delete from private.notices x where x.id = n.id;
      continue;
    end if;
    select coalesce(array_agg(distinct x.user_id), '{}') into uids from public.project_names x
     where x.project_id = n.project_id and x.name in (select btrim(w) from unnest(string_to_array(who, ',')) w);
    if n.kind = 'blocked' or uids = '{}' then
      uids := uids || array(select m.user_id from public.project_members m where m.project_id = n.project_id and m.role = 'owner');
    end if;
    result := result || jsonb_build_array(jsonb_build_object(
      'id', n.id, 'project_id', n.project_id, 'channel_id', n.channel_id, 'project', n.state->'project'->>'title',
      'kind', n.kind, 'title', item->>'title', 'who', coalesce(who, ''),
      'reason', coalesce(case when n.kind = 'blocked' then item->'block'->>'reason' else item->>'note' end, ''),
      'due', case when n.kind = 'decision' then item->>'due' else '' end,
      'by', coalesce((select p.name from public.profiles p where p.id = n.made_by), ''),
      'mentions', coalesce((select jsonb_agg(distinct i.provider_id) from auth.identities i
                             where i.user_id = any (uids) and i.provider = 'discord' and i.user_id is distinct from n.made_by), '[]')));
  end loop;
  return result;
end;
$$;

-- 보낸 알림은 지우고, 못 보낸 것은 5분 뒤 다시 보낼 수 있게 두며 이유를 남긴다. 하루가 지나면 버린다.
create or replace function public.notice_finish(p_id uuid, p_ids bigint[], p_error text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_error = '' then
    delete from private.notices x where x.project_id = p_id and x.id = any (p_ids);
  else
    update private.notices x set locked_until = now() + interval '5 minutes' where x.project_id = p_id and x.id = any (p_ids);
  end if;
  update public.project_discord d set notice_error = left(p_error, 300) where d.project_id = p_id;
end;
$$;

-- 행 단위 권한 -------------------------------------------------------------
alter table public.profiles enable row level security;
alter table public.projects enable row level security;
alter table public.project_members enable row level security;
alter table public.project_names enable row level security;
alter table public.project_invites enable row level security;
alter table public.project_history enable row level security;
alter table public.project_discord enable row level security;
alter table public.proposals enable row level security;
alter table private.settings enable row level security;
alter table private.notices enable row level security;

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
drop policy if exists "팀원만 이름 연결 보기" on public.project_names;
create policy "팀원만 이름 연결 보기" on public.project_names for select to authenticated using (private.is_member(project_id));
drop policy if exists "팀장만 초대 보기" on public.project_invites;
create policy "팀장만 초대 보기" on public.project_invites for select to authenticated using (private.is_owner(project_id));
drop policy if exists "팀원만 저장본 보기" on public.project_history;
create policy "팀원만 저장본 보기" on public.project_history for select to authenticated using (private.is_member(project_id));
drop policy if exists "팀원만 채널 연결 보기" on public.project_discord;
create policy "팀원만 채널 연결 보기" on public.project_discord for select to authenticated using (private.is_member(project_id));
drop policy if exists "팀원만 제안 보기" on public.proposals;
create policy "팀원만 제안 보기" on public.proposals for select to authenticated using (private.is_member(project_id));

-- 기본으로 넓게 열릴 수 있는 권한을 모두 거두고 필요한 것만 준다.
revoke all on public.profiles, public.projects, public.project_members, public.project_names, public.project_invites, public.project_history,
  public.project_discord, public.proposals
  from public, anon, authenticated;
grant select on public.profiles, public.projects, public.project_members, public.project_names, public.project_invites, public.project_history,
  public.project_discord, public.proposals
  to authenticated;
revoke all on private.settings, private.notices from public, anon, authenticated;
grant update (name) on public.profiles to authenticated;

revoke all on all functions in schema private from public, anon, authenticated;
grant execute on function private.is_member(uuid), private.is_owner(uuid), private.shares_project(uuid) to authenticated;

revoke all on function public.create_project(jsonb), public.save_project(uuid, jsonb, integer), public.create_invite(uuid),
  public.revoke_invite(uuid), public.join_project(text), public.remove_member(uuid, uuid) from public, anon;
grant execute on function public.create_project(jsonb), public.save_project(uuid, jsonb, integer), public.create_invite(uuid),
  public.revoke_invite(uuid), public.join_project(text), public.remove_member(uuid, uuid) to authenticated;

revoke all on function public.link_name(uuid, text, uuid) from public, anon;
grant execute on function public.link_name(uuid, text, uuid) to authenticated;
revoke all on function public.my_discord_access(uuid), public.unlink_discord(uuid), public.accept_proposal(uuid, jsonb),
  public.close_proposal(uuid) from public, anon;
grant execute on function public.my_discord_access(uuid), public.unlink_discord(uuid), public.accept_proposal(uuid, jsonb),
  public.close_proposal(uuid) to authenticated;
revoke all on function public.check_cron_secret(text), public.link_discord(uuid, uuid, text, text, text),
  public.sync_begin(uuid), public.sync_finish(uuid, text, text, jsonb, text),
  public.notice_begin(), public.notice_finish(uuid, bigint[], text) from public, anon, authenticated;
grant execute on function public.check_cron_secret(text), public.link_discord(uuid, uuid, text, text, text),
  public.sync_begin(uuid), public.sync_finish(uuid, text, text, jsonb, text),
  public.notice_begin(), public.notice_finish(uuid, bigint[], text) to service_role;

commit;
notify pgrst, 'reload schema';
