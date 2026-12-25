-- 10분마다 Discord 새 대화를 확인하는 예약 작업. schema.sql을 실행하고 discord-sync 기능을 올린 뒤 SQL Editor에서 한 번 실행한다.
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
