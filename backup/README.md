# 플로우보드 자동 백업

매일 새벽 4시 17분과 오전 10시 43분(한국 시간, GitHub 사정으로 몇 시간 늦을 수 있음)에 Supabase의 내용을 읽어 **비공개** GitHub 저장소에 날짜별로 저장합니다. 이 공개 저장소에는 프로그램만 있고, 백업 자료와 비밀 키는 두지 않습니다.

## 무엇이 저장되나

`backups/2026-12-25/` 같은 날짜 폴더마다:

- `projects/프로젝트이름 (번호).json`: 프로젝트 하나의 내용. 앱의 **백업 불러오기**에 그대로 넣을 수 있습니다.
- `all.json`: 프로젝트, 팀원, 이름, 로그인 연결 정보(이메일 포함)까지 전체. 저장소를 통째로 잃었을 때 씁니다.

초대 링크와 앱 안의 최근 저장본 이력(`project_history`)은 담지 않습니다. 최근 30일은 매일치를, 그 전은 달마다 하루치를 폴더로 남깁니다. 지운 폴더도 GitHub의 변경 기록에는 남으므로, 자료를 완전히 없애야 할 때는 백업 저장소의 기록까지 지워야 합니다.

## 처음 한 번 준비

1. Supabase **SQL Editor**에 [`export.sql`](export.sql) 전체를 붙여 넣고 **Run**을 누릅니다.
2. Supabase **Settings → API Keys**에서 백업 전용 Secret key를 새로 만듭니다(예: `backup`). 모든 자료를 읽고 고칠 수 있는 열쇠이니 채팅이나 코드에 붙여 넣지 않습니다.
3. **비공개** 저장소를 만들고 `backup.py`, `restore.py`를 맨 위에, `workflow.yml`을 `.github/workflows/backup.yml`로 복사합니다.
4. 그 저장소의 **Settings → Secrets and variables → Actions**에서 Secret `SUPABASE_SECRET_KEY`에 2번의 키를, Variable `SUPABASE_URL`에 Project URL을 넣습니다.
5. **Actions → Daily backup → Run workflow**로 한 번 실행하고 `backups/`에 오늘 폴더가 생겼는지 봅니다.

백업이 실패하면 GitHub가 이메일로 알려 줍니다. 저장소가 공개로 바뀌면 백업은 시작하지 않고 실패합니다.
키가 새어 나갔다면 Supabase의 같은 화면에서 그 키만 지우고 새로 만들면 됩니다. 앱 로그인에는 영향이 없습니다.

## 되돌리기

**프로젝트 하나만:** 원하는 날짜의 프로젝트 파일을 내려받아, 앱에서 그 프로젝트를 열고 **백업 불러오기**를 누릅니다. 지금 내용이 파일 내용으로 바뀝니다. 프로젝트가 삭제됐다면 새로 만든 뒤 불러옵니다.

**저장소 전체:**

1. 새 Supabase 프로젝트라면 [Supabase 설정 안내](../docs/supabase-setup.md)의 1~4번과 `export.sql`을 먼저 실행합니다.
2. `python restore.py backups/날짜/all.json restore.sql`로 복원 파일을 만듭니다.
3. `restore.sql`을 SQL Editor에서 실행합니다. 없어진 것만 채우고 지금 있는 내용은 덮어쓰지 않습니다.

Discord 자동 인식용 설정값(`private.settings`)은 비밀 값이라 백업하지 않습니다. [Discord 제안함 안내](../docs/discord-proposals-setup.md)대로 다시 넣습니다.

같은 Discord 계정으로 로그인하면 원래 프로젝트와 권한이 그대로 이어집니다. 확인이 끝나면 `restore.sql`은 지웁니다.

## 표를 새로 추가할 때

`public`에 새로 만든 표는 자동으로 백업됩니다. 토큰 같은 비밀 값을 담는 표는 `export.sql`의 `skipped`에 이름을 넣습니다. `private` 등 다른 영역의 표는 백업되지 않습니다.

## 시험 방법

```sh
# 빈 시험용 Postgres에서만 실행. 시험용 데이터베이스 두 개를 만들어 백업 → 복원 → 비교한다.
PM_TEST_DATABASE_URL=postgres://postgres:pw@127.0.0.1:5432/postgres python -m unittest tests.test_backup -v
```
