'use strict';
// Supabase 연결: Discord 로그인, 프로젝트 저장, 팀원·초대. config.js에 연결 정보가 있을 때만 켜진다.
// 앱 화면(app.js)은 서버 방식과 같은 경로(projects, projects/<id>/state)로 요청하고, 여기서 Supabase 호출로 바꾼다.
globalThis.PMCloud=(()=>{
  const config=globalThis.PM_CONFIG||{};
  const enabled=!!(config.supabaseUrl&&config.supabaseKey)&&location.protocol!=='file:';
  const RETURN_KEY='pm-system-return';
  const names=new Map(); // 프로젝트마다 이름과 계정의 연결: [{name,user_id,main}]
  let client=null,user=null,profile=null,onChange=()=>{};
  const roles=new Map(),members=new Map(); // 프로젝트마다 내 역할(owner·member)과 팀원 목록. 화면을 그릴 때 바로 쓴다.

  // 공개하면 안 되는 키를 실수로 넣었을 때 그대로 쓰지 않는다.
  function isSecretKey(key){
    if(key.startsWith('sb_secret_'))return true;
    try{return JSON.parse(atob(key.split('.')[1].replace(/-/g,'+').replace(/_/g,'/'))).role==='service_role'}catch(_){return false}
  }
  function loadLibrary(){
    return new Promise((resolve,reject)=>{
      const s=document.createElement('script');
      s.src='vendor/supabase.js';s.onload=resolve;
      s.onerror=()=>reject(new Error('로그인 기능을 불러오지 못했습니다. 인터넷 연결을 확인하고 새로고침하세요.'));
      document.head.append(s);
    });
  }
  function unwrap({data,error}){
    if(!error)return data;
    if(error.code==='PM409')throw Object.assign(new Error(error.message),{conflict:true});
    if(/fetch|network/i.test(error.message||''))throw new Error('저장소에 연결하지 못했습니다. 인터넷 연결을 확인하세요.');
    if(error.code==='PGRST301'||error.code==='PGRST303'||error.code==='42501')throw new Error('로그인이 만료되었습니다. 다시 로그인하세요.');
    throw new Error(error.message||'요청에 실패했습니다.');
  }
  // 로그인에 실패하고 돌아오면 주소에 error가 붙는다. 읽고 나서 주소를 정리한다.
  function takeLoginError(){
    const query=new URLSearchParams(location.search),hash=new URLSearchParams(location.hash.replace(/^#/,''));
    const code=query.get('error')||hash.get('error');
    if(!code)return '';
    history.replaceState(null,'',location.pathname);
    return code==='access_denied'?'Discord 로그인을 취소했습니다.':'Discord 로그인에 실패했습니다. 잠시 후 다시 시도하세요. ('+(query.get('error_description')||hash.get('error_description')||code)+')';
  }
  async function setUser(next){
    user=next;profile=null;roles.clear();members.clear();
    if(!user)return;
    profile=unwrap(await client.from('profiles').select('id,name').eq('id',user.id).maybeSingle());
    if(!profile)throw new Error('프로필을 찾지 못했습니다. supabase/schema.sql을 실행했는지 확인하세요.');
  }
  async function start(changed){
    onChange=changed;
    if(isSecretKey(config.supabaseKey))throw new Error('config.js에 비밀 키가 들어 있습니다. Publishable key로 바꾸고, 노출된 비밀 키는 Supabase에서 폐기하세요.');
    const loginError=takeLoginError();
    await loadLibrary();
    client=globalThis.supabase.createClient(config.supabaseUrl,config.supabaseKey,{auth:{flowType:'pkce',detectSessionInUrl:true,persistSession:true,autoRefreshToken:true}});
    const {data,error}=await client.auth.getSession(); // 로그인하고 돌아온 주소의 code도 여기서 처리된다.
    if(new URLSearchParams(location.search).has('code'))history.replaceState(null,'',location.pathname);
    await setUser(data.session?data.session.user:null);
    if(user){const back=sessionStorage.getItem(RETURN_KEY);sessionStorage.removeItem(RETURN_KEY);if(back&&!location.hash)history.replaceState(null,'',location.pathname+back)}
    // 다른 탭에서 로그아웃했거나 로그인이 만료되면 로그인 화면으로 돌아간다.
    client.auth.onAuthStateChange(event=>{if(event==='SIGNED_OUT'&&user){user=null;profile=null;onChange()}});
    return loginError||(error?'로그인을 마치지 못했습니다. 다시 시도하세요.':'');
  }
  async function login(){
    if(location.hash)sessionStorage.setItem(RETURN_KEY,location.hash); // 초대 링크로 왔다면 로그인 뒤 이어서 처리한다.
    const {error}=await client.auth.signInWithOAuth({provider:'discord',options:{redirectTo:location.origin+location.pathname}});
    if(error)throw new Error(error.message);
  }
  async function logout(){
    await client.auth.signOut({scope:'local'});
    if(user){user=null;profile=null;onChange()}
  }
  // 이 기기는 그대로 두고 다른 기기와 브라우저의 로그인만 끝낸다.
  async function logoutOthers(){
    const {error}=await client.auth.signOut({scope:'others'});
    if(error)throw new Error('다른 기기를 로그아웃하지 못했습니다. 잠시 후 다시 시도하세요.');
  }
  async function loadRoles(){for(const m of unwrap(await client.from('project_members').select('project_id,role').eq('user_id',user.id)))roles.set(m.project_id,m.role)}
  // 작업에는 담당자를 이름으로 적는다. 같은 사람을 부르는 여러 이름은 읽을 때 그 사람이 지금 쓰는 이름 하나로 맞춘다.
  async function loadNames(id){
    let q=client.from('project_names').select('project_id,name,user_id,main');if(id)q=q.eq('project_id',id);
    const rows=unwrap(await q);if(id)names.set(id,[]);else names.clear();
    for(const r of rows){if(!names.has(r.project_id))names.set(r.project_id,[]);names.get(r.project_id).push(r)}
  }
  const linked=(id,name)=>(names.get(id)||[]).find(n=>n.name===(name||'').trim());
  const nameOf=(id,uid)=>(names.get(id)||[]).find(n=>n.user_id===uid&&n.main)?.name;
  const nameFor=(id,name)=>{const n=linked(id,name);return n&&nameOf(id,n.user_id)||name};
  function sameNames(id,state){
    const one=(o,k)=>{if(typeof o?.[k]==='string')o[k]=nameFor(id,o[k])};
    for(const t of state.tasks||[]){
      const was=typeof t.owner==='string'?t.owner.split(',').map(s=>s.trim()).filter(Boolean):[],now=was.map(n=>nameFor(id,n));
      if(now.some((n,i)=>n!==was[i]))t.owner=[...new Set(now)].join(', ');
      one(t.ask,'by');
    }
    for(const d of state.decisions||[]){one(d,'by');one(d,'to')}
    const seen=new Set();
    for(const t of Array.isArray(state.project?.teams)?state.project.teams:[])if(Array.isArray(t?.members))t.members=t.members.map(n=>nameFor(id,n)).filter(n=>!seen.has(n)&&seen.add(n));
    return state;
  }
  const withRevision=row=>sameNames(row.id,{...row.state,revision:row.revision});
  const missing=()=>Object.assign(new Error('프로젝트를 찾을 수 없거나 팀원이 아닙니다. 목록에서 다시 선택하세요.'),{missing:true});
  async function request(path,options={},initialState){
    const body=options.body?JSON.parse(options.body):null,read=(options.method||'GET')==='GET';
    if(path==='projects'){
      if(read){const [rows]=await Promise.all([client.from('projects').select('id,state,revision').order('created_at'),loadRoles(),loadNames()]);return unwrap(rows).map(p=>({id:p.id,state:withRevision(p)}))}
      const state=initialState();if(body&&body.title)state.project.title=body.title;
      const made=unwrap(await client.rpc('create_project',{p_state:state}));roles.set(made.id,'owner');await loadNames(made.id);return made;
    }
    const m=/^projects\/([^/]+)\/(state|inbox)$/.exec(path),id=m&&decodeURIComponent(m[1]);
    if(!id||!/^[0-9a-f-]{36}$/.test(id))throw missing();
    if(m[2]==='inbox')return read?inbox(id):inboxAction(id,body);
    if(!read)return sameNames(id,unwrap(await client.rpc('save_project',{p_id:id,p_state:body.state,p_revision:body.revision})));
    const [found]=await Promise.all([client.from('projects').select('id,state,revision').eq('id',id).maybeSingle(),roles.has(id)?null:loadRoles(),loadNames(id)]),row=unwrap(found);
    if(!row)throw missing();
    return withRevision(row);
  }
  // Discord 제안함. 채널 연결과 수집은 Supabase의 discord-sync 기능이, 추가·거절은 데이터베이스 함수가 처리한다.
  async function inbox(id){
    const [link,rows]=await Promise.all([
      client.from('project_discord').select('channel_id,channel_name,last_sync,last_error,notice_error,syncing_until').eq('project_id',id).maybeSingle(),
      client.from('proposals').select('id,kind,status,title,fields,evidence,decided_at').eq('project_id',id).order('created_at',{ascending:false}).limit(300)]);
    const d=unwrap(link)||{},all=unwrap(rows).reverse(),handled=c=>c.status==='proposed'?'':c.decided_at||'';
    return {discord_ready:true,channel_id:d.channel_id||'',channel_name:d.channel_name||'',last_sync:d.last_sync||'',last_error:d.last_error||'',notice_error:d.notice_error||'',
      syncing:!!d.syncing_until&&Date.parse(d.syncing_until)>Date.now(),
      candidates:all.filter(c=>c.kind!=='conflict').sort((a,b)=>handled(a).localeCompare(handled(b))),
      conflicts:all.filter(c=>c.kind==='conflict').map(c=>({id:c.id,status:c.status,summary:c.title,evidence:c.evidence}))};
  }
  async function discordSync(body){
    const {data}=await client.auth.getSession();
    if(!data.session)throw new Error('로그인이 만료되었습니다. 다시 로그인하세요.');
    let r;
    try{r=await fetch(config.supabaseUrl+'/functions/v1/discord-sync',{method:'POST',headers:{'Content-Type':'application/json',apikey:config.supabaseKey,Authorization:'Bearer '+data.session.access_token},body:JSON.stringify(body)})}
    catch(_){throw new Error('대화 수집 기능에 연결하지 못했습니다. 잠시 후 다시 시도하세요.')}
    const answer=await r.json().catch(()=>({}));
    if(!r.ok)throw new Error(answer.error||'대화 수집 기능이 응답하지 않습니다. 잠시 후 다시 시도하세요.');
    return answer;
  }
  async function inboxAction(id,body){
    let state=null;
    if(body.action==='accept')state=sameNames(id,unwrap(await client.rpc('accept_proposal',{p_proposal:body.id,p_item:body.item})));
    else if(body.action==='reject'||body.action==='resolve_conflict')unwrap(await client.rpc('close_proposal',{p_proposal:body.id}));
    else if(body.action==='link'&&!body.channel_id)unwrap(await client.rpc('unlink_discord',{p_id:id}));
    else if(body.action==='link'||body.action==='sync')await discordSync({action:body.action,project_id:id,channel_id:body.channel_id});
    const view=await inbox(id);
    return body.action==='accept'||body.action==='reject'?{state,inbox:view}:view;
  }
  async function revision(id){
    const row=unwrap(await client.from('projects').select('revision').eq('id',id).maybeSingle());
    if(!row)throw missing();
    return row.revision;
  }
  async function team(id){
    const [rows,invite]=await Promise.all([
      client.from('project_members').select('user_id,role,profiles(name)').eq('project_id',id).order('joined_at'),
      client.from('project_invites').select('code,expires_at').eq('project_id',id).maybeSingle(),loadNames(id)]);
    const live=unwrap(invite),list=unwrap(rows).map(m=>({id:m.user_id,role:m.role,name:nameOf(id,m.user_id)||(m.profiles?m.profiles.name:'이름 없음'),me:m.user_id===user.id,
      also:(names.get(id)||[]).filter(n=>n.user_id===m.user_id&&!n.main).map(n=>n.name)}));
    members.set(id,list);
    return {members:list,
      invite:live&&Date.parse(live.expires_at)>Date.now()?live:null};
  }
  async function rename(name){
    name=(name||'').trim();
    if(!name||name.length>100)throw new Error('이름은 1~100자로 입력하세요.');
    unwrap(await client.from('profiles').update({name}).eq('id',user.id));
    profile={...profile,name};
  }
  return {enabled,role:id=>roles.get(id)||null,people:id=>members.get(id)||[],start,login,logout,logoutOthers,request,revision,team,rename,
    createInvite:async id=>unwrap(await client.rpc('create_invite',{p_id:id})),
    revokeInvite:async id=>unwrap(await client.rpc('revoke_invite',{p_id:id})),
    join:async code=>unwrap(await client.rpc('join_project',{p_code:code})),
    linkName:async(id,name,member)=>{unwrap(await client.rpc('link_name',{p_id:id,p_name:name,p_user:member||null}));await loadNames(id)},
    nameFor,isLinked:(id,name)=>!!linked(id,name),nameIn:id=>user&&nameOf(id,user.id)||(profile?profile.name:''),
    removeMember:async(id,member)=>unwrap(await client.rpc('remove_member',{p_id:id,p_user:member})),
    get signedIn(){return !!user},get userId(){return user?user.id:''},get name(){return profile?profile.name:''},get email(){return user?user.email||'':''}};
})();
