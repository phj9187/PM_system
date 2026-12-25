"""백업·복원 시험. 데이터베이스 시험은 빈 시험용 Postgres가 있을 때만 실행한다(tests/test_supabase_schema.py와 같은 방식)."""
import io
import json
import os
import re
import subprocess
import tempfile
import unittest
import urllib.error
from datetime import date, timedelta
from pathlib import Path
from unittest import mock

from backup import backup, restore

ROOT = Path(__file__).resolve().parents[1]
URL = os.environ.get('PM_TEST_DATABASE_URL', '')
MINJI, JUNHO = ('00000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-0000000000b2')
# tests/supabase_shim.sql에 없는, 백업이 쓰는 로그인 표의 칸
AUTH_EXTRA = """
alter table auth.users add column if not exists instance_id uuid, add column if not exists aud text,
  add column if not exists role text, add column if not exists email text,
  add column if not exists email_confirmed_at timestamptz, add column if not exists raw_app_meta_data jsonb,
  add column if not exists created_at timestamptz, add column if not exists updated_at timestamptz,
  add column if not exists confirmation_token text, add column if not exists recovery_token text,
  add column if not exists email_change_token_new text, add column if not exists email_change text,
  add column if not exists confirmed_at timestamptz generated always as (email_confirmed_at) stored;
alter table auth.identities add column if not exists id uuid primary key default gen_random_uuid(),
  add column if not exists identity_data jsonb, add column if not exists last_sign_in_at timestamptz,
  add column if not exists created_at timestamptz, add column if not exists updated_at timestamptz,
  add column if not exists email text generated always as (lower(identity_data->>'email')) stored,
  add unique (provider_id, provider);
"""


def psql(url, sql):
    r = subprocess.run(['psql', url, '-XqAt', '-v', 'ON_ERROR_STOP=1', '-f', '-'],
                       input=sql, capture_output=True, text=True, encoding='utf-8')
    if r.returncode:
        raise RuntimeError(r.stderr)
    return r.stdout.strip()


def sample():
    project = {'id': 'abcdef12-0000-0000-0000-000000000000', 'revision': 3,
               'state': {'version': 1, 'project': {'title': '../위성/ 1호'}, 'goals': [], 'tasks': [], 'decisions': []}}
    table = lambda rows: {'columns': ['id'], 'needs': [], 'rows': rows}
    return {'format': 1, 'users': [], 'identities': [],
            'tables': {'profiles': table([]), 'projects': table([project]), 'project_members': table([])}}


class FileTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)/'backups'

    def test_write_makes_importable_project_file(self):
        target = backup.write(sample(), self.root, date(2026, 12, 25))
        backup.write(sample(), self.root, date(2026, 12, 25))  # 같은 날 다시 실행해도 된다.
        files = list((target/'projects').iterdir())
        self.assertEqual([f.name for f in files], ['위성 1호 (abcdef12).json'])
        state = json.loads(files[0].read_text(encoding='utf-8'))
        self.assertEqual((state['version'], state['revision']), (1, 3))
        self.assertEqual([d.name for d in self.root.iterdir()], ['2026-12-25'])

    def test_prune_keeps_30_days_and_one_per_month(self):
        today = date(2026, 12, 25)
        for n in range(120):
            (self.root/(today - timedelta(days=n)).isoformat()).mkdir(parents=True)
        backup.prune(self.root, today)
        left = sorted(d.name for d in self.root.iterdir())
        self.assertEqual(left[:4], ['2026-08-28', '2026-09-01', '2026-10-01', '2026-11-01'])
        self.assertEqual(len(left), 4 + 30)

    def test_incomplete_backup_is_refused(self):
        backup.check(sample())
        for broken in ({}, {**sample(), 'format': 2}, {**sample(), 'users': None}, {**sample(), 'users': [{}]},
                       {**sample(), 'tables': {'profiles': {'rows': []}}}):
            with self.assertRaises(backup.BackupError):
                backup.check(broken)

    def test_errors_do_not_show_key_or_response(self):
        url, key = 'https://abc.supabase.co', 'sb_secret_hidden'
        for bad in ((url, 'sb_publishable_x'), ('http://abc.supabase.co', key), ('https://evil.example', key)):
            with self.assertRaises(backup.BackupError):
                backup.fetch(*bad)
        error = urllib.error.HTTPError(url, 404, 'private detail', {}, io.BytesIO(b'private detail'))
        with mock.patch('urllib.request.urlopen', side_effect=error):
            with self.assertRaises(backup.BackupError) as caught:
                backup.fetch(url, key)
        self.assertIn('export.sql', str(caught.exception))
        self.assertNotRegex(str(caught.exception), 'private|hidden')


