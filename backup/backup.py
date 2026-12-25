"""플로우보드 데이터를 받아 날짜별 폴더에 저장한다. 비공개 백업 저장소에서만 실행한다.

SUPABASE_URL, SUPABASE_SECRET_KEY 환경 변수를 읽는다. 화면에는 개수만 출력하고 내용은 출력하지 않는다.
"""
import json
import os
import re
import shutil
import sys
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

KST = timezone(timedelta(hours=9))
KEEP_DAYS = 30
REQUIRED = ('profiles', 'projects', 'project_members')


class BackupError(Exception):
    pass


def fetch(url, key):
    if not re.fullmatch(r'https://[a-z0-9]+\.supabase\.co', url):
        raise BackupError('SUPABASE_URL 형식이 올바르지 않습니다.')
    if not key.startswith('sb_secret_'):
        raise BackupError('SUPABASE_SECRET_KEY에는 sb_secret_ 로 시작하는 키를 넣으세요.')
    request = urllib.request.Request(url + '/rest/v1/rpc/export_backup', data=b'{}', method='POST',
                                     headers={'apikey': key, 'Content-Type': 'application/json',
                                              'User-Agent': 'flowboard-backup'})
    try:
        with urllib.request.urlopen(request, timeout=120) as response:
            return json.load(response)
    except urllib.error.HTTPError as e:
        hint = {401: '키가 틀렸거나 취소되었습니다.', 403: '이 키로는 백업할 수 없습니다.',
                404: 'Supabase에서 backup/export.sql을 아직 실행하지 않았습니다.'}.get(e.code, '잠시 후 다시 실행하세요.')
        raise BackupError(f'Supabase가 요청을 거절했습니다({e.code}). {hint}') from None
    except (urllib.error.URLError, TimeoutError, ValueError):
        raise BackupError('Supabase에 연결하지 못했습니다. 프로젝트가 멈춰 있는지 확인하세요.') from None


def check(data):
    """일부만 받은 파일을 정상 백업으로 저장하지 않는다."""
    if not isinstance(data, dict) or data.get('format') != 1:
        raise BackupError('백업 형식이 올바르지 않습니다.')
    tables = data.get('tables') or {}
    missing = [t for t in REQUIRED if t not in tables]
    if missing or not isinstance(data.get('users'), list) or not isinstance(data.get('identities'), list):
        raise BackupError('백업에 필요한 표가 빠져 있습니다: ' + ', '.join(missing or ['로그인 정보']))
    if len(tables['profiles']['rows']) < len(data['users']):
        raise BackupError('사용자 수와 프로필 수가 맞지 않습니다.')


def dump(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(',', ':')) + '\n'


def write(data, root, day):
    """폴더를 다 만든 뒤에 이름을 바꿔, 중간에 멈춰도 반쪽 백업이 남지 않게 한다."""
    root.mkdir(parents=True, exist_ok=True)
    temp, target = root/'.writing', root/day.isoformat()
    shutil.rmtree(temp, ignore_errors=True)
    (temp/'projects').mkdir(parents=True)
    (temp/'all.json').write_text(dump(data), encoding='utf-8')
    for p in data['tables']['projects']['rows']:
        title = re.sub(r'[^\w가-힣 -]', '', p['state']['project']['title']).strip()[:40] or '이름 없음'
        # 앱의 "백업 불러오기"에 그대로 넣을 수 있는 파일
        (temp/'projects'/f"{title} ({p['id'][:8]}).json").write_text(
            dump({**p['state'], 'revision': p['revision']}), encoding='utf-8')
    if target.exists():
        shutil.rmtree(target)
    temp.rename(target)
    return target


def prune(root, today):
    """최근 30일은 매일치를, 그보다 오래된 것은 달마다 가장 이른 하루치를 남긴다."""
    days = sorted(d.name for d in root.iterdir() if re.fullmatch(r'\d{4}-\d{2}-\d{2}', d.name))
    limit, months = (today - timedelta(days=KEEP_DAYS)).isoformat(), set()
    for d in days:
        first = d[:7] not in months
        months.add(d[:7])
        if d <= limit and not first:
            shutil.rmtree(root/d)


def main():
    root = Path(sys.argv[1] if len(sys.argv) > 1 else 'backups')
    today = datetime.now(KST).date()
    try:
        data = fetch(os.environ.get('SUPABASE_URL', '').rstrip('/'), os.environ.get('SUPABASE_SECRET_KEY', ''))
        check(data)
    except BackupError as e:
        sys.exit(f'백업 실패: {e}')
    write(data, root, today)
    prune(root, today)
    print(f"백업 완료: 프로젝트 {len(data['tables']['projects']['rows'])}개, 사용자 {len(data['users'])}명, "
          f"표 {len(data['tables'])}개")


if __name__ == '__main__':
    main()
