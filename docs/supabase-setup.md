# Supabase 저장소와 Discord 로그인 켜기

팀원들이 각자 기기에서 같은 대시보드를 보려면 인터넷에 있는 공용 저장소와 로그인이 필요합니다. 저장소와 로그인은 Supabase가, 앱 주소는 GitHub Pages가 맡습니다. 두 곳 모두 무료로 시작할 수 있습니다.

| 이름 | 쉬운 설명 | 공개해도 되나 |
| --- | --- | --- |
| Project URL | 우리 저장소의 인터넷 주소 | 예 |
| Publishable key | 앱이 저장소를 부를 때 쓰는 이름표 | 예 |
| Secret key | 모든 권한이 있는 열쇠 | **아니요.** 이 앱에는 쓰지 않습니다 |
| Discord Client Secret | Discord 로그인용 비밀번호 | **아니요.** Supabase 화면에만 넣습니다 |

## 1. Supabase 프로젝트 만들기

1. https://supabase.com/dashboard 에서 가입하고 **New project**를 누릅니다. 조직(organization)이 없으면 먼저 하나 만들고(예: `Flowboard`, Free 요금제) 그 안에 만듭니다.
2. 이름은 예를 들어 `flowboard`로 하고, 지역은 **Northeast Asia (Seoul)** 을 고릅니다. 데이터베이스 비밀번호는 자동 생성한 뒤 비밀번호 관리 앱에 보관합니다.

## 2. 데이터 구조 만들기

1. 왼쪽 **SQL Editor**를 엽니다.
2. [`supabase/schema.sql`](../supabase/schema.sql) 전체를 붙여 넣고 **Run**을 누릅니다.
3. 기존 규칙을 바꾸는 명령이 있다는 확인 창이 뜨면 계속 진행합니다. 접근 규칙을 새로 쓰는 명령이고, 데이터는 지우지 않습니다.

## 3. Discord 로그인 연결

1. Supabase의 **Authentication → Providers → Discord**를 열고 **Callback URL**을 복사합니다.
2. https://discord.com/developers/applications 에서 기존 Bot 앱(없으면 **New Application**)을 열고 **OAuth2 → Redirects**에 붙여 넣은 뒤 저장합니다.
3. 같은 화면의 **Client ID**와 **Client Secret**을 Supabase의 Discord 칸에 넣고, **Discord Enabled**를 켜고 저장합니다. Client Secret은 채팅이나 저장소에 남기지 않습니다. 같은 Providers 목록의 **Email**은 쓰지 않으므로 끕니다.
4. Supabase의 **Authentication → URL Configuration**에서 **Site URL**과 **Redirect URLs**에 앱 주소 `https://phj9187.github.io/PM_system/` 를 넣습니다. 끝의 `/`까지 똑같아야 합니다.

## 4. 앱에 연결 정보 넣기

Supabase 화면 위쪽 **Connect**에서 Project URL과 Publishable key를 복사해 [`dashboard/config.js`](../dashboard/config.js)에 넣습니다. 비밀 키를 넣으면 자동 검사가 실패하고 앱도 실행을 거부합니다.

## 5. 앱 주소 만들기

1. GitHub 저장소의 **Settings → Pages**에서 **Source**를 **GitHub Actions**로 바꿉니다.
2. 변경을 `main`에 합치면 `Publish app` 작업이 앱을 올립니다. 연결 정보가 비어 있으면 올리지 않습니다.

## 쓰는 방법

- 프로젝트를 만든 사람이 **팀장**입니다. 프로젝트 홈의 **프로젝트 설정 → 팀원**에서 초대 링크를 만들어 보냅니다. 링크는 7일 동안 쓸 수 있고(팀원을 내보내면 바로 취소), 받은 사람은 누구나 참여할 수 있으니 팀에만 보냅니다.
- 팀장은 초대와 내보내기를, 팀원은 목표·작업·결정 요청 편집을 할 수 있습니다. 팀원이 아닌 사람에게는 프로젝트가 보이지 않습니다.
- 다른 사람이 저장한 내용은 약 5초 안에 화면에 반영됩니다.
- 코랩에서 쓰던 데이터는 코랩에서 **백업 저장** → 새 앱에서 프로젝트를 만들고 **백업 불러오기**로 옮깁니다.

## 알아둘 점

- 무료 요금제는 일주일 동안 아무도 쓰지 않으면 잠시 멈춥니다(데이터는 유지). 자동 백업이 없어서 프로젝트마다 최근 저장본을 최대 50개(약 5MB)까지 `project_history` 표에 남깁니다. 중요한 시점에는 **백업 저장**도 해 두세요.
- Discord 계정이 있으면 누구나 로그인하고 자기 프로젝트를 만들 수 있습니다. 다른 팀의 프로젝트는 보이지 않습니다.
- Discord 대화 자동 인식은 [따로 켭니다](discord-proposals-setup.md).

## 자동 백업

매일 비공개 저장소에 백업하고 되돌리는 방법은 [자동 백업 안내](../backup/README.md)에 있습니다.

## 시험 방법

```sh
# 접근 권한: 빈 시험용 Postgres에서만 실행
PM_TEST_DATABASE_URL=postgres://postgres:pw@127.0.0.1:5432/postgres python -m unittest tests.test_supabase_schema -v
# Discord 수집 기능: 인터넷 연결 없이 가짜 응답으로 실행
node --experimental-strip-types --test tests/discord_sync.test.mjs
```
