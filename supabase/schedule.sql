-- 10분마다 Discord 새 대화를 확인하는 예약 작업과, 알림이 생기면 바로 보내게 하는 연결. schema.sql을 실행하고 discord-sync 기능을 올린 뒤 SQL Editor에서 한 번 실행한다.
-- 다시 실행하면 같은 이름의 예약을 새 내용으로 바꾼다. 멈추려면: select cron.unschedule('discord-sync');
create extension if not exists pg_cron;
create extension if not exists pg_net;

select cron.schedule('discord-sync', '*/10 * * * *', $$
  select net.http_post(
    url := 'https://mqblbiwvzmvqwlhageky.supabase.co/functions/v1/discord-sync',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', s.value),
    body := '{"action": "cron"}'::jsonb,
    timeout_milliseconds := 10000)
  from private.settings s
  where s.name = 'cron_secret' and exists (select 1 from public.project_discord);
$$);

-- 막힘 보고나 결정 요청이 저장되면 기다리지 않고 보내기를 부른다. 못 보낸 것은 위 예약 작업이 다시 보낸다.
-- 여기서 오류가 나도 저장은 막지 않는다. 멈추려면: drop trigger pm_wake_notices on private.notices;
create or replace function private.wake_notices() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from added) then
    perform net.http_post(
      url := 'https://mqblbiwvzmvqwlhageky.supabase.co/functions/v1/discord-sync',
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', s.value),
      body := '{"action": "notify"}'::jsonb,
      timeout_milliseconds := 10000)
    from private.settings s where s.name = 'cron_secret';
  end if;
  return null;
exception when others then
  raise warning '알림 보내기를 부르지 못했습니다: %', sqlerrm;
  return null;
end;
$$;
revoke all on function private.wake_notices() from public, anon, authenticated;

create or replace trigger pm_wake_notices after insert on private.notices
  referencing new table as added for each statement execute function private.wake_notices();
