"""표준 라이브러리만으로 실행하는 대시보드 서버.

python -m dashboard.server
운영 자료는 Git에 포함하지 않는 data/private/dashboard.json에 저장한다.
"""
from __future__ import annotations

import copy
import json
import os
import re
import secrets
import threading
import time
from datetime import date, timedelta
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

from .inbox import Inbox

ROOT = Path(__file__).resolve().parent
STATUSES = ('예정', '진행 중', '완료', '차단')
# 앱 설치(PWA)에 필요한 화면 파일. 운영 데이터는 포함하지 않는다.
PUBLIC_FILES = {'manifest.webmanifest': 'application/manifest+json; charset=utf-8',
                'sw.js': 'text/javascript; charset=utf-8',
                'cloud.js': 'text/javascript; charset=utf-8',
                'icon.svg': 'image/svg+xml', 'icon-180.png': 'image/png'}
# 접속 키가 있어야 여는 앱 화면 파일.
APP_FILES = {'app.js': 'text/javascript; charset=utf-8', 'features.js': 'text/javascript; charset=utf-8',
             'timeline.js': 'text/javascript; charset=utf-8', 'look.js': 'text/javascript; charset=utf-8',
             'style.css': 'text/css; charset=utf-8'}

EXTRAS = {'goals': {'parts': list, 'rules': list},
          'tasks': {'also': list, 'teams': list, 'size': str, 'block': dict, 'ask': dict, 'doneAt': str},
          'decisions': {'options': list, 'task': str, 'by': str, 'to': str, 'chosen': str, 'doneAt': str}}


def initial_state():
    today = date.today()
    d = lambda n: (today + timedelta(days=n)).isoformat()
    return {'version': 1, 'revision': 0,
            'project': {'title': '새 프로젝트', 'purpose': '팀이 달성하려는 목적을 작성하세요.',
                        'success': '완료 여부를 확인할 기준을 작성하세요.',
                        'start': d(-7), 'end': d(21)},
            'goals': [], 'tasks': [], 'decisions': []}


def check_step_links(steps):
    """세부 작업의 앞뒤(after)가 있는 단계만 가리키고 돌고 돌지 않는지 본다."""
    after = {}
    for step in steps:
        links = step.get('after', [])
        if not isinstance(links, list) or len(links) > 50 or not all(isinstance(x, str) for x in links):
            raise ValueError('세부 작업의 연결이 올바르지 않습니다.')
        after[step['id']] = set(links)
    if any(not links <= after.keys() for links in after.values()):
        raise ValueError('세부 작업의 연결이 올바르지 않습니다.')
    while after:
        ready = {key for key, links in after.items() if not links & after.keys()}
        if not ready:
            raise ValueError('세부 작업이 서로 돌고 도는 순서로 이어집니다.')
        after = {key: links for key, links in after.items() if key not in ready}


