'use strict';
let state,editing=null,busy=false,scale=42,origin,endDay,toastTimer;
const $=id=>document.getElementById(id), viewport=$('viewport'),world=$('world');
const DAY=86400000, day=s=>Date.parse(s+'T00:00:00Z')/DAY, iso=n=>new Date(n*DAY).toISOString().slice(0,10);
const today=()=>{const d=new Date();return day(d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0'))};
const colors={'완료':'#10b981','진행 중':'#4f46e5','예정':'#94a3b8','차단':'#fb923c'};
function named(s){return s==='차단'?'문제발생':s}
const localMode=location.protocol==='file:';
// Supabase에 저장하고 Discord로 로그인하는 방식. config.js에 연결 정보가 있을 때만 켜진다.
const cloud=globalThis.PMCloud,cloudMode=!localMode&&!!cloud&&cloud.enabled;
const storageKey='pm-system-dashboard-v1:'+location.pathname;
// 이름 변경 전 브라우저에 저장된 데이터를 한 번 옮겨 온다.
const legacyStorageKey='roh'+'ang-dashboard-v1:'+location.pathname;
const api=new URL('api/',location.href.endsWith('/')?location.href:location.href+'/');
function initialState(){return {version:1,revision:0,project:{title:'새 프로젝트',purpose:'팀이 달성하려는 목적을 작성하세요.',success:'완료 여부를 확인할 기준을 작성하세요.',start:iso(today()-7),end:iso(today()+21)},goals:[],tasks:[],decisions:[]}}
function validateState(s){
if(!s||s.version!==1||!s.project)throw new Error('지원하는 백업 파일(version 1)이 아닙니다.');
const text=(v,max=3000,required=false)=>{if(typeof v!=='string'||v.length>max||required&&!v.trim())throw new Error('제목과 입력 내용의 형식을 확인하세요.')};
const dateValue=v=>{if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v)||!Number.isFinite(day(v))||iso(day(v))!==v)throw new Error('올바른 날짜를 입력하세요.');return day(v)};
const dates=o=>{const a=dateValue(o.start),b=dateValue(o.end);if(a>b||b-a>3650)throw new Error('종료일은 시작일 이후이며 기간은 10년 이내여야 합니다.')};
for(const k of ['title','purpose','success'])text(s.project[k],3000,k==='title');dates(s.project);const teams=s.project.teams??[];if(!Array.isArray(teams)||teams.length>50)throw new Error('팀은 50개까지 만들 수 있습니다.');for(const t of teams){if(!t||!Array.isArray(t.members)||t.members.length>200)throw new Error('팀의 형식이 올바르지 않습니다.');text(t.name,50,true);for(const m of t.members)text(m,100,true)}
const ids=new Set();for(const kind of ['goals','tasks','decisions']){if(!Array.isArray(s[kind])||s[kind].length>500)throw new Error('항목은 종류별 500개까지 저장할 수 있습니다.');for(const item of s[kind]){if(!item||typeof item!=='object')throw new Error('항목 형식이 올바르지 않습니다.');text(item.id,100,true);text(item.title,200,true);text(item.note??'');if(ids.has(item.id))throw new Error('중복된 항목 ID입니다.');ids.add(item.id);if(kind==='tasks'){dates(item);text(item.owner??'',500);if(!Object.hasOwn(colors,item.status))throw new Error('작업 상태가 올바르지 않습니다.');const steps=item.steps??[];if(!Array.isArray(steps)||steps.length>50)throw new Error('세부 계획은 작업마다 50개까지 저장할 수 있습니다.');for(const s of steps){if(!s||typeof s!=='object')throw new Error('세부 계획의 형식이 올바르지 않습니다.');text(s.id,100,true);text(s.title,200,true);dates(s);if(typeof s.done!=='boolean')throw new Error('세부 계획의 완료 상태가 올바르지 않습니다.')}checkStepLinks(steps)}else{dateValue(item.due);if(typeof item.done!=='boolean')throw new Error('완료 상태가 올바르지 않습니다.')}}}
const tasks=new Map(s.tasks.map(t=>[t.id,t])),goals=new Set(s.goals.map(g=>g.id));
const horizon=[day(s.project.start),day(s.project.end),...s.tasks.flatMap(t=>[day(t.start),day(t.end)])];if(Math.max(...horizon)-Math.min(...horizon)>3650)throw new Error('전체 시간 범위는 10년 이내여야 합니다.');
for(const t of s.tasks){if(t.teams!==undefined){if(!Array.isArray(t.teams)||t.teams.length>50)throw new Error('작업의 팀 목록이 올바르지 않습니다.');for(const n of t.teams)text(n,50,true)}if(t.also!==undefined&&(!Array.isArray(t.also)||t.also.length>50||t.also.some(x=>typeof x!=='string')))throw new Error('앞 작업 목록이 올바르지 않습니다.');if(t.size&&!SIZES[t.size])throw new Error('작업 크기가 올바르지 않습니다.');const seen=new Set(),queue=predsOf(t);while(queue.length){const p=queue.pop();if(!tasks.has(p)||p===t.id)throw new Error('선행 작업이 없거나 순환 관계입니다.');if(seen.has(p))continue;seen.add(p);queue.push(...predsOf(tasks.get(p)))}if(predsOf(t).some(p=>t.start<tasks.get(p).end))throw new Error('후속 작업 시작일은 선행 작업 종료일 이후여야 합니다.');if(t.goal&&!goals.has(t.goal))throw new Error('연결된 목표가 없습니다.')}
return s;
}
// 파일 직접 실행 모드: 프로젝트 목록과 프로젝트별 데이터를 이 브라우저에 저장한다.
const indexKey='pm-system-projects:'+location.pathname,pkey=id=>'pm-system-project:'+id+':'+location.pathname;
function browserStore(){try{const ls=localStorage;ls.getItem(indexKey);return ls}catch(_){throw new Error('브라우저 저장소를 사용할 수 없습니다. 코랩 실행 링크 또는 로컬 서버로 열어주세요.')}}
function localIds(){const ls=browserStore(),raw=ls.getItem(indexKey);if(raw!==null)return JSON.parse(raw);const old=ls.getItem(storageKey)??ls.getItem(legacyStorageKey),ids=[];if(old){ls.setItem(pkey('local-1'),old);ids.push('local-1')}ls.setItem(indexKey,JSON.stringify(ids));return ids}
function readProject(id){return validateState(JSON.parse(browserStore().getItem(pkey(id))))}
function writeProject(id,s){try{browserStore().setItem(pkey(id),JSON.stringify(s))}catch(_){throw new Error('브라우저에 저장하지 못했습니다. 기존 데이터는 유지됩니다. 저장 공간과 설정을 확인하세요.')}}
function localRequest(path,options){const ids=localIds(),method=options.method||'GET',body=options.body?JSON.parse(options.body):null;
if(path==='projects'){if(method==='GET')return ids.map(id=>({id,state:readProject(id)}));if(ids.length>=50)throw new Error('프로젝트는 50개까지 만들 수 있습니다.');const id='local-'+crypto.randomUUID().slice(0,8),next=initialState();if(body&&body.title)next.project.title=body.title;validateState(next);next.revision=1;writeProject(id,next);browserStore().setItem(indexKey,JSON.stringify([...ids,id]));return {id,state:next}}
const m=/^projects\/([^/]+)\/state$/.exec(path);if(!m||!ids.includes(decodeURIComponent(m[1])))throw new Error('프로젝트를 찾을 수 없습니다. 목록에서 다시 선택하세요.');const id=decodeURIComponent(m[1]),current=readProject(id);if(method==='GET')return current;
if(body.revision!==current.revision)throw new Error('다른 창에서 내용이 바뀌었습니다. 새로고침 후 다시 수정하세요.');const next=validateState(body.state);next.revision=current.revision+1;writeProject(id,next);return structuredClone(next)}
function el(tag,cls,txt){const n=document.createElement(tag);if(cls)n.className=cls;if(txt!==undefined)n.textContent=txt;return n}
// 열린 창이나 사이드바에 가리지 않도록 알림을 매번 맨 위로 올린다.
function toast(s){const t=$('toast');t.textContent=s;t.classList.remove('hidden');if(t.showPopover){t.hidePopover();t.showPopover()}clearTimeout(toastTimer);toastTimer=setTimeout(()=>{t.classList.add('hidden');t.hidePopover?.()},4500)}
async function request(path,options={}){if(localMode)return localRequest(path,options);if(cloudMode)return cloud.request(path,options,initialState);let r;try{r=await fetch(new URL(path,api),options)}catch(_){throw new Error('실행 서버에 연결하지 못했습니다. 코랩 런타임과 대시보드 실행 셀을 확인하세요.')}let b;try{b=await r.json()}catch(_){throw new Error('대시보드 연결이 만료되었거나 올바른 실행 링크가 아닙니다. 코랩에서 새 링크를 생성하세요.')}if(!r.ok)throw new Error(b.error||'요청에 실패했습니다.');return b}
const statePath=()=>'projects/'+encodeURIComponent(projectId)+'/state';
async function load(){if(!projectId)return refreshProjects();try{state=await request(statePath());render();$('saved').textContent=localMode?'파일 직접 실행 · 이 브라우저에 저장됩니다. 다른 기기와 공유되지 않으니 백업을 저장하세요.':cloudMode?'최신 상태를 불러왔습니다.':'저장된 상태를 불러왔습니다.'}catch(e){toast(e.message);$('saved').textContent=e.message}}
// 되돌리기(1-2 18:35 사용자): 이 창에서 저장한 것만 차례로 되돌린다. 저장 전체가 아니라 그때 바뀐 항목만 되돌려, 팀원이 그사이 고친 것은 건드리지 않는다.
let undoing=false;const undoLog=[];
function keepUndo(before,after,rest){if(undoing)return;undoLog.push({pid:projectId,before,after,...rest});if(undoLog.length>30)undoLog.shift()}
const plain=v=>JSON.stringify(v,(k,x)=>x&&typeof x==='object'&&!Array.isArray(x)?Object.fromEntries(Object.keys(x).sort().map(k=>[k,x[k]])):x);
function undoInto(now,before,after){
  const next=structuredClone(now),clash=()=>{throw new Error('그 뒤에 내용이 또 바뀌어 되돌릴 수 없습니다.')};
  for(const k of new Set([...Object.keys(before.project),...Object.keys(after.project)])){const a=before.project[k],b=after.project[k];if(plain(a)===plain(b))continue;if(plain(next.project[k])!==plain(b))clash();if(a===undefined)delete next.project[k];else next.project[k]=structuredClone(a)}
  for(const kind of ['goals','tasks','decisions']){const at=(s,id)=>s[kind].findIndex(x=>x.id===id);
    for(const id of new Set([...before[kind],...after[kind]].map(x=>x.id))){const a=before[kind][at(before,id)],b=after[kind][at(after,id)],i=at(next,id);if(plain(a)===plain(b))continue;if(plain(next[kind][i])!==plain(b))clash();
      if(!a)next[kind].splice(i,1);else if(!b)next[kind].splice(at(before,id),0,structuredClone(a));else next[kind][i]=structuredClone(a)}}
  return next}
async function undo(){
  const last=undoLog.at(-1);if(!last||last.pid!==projectId)return toast('되돌릴 내용이 없습니다.');if(busy)return;
  undoLog.pop();undoing=true;try{last.lanes?.();if(last.before)await save(undoInto(state,last.before,last.after));else draw();toast('바꾸기 전으로 되돌렸습니다.')}catch(e){toast(e.message)}finally{undoing=false}}