@unittest.skipUnless(URL, 'PM_TEST_DATABASE_URL이 없어 건너뜀')
class RestoreTests(unittest.TestCase):
    """원래 저장소를 백업하고, 비어 있는 새 저장소에 복원해 똑같은지 비교한다."""

    @classmethod
    def make_database(cls, name):
        psql(URL, f'drop database if exists {name} with (force)')
        psql(URL, f'create database {name}')
        cls.addClassCleanup(psql, URL, f'drop database if exists {name} with (force)')
        url = re.sub(r'/[^/?]*(\?|$)', rf'/{name}\1', URL, count=1) if URL.count('/') > 2 else URL + '/' + name
        shim = (ROOT/'tests/supabase_shim.sql').read_text(encoding='utf-8')
        for role in ('anon', 'authenticated', 'service_role'):  # 역할은 데이터베이스끼리 공유된다.
            psql(url, f"do $$ begin if to_regrole('{role}') is null then create role {role} nologin; end if; end $$")
        psql(url, re.sub(r'(?m)^create role .*$', '', shim) + AUTH_EXTRA)
        for path in ('supabase/schema.sql', 'backup/export.sql', 'backup/export.sql'):
            psql(url, (ROOT/path).read_text(encoding='utf-8'))
        return url

    @classmethod
    def setUpClass(cls):
        cls.old, cls.new = cls.make_database('pm_backup_old'), cls.make_database('pm_backup_new')
        for uid, nick in ((MINJI, "민지's"), (JUNHO, '준호')):
            meta = json.dumps({'full_name': nick, 'email': nick + '@example.com'}, ensure_ascii=False).replace("'", "''")
            psql(cls.old, f"""
              insert into auth.users (id, aud, role, email, email_confirmed_at, raw_user_meta_data, created_at)
                values ('{uid}', 'authenticated', 'authenticated', '{uid}@example.com', now(), '{meta}', now());
              insert into auth.identities (provider_id, user_id, identity_data, provider)
                values ('discord-{uid}', '{uid}', '{meta}', 'discord')""")
        state = json.dumps({'version': 1, 'project': {'title': "위성 '1호' \\ $$", 'purpose': '줄\n바꿈', 'success': '',
                            'start': '2026-12-01', 'end': '2026-12-31'}, 'goals': [], 'tasks': [], 'decisions': []},
                           ensure_ascii=False).replace("'", "''")
        psql(cls.old, f"""
          update public.profiles set name = '바꾼 이름' where id = '{MINJI}';
          begin; set local role authenticated; set local request.jwt.claims = '{{"sub":"{MINJI}"}}';
          select public.create_project('{state}'); commit;
          insert into public.project_members (project_id, user_id) select id, '{JUNHO}' from public.projects;
          insert into public.project_invites select id, 'secret-code', now() from public.projects""")
        # 나중에 생길 표도 따로 고치지 않고 백업되는지 본다.
        for url in (cls.old, cls.new):
            psql(url, """create table public.a_later (id bigint generated always as identity primary key,
              project_id uuid references public.projects (id), n int, twice int generated always as (n * 2) stored)""")
        psql(cls.old, 'insert into public.a_later (project_id, n) select id, 21 from public.projects')

    def export(self, url):
        return json.loads(psql(url, 'set role service_role; select public.export_backup()'))

    def test_only_secret_key_can_export(self):
        for role in ('anon', 'authenticated'):
            with self.assertRaisesRegex(RuntimeError, 'permission denied'):
                psql(self.old, f'set role {role}; select public.export_backup()')

    def test_round_trip(self):
        data = self.export(self.old)
        backup.check(data)
        self.assertNotIn('secret-code', json.dumps(data))
        sql = restore.build(json.loads(backup.dump(data)))
        psql(self.new, sql)
        psql(self.new, sql)  # 두 번 실행해도 같다.
        copy = self.export(self.new)
        for part in (data, copy):
            part.pop('exported_at')
            for t in part['tables'].values():
                t['rows'].sort(key=lambda r: json.dumps(r, sort_keys=True))
        self.assertEqual(copy, data)
        self.assertEqual(psql(self.new, f"select name from public.profiles where id = '{MINJI}'"), '바꾼 이름')
        self.assertEqual(psql(self.new, 'select twice from public.a_later'), '42')
        self.assertEqual(psql(self.new, 'insert into public.a_later (n) values (1) returning id'), '2')
        self.assertEqual(psql(self.new, "select count(*) from auth.users where confirmation_token = ''"), '2')
        # 복원한 뒤 같은 사람이 이어서 저장할 수 있다.
        psql(self.new, f"""begin; set local role authenticated; set local request.jwt.claims = '{{"sub":"{JUNHO}"}}';
          select public.save_project(id, state, revision) from public.projects; commit""")
        # 이미 있는 내용은 오래된 백업으로 덮어쓰지 않는다.
        psql(self.new, f"update public.profiles set name = '더 새로운 이름' where id = '{MINJI}'")
        psql(self.new, sql)
        self.assertEqual(psql(self.new, 'select revision from public.projects'), '2')
        self.assertEqual(psql(self.new, f"select name from public.profiles where id = '{MINJI}'"), '더 새로운 이름')


if __name__ == '__main__':
    unittest.main()
