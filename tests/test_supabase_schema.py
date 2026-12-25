"""supabase/schema.sql의 접근 권한 시험. 시험용 Postgres가 있을 때만 실행한다.

PM_TEST_DATABASE_URL=postgres://postgres:pw@127.0.0.1:5432/postgres python -m unittest tests.test_supabase_schema -v
빈 시험용 데이터베이스만 연결한다. 실제 Supabase 주소를 넣지 않는다.
"""
import json
import os
import subprocess
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
URL = os.environ.get('PM_TEST_DATABASE_URL', '')
OWNER, MEMBER, OUTSIDER = (f'00000000-0000-0000-0000-00000000000{n}' for n in (1, 2, 3))


def psql(sql):
    r = subprocess.run(['psql', URL, '-XqAt', '-v', 'ON_ERROR_STOP=1', '-f', '-'],
                       input=sql, capture_output=True, text=True, encoding='utf-8')
    if r.returncode:
        raise RuntimeError(r.stderr)
    return r.stdout.strip()


def as_user(uid, sql, role='authenticated'):
    claims = json.dumps({'sub': uid} if uid else {})
    out = psql(f"begin; set local role {role}; set local request.jwt.claims = '{claims}'; {sql}; commit;")
    return out


def state(title='시험', **extra):
    s = {'version': 1, 'project': {'title': title, 'purpose': '', 'success': '', 'start': '2026-12-01', 'end': '2026-12-31'},
         'goals': [], 'tasks': [], 'decisions': []}
    s.update(extra)
    return "'" + json.dumps(s, ensure_ascii=False).replace("'", "''") + "'::jsonb"


