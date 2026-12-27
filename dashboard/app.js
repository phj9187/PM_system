
'use strict';
let state,editing=null,busy=false,scale=42,origin,endDay,toastTimer;
const $=id=>document.getElementById(id), viewport=$('viewport'),world=$('world');
const DAY=86400000, day=s=>Date.parse(s+'T00:00:00Z')/DAY, iso=n=>new Date(n*DAY).toISOString().slice(0,10);
const today=()=>{const d=new Date();return day(d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0'))};
const colors={'완료':'#10b981','진행 중':'#4f46e5','예정':'#94a3b8','차단':'#fb923c'};
const localMode=location.protocol==='file:';
// Supabase에 저장하고 Discord로 로그인하는 방식. config.js에 연결 정보가 있을 때만 켜진다.
const cloud=globalThis.PMCloud,cloudMode=!localMode&&!!cloud&&cloud.enabled;
const storageKey='pm-system-dashboard-v1:'+location.pathname;
// 이름 변경 전 브라우저에 저장된 데이터를 한 번 옮겨 온다.
const legacyStorageKey='roh'+'ang-dashboard-v1:'+location.pathname;
const api=new URL('api/',location.href.endsWith('/')?location.href:location.href+'/');
function initialState(){return {version:1,revision:0,project:{title:'새 프로젝트',purpose:'팀이 달성하려는 목적을 작성하세요.',success:'완료 여부를 확인할 기준을 작성하세요.',start:iso(today()-7),end:iso(today()+21)},goals:[],tasks:[],decisions:[]}}
function validateState(s){
if(!s||s.version!==1||!s.project)throw new Error('지원하는 대시보드 백업 파일(version 1)이 아닙니다.');
const text=(v,max=3000,required=false)=>{if(typeof v!=='string'||v.length>max||required&&!v.trim())throw new Error('제목과 입력 내용의 형식을 확인하세요.')};
const dateValue=v=>{if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v)||!Number.isFinite(day(v))||iso(day(v))!==v)throw new Error('올바른 날짜를 입력하세요.');return day(v)};
const dates=o=>{const a=dateValue(o.start),b=dateValue(o.end);if(a>b||b-a>3650)throw new Error('종료일은 시작일 이후이며 기간은 10년 이내여야 합니다.')};
for(const k of ['title','purpose','success'])text(s.project[k],3000,k==='title');dates(s.project);const teams=s.project.teams??[];if(!Array.isArray(teams)||teams.length>50)throw new Error('팀은 50개까지 만들 수 있습니다.');for(const t of teams){if(!t||!Array.isArray(t.members)||t.members.length>200)throw new Error('팀의 형식이 올바르지 않습니다.');text(t.name,50,true);for(const m of t.members)text(m,100,true)}
const ids=new Set();for(const kind of ['goals','tasks','decisions']){if(!Array.isArray(s[kind])||s[kind].length>500)throw new Error('항목은 종류별 500개까지 저장할 수 있습니다.');for(const item of s[kind]){if(!item||typeof item!=='object')throw new Error('항목 형식이 올바르지 않습니다.');text(item.id,100,true);text(item.title,200,true);text(item.note??'');if(ids.has(item.id))throw new Error('중복된 항목 ID입니다.');ids.add(item.id);if(kind==='tasks'){dates(item);text(item.owner??'',100);if(!Object.hasOwn(colors,item.status))throw new Error('작업 상태가 올바르지 않습니다.');const steps=item.steps??[];if(!Array.isArray(steps)||steps.length>50)throw new Error('세부 계획은 작업마다 50개까지 저장할 수 있습니다.');for(const s of steps){if(!s||typeof s!=='object')throw new Error('세부 계획의 형식이 올바르지 않습니다.');text(s.id,100,true);text(s.title,200,true);dates(s);if(typeof s.done!=='boolean')throw new Error('세부 계획의 완료 상태가 올바르지 않습니다.')}}else{dateValue(item.due);if(typeof item.done!=='boolean')throw new Error('완료 상태가 올바르지 않습니다.')}}}
const tasks=new Map(s.tasks.map(t=>[t.id,t])),goals=new Set(s.goals.map(g=>g.id));
const horizon=[day(s.project.start),day(s.project.end),...s.tasks.flatMap(t=>[day(t.start),day(t.end)])];if(Math.max(...horizon)-Math.min(...horizon)>3650)throw new Error('전체 시간 범위는 10년 이내여야 합니다.');
for(const t of s.tasks){const seen=new Set([t.id]);let p=t.predecessor;while(p){if(!tasks.has(p)||seen.has(p))throw new Error('선행 작업이 없거나 순환 관계입니다.');seen.add(p);p=tasks.get(p).predecessor}if(t.predecessor&&t.start<tasks.get(t.predecessor).end)throw new Error('후속 작업 시작일은 선행 작업 종료일 이후여야 합니다.');if(t.goal&&!goals.has(t.goal))throw new Error('연결된 목표가 없습니다.')}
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
async function save(next){if(busy)throw new Error('저장 중입니다. 잠시 후 다시 시도하세요.');validateState(next);busy=true;try{state=await request(statePath(),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({state:next,revision:state.revision})});render();$('saved').textContent=(localMode?'브라우저 저장 완료 · ':cloudMode?'저장 완료 · 팀원에게도 보입니다 · ':'서버 저장 완료 · ')+new Date().toLocaleTimeString('ko-KR');return true}catch(e){if(!e.conflict)throw e;const clash=applyRemote(await request(statePath()));throw new Error(clash||'다른 팀원이 방금 먼저 저장했습니다. 최신 내용을 불러왔으니 다시 저장을 눌러 주세요.')}finally{busy=false}}
// 다른 팀원이 저장한 내용을 화면에 반영한다. 편집 중인 항목이 바뀌었으면 덮어쓰기 전에 알린다.
function applyRemote(next){const pick=s=>editing&&(editing.kind==='project'?s.project:s[editing.kind].find(x=>x.id===editing.id)),before=JSON.stringify(pick(state)),after=JSON.stringify(pick(next));state=next;render();if(!$('editor').open||!editing||(!editing.id&&editing.kind!=='project')||before===after)return '';return $('error').textContent=after?'다른 팀원이 방금 이 항목을 바꿨습니다. 저장하면 그 내용을 덮어씁니다. 바뀐 내용을 보려면 취소 후 다시 여세요.':'다른 팀원이 방금 이 항목을 삭제했습니다. 저장하면 다시 추가됩니다.'}
function issues(){return state.tasks.filter(t=>t.status==='차단'||(t.status!=='완료'&&day(t.end)<today()))}
function render(){const p=state.project;$('projectTitle').textContent=p.title;$('purpose').textContent=p.purpose;$('success').textContent='성공 조건 · '+(p.success||'미작성');$('period').textContent=p.start+' ~ '+p.end+' · 작업 '+state.tasks.length+'개 중 '+state.tasks.filter(t=>t.status==='완료').length+'개 완료';$('goals').replaceChildren();for(const g of state.goals){const mine=state.tasks.filter(t=>t.goal===g.id),done=mine.filter(t=>t.status==='완료').length,b=marked('button','goal g'+goalTone(g.id),g.done?'done':'goal',g.title),line=el('span','between muted'),bar=el('span','bar'),fill=el('i');fill.style.width=(g.done?100:mine.length?done/mine.length*100:0)+'%';bar.style.display='block';bar.append(fill);line.append(el('span','',md(g.due)+' 마감'),el('span','',mine.length+'개 중 '+done+'개 완료'));b.append(bar,line);if(teamsOf().length&&mine.length){const row=el('span','shares');row.append(...teamShare(g).map(s=>marked('span','share k'+teamTone(s.name),s.done===s.all?'done':'team',(s.name||'팀 미정')+' '+s.done+'/'+s.all)));b.append(row)}b.onclick=()=>openDetail('goals',g.id);$('goals').append(b)}if(!state.goals.length)$('goals').append(el('span','muted','목표를 추가해 작업과 연결하세요.'));
const pending=state.decisions.filter(d=>!d.done);for(const [button,count,n,cls] of [['showIssues','issueCount',issues().length,'has-late'],['homeIssues','homeIssueCount',issues().length,'has-late'],['openDecisions','decisionCount',pending.length,'has-dec'],['homeDecisions','homeDecisionCount',pending.length,'has-dec']]){$(count).textContent=n;$(button).classList.toggle(cls,n>0)}renderInfo();renderDetail();renderMissions();draw();renderHome();renderGroups();$('crumb').textContent=p.title}
// 세로 타임라인: 날짜는 위에서 아래로 흐르고, 카드의 윗변이 시작일, 아랫변이 종료일이다.
// 목표마다 중심 줄기의 왼쪽과 오른쪽을 번갈아 쓰고, 날짜가 겹치는 작업은 바깥 줄로 보낸다.
const BASE_SCALE=42,TOP=26,CARD_MIN=34;
const stacked=()=>globalThis.innerWidth<860;
const md=s=>Number(s.slice(5,7))+'/'+Number(s.slice(8,10));
const span=t=>t.start===t.end?md(t.start):md(t.start)+'~'+md(t.end);
const isLate=t=>t.status!=='완료'&&day(t.end)<today();
function look(t){if(t.status==='차단')return {cls:'st-block',icon:'block',label:'차단'};if(isLate(t))return {cls:'st-late',icon:'late',label:'기한 지남'};return {'완료':{cls:'st-done',icon:'done',label:'완료'},'진행 중':{cls:'st-doing',icon:'doing',label:'진행 중'},'예정':{cls:'st-todo',icon:'todo',label:'예정'}}[t.status]}
function svgEl(tag,attrs){const n=document.createElementNS('http://www.w3.org/2000/svg',tag);for(const [k,v] of Object.entries(attrs))n.setAttribute(k,v);return n}
// 기기마다 모양이 다른 기호 글자 대신 같은 선 아이콘을 쓴다. 뜻은 옆의 글자나 title이 전하므로 읽어 주지 않는다.
const ICONS={done:'M3 8.5l3.2 3.2L13 4.5',late:'M8 2.5L14 13.5H2zM8 6.5v3.2M8 11.6v.2',doing:'M8 3.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9z',todo:'M8 3.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9z',block:'M4 4h8v8H4z',dec:'M5.5 5.8a2.5 2.5 0 1 1 3.7 2.2c-.8.5-1.2.9-1.2 1.9M8 12.6v.2',goal:'M4 14V2.5h8.5l-2 3 2 3H4',team:'M8 7.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM3 13.5c0-2.6 2.2-4.2 5-4.2s5 1.6 5 4.2'};
function icon(kind){const fill=kind==='doing'||kind==='block'?'currentColor':'none',s=svgEl('svg',{class:'ico',viewBox:'0 0 16 16',fill,stroke:'currentColor','stroke-width':1.8,'stroke-linecap':'round','stroke-linejoin':'round','aria-hidden':'true'});s.append(svgEl('path',{d:ICONS[kind]}));return s}
function marked(tag,cls,kind,text){const n=el(tag,cls);n.append(icon(kind),el('span','',text));return n}
// 화면 폭과 무관하게 작업의 쪽(왼쪽 0·오른쪽 1), 줄, 세로 위치를 정한다.
const overviewMode=()=>!focus&&scale<=BASE_SCALE*.55;
// apart이면 묶음마다 줄을 따로 써서, 한 묶음의 작업이 다른 묶음과 섞이지 않는다(팀별 보기).
function arrange(tasks,goals,yOf,keyOf=t=>t.goal||'',apart=false){
  // 앞뒤로 이어진 작업을 먼저 놓아, 새 작업이 끼어들어도 이어진 줄이 흩어지지 않게 한다.
  const linked=new Set(tasks.filter(t=>tasks.some(x=>x.id===t.predecessor)).flatMap(t=>[t.id,t.predecessor]));
  const sorted=[...tasks].sort((a,b)=>linked.has(b.id)-linked.has(a.id)||a.start.localeCompare(b.start)||a.end.localeCompare(b.end)||a.id.localeCompare(b.id));
  const groups=[...goals.map(g=>g.id),''].filter(id=>sorted.some(t=>keyOf(t)===id)),split=apart&&groups.length>1,columns=split?groups.map(()=>[]):[[],[]],spots=new Map();
  const free=(column,lane,y,b)=>!(columns[column][lane]||[]).some(r=>y<r.b&&b>r.y);
  const first=(column,y,b)=>{let lane=0;while(!free(column,lane,y,b))lane++;return lane};
  for(const t of sorted){
    const y=yOf(day(t.start)),b=y+Math.max(overviewMode()?27:CARD_MIN,(day(t.end)-day(t.start)+1)*scale-4),before=spots.get(t.predecessor);
    const group=groups.indexOf(keyOf(t));let side=group%2;
    // 목표가 하나뿐이면 한쪽으로 몰리지 않게 빈 쪽을 쓴다.
    if(groups.length<2)side=before&&free(before.side,before.lane,y,b)?before.side:first(0,y,b)<=first(1,y,b)?0:1;
    const column=split?group:side,lane=before?.column===column&&free(column,before.lane,y,b)?before.lane:first(column,y,b);
    (columns[column][lane]??=[]).push({y,b});spots.set(t.id,{t,side,column,lane,y,b});
  }
  if(!split)return {spots,groups,bands:[],lanes:columns.map(l=>l.length)};
  const lanes=[0,0],bands=groups.map((id,i)=>{const from=lanes[i%2];lanes[i%2]+=columns[i].length;return {id,side:i%2,from,to:lanes[i%2]-1}});
  for(const s of spots.values())s.lane+=bands[s.column].from;
  return {spots,groups,bands,lanes};
}
// 앞뒤로 끝까지 이어진 작업 묶음
function chainOf(id){const ids=new Set([id,...followers(id).map(t=>t.id)]);let t=state.tasks.find(t=>t.id===id);while(t?.predecessor){ids.add(t.predecessor);t=state.tasks.find(x=>x.id===t.predecessor)}return ids}
let hovered=null,riskOnly=false,hiddenGoals=new Set(),hiddenTeams=new Set(),groupBy='goal',spot=null,marks=[];
// 자리는 목표나 팀 하나로 나누고, 나머지 하나는 작업에 꼬리표로 달아 둘을 한 화면에서 함께 본다. spot은 강조할 꼬리표다.
const tagKey=t=>groupBy==='team'?t.goal||'':teamOf(t);
const tagLook=id=>groupBy==='team'?{kind:'goal',cls:'g'+goalTone(id),name:state.goals.find(g=>g.id===id)?.title}:{kind:'team',cls:'k'+teamTone(id),name:id};
function tagOf(t){const id=tagKey(t);if(!id)return null;const {kind,cls,name}=tagLook(id);return marked('span','tag '+cls,kind,name)}
// 목표는 여러 팀이 함께 만드는 산출물이다. 그 목표에서 뒤가 이어지지 않는 마지막 작업들이 산출물로 모인다.
const lastTasks=(goal,tasks)=>{const mine=tasks.filter(t=>t.goal===goal.id);return mine.filter(t=>!mine.some(x=>x.predecessor===t.id))};
function teamShare(goal){ // 이 목표에 참여하는 팀마다 완료 수와 작업 수
  const share=new Map();for(const t of state.tasks)if(t.goal===goal.id){const k=teamOf(t),n=share.get(k)||{done:0,all:0};n.all++;if(t.status==='완료')n.done++;share.set(k,n)}
  return [...share].map(([name,n])=>({name,...n}));
}
function joinLine(svg,goal,t,from,axis,y){
  const {x,b}=from,d=y>b?`M${x} ${b}C${x} ${y} ${x} ${y} ${axis} ${y}`:`M${x} ${b}C${x} ${b+26} ${axis} ${b+26} ${axis} ${y}`,n=svgEl('path',{class:'join g'+goalTone(goal.id),d,fill:'none',stroke:'currentColor','stroke-width':2.5,'stroke-linecap':'round'});
  marks.push({node:n,ids:[t.id]});svg.append(n);
}
function tagPills(tasks){
  const ids=(groupBy==='team'?state.goals.map(g=>g.id):teamsOf().map(t=>t.name)).filter(id=>tasks.some(t=>tagKey(t)===id));if(!ids.length)return null;
  const box=el('span','side tags',groupBy==='team'?'목표':'팀');
  for(const id of ids){const {kind,cls,name}=tagLook(id),b=marked('button','tag-pill '+cls,kind,name);b.setAttribute('aria-pressed',String(spot===id));b.title=spot===id?'모두 보기':'누르면 이 일만 진하게 보입니다';b.onclick=()=>{spot=spot===id?null:id;riskOnly=false;draw()};box.append(b)}
  return box;
}
// 팀은 사람 이름으로 묶는다: project.teams=[{name,members:[이름]}]. 어느 팀에도 없으면 ''(팀 미정)이다.
const teamsOf=()=>state.project.teams||[];
const teamOf=t=>{const who=(t.owner||'').trim();return teamsOf().find(x=>who&&x.members.includes(who))?.name||''};
function joinTeam(teams,person,name){const rest=teams.map(t=>({...t,members:t.members.filter(m=>m!==person)})),into=rest.find(t=>t.name===name);if(into)into.members.push(person);else if(name)rest.push({name,members:[person]});return rest.filter(t=>t.members.length)}
// 가리키거나 고른 작업과 이어진 일만 진하게 둔다. 다시 그리지 않고 표시만 바꿔서 누르던 카드가 바뀌지 않는다.
function highlight(){
  // 내 임무에서 작업을 고르면 그 작업의 세부 계획에만 눈이 가도록 나머지를 모두 아주 옅게 한다.
  const only=currentView()==='missions'&&detail?.kind==='tasks'?detail.id:null;$('mWorld').classList.toggle('focus',!!only);
  if(only){for(const {node,ids} of marks){node.classList.remove('off','on');node.classList.toggle('picked',ids.length===1&&ids[0]===only)}return}
  const at=hovered||(detail?.kind==='tasks'?detail.id:null),chain=at&&marks.some(m=>m.ids.includes(at))?chainOf(at):spot!==null&&currentView()==='dashboard'?new Set(state.tasks.filter(t=>tagKey(t)===spot).map(t=>t.id)):riskOnly?new Set(issues().flatMap(t=>[...chainOf(t.id)])):null;
  for(const {node,ids} of marks){const on=!!chain&&ids.every(id=>chain.has(id));node.classList.toggle('off',!!chain&&!on);node.classList.toggle('on',on&&ids[0]!==at)}
}
// 세부 계획(steps): 담당자가 작업 하나를 나눠 세운 일정. '내 임무'의 작업 칸 안에 같은 날짜 간격으로 그린다.
const stepsOf=t=>[...(t.steps||[])].sort((a,b)=>a.start.localeCompare(b.start)||a.end.localeCompare(b.end)||a.id.localeCompare(b.id));
const planCount=t=>{const all=t.steps||[];return all.length?'계획 '+all.filter(s=>s.done).length+'/'+all.length:''};
const stepLook=s=>s.done?{cls:'st-done',icon:'done',label:'완료'}:day(s.end)<today()?{cls:'st-late',icon:'late',label:'기한 지남'}:day(s.start)<=today()?{cls:'st-doing',icon:'doing',label:'진행 중'}:{cls:'st-todo',icon:'todo',label:'예정'};
const outside=(s,t)=>s.start<t.start||s.end>t.end;
// 작업을 길이 그대로 옮기면 세부 계획도 같은 날수만큼 옮긴다.
function movedSteps(old,now){const by=day(now.start)-day(old.start);return by&&by===day(now.end)-day(old.end)?old.steps.map(s=>({...s,start:iso(day(s.start)+by),end:iso(day(s.end)+by)})):old.steps}
function planCard(t,box,compact){ // box: 카드의 폭 w와 높이 h
  const v=look(t),{w,h}=box,steps=stepsOf(t).filter(s=>s.end>=t.start&&s.start<=t.end),side=w<210,n=el('div','task plan '+v.cls+(side?' slim':'')+(h<54?' tight':'')),head=el('button','plan-head');
  const headW=compact?w-(steps.length?18:0):steps.length?side?26:Math.min(150,Math.round(w*.36)):w;
  head.style.width=headW+'px';head.append(marked('b','',v.icon,t.title));if(!compact&&h>=54&&!(side&&steps.length))head.append(el('span','meta',((t.owner||'').trim()===missionWho()?'':(t.owner||'담당 미정')+' · ')+span(t)+(steps.length?' · '+planCount(t):'')));
  if(!compact&&!steps.length&&h>=74)head.append(el('span','plan-hint','+ 세부 계획 세우기'));
  head.onclick=()=>openDetail('tasks',t.id);n.append(head);if(!steps.length)return {node:n,head};
  // 날짜가 겹치는 단계는 옆 칸으로 나눈다.
  const ends=[],placed=steps.map(s=>{let lane=ends.findIndex(e=>e<s.start);if(lane<0)lane=ends.length;ends[lane]=s.end;return {s,lane}});
  const x0=headW+(compact?2:side?5:12),lane=(w-4-x0-(compact?2:5))/ends.length;
  if(!compact){const rail=el('i','rail');rail.style.left=(headW+(side?0:4))+'px';n.append(rail)}
  for(const {s,lane:i} of placed){
    const from=Math.max(day(s.start),day(t.start)),to=Math.min(day(s.end),day(t.end)),k=stepLook(s),sh=Math.max(compact?3:14,(to-from+1)*scale-9),b=el('button','step '+k.cls);
    b.style.cssText=`left:${x0+i*lane}px;top:${(from-day(t.start))*scale+1}px;width:${Math.max(3,lane-3)}px;height:${sh}px`;
    b.title=`${s.title} (${k.label}, ${span(s)})`;b.setAttribute('aria-label',b.title);
    if(!compact){b.append(marked('b','',k.icon,s.title));if(sh>=44&&lane>=90)b.append(el('span','meta',span(s)))}
    b.onclick=()=>{openDetail('tasks',t.id);$('plan')?.scrollIntoView?.({block:'nearest'})};n.append(b);
  }
  return {node:n,head};
}
function linkPath(a,b){ // 앞 작업 a에서 다음 작업 b로 가는 화살표
  const ax=a.x+a.w/2,bx=b.x+b.w/2;
  if(b.y<a.b-1){const right=b.x>a.x,x1=right?a.x+a.w:a.x,x2=right?b.x:b.x+b.w,y1=a.b-12,y2=b.y+16,m=(x1+x2)/2;return `M${x1} ${y1}C${m} ${y1} ${m} ${y2} ${x2} ${y2}`}
  if(a.side===b.side&&a.x!==b.x){const x2=a.x<b.x?b.x:b.x+b.w,y2=b.y+Math.min(20,(b.b-b.y)/2);return `M${ax} ${a.b}C${ax} ${y2} ${ax} ${y2} ${x2} ${y2}`}
  const m=(a.b+b.y)/2;return `M${ax} ${a.b}C${ax} ${m} ${bx} ${m} ${bx} ${b.y}`;
}
function drawTimeline(vp,box,sides,all){
  if(!state||!vp.clientWidth)return;
  const main=vp===viewport,byTeam=main&&groupBy==='team',hiddenSet=byTeam?hiddenTeams:hiddenGoals,keyOf=byTeam?teamOf:t=>t.goal||'',kinds=byTeam?teamsOf().map(t=>({id:t.name})):state.goals,shown=id=>!main||!hiddenSet.has(id||''),tasks=all.filter(t=>shown(keyOf(t)));marks=[];
  const tone=id=>byTeam?'k'+teamTone(id):'g'+goalTone(id);
  const p=state.project,dates=[day(p.start),day(p.end),...tasks.flatMap(t=>[day(t.start),day(t.end)])],lo=Math.min(...dates),hi=Math.max(...dates);
  const pins=[...state.goals.map((g,i)=>({kind:'goals',id:g.id,at:day(g.due),icon:g.done?'done':'goal',title:g.title+' '+md(g.due),cls:g.done?'done':'p'+i%5})).filter(g=>byTeam||shown(g.id)),...state.decisions.filter(d=>!d.done).map(d=>({kind:'decisions',id:d.id,at:day(d.due),icon:'dec',title:d.title+' '+md(d.due),cls:'dec'})),{kind:'project',at:day(p.end),title:'프로젝트 종료 '+md(p.end),cls:'end'}].filter(n=>n.at>=lo-1&&n.at<=hi+31);
  origin=lo-1;endDay=Math.max(hi,...pins.map(n=>n.at))+2;
  const y0=origin,yOf=d=>TOP+(d-y0)*scale,height=yOf(endDay)+TOP,W=vp.clientWidth,narrow=W<600;
  const {spots,groups,bands,lanes:[L,R]}=arrange(tasks,kinds,yOf,keyOf,byTeam);
  const compact=overviewMode(),dateW=narrow?38:80,gap=compact?(narrow?5:12):narrow?6:26,stem=compact?(narrow?14:28):narrow?14:46,edge=narrow?6:22,inner=Math.max(0,L-1)+Math.max(0,R-1);
  const room=W-dateW-stem*2-gap*inner-edge,available=Math.floor(room/Math.max(1,L+R)),card=compact?Math.min(narrow?116:174,Math.max(narrow?68:106,Math.floor(available*.84))):Math.min(main?270:380,Math.max(narrow?88:150,available)),spare=Math.max(0,room-card*(L+R)),width=Math.max(W,W-room+card*(L+R));
  const axis=dateW+spare/2+L*card+Math.max(0,L-1)*gap+stem;
  for(const s of spots.values()){s.w=card;s.x=s.side?axis+stem+s.lane*(card+gap):axis-stem-card-s.lane*(card+gap)}
  box.replaceChildren();box.classList.toggle('narrow',narrow);box.classList.toggle('overview',compact);box.style.width=width+'px';box.style.height=height+'px';
  const ruler=el('div','ruler');ruler.style.width=dateW+'px';box.append(ruler);
  const step=[1,3,7,14,28,91,364].find(n=>n*scale>=48)||364,ny=yOf(today())+scale/2,showToday=today()>=origin&&today()<=endDay;
  for(let d=origin,last=-99;d<=endDay;d++){
    const date=iso(d),month=date.endsWith('-01')&&scale*28>=30;if((d-origin)%step&&!month)continue;
    const y=yOf(d),line=el('div','grid'+(month?' major':''));line.style.top=y+'px';box.append(line);
    if(y-last<16||showToday&&Math.abs(y+8-ny)<15)continue;last=y;
    const tick=el('div','tick'+(month?' major':''),step>=364?date.slice(0,7):md(date));tick.style.top=y+'px';ruler.append(tick);
  }
  if(showToday){const n=el('div','today');n.style.top=ny+'px';const label=el('div','today-label',narrow?'오늘':'오늘 '+md(iso(today())));label.style.top=ny+'px';ruler.append(label);box.append(n)}
  // 팀별 보기에서는 팀마다 세로 띠를 깔고, 스크롤해도 보이도록 팀 이름을 위에 붙여 둔다.
  for(const g of bands){const w=(g.to-g.from+1)*(card+gap)-gap,x=g.side?axis+stem+g.from*(card+gap):axis-stem-w-g.from*(card+gap),n=el('div','band '+tone(g.id)),pad=Math.min(6,gap/2-1);n.style.cssText=`left:${x-pad}px;width:${w+pad*2}px`;box.append(n);const top=el('div','band-name '+tone(g.id));top.style.cssText=n.style.cssText;top.append(el('b','',g.id||'팀 미정'));box.append(top)}
  const trunk=el('div','axis');trunk.style.cssText=`left:${axis-6}px;top:14px;height:${height-28}px`;box.append(trunk);
  const svg=svgEl('svg',{class:'lines',width,height,'aria-hidden':'true'}),defs=svgEl('defs',{});
  for(const [id,color] of [['ok','#4f46e5'],['bad','#e11d48']]){const m=svgEl('marker',{id:box.id+id,markerWidth:8,markerHeight:8,refX:7,refY:3,orient:'auto'});m.append(svgEl('path',{d:'M0 0V6L7 3z',fill:color}));defs.append(m)}
  svg.append(defs);
  for(const s of spots.values()){const y=(s.y+s.b)/2;const n=svgEl('line',{x1:axis,y1:y,x2:s.side?s.x:s.x+s.w,y2:y,stroke:s.side?'#bae6fd':'#c7d2fe','stroke-width':1.5,'stroke-dasharray':'3 3'});marks.push({node:n,ids:[s.t.id]});svg.append(n)}
  for(const s of spots.values()){const from=spots.get(s.t.predecessor);if(!from)continue;const bad=from.t.status==='차단'||isLate(from.t);const n=svgEl('path',{class:'edge',d:linkPath(from,s),fill:'none',stroke:bad?'#e11d48':'#6366f1','marker-end':`url(#${box.id}${bad?'bad':'ok'})`});marks.push({node:n,ids:[from.t.id,s.t.id]});svg.append(n)}
  if(byTeam)for(const g of state.goals)for(const t of lastTasks(g,tasks)){const s=spots.get(t.id);joinLine(svg,g,t,{x:s.x+s.w/2,b:s.b},axis,yOf(day(g.due))+scale/2)}
  box.append(svg);
  for(const {t,x,y,b,w} of spots.values()){
    const v=look(t),h=b-y,own=!main;
    if(own){
      // 고른 작업은 옅어진 다른 작업 위로, 옆으로 밀지 않아도 다 보이는 자리에 넓게 펼친다.
      const picked=detail?.id===t.id,right=x>axis,full=picked?Math.min(720,W-dateW-(narrow?12:30)):w,at=picked?Math.max(dateW+4,Math.min(W-full-8,right?x:x+w-full)):x,{node,head}=planCard(t,{w:full,h},compact);if(picked)node.classList.add('sel');node.style.cssText=`left:${at}px;top:${y}px;width:${full}px;height:${h}px`;
      head.title=`${t.title} (${v.label}, ${span(t)}${planCount(t)&&', '+planCount(t)})`;head.setAttribute('aria-label',head.title);
      node.onpointerenter=e=>{if(e.pointerType==='mouse'){hovered=t.id;highlight()}};node.onpointerleave=()=>{if(hovered===t.id){hovered=null;highlight()}};
      marks.push({node,ids:[t.id]});box.append(node);continue;
    }
    const n=el('button','task '+v.cls+(h<54?' tight':h<92?' short':'')+(detail&&detail.id===t.id?' sel':''));
    n.style.cssText=`left:${x}px;top:${y}px;width:${w}px;height:${h}px`;n.title=`${t.title} (${v.label}, ${t.owner||'담당 미정'}, ${span(t)}${tagKey(t)&&', '+tagLook(tagKey(t)).name})`;
    n.setAttribute('aria-label',n.title);n.append(marked('b','',v.icon,t.title));if(!compact&&h>=54)n.append(el('span','meta',(t.owner||'담당 미정')+' · '+span(t)));const tag=tagOf(t);if(tag){if(compact||h<(narrow?96:76))tag.className+=' corner';n.append(tag)}if(!compact&&h>=130&&t.note&&!narrow)n.append(el('span','note',t.note));
    n.onpointerenter=e=>{if(e.pointerType==='mouse'){hovered=t.id;highlight()}};n.onpointerleave=()=>{if(hovered===t.id){hovered=null;highlight()}};
    marks.push({node:n,ids:[t.id]});n.onclick=()=>openDetail('tasks',t.id);box.append(n);
  }
  // 마감과 결정 표시는 카드와 겹치지 않는 쪽에 놓고, 자리가 없으면 줄기 위에 아이콘만 둔다.
  const taken=[...spots.values()].map(s=>({x:s.x,w:s.w,y:s.y,b:s.b}));
  for(const pin of pins){
    const y=yOf(pin.at)+scale/2,want=Math.min(200,24+[...pin.title].length*9.5),own=groups.indexOf(pin.id)%2===1?1:0;
    const fits=side=>{const x=side?axis+10:axis-10-want;return x>=dateW&&x+want<=width&&!taken.some(r=>x<r.x+r.w+4&&x+want>r.x-4&&y-11<r.b&&y+11>r.y)?x:null};
    let x=fits(own),w=want;if(x===null)x=fits(1-own);const small=x===null;if(small){w=24;x=axis-12;if(pin.kind==='project'||taken.some(r=>r.icon&&Math.abs(r.y+11-y)<20))continue}
    taken.push({x,w,y:y-11,b:y+11,icon:small});
    const n=el('button','pin '+pin.cls+(small?' icon':''),'');n.append(...[pin.icon&&icon(pin.icon),!small&&el('span','',pin.title)].filter(Boolean));n.style.cssText=`left:${x}px;top:${y}px;max-width:${w}px`;n.title=pin.title;n.onclick=()=>pin.kind==='project'?openEditor('project'):openDetail(pin.kind,pin.id);box.append(n);
  }
  if(!tasks.length){const e=el('div','empty'),hidden=all.length>0;e.append(el('h2','',hidden?byTeam?'모든 팀을 숨겼습니다.':'모든 목표를 숨겼습니다.':'아직 작업이 없습니다.'),el('p','',hidden?byTeam?'위의 팀 이름을 다시 누르면 보입니다.':'위의 목표 이름을 다시 누르면 보입니다.':main?'작업 추가를 누르면 시작일부터 종료일까지의 길이로 여기에 놓입니다.':'담당자로 지정된 작업이 생기면 여기에 보입니다.'));box.append(e)}
  const name=id=>byTeam?id||'팀 미정':id?state.goals.find(g=>g.id===id).title:'목표 없음',hidden=[...kinds.map(g=>g.id),''].filter(id=>!shown(id)&&all.some(t=>keyOf(t)===id));sides.replaceChildren();
  // 대시보드에서는 목표 이름을 눌러 그 목표의 가지를 숨기거나 다시 본다.
  const label=id=>{const cls=tone(id);if(!main)return el('b',cls,name(id));const off=hiddenSet.has(id),b=el('button','goal-pill '+cls,name(id));b.setAttribute('aria-pressed',String(!off));b.title=off?'다시 보기':'누르면 숨깁니다';b.onclick=()=>{if(off)hiddenSet.delete(id);else hiddenSet.add(id);const at=[...sides.querySelectorAll('button')].indexOf(b);draw();sides.querySelectorAll('button')[at]?.focus()};return b};
  // 팀별 보기에서는 화면에 놓인 순서대로 팀 이름을 늘어놓는다.
  if(bands.length)sides.append(...[...bands].sort((a,b)=>a.side-b.side||(a.side?a.from-b.from:b.from-a.from)).map(g=>label(g.id)));
  else if(groups.length>1)for(const side of [0,1]){const n=el('span','side',side?'오른쪽':'왼쪽');groups.forEach((id,i)=>{if(i%2===side)n.append(label(id))});sides.append(n)}
  else if(hidden.length&&groups.length)sides.append(label(groups[0]));
  else if(!hidden.length)sides.append(el('span','',groups.length&&(byTeam||groups[0])?name(groups[0]):'날짜는 위에서 아래로 흐릅니다'));
  if(hidden.length){const n=el('span','side','숨김');n.append(...hidden.map(label));sides.append(n)}
  const pills=main&&tagPills(tasks);if(pills)sides.append(pills);
  if(byTeam&&all.some(t=>!teamOf(t))){const b=el('button','link','팀 정하기');b.onclick=openProjectSettings;sides.append(b)}
  if(bands.length)placeNames();
  if(main)$('nudges').classList.toggle('hidden',!narrow||width<=W+1);
  highlight();
}
const teamTone=id=>{const i=teamsOf().findIndex(t=>t.name===id);return i<0?5:i%5};
const goalTone=id=>{const i=state.goals.findIndex(g=>g.id===id);return i<0?5:i%5};
function draw(){if(!state)return;if(spot!==null&&!state.tasks.some(t=>tagKey(t)===spot))spot=null;for(const [id,by] of [['byGoal','goal'],['byTeam','team']])$(id).setAttribute('aria-pressed',String(groupBy===by));const moved=syncFocus();const risky=issues().length>0;if(!risky)riskOnly=false;$('focusRisk').classList.toggle('hidden',!risky);$('focusRisk').setAttribute('aria-pressed',String(riskOnly));$('zoom').textContent=Math.round(scale/BASE_SCALE*100)+'%';if(currentView()!=='missions')return drawTimeline(viewport,world,$('sides'),state.tasks);drawTimeline($('mViewport'),$('mWorld'),$('mSides'),missionTasks().tasks);frameFocus(moved)}
// 내 임무에서 작업 하나를 고르면 그 작업에 머문다. 작업이 화면에 꽉 차는 크기가 축소의 한계이고, 작업 밖으로는 스크롤되지 않는다.
// 한계에서 더 스크롤하면 무겁게 끌리면서, 그 방향에 있는 이전·이후 작업이 끄는 만큼 선명해졌다가 놓으면 돌아온다.
const FOCUS_PAD=34,PULL_MAX=170;
let focus=null,pull=0,cropTop=0,pullTimer;
const focusRoom=()=>stacked()?globalThis.innerHeight-(document.querySelector('header').offsetHeight||57)-($('mBar').offsetHeight||45)-64:$('mViewport').clientHeight||600;
function syncFocus(){
  const t=currentView()==='missions'&&detail?.kind==='tasks'?state.tasks.find(t=>t.id===detail.id):null;
  if(!t){if(!focus)return false;scale=focus.back;focus=null;return true}
  const changed=focus?.id!==t.id,fitted=changed||scale<=focus.min*1.001,min=Math.max(3,Math.min(320,(focusRoom()-FOCUS_PAD*2)/(day(t.end)-day(t.start)+1)));
  focus={id:t.id,back:focus?focus.back:scale,min};if(fitted||scale<min)scale=min;return changed;
}
function focusRange(){const t=state.tasks.find(t=>t.id===focus.id),top=TOP+(day(t.start)-origin)*scale-FOCUS_PAD,bottom=TOP+(day(t.end)+1-origin)*scale+FOCUS_PAD,h=focusRoom();return bottom-top<=h+1?{top,bottom,lo:Math.max(0,(top+bottom-h)/2),hi:Math.max(0,(top+bottom-h)/2)}:{top,bottom,lo:Math.max(0,top),hi:bottom-h}}
function holdFocus(){if(!focus||stacked())return;const vp=$('mViewport'),{lo,hi}=focusRange(),y=Math.max(lo,Math.min(hi,vp.scrollTop));if(Math.abs(y-vp.scrollTop)>1)vp.scrollTop=y}
// 그린 뒤에 보이는 범위와 앞뒤 작업 안내를 맞춘다. 휴대폰은 화면 전체가 스크롤되므로 고른 작업만 남기고 잘라 보여 준다.
function frameFocus(moved){
  const vp=$('mViewport'),world=$('mWorld'),phone=stacked(),t=focus&&state.tasks.find(t=>t.id===focus.id);
  if(moved){setPull(0);if(t)vp.scrollLeft=0}
  const r=t&&focusRange();cropTop=t&&phone?r.top:0;vp.style.height=cropTop?r.bottom-r.top+'px':'';world.style.marginTop=cropTop?-cropTop+'px':'';
  $('mZoomOut').disabled=!!t&&scale<=focus.min*1.001;$('mToday').disabled=!!t&&(today()<day(t.start)||today()>day(t.end));
  for(const id of ['peekBefore','peekAfter'])$(id).classList.toggle('hidden',!t);
  if(!t)return;
  $('peekBefore').style.top=vp.offsetTop+'px';
  const {tasks,near}=missionTasks(),shown=[...tasks,...near].filter(x=>x.id!==t.id),before=shown.filter(x=>x.id===t.predecessor||x.start<t.start).sort((a,b)=>(b.id===t.predecessor)-(a.id===t.predecessor)||b.end.localeCompare(a.end)),after=shown.filter(x=>!before.includes(x)).sort((a,b)=>(b.predecessor===t.id)-(a.predecessor===t.id)||a.start.localeCompare(b.start));
  const fill=(id,name,list,linked,none)=>{const row=el('div','peek-row');for(const x of list.slice(0,3)){const v=look(x),b=el('button','peek-card '+v.cls);b.append(el('span','meta',linked(x)?name==='이전 작업'?'이 작업 바로 앞':'이 작업 다음':name),marked('b','',v.icon,x.title),el('span','meta',(x.owner||'담당 미정')+' · '+span(x)));b.onclick=()=>{openDetail('tasks',x.id);if(stacked())showFocus()};row.append(b)}if(!list.length)row.append(el('p','muted',none));$(id).replaceChildren(row)};
  fill('peekBefore','이전 작업',before,x=>x.id===t.predecessor,'이보다 먼저 하는 작업이 없습니다.');fill('peekAfter','이후 작업',after,x=>x.predecessor===t.id,'이다음에 하는 작업이 없습니다.');
  if(phone)scrollPeeks();else if(moved)vp.scrollTop=focusRange().lo;else holdFocus();
}
function peek(id,strength){const n=$(id),s=Math.max(0,Math.min(1,strength));n.style.opacity=s;n.style.filter=s<1?`blur(${((1-s)*3).toFixed(2)}px)`:'';n.classList.toggle('ready',s>.55)}
function setPull(v,ease=false){pull=v;clearTimeout(pullTimer);$('mBoard').classList.toggle('easing',ease);$('mWorld').style.transform=v?`translateY(${-v}px)`:'';if(stacked()&&focus)return;peek('peekBefore',-v/PULL_MAX/.8);peek('peekAfter',v/PULL_MAX/.8)}
function releasePull(wait=900){clearTimeout(pullTimer);if(pull)pullTimer=setTimeout(()=>setPull(0,true),wait)}
// 작업 안에서는 그대로 스크롤하고, 한계를 넘는 만큼은 끌수록 무거워진다.
function scrollFocus(d){
  const vp=$('mViewport'),{lo,hi}=focusRange();
  if(pull&&Math.sign(d)!==Math.sign(pull)){const rest=pull+d;if(Math.sign(rest)===Math.sign(pull)){setPull(rest);return releasePull()}d=rest;setPull(0)}
  const want=vp.scrollTop+d,y=Math.max(lo,Math.min(hi,want)),over=want-y;vp.scrollTop=y;
  if(Math.abs(over)>.5){setPull(Math.max(-PULL_MAX,Math.min(PULL_MAX,pull+over*.36*(1-Math.abs(pull)/PULL_MAX))));releasePull()}
}
// 휴대폰: 이전 작업은 타임라인 위에, 이후 작업은 아래에 있고 화면에 들어온 만큼 선명해진다.
function scrollPeeks(){if(!focus||!stacked())return;const a=$('peekBefore').getBoundingClientRect(),b=$('peekAfter').getBoundingClientRect(),top=$('mBar').getBoundingClientRect().bottom;peek('peekBefore',(a.bottom-top)/a.height);peek('peekAfter',(globalThis.innerHeight-64-b.top)/b.height)}
function showFocus(){if(focus)globalThis.scrollTo({top:globalThis.scrollY+$('mViewport').getBoundingClientRect().top-document.querySelector('header').offsetHeight-$('mBar').offsetHeight})}
// 상세 정보: 넓은 화면에서는 왼쪽 정보 구역에, 휴대폰에서는 화면 전체에 열린다. 기록은 내용(note)에 날짜와 이름을 붙여 쌓는다.
let detail=null;
const patch=(kind,id,change)=>{const next=structuredClone(state),item=next[kind].find(x=>x.id===id);if(!item)throw new Error('이미 삭제된 항목입니다.');Object.assign(item,change);return save(next)};
async function change(kind,id,values,message){try{await patch(kind,id,values);toast(message)}catch(e){toast(e.message)}}
function withRecord(note,text){const who=me(),line='['+md(iso(today()))+(who?' '+who:'')+'] '+text.trim(),all=[note,line].filter(Boolean).join('\n');if(all.length>3000)throw new Error('기록은 항목마다 3,000자까지 쌓을 수 있습니다. 수정하기에서 오래된 내용을 줄여 주세요.');return all}
// 이 작업 뒤에 이어진 작업을 끝까지 찾는다.
function followers(id){const found=[],queue=[id];while(queue.length){const now=queue.shift();for(const t of state.tasks)if(t.predecessor===now&&!found.includes(t)){found.push(t);queue.push(t.id)}}return found}
function openDetail(kind,id){if(!['dashboard','missions'].includes(currentView()))return openEditor(kind,id);detail={kind,id};hovered=null;if(kind==='tasks'){const t=state.tasks.find(t=>t.id===id);if(t)hiddenTeams.delete(teamOf(t))}hiddenGoals.delete(kind==='tasks'?state.tasks.find(t=>t.id===id)?.goal||'':id);renderDetail();draw();$('detail').scrollTop=0;const host=$(currentView()==='missions'?'missionInfo':'dashInfo');if(!stacked())host.scrollTop=0;$('detail').querySelector('button')?.focus({preventScroll:true});if(stacked()&&currentView()==='missions')globalThis.scrollTo?.(0,0)}
function closeDetail(){if(!detail)return;const at=focus?.id;detail=null;planDraft=null;renderDetail();draw();if(at)focusTask(at)}
// 세부 계획 세우기. 쓰던 내용은 다른 팀원의 저장으로 화면을 다시 그려도 남긴다.
let planDraft=null;
const savePlan=(id,edit)=>{const t=state.tasks.find(t=>t.id===id);if(!t)throw new Error('이미 삭제된 항목입니다.');return patch('tasks',id,{steps:edit(structuredClone(t.steps||[]))})};
function planSection(t){
  const steps=stepsOf(t),box=el('section');box.id='plan';box.append(el('h2','','세부 계획'+(steps.length?' · '+steps.length+'개 중 '+steps.filter(s=>s.done).length+'개 완료':'')));
  if(planDraft?.task!==t.id){const last=steps.at(-1),next=last?iso(Math.min(day(last.end)+1,day(t.end))):t.start;planDraft={task:t.id,id:null,title:'',start:next<t.start?t.start:next,end:next<t.start?t.start:next}}
  const d=planDraft,run=async(edit,message)=>{try{await savePlan(t.id,edit);toast(message)}catch(e){toast(e.message)}};
  for(const s of steps){
    const row=el('div','plan-row'+(d.id===s.id?' editing':'')),tick=el('input'),name=el('button','link'),del=el('button','link danger-link','삭제');tick.type='checkbox';tick.checked=s.done;tick.setAttribute('aria-label',s.title+' 완료');
    tick.onchange=()=>run(all=>all.map(x=>x.id===s.id?{...x,done:tick.checked}:x),tick.checked?'단계를 완료했습니다.':'다시 진행 중으로 바꿨습니다.');
    name.append(el('b',s.done?'struck':'',s.title),el('span','muted',span(s)+(outside(s,t)?' · 작업 기간 밖':!s.done&&day(s.end)<today()?' · 기한 지남':'')));name.title='눌러서 고치기';
    name.onclick=()=>{planDraft={task:t.id,id:s.id,title:s.title,start:s.start,end:s.end};renderDetail();$('planTitle').focus()};
    del.setAttribute('aria-label',s.title+' 삭제');del.onclick=()=>{if(!confirm('‘'+s.title+'’ 단계를 삭제할까요?'))return;if(d.id===s.id)planDraft=null;run(all=>all.filter(x=>x.id!==s.id),'단계를 삭제했습니다.')};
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
  const host=$(view==='missions'?'missionInfo':'dashInfo');for(const id of ['dashInfo','missionInfo'])$(id).classList.toggle('has-detail',!!item&&$(id)===host);
  box.classList.toggle('hidden',!item);if(!item)return box.replaceChildren();
  // 다른 팀원의 저장으로 다시 그려도 쓰던 기록은 남긴다.
  const typing=$('recordText'),draft=typing&&box.dataset.item===item.id?typing.value:'',focused=typing&&document.activeElement===typing,planFocus=['planTitle','planStart','planEnd'].find(id=>document.activeElement&&document.activeElement===$(id));box.dataset.item=item.id;
  if(box.parentNode!==host)host.append(box);
  const {kind,id}=detail,back=el('button','link','← 전체 정보로');back.onclick=closeDetail;back.style.justifySelf='start';
  const head=el('div'),facts=el('dl','facts'),fact=(name,...value)=>{const d=el('div'),dd=el('dd');dd.append(...value);d.append(el('dt','',name),dd);facts.append(d)};
  const jump=(k,x)=>{const b=el('button','link',x.title);b.onclick=()=>openDetail(k,x.id);return b},section=(name,...nodes)=>{const s=el('section');s.append(el('h2','',name),...nodes);return s};
  const parts=[back,head,facts];
  // 휴대폰의 내 임무는 위에 작업 정보, 아래에 이 작업만 또렷한 타임라인이 이어진다.
  if(view==='missions'&&kind==='tasks'){const bar=el('div','between'),down=el('button','back only-phone','이 작업의 타임라인 ↓');down.onclick=showFocus;bar.append(back,down);parts[0]=bar}
  if(kind==='tasks'){
    const v=look(item),pred=state.tasks.find(t=>t.id===item.predecessor),next=state.tasks.filter(t=>t.predecessor===id),goal=state.goals.find(g=>g.id===item.goal);
    head.append(marked('span','badge '+v.cls,v.icon,v.label),el('h1','',item.title));
    fact('담당자',item.owner||'담당 미정');fact('기간',span(item)+' ('+(day(item.end)-day(item.start)+1)+'일)');
    fact('앞 작업',pred?jump('tasks',pred):'없음');fact('다음 작업',...(next.length?next.map(t=>jump('tasks',t)):['없음']));if(goal)fact('목표',jump('goals',goal));
    const seg=el('div','segments');for(const name of Object.keys(colors)){const b=el('button','',name);b.setAttribute('aria-pressed',item.status===name?'true':'false');b.onclick=()=>item.status===name||change('tasks',id,{status:name},'상태를 ‘'+name+'’(으)로 바꿨습니다.');seg.append(b)}
    parts.push(section('상태',seg),planSection(item));
    const after=item.status==='완료'?[]:followers(id);
    if(after.length){const list=el('div');for(const t of after){const b=el('button','line');b.append(el('span','',t.title),el('span','muted',(t.owner||'담당 미정')+' · '+span(t)));b.onclick=()=>openDetail('tasks',t.id);list.append(b)}parts.push(section((isLate(item)?(today()-day(item.end))+'일 지났습니다. ':'')+'늦어지면 함께 밀릴 수 있는 일 '+after.length+'개',list))}
  }else if(kind==='goals'){
    const mine=state.tasks.filter(t=>t.goal===id),done=mine.filter(t=>t.status==='완료').length;
    head.append(marked('span','badge '+(item.done?'st-done':'st-doing'),item.done?'done':'goal',item.done?'달성':'목표'),el('h1','',item.title));fact('마감',item.due);fact('진행',mine.length+'개 중 '+done+'개 완료');
    const list=el('div');for(const t of mine){const b=el('button','line');b.append(marked('span','',look(t).icon,t.title),el('span','muted',(t.owner||'담당 미정')+' · '+span(t)));b.onclick=()=>openDetail('tasks',t.id);list.append(b)}if(!mine.length)list.append(el('p','muted','이 목표에 연결된 작업이 없습니다.'));
    parts.push(section('연결된 작업',list));const b=el('button','',item.done?'다시 진행 중으로':'목표 달성으로 표시');b.onclick=()=>change('goals',id,{done:!item.done},item.done?'다시 진행 중으로 바꿨습니다.':'목표를 달성으로 표시했습니다.');parts.push(b);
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
// 대시보드 왼쪽 정보: 목표 진행, 먼저 확인할 것, 지금 하는 일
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
function field(name,title,value,type='text',options=[]){const label=el('label','',title);let input;if(type==='textarea')input=el('textarea');else if(type==='select'){input=el('select');for(const [v,t]of options){const o=el('option','',t);o.value=v;input.append(o)}}else{input=el('input');input.type=type}input.name=name;input.value=value??'';if(name==='title')input.required=true;if(type==='date')input.required=true;if(type==='checkbox')input.checked=!!value;label.append(input);return label}
function openEditor(kind,id){if(!state)return;const item=kind==='project'?state.project:state[kind].find(x=>x.id===id)||{};editing={kind,id};$('listing').close();$('error').textContent='';$('formTitle').textContent={project:'프로젝트 편집',goals:'목표',tasks:'작업',decisions:'결정 요청'}[kind]+(kind==='project'?'':id?' 편집':' 추가');const f=$('fields');f.replaceChildren();f.append(field('title','제목',item.title));if(kind==='project'){f.append(field('purpose','목적',item.purpose,'textarea'),field('success','성공 조건',item.success,'textarea'))}if(kind==='project'||kind==='tasks'){f.append(field('start','시작일',item.start||iso(today()),'date'),field('end','종료일',item.end||iso(today()+3),'date'))}else f.append(field('due','기한',item.due||iso(today()+7),'date'),field('done','완료 / 결정 완료',item.done,'checkbox'));
if(kind==='tasks'){const owner=field('owner','담당자',item.owner);if(cloudMode)owner.children[0].setAttribute('list','teamNames');f.append(owner,field('status','상태',item.status||'예정','select',Object.keys(colors).map(v=>[v,v])),field('predecessor','선행 작업 (완료 후 시작)',item.predecessor,'select',[['','없음'],...state.tasks.filter(t=>t.id!==id).map(t=>[t.id,t.title])]),field('goal','연결 목표',item.goal,'select',[['','없음'],...state.goals.map(g=>[g.id,g.title])]));const pred=state.tasks.find(t=>t.id===item.predecessor);if(pred)f.append(el('p','detail-info','선행 작업 종료: '+pred.end+' · '+pred.title))}if(kind!=='project')f.append(field('note',kind==='decisions'?'배경·선택지·관련 의견':'내용·진행 상황',item.note,'textarea'));$('remove').classList.toggle('hidden',!id||kind==='project');$('editor').showModal()}
$('form').onsubmit=async e=>{e.preventDefault();const next=structuredClone(state),data=Object.fromEntries(new FormData(e.target));for(const name of ['done'])if(e.target.elements[name])data[name]=e.target.elements[name].checked;const {kind,id}=editing;if(kind==='project')next.project={...next.project,...data};else{data.id=id||crypto.randomUUID();const i=next[kind].findIndex(x=>x.id===id);if(i<0)next[kind].push(data);else{const old=next[kind][i];next[kind][i]={...old,...data};if(old.steps?.length)next[kind][i].steps=movedSteps(old,data)}}try{await save(next);$('editor').close();toast('저장했습니다.')}catch(err){$('error').textContent=err.message}};
$('remove').onclick=async()=>{const {kind,id}=editing;if(!confirm('이 항목을 삭제할까요? 연결된 목표·선행 작업 참조도 해제됩니다.'))return;const next=structuredClone(state);next[kind]=next[kind].filter(x=>x.id!==id);for(const t of next.tasks){if(kind==='goals'&&t.goal===id)t.goal='';if(kind==='tasks'&&t.predecessor===id)t.predecessor=''}try{await save(next);$('editor').close()}catch(e){$('error').textContent=e.message}};
function listing(title,items,kind){$('listTitle').textContent=title;$('listItems').replaceChildren();for(const t of items){const row=el('div','list-item');const b=el('button','',(t.done?'완료 · ':'')+t.title+' · '+(t.due||t.end));b.onclick=()=>{$('listing').close();if(kind==='tasks')focusTask(t.id);openDetail(kind,t.id)};row.append(b);$('listItems').append(row)}if(!items.length)$('listItems').append(el('p','muted','해당 항목이 없습니다.'));$('listing').showModal()}
// 넓은 화면은 타임라인 안에서, 휴대폰은 화면 전체가 스크롤된다.
const activeTimeline=()=>currentView()==='missions'?$('mViewport'):viewport;
const topOffset=vp=>vp.getBoundingClientRect().top-(document.querySelector('header').offsetHeight+50);
function showDay(d,share=.35){const vp=activeTimeline(),y=TOP+(d-origin)*scale;if(stacked())globalThis.scrollTo({top:Math.max(0,globalThis.scrollY+topOffset(vp)+y-cropTop-globalThis.innerHeight*share/2)});else vp.scrollTop=Math.max(0,y-vp.clientHeight*share)}
function focusTask(id){const t=state.tasks.find(t=>t.id===id);if(t&&!stacked())showDay(day(t.start),.15)}
function zoom(factor,anchor){const vp=activeTimeline(),phone=stacked(),crop=cropTop,at=phone?globalThis.innerHeight*.3-topOffset(vp)+crop:vp.scrollTop+(anchor??=vp.clientHeight*.35),dateAt=origin+(at-TOP)/scale;scale=Math.max(focus?focus.min:3,Math.min(focus?Math.max(220,focus.min*2):220,scale*factor));setPull(0);draw();const y=TOP+(dateAt-origin)*scale;if(phone){if(at>crop)globalThis.scrollBy(0,y-cropTop-at+crop)}else{vp.scrollTop=y-anchor;holdFocus()}}
$('legend').replaceChildren(...[['st-done','done','완료'],['st-late','late','기한 지남'],['st-doing','doing','진행 중'],['st-todo','todo','예정'],['st-block','block','차단']].map(([cls,kind,text])=>marked('span','badge '+cls,kind,text)),...$('legend').children);
for(const [id,by] of [['byGoal','goal'],['byTeam','team']])$(id).onclick=()=>{if(groupBy!==by)spot=null;groupBy=by;draw()};
$('focusRisk').onclick=()=>{riskOnly=!riskOnly;spot=null;draw()};$('panLeft').onclick=()=>viewport.scrollBy({left:-180,behavior:'smooth'});$('panRight').onclick=()=>viewport.scrollBy({left:180,behavior:'smooth'});
$('zoomIn').onclick=$('mZoomIn').onclick=()=>zoom(1.4);$('zoomOut').onclick=$('mZoomOut').onclick=()=>zoom(1/1.4);$('today').onclick=$('mToday').onclick=()=>state&&showDay(today());
$('fit').onclick=()=>{if(!state)return;const h=stacked()?globalThis.innerHeight-220:viewport.clientHeight;scale=Math.max(3,Math.min(150,(h-TOP*2)/(endDay-origin)));draw();showDay(origin,0)};
for(const vp of [viewport,$('mViewport')]){let drag=null;vp.addEventListener('wheel',e=>{if(e.ctrlKey){e.preventDefault();zoom(e.deltaY<0?1.12:1/1.12,e.clientY-vp.getBoundingClientRect().top)}else if(focus&&vp===$('mViewport')&&!stacked()&&!e.shiftKey){e.preventDefault();vp.scrollLeft+=e.deltaX;scrollFocus(e.deltaY*(e.deltaMode===1?16:1))}},{passive:false});
vp.addEventListener('pointerdown',e=>{if(e.button!==0||e.pointerType!=='mouse'||e.target.closest('button'))return;drag={x:e.clientX,y:e.clientY,left:vp.scrollLeft,top:vp.scrollTop};vp.setPointerCapture(e.pointerId);vp.classList.add('dragging')});vp.addEventListener('pointermove',e=>{if(drag){vp.scrollLeft=drag.left+drag.x-e.clientX;if(focus&&vp===$('mViewport')&&!stacked()){scrollFocus((drag.last??drag.y)-e.clientY);drag.last=e.clientY}else vp.scrollTop=drag.top+drag.y-e.clientY}});for(const event of ['pointerup','pointercancel'])vp.addEventListener(event,()=>{drag=null;vp.classList.remove('dragging')})}
// 글쇠나 스크롤 막대로 움직여도 고른 작업을 벗어나지 않는다. 손가락으로 끄는 태블릿은 직접 받아 처리한다.
$('mViewport').addEventListener('scroll',holdFocus);
{let y=null;const vp=$('mViewport');vp.addEventListener('touchstart',e=>{y=e.touches.length===1?e.touches[0].clientY:null},{passive:true});vp.addEventListener('touchmove',e=>{if(y===null||!focus||stacked())return;e.preventDefault();scrollFocus(y-e.touches[0].clientY);y=e.touches[0].clientY},{passive:false});vp.addEventListener('touchend',()=>{y=null;releasePull()})}
for(const id of ['peekBefore','peekAfter']){$(id).onpointerenter=()=>clearTimeout(pullTimer);$(id).onpointerleave=()=>releasePull(300)}
if(typeof globalThis.addEventListener==='function'){globalThis.addEventListener('scroll',()=>{scrollPeeks();placeNames()},{passive:true});let width=globalThis.innerWidth;globalThis.addEventListener('resize',()=>{measureHead();if(width!==globalThis.innerWidth||focus&&!stacked()){width=globalThis.innerWidth;draw()}});globalThis.addEventListener('keydown',e=>{if(e.key==='Escape'&&detail&&!document.querySelector('dialog[open]'))closeDetail()})}
function measureHead(){document.documentElement?.style.setProperty('--head',document.querySelector('header').offsetHeight+'px')}
// 휴대폰은 화면 전체가 스크롤되므로, 팀 이름이 위에 붙은 도구 줄 바로 아래에 머물게 직접 맞춘다.
function placeNames(){const bar=document.querySelector('#dashboardView .toolbar');if(!world.querySelector?.('.band-name')||!bar?.getBoundingClientRect)return;world.style.setProperty('--names',4+(stacked()?Math.max(0,Math.round(bar.getBoundingClientRect().bottom-viewport.getBoundingClientRect().top)):0)+'px')}
$('editProject').onclick=()=>openEditor('project');$('addGoal').onclick=()=>openEditor('goals');$('addTask').onclick=()=>openEditor('tasks');$('addDecision').onclick=()=>openEditor('decisions');$('cancel').onclick=()=>$('editor').close();$('closeList').onclick=()=>$('listing').close();$('openDecisions').onclick=$('homeDecisions').onclick=()=>listing('결정 요청',[...state.decisions].sort((a,b)=>a.done-b.done||a.due.localeCompare(b.due)),'decisions');$('showIssues').onclick=$('homeIssues').onclick=()=>listing('늦음·차단 작업',issues(),'tasks');$('reload').onclick=load;
$('export').onclick=()=>{if(!state){toast('먼저 대시보드를 불러와주세요.');return}if(!localMode&&!cloudMode){location.href=new URL('projects/'+encodeURIComponent(projectId)+'/export',api).href;return}const url=URL.createObjectURL(new Blob([JSON.stringify(state,null,2)],{type:'application/json'})),link=el('a');link.href=url;link.download='project-backup.json';document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000)};$('import').onclick=()=>$('file').click();$('file').onchange=async e=>{const f=e.target.files[0];if(!f)return;try{if(f.size>2_000_000)throw new Error('2MB 이하의 백업 파일을 선택하세요.');const next=JSON.parse(await f.text());if(!confirm('현재 내용을 백업 파일의 내용으로 교체할까요? 필요하면 먼저 백업 저장을 누르세요.'))return;await save(next);toast('백업을 불러왔습니다.')}catch(err){toast(err.message)}finally{e.target.value=''}};
if(localMode){$('storageNote').textContent='브라우저에 저장 · 백업 파일로 코랩에 옮기기';}
// 앱 틀: 내 프로젝트 목록 → 프로젝트별 처음 시작 창 → 하위 창(대시보드·개인별 임무).
// 팀 채팅은 앱 밖 Discord에서 한다. 로그인이 없는 방식에서는 '내 계정'에서 이름을 직접 정한다.
let projects=[],projectId=null;
const VIEWS={login:'loginView',projects:'projectsView',home:'homeView',dashboard:'dashboardView',missions:'missionView'},meKey='pm-system-me:'+location.pathname;
function parseHash(){const [a,b]=(location.hash||'').replace('#','').split('/');if(a==='join'&&b)return {pid:null,view:'projects',invite:decodeURIComponent(b)};if(!a||a==='projects')return {pid:null,view:'projects'};return {pid:decodeURIComponent(a),view:b&&!['projects','login'].includes(b)&&Object.hasOwn(VIEWS,b)?b:'home'}}
function currentView(){return parseHash().view}
let currentShown='';
function showView(v){if(v!==currentShown)$('projectDialog').close();currentShown=v;for(const [name,id] of Object.entries(VIEWS))$(id).classList.toggle('hidden',name!==v);$('headChips').classList.toggle('hidden',v==='projects'||v==='login'||!state);document.querySelector('header').classList.toggle('hidden',v==='login');document.body.classList.toggle('in-project',v!=='projects'&&v!=='login');$('projectTabs').classList.toggle('hidden',v==='projects'||v==='login');$('account').classList.toggle('hidden',v!=='projects');$('chatLink').classList.toggle('hidden',cloudMode);$('crumb').textContent=v==='projects'||!state?'':state.project.title;for(const t of document.querySelectorAll('.tab'))t.setAttribute('aria-current',t.dataset.view===v?'page':'false');if(v==='login')return;if(v==='projects')renderProjects();else if(!state)return;else{renderDetail();if(v==='home')renderHome();else{if(v==='missions')renderMissions();draw();const place=projectId+'/'+v;if(placed!==place&&!stacked())showDay(today());placed=place}}measureHead()}
let placed='';
function go(v,pid=projectId){detail=null;location.hash=v==='projects'?'projects':encodeURIComponent(pid)+'/'+v;return route()}
async function route(){if(cloudMode&&!cloud.signedIn){projectId=null;state=undefined;return showView('login')}const {pid,view,invite}=parseHash();if(invite)return acceptInvite(invite);if(!pid){projectId=null;state=undefined;clearTimeout(inboxTimer);showView('projects');return refreshProjects()}
if(pid!==projectId||!state){projectId=pid;state=undefined;detail=null;placed='';chosenMember=null;hovered=null;riskOnly=false;hiddenGoals=new Set();hiddenTeams=new Set();spot=null;inbox=null;seenProposed=null;team=null;renderTeam();renderInbox();try{state=await request(statePath());groupBy=teamsOf().length?'team':'goal';render();loadInbox();loadTeam()}catch(e){toast(e.message);location.hash='projects';projectId=null;showView('projects');return refreshProjects()}}showView(view);if(stacked()&&typeof globalThis.scrollTo==='function')globalThis.scrollTo(0,0)}
for(const t of document.querySelectorAll('.tab'))t.onclick=()=>go(t.dataset.view);
$('brand').onclick=()=>go('projects');$('goDashboard').onclick=()=>go('dashboard');$('goMissions').onclick=()=>go('missions');
if(typeof globalThis.addEventListener==='function')globalThis.addEventListener('hashchange',()=>route());
function stat(n,label){const s=el('span');s.append(el('strong','',String(n)),label);return s}
function me(){if(cloudMode)return cloud.name;try{return (localStorage.getItem(meKey)||'').trim()}catch(_){return ''}}
const lateTasks=s=>s.tasks.filter(t=>t.status==='차단'||(t.status!=='완료'&&day(t.end)<today()));
// 내 프로젝트 목록: 프로젝트마다 기간, 내 임무, 결정 대기를 보여 주고 누르면 그 프로젝트의 처음 시작 창으로 간다.
async function refreshProjects(){try{projects=await request('projects');renderProjects()}catch(e){toast(e.message);$('projectList').replaceChildren(el('p','error',e.message))}}
function renderProjects(){const who=me();const names=[...new Set(projects.flatMap(p=>p.state.tasks.map(t=>(t.owner||'').trim())).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'ko'));$('meOptions').replaceChildren(...names.map(n=>{const o=el('option');o.value=n;return o}));
const mine=p=>p.state.tasks.filter(t=>who&&(t.owner||'').trim()===who);const sorted=[...projects].sort((a,b)=>(mine(b).length>0)-(mine(a).length>0));$('projectList').replaceChildren();
for(const p of sorted){const s=p.state,my=mine(p),late=new Set(lateTasks(s).map(t=>t.id)),b=el('button','entry project-card');b.append(el('span','eyebrow',s.project.start+' ~ '+s.project.end),el('b','',s.project.title),el('span','muted purpose-line',s.project.purpose));const st=el('span','entry-stats');if(who)st.append(stat(my.filter(t=>t.status!=='완료').length,'내 임무'),stat(my.filter(t=>late.has(t.id)).length,'내 늦음·차단'));st.append(stat(s.decisions.filter(d=>!d.done).length,'결정 대기'),stat(s.tasks.length,'전체 작업'));const count=s.tasks.filter(t=>t.status==='완료').length;
const meter=el('progress');meter.max=s.tasks.length||1;meter.value=count;meter.setAttribute('aria-label','작업 완료율');
b.append(st,meter,el('span','muted',count+' / '+s.tasks.length+' 완료'));b.onclick=()=>go('home',p.id);$('projectList').append(b)}
drawQueue();projectNote(who);
}
let filterMode=0,expanded=false;
$('finder').oninput=()=>{if($('finder').value&&filterMode===0)filterMode=3;expanded=false;drawQueue()};
$('clearFind').onclick=()=>{$('finder').value='';filterMode=0;expanded=false;drawQueue()};
function drawQueue(){
const who=me(),q=($('finder').value||'').trim().toLowerCase(),all=projects.flatMap(p=>p.state.tasks.map(t=>({p,t}))).filter(({p,t})=>[p.state.project.title,t.title,t.owner].join(' ').toLowerCase().includes(q));
const modes=[['내 할 일',t=>who&&t.owner?.trim()===who&&t.status!=='완료'],['지연·차단',t=>isLate(t)||t.status==='차단'],['오늘 마감',t=>day(t.end)===today()&&t.status!=='완료'],['전체',()=>true]];
const active=filterMode;
$('filters').replaceChildren();
modes.forEach(([title,test],i)=>{const b=el('button','back',title+'  '+all.filter(({t})=>test(t)).length);b.setAttribute('aria-pressed',active===i);b.onclick=()=>{filterMode=i;expanded=false;drawQueue();$('filters').children[i]?.focus()};$('filters').append(b)});
const rows=all.filter(({t})=>modes[active][1](t)).sort((a,b)=>(a.t.status==='완료')-(b.t.status==='완료')||a.t.end.localeCompare(b.t.end));
$('myWorkPanel').classList.remove('hidden');$('queueTitle').textContent=modes[active][0]+' · 마감일순';
const box=$('myWork');box.replaceChildren();
if(!rows.length)box.append(el('p','muted',q?'일치하는 작업이 없습니다.':active===0&&!who?'오른쪽 위 ‘내 계정’에서 이름을 정하면 내 할 일이 보입니다.':'해당 작업이 없습니다.'));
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
$('account').onclick=()=>{$('me').value=me();$('accountError').textContent='';$('accountLogin').classList.toggle('hidden',!cloudMode);if(cloudMode)$('accountEmail').textContent=cloud.email||'이메일 정보 없음';$('accountDialog').showModal()};
$('closeAccount').onclick=()=>$('accountDialog').close();
// 프로젝트 설정: 팀 채팅 연결과 팀원. 프로젝트 홈에서만 연다.
function openProjectSettings(){renderGroups();$('projectDialog').showModal()}
$('projectSettings').onclick=openProjectSettings;
$('closeProjectSettings').onclick=()=>$('projectDialog').close();
// 사이드바 바깥을 누르면 닫는다.
for(const d of [$('accountDialog'),$('projectDialog')])d.onpointerdown=e=>{if(e.target===d&&e.clientX<d.getBoundingClientRect().left)d.close()};
$('accountForm').onsubmit=async e=>{
  e.preventDefault();const name=$('me').value.trim(),save=$('saveName');$('accountError').textContent='';
  if(name===me())return $('accountDialog').close();
  save.disabled=true;
  try{
    if(cloudMode)await cloud.rename(name);else try{localStorage.setItem(meKey,name)}catch(_){throw new Error('이 브라우저에 이름을 저장하지 못했습니다.')}
    $('accountDialog').close();toast('이름을 바꿨습니다.');
    if(state){render();loadTeam()}else renderProjects();
  }catch(err){$('accountError').textContent=err.message}finally{save.disabled=false}
};
$('logoutOthers').onclick=async()=>{const b=$('logoutOthers');b.disabled=true;$('accountError').textContent='';try{await cloud.logoutOthers();toast('다른 기기에서 모두 로그아웃했습니다.')}catch(e){$('accountError').textContent=e.message}finally{b.disabled=false}};
// 새 프로젝트는 이름부터 받는다. 같은 이름이 이미 있으면 구별되도록 막는다.
$('newProject').onclick=()=>{$('newProjectTitle').value='';$('newProjectError').textContent='';$('newProjectDialog').showModal()};
$('newProjectCancel').onclick=()=>$('newProjectDialog').close();
async function createProject(title){title=(title||'').trim();if(!title)throw new Error('프로젝트 이름을 입력하세요.');if(projects.some(p=>p.state.project.title.trim()===title))throw new Error('같은 이름의 프로젝트가 이미 있습니다. 다른 이름을 입력하세요.');const created=await request('projects',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({title})});projects.push(created);await go('home',created.id);return created}
$('newProjectForm').onsubmit=async e=>{e.preventDefault();try{await createProject($('newProjectTitle').value);$('newProjectDialog').close();toast('프로젝트를 만들었습니다. 목적과 기간은 대시보드의 프로젝트 편집에서 바꿀 수 있습니다.')}catch(err){$('newProjectError').textContent=err.message}};
// 처음 시작 창: 두 하위 창(대시보드·개인별 임무)으로 가는 입구와 지금 확인할 일.
function renderHome(){if(!state)return;const p=state.project;$('homeTitle').textContent=p.title;$('homeMeta').textContent=p.start+' ~ '+p.end;
const late=issues(),pending=state.decisions.filter(d=>!d.done);$('dashStats').replaceChildren(stat(state.goals.length,'목표'),stat(state.tasks.length,'작업'));
const list=members(),saved=savedMember(),who=list.includes(saved)?saved:(list[0]??'');$('missionEntryTitle').textContent=list.length?(who||'담당 미정')+' 님의 임무':'내 임무';$('missionStats').replaceChildren();if(list.length){for(const [title,,items] of missionGroups(who).slice(0,3))$('missionStats').append(stat(items.length,title))}else $('missionStats').append(el('span','','담당자가 지정된 작업이 없습니다'));
const todo=[...late.map(t=>({kind:'tasks',id:t.id,title:t.title,when:t.end,label:t.status==='차단'?'차단':'기한 지남'})),...pending.map(d=>({kind:'decisions',id:d.id,title:d.title,when:d.due,label:'결정 대기'}))].sort((a,b)=>a.when.localeCompare(b.when)).slice(0,6);
$('homeTodo').replaceChildren();for(const t of todo){const b=el('button','line');b.append(el('span','',t.title),el('span','muted',t.label+' · '+t.when));b.onclick=()=>openEditor(t.kind,t.id);$('homeTodo').append(b)}if(!todo.length)$('homeTodo').append(el('p','muted','늦거나 막힌 작업이나 결정 대기가 없습니다.'))}
function members(){return [...new Set([...(cloudMode?[cloud.name]:[]),...state.tasks.map(t=>(t.owner||'').trim())])].sort((a,b)=>a===''?1:b===''?-1:a.localeCompare(b,'ko'))}
let chosenMember=null;
function savedMember(){return chosenMember!==null?chosenMember:me()}
function missionGroups(who){const mine=state.tasks.filter(t=>(t.owner||'').trim()===who).sort((a,b)=>a.end.localeCompare(b.end)||a.title.localeCompare(b.title,'ko'));const late=new Set(issues().map(t=>t.id));return [['늦음·차단','mIssue',mine.filter(t=>late.has(t.id))],['진행 중','mDoing',mine.filter(t=>!late.has(t.id)&&t.status==='진행 중')],['예정','mTodo',mine.filter(t=>!late.has(t.id)&&t.status==='예정')],['완료','mDone',mine.filter(t=>t.status==='완료')]]}
// 타임라인에는 내 일만 놓는다. 앞뒤로 이어진 다른 사람의 일(near)은 작업을 골라 한계 밖으로 스크롤할 때만 알려 준다.
// 그 안내를 눌러 다른 사람의 작업을 골랐을 때는, 고른 동안만 그 작업도 함께 그린다.
function missionWho(){const list=members(),saved=savedMember();return list.includes(saved)?saved:(list[0]??'')}
function missionTasks(){const who=missionWho(),at=currentView()==='missions'&&detail?.kind==='tasks'?detail.id:null,tasks=state.tasks.filter(t=>(t.owner||'').trim()===who||t.id===at),ids=new Set(tasks.map(t=>t.id)),near=state.tasks.filter(t=>!ids.has(t.id)&&(ids.has(t.predecessor)||tasks.some(m=>m.predecessor===t.id)));return {tasks,near}}
// 지금 할 일 하나: 늦은 일, 진행 중인 일, 앞 작업이 끝난 예정 작업 순서로 고른다.
function renderNow(who){const box=$('nowTask');box.replaceChildren();const groups=missionGroups(who),done=t=>!t.predecessor||state.tasks.find(x=>x.id===t.predecessor)?.status==='완료',t=groups[0][2].find(isLate)||groups[1][2][0]||groups[2][2].find(done)||groups[0][2][0];if(!t)return;
const v=look(t),card=el('article','panel now '+v.cls),pred=state.tasks.find(x=>x.id===t.predecessor),next=state.tasks.filter(x=>x.predecessor===t.id&&x.status!=='완료'),row=el('div','row');card.append(el('div','muted','지금 할 일'),el('h1','',t.title),marked('p','',v.icon,v.label+' · '+md(t.end)+'까지'+(isLate(t)?' ('+(today()-day(t.end))+'일 지남)':'')));
const step=stepsOf(t).find(s=>!s.done);if(step)card.append(el('p','','다음 단계: '+step.title+' ('+span(step)+')'));
if(pred&&pred.status!=='완료')card.append(el('p','','먼저 끝나야 하는 일: '+pred.title+' ('+(pred.owner||'담당 미정')+')'));if(next.length)card.append(el('p','','끝나면 시작하는 일: '+next.map(x=>x.title+(x.owner?' ('+x.owner+')':'')).join(', ')));
const go1=el('button','primary',t.status==='진행 중'?'끝냈어요':'시작하기');go1.onclick=()=>change('tasks',t.id,{status:t.status==='진행 중'?'완료':'진행 중'},t.status==='진행 중'?'완료로 표시했습니다.':'진행 중으로 바꿨습니다.');const more=el('button','','자세히');more.onclick=()=>openDetail('tasks',t.id);row.style.marginTop='10px';row.append(go1,more);card.append(row);box.append(card)}
function renderMissions(){if(!state)return;const list=members(),sel=$('member'),saved=savedMember();const who=list.includes(saved)?saved:(list[0]??'');sel.replaceChildren();for(const m of list){const o=el('option','',m||'담당 미정');o.value=m;sel.append(o)}sel.value=who;renderNow(who);$('missionList').replaceChildren();if(!list.length){$('missionList').append(el('p','muted','아직 작업이 없습니다. 대시보드에서 작업을 추가하고 담당자를 지정하세요.'));for(const id of ['mIssue','mDoing','mTodo','mDone'])$(id).textContent='0';return}const goals=new Map(state.goals.map(g=>[g.id,g.title]));for(const [title,count,items] of missionGroups(who)){$(count).textContent=items.length;if(!items.length)continue;const g=el('section','group');g.append(el('h2','',title+' '+items.length));for(const t of items){const b=el('button','mission-item');b.style.setProperty?.('--task-color',colors[t.status]);b.append(el('b','',t.title),el('span','meta',span(t)+' · '+t.status+(planCount(t)&&' · '+planCount(t))+(t.goal&&goals.has(t.goal)?' · 목표: '+goals.get(t.goal):'')));b.onclick=()=>{focusTask(t.id);openDetail('tasks',t.id)};g.append(b)}$('missionList').append(g)}}
$('member').onchange=e=>{chosenMember=e.target.value;detail=null;renderDetail();renderMissions();draw();if(!stacked())showDay(today())};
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
const status=!inbox.discord_ready?'앱 서버에 Discord·Gemini 보안 비밀이 없습니다':!inbox.channel_id?'채널 연결 전':inbox.syncing?'가져오는 중… (1~2분)':inbox.last_error?'가져오기 실패: '+inbox.last_error:inbox.last_sync?(inbox.channel_name?'#'+inbox.channel_name+' ':'')+'연결됨 · 마지막 확인 '+kst(inbox.last_sync)+' · 10분마다 새 대화 확인':'연결됨 · 아직 가져오기 전';$('chatStatus').textContent=status;$('chatLink').textContent='팀 채팅 · Discord ('+(inbox.channel_id?'연결됨':'연결 전')+')';$('syncDiscord').disabled=!!inbox.syncing;
const proposed=inbox.candidates.filter(c=>c.status==='proposed').sort((a,b)=>(a.kind===b.kind?0:a.kind==='task'?-1:1)||(a.fields.due||'9').localeCompare(b.fields.due||'9'));$('inboxCount').textContent=proposed.length;const list=$('inboxList');list.replaceChildren();
const candRow=c=>{const row=el('div','cand'),info=el('div');info.append(el('b','',c.title));const f=c.fields||{},meta=[f.due&&'기한 '+f.due,f.owner_hint&&'담당 '+f.owner_hint].filter(Boolean).join(' · ');if(meta)info.append(el('div','meta',meta));if(f.description)info.append(el('div','meta',f.description));for(const e of (c.evidence||[]).slice(0,2)){if(!/^https:\/\/discord\.com\//.test(e.url||''))continue;const a=el('a','','대화 보기');a.href=e.url;a.target='_blank';a.rel='noopener';info.append(a,document.createTextNode(' '))}
const acts=el('div','acts'),ok=el('button','primary','추가'),no=el('button','','거절');ok.onclick=()=>decide(c,'accept');no.onclick=()=>decide(c,'reject');acts.append(ok,no);row.append(el('span','kind'+(c.kind==='goal'?' goal':''),c.kind==='goal'?'목표':'할 일'),info,acts);return row};list.append(...proposed.map(candRow));$('dashInboxPanel').classList.toggle('hidden',!proposed.length);$('dashInboxCount').textContent=proposed.length;$('dashInbox').replaceChildren(...proposed.slice(0,3).map(candRow));
if(!proposed.length)list.append(el('p','muted',inbox.channel_id?'지금 확인할 제안이 없습니다.':'오른쪽 위 ‘프로젝트 설정’에서 Discord 채널을 연결하면 대화에서 찾은 할 일이 여기에 뜹니다.'));
const handled=inbox.candidates.filter(c=>c.status!=='proposed').slice(-3).reverse();for(const c of handled)list.append(el('div','done-line',(c.status==='accepted'?'추가함 · ':'거절함 · ')+c.title));
const cl=$('conflictList');cl.replaceChildren();inbox.conflicts.forEach((c,i)=>{if(c.status==='resolved')return;const box=el('div','conflict');box.append(el('b','','확인 필요 · '),document.createTextNode(c.summary+' '));const ev=(c.evidence||[])[0];if(ev&&/^https:\/\/discord\.com\//.test(ev.url)){const a=el('a','','대화 보기');a.href=ev.url;a.target='_blank';a.rel='noopener';box.append(a,document.createTextNode(' '))}const done=el('button','','확인함');done.onclick=async()=>{try{setInbox(await post(inboxPath(),{action:'resolve_conflict',index:i,id:c.id}))}catch(e){toast(e.message)}};box.append(done);cl.append(box)});
const n=proposed.length,alert=$('discordAlert');if(alert){alert.classList.toggle('hidden',n<4);alert.textContent='나머지 '+(n-3)+'개 더 보기'}}
// 제안을 목표·작업 모양으로 바꾼다. 서버 방식에서는 dashboard/inbox.py의 to_item이 같은 일을 한다.
function proposalItem(c){const f=c.fields||{},links=(c.evidence||[]).slice(0,3).map(e=>e.url).filter(Boolean),note=[f.description,links.length&&'Discord 대화에서 추가 · 근거:',...links].filter(Boolean).join('\n').slice(0,3000),now=iso(today());
if(c.kind==='goal')return {title:c.title,note,done:false,due:f.due||state.project.end};
const end=f.due||iso(today()+7);return {title:c.title,note,start:end<now?end:now,end,owner:f.owner_hint||'',status:'예정',predecessor:'',goal:state.goals.some(g=>g.id===f.parent_goal_id)?f.parent_goal_id:''}}
async function decide(c,action){try{const r=await post(inboxPath(),{action,id:c.id,...(cloudMode&&action==='accept'?{item:proposalItem(c)}:{})});seenProposed?.delete(c.id);setInbox(r.inbox);if(r.state){state=r.state;render()}toast(action==='accept'?(c.kind==='goal'?'목표로':'작업으로')+' 추가했습니다: '+c.title:'거절했습니다. 같은 제안은 다시 뜨지 않습니다.')}catch(e){toast(e.message);loadInbox()}}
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
// 팀 나누기: 팀원과 작업 담당자마다 팀 이름을 적는다. 같은 이름을 적으면 같은 팀이다.
function renderGroups(){
  if(!state)return;const list=$('groupList'),teams=teamsOf();
  $('groupNames').replaceChildren(...teams.map(t=>{const o=el('option');o.value=t.name;return o}));
  if(list.contains?.(document.activeElement))return; // 적는 중에는 다시 그리지 않는다.
  const people=[...new Set([...(team?.members||[]).map(m=>m.name),...state.tasks.map(t=>(t.owner||'').trim()),...teams.flatMap(t=>t.members)])].filter(Boolean);
  list.replaceChildren(...people.map(person=>{
    const row=el('label','group-row'),input=el('input');input.value=teams.find(t=>t.members.includes(person))?.name||'';input.placeholder='팀 미정';input.maxLength=50;input.setAttribute('list','groupNames');
    input.onchange=async()=>{const next=structuredClone(state);next.project.teams=joinTeam(next.project.teams||[],person,input.value.trim());try{await save(next);toast('팀을 저장했습니다.')}catch(e){toast(e.message)}};
    row.append(el('span','',person),input);return row;
  }));
  if(!people.length)list.append(el('p','muted','작업에 담당자를 정하면 여기에 나옵니다.'));
}
function renderTeam(){
  renderGroups();
  $('teamPanel').classList.toggle('hidden',!cloudMode||!team);if(!team)return;
  const owner=team.members.some(m=>m.me&&m.role==='owner');
  $('teamList').replaceChildren();$('teamNames').replaceChildren(...team.members.map(m=>{const o=el('option');o.value=m.name;return o}));
  for(const m of team.members){
    const row=el('div','list-item');row.append(el('span','',m.name+(m.role==='owner'?' · 팀장':'')+(m.me?' (나)':'')));
    if(m.role!=='owner'&&(owner||m.me)){
      const b=el('button','danger',m.me?'나가기':'내보내기');
      b.onclick=async()=>{if(!confirm(m.me?'이 프로젝트에서 나갈까요? 다시 들어오려면 초대 링크가 필요합니다.':m.name+' 님을 내보낼까요? 이 프로젝트를 더 볼 수 없게 되고, 지금 초대 링크도 취소됩니다.'))return;try{await cloud.removeMember(projectId,m.id);if(m.me)return go('projects');await loadTeam()}catch(e){toast(e.message)}};
      row.append(b);
    }
    $('teamList').append(row);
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
if(cloudMode)startCloud();else route();