def validate(state):
    """가져오기와 저장 모두 같은 규칙을 적용한다."""
    if not isinstance(state, dict) or state.get('version') != 1:
        raise ValueError('지원하는 대시보드 백업 파일(version 1)이 아닙니다.')
    def text(obj, key, required=False, limit=3000):
        value = obj.get(key, '')
        if not isinstance(value, str) or len(value) > limit:
            raise ValueError(f'{key}: 문자열 길이가 올바르지 않습니다.')
        if required and not value.strip():
            raise ValueError('제목은 비워둘 수 없습니다.')
    def dates(obj, start='start', end='end'):
        a, b = date.fromisoformat(obj[start]), date.fromisoformat(obj[end])
        if a > b or (b-a).days > 3650:
            raise ValueError('종료일은 시작일 이후이며 기간은 10년 이내여야 합니다.')
    p = state['project']
    for k in ('title', 'purpose', 'success'):
        text(p, k, k == 'title')
    dates(p)
    teams = p.get('teams', [])
    if not isinstance(teams, list) or len(teams) > 50:
        raise ValueError('팀은 50개까지 만들 수 있습니다.')
    for team in teams:
        if not isinstance(team, dict) or not isinstance(team.get('members'), list) or len(team['members']) > 200:
            raise ValueError('팀의 형식이 올바르지 않습니다.')
        text(team, 'name', True, 50)
        for name in team['members']:
            text({'name': name}, 'name', True, 100)
    ids = set()
    for group in ('goals', 'tasks', 'decisions'):
        if not isinstance(state.get(group), list) or len(state[group]) > 500:
            raise ValueError('항목은 종류별 500개까지 저장할 수 있습니다.')
        for item in state[group]:
            if not isinstance(item, dict):
                raise ValueError('항목 형식이 올바르지 않습니다.')
            text(item, 'id', True, 100)
            if item['id'] in ids:
                raise ValueError('중복된 항목 ID입니다.')
            ids.add(item['id'])
            text(item, 'title', True, 200)
            text(item, 'note')
            if group == 'tasks':
                dates(item)
                text(item, 'owner', limit=500)
                if item.get('status') not in STATUSES:
                    raise ValueError('작업 상태가 올바르지 않습니다.')
                steps = item.get('steps', [])
                if not isinstance(steps, list) or len(steps) > 50:
                    raise ValueError('세부 계획은 작업마다 50개까지 저장할 수 있습니다.')
                for step in steps:
                    if not isinstance(step, dict):
                        raise ValueError('세부 계획의 형식이 올바르지 않습니다.')
                    text(step, 'id', True, 100)
                    text(step, 'title', True, 200)
                    dates(step)
                    if not isinstance(step.get('done'), bool):
                        raise ValueError('세부 계획의 완료 상태가 올바르지 않습니다.')
                check_step_links(steps)
            else:
                date.fromisoformat(item['due'])
                if not isinstance(item.get('done'), bool):
                    raise ValueError('완료 상태가 올바르지 않습니다.')
    tasks = {t['id']: t for t in state['tasks']}
    horizon = [date.fromisoformat(p['start']), date.fromisoformat(p['end'])]
    horizon.extend(date.fromisoformat(t[k]) for t in tasks.values() for k in ('start','end'))
    if (max(horizon)-min(horizon)).days > 3650:
        raise ValueError('프로젝트와 작업의 전체 시간 범위는 10년 이내여야 합니다.')
    def preds(t):
        # 첫 번째 앞 작업은 predecessor, 나머지는 also에 있다.
        also = t.get('also', [])
        if not isinstance(also, list) or len(also) > 50 or not all(isinstance(x, str) for x in also):
            raise ValueError('앞 작업 목록이 올바르지 않습니다.')
        return [x for x in [t.get('predecessor', ''), *also] if x]
    for t in tasks.values():
        seen, queue = set(), preds(t)
        while queue:
            pred = queue.pop()
            if pred not in tasks or pred == t['id']:
                raise ValueError('선행 작업이 없거나 순환 관계입니다.')
            if pred not in seen:
                seen.add(pred)
                queue.extend(preds(tasks[pred]))
        if any(t['start'] < tasks[pred]['end'] for pred in preds(t)):
            raise ValueError('후속 작업 시작일은 선행 작업 종료일 이후여야 합니다.')
        goal = t.get('goal', '')
        if goal and goal not in {g['id'] for g in state['goals']}:
            raise ValueError('연결된 목표가 없습니다.')
    # 반환할 필드만 유지해서 가져온 파일의 불필요한 데이터는 저장하지 않는다.
    result = {'version': 1, 'project': {k: p[k] for k in ('title','purpose','success','start','end')}}
    if teams:
        result['project']['teams'] = [{'name': t['name'], 'members': list(t['members'])} for t in teams]
    fields = {'goals': ('id','title','due','note','done'),
              'decisions': ('id','title','due','note','done'),
              'tasks': ('id','title','start','end','owner','status','note','predecessor','goal')}
    for group, keys in fields.items():
        result[group] = [{k: item.get(k, '') for k in keys} for item in state[group]]
    # 세부 계획은 담당자가 세운 작업에만 있다.
    for item, clean in zip(state['tasks'], result['tasks']):
        if item.get('steps'):
            clean['steps'] = [{k: step[k] for k in ('id','title','start','end','done','after') if k in step} for step in item['steps']]
    # 보고, 결정 선택지, 목표의 구성 요소처럼 쓸 때만 생기는 칸. 자세한 모양은 화면(features.js)이 확인하고 여기서는 종류만 본다.
    for group, kinds in EXTRAS.items():
        for item, clean in zip(state[group], result[group]):
            for key, kind in kinds.items():
                if key in item:
                    if not isinstance(item[key], kind):
                        raise ValueError(f'{key}: 형식이 올바르지 않습니다.')
                    clean[key] = copy.deepcopy(item[key])
    return result


class Store:
    def __init__(self, path):
        self.path = Path(path)
        self.lock = threading.RLock()
        self.state = initial_state()
        if self.path.exists():
            raw = json.loads(self.path.read_text(encoding='utf-8'))
            self.state = validate(raw)
            self.state['revision'] = int(raw.get('revision', 0))

    def read(self):
        with self.lock:
            return copy.deepcopy(self.state)

    def save(self, state, revision):
        with self.lock:
            if revision != self.state['revision']:
                raise RuntimeError('다른 창에서 내용이 바뀌었습니다. 새로고침 후 다시 수정하세요.')
            clean = validate(state)
            clean['revision'] = self.state['revision'] + 1
            self.path.parent.mkdir(parents=True, exist_ok=True)
            tmp = self.path.with_suffix('.tmp')
            tmp.write_text(json.dumps(clean, ensure_ascii=False, indent=2), encoding='utf-8')
            os.replace(tmp, self.path)
            self.state = clean
            return self.read()


