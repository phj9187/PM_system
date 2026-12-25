-- 플로우보드 백업 창구. Supabase의 SQL Editor에 전체를 붙여 넣고 Run을 한 번 누른다. 여러 번 실행해도 안전하다.
-- 데이터를 바꾸지 않고, 모든 표의 내용을 한 순간 기준으로 묶어 돌려주는 함수 하나만 만든다.
-- 비밀 키(sb_secret_…)로만 부를 수 있다. 로그인한 사용자와 공개 키로는 부를 수 없다.
begin;

create or replace function public.export_backup() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  t record;
  row_data jsonb;
  tables jsonb := '{}';
  -- 초대 코드는 7일짜리 입장권이고, 저장본 이력은 날짜별 백업이 대신하므로 내용을 담지 않는다.
  skipped constant text[] := array['project_invites', 'project_history'];
begin
  -- 나중에 추가되는 public 표도 자동으로 포함한다.
  for t in
    select c.oid, c.relname as name,
      (select jsonb_agg(a.attname order by a.attnum) from pg_catalog.pg_attribute a
        where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped and a.attgenerated = '') as cols,
      (select coalesce(jsonb_agg(distinct r.relname), '[]') from pg_catalog.pg_constraint k
        join pg_catalog.pg_class r on r.oid = k.confrelid
        where k.conrelid = c.oid and k.contype = 'f' and k.confrelid <> c.oid
          and r.relnamespace = c.relnamespace) as needs
    from pg_catalog.pg_class c
    where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') and not c.relispartition
      and c.relname <> all (skipped)
    order by c.relname
  loop
    execute format('select coalesce(jsonb_agg(to_jsonb(x)), ''[]'') from public.%I x', t.name) into row_data;
    tables := tables || jsonb_build_object(t.name,
      jsonb_build_object('columns', t.cols, 'needs', t.needs, 'rows', row_data));
  end loop;

  return jsonb_build_object(
    'format', 1,
    'exported_at', now(),
    'skipped', to_jsonb(skipped),
    'tables', tables,
    -- 새 저장소로 옮겨도 같은 Discord 계정이 같은 사람으로 이어지는 데 필요한 정보. 로그인 토큰은 담지 않는다.
    'users', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', u.id, 'aud', u.aud, 'role', u.role, 'email', u.email, 'email_confirmed_at', u.email_confirmed_at,
        'raw_app_meta_data', u.raw_app_meta_data, 'raw_user_meta_data', u.raw_user_meta_data,
        'created_at', u.created_at, 'updated_at', u.updated_at) order by u.id), '[]') from auth.users u),
    'identities', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', i.id, 'provider_id', i.provider_id, 'user_id', i.user_id, 'identity_data', i.identity_data,
        'provider', i.provider, 'last_sign_in_at', i.last_sign_in_at,
        'created_at', i.created_at, 'updated_at', i.updated_at) order by i.id), '[]') from auth.identities i));
end;
$$;

revoke all on function public.export_backup() from public, anon, authenticated;
grant execute on function public.export_backup() to service_role;

commit;
notify pgrst, 'reload schema';
