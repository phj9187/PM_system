// supabase/functions/discord-sync 시험. 가짜 Discord·Gemini·데이터베이스를 쓰고 인터넷에 연결하지 않는다.
// 실행: node --experimental-strip-types --test tests/discord_sync.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHandler,validate,canView,titleKey,noticeMessage} from '../supabase/functions/discord-sync/index.ts';

const PID='11111111-1111-1111-1111-111111111111',VIEW=String((1n<<10n)|(1n<<16n)),JWT='a.b.c';
const STATE={goals:[{id:'g1',title:'베타 출시',due:'2027-01-10',done:false}],tasks:[]};
const guild={id:'900',owner_id:'1',roles:[{id:'900',permissions:VIEW},{id:'50',permissions:'0'}]};
const message=(id,content,extra={})=>({id,content,timestamp:'2026-12-25T01:00:00Z',author:{id:'7',username:'minji',global_name:'민지'},...extra});

function setup({who={},job={},messages=[],gemini,channel={},members={777:{user:{id:'777'},roles:[]}},env={},notices=[],send=()=>new Response('{}')}={}){
  const calls=[],finished=[],jobs=[],told=[];
  const vars={SUPABASE_URL:'https://db.test',SUPABASE_SECRET_KEYS:'{"default":"sb_secret_x"}',DISCORD_BOT_TOKEN:'bot-token',GEMINI_API_KEY:'gem-key',...env};
  const json=(b,status=200)=>new Response(JSON.stringify(b),{status});
  const fetcher=async(url,o={})=>{
    url=String(url);calls.push({url,...o});const body=o.body?JSON.parse(o.body):null;
    if(url.endsWith('/rpc/my_discord_access'))return json({user_id:'u1',member:true,owner:true,discord_id:'777',...who});
    if(url.endsWith('/rpc/check_cron_secret'))return json(body.p_secret==='good');
    if(url.endsWith('/rpc/link_discord'))return new Response('');
    if(url.endsWith('/rpc/sync_begin'))return json([{project_id:PID,channel_id:'123456',guild_id:'900',cursor:'',discord_id:'777',state:STATE,known:[],...job}]);
    if(url.endsWith('/rpc/sync_finish')){finished.push(body);return json(1)}
    if(url.endsWith('/rpc/notice_begin'))return json(notices);
    if(url.endsWith('/rpc/notice_finish')){told.push(body);return new Response('')}
    if(o.method==='POST'&&url.startsWith('https://discord.com'))return send(url,body);
    if(url.includes('generativelanguage'))return gemini(url,body);
    const p=new URL(url),path=p.pathname.replace('/api/v10','');
    if(path==='/guilds/900')return json(guild);
    if(path.startsWith('/guilds/900/members/')){const m=members[path.split('/').pop()];return m?json(m):json({},404)}
    if(path.endsWith('/messages')){const after=p.searchParams.get('after'),before=p.searchParams.get('before');
      let list=[...messages].sort((a,b)=>Number(b.id)-Number(a.id));
      if(after)list=list.filter(m=>Number(m.id)>Number(after)).slice(-100);if(before)list=list.filter(m=>Number(m.id)<Number(before));
      return json(list.slice(0,100))}
    if(path==='/channels/123456')return json({id:'123456',type:0,name:'일반',guild_id:'900',permission_overwrites:[],...channel});
    throw new Error('예상하지 못한 요청 '+url);
  };
  const handler=createHandler(n=>vars[n],fetcher,p=>jobs.push(p));
  const call=async(body,headers={authorization:'Bearer '+JWT})=>{const r=await handler(new Request('https://f.test',{method:'POST',headers,body:JSON.stringify(body)}));await Promise.all(jobs);return {status:r.status,body:await r.json()}};
  return {call,calls,finished,told};
}
const answer=data=>()=>new Response(JSON.stringify({candidates:[{content:{parts:[{thought:true,text:'생각'},{text:JSON.stringify(data)}]}}]}));

