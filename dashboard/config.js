'use strict';
// 인터넷에 올린 앱이 쓸 Supabase 연결 정보. 두 값은 브라우저에 공개되어도 되는 값이다.
// 데이터는 이 값이 아니라 로그인과 데이터베이스의 행 단위 권한(supabase/schema.sql)이 지킨다.
// 비밀 키(sb_secret_…, service_role)와 Discord Client Secret은 절대 여기에 넣지 않는다.
// 비워 두면 기존처럼 코랩·로컬 서버 저장 방식으로 동작한다.
globalThis.PM_CONFIG={
  supabaseUrl:'https://mqblbiwvzmvqwlhageky.supabase.co',
  supabaseKey:'sb_publishable_2EzIOJnkgwbgyYfQwwSdjQ_RVRHRBSX'
};