@unittest.skipUnless(URL, 'PM_TEST_DATABASE_URL이 없어 건너뜀')
class SchemaTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        if psql("select count(*) from pg_namespace where nspname = 'auth'") == '0':
            psql((ROOT/'tests/supabase_shim.sql').read_text(encoding='utf-8'))
        schema = (ROOT/'supabase/schema.sql').read_text(encoding='utf-8')
        psql(schema)
        psql(schema)  # 다시 실행해도 오류가 없어야 한다.
        for uid, meta in ((OWNER, {'custom_claims': {'global_name': '민지'}, 'full_name': 'minji'}),
                          (MEMBER, {'full_name': 'junho'}), (OUTSIDER, {})):
            psql(f"insert into auth.users (id, raw_user_meta_data) values ('{uid}', '{json.dumps(meta)}') on conflict do nothing")

    def setUp(self):
        created = json.loads(as_user(OWNER, f'select public.create_project({state()})'))
        self.pid = created['id']
        self.assertEqual(created['state']['revision'], 1)

    def tearDown(self):
        psql(f"delete from public.projects where id = '{self.pid}'")

    def join(self, uid=MEMBER):
        code = json.loads(as_user(OWNER, f"select public.create_invite('{self.pid}')"))['code']
        self.assertEqual(as_user(uid, f"select public.join_project('{code}')"), self.pid)
        return code

    def denied(self, uid, sql, message='permission denied', **kw):
        with self.assertRaises(RuntimeError) as caught:
            as_user(uid, sql, **kw)
        self.assertIn(message, str(caught.exception))

    def test_profile_names_come_from_discord(self):
        names = psql('select name from public.profiles order by id').splitlines()
        self.assertEqual(names[:3], ['민지', 'junho', '이름 없음'])

    def test_only_members_can_read(self):
        q = f"select count(*) from public.projects where id = '{self.pid}'"
        self.assertEqual([as_user(u, q) for u in (OWNER, MEMBER, OUTSIDER)], ['1', '0', '0'])
        self.join()
        self.assertEqual([as_user(u, q) for u in (OWNER, MEMBER, OUTSIDER)], ['1', '1', '0'])
        for table in ('project_members', 'project_history'):
            self.assertEqual(as_user(OUTSIDER, f"select count(*) from public.{table}"), '0')
        self.assertEqual(as_user(OUTSIDER, 'select count(*) from public.profiles'), '1')
        self.assertEqual(as_user(MEMBER, 'select count(*) from public.project_invites'), '0')

    def test_not_signed_in_gets_nothing(self):
        for table in ('profiles', 'projects', 'project_members', 'project_invites', 'project_history'):
            self.denied('', f'select * from public.{table}', role='anon')
        self.denied('', f'select public.create_project({state()})', role='anon')
        self.denied('', "select public.join_project('x')", role='anon')

    def test_tables_cannot_be_written_directly(self):
        self.join()
        self.denied(MEMBER, f"update public.projects set revision = 99 where id = '{self.pid}'")
        self.denied(MEMBER, f"update public.project_members set role = 'owner' where user_id = '{MEMBER}'")
        self.denied(OUTSIDER, f"insert into public.project_members values ('{self.pid}', '{OUTSIDER}', 'owner')")
        self.denied(MEMBER, f"delete from public.projects where id = '{self.pid}'")
        self.denied(MEMBER, f"update public.profiles set id = '{OWNER}' where id = '{MEMBER}'")
        as_user(MEMBER, f"update public.profiles set name = '바꿔치기' where id = '{OWNER}'")
        self.assertEqual(psql(f"select name from public.profiles where id = '{OWNER}'"), '민지')

    def test_save_checks_member_revision_and_shape(self):
        save = lambda uid, rev, s=None: as_user(uid, f"select public.save_project('{self.pid}', {s or state('수정')}, {rev})")
        with self.assertRaisesRegex(RuntimeError, '팀원이 아닙니다'):
            save(OUTSIDER, 1)
        self.join()
        self.assertEqual(json.loads(save(MEMBER, 1))['revision'], 2)
        with self.assertRaisesRegex(RuntimeError, '먼저 저장'):
            save(OWNER, 1)
        for bad in (state(goals='x'), state(version=2), state(''), "'null'::jsonb", 'null',
                    state(tasks=[{'id': 'a', 'title': 'b', 'start': 'x', 'end': '2026-12-02', 'status': '예정'}]),
                    state(goals=[{'id': 'a', 'title': 'b', 'due': '2026-12-02', 'done': 'yes'}])):
            with self.assertRaisesRegex(RuntimeError, '형식|확인'):
                save(OWNER, 2, bad)
        self.assertEqual(psql(f"select revision from public.projects where id = '{self.pid}'"), '2')

    def test_history_keeps_latest_50(self):
        psql(f"update public.projects set revision = 60 where id = '{self.pid}'")
        as_user(OWNER, f"select public.save_project('{self.pid}', {state()}, 60)")
        self.assertEqual(psql(f"select string_agg(revision::text, ',') from public.project_history where project_id = '{self.pid}'"), '61')

    def test_invites_and_removal(self):
        old = self.join()
        self.denied(MEMBER, f"select public.create_invite('{self.pid}')", '팀장만')
        as_user(OWNER, f"select public.create_invite('{self.pid}')")
        self.denied(OUTSIDER, f"select public.join_project('{old}')", '만료')
        psql(f"update public.project_invites set expires_at = now() where project_id = '{self.pid}'")
        code = psql(f"select code from public.project_invites where project_id = '{self.pid}'")
        self.denied(OUTSIDER, f"select public.join_project('{code}')", '만료')
        self.denied(MEMBER, f"select public.remove_member('{self.pid}', '{OWNER}')", '권한')
        self.denied(OWNER, f"select public.remove_member('{self.pid}', '{OWNER}')", '팀장')
        code = json.loads(as_user(OWNER, f"select public.create_invite('{self.pid}')"))['code']
        as_user(OWNER, f"select public.remove_member('{self.pid}', '{MEMBER}')")
        for table in ('projects', 'project_history', 'project_members'):
            self.assertEqual(as_user(MEMBER, f'select count(*) from public.{table}'), '0')
        self.denied(MEMBER, f"select public.save_project('{self.pid}', {state()}, 1)", '팀원이 아닙니다')
        self.denied(MEMBER, f"select public.join_project('{code}')", '만료')

    def test_leaving_keeps_invite(self):
        self.join()
        as_user(MEMBER, f"select public.remove_member('{self.pid}', '{MEMBER}')")
        self.assertEqual(psql(f"select count(*) from public.project_invites where project_id = '{self.pid}'"), '1')

    def test_dates_that_would_freeze_the_screen_are_rejected(self):
        task = lambda start, end: state(tasks=[{'id': 'a', 'title': 'b', 'start': start, 'end': end, 'status': '예정'}])
        for start, end in (('2026-02-30', '2026-03-01'), ('0000-01-01', '2026-03-01'), ('2026-12-01', '9999-12-31')):
            self.denied(OWNER, f"select public.save_project('{self.pid}', {task(start, end)}, 1)", '형식' if end < '9' else '10년')
        as_user(OWNER, f"select public.save_project('{self.pid}', {task('2024-02-29', '2027-01-01')}, 1)")

    def test_storage_limits(self):
        psql(f"insert into public.project_history (project_id, revision, state) select '{self.pid}', n, "
             "jsonb_build_object('x', (select string_agg(md5(random()::text || n || g), '') from generate_series(1, 30000) g)) "
             "from generate_series(2, 9) n")
        psql(f"update public.projects set revision = 9 where id = '{self.pid}'")
        as_user(OWNER, f"select public.save_project('{self.pid}', {state()}, 9)")
        self.assertEqual(psql(f"select max(revision), sum(pg_column_size(state)) <= 5000000, count(*) > 2 from public.project_history where project_id = '{self.pid}'"), '10|t|t')
        psql(f"insert into public.projects (state, created_by) select {state('한도')}, '{OUTSIDER}' from generate_series(1, 20)")
        self.denied(OUTSIDER, f'select public.create_project({state()})', '20개')
        psql(f"delete from public.projects where created_by = '{OUTSIDER}'")


class ConfigTests(unittest.TestCase):
    def test_public_config_has_no_secret(self):
        text = (ROOT/'dashboard/config.js').read_text(encoding='utf-8')
        value = text.split("supabaseKey:'", 1)[1].split("'", 1)[0]
        self.assertTrue(value == '' or value.startswith('sb_publishable_'), 'Publishable key만 넣을 수 있습니다.')


if __name__ == '__main__':
    unittest.main()
