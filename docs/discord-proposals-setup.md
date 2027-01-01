# Discord 대화 자동 인식과 알림 켜기

연결한 Discord 채널의 새 대화를 10분마다 읽고, Gemini가 찾은 목표·할 일을 앱의 프로젝트 홈에 **제안**으로 띄웁니다. 사람이 **추가**를 눌러야 대시보드에 들어갑니다.

먼저 [Supabase 저장소와 Discord 로그인](supabase-setup.md)이 켜져 있어야 합니다.

## 1. 데이터 구조 갱신

Supabase **SQL Editor**에서 [`supabase/schema.sql`](../supabase/schema.sql) 전체를 다시 실행합니다. 기존 데이터는 지우지 않습니다.

## 2. 비밀 값 두 개 넣기 (사람이 직접)

Supabase **Edge Functions → Secrets**에 넣고 저장합니다. 채팅·저장소·스크린샷에는 남기지 않습니다.

| 이름 | 값 | 어디서 |
| --- | --- | --- |
| `DISCORD_BOT_TOKEN` | Bot 토큰 | Discord 개발자 포털 → 앱 → Bot |
| `GEMINI_API_KEY` | Gemini API 키 | https://aistudio.google.com/apikey |

Bot 토큰은 만들 때 한 번만 보입니다. 보관해 둔 값이 없으면 **토큰 초기화**로 새로 만들고, 예전 토큰을 쓰던 곳(GitHub Actions 보안 비밀, 코랩)도 새 값으로 바꿉니다.

## 3. 수집 기능 올리기

1. **Edge Functions → Deploy a new function → Via Editor**를 엽니다.
2. 이름을 `discord-sync`로 하고 [`index.ts`](../supabase/functions/discord-sync/index.ts) 전체를 붙여 넣어 배포합니다.
3. 기능 설정에서 **Verify JWT**를 끕니다. 예약 작업은 로그인 토큰 없이 부르기 때문입니다. 대신 기능이 모든 요청에서 로그인한 팀원인지, 또는 예약 작업의 비밀 값이 맞는지 직접 확인합니다.

## 4. 10분마다 확인과 알림 켜기

SQL Editor에서 [`supabase/schedule.sql`](../supabase/schedule.sql)을 실행합니다. 주소의 프로젝트 이름이 다르면 먼저 바꿉니다. 멈출 때는 `select cron.unschedule('discord-sync');`를 실행합니다.

같은 파일이 알림도 켭니다. 알림만 멈추려면 `drop trigger pm_wake_notices on private.notices;`와 `drop trigger pm_find_notices on public.projects;`를 실행합니다.

## 5. 채널 연결

앱에서 프로젝트 홈의 오른쪽 위 **프로젝트 설정**을 열고 Discord 채널 링크(채널 오른쪽 클릭 → 링크 복사)를 붙여 넣은 뒤 **연결**을 누릅니다. 처음에는 최근 메시지 300개를 살펴봅니다.

- 팀장만 연결할 수 있고, 연결하는 사람이 Discord에서 직접 볼 수 있는 채널이어야 합니다.
- 그 사람이 나중에 서버를 나가거나 채널 권한을 잃으면 수집을 멈춥니다. 팀장이 다시 연결하면 이어집니다.
- Bot이 그 채널을 볼 수 있어야 합니다. Discord 개발자 포털의 Bot 메뉴에서 **Public Bot**은 꺼 두세요. 켜져 있으면 모르는 사람이 Bot을 자기 서버에 넣고 우리 Gemini 사용량을 쓸 수 있습니다.
- 연결하면 그 채널에 없는 프로젝트 팀원도 제안 내용을 봅니다.

## 알림

채널을 연결한 프로젝트에서 누가 **막혔어요**를 보고하거나 결정을 요청하면 Bot이 그 채널에 글을 올립니다.

- 막힘은 작업 담당자와 팀장을, 결정은 결정할 사람을 @로 부릅니다. 결정할 사람이 없거나 계정과 연결되지 않은 이름이면 팀장을 부릅니다. 직접 올린 사람은 부르지 않습니다.
- 프로젝트 팀원이 아니어도 그 채널을 보는 사람은 제목과 이유를 봅니다.
- 보내기 전에 풀리거나 정해진 것은 보내지 않습니다. 실패하면 하루 동안 다시 보내고, 이유는 **프로젝트 설정**에 나옵니다.
- Bot에 그 채널의 **메시지 보내기** 권한이 있어야 합니다.

## 대화가 어디로 가나

- 새 메시지의 글과 작성자 이름을 Google Gemini API로 보냅니다. Gemini 무료 등급은 보낸 내용이 Google 제품 개선에 쓰일 수 있으니, 민감한 대화가 있는 채널은 연결하지 않거나 유료 등급을 쓰세요([약관](https://ai.google.dev/gemini-api/terms)).
- 우리 저장소에는 대화 원문을 저장하지 않고, 제안 내용과 근거 메시지 링크만 남깁니다.
