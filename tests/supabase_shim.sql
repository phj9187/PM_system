-- 시험용: 일반 Postgres에 Supabase가 기본 제공하는 역할과 auth 스키마 일부를 흉내 낸다. 실제 Supabase에는 실행하지 않는다.
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
create schema auth;
grant usage on schema auth to anon, authenticated;
create table auth.users (id uuid primary key, raw_user_meta_data jsonb);
create table auth.identities (provider_id text, user_id uuid references auth.users on delete cascade, provider text);
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claims', true)::jsonb->>'sub', '')::uuid $$;
-- Supabase처럼 새 표를 기본으로 넓게 열어 두고, schema.sql이 권한을 거두는지 확인한다.
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