test('새 대화를 정리해 근거가 있는 제안만 저장한다',async()=>{
  const s=setup({messages:[message('10','발표 자료는 준호가 1월 5일까지'),message('11','ok',{author:{id:'2',bot:true}}),message('12','베타 출시하자')],
    gemini:answer({goals:[{title:'베타  출시!',evidence_message_ids:['12']}],tasks:[{title:'발표 자료 만들기',due:'2027-01-05',owner_hint:'준호',parent_goal_id:'g1',evidence_message_ids:['10','없음']},{title:'근거 없음',evidence_message_ids:['11']}],conflicts:[{summary:'기한이 다릅니다',evidence_message_ids:['12']}]})});
  assert.deepEqual(await s.call({action:'sync',project_id:PID}),{status:200,body:{started:1}});
  const [f]=s.finished;
  assert.equal(f.p_cursor,'12');assert.equal(f.p_error,'');
  assert.deepEqual(f.p_proposals.map(p=>[p.kind,p.title]),[['task','발표 자료 만들기'],['conflict','기한이 다릅니다']]);
  assert.deepEqual(f.p_proposals[0].evidence,[{message_id:'10',url:'https://discord.com/channels/900/123456/10'}]);
  assert.deepEqual(f.p_proposals[0].fields,{description:'',due:'2027-01-05',owner_hint:'준호',parent_goal_id:'g1'});
  const sent=s.calls.find(c=>c.url.includes('generativelanguage'));
  assert.ok(!sent.url.includes('gem-key'));assert.match(sent.body,/2026-12-25 10:00/);
});
test('새 메시지가 없거나 Bot 글뿐이면 Gemini를 부르지 않는다',async()=>{
  const s=setup({job:{cursor:'10'},messages:[message('10','전'),message('11','봇',{author:{bot:true}})],gemini:()=>assert.fail('부르면 안 됨')});
  await s.call({action:'sync',project_id:PID});
  assert.deepEqual([s.finished[0].p_cursor,s.finished[0].p_proposals,s.finished[0].p_error],['11',[],'']);
});
test('밀린 메시지는 오래된 것부터 빠짐없이 읽는다',async()=>{
  const many=Array.from({length:230},(_,i)=>message(String(100+i),'말 '+i));let seen;
  const s=setup({job:{cursor:'100'},messages:many,gemini:(u,b)=>{seen=JSON.parse(b.contents[0].parts[0].text).messages;return answer({goals:[],tasks:[],conflicts:[]})()}});
  await s.call({action:'sync',project_id:PID});
  assert.equal(seen.length,229);assert.deepEqual([seen[0].id,seen.at(-1).id,s.finished[0].p_cursor],['101','329','329']);
});
test('과부하면 다음 모델로 넘어가고, 모두 실패하면 이유를 남긴다',async()=>{
  let n=0;const ok=setup({messages:[message('10','안녕')],gemini:()=>n++?answer({goals:[],tasks:[],conflicts:[]})():new Response('{}',{status:503})});
  await ok.call({action:'sync',project_id:PID});assert.equal(n,2);assert.equal(ok.finished[0].p_error,'');
  const bad=setup({messages:[message('10','안녕')],gemini:()=>new Response('{}',{status:503})});
  await bad.call({action:'sync',project_id:PID});assert.match(bad.finished[0].p_error,/Gemini가 지금 답하지 못했습니다/);
  let k=0;const key=setup({messages:[message('10','안녕')],gemini:()=>{k++;return new Response('{}',{status:400})}});
  await key.call({action:'sync',project_id:PID});assert.equal(k,1);assert.match(key.finished[0].p_error,/GEMINI_API_KEY/);
});
test('연결한 사람이 채널을 볼 수 없게 되면 Gemini로 보내지 않고 멈춘다',async()=>{
  for(const opts of [{job:{discord_id:'404'}},{job:{discord_id:null}},{channel:{permission_overwrites:[{id:'900',type:0,allow:'0',deny:VIEW}]}}]){
    const s=setup({messages:[message('10','안녕')],gemini:()=>assert.fail('부르면 안 됨'),...opts});
    await s.call({action:'sync',project_id:PID});
    assert.match(s.finished[0].p_error,/더 이상 이 채널을 볼 수 없어/);assert.deepEqual(s.finished[0].p_proposals,[]);
  }
});
test('볼 수 있는 채널만, 팀장만 연결한다',async()=>{
  const body={action:'link',project_id:PID,channel_id:'123456'},gemini=answer({goals:[],tasks:[],conflicts:[]});
  const ok=setup({gemini});assert.equal((await ok.call(body)).status,200);assert.ok(ok.calls.some(c=>c.url.endsWith('/rpc/link_discord')));
  const refused=async(opts,pattern)=>{const s=setup({gemini,...opts}),r=await s.call(body);assert.ok(r.status>=400);assert.match(r.body.error,pattern);assert.ok(!s.calls.some(c=>/link_discord|sync_begin/.test(c.url)))};
  await refused({who:{owner:false}},/팀장만/);
  await refused({who:{member:false}},/팀원이 아닙니다/);
  await refused({who:{discord_id:'404'}},/내가 볼 수 있는/);
  await refused({channel:{permission_overwrites:[{id:'900',type:0,allow:'0',deny:VIEW}]}},/내가 볼 수 있는/);
  await refused({channel:{type:2}},/텍스트 채널/);
  await refused({env:{DISCORD_BOT_TOKEN:''}},/DISCORD_BOT_TOKEN/);
});
test('예약 작업은 맞는 값일 때만, 로그인하지 않은 요청은 막는다',async()=>{
  const s=setup({gemini:answer({})});
  assert.equal((await s.call({},{'x-cron-secret':'bad'})).status,401);
  assert.equal((await s.call({action:'sync',project_id:PID},{})).status,401);
  assert.equal((await s.call({action:'sync',project_id:PID},{authorization:'Bearer sb_publishable_x'})).status,401);
  assert.equal(s.finished.length,0);
  assert.equal((await s.call({},{'x-cron-secret':'good'})).status,200);assert.equal(s.finished.length,1);
});
const notice=(id,extra={})=>({id,project_id:PID,channel_id:'123456',project:'영상',kind:'blocked',title:'촬영',who:'준호',reason:'비가 옴',due:'',by:'준호',mentions:['777'],...extra});
test('알림은 프로젝트마다 한 번에 보내고, 정해진 사람만 부른다',async()=>{
  const sent=[],P2=PID.replace(/1$/,'2');
  const s=setup({send:(url,b)=>{sent.push([url,b]);return new Response('{}')},gemini:()=>assert.fail('부르면 안 됨'),
    notices:[notice(1,{title:'@everyone *촬영*\n<@5>'}),notice(2,{kind:'decision',title:'장소',who:'',due:'2027-01-05',mentions:['888','777']}),notice(3,{project_id:P2,channel_id:'55555',mentions:[]})]});
  assert.deepEqual(await s.call({action:'notify'},{'x-cron-secret':'good'}),{status:200,body:{started:0}});
  assert.equal(s.finished.length,0);assert.equal(sent.length,2);
  const [url,b]=sent[0];
  assert.match(url,/\/channels\/123456\/messages$/);assert.deepEqual(b.allowed_mentions,{parse:[],users:['777','888']});
  assert.ok(b.content.includes('\\@everyone \\*촬영\\* \\<\\@5\\>'));assert.match(b.content,/결정할 사람 팀장 · 1\/5까지/);assert.ok(b.content.includes(PID+'/home'));
  assert.ok(!sent[1][1].content.includes('확인해 주세요'));
  assert.deepEqual(s.told.map(t=>[t.p_id,t.p_ids,t.p_error]),[[PID,[1,2],''],[P2,[3],'']]);
});
test('알림을 못 보내면 이유를 남기고, 로그인한 사람은 직접 부를 수 없다',async()=>{
  const s=setup({notices:[notice(1)],send:()=>new Response('{}',{status:403})});
  await s.call({action:'notify'},{'x-cron-secret':'good'});assert.match(s.told[0].p_error,/메시지 보내기 권한/);
  const u=setup({notices:[notice(1)],send:()=>assert.fail('부르면 안 됨')});
  assert.equal((await u.call({action:'notify',project_id:PID})).status,400);assert.equal((await u.call({action:'notify'},{'x-cron-secret':'bad'})).status,401);assert.equal(u.told.length,0);
});
test('알림이 많아도 Discord 글자 수를 넘지 않는다',()=>{
  const m=noticeMessage(Array.from({length:50},(_,i)=>notice(i,{title:'*'.repeat(200),reason:'_'.repeat(900),who:'@'.repeat(200),by:'#'.repeat(100),mentions:Array.from({length:30},(_,k)=>String(10n**18n+BigInt(k)))})),'https://a.test/');
  assert.ok(m.content.length<=2000,String(m.content.length));assert.match(m.content,/그 밖에 \d+건/);
});
test('Discord 권한 계산과 중복 비교',()=>{
  const member={user:{id:'777'},roles:['50']},hide={id:'900',type:0,allow:'0',deny:VIEW};
  assert.equal(canView(guild,member,{permission_overwrites:[]}),true);
  assert.equal(canView(guild,member,{permission_overwrites:[hide]}),false);
  assert.equal(canView(guild,member,{permission_overwrites:[hide,{id:'50',type:0,allow:VIEW,deny:'0'}]}),true);
  assert.equal(canView(guild,member,{permission_overwrites:[hide,{id:'50',type:0,allow:VIEW,deny:'0'},{id:'777',type:1,allow:'0',deny:VIEW}]}),false);
  assert.equal(canView({...guild,owner_id:'777'},member,{permission_overwrites:[hide]}),true);
  assert.equal(titleKey('발표 자료, 만들기!'),titleKey('발표자료 만들기'));
  assert.deepEqual(validate({goals:'x',tasks:[null,{title:'가',due:'2026-02-31',evidence_message_ids:['1']}]},[{id:'1',url:'u'}],[],[]).map(p=>p.fields.due),['']);
});