PROJECT_ID = re.compile(r'^[A-Za-z0-9_-]{1,64}$')
MAX_PROJECTS = 50


class Projects:
    """프로젝트마다 파일 하나(projects/<id>.json)로 저장한다.

    이전 버전의 단일 파일(dashboard.json)이 있고 프로젝트가 없으면 첫 프로젝트로 옮긴다.
    원본 파일은 지우지 않는다.
    """
    def __init__(self, directory, legacy=None):
        self.dir = Path(directory)
        self.lock = threading.RLock()
        self.stores = {}
        if self.dir.exists():
            for f in sorted(self.dir.glob('*.json')):
                if PROJECT_ID.match(f.stem):
                    self.stores[f.stem] = Store(f)
        if not self.stores and legacy and Path(legacy).exists():
            pid = secrets.token_hex(6)
            self.dir.mkdir(parents=True, exist_ok=True)
            dest = self.dir/f'{pid}.json'
            dest.write_text(Path(legacy).read_text(encoding='utf-8'), encoding='utf-8')
            self.stores[pid] = Store(dest)

    def list(self):
        with self.lock:
            items = [{'id': pid, 'state': store.read()} for pid, store in self.stores.items()]
        return sorted(items, key=lambda x: (x['state']['project']['start'], x['state']['project']['title'], x['id']))

    def get(self, pid):
        with self.lock:
            if not PROJECT_ID.match(pid or '') or pid not in self.stores:
                raise LookupError('프로젝트를 찾을 수 없습니다. 목록에서 다시 선택하세요.')
            return self.stores[pid]

    def create(self, title=''):
        with self.lock:
            if len(self.stores) >= MAX_PROJECTS:
                raise ValueError(f'프로젝트는 {MAX_PROJECTS}개까지 만들 수 있습니다.')
            state = initial_state()
            if title:
                state['project']['title'] = title
            pid = secrets.token_hex(6)
            store = Store(self.dir/f'{pid}.json')
            saved = store.save(state, 0)
            self.stores[pid] = store
            return {'id': pid, 'state': saved}


API = re.compile(r'/api/projects(?:/([^/]+)/(state|export|inbox))?$')
INGEST = re.compile(r'/api/projects/([^/]+)/ingest/discord$')