async function save(next){if(busy)throw new Error('저장 중입니다. 잠시 후 다시 시도하세요.');tidy(next);validateState(next);busy=true;const was=state;try{state=await request(statePath(),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({state:next,revision:state.revision})});keepUndo(was,state);render();$('saved').textContent=(localMode?'브라우저 저장 완료 · ':cloudMode?'저장 완료 · 팀원에게도 보입니다 · ':'서버 저장 완료 · ')+new Date().toLocaleTimeString('ko-KR');return true}catch(e){if(!e.conflict)throw e;const clash=applyRemote(await request(statePath()));throw new Error(clash||'다른 팀원이 방금 먼저 저장했습니다. 최신 내용을 불러왔으니 다시 저장을 눌러 주세요.')}finally{busy=false}}
// 상태가 바뀌면 쓸모없어진 보고(막힌 이유, 물음)를 지우고, 끝낸 날을 적어 둔다.
function tidy(next){const was=new Map(state.tasks.map(t=>[t.id,t]));for(const t of next.tasks||[]){if(!t)continue;if(t.status!=='차단')delete t.block;if(t.status==='완료'||t.status==='차단')delete t.ask;if(t.status!=='완료')delete t.doneAt;else if(was.has(t.id)&&was.get(t.id).status!=='완료'&&!t.doneAt)t.doneAt=iso(today())}}
// 다른 팀원이 저장한 내용을 화면에 반영한다. 편집 중인 항목이 바뀌었으면 덮어쓰기 전에 알린다.
function applyRemote(next){const pick=s=>editing&&(editing.kind==='project'?s.project:s[editing.kind].find(x=>x.id===editing.id)),before=JSON.stringify(pick(state)),after=JSON.stringify(pick(next));state=next;render();if(!$('editor').open||!editing||(!editing.id&&editing.kind!=='project')||before===after)return '';return $('error').textContent=after?'다른 팀원이 방금 이 항목을 바꿨습니다. 저장하면 그 내용을 덮어씁니다. 바뀐 내용을 보려면 취소 후 다시 여세요.':'다른 팀원이 방금 이 항목을 삭제했습니다. 저장하면 다시 추가됩니다.'}
function issues(){return state.tasks.filter(t=>t.status==='차단'||(t.status!=='완료'&&day(t.end)<today()))}
function render(){const p=state.project;$('projectTitle').textContent=p.title;$('purpose').textContent=p.purpose;$('success').textContent='성공 조건 · '+(p.success||'미작성');$('period').textContent=p.start+' ~ '+p.end+' · 작업 '+state.tasks.length+'개 중 '+state.tasks.filter(t=>t.status==='완료').length+'개 완료';$('goals').replaceChildren();for(const g of state.goals){const mine=state.tasks.filter(t=>t.goal===g.id),done=mine.filter(t=>t.status==='완료').length,b=marked('button','goal g'+goalTone(g.id),g.done?'done':'goal',g.title),line=el('span','between muted'),bar=el('span','bar'),fill=el('i');fill.style.width=(g.done?100:mine.length?done/mine.length*100:0)+'%';bar.style.display='block';bar.append(fill);line.append(el('span','',md(g.due)+' 마감'),el('span','',mine.length+'개 중 '+done+'개 완료'));b.append(bar,line);if(teamsOf().length&&mine.length){const row=el('span','shares');row.append(...teamShare(g).map(s=>marked('span','share k'+teamTone(s.name),s.done===s.all?'done':'team',(s.name||'팀 미정')+' '+s.done+'/'+s.all)));b.append(row)}b.onclick=()=>openDetail('goals',g.id);$('goals').append(b)}if(!state.goals.length)$('goals').append(el('span','muted','목표를 추가해 작업과 연결하세요.'));
const pending=state.decisions.filter(d=>!d.done);for(const [button,count,n,cls] of [['showIssues','issueCount',issues().length,'has-late'],['homeIssues','homeIssueCount',issues().length,'has-late'],['openDecisions','decisionCount',pending.length,'has-dec'],['homeDecisions','homeDecisionCount',pending.length,'has-dec']]){$(count).textContent=n;$(button).classList.toggle(cls,n>0)}renderInfo();renderDetail();renderMissions();draw();renderHome();renderGroups();$('crumb').textContent=p.title}
// 세로 타임라인: 날짜는 위에서 아래로 흐르고, 카드의 윗변이 시작일, 아랫변이 종료일이다.
// 목표마다 중심 줄기의 왼쪽과 오른쪽을 번갈아 쓰고, 날짜가 겹치는 작업은 바깥 줄로 보낸다.
const TOP=26;
const stacked=()=>globalThis.innerWidth<860;
const md=s=>Number(s.slice(5,7))+'/'+Number(s.slice(8,10));
const span=t=>t.start===t.end?md(t.start):md(t.start)+'~'+md(t.end);
const isLate=t=>t.plan?isLate(t.plan):!t.idea&&t.status!=='완료'&&day(t.end)<today();
function look(t){if(t.idea)return {cls:'st-idea',icon:'idea',label:'제안'};if(t.status==='차단')return {cls:'st-late',icon:'late',label:'문제발생'};if(isLate(t))return {cls:'st-late',icon:'late',label:'문제발생'};return {'완료':{cls:'st-done',icon:'done',label:'완료'},'진행 중':{cls:'st-doing',icon:'doing',label:'진행 중'},'예정':{cls:'st-todo',icon:'todo',label:'예정'}}[t.status]}
function svgEl(tag,attrs){const n=document.createElementNS('http://www.w3.org/2000/svg',tag);for(const [k,v] of Object.entries(attrs))n.setAttribute(k,v);return n}
// 기기마다 모양이 다른 기호 글자 대신 같은 선 아이콘을 쓴다. 뜻은 옆의 글자나 title이 전하므로 읽어 주지 않는다.
const ICONS={idea:'M3 3.5h10v7H7.5L4.5 13v-2.5H3z',done:'M3 8.5l3.2 3.2L13 4.5',late:'M8 2.5L14 13.5H2zM8 6.5v3.2M8 11.6v.2',doing:'M8 3.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9z',todo:'M8 3.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9z',block:'M4 4h8v8H4z',dec:'M5.5 5.8a2.5 2.5 0 1 1 3.7 2.2c-.8.5-1.2.9-1.2 1.9M8 12.6v.2',goal:'M4 14V2.5h8.5l-2 3 2 3H4',team:'M8 7.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM3 13.5c0-2.6 2.2-4.2 5-4.2s5 1.6 5 4.2'};
function icon(kind){const fill=kind==='doing'||kind==='block'?'currentColor':'none',s=svgEl('svg',{class:'ico',viewBox:'0 0 16 16',fill,stroke:'currentColor','stroke-width':1.8,'stroke-linecap':'round','stroke-linejoin':'round','aria-hidden':'true'});s.append(svgEl('path',{d:ICONS[kind]}));return s}
function marked(tag,cls,kind,text){const n=el(tag,cls);n.append(icon(kind),el('span','',text));return n}
// 앞뒤로 끝까지 이어진 작업 묶음
function chainOf(id){const ids=new Set([id,...followers(id).map(t=>t.id)]);const queue=[id],back=new Set();while(queue.length){const now=queue.shift(),t=state.tasks.find(x=>x.id===now);for(const p of t?predsOf(t):[])if(!back.has(p)){back.add(p);ids.add(p);queue.push(p)}}return ids}
let hovered=null,riskOnly=false,marks=[];
function teamShare(goal){ // 이 목표에 참여하는 팀마다 완료 수와 작업 수
  const share=new Map();for(const t of state.tasks)if(t.goal===goal.id)for(const k of teamsOfTask(t)){const n=share.get(k)||{done:0,all:0};n.all++;if(t.status==='완료')n.done++;share.set(k,n)}
  return [...share].map(([name,n])=>({name,...n}));
}
// 팀은 project.teams=[{name,members:[이름]}]에 둔다. 사람이 어느 팀에도 없으면 ''(팀 미정)이다.
const teamsOf=()=>state.project.teams||[];
const teamOf=t=>{const who=(t.owner||'').trim();return teamsOf().find(x=>who&&x.members.includes(who))?.name||''};
function joinTeam(teams,person,name){const rest=teams.map(t=>({...t,members:t.members.filter(m=>m!==person)})),into=rest.find(t=>t.name===name);if(into)into.members.push(person);else if(name)rest.push({name,members:[person]});return rest}
// 가리키거나 고른 작업과 이어진 일만 진하게 둔다. 다시 그리지 않고 표시만 바꿔서 누르던 카드가 바뀌지 않는다.
function highlight(){
  // 내 임무에서 작업을 고르면 그 작업의 세부 계획에만 눈이 가도록 나머지를 모두 아주 옅게 한다.
  const only=onBoard()&&detail?.kind==='tasks'?detail.id:null,whole=currentView()==='dashboard';$('world').classList.toggle('focus',!!only);
  if(only){for(const {node,ids} of marks){node.classList.remove('off','on');node.classList.toggle('picked',ids.length===1&&ids[0]===only);node.classList.toggle('near',whole&&ids.length>1&&ids.includes(only))}return}
  const at=hovered||(detail?.kind==='tasks'?detail.id:null),chain=at&&marks.some(m=>m.ids.includes(at))?chainOf(at):riskOnly?new Set(issues().flatMap(t=>[...chainOf(t.id)])):null;
  for(const {node,ids,any} of marks){const on=!!chain&&(any?ids.some(id=>chain.has(id)):ids.every(id=>chain.has(id)));node.classList.toggle('off',!!chain&&!on);node.classList.toggle('on',on&&ids[0]!==at);node.classList.toggle('lit',on)}
}
// 세부 계획(steps): 담당자가 작업 하나를 나눠 세운 일정. '내 임무'의 작업 칸 안에 같은 날짜 간격으로 그린다.
const stepsOf=t=>[...(t.steps||[])].sort((a,b)=>a.start.localeCompare(b.start)||a.end.localeCompare(b.end)||a.id.localeCompare(b.id));
const planCount=t=>{const all=t.steps||[];return all.length?'계획 '+all.filter(s=>s.done).length+'/'+all.length:''};
const stepLook=s=>s.done?{cls:'st-done',icon:'done',label:'완료'}:day(s.end)<today()?{cls:'st-late',icon:'late',label:'문제발생'}:day(s.start)<=today()?{cls:'st-doing',icon:'doing',label:'진행 중'}:{cls:'st-todo',icon:'todo',label:'예정'};
const outside=(s,t)=>s.start<t.start||s.end>t.end;
// 작업을 길이 그대로 옮기면 세부 계획도 같은 날수만큼 옮긴다.
function movedSteps(old,now){const by=day(now.start)-day(old.start);return by&&by===day(now.end)-day(old.end)?old.steps.map(s=>({...s,start:iso(day(s.start)+by),end:iso(day(s.end)+by)})):old.steps}
const teamTone=id=>{const i=teamsOf().findIndex(t=>t.name===id);return i<0?5:i%5};
const goalTone=id=>{const i=state.goals.findIndex(g=>g.id===id);return i<0?5:i%5};
function draw(){if(!state||!['dashboard','missions'].includes(currentView()))return;seat();const moved=syncFocus();const risky=issues().length>0;if(!risky)riskOnly=false;$('focusRisk').classList.toggle('hidden',!risky);$('focusRisk').setAttribute('aria-pressed',String(riskOnly));drawLinks(viewport,world,$('sides'),slipped(currentView()==='missions'?missionTasks().tasks:[...state.tasks,...ideas()]));if(survey||redo)return;if(fresh)startSpot();frameFocus(moved);if(moved)turnFocus();else if(focus&&!moving&&mapZ<focus.min*.999){mapZ=focus.min;draw()}}
const SIZES={'큰':1,'중간':2,'작은':3};
let fitFor='',fitScale=3,seen=new Set();
// 담당자 칸에 쉼표로 여러 사람을 적으면 함께하는 작업이 된다.
// 작업의 팀: 직접 정했으면(task.teams) 그 팀이고, 정하지 않았으면 담당자들의 팀이다.
const ownersOf=t=>(t.owner||'').split(',').map(s=>s.trim()).filter(Boolean);
const teamsOfTask=t=>{if(t.teams){const own=t.teams.filter(n=>teamsOf().some(x=>x.name===n));return own.length?own:['']}const names=ownersOf(t);return names.length?[...new Set(names.map(owner=>teamOf({owner})))]:['']};
const teamText=t=>{const list=teamsOfTask(t).filter(Boolean);return list.length>2?list[0]+' 외 '+(list.length-1)+'팀':list.join(', ')};
// 작업은 앞 작업을 여러 개 가질 수 있다. 첫 번째는 predecessor, 나머지는 also에 둔다.
const predsOf=t=>[...new Set([t.predecessor,...(t.also||[])].filter(Boolean))];
// 크기를 정하지 않은 작업은 프로젝트 전체 기간에서 차지하는 비율로 나눈다.
const autoSize=t=>{const p=state.project,share=(day(t.end)-day(t.start)+1)/Math.max(1,day(p.end)-day(p.start)+1);return share>=.2?'큰':share>=.1?'중간':'작은'};
const sizeOf=t=>SIZES[t.size]?t.size:autoSize(t);
// 보이는 작업끼리의 연결. 사이에 숨은 작업이 있으면 그 수(via)와 함께 이어 준다.
function visibleLinks(all,shown){
  const byId=new Map(all.map(t=>[t.id,t])),links=[];
  for(const t of all)if(shown.has(t.id)){const found=new Map(),queue=predsOf(t).map(id=>[id,[]]);
    while(queue.length){const [id,via]=queue.shift(),p=byId.get(id);if(!p)continue;if(shown.has(id)){if(!found.has(id)||found.get(id).length>via.length)found.set(id,via);continue}for(const q of predsOf(p))queue.push([q,[...via,id]])}
    for(const [id,via] of found)links.push({from:id,to:t.id,via})}
  const reach=(a,b,skip)=>{const queue=[a],done=new Set();while(queue.length){const now=queue.shift();for(const l of links)if(l!==skip&&l.from===now&&!done.has(l.to)){if(l.to===b)return true;done.add(l.to);queue.push(l.to)}}return false};
  return links.filter(l=>!l.via.length||!reach(l.from,l.to,l));
}
// 내 임무에서 작업 하나를 고르면 그 작업에 머문다. 작업이 화면에 꽉 차는 크기가 축소의 한계이고, 작업 밖으로는 스크롤되지 않는다.
// 한계에서 더 스크롤하면 무겁게 끌리면서, 그 방향에 있는 이전·이후 작업이 끄는 만큼 선명해졌다가 놓으면 돌아온다.
const FOCUS_PAD=34,PULL_MAX=170;
const board=viewport.closest('.board');
let focus=null,pull=0,cropTop=0,pullTimer;
const focusRoom=()=>flat()?viewport.clientWidth-FLAT.side:stacked()?globalThis.innerHeight-(document.querySelector('header').offsetHeight||57)-(board.querySelector('.toolbar').offsetHeight||45)-64:viewport.clientHeight||600;
function syncFocus(){
  const t=onBoard()&&detail?.kind==='tasks'?taskAt(detail.id):null;
  if(!t){if(!focus)return false;left={id:focus.id,z:homeZ()};focus=null;return true}
  const changed=focus?.id!==t.id;if(changed)focus={id:t.id,back:focus?focus.back:mapZ,min:1};return changed;
}
let left=null,fresh=false,redo=false;const homeZ=()=>plan?plan.levels[1]:1;
function startSpot(){fresh=false;if(focus||!plan||stacked())return;const v=(Math.max(plan.lo,Math.min(plan.tasks.size?Math.max(...[...plan.tasks.values()].map(c=>c.e+1)):plan.lo,today()+.5))-plan.lo)*fitScale;viewport.scrollLeft=flat()?plan.x0+v*mapZ-viewport.clientWidth*.62:0;if(!flat())viewport.scrollTop=plan.y0+v*mapZ-viewport.clientHeight*.45}
const nearTask=c=>{if(!c||!stacked())return;const y=viewport.getBoundingClientRect().top+plan.y0+((c.s+c.e+1)/2-plan.lo)*fitScale*mapZ-cropTop;if(y>innerHeight-160)globalThis.scrollBy(0,y-innerHeight*.55)};
function focusRange(){if(flat())return flatRange();const t=slipOne(taskAt(focus.id)),top=TOP+(day(t.start)-origin)*scale-FOCUS_PAD,bottom=TOP+(lastDay(t)+1-origin)*scale+FOCUS_PAD,h=focusRoom();return bottom-top<=h+1?{top,bottom,lo:Math.max(0,(top+bottom-h)/2),hi:Math.max(0,(top+bottom-h)/2)}:{top,bottom,lo:Math.max(0,top),hi:bottom-h}}
function holdFocus(){if(flat())return flatHold();if(!focus||stacked()||moving)return;const vp=viewport,{lo,hi}=focusRange(),y=Math.max(lo,Math.min(hi,vp.scrollTop));if(Math.abs(y-vp.scrollTop)>1)vp.scrollTop=y}
// 그린 뒤에 보이는 범위와 앞뒤 작업 안내를 맞춘다. 휴대폰은 화면 전체가 스크롤되므로 고른 작업만 남기고 잘라 보여 준다.
function frameFocus(moved){
  if(survey||!plan)return;
  const vp=viewport,phone=stacked(),t=focus&&slipOne(taskAt(focus.id));
  if(moved)setPull(0);board.classList.toggle('focused',!!t);if(t)focus.min=Math.max(1,Math.min(150,(focusRoom()-FOCUS_PAD*2)/(lastDay(t)-day(t.start)+1))/fitScale);
  const r=t&&focusRange();cropTop=t&&phone?r.top:0;vp.style.height=cropTop?r.bottom-r.top+'px':'';world.style.marginTop=cropTop?-cropTop+'px':'';
  if(t){$('zoomOut').disabled=mapZ<=focus.min*1.001;$('zoomIn').disabled=mapZ>=zMax()*.999}$('today').disabled=!!t&&(today()<day(t.start)||today()>lastDay(t));
  for(const id of ['peekBefore','peekAfter'])$(id).classList.toggle('hidden',!t);
  if(!t)return;
  $('peekBefore').style.top=vp.offsetTop+'px';$('peekAfter').style.top=flat()?vp.offsetTop+'px':'';
  const whole=currentView()==='dashboard',{tasks,near}=whole?{tasks:state.tasks,near:[]}:missionTasks(),shown=[...tasks,...near].filter(x=>x.id!==t.id),before=shown.filter(x=>predsOf(t).includes(x.id)).sort((a,b)=>b.end.localeCompare(a.end)),after=shown.filter(x=>predsOf(x).includes(t.id)).sort((a,b)=>a.start.localeCompare(b.start));
  const fill=(id,name,list,linked,none)=>{const row=el('div','peek-row');for(const x of list.slice(0,4)){const v=look(x),b=el('button','peek-card '+v.cls);b.append(el('span','meta',linked(x)?name==='이전 작업'?'이 작업 바로 앞':'이 작업 다음':name),marked('b','',v.icon,x.title),el('span','meta',(x.owner||'담당 미정')+' · '+span(slipOne(x))));b.onclick=()=>{openDetail('tasks',x.id);if(stacked())showFocus()};row.append(b)}if(!list.length)row.append(el('p','muted',none));$(id).replaceChildren(row)};
  fill('peekBefore','이전 작업',before,x=>predsOf(t).includes(x.id),'이어진 앞 작업이 없습니다.');fill('peekAfter','이후 작업',after,x=>predsOf(x).includes(t.id),'이어진 다음 작업이 없습니다.');
  if(phone)scrollPeeks();else if(!moved)holdFocus();
}
function peek(id,strength){const n=$(id),s=Math.max(0,Math.min(1,strength));n.style.opacity=s;n.style.filter=s<1?`blur(${((1-s)*3).toFixed(2)}px)`:'';n.classList.toggle('ready',s>.55)}
function setPull(v,ease=false){pull=v;clearTimeout(pullTimer);board.classList.toggle('easing',ease);$('world').style.transform=v?`translate${flat()?'X':'Y'}(${-v}px)`:'';if(stacked()&&focus)return;peek('peekBefore',-v/PULL_MAX/.8);peek('peekAfter',v/PULL_MAX/.8)}
const PULL_FULL=PULL_MAX*.8,pullOver=()=>['peekBefore','peekAfter'].some(id=>$(id).matches('.ready:hover'));
function fadePull(wait){clearTimeout(pullTimer);if(pull)pullTimer=setTimeout(()=>pullOver()?fadePull(600):setPull(0,true),wait)}
function releasePull(wait){clearTimeout(pullTimer);if(!pull)return;if(wait||!flat())return fadePull(wait||900);
  if(Math.abs(pull)<PULL_FULL*.5)return fadePull(1500);
  pullTimer=setTimeout(()=>{if(Math.abs(pull)<PULL_FULL)setPull(Math.sign(pull)*PULL_FULL,true);fadePull(3500)},160)}
