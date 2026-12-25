"""백업 파일(all.json)을 Supabase의 SQL Editor에서 실행할 복원 파일로 바꾼다.

python backup/restore.py backups/2026-12-25/all.json restore.sql

없어진 행만 다시 채우고, 이미 있는 행은 덮어쓰지 않는다. 결과 파일에는 팀 데이터가 들어 있으니 공개 저장소에 올리지 않는다.
"""
import json
import sys
from pathlib import Path

USER_COLUMNS = ('id', 'aud', 'role', 'email', 'email_confirmed_at', 'raw_app_meta_data', 'raw_user_meta_data',
                'created_at', 'updated_at')
IDENTITY_COLUMNS = ('id', 'provider_id', 'user_id', 'identity_data', 'provider', 'last_sign_in_at', 'created_at',
                    'updated_at')
# 비어 있으면(null) Supabase 로그인 기능이 오류를 내는 칸
EMPTY_TOKENS = ('confirmation_token', 'recovery_token', 'email_change_token_new', 'email_change')


def text(value):
    return "'" + value.replace("'", "''") + "'"


def name(value):
    return '"' + value.replace('"', '""') + '"'


def rows(table, data):
    return f"jsonb_populate_recordset(null::{table}, {text(json.dumps(data, ensure_ascii=False))}::jsonb) r"


def ordered(tables):
    """다른 표를 가리키는 표는 가리켜지는 표 다음에 넣는다."""
    done, left = [], sorted(tables)
    while left:
        ready = [t for t in left if not any(n in left for n in tables[t]['needs'])]
        if not ready:
            raise ValueError('서로를 가리키는 표가 있어 순서를 정할 수 없습니다: ' + ', '.join(left))
        done += ready
        left = [t for t in left if t not in ready]
    return done


def build(data):
    if data.get('format') != 1:
        raise ValueError('지원하는 백업 형식이 아닙니다.')
    out = ['begin;', "set local standard_conforming_strings = on;",
           'create temp table restore_known on commit drop as select id from auth.users;']
    cols = ', '.join(USER_COLUMNS)
    blank = "'', " * (len(EMPTY_TOKENS) - 1) + "''"
    out.append(f"insert into auth.users (instance_id, {cols}, {', '.join(EMPTY_TOKENS)})\n"
               f"select '00000000-0000-0000-0000-000000000000', {cols}, {blank}\n"
               f"from {rows('auth.users', data['users'])} on conflict do nothing;")
    cols = ', '.join(IDENTITY_COLUMNS)
    out.append(f"insert into auth.identities ({cols}) select {cols}\n"
               f"from {rows('auth.identities', data['identities'])} on conflict do nothing;")
    for t in ordered(data['tables']):
        table = 'public.' + name(t)
        cols = ', '.join(map(name, data['tables'][t]['columns']))
        conflict = 'do nothing'
        if t == 'profiles':
            # 사용자를 다시 넣으면 Discord 이름으로 프로필이 새로 생긴다. 이번에 넣은 사용자만 백업 내용으로 되돌린다.
            updates = ', '.join(f'{name(c)} = excluded.{name(c)}' for c in data['tables'][t]['columns'] if c != 'id')
            conflict = f'(id) do update set {updates} where profiles.id not in (select id from restore_known)'
        out.append(f"insert into {table} ({cols}) overriding system value select {cols}\n"
                   f"from {rows(table, data['tables'][t]['rows'])} on conflict {conflict};")
    # 번호를 자동으로 매기는 칸은 복원한 번호 다음부터 이어지게 한다.
    out.append("""do $$
declare c record; top bigint;
begin
  for c in select table_name t, column_name n, pg_get_serial_sequence(format('public.%I', table_name), column_name) s
           from information_schema.columns
           where table_schema = 'public' and (is_identity = 'YES' or column_default like 'nextval(%')
  loop
    execute format('select max(%I) from public.%I', c.n, c.t) into top;
    if c.s is not null and top is not null then perform setval(c.s, top); end if;
  end loop;
end $$;""")
    out.append('commit;')
    return '\n\n'.join(out) + '\n'


if __name__ == '__main__':
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    Path(sys.argv[2]).write_text(build(json.loads(Path(sys.argv[1]).read_text(encoding='utf-8'))), encoding='utf-8')
    print('복원 파일을 만들었습니다.')