def start_server(port=8765, data_path=None, token=None, auto_sync=True):
    legacy = Path(data_path or ROOT.parent/'data/private/dashboard.json')
    projects = Projects(legacy.parent/'projects', legacy)
    inbox = Inbox(legacy.parent/'inbox', projects)
    token = token or secrets.token_urlsafe(24)
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass  # 접속 키와 실제 운영 정보를 로그에 남기지 않는다.

        def reply(self, code, body, content_type='application/json; charset=utf-8', headers=None):
            if not isinstance(body, bytes):
                body = json.dumps(body, ensure_ascii=False).encode('utf-8')
            self.send_response(code)
            self.send_header('Content-Type', content_type)
            self.send_header('Cache-Control', 'no-store')
            self.send_header('X-Content-Type-Options', 'nosniff')
            for key, value in (headers or {}).items():
                self.send_header(key, value)
            self.send_header('Content-Length', str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def authorized(self):
            cookies = SimpleCookie()
            try:
                cookies.load(self.headers.get('Cookie', ''))
                candidate = cookies['pm_access'].value if 'pm_access' in cookies else ''
            except Exception:
                candidate = ''
            return secrets.compare_digest(candidate, token)

        def do_GET(self):
            url = urlsplit(self.path)
            key = parse_qs(url.query).get('key', [''])[0]
            if key and secrets.compare_digest(key, token):
                self.reply(303, b'', headers={'Location': './', 'Set-Cookie':
                    f'pm_access={token}; Path=/; HttpOnly; SameSite=Lax'})
                return
            name = url.path.rsplit('/', 1)[-1]
            if name == 'config.js':
                # 이 서버로 열면 항상 서버 파일에 저장한다. Supabase 연결 정보는 인터넷에 올린 앱에서만 쓴다.
                self.reply(200, b'globalThis.PM_CONFIG={};', 'text/javascript; charset=utf-8')
                return
            if name in PUBLIC_FILES:
                # 설치형 앱 파일은 데이터가 없어 접속 키 없이 제공한다.
                self.reply(200, (ROOT/name).read_bytes(), PUBLIC_FILES[name])
                return
            if not self.authorized():
                self.reply(401, {'error': '코랩 출력에 표시된 전용 접속 링크로 다시 열어주세요.'})
                return
            if url.path in ('/', '/dashboard', '/dashboard/'):
                self.reply(200, (ROOT/'index.html').read_bytes(), 'text/html; charset=utf-8')
            elif name in APP_FILES and url.path in (f'/{name}', f'/dashboard/{name}'):
                self.reply(200, (ROOT/name).read_bytes(), APP_FILES[name])
            elif (m := API.search(url.path)):
                try:
                    if not m.group(1):
                        self.reply(200, projects.list())
                    elif m.group(2) == 'state':
                        self.reply(200, projects.get(m.group(1)).read())
                    elif m.group(2) == 'inbox':
                        self.reply(200, inbox.view(m.group(1)))
                    else:
                        self.reply(200, projects.get(m.group(1)).read(), headers={
                            'Content-Disposition': 'attachment; filename="project-backup.json"'})
                except LookupError as exc:
                    self.reply(404, {'error': str(exc)})
            else:
                self.reply(404, {'error': '찾을 수 없습니다.'})

        def ingest_authorized(self):
            # Bot → 앱: 서버 보안 비밀 PM_INGEST_SECRET을 Bearer로 보낸다. 없으면 이 창구는 닫혀 있다.
            secret = os.environ.get('PM_INGEST_SECRET', '')
            sent = self.headers.get('Authorization', '').removeprefix('Bearer ').strip()
            return bool(secret) and secrets.compare_digest(sent, secret)

        def do_POST(self):
            ingest = INGEST.search(urlsplit(self.path).path)
            if ingest and not self.ingest_authorized():
                self.reply(401, {'error': '수신 비밀 값이 맞지 않습니다.'}); return
            if not ingest and not self.authorized():
                self.reply(401, {'error': '접속 인증이 만료되었습니다.'}); return
            m = ingest or API.search(urlsplit(self.path).path)
            if not m or (not ingest and m.group(2) == 'export'):
                self.reply(404, {'error': '찾을 수 없습니다.'}); return
            if self.headers.get('Content-Type','').split(';')[0].strip() != 'application/json':
                self.reply(415, {'error': 'JSON 형식만 지원합니다.'}); return
            try:
                length = int(self.headers.get('Content-Length', '0'))
                if length <= 0 or length > 2_000_000:
                    raise ValueError('저장할 데이터는 2MB 이하여야 합니다.')
                body = json.loads(self.rfile.read(length))
                if not isinstance(body, dict):
                    raise ValueError('요청 형식이 올바르지 않습니다.')
                if ingest:
                    self.reply(200, {'added': inbox.ingest_batch(m.group(1), body)})
                elif m.group(2) == 'inbox':
                    self.reply(200, self.inbox_action(m.group(1), body))
                elif m.group(1):
                    self.reply(200, projects.get(m.group(1)).save(body['state'], body['revision']))
                else:
                    title = body.get('title', '')
                    if not isinstance(title, str) or len(title) > 200:
                        raise ValueError('프로젝트 제목은 200자 이하여야 합니다.')
                    self.reply(200, projects.create(title.strip()))
            except LookupError as exc:
                self.reply(404, {'error': str(exc)})
            except RuntimeError as exc:
                self.reply(409, {'error': str(exc)})
            except (ValueError, KeyError, TypeError) as exc:
                self.reply(400, {'error': str(exc)})
            except OSError:
                self.reply(500, {'error': '저장 공간에 기록하지 못했습니다. 백업을 내려받고 다시 시도하세요.'})
            except Exception as exc:  # Discord·Gemini 오류
                self.reply(502, {'error': str(exc)[:300]})

        def inbox_action(self, pid, body):
            action = body.get('action')
            if action == 'link':
                return inbox.link(pid, body.get('channel_id', ''))
            if action == 'sync':
                inbox.sync_in_background(pid)
                time.sleep(0.2)
                return inbox.view(pid)
            if action in ('accept', 'reject'):
                return inbox.decide(pid, body.get('id', ''), action)
            if action == 'resolve_conflict':
                return inbox.resolve_conflict(pid, body.get('index'))
            raise ValueError('알 수 없는 요청입니다.')
    server = ThreadingHTTPServer(('127.0.0.1', port), Handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    server.access_token = token
    server.projects = projects
    server.inbox = inbox
    if auto_sync:
        inbox.start_auto_sync()
    return server


if __name__ == '__main__':
    import argparse
    parser = argparse.ArgumentParser()
    parser.add_argument('--port', type=int, default=8765)
    args = parser.parse_args()
    server = start_server(args.port)
    print(f'대시보드: http://127.0.0.1:{server.server_port}/?key={server.access_token}', flush=True)
    print('종료: Ctrl+C. 데이터: data/private/projects/', flush=True)
    try:
        threading.Event().wait()
    except KeyboardInterrupt:
        server.shutdown()