// 작업 안에서는 그대로 스크롤하고, 한계를 넘는 만큼은 끌수록 무거워진다.
function scrollFocus(d){
  if(flat())return flatScroll(d);
  const vp=viewport,{lo,hi}=focusRange();
  if(pull&&Math.sign(d)!==Math.sign(pull)){const rest=pull+d;if(Math.sign(rest)===Math.sign(pull)){setPull(rest);return releasePull()}d=rest;setPull(0)}
  const want=vp.scrollTop+d,y=Math.max(lo,Math.min(hi,want)),over=want-y;vp.scrollTop=y;
  if(Math.abs(over)>.5){setPull(Math.max(-PULL_MAX,Math.min(PULL_MAX,pull+over*.36*(1-Math.abs(pull)/PULL_MAX))));releasePull()}
}
// 휴대폰: 이전 작업은 타임라인 위에, 이후 작업은 아래에 있고 화면에 들어온 만큼 선명해진다.
function scrollPeeks(){if(!focus||!stacked())return;const a=$('peekBefore').getBoundingClientRect(),b=$('peekAfter').getBoundingClientRect(),top=board.querySelector('.toolbar').getBoundingClientRect().bottom;peek('peekBefore',(a.bottom-top)/a.height);peek('peekAfter',(globalThis.innerHeight-64-b.top)/b.height)}
function showFocus(){if(focus)globalThis.scrollTo({top:globalThis.scrollY+viewport.getBoundingClientRect().top-document.querySelector('header').offsetHeight-board.querySelector('.toolbar').offsetHeight})}
// 상세 정보: 넓은 화면에서는 왼쪽 정보 구역에, 휴대폰에서는 화면 전체에 열린다. 기록은 내용(note)에 날짜와 이름을 붙여 쌓는다.
let detail=null;
const patch=(kind,id,change)=>{const next=structuredClone(state),item=next[kind].find(x=>x.id===id);if(!item)throw new Error('이미 삭제된 항목입니다.');Object.assign(item,change);return save(next)};
async function change(kind,id,values,message){try{await patch(kind,id,values);toast(message)}catch(e){toast(e.message)}}
function withRecord(note,text){const who=me(),line='['+md(iso(today()))+(who?' '+who:'')+'] '+text.trim(),all=[note,line].filter(Boolean).join('\n');if(all.length>3000)throw new Error('기록은 항목마다 3,000자까지 쌓을 수 있습니다. 수정하기에서 오래된 내용을 줄여 주세요.');return all}
// 이 작업 뒤에 이어진 작업을 끝까지 찾는다.
function followers(id){const found=[],queue=[id];while(queue.length){const now=queue.shift();for(const t of state.tasks)if(predsOf(t).includes(now)&&!found.includes(t)){found.push(t);queue.push(t.id)}}return found}
function openDetail(kind,id){if(!['dashboard','missions'].includes(currentView()))return go('dashboard').then(()=>openDetail(kind,id));detail={kind,id};held=hovered=null;renderDetail();draw();$('detail').scrollTop=0;const host=$(currentView()==='missions'?'missionInfo':'dashInfo');if(!stacked())host.scrollTop=0;$('detail').querySelector('button')?.focus({preventScroll:true});if(stacked()&&(kind==='tasks'||currentView()==='missions'))globalThis.scrollTo?.(0,0)}
function closeDetail(){if(!detail)return;const at=focus?.id;detail=null;planDraft=null;renderDetail();draw()}
// 세부 계획 세우기. 쓰던 내용은 다른 팀원의 저장으로 화면을 다시 그려도 남긴다.
let planDraft=null;
// 세부 작업의 앞뒤(after): 앞 세부 작업의 id 목록. 없는 단계를 가리키거나 돌고 도는 연결은 저장하지 않는다.
function checkStepLinks(steps){
  const byId=new Map(steps.map(s=>[s.id,s]));if(byId.size!==steps.length)throw new Error('중복된 세부 작업입니다.');
  for(const s of steps)if(s.after!==undefined&&(!Array.isArray(s.after)||s.after.length>50||s.after.some(id=>!byId.has(id))))throw new Error('세부 작업의 연결이 올바르지 않습니다.');
  const done=new Set(),walk=(id,path)=>{if(path.has(id))throw new Error('세부 작업이 서로 돌고 도는 순서로 이어집니다.');if(done.has(id))return;path.add(id);for(const p of byId.get(id).after||[])walk(p,path);path.delete(id);done.add(id)};for(const s of steps)walk(s.id,new Set())}
