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


    # Discord 제안함
    def service(self, sql):
        return as_user('', sql, role='service_role')

    def link(self, channel='123456'):
        self.service(f"select public.link_discord('{self.pid}', '{OWNER}', '{channel}', '일반', '999')")

    def propose(self, *items, cursor='500'):
        rows = json.dumps([{'kind': k, 'title': t, 'title_key': t, 'fields': {}, 'evidence': []} for k, t in items], ensure_ascii=False)
        return self.service(f"select public.sync_finish('{self.pid}', '123456', '{cursor}', '{rows}', '')")

    def proposal(self, title):
        return psql(f"select id from public.proposals where project_id = '{self.pid}' and title = '{title}'")

    def test_discord_service_functions_are_closed_to_users(self):
        for call in ("check_cron_secret('x')", f"link_discord('{self.pid}', '{OWNER}', '123456', 'a', '1')",
                     'sync_begin(null)', f"sync_finish('{self.pid}', '1', '1', '[]', '')"):
            self.denied(OWNER, f'select public.{call}')
            self.denied('', f'select public.{call}', role='anon')
        self.denied(OWNER, 'select * from private.settings')
        self.assertEqual(self.service("select public.check_cron_secret('x')"), 'f')
        secret = psql("select value from private.settings where name = 'cron_secret'")
        self.assertEqual((len(secret), self.service(f"select public.check_cron_secret('{secret}')")), (64, 't'))

    def test_discord_access_uses_login_record(self):
        psql(f"insert into auth.identities values ('777', '{OWNER}', 'discord')")
        got = json.loads(as_user(OWNER, f"select public.my_discord_access('{self.pid}')"))
        self.assertEqual((got['discord_id'], got['member'], got['owner']), ('777', True, True))
        got = json.loads(as_user(OUTSIDER, f"select public.my_discord_access('{self.pid}')"))
        self.assertEqual((got['discord_id'], got['member'], got['owner']), (None, False, False))

    def test_sync_claims_once_and_moves_cursor(self):
        self.link()
        psql(f"insert into auth.identities values ('888', '{OWNER}', 'discord')")
        job, = json.loads(self.service(f"select public.sync_begin('{self.pid}')"))
        self.assertEqual((job['channel_id'], job['cursor'], job['known'], job['discord_id'] in ('777', '888')), ('123456', '', [], True))
        self.assertEqual(self.service(f"select public.sync_begin('{self.pid}')"), '[]')
        self.assertEqual(self.propose(('task', '발표 자료'), ('goal', '베타 출시')), '2')
        self.assertEqual(self.propose(('task', '발표 자료')), '0')
        self.service(f"select public.sync_finish('{self.pid}', '123456', '900', '[]', '실패')")
        row = f"select cursor, last_error from public.project_discord where project_id = '{self.pid}'"
        self.assertEqual(psql(row), '500|실패')
        psql(f"update public.project_discord set last_try = now() - interval '10 minutes' where project_id = '{self.pid}'")
        self.assertEqual(len(json.loads(self.service('select public.sync_begin()'))[0]['known']), 2)
        self.link('222222')  # 채널을 바꾸면 처음부터 읽고, 이전 채널의 늦은 결과는 버린다.
        self.assertEqual(psql(row), '|')
        self.assertEqual(self.propose(('task', '늦은 결과')), '0')

    def test_accept_appends_to_latest_state(self):
        self.join()
        self.link()
        self.propose(('task', '발표 자료'), ('goal', '베타 출시'), ('conflict', '기한이 다름'))
        as_user(OWNER, f"select public.save_project('{self.pid}', {state('먼저 저장')}, 1)")
        task, goal, conflict = map(self.proposal, ('발표 자료', '베타 출시', '기한이 다름'))
        item = json.dumps({'id': '무시됨', 'title': '발표 자료', 'start': '2026-12-01', 'end': '2026-12-05', 'status': '예정', 'goal': '없는 목표'}, ensure_ascii=False)
        self.denied(OUTSIDER, f"select public.accept_proposal('{task}', '{item}')", '찾을 수 없습니다')
        with self.assertRaisesRegex(RuntimeError, '형식'):
            as_user(MEMBER, f"select public.accept_proposal('{goal}', '{item}')")
        saved = json.loads(as_user(MEMBER, f"select public.accept_proposal('{task}', '{item}')"))
        self.assertEqual((saved['revision'], saved['project']['title']), (3, '먼저 저장'))
        self.assertEqual((saved['tasks'][0]['id'], saved['tasks'][0]['goal']), ('dc_' + task, ''))
        self.denied(MEMBER, f"select public.accept_proposal('{task}', '{item}')", '이미 처리한')
        self.denied(MEMBER, f"select public.accept_proposal('{conflict}', '{item}')", '이미 처리한')
        self.denied(OUTSIDER, f"select public.close_proposal('{goal}')", '찾을 수 없는')
        as_user(MEMBER, f"select public.close_proposal('{goal}')")
        as_user(MEMBER, f"select public.close_proposal('{conflict}')")
        self.assertEqual(psql(f"select string_agg(status, ',' order by kind) from public.proposals where project_id = '{self.pid}'"), 'resolved,rejected,accepted')

    def test_only_members_see_proposals_and_only_owner_unlinks(self):
        self.join()
        self.link()
        self.propose(('task', '발표 자료'))
        for table in ('proposals', 'project_discord'):
            q = f"select count(*) from public.{table} where project_id = '{self.pid}'"
            self.assertEqual([as_user(u, q) for u in (OWNER, MEMBER, OUTSIDER)], ['1', '1', '0'])
            self.denied('', f'select * from public.{table}', role='anon')
            self.denied(MEMBER, f'delete from public.{table}')
        self.denied(MEMBER, f"select public.unlink_discord('{self.pid}')", '팀장만')
        as_user(OWNER, f"select public.unlink_discord('{self.pid}')")
        self.assertEqual(psql(f"select count(*) from public.project_discord where project_id = '{self.pid}'"), '0')

    def names(self):
        rows = psql(f"select name, user_id, main from public.project_names where project_id = '{self.pid}' order by name collate \"C\"")
        return [tuple(r.split('|')) for r in rows.splitlines()]

    def test_names_follow_members(self):
        self.assertEqual(self.names(), [('민지', OWNER, 't')])
        self.join()
        self.assertIn(('junho', MEMBER, 't'), self.names())
        try:
            # 이름을 바꿔도 전에 쓰던 이름은 같은 사람으로 남고, 다른 팀원의 이름과 겹치면 번호가 붙는다.
            as_user(MEMBER, f"update public.profiles set name = '민지' where id = '{MEMBER}'")
            self.assertEqual(self.names(), [('junho', MEMBER, 'f'), ('민지', OWNER, 't'), ('민지 (2)', MEMBER, 't')])
            as_user(MEMBER, f"update public.profiles set name = ' 준호,  개발 ' where id = '{MEMBER}'")
            self.assertIn(('준호 개발', MEMBER, 't'), self.names())
        finally:
            psql(f"update public.profiles set name = 'junho' where id = '{MEMBER}'")
        as_user(OWNER, f"select public.remove_member('{self.pid}', '{MEMBER}')")
        self.assertEqual(self.names(), [('민지', OWNER, 't')])

    def test_only_owner_links_names(self):
        link = lambda name, uid: f"select public.link_name('{self.pid}', '{name}', " + (f"'{uid}')" if uid else 'null)')
        self.denied(OWNER, link('준호', MEMBER), '팀원이 아닙니다')
        self.join()
        as_user(OWNER, link(' 준호 ', MEMBER))
        self.assertIn(('준호', MEMBER, 'f'), self.names())
        as_user(OWNER, link('준호', OWNER))
        self.assertIn(('준호', OWNER, 'f'), self.names())
        as_user(OWNER, link('준호', None))
        self.assertEqual(len(self.names()), 2)
        self.denied(MEMBER, link('민지', MEMBER), '팀장만')
        self.denied(OUTSIDER, link('민지', OUTSIDER), '팀장만')
        self.denied(None, link('민지', OWNER), role='anon')
        self.denied(OWNER, link('junho', OWNER), '지금 쓰고 있는 이름')
        self.denied(OWNER, link('가,나', OWNER), '쉼표')
        self.assertEqual(as_user(OUTSIDER, 'select count(*) from public.project_names'), '0')
        self.assertEqual(as_user(MEMBER, f"select count(*) from public.project_names where project_id = '{self.pid}'"), '2')
        self.denied(OWNER, f"insert into public.project_names values ('{self.pid}', '몰래', '{OWNER}', false)")

    def test_names_are_filled_for_earlier_members(self):
        self.join()
        psql(f"delete from public.project_names where project_id = '{self.pid}'")
        psql((ROOT/'supabase/schema.sql').read_text(encoding='utf-8'))
        self.assertEqual(self.names(), [('junho', MEMBER, 't'), ('민지', OWNER, 't')])


    def save(self, uid, **items):
        rev = psql(f"select revision from public.projects where id = '{self.pid}'")
        as_user(uid, f"select public.save_project('{self.pid}', {state(**items)}, {rev})")

    def notices(self):
        return [n for n in json.loads(self.service('select public.notice_begin()')) if n['project_id'] == self.pid]

    def finish(self, notices, error=''):
        ids = '{' + ','.join(str(n['id']) for n in notices) + '}'
        self.service(f"select public.notice_finish('{self.pid}', '{ids}', '{error}')")

    def test_notices_call_the_right_people(self):
        task = lambda **kw: {'id': 't1', 'title': '촬영', 'start': '2026-12-01', 'end': '2026-12-05', 'status': '차단', 'owner': 'junho, 모르는이',
                             'block': {'reason': '비가 옴'}, **kw}
        ask = lambda i, to: {'id': i, 'title': '장소', 'due': '2026-12-09', 'done': False, 'to': to}
        self.join()
        before = psql("select coalesce(json_agg(i), '[]') from auth.identities i")
        self.addCleanup(lambda: psql(f"delete from auth.identities; insert into auth.identities select * from json_populate_recordset(null::auth.identities, '{before}')"))
        psql(f"delete from auth.identities; insert into auth.identities values ('111', '{OWNER}', 'discord'), ('222', '{MEMBER}', 'discord')")
        self.save(OWNER, tasks=[task()])
        self.assertEqual(self.notices(), [])  # 채널을 연결하지 않았으면 만들지 않는다.
        self.link()
        self.save(OWNER, tasks=[task(title='촬영 2')])
        self.assertEqual(self.notices(), [])  # 이미 막혀 있던 작업은 다시 알리지 않는다.
        self.save(OWNER, tasks=[task(status='진행 중')])
        self.save(MEMBER, tasks=[task()], decisions=[ask('d1', 'junho'), ask('d2', ''), ask('d3', '모르는이')])
        got = self.notices()
        self.assertEqual([(n['kind'], n['mentions'], n['by']) for n in sorted(got, key=lambda n: (n['kind'], n['who']))],
                         [('blocked', ['111'], 'junho'), ('decision', ['111'], 'junho'), ('decision', [], 'junho'), ('decision', ['111'], 'junho')])
        self.assertEqual({n['reason'] for n in got}, {'비가 옴', ''})
        self.assertEqual(self.notices(), [])  # 보내는 중인 것은 겹쳐 집지 않는다.
        self.finish(got, '권한 없음')
        self.assertEqual(psql(f"select notice_error from public.project_discord where project_id = '{self.pid}'"), '권한 없음')
        psql(f"update private.notices set locked_until = null where project_id = '{self.pid}'")
        self.save(OWNER, tasks=[task(status='완료')], decisions=[{**ask('d1', 'junho'), 'done': True}, ask('d2', '')])
        again = self.notices()
        self.assertEqual([n['title'] for n in again], ['장소'])  # 그사이 풀리거나 정해지거나 지워진 것은 뺀다.
        self.finish(again)
        self.assertEqual(psql(f"select count(*) from private.notices where project_id = '{self.pid}'"), '0')
        self.assertEqual(psql(f"select notice_error from public.project_discord where project_id = '{self.pid}'"), '')
        for call in ('notice_begin()', f"notice_finish('{self.pid}', '{{}}', '')"):
            self.denied(OWNER, f'select public.{call}')
            self.denied('', f'select public.{call}', role='anon')
        self.denied(OWNER, 'select * from private.notices')

    def test_wake_runs_on_new_notice_and_never_blocks_saving(self):
        sql = (ROOT/'supabase/schedule.sql').read_text(encoding='utf-8')
        sql = sql[sql.index('create or replace function private.wake_notices'):]
        ask = lambda i: {'id': i, 'title': '장소', 'due': '2026-12-09', 'done': False}
        self.link()
        try:
            psql(sql)
            self.save(OWNER, decisions=[ask('d1')])  # net이 없어도 저장된다.
            psql("""create schema net; create table net.calls (body jsonb, secret text);
                create function net.http_post(url text, headers jsonb, body jsonb, timeout_milliseconds integer) returns bigint language sql as $$
                  insert into net.calls values (body, headers->>'x-cron-secret'); select 1::bigint $$;""")
            self.save(OWNER, decisions=[ask('d1'), ask('d2'), ask('d3')])
            self.save(OWNER, title='새 제목', decisions=[ask('d1'), ask('d2'), ask('d3')])
            self.assertEqual(psql("select body->>'action', length(secret) from net.calls"), 'notify|64')
        finally:
            psql('drop trigger if exists pm_wake_notices on private.notices; drop schema if exists net cascade')


class ConfigTests(unittest.TestCase):
    def test_public_config_has_no_secret(self):
        text = (ROOT/'dashboard/config.js').read_text(encoding='utf-8')
        value = text.split("supabaseKey:'", 1)[1].split("'", 1)[0]
        self.assertTrue(value == '' or value.startswith('sb_publishable_'), 'Publishable key만 넣을 수 있습니다.')


if __name__ == '__main__':
    unittest.main()