function dropLostLinks(steps){const ids=new Set(steps.map(s=>s.id));return steps.map(s=>{if(!s.after)return s;const {after,...rest}=s,left=after.filter(id=>ids.has(id));return left.length?{...rest,after:left}:rest})}
const savePlan=(id,edit)=>{const t=state.tasks.find(t=>t.id===id);if(!t)throw new Error('이미 삭제된 항목입니다.');return patch('tasks',id,{steps:dropLostLinks(edit(structuredClone(t.steps||[])))})};
function planSection(t){
  const steps=stepsOf(t),box=el('section');box.id='plan';box.append(el('h2','','세부 계획'+(steps.length?' · '+steps.length+'개 중 '+steps.filter(s=>s.done).length+'개 완료':'')));
  if(planDraft?.task!==t.id){const last=steps.at(-1),next=last?iso(Math.min(day(last.end)+1,day(t.end))):t.start;planDraft={task:t.id,id:null,title:'',start:next<t.start?t.start:next,end:next<t.start?t.start:next}}
  const d=planDraft,run=async(edit,message)=>{try{await savePlan(t.id,edit);toast(message)}catch(e){toast(e.message)}};
  for(const s of steps){
    const row=el('div','plan-row'+(d.id===s.id?' editing':'')),tick=el('input'),name=el('button','link'),del=el('button','link danger-link','삭제');tick.type='checkbox';tick.checked=s.done;tick.setAttribute('aria-label',s.title+' 완료');
    tick.onchange=()=>run(all=>all.map(x=>x.id===s.id?{...x,done:tick.checked}:x),tick.checked?'단계를 완료했습니다.':'다시 진행 중으로 바꿨습니다.');
    name.append(el('b',s.done?'struck':'',s.title),el('span','muted',span(s)+(outside(s,t)?' · 작업 기간 밖':!s.done&&day(s.end)<today()?' · 문제발생':'')));name.title='눌러서 고치기';
    name.onclick=()=>{planDraft={task:t.id,id:s.id,title:s.title,start:s.start,end:s.end};renderDetail();$('planTitle').focus()};
    del.setAttribute('aria-label',s.title+' 삭제');del.onclick=async()=>{if(!await sure('‘'+s.title+'’ 단계를 삭제할까요?'))return;if(d.id===s.id)planDraft=null;run(all=>all.filter(x=>x.id!==s.id),'단계를 삭제했습니다.')};
    row.append(tick,name,del);box.append(row);
  }
  if(!steps.length)box.append(el('p','muted','이 작업을 어떤 순서로 할지 나눠 적으면 ‘내 임무’의 작업 칸 안에 타임라인으로 보입니다.'));
  const form=el('form','plan-form'),input=(id,label,type,key)=>{const l=el('label','',label),i=el('input');i.id=id;i.type=type;i.value=d[key];i.required=true;i.oninput=()=>{d[key]=i.value;if(key==='start'&&d.end<d.start){d.end=d.start;end.children[0].value=d.end}};if(type==='date'){i.min=t.start;i.max=t.end}else{i.maxLength=200;i.autocomplete='off';i.placeholder='예: 촬영 장소 확인'}l.append(i);return l};
  const title=input('planTitle',d.id?'단계 고치기':'새 단계','text','title'),start=input('planStart','시작','date','start'),end=input('planEnd','끝','date','end'),add=el('button','primary',d.id?'고친 내용 저장':'단계 추가');add.type='submit';
  const foot=el('div','row');foot.append(add);if(d.id){const no=el('button','','취소');no.type='button';no.onclick=()=>{planDraft=null;renderDetail()};foot.append(no)}
  form.append(title,start,end,foot);
  form.onsubmit=async e=>{e.preventDefault();const name=d.title.trim();if(!name)return toast('단계 이름을 적어 주세요.');if(d.start<t.start||d.end>t.end)return toast('작업 기간('+span(t)+') 안의 날짜를 골라 주세요.');if(d.end<d.start)return toast('끝나는 날은 시작일 이후여야 합니다.');
    add.disabled=true;planDraft=null;const value={title:name,start:d.start,end:d.end};
    try{await savePlan(t.id,all=>d.id?all.map(x=>x.id===d.id?{...x,...value}:x):[...all,{id:crypto.randomUUID(),...value,done:false}]);toast(d.id?'단계를 고쳤습니다.':'단계를 추가했습니다.');$('planTitle')?.focus({preventScroll:true})}
    catch(err){planDraft=d;renderDetail();toast(err.message)}};
  box.append(form);return box;
}
function noteBox(text){const box=el('div','record');for(const part of text.split(/(https:\/\/discord\.com\/\S+)/)){if(/^https:\/\/discord\.com\//.test(part)){const a=el('a','','Discord 대화 보기');a.href=part;a.target='_blank';a.rel='noopener';box.append(a)}else if(part)box.append(document.createTextNode(part))}return box}
function renderDetail(){
  const box=$('detail'),view=currentView();if(!box)return;
  const item=detail&&state&&['dashboard','missions'].includes(view)&&state[detail.kind].find(x=>x.id===detail.id);
  if(!item)detail=null;
  const host=$(view==='missions'?'missionInfo':'dashInfo');for(const id of ['dashInfo','missionInfo']){$(id).classList.toggle('has-detail',!!item&&$(id)===host);$(id).classList.toggle('has-task',!!item&&detail.kind==='tasks'&&$(id)===host)}
  box.classList.toggle('hidden',!item);if(!item)return box.replaceChildren();
  // 다른 팀원의 저장으로 다시 그려도 쓰던 기록은 남긴다.
  const typing=$('recordText'),draft=typing&&box.dataset.item===item.id?typing.value:'',focused=typing&&document.activeElement===typing,planFocus=['planTitle','planStart','planEnd'].find(id=>document.activeElement&&document.activeElement===$(id));box.dataset.item=item.id;
  if(box.parentNode!==host)host.append(box);
  const {kind,id}=detail,back=el('button','link',view==='missions'?'← 전체 정보로':'← 닫기');back.onclick=closeDetail;back.style.justifySelf='start';
  const head=el('div'),facts=el('dl','facts'),fact=(name,...value)=>{const d=el('div'),dd=el('dd');dd.append(...value);d.append(el('dt','',name),dd);facts.append(d)};
  const jump=(k,x)=>{const b=el('button','link',x.title);b.onclick=()=>openDetail(k,x.id);return b},section=(name,...nodes)=>{const s=el('section');s.append(el('h2','',name),...nodes);return s};
  const parts=[back,head,facts];
  // 휴대폰의 내 임무는 위에 작업 정보, 아래에 이 작업만 또렷한 타임라인이 이어진다.
  if(kind==='tasks'){const bar=el('div','between'),down=el('button','back only-phone','이 작업의 타임라인 ↓');down.onclick=showFocus;bar.append(back,down);parts[0]=bar}
  if(kind==='tasks'){
    const v=look(item),preds=state.tasks.filter(t=>predsOf(item).includes(t.id)),next=state.tasks.filter(t=>predsOf(t).includes(id)),goal=state.goals.find(g=>g.id===item.goal);
    head.append(marked('span','badge '+v.cls,v.icon,v.label),el('h1','',item.title));
    fact('담당자',item.owner||'담당 미정',...unlinkedNote(item));fact('기간',span(item)+' ('+(day(item.end)-day(item.start)+1)+'일)');
    fact(teamsOfTask(item).length>1?'함께하는 팀':'담당 팀',teamPicks(item));facts.lastChild.className='wide-fact';if(item.status==='완료'&&item.doneAt){const over=doneDay(item)-day(item.end);fact('끝낸 날',md(item.doneAt)+(over>0?' (계획보다 '+over+'일 늦음)':''))}fact('크기',sizeOf(item)+' 작업'+(SIZES[item.size]?'':' (기간으로 자동)'));fact('앞 작업',...(preds.length?preds.map(t=>jump('tasks',t)):['없음']));fact('다음 작업',...(next.length?next.map(t=>jump('tasks',t)):['없음']));if(goal)fact('목표',jump('goals',goal));
    const seg=el('div','segments');for(const name of Object.keys(colors)){const b=el('button','',named(name));b.dataset.status=name;b.setAttribute('aria-pressed',item.status===name?'true':'false');b.onclick=()=>item.status===name||change('tasks',id,{status:name},'상태를 ‘'+named(name)+'’(으)로 바꿨습니다.');seg.append(b)}
    parts.push(section('상태',seg),planSection(item));
    const after=item.status==='완료'?[]:followers(id);
    if(after.length){const list=el('div');for(const t of after){const b=el('button','line');b.append(el('span','',t.title),el('span','muted',(t.owner||'담당 미정')+' · '+span(t)));b.onclick=()=>openDetail('tasks',t.id);list.append(b)}parts.push(section((isLate(item)?(today()-day(item.end))+'일 지났습니다. ':'')+'늦어지면 함께 밀릴 수 있는 일 '+after.length+'개',list))}
  }else if(kind==='goals'){
    const mine=state.tasks.filter(t=>t.goal===id),done=mine.filter(t=>t.status==='완료').length;
    head.append(marked('span','badge '+(item.done?'st-done':'st-doing'),item.done?'done':'goal',item.done?'완성':'목표'),el('h1','',item.title));fact('마감',item.due);fact('진행',mine.length+'개 중 '+done+'개 완료');
    const list=el('div');for(const t of mine){const b=el('button','line');b.append(marked('span','',look(t).icon,t.title),el('span','muted',(t.owner||'담당 미정')+' · '+span(t)));b.onclick=()=>openDetail('tasks',t.id);list.append(b)}if(!mine.length)list.append(el('p','muted','이 목표에 연결된 작업이 없습니다.'));
    parts.push(section('연결된 작업',list));const b=el('button','',item.done?'다시 진행 중으로':'목표 완성으로 표시');b.onclick=()=>change('goals',id,{done:!item.done},item.done?'다시 진행 중으로 바꿨습니다.':'목표를 완성으로 표시했습니다.');parts.push(b);
  }else{
    head.append(marked('span','badge '+(item.done?'st-done':'st-dec'),item.done?'done':'dec',item.done?'결정 완료':'결정 대기'),el('h1','',item.title));fact('기한',item.due);fact('남은 날',item.done?'—':day(item.due)<today()?(today()-day(item.due))+'일 지남':day(item.due)===today()?'오늘까지':(day(item.due)-today())+'일');
  }
  const deciding=kind==='decisions'&&!item.done,input=el('textarea');input.id='recordText';input.value=draft;input.placeholder=deciding?'예: 실내에서 촬영한다. 날씨가 춥기 때문':'예: 후보 두 곡으로 좁혔음';
  const label=el('label','',deciding?'무엇으로 정했나요?':'기록 남기기');label.append(input);
  const add=el('button',deciding?'primary':'',deciding?'결정 완료':'기록 추가');
  add.onclick=async()=>{const text=input.value.trim();if(!text){toast(deciding?'정한 내용을 적어 주세요.':'기록할 내용을 적어 주세요.');return}add.disabled=true;
    try{const values={note:withRecord(item.note,(deciding?'결정: ':'')+text)};if(deciding)values.done=true;input.value='';try{await patch(kind,id,values)}catch(e){const now=$('recordText');if(now)now.value=text;throw e}toast(deciding?'결정을 기록했습니다.':'기록을 남겼습니다.')}catch(e){toast(e.message)}finally{add.disabled=false}};
  parts.push(section(kind==='decisions'?'배경과 결정 기록':'내용과 기록',item.note?noteBox(item.note):el('p','muted','아직 기록이 없습니다.'),label,add));add.style.marginTop='8px';
  const edit=el('button','','수정하기');edit.onclick=()=>openEditor(kind,id);const foot=el('div','row');foot.append(edit);parts.push(foot);
  box.replaceChildren(...parts);if(focused)input.focus({preventScroll:true});else if(planFocus)$(planFocus)?.focus({preventScroll:true});
}
// 타임라인 왼쪽 정보: 목표 진행, 먼저 확인할 것, 지금 하는 일
function renderInfo(){
  const pending=state.decisions.filter(d=>!d.done).sort((a,b)=>a.due.localeCompare(b.due)),late=issues().sort((a,b)=>a.end.localeCompare(b.end));
  $('alerts').replaceChildren();
  const alert=(cls,kind,title,line,open)=>{const b=el('button','alert '+cls);b.append(marked('b','',kind,title),...line.filter(Boolean).map(s=>el('span','',s)));b.onclick=open;$('alerts').append(b)};
  for(const t of late.slice(0,3)){const v=look(t),after=followers(t.id).filter(x=>x.status!=='완료');alert(v.cls,v.icon,t.title,[(t.owner||'담당 미정')+' · '+md(t.end)+'까지'+(isLate(t)?' ('+(today()-day(t.end))+'일 지남)':''),after.length&&'함께 밀릴 수 있는 일: '+after.slice(0,2).map(x=>x.title).join(', ')+(after.length>2?' 외 '+(after.length-2)+'개':'')],()=>{focusTask(t.id);openDetail('tasks',t.id)})}
  for(const d of pending.slice(0,3))alert('st-dec','dec',d.title,[md(d.due)+'까지 결정'+(day(d.due)<today()?' ('+(today()-day(d.due))+'일 지남)':'')],()=>openDetail('decisions',d.id));
  if(!late.length&&!pending.length)$('alerts').append(el('p','muted','늦은 일과 결정할 것이 없습니다.'));
  const doing=state.tasks.filter(t=>t.status==='진행 중'&&!isLate(t)).sort((a,b)=>a.end.localeCompare(b.end));$('doingList').replaceChildren();
  for(const t of doing.slice(0,6)){const b=el('button','line');b.append(el('span','',t.title),el('span','muted',(t.owner||'담당 미정')+' · '+md(t.end)+'까지'));b.onclick=()=>{focusTask(t.id);openDetail('tasks',t.id)};$('doingList').append(b)}
  if(!doing.length)$('doingList').append(el('p','muted','진행 중인 작업이 없습니다.'));
  $('todayChip').textContent='오늘 '+md(iso(today()));
}
// 작업 상세의 팀 단추. 누르면 바로 저장하고, 여러 팀을 고르면 함께하는 작업이 된다.
function teamPicks(t){
  const box=el('div','picks'),now=teamsOfTask(t).filter(Boolean);
  for(const {name} of teamsOf()){const on=now.includes(name),b=el('button','pick'+(on?' on':''),name);b.setAttribute('aria-pressed',String(on));b.onclick=()=>change('tasks',t.id,{teams:on?now.filter(n=>n!==name):[...now,name]},on?name+'을(를) 이 작업에서 뺐습니다.':name+'에 맡겼습니다.');box.append(b)}
  const more=el('button','pick',teamsOf().length?'+ 새 팀':'+ 팀 만들기');more.onclick=openTeams;box.append(more);return box;
}
// 완료 표시를 나중에 눌렀을 때 실제로 끝낸 날로 고칠 수 있게 한다.
function doneField(item){const f=field('doneAt','끝낸 날 (실제로 끝난 날)',item.doneAt||'','date');f.children[0].required=false;return f}
// 작업 편집 창의 팀 고르기. 새 팀 이름을 적으면 저장할 때 만들어 이 작업에 맡긴다.
function teamField(item){
  const box=el('fieldset','team-field'),row=el('div','picks'),now=teamsOfTask(item).filter(Boolean);box.append(el('legend','','담당 팀 (여러 팀을 고르면 함께하는 작업)'));
  for(const {name} of teamsOf()){const l=el('label','pick'),i=el('input');i.type='checkbox';i.name='teams';i.value=name;i.checked=now.includes(name);l.append(i,name);row.append(l)}
  const fresh=el('input');fresh.name='newTeam';fresh.maxLength=50;fresh.placeholder='+ 새 팀 이름';fresh.autocomplete='off';fresh.setAttribute('aria-label','새 팀 이름');row.append(fresh);box.append(row);return box;
}
// 손대지 않았으면 직접 정한 것으로 적지 않아서, 담당자를 바꿀 때 팀도 따라 바뀐다.
function pickedTeams(next,old,picked,fresh){
  fresh=(fresh||'').trim();const teams=next.project.teams||[];if(fresh&&!teams.some(t=>t.name===fresh))next.project.teams=addTeam(teams,fresh);
  const list=[...new Set([...picked,fresh].filter(Boolean))],was=old?teamsOfTask(old).filter(Boolean):[];
  return list.length===was.length&&list.every(n=>was.includes(n))?old?.teams:list;
}
function alsoField(id,item){const box=el('details','also'),others=state.tasks.filter(t=>t.id!==id);box.append(el('summary','','함께 끝나야 하는 앞 작업 더 고르기'+(item.also?.length?' ('+item.also.length+'개)':'')));for(const t of others){const l=el('label'),i=el('input');i.type='checkbox';i.name='also';i.value=t.id;i.checked=!!item.also?.includes(t.id);l.append(i,t.title);box.append(l)}if(!others.length)box.append(el('p','muted','아직 다른 작업이 없습니다.'));return box}
function field(name,title,value,type='text',options=[]){const label=el('label','',title);let input;if(type==='textarea')input=el('textarea');else if(type==='select'){input=el('select');for(const [v,t]of options){const o=el('option','',t);o.value=v;input.append(o)}}else{input=el('input');input.type=type}input.name=name;input.value=value??'';if(name==='title')input.required=true;if(type==='date')input.required=true;if(type==='checkbox')input.checked=!!value;label.append(input);return label}
function openEditor(kind,id){if(!state)return;const item=kind==='project'?state.project:state[kind].find(x=>x.id===id)||{};editing={kind,id};$('listing').close();$('error').textContent='';$('formTitle').textContent={project:'프로젝트 편집',goals:'목표',tasks:'작업',decisions:'결정 요청'}[kind]+(kind==='project'?'':id?' 편집':' 추가');const f=$('fields');f.replaceChildren();f.append(field('title','제목',item.title));if(kind==='project'){f.append(field('purpose','목적',item.purpose,'textarea'),field('success','성공 조건',item.success,'textarea'))}if(kind==='project'||kind==='tasks'){f.append(field('start','시작일',item.start||iso(today()),'date'),field('end','종료일',item.end||iso(today()+3),'date'))}else f.append(field('due','기한',item.due||iso(today()+7),'date'),field('done','완료 / 결정 완료',item.done,'checkbox'));
if(kind==='tasks'){const owner=field('owner','담당자 (함께하면 쉼표로 여러 명)',id?item.owner:role()==='owner'?'':me());if(cloudMode)owner.children[0].setAttribute('list','teamNames');f.append(owner,teamField(item),field('status','상태',item.status||'예정','select',Object.keys(colors).map(v=>[v,named(v)])),...(item.status==='완료'?[doneField(item)]:[]),field('predecessor','선행 작업 (완료 후 시작)',item.predecessor,'select',[['','없음'],...state.tasks.filter(t=>t.id!==id).map(t=>[t.id,t.title])]),alsoField(id,item),field('size','크기 (이름이 뚜렷해지는 순서)',item.size||'','select',[['','자동 (기간으로 정함)'],['큰','큰 작업 · 항상 뚜렷하게'],['중간','중간 작업 · 중간부터 뚜렷하게'],['작은','작은 작업 · 세부에서 뚜렷하게']]),field('goal','목표',item.goal,'select',[['','없음'],...state.goals.map(g=>[g.id,g.title])]));const pred=state.tasks.find(t=>t.id===item.predecessor);if(pred)f.append(el('p','detail-info','선행 작업 종료: '+pred.end+' · '+pred.title))}if(kind!=='project')f.append(field('note',kind==='decisions'?'배경·선택지·관련 의견':'내용·진행 상황',item.note,'textarea'));$('remove').classList.toggle('hidden',!id||kind==='project');$('editor').showModal()}
$('form').onsubmit=async e=>{e.preventDefault();const next=structuredClone(state),data=Object.fromEntries(new FormData(e.target));for(const name of ['done'])if(e.target.elements[name])data[name]=e.target.elements[name].checked;const {kind,id}=editing;if(kind==='tasks')data.also=new FormData(e.target).getAll('also').filter(x=>x!==data.predecessor);const freshTeam=data.newTeam;delete data.newTeam;delete data.teams;if(data.doneAt==='')data.doneAt=undefined;if(kind==='tasks')try{const list=pickedTeams(next,state.tasks.find(t=>t.id===id),new FormData(e.target).getAll('teams'),freshTeam);if(list)data.teams=list}catch(err){return $('error').textContent=err.message}if(kind==='project')next.project={...next.project,...data};else{data.id=id||crypto.randomUUID();const i=next[kind].findIndex(x=>x.id===id);if(i<0)next[kind].push(data);else{const old=next[kind][i];next[kind][i]={...old,...data};if(old.steps?.length)next[kind][i].steps=movedSteps(old,data)}}try{const pushed=kind==='tasks'&&id?pushEdited(next,id):0;await save(next);$('editor').close();toast('저장했습니다.'+(pushed?' 이어진 일 '+pushed+'개도 함께 옮겼습니다.':''))}catch(err){$('error').textContent=err.message}};
$('remove').onclick=async()=>{const {kind,id}=editing;if(!await sure('이 항목을 삭제할까요? 연결된 목표·선행 작업 참조도 해제됩니다.'))return;const next=structuredClone(state);next[kind]=next[kind].filter(x=>x.id!==id);for(const t of next.tasks){if(kind==='goals'&&t.goal===id)t.goal='';if(kind==='tasks'){if(t.predecessor===id)t.predecessor='';if(t.also)t.also=t.also.filter(x=>x!==id)}}try{await save(next);$('editor').close()}catch(e){$('error').textContent=e.message}};
function listing(title,items,kind){$('listTitle').textContent=title;$('listItems').replaceChildren();for(const t of items){const row=el('div','list-item');const b=el('button','',(t.done?'완료 · ':'')+t.title+' · '+(t.due||t.end));b.onclick=()=>{$('listing').close();if(kind==='tasks')focusTask(t.id);openDetail(kind,t.id)};row.append(b);$('listItems').append(row)}if(!items.length)$('listItems').append(el('p','muted','해당 항목이 없습니다.'));$('listing').showModal()}
// 넓은 화면은 타임라인 안에서, 휴대폰은 화면 전체가 스크롤된다.
const activeTimeline=()=>viewport;
const topOffset=vp=>vp.getBoundingClientRect().top-(document.querySelector('header').offsetHeight+50);
function showDay(d,share=.35){if(flat()){viewport.scrollLeft=(d-origin)*scale-viewport.clientWidth*share;return}const vp=activeTimeline(),y=TOP+(d-origin)*scale;if(stacked())globalThis.scrollTo({top:Math.max(0,globalThis.scrollY+topOffset(vp)+y-cropTop-globalThis.innerHeight*share/2)});else vp.scrollTop=Math.max(0,y-vp.clientHeight*share)}
$('legend').replaceChildren(...[['st-done','done','완료'],['st-late','late','문제발생'],['st-doing','doing','진행 중'],['st-todo','todo','예정'],['st-idea','idea','제안']].map(([cls,kind,text])=>marked('span','badge '+cls,kind,text)),...$('legend').children);
$('focusRisk').onclick=()=>{riskOnly=!riskOnly;draw()};
[...$('levels').children].forEach((b,i)=>b.onclick=()=>state&&setLevel(i+1));const leaveFocus=()=>{const id=focus?.id;closeDetail();if(stacked()){board.scrollIntoView();nearTask(plan?.tasks.get(id))}};$('leaveFocus').onclick=leaveFocus;viewport.addEventListener('click',e=>{if(focus&&!e.target.closest('.t-task,.t-sheet'))leaveFocus();else if(held&&!e.target.closest('.t-task'))holdLinks(null)});$('taskInfo').onclick=()=>globalThis.scrollTo({top:0,behavior:'smooth'});$('today').onclick=()=>state&&showDay(today());
// 글쇠나 스크롤 막대로 움직여도 고른 작업을 벗어나지 않는다. 손가락으로 끄는 태블릿은 직접 받아 처리한다.
viewport.addEventListener('scroll',holdFocus);
{let y=null;const vp=viewport;vp.addEventListener('touchstart',e=>{y=e.touches.length===1?e.touches[0][flat()?'clientX':'clientY']:null},{passive:true});vp.addEventListener('touchmove',e=>{if(y===null||!focus||stacked())return;e.preventDefault();scrollFocus(y-e.touches[0][flat()?'clientX':'clientY']);y=e.touches[0][flat()?'clientX':'clientY']},{passive:false});vp.addEventListener('touchend',()=>{y=null;releasePull()})}
for(const id of ['peekBefore','peekAfter']){$(id).onpointerenter=()=>{if(!flat())clearTimeout(pullTimer)};$(id).onpointerleave=()=>releasePull(flat()?1500:300);$(id).addEventListener('wheel',e=>{if(!focus||stacked()||e.ctrlKey)return;e.preventDefault();if(!moving)scrollFocus((flat()&&Math.abs(e.deltaX)>Math.abs(e.deltaY)?e.deltaX:e.deltaY)*(e.deltaMode===1?16:1))},{passive:false})}
if(typeof globalThis.addEventListener==='function'){globalThis.addEventListener('scroll',()=>{scrollPeeks();placeNames()},{passive:true});let width=globalThis.innerWidth;globalThis.addEventListener('resize',()=>{measureHead();if(width!==globalThis.innerWidth||focus&&!stacked()){width=globalThis.innerWidth;draw()}});globalThis.addEventListener('keydown',e=>{if(e.key==='Escape'&&detail&&!document.querySelector('dialog[open]'))closeDetail()})}
function measureHead(){document.documentElement?.style.setProperty('--head',document.querySelector('header').offsetHeight+'px')}
// 휴대폰은 화면 전체가 스크롤되므로, 팀 이름이 위에 붙은 도구 줄 바로 아래에 머물게 직접 맞춘다.
function placeNames(){const bar=document.querySelector('#dashboardView .toolbar');if(!world.querySelector?.('.band-name')||!bar?.getBoundingClientRect)return;world.style.setProperty('--names',4+(stacked()?Math.max(0,Math.round(bar.getBoundingClientRect().bottom-viewport.getBoundingClientRect().top)):0)+'px')}
$('editProject').onclick=()=>openEditor('project');$('addGoal').onclick=()=>openEditor('goals');$('addTask').onclick=()=>openEditor('tasks');$('addDecision').onclick=()=>openEditor('decisions');$('cancel').onclick=()=>$('editor').close();$('closeList').onclick=()=>$('listing').close();$('openDecisions').onclick=$('homeDecisions').onclick=()=>listing('결정 요청',[...state.decisions].sort((a,b)=>a.done-b.done||a.due.localeCompare(b.due)),'decisions');$('showIssues').onclick=$('homeIssues').onclick=()=>listing('문제발생 작업',issues(),'tasks');$('reload').onclick=load;
$('export').onclick=()=>{if(!state){toast('먼저 프로젝트를 불러와 주세요.');return}if(!localMode&&!cloudMode){location.href=new URL('projects/'+encodeURIComponent(projectId)+'/export',api).href;return}const url=URL.createObjectURL(new Blob([JSON.stringify(state,null,2)],{type:'application/json'})),link=el('a');link.href=url;link.download='project-backup.json';document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000)};$('import').onclick=()=>$('file').click();$('file').onchange=async e=>{const f=e.target.files[0];if(!f)return;try{if(f.size>2_000_000)throw new Error('2MB 이하의 백업 파일을 선택하세요.');const next=JSON.parse(await f.text());if(!await sure('현재 내용을 백업 파일의 내용으로 교체할까요? 필요하면 먼저 백업 저장을 누르세요.'))return;await save(next);toast('백업을 불러왔습니다.')}catch(err){toast(err.message)}finally{e.target.value=''}};
if(localMode){$('storageNote').textContent='브라우저에 저장 · 백업 파일로 코랩에 옮기기';}
// 앱 틀: 내 프로젝트 목록 → 프로젝트별 처음 시작 창 → 하위 창(타임라인·개인별 임무).
// 팀 채팅은 앱 밖 Discord에서 한다. 로그인이 없는 방식에서는 '내 계정'에서 이름을 직접 정한다.
let projects=[],projectId=null;
const VIEWS={login:'loginView',projects:'projectsView',home:'homeView',dashboard:'dashboardView',missions:'missionView'},meKey='pm-system-me:'+location.pathname;
function parseHash(){const [a,b]=(location.hash||'').replace('#','').split('/');if(a==='join'&&b)return {pid:null,view:'projects',invite:decodeURIComponent(b)};if(!a||a==='projects')return {pid:null,view:'projects'};return {pid:decodeURIComponent(a),view:b&&!['projects','login'].includes(b)&&Object.hasOwn(VIEWS,b)?b:'home'}}
function currentView(){return parseHash().view}
let currentShown='';
function showView(v){if(v!==currentShown)$('projectDialog').close();currentShown=v;for(const [name,id] of Object.entries(VIEWS))$(id).classList.toggle('hidden',name!==v);$('headChips').classList.toggle('hidden',v==='projects'||v==='login'||!state);document.querySelector('header').classList.toggle('hidden',v==='login');document.body.classList.toggle('in-project',v!=='projects'&&v!=='login');$('projectTabs').classList.toggle('hidden',v==='projects'||v==='login');$('account').classList.toggle('hidden',v!=='projects');$('chatLink').classList.toggle('hidden',cloudMode);$('crumb').textContent=v==='projects'||!state?'':state.project.title;for(const t of document.querySelectorAll('.tab'))t.setAttribute('aria-current',t.dataset.view===v?'page':'false');if(v==='login')return;if(v==='projects')renderProjects();else if(!state)return;else{renderDetail();if(v==='home'||v==='leader')renderHome();else{if(v==='missions')renderMissions();draw();const place=projectId+'/'+v;if(placed!==place&&!stacked())showDay(today(),.62);placed=place}}measureHead()}
let placed='';
function go(v,pid=projectId){detail=null;location.hash=v==='projects'?'projects':encodeURIComponent(pid)+'/'+v;return route()}
async function route(){if(cloudMode&&!cloud.signedIn){projectId=null;state=undefined;return showView('login')}const {pid,view,invite}=parseHash();if(invite)return acceptInvite(invite);if(!pid){projectId=null;state=undefined;clearTimeout(inboxTimer);showView('projects');return refreshProjects()}
if(pid!==projectId||!state){projectId=pid;state=undefined;detail=null;placed='';chosenMember=null;hovered=null;riskOnly=false;inbox=null;seenProposed=null;team=null;renderTeam();renderInbox();try{state=await request(statePath());render();loadInbox();loadTeam()}catch(e){toast(e.message);location.hash='projects';projectId=null;showView('projects');return refreshProjects()}}showView(view);if(stacked()&&typeof globalThis.scrollTo==='function')globalThis.scrollTo(0,0)}
for(const t of document.querySelectorAll('.tab'))t.onclick=()=>go(t.dataset.view);
$('brand').onclick=()=>go('projects');$('goDashboard').onclick=()=>go('dashboard');$('goLeader').onclick=()=>go('leader');$('goMissions').onclick=()=>go('missions');
if(typeof globalThis.addEventListener==='function')globalThis.addEventListener('hashchange',()=>route());
function stat(n,label){const s=el('span');s.append(el('strong','',String(n)),label);return s}
function me(pid=projectId){if(cloudMode)return cloud.nameIn(pid);try{return (localStorage.getItem(meKey)||'').trim()}catch(_){return ''}}
const lateTasks=s=>s.tasks.filter(t=>t.status==='차단'||(t.status!=='완료'&&day(t.end)<today()));
// 내 프로젝트 목록: 프로젝트마다 기간, 내 임무, 결정 대기를 보여 주고 누르면 그 프로젝트의 처음 시작 창으로 간다.
async function refreshProjects(){try{projects=await request('projects');renderProjects()}catch(e){toast(e.message);$('projectList').replaceChildren(el('p','error',e.message))}}
function renderProjects(){const who=me();const names=[...new Set(projects.flatMap(p=>p.state.tasks.flatMap(ownersOf)))].sort((a,b)=>a.localeCompare(b,'ko'));$('meOptions').replaceChildren(...names.map(n=>{const o=el('option');o.value=n;return o}));
const mine=p=>{const who=me(p.id);return p.state.tasks.filter(t=>who&&ownersOf(t).includes(who))};const sorted=[...projects].sort((a,b)=>(mine(b).length>0)-(mine(a).length>0));$('projectList').replaceChildren();
for(const p of sorted){const s=p.state,my=mine(p),late=new Set(lateTasks(s).map(t=>t.id)),b=el('button','entry project-card');b.append(el('span','eyebrow',s.project.start+' ~ '+s.project.end),el('b','',s.project.title),el('span','muted purpose-line',s.project.purpose));const st=el('span','entry-stats');if(who)st.append(stat(my.filter(t=>t.status!=='완료').length,'내 임무'),stat(my.filter(t=>late.has(t.id)).length,'내 문제발생'));st.append(stat(s.decisions.filter(d=>!d.done).length,'결정 대기'),stat(s.tasks.length,'전체 작업'));const count=s.tasks.filter(t=>t.status==='완료').length;
const meter=el('progress');meter.max=s.tasks.length||1;meter.value=count;meter.setAttribute('aria-label','작업 완료율');
b.append(st,meter,el('span','muted',count+' / '+s.tasks.length+' 완료'));b.onclick=()=>go('home',p.id);$('projectList').append(b)}
drawQueue();projectNote(who);
}
let filterMode=0,expanded=false;
$('finder').oninput=()=>{if($('finder').value&&filterMode===0)filterMode=3;expanded=false;drawQueue()};
$('clearFind').onclick=()=>{$('finder').value='';filterMode=0;expanded=false;drawQueue()};
function drawQueue(){
const q=($('finder').value||'').trim().toLowerCase(),all=projects.flatMap(p=>p.state.tasks.map(t=>({p,t}))).filter(({p,t})=>[p.state.project.title,t.title,t.owner].join(' ').toLowerCase().includes(q));
const modes=[['내 할 일',(t,p)=>{const who=me(p.id);return who&&ownersOf(t).includes(who)&&t.status!=='완료'}],['문제발생',t=>isLate(t)||t.status==='차단'],['오늘 마감',t=>day(t.end)===today()&&t.status!=='완료'],['전체',()=>true]];
const active=filterMode;
$('filters').replaceChildren();
modes.forEach(([title,test],i)=>{const b=el('button','back',title+'  '+all.filter(({p,t})=>test(t,p)).length);b.setAttribute('aria-pressed',active===i);b.onclick=()=>{filterMode=i;expanded=false;drawQueue();$('filters').children[i]?.focus()};$('filters').append(b)});
const rows=all.filter(({p,t})=>modes[active][1](t,p)).sort((a,b)=>(a.t.status==='완료')-(b.t.status==='완료')||a.t.end.localeCompare(b.t.end));
$('myWorkPanel').classList.remove('hidden');$('queueTitle').textContent=modes[active][0]+' · 마감일순';
const box=$('myWork');box.replaceChildren();
if(!rows.length)box.append(el('p','muted',q?'일치하는 작업이 없습니다.':active===0&&!me()?'오른쪽 위 ‘내 계정’에서 이름을 정하면 내 할 일이 보입니다.':'해당 작업이 없습니다.'));
for(const {p,t} of rows.slice(0,expanded?undefined:5)){
 const v=look(t),b=el('button','fbTask'),info=el('span'),d=day(t.end)-today();
 info.append(el('strong','',t.title),el('small','',p.state.project.title+' · '+(t.owner||'미배정')));
 b.append(marked('span','badge '+v.cls,v.icon,v.label),info,el('span',isLate(t)?'fbRed':'',t.status==='완료'?md(t.end):d<0?-d+'일 지남':d===0?'오늘':d===1?'내일':md(t.end)));
 b.onclick=async()=>{await go('dashboard',p.id);openDetail('tasks',t.id);focusTask(t.id)};box.append(b)
}
if(rows.length>5){const more=el('button','link',expanded?'접기':'나머지 '+(rows.length-5)+'개 보기');more.onclick=()=>{expanded=!expanded;drawQueue()};box.append(more)}
}
function projectNote(who){if(!projects.length)$('projectList').append(el('p','muted','아직 프로젝트가 없습니다. 새 프로젝트를 만들어 시작하세요.'));$('projectsNote').textContent=who?who+' 님 기준으로 내 임무를 셉니다. 내 작업이 있는 프로젝트가 먼저 보입니다.':'‘내 계정’에서 이름을 정하면 프로젝트마다 내 임무 수를 보여 줍니다.'}
// 내 계정: 이름, 로그인 정보, 로그아웃. 로그인이 없는 방식에서는 이름만 이 브라우저에 저장한다.
$('account').onclick=()=>{$('me').value=cloudMode?cloud.name:me();$('accountError').textContent='';$('accountLogin').classList.toggle('hidden',!cloudMode);if(cloudMode)$('renameNote').textContent='이름을 바꾸면 내가 맡은 작업의 담당자 이름도 함께 바뀝니다.';if(cloudMode)$('accountEmail').textContent=cloud.email||'이메일 정보 없음';$('accountDialog').showModal()};
$('closeAccount').onclick=()=>$('accountDialog').close();
// 프로젝트 설정: 팀 채팅 연결과 팀원. 프로젝트 홈에서만 연다.
function openProjectSettings(){renderGroups();renderNames();$('projectDialog').showModal()}
$('projectSettings').onclick=openProjectSettings;
function openTeams(){openProjectSettings();$('groupPanel').scrollIntoView();$('newTeamName').focus()}
$('homeTeams').onclick=openTeams;
$('closeProjectSettings').onclick=()=>$('projectDialog').close();
// 사이드바 바깥을 누르면 닫는다.
for(const d of [$('accountDialog'),$('projectDialog')])d.onpointerdown=e=>{if(e.target===d&&e.clientX<d.getBoundingClientRect().left)d.close()};
$('accountForm').onsubmit=async e=>{
  e.preventDefault();const name=$('me').value.trim(),save=$('saveName');$('accountError').textContent='';
  if(name===(cloudMode?cloud.name:me()))return $('accountDialog').close();
  save.disabled=true;
  try{
    if(cloudMode)await cloud.rename(name);else try{localStorage.setItem(meKey,name)}catch(_){throw new Error('이 브라우저에 이름을 저장하지 못했습니다.')}
    $('accountDialog').close();toast('이름을 바꿨습니다.');
    if(state){if(cloudMode)await load();else render();loadTeam()}else if(cloudMode)await refreshProjects();else renderProjects();
  }catch(err){$('accountError').textContent=err.message}finally{save.disabled=false}
};
$('logoutOthers').onclick=async()=>{const b=$('logoutOthers');b.disabled=true;$('accountError').textContent='';try{await cloud.logoutOthers();toast('다른 기기에서 모두 로그아웃했습니다.')}catch(e){$('accountError').textContent=e.message}finally{b.disabled=false}};
// 새 프로젝트는 이름부터 받는다. 같은 이름이 이미 있으면 구별되도록 막는다.
$('newProject').onclick=()=>{$('newProjectTitle').value='';$('newProjectError').textContent='';$('newProjectDialog').showModal()};
$('newProjectCancel').onclick=()=>$('newProjectDialog').close();
async function createProject(title){title=(title||'').trim();if(!title)throw new Error('프로젝트 이름을 입력하세요.');if(projects.some(p=>p.state.project.title.trim()===title))throw new Error('같은 이름의 프로젝트가 이미 있습니다. 다른 이름을 입력하세요.');const created=await request('projects',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({title})});projects.push(created);await go('home',created.id);return created}
$('newProjectForm').onsubmit=async e=>{e.preventDefault();try{await createProject($('newProjectTitle').value);$('newProjectDialog').close();toast('프로젝트를 만들었습니다. 목적과 기간은 프로젝트 홈의 편집에서 바꿀 수 있습니다.')}catch(err){$('newProjectError').textContent=err.message}};
// 처음 시작 창: 두 하위 창(타임라인·개인별 임무)으로 가는 입구와 지금 확인할 일.
function renderHome(){if(!state)return;const p=state.project;$('homeTitle').textContent=p.title;$('homeTeams').textContent=teamsOf().length?'팀 관리':'팀 만들기';$('homeMeta').textContent=p.start+' ~ '+p.end;
const late=issues(),pending=state.decisions.filter(d=>!d.done);$('dashStats').replaceChildren(stat(state.goals.length,'목표'),stat(state.tasks.length,'작업'));
const list=members(),saved=savedMember(),who=list.includes(saved)?saved:(list[0]??'');$('missionEntryTitle').textContent=list.length?(who||'담당 미정')+' 님의 임무':'내 임무';$('missionStats').replaceChildren();if(list.length){for(const [title,,items] of missionGroups(who).slice(0,3))$('missionStats').append(stat(items.length,title))}else $('missionStats').append(el('span','','담당자가 지정된 작업이 없습니다'));
const todo=[...late.map(t=>({kind:'tasks',id:t.id,title:t.title,when:t.end,label:'문제발생'})),...pending.map(d=>({kind:'decisions',id:d.id,title:d.title,when:d.due,label:'결정 대기'}))].sort((a,b)=>a.when.localeCompare(b.when)).slice(0,6);
$('homeTodo').replaceChildren();for(const t of todo){const b=el('button','line');b.append(el('span','',t.title),el('span','muted',t.label+' · '+t.when));b.onclick=()=>openDetail(t.kind,t.id);$('homeTodo').append(b)}if(!todo.length)$('homeTodo').append(el('p','muted','문제가 생긴 작업이나 결정 대기가 없습니다.'))}
function members(){return [...new Set([...(cloudMode?[me()]:[]),...state.tasks.flatMap(t=>ownersOf(t).length?ownersOf(t):[''])])].sort((a,b)=>a===''?1:b===''?-1:a.localeCompare(b,'ko'))}
let chosenMember=null;
function savedMember(){return chosenMember!==null?chosenMember:me()}
function missionGroups(who){const mine=state.tasks.filter(t=>who?ownersOf(t).includes(who):!ownersOf(t).length).sort((a,b)=>a.end.localeCompare(b.end)||a.title.localeCompare(b.title,'ko'));const late=new Set(issues().map(t=>t.id));return [['문제발생','mIssue',mine.filter(t=>late.has(t.id))],['진행 중','mDoing',mine.filter(t=>!late.has(t.id)&&t.status==='진행 중')],['예정','mTodo',mine.filter(t=>!late.has(t.id)&&t.status==='예정')],['완료','mDone',mine.filter(t=>t.status==='완료')]]}
// 타임라인에는 내 일만 놓는다. 앞뒤로 이어진 다른 사람의 일(near)은 작업을 골라 한계 밖으로 스크롤할 때만 알려 준다.
// 그 안내를 눌러 다른 사람의 작업을 골랐을 때는, 고른 동안만 그 작업도 함께 그린다.
function missionWho(){const list=members(),saved=savedMember();return list.includes(saved)?saved:(list[0]??'')}
function missionTasks(){const who=missionWho(),at=currentView()==='missions'&&detail?.kind==='tasks'?detail.id:null,tasks=state.tasks.filter(t=>(who?ownersOf(t).includes(who):!ownersOf(t).length)||t.id===at),ids=new Set(tasks.map(t=>t.id)),near=state.tasks.filter(t=>!ids.has(t.id)&&(predsOf(t).some(p=>ids.has(p))||tasks.some(m=>predsOf(m).includes(t.id))));return {tasks,near}}
// 지금 할 일 하나: 늦은 일, 진행 중인 일, 앞 작업이 끝난 예정 작업 순서로 고른다.
function renderNow(who){const box=$('nowTask');box.replaceChildren();const groups=missionGroups(who),done=t=>predsOf(t).every(p=>state.tasks.find(x=>x.id===p)?.status==='완료'),t=groups[0][2].find(isLate)||groups[1][2][0]||groups[2][2].find(done)||groups[0][2][0];if(!t)return;
const v=look(t),card=el('article','panel now '+v.cls),pred=state.tasks.find(x=>x.id===t.predecessor),next=state.tasks.filter(x=>predsOf(x).includes(t.id)&&x.status!=='완료'),row=el('div','row');card.append(el('div','muted','지금 할 일'),el('h1','',t.title),marked('p','',v.icon,v.label+' · '+md(t.end)+'까지'+(isLate(t)?' ('+(today()-day(t.end))+'일 지남)':'')));
const step=stepsOf(t).find(s=>!s.done);if(step)card.append(el('p','','다음 단계: '+step.title+' ('+span(step)+')'));
if(pred&&pred.status!=='완료')card.append(el('p','','먼저 끝나야 하는 일: '+pred.title+' ('+(pred.owner||'담당 미정')+')'));if(next.length)card.append(el('p','','끝나면 시작하는 일: '+next.map(x=>x.title+(x.owner?' ('+x.owner+')':'')).join(', ')));
const go1=el('button','primary',t.status==='진행 중'?'끝냈어요':'시작하기');go1.onclick=()=>change('tasks',t.id,{status:t.status==='진행 중'?'완료':'진행 중'},t.status==='진행 중'?'완료로 표시했습니다.':'진행 중으로 바꿨습니다.');const more=el('button','','자세히');more.onclick=()=>openDetail('tasks',t.id);row.style.marginTop='10px';row.append(go1,more);card.append(row);box.append(card)}
function renderMissions(){if(!state)return;const list=members(),sel=$('member'),saved=savedMember();const who=list.includes(saved)?saved:(list[0]??'');sel.replaceChildren();for(const m of list){const o=el('option','',m||'담당 미정');o.value=m;sel.append(o)}sel.value=who;renderNow(who);$('missionList').replaceChildren();if(!list.length){$('missionList').append(el('p','muted','아직 작업이 없습니다. 타임라인에서 작업을 추가하고 담당자를 지정하세요.'));for(const id of ['mIssue','mDoing','mTodo','mDone'])$(id).textContent='0';return}const goals=new Map(state.goals.map(g=>[g.id,g.title]));for(const [title,count,items] of missionGroups(who)){$(count).textContent=items.length;if(!items.length)continue;const g=el('section','group');g.append(el('h2','',title+' '+items.length));for(const t of items){const b=el('button','mission-item');b.style.setProperty?.('--task-color',colors[t.status]);b.append(el('b','',t.title),el('span','meta',span(t)+' · '+t.status+(planCount(t)&&' · '+planCount(t))+(t.goal&&goals.has(t.goal)?' · 목표: '+goals.get(t.goal):'')));b.onclick=()=>{focusTask(t.id);openDetail('tasks',t.id)};g.append(b)}$('missionList').append(g)}}
$('member').onchange=e=>{chosenMember=e.target.value;detail=null;renderDetail();renderMissions();draw();if(!stacked())showDay(today(),.62)};
// 설치형 앱(PWA). 파일 직접 실행이나 지원하지 않는 브라우저에서는 건너뛴다.
if(!localMode&&globalThis.navigator&&'serviceWorker' in navigator&&globalThis.isSecureContext)navigator.serviceWorker.register('sw.js').catch(()=>{});

// Discord 제안함: 대화에서 Gemini가 찾은 목표·할 일을 띄우고, 사람이 추가/거절한다.
let inbox=null,inboxTimer=null,inboxPid=null,seenProposed=null;
const inboxPath=()=>'projects/'+encodeURIComponent(projectId)+'/inbox';
const post=(path,body)=>request(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
function kst(s){if(!s)return '';const d=new Date(s);return isNaN(d)?s:d.toLocaleString('ko-KR',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'})}
async function loadInbox(){if(localMode||!projectId){inbox=null;renderInbox();return}const pid=projectId;try{const data=await request(inboxPath());if(pid!==projectId)return;setInbox(data)}catch(e){$('chatStatus').textContent=e.message}scheduleInbox()}
function setInbox(data){inbox=data;const proposed=inbox.candidates.filter(c=>c.status==='proposed');if(seenProposed!==null&&inboxPid===projectId){const fresh=proposed.filter(c=>!seenProposed.has(c.id));if(fresh.length)toast('Discord 대화에서 새 제안 '+fresh.length+'개를 찾았습니다. 추가할지 정해 주세요.')}seenProposed=new Set(proposed.map(c=>c.id));inboxPid=projectId;renderInbox()}
function scheduleInbox(){clearTimeout(inboxTimer);if(localMode||!projectId)return;inboxTimer=setTimeout(loadInbox,inbox&&inbox.syncing?3000:30000)}
function renderInbox(){const panel=$('inboxPanel'),setup=$('discordSetup');if(!panel)return;if(localMode||!inbox){panel.classList.add('hidden');$('dashInboxPanel').classList.add('hidden');setup.classList.add('hidden');$('chatStatus').textContent=localMode?'파일 직접 실행에서는 연결할 수 없습니다':'연결 전';return}
panel.classList.remove('hidden');setup.classList.remove('hidden');if(document.activeElement!==$('channelId'))$('channelId').value=inbox.channel_id;
const status=!inbox.discord_ready?'앱 서버에 Discord·Gemini 보안 비밀이 없습니다':!inbox.channel_id?'채널 연결 전':inbox.syncing?'가져오는 중… (1~2분)':inbox.last_error?'가져오기 실패: '+inbox.last_error:inbox.last_sync?(inbox.channel_name?'#'+inbox.channel_name+' ':'')+'연결됨 · 마지막 확인 '+kst(inbox.last_sync)+' · 10분마다 새 대화 확인':'연결됨 · 아직 가져오기 전';$('chatStatus').textContent=status+(inbox.channel_id&&inbox.notice_error?' · 알림 보내기 실패: '+inbox.notice_error:'');$('chatLink').textContent='팀 채팅 · Discord ('+(inbox.channel_id?'연결됨':'연결 전')+')';$('syncDiscord').disabled=!!inbox.syncing;
const proposed=inbox.candidates.filter(c=>c.status==='proposed').sort((a,b)=>(a.kind===b.kind?0:a.kind==='task'?-1:1)||(a.fields.due||'9').localeCompare(b.fields.due||'9'));$('inboxCount').textContent=proposed.length;const list=$('inboxList');list.replaceChildren();
const candRow=c=>{const row=el('div','cand'),info=el('div');info.append(el('b','',c.title));const f=c.fields||{},meta=[f.due&&'기한 '+f.due,f.owner_hint&&'담당 '+(cloudMode?cloud.nameFor(projectId,f.owner_hint):f.owner_hint)].filter(Boolean).join(' · ');if(meta)info.append(el('div','meta',meta));if(f.description)info.append(el('div','meta',f.description));for(const e of (c.evidence||[]).slice(0,2)){if(!/^https:\/\/discord\.com\//.test(e.url||''))continue;const a=el('a','','대화 보기');a.href=e.url;a.target='_blank';a.rel='noopener';info.append(a,document.createTextNode(' '))}
const acts=el('div','acts'),ok=el('button','primary','추가'),no=el('button','','거절');ok.onclick=()=>decide(c,'accept');no.onclick=()=>decide(c,'reject');acts.append(ok,no);row.append(el('span','kind'+(c.kind==='goal'?' goal':''),c.kind==='goal'?'목표':'할 일'),info,acts);return row};list.append(...proposed.map(candRow));$('dashInboxPanel').classList.toggle('hidden',!proposed.length);$('dashInboxCount').textContent=proposed.length;$('dashInbox').replaceChildren(...proposed.slice(0,3).map(candRow));
if(!proposed.length)list.append(el('p','muted',inbox.channel_id?'지금 확인할 제안이 없습니다.':'오른쪽 위 ‘프로젝트 설정’에서 Discord 채널을 연결하면 대화에서 찾은 할 일이 여기에 뜹니다.'));
const handled=inbox.candidates.filter(c=>c.status!=='proposed').slice(-3).reverse();for(const c of handled)list.append(el('div','done-line',(c.status==='accepted'?'추가함 · ':'거절함 · ')+c.title));
const cl=$('conflictList');cl.replaceChildren();inbox.conflicts.forEach((c,i)=>{if(c.status==='resolved')return;const box=el('div','conflict');box.append(el('b','','확인 필요 · '),document.createTextNode(c.summary+' '));const ev=(c.evidence||[])[0];if(ev&&/^https:\/\/discord\.com\//.test(ev.url)){const a=el('a','','대화 보기');a.href=ev.url;a.target='_blank';a.rel='noopener';box.append(a,document.createTextNode(' '))}const done=el('button','','확인함');done.onclick=async()=>{try{setInbox(await post(inboxPath(),{action:'resolve_conflict',index:i,id:c.id}))}catch(e){toast(e.message)}};box.append(done);cl.append(box)});
const n=proposed.length,alert=$('discordAlert');if(alert){alert.classList.toggle('hidden',n<4);alert.textContent='나머지 '+(n-3)+'개 더 보기'}}
// 제안을 목표·작업 모양으로 바꾼다. 서버 방식에서는 dashboard/inbox.py의 to_item이 같은 일을 한다.
function proposalItem(c){const f=c.fields||{},links=(c.evidence||[]).slice(0,3).map(e=>e.url).filter(Boolean),note=[f.description,links.length&&'Discord 대화에서 추가 · 근거:',...links].filter(Boolean).join('\n').slice(0,3000),now=iso(today());
if(c.kind==='goal')return {title:c.title,note,done:false,due:f.due||state.project.end};
const end=f.due||iso(today()+7);return {title:c.title,note,start:end<now?end:now,end,owner:cloudMode?cloud.nameFor(projectId,f.owner_hint||''):f.owner_hint||'',status:'예정',predecessor:'',goal:state.goals.some(g=>g.id===f.parent_goal_id)?f.parent_goal_id:''}}
async function decide(c,action){try{const r=await post(inboxPath(),{action,id:c.id,...(cloudMode&&action==='accept'?{item:proposalItem(c)}:{})});seenProposed?.delete(c.id);if(r.state)state=r.state;if(detail?.id===ideaId(c))detail=r.state?{kind:'tasks',id:'dc_'+c.id.replace(/^cand_/,'')}:null;const kept=focus&&detail;setInbox(r.inbox);if(state)render();if(kept&&stacked())showFocus();toast(action==='accept'?(c.kind==='goal'?'목표로':'작업으로')+' 추가했습니다: '+c.title:'거절했습니다. 같은 제안은 다시 뜨지 않습니다.')}catch(e){toast(e.message);loadInbox()}}
$('linkChannel').onclick=async()=>{const v=$('channelId').value.trim().replace(/^.*\/(\d+)\/?$/,'$1');try{setInbox(await post(inboxPath(),{action:'link',channel_id:v}));scheduleInbox();toast(v?cloudMode?'채널을 연결했습니다. 최근 대화를 살펴보고 있습니다.':'채널을 연결했습니다. 지금 가져오기를 누르거나 10분 뒤 자동 확인을 기다리세요.':'채널 연결을 해제했습니다.')}catch(e){toast(e.message)}};
$('syncDiscord').onclick=async()=>{try{setInbox(await post(inboxPath(),{action:'sync'}));scheduleInbox()}catch(e){toast(e.message)}};
$('discordAlert').onclick=()=>go('home');

// 로그인·팀원 (Supabase 방식에서만 쓴다)
let team=null,watching=false;
async function startCloud(){
  showView('login'); // 로그인 상태를 확인하는 동안 빈 목록을 보이지 않는다.
  $('missionHint').textContent='';
  $('storageNote').textContent='팀 저장소에 저장 · 팀원과 함께 봅니다';
  let message='';
  try{message=await cloud.start(()=>route())}catch(e){message=e.message}
  $('loginError').textContent=message;$('login').textContent='Discord로 로그인';$('login').disabled=false;
  await route();setInterval(checkRemote,5000);
}
$('login').onclick=async()=>{$('loginError').textContent='';$('login').disabled=true;try{await cloud.login()}catch(e){$('loginError').textContent=e.message;$('login').disabled=false}};
$('logout').onclick=async()=>{$('accountDialog').close();await cloud.logout();$('login').disabled=false};
// 화면을 보고 있을 때만 5초마다 저장 번호를 확인하고, 바뀌었을 때만 내용을 받는다.
async function checkRemote(){
  if(watching||busy||!projectId||!state||!cloud.signedIn||document.visibilityState==='hidden')return;
  watching=true;const pid=projectId;
  try{
    if(await cloud.revision(pid)<=state.revision)return;
    const next=await request('projects/'+encodeURIComponent(pid)+'/state');
    if(pid!==projectId||busy||!state||next.revision<=state.revision)return;
    applyRemote(next);$('saved').textContent='다른 팀원이 바꾼 내용을 반영했습니다 · '+new Date().toLocaleTimeString('ko-KR');
  }catch(e){
    // 내보내졌으면 보던 내용을 치우고 목록으로 돌아간다. 잠시 끊긴 연결은 다음 확인 때 다시 시도한다.
    if(e.missing&&pid===projectId){for(const id of ['editor','listing'])$(id).close();toast('이 프로젝트의 팀원이 아니어서 목록으로 돌아왔습니다.');go('projects')}
  }finally{watching=false}
}
async function acceptInvite(code){
  try{const pid=await cloud.join(code);toast('프로젝트에 참여했습니다.');return go('home',pid)}
  catch(e){toast(e.message);return go('projects')}
}
async function loadTeam(){
  if(!cloudMode||!projectId)return;const pid=projectId;
  try{const next=await cloud.team(pid);if(pid===projectId){team=next;renderTeam()}}catch(e){toast(e.message)}
}
const inviteUrl=code=>location.origin+location.pathname+'#join/'+code;
// 팀: 만들고, 이름을 바꾸고, 지우고, 팀원을 넣는다. 한 사람은 한 팀에만 들어간다.
async function saveTeams(edit,message){
  document.activeElement?.blur?.();
  try{const next=structuredClone(state);next.project.teams=edit(next.project.teams||[],next);await save(next);toast(message)}catch(e){toast(e.message)}
  renderGroups();
}
function newTeamName(teams,name,old=''){name=name.trim();if(!name)throw new Error('팀 이름을 적어 주세요.');if(name!==old&&teams.some(t=>t.name===name))throw new Error('같은 이름의 팀이 이미 있습니다: '+name);return name}
const addTeam=(teams,name)=>[...teams,{name:newTeamName(teams,name),members:[]}];
// 작업은 팀을 이름으로 가리키므로, 팀 이름을 바꾸거나 지우면 작업에 적힌 이름도 함께 고친다.
function renameTeam(next,old,name){const teams=next.project.teams||[];name=newTeamName(teams,name,old);for(const t of next.tasks)if(t.teams)t.teams=t.teams.map(x=>x===old?name:x);return teams.map(t=>t.name===old?{...t,name}:t)}
function dropTeam(next,name){for(const t of next.tasks)if(t.teams?.includes(name)){t.teams=t.teams.filter(x=>x!==name);if(!t.teams.length)delete t.teams}return (next.project.teams||[]).filter(t=>t.name!==name)}
function renderGroups(){
  if(!state)return;const list=$('groupList'),teams=teamsOf();
  if(list.contains?.(document.activeElement)&&['INPUT','SELECT'].includes(document.activeElement.tagName))return; // 적거나 고르는 중에는 다시 그리지 않는다.
  const people=[...new Set([...(team?.members||[]).map(m=>m.name),...state.tasks.flatMap(ownersOf),...teams.flatMap(t=>t.members)])].filter(Boolean),teamFor=who=>teams.find(t=>t.members.includes(who))?.name||'';
  list.replaceChildren(...teams.map(t=>{
    const card=el('div','team-card'),head=el('div','team-head'),input=el('input'),drop=el('button','danger','삭제'),used=state.tasks.filter(x=>teamsOfTask(x).includes(t.name)).length;
    input.value=t.name;input.maxLength=50;input.setAttribute('aria-label','팀 이름');input.onchange=()=>saveTeams((_,next)=>renameTeam(next,t.name,input.value),'팀 이름을 바꿨습니다.');
    drop.type='button';drop.setAttribute('aria-label',t.name+' 삭제');drop.onclick=async()=>{if(await sure('‘'+t.name+'’을(를) 삭제할까요? 작업과 팀원은 그대로 남고, 팀 표시만 사라집니다.'))saveTeams((_,next)=>dropTeam(next,t.name),'팀을 삭제했습니다.')};
    head.append(input,drop);
    const row=el('div','picks');
    for(const who of t.members){const b=el('button','pick on',who+' ×');b.type='button';b.setAttribute('aria-label',who+' 님을 '+t.name+'에서 빼기');b.onclick=()=>saveTeams(all=>joinTeam(all,who,''),who+' 님을 팀에서 뺐습니다.');row.append(b)}
    const rest=people.filter(who=>!t.members.includes(who));
    if(rest.length){const pick=el('select','pick');pick.setAttribute('aria-label',t.name+'에 팀원 넣기');for(const [value,label] of [['','+ 팀원 넣기'],...rest.map(who=>[who,who+(teamFor(who)?' (지금 '+teamFor(who)+')':'')])]){const o=el('option','',label);o.value=value;pick.append(o)}
      pick.onchange=()=>{const who=pick.value;if(who)saveTeams(all=>joinTeam(all,who,t.name),who+' 님을 '+t.name+'에 넣었습니다.')};row.append(pick)}
    card.append(head,row,el('p','muted',used?'맡은 작업 '+used+'개':'아직 맡은 작업이 없습니다.'));return card;
  }));
  if(!teams.length)list.append(el('p','muted','아직 팀이 없습니다. 아래에 이름을 적어 첫 팀을 만드세요.'));
  const alone=people.filter(who=>!teamFor(who));if(teams.length&&alone.length)list.append(el('p','muted','팀이 없는 사람: '+alone.join(', ')));
}
$('newTeamForm').onsubmit=async e=>{e.preventDefault();const input=$('newTeamName'),name=input.value.trim();await saveTeams(all=>addTeam(all,name),'팀을 만들었습니다: '+name);if(teamsOf().some(t=>t.name===name)){input.value='';input.focus()}};
// 이름 연결: 작업이나 Discord 제안에 적힌 이름 가운데 팀원 계정과 이어지지 않은 것을 보여 주고, 팀장이 누구인지 고른다.
const unlinked=list=>cloudMode?[...new Set(list)].filter(n=>n&&!cloud.isLinked(projectId,n)):[];
function unlinkedNote(t){const list=unlinked(ownersOf(t));if(!list.length)return [];const text=list.join(', ')+': 팀원 계정과 연결 안 됨';
  if(role()!=='owner')return [el('div','muted',text)];const b=el('button','link',text+' · 연결하기');b.onclick=()=>{openProjectSettings();$('namePanel').scrollIntoView()};return [b]}
async function linkName(name,member,done){try{await cloud.linkName(projectId,name,member);await load();await loadTeam();renderInbox();toast(done)}catch(e){toast(e.message);renderNames()}}
function renderNames(){
  const box=$('nameList'),owner=role()==='owner',list=!cloudMode||!team||!state?[]:unlinked([...state.tasks.flatMap(ownersOf),...teamsOf().flatMap(t=>t.members),...(inbox?.candidates||[]).filter(c=>c.status==='proposed').flatMap(c=>ownersOf({owner:c.fields?.owner_hint}))]);
  $('namePanel').classList.toggle('hidden',!owner||!list.length);if(!owner)return;
  box.replaceChildren(...list.map(name=>{
    const row=el('label','group-row'),pick=el('select');
    for(const [value,label] of [['','연결 안 함'],...team.members.map(m=>[m.id,m.name])]){const o=el('option','',label);o.value=value;pick.append(o)}
    pick.onchange=()=>{const m=team.members.find(m=>m.id===pick.value);if(m)linkName(name,m.id,'이름을 연결했습니다: '+name+' → '+m.name)};
    row.append(el('span','',name),pick);return row;
  }));
}
function renderTeam(){
  renderGroups();renderNames();
  $('teamPanel').classList.toggle('hidden',!cloudMode||!team);if(!team)return;
  const owner=team.members.some(m=>m.me&&m.role==='owner');
  $('teamList').replaceChildren();$('teamNames').replaceChildren(...team.members.map(m=>{const o=el('option');o.value=m.name;return o}));
  for(const m of team.members){
    const row=el('div','list-item');row.append(el('span','',m.name+(m.role==='owner'?' · 팀장':'')+(m.me?' (나)':'')));
    if(m.role!=='owner'&&(owner||m.me)){
      const b=el('button','danger',m.me?'나가기':'내보내기');
      b.onclick=async()=>{if(!await sure(m.me?'이 프로젝트에서 나갈까요? 다시 들어오려면 초대 링크가 필요합니다.':m.name+' 님을 내보낼까요? 이 프로젝트를 더 볼 수 없게 되고, 지금 초대 링크도 취소됩니다.'))return;try{await cloud.removeMember(projectId,m.id);if(m.me)return go('projects');await loadTeam()}catch(e){toast(e.message)}};
      row.append(b);
    }
    $('teamList').append(row);
    for(const name of m.also||[]){const line=el('div','also-name');line.append(el('span','muted','같은 사람으로 보는 이름: '+name));
      if(owner){const b=el('button','link','연결 풀기');b.onclick=()=>linkName(name,null,'이름 연결을 풀었습니다: '+name);line.append(b)}$('teamList').append(line)}
  }
  $('inviteBox').classList.toggle('hidden',!owner);
  $('inviteLink').value=team.invite?inviteUrl(team.invite.code):'';$('inviteLink').classList.toggle('hidden',!team.invite);
  $('copyInvite').classList.toggle('hidden',!team.invite);$('revokeInvite').classList.toggle('hidden',!team.invite);
  $('newInvite').textContent=team.invite?'새 링크로 바꾸기':'초대 링크 만들기';
  $('inviteNote').textContent=team.invite?kst(team.invite.expires_at)+'까지 쓸 수 있습니다. 링크를 받은 사람은 누구나 팀원이 되니 팀에만 보내세요.':'링크를 만들어 팀원에게 보내면, Discord로 로그인하고 바로 참여합니다.';
}
$('newInvite').onclick=async()=>{try{await cloud.createInvite(projectId);await loadTeam()}catch(e){toast(e.message)}};
$('revokeInvite').onclick=async()=>{try{await cloud.revokeInvite(projectId);await loadTeam();toast('초대 링크를 취소했습니다.')}catch(e){toast(e.message)}};
$('copyInvite').onclick=async()=>{try{await navigator.clipboard.writeText($('inviteLink').value);toast('초대 링크를 복사했습니다.')}catch(_){$('inviteLink').select()}};
