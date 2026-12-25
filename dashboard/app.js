
'use strict';
let state,editing=null,busy=false,scale=46,origin,endDay,toastTimer;
const $=id=>document.getElementById(id), viewport=$('viewport'),world=$('world');
const DAY=86400000, day=s=>Date.parse(s+'T00:00:00Z')/DAY, iso=n=>new Date(n*DAY).toISOString().slice(0,10);
const today=()=>{const d=new Date();return day(d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0'))};
const colors={'완료':'#218a7a','진행 중':'#366af0','예정':'#71828e','차단':'#a76313'};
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
for(const k of ['title','purpose','success'])text(s.project[k],3000,k==='title');dates(s.project);
const ids=new Set();for(const kind of ['goals','tasks','decisions']){if(!Array.isArray(s[kind])||s[kind].length>500)throw new Error('항목은 종류별 500개까지 저장할 수 있습니다.');for(const item of s[kind]){if(!item||typeof item!=='object')throw new Error('항목 형식이 올바르지 않습니다.');text(item.id,100,true);text(item.title,200,true);text(item.note??'');if(ids.has(item.id))throw new Error('중복된 항목 ID입니다.');ids.add(item.id);if(kind==='tasks'){dates(item);text(item.owner??'',100);if(!Object.hasOwn(colors,item.status))throw new Error('작업 상태가 올바르지 않습니다.')}else{dateValue(item.due);if(typeof item.done!=='boolean')throw new Error('완료 상태가 올바르지 않습니다.')}}}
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
function toast(s){$('toast').textContent=s;$('toast').classList.remove('hidden');clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('toast').classList.add('hidden'),4500)}
async function request(path,options={}){if(localMode)return localRequest(path,options);if(cloudMode)return cloud.request(path,options,initialState);let r;try{r=await fetch(new URL(path,api),options)}catch(_){throw new Error('실행 서버에 연결하지 못했습니다. 코랩 런타임과 대시보드 실행 셀을 확인하세요.')}let b;try{b=await r.json()}catch(_){throw new Error('대시보드 연결이 만료되었거나 올바른 실행 링크가 아닙니다. 코랩에서 새 링크를 생성하세요.')}if(!r.ok)throw new Error(b.error||'요청에 실패했습니다.');return b}
const statePath=()=>'projects/'+encodeURIComponent(projectId)+'/state';
async function load(){if(!projectId)return refreshProjects();try{state=await request(statePath());render();$('saved').textContent=localMode?'파일 직접 실행 · 이 브라우저에 저장됩니다. 다른 기기와 공유되지 않으니 백업을 저장하세요.':cloudMode?'최신 상태를 불러왔습니다.':'저장된 상태를 불러왔습니다.'}catch(e){toast(e.message);$('saved').textContent=e.message}}
async function save(next){if(busy)throw new Error('저장 중입니다. 잠시 후 다시 시도하세요.');validateState(next);busy=true;try{state=await request(statePath(),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({state:next,revision:state.revision})});render();$('saved').textContent=(localMode?'브라우저 저장 완료 · ':cloudMode?'저장 완료 · 팀원에게도 보입니다 · ':'서버 저장 완료 · ')+new Date().toLocaleTimeString('ko-KR');return true}catch(e){if(!e.conflict)throw e;const clash=applyRemote(await request(statePath()));throw new Error(clash||'다른 팀원이 방금 먼저 저장했습니다. 최신 내용을 불러왔으니 다시 저장을 눌러 주세요.')}finally{busy=false}}
// 다른 팀원이 저장한 내용을 화면에 반영한다. 편집 중인 항목이 바뀌었으면 덮어쓰기 전에 알린다.
function applyRemote(next){const pick=s=>editing&&(editing.kind==='project'?s.project:s[editing.kind].find(x=>x.id===editing.id)),before=JSON.stringify(pick(state)),after=JSON.stringify(pick(next));state=next;render();if(!$('editor').open||!editing||(!editing.id&&editing.kind!=='project')||before===after)return '';return $('error').textContent=after?'다른 팀원이 방금 이 항목을 바꿨습니다. 저장하면 그 내용을 덮어씁니다. 바뀐 내용을 보려면 취소 후 다시 여세요.':'다른 팀원이 방금 이 항목을 삭제했습니다. 저장하면 다시 추가됩니다.'}
function issues(){return state.tasks.filter(t=>t.status==='차단'||(t.status!=='완료'&&day(t.end)<today()))}
function render(){const p=state.project;$('projectTitle').textContent=p.title;$('purpose').textContent=p.purpose;$('success').textContent='성공 조건 · '+(p.success||'미작성');$('period').textContent=p.start+' — '+p.end;$('goals').replaceChildren();for(const g of state.goals){const b=el('button','goal',(g.done?'✓ ':'')+g.title);b.onclick=()=>openEditor('goals',g.id);$('goals').append(b)}if(!state.goals.length)$('goals').append(el('span','muted','목표를 추가해 작업과 연결하세요.'));
const pending=state.decisions.filter(d=>!d.done);$('decisionCount').textContent=pending.length;$('issueCount').textContent=issues().length;$('alerts').replaceChildren();for(const d of pending.slice(0,2)){const b=el('button','notice',d.due+' · '+d.title);b.onclick=()=>openEditor('decisions',d.id);$('alerts').append(b)}draw();renderMissions();renderHome();$('crumb').textContent=p.title}
function draw(){if(!state)return;const dates=[day(state.project.start),day(state.project.end),...state.tasks.flatMap(t=>[day(t.start),day(t.end)])];origin=Math.min(...dates)-2;endDay=Math.max(...dates)+3;const width=Math.max(viewport.clientWidth,(endDay-origin)*scale+100);world.style.width=width+'px';world.replaceChildren();const ruler=el('div','ruler');world.append(ruler);$('range').textContent=iso(origin)+' — '+iso(endDay);$('zoom').textContent=Math.round(scale/46*100)+'%';
const tasks=[...state.tasks].sort((a,b)=>a.start.localeCompare(b.start)||a.id.localeCompare(b.id));const lanes=[[],[]],layout=[];tasks.forEach((t,i)=>{const side=i%2,x=50+(day(t.start)-origin)*scale,right=x+Math.max(240,(day(t.end)-day(t.start))*scale);let lane=lanes[side].findIndex(e=>e+18<=x);if(lane<0)lane=lanes[side].length;lanes[side][lane]=right;layout.push({t,side,lane,x})});const upper=Math.max(1,lanes[0].length),axis=90+upper*150,height=axis+Math.max(1,lanes[1].length)*150+90;world.style.height=height+'px';
for(let d=origin;d<=endDay;d++){const x=50+(d-origin)*scale,major=new Date(d*DAY).getUTCDay()===1;if(scale>=22||major){const g=el('div','grid'+(major?' major':''));g.style.left=x+'px';world.append(g)}if(scale>=70||scale>=28&&(d-origin)%2===0||scale<28&&major){const tick=el('div','tick',iso(d).slice(5).replace('-','.'));tick.style.left=x+'px';ruler.append(tick)}}
const axisEl=el('div','axis');axisEl.style.top=axis+'px';world.append(axisEl);
for(const [d,title] of [[day(state.project.start),'시작'],[day(state.project.end),'목표 기한']]){const x=50+(d-origin)*scale,n=el('div','milestone');n.style.left=x-6+'px';n.style.top=axis-5+'px';const label=el('div','milestone-label',title);label.style.left=x-12+'px';label.style.top=axis+15+'px';world.append(n,label)}
const nx=50+(today()-origin)*scale;if(nx>=0&&nx<width){const n=el('div','today');n.style.left=nx+'px';const label=el('div','today-label','오늘 '+iso(today()).slice(5));label.style.left=nx-26+'px';ruler.append(label);world.append(n)}
for(const {t,side,lane,x} of layout){const y=side?axis+60+lane*150:axis-145-lane*150,c=colors[t.status],stem=el('div','stem');stem.style.cssText=`left:${x}px;top:${Math.min(axis,side?y:y+106)}px;height:${Math.abs(axis-(side?y:y+106))}px;background:${c}`;const b=el('button','task');b.style.cssText=`left:${x}px;top:${y}px;--task-color:${c}`;b.append(el('span','status',t.status),el('b','',t.title),el('span','meta',t.start.slice(5)+' — '+t.end.slice(5)+' · '+(t.owner||'담당 미정')));if(scale>=35)b.append(el('span','note',t.note||'진행 내용을 작성하세요'));b.onclick=()=>openEditor('tasks',t.id);const dur=el('div','duration');dur.style.cssText=`left:${x}px;top:${y+119}px;width:${Math.max(4,(day(t.end)-day(t.start))*scale)}px;background:${c}`;world.append(stem,b,dur)}
if(!tasks.length){const e=el('div','empty');e.append(el('h2','','아직 작업이 없습니다.'),el('p','','목표와 프로젝트 제목을 작성하고 첫 작업을 추가하세요. 작업은 시작 날짜에 맞춰 중심선에 연결됩니다.'));world.append(e)}}
function field(name,title,value,type='text',options=[]){const label=el('label','',title);let input;if(type==='textarea')input=el('textarea');else if(type==='select'){input=el('select');for(const [v,t]of options){const o=el('option','',t);o.value=v;input.append(o)}}else{input=el('input');input.type=type}input.name=name;input.value=value??'';if(name==='title')input.required=true;if(type==='date')input.required=true;if(type==='checkbox')input.checked=!!value;label.append(input);return label}
function openEditor(kind,id){if(!state)return;const item=kind==='project'?state.project:state[kind].find(x=>x.id===id)||{};editing={kind,id};$('listing').close();$('error').textContent='';$('formTitle').textContent={project:'프로젝트 편집',goals:'목표',tasks:'작업',decisions:'결정 요청'}[kind]+(kind==='project'?'':id?' 편집':' 추가');const f=$('fields');f.replaceChildren();f.append(field('title','제목',item.title));if(kind==='project'){f.append(field('purpose','목적',item.purpose,'textarea'),field('success','성공 조건',item.success,'textarea'))}if(kind==='project'||kind==='tasks'){f.append(field('start','시작일',item.start||iso(today()),'date'),field('end','종료일',item.end||iso(today()+3),'date'))}else f.append(field('due','기한',item.due||iso(today()+7),'date'),field('done','완료 / 결정 완료',item.done,'checkbox'));
if(kind==='tasks'){const owner=field('owner','담당자',item.owner);if(cloudMode)owner.children[0].setAttribute('list','teamNames');f.append(owner,field('status','상태',item.status||'예정','select',Object.keys(colors).map(v=>[v,v])),field('predecessor','선행 작업 (완료 후 시작)',item.predecessor,'select',[['','없음'],...state.tasks.filter(t=>t.id!==id).map(t=>[t.id,t.title])]),field('goal','연결 목표',item.goal,'select',[['','없음'],...state.goals.map(g=>[g.id,g.title])]));const pred=state.tasks.find(t=>t.id===item.predecessor);if(pred)f.append(el('p','detail-info','선행 작업 종료: '+pred.end+' · '+pred.title))}if(kind!=='project')f.append(field('note',kind==='decisions'?'배경·선택지·관련 의견':'내용·진행 상황',item.note,'textarea'));$('remove').classList.toggle('hidden',!id||kind==='project');$('editor').showModal()}
$('form').onsubmit=async e=>{e.preventDefault();const next=structuredClone(state),data=Object.fromEntries(new FormData(e.target));for(const name of ['done'])if(e.target.elements[name])data[name]=e.target.elements[name].checked;const {kind,id}=editing;if(kind==='project')next.project=data;else{data.id=id||crypto.randomUUID();const i=next[kind].findIndex(x=>x.id===id);if(i<0)next[kind].push(data);else next[kind][i]=data}try{await save(next);$('editor').close();toast('저장했습니다.')}catch(err){$('error').textContent=err.message}};
$('remove').onclick=async()=>{const {kind,id}=editing;if(!confirm('이 항목을 삭제할까요? 연결된 목표·선행 작업 참조도 해제됩니다.'))return;const next=structuredClone(state);next[kind]=next[kind].filter(x=>x.id!==id);for(const t of next.tasks){if(kind==='goals'&&t.goal===id)t.goal='';if(kind==='tasks'&&t.predecessor===id)t.predecessor=''}try{await save(next);$('editor').close()}catch(e){$('error').textContent=e.message}};
function listing(title,items,kind){$('listTitle').textContent=title;$('listItems').replaceChildren();for(const t of items){const row=el('div','list-item');const b=el('button','',t.title+' · '+(t.due||t.end));b.onclick=()=>{if(kind==='tasks')focusTask(t.id);openEditor(kind,t.id)};row.append(b);$('listItems').append(row)}if(!items.length)$('listItems').append(el('p','muted','해당 항목이 없습니다.'));$('listing').showModal()}
function focusTask(id){const t=state.tasks.find(t=>t.id===id);if(t)viewport.scrollLeft=Math.max(0,50+(day(t.start)-origin)*scale-120)}
function zoom(factor,anchor=viewport.clientWidth/2){const dateAt=origin+(viewport.scrollLeft+anchor-50)/scale;scale=Math.max(3,Math.min(220,scale*factor));draw();viewport.scrollLeft=50+(dateAt-origin)*scale-anchor}
$('zoomIn').onclick=()=>zoom(1.4);$('zoomOut').onclick=()=>zoom(1/1.4);$('fit').onclick=()=>{if(!state)return;scale=Math.max(3,Math.min(150,(viewport.clientWidth-120)/(endDay-origin)));draw();viewport.scrollLeft=0};$('today').onclick=()=>viewport.scrollLeft=Math.max(0,50+(today()-origin)*scale-viewport.clientWidth/2);
viewport.addEventListener('wheel',e=>{if(e.ctrlKey){e.preventDefault();zoom(e.deltaY<0?1.12:1/1.12,e.clientX-viewport.getBoundingClientRect().left)}},{passive:false});let drag=null;viewport.addEventListener('pointerdown',e=>{if(e.button!==0||e.target.closest('button'))return;drag={x:e.clientX,y:e.clientY,left:viewport.scrollLeft,top:viewport.scrollTop};viewport.setPointerCapture(e.pointerId);viewport.classList.add('dragging')});viewport.addEventListener('pointermove',e=>{if(drag){viewport.scrollLeft=drag.left+drag.x-e.clientX;viewport.scrollTop=drag.top+drag.y-e.clientY}});for(const event of ['pointerup','pointercancel'])viewport.addEventListener(event,()=>{drag=null;viewport.classList.remove('dragging')});
$('editProject').onclick=()=>openEditor('project');$('addGoal').onclick=()=>openEditor('goals');$('addTask').onclick=()=>openEditor('tasks');$('addDecision').onclick=()=>openEditor('decisions');$('cancel').onclick=()=>$('editor').close();$('closeList').onclick=()=>$('listing').close();$('openDecisions').onclick=()=>listing('결정 요청',state.decisions,'decisions');$('showIssues').onclick=()=>listing('지연·차단 작업',issues(),'tasks');$('reload').onclick=load;
$('export').onclick=()=>{if(!state){toast('먼저 대시보드를 불러와주세요.');return}if(!localMode&&!cloudMode){location.href=new URL('projects/'+encodeURIComponent(projectId)+'/export',api).href;return}const url=URL.createObjectURL(new Blob([JSON.stringify(state,null,2)],{type:'application/json'})),link=el('a');link.href=url;link.download='project-backup.json';document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000)};$('import').onclick=()=>$('file').click();$('file').onchange=async e=>{const f=e.target.files[0];if(!f)return;try{if(f.size>2_000_000)throw new Error('2MB 이하의 백업 파일을 선택하세요.');const next=JSON.parse(await f.text());if(!confirm('현재 내용을 백업 파일의 내용으로 교체할까요? 필요하면 먼저 백업 저장을 누르세요.'))return;await save(next);toast('백업을 불러왔습니다.')}catch(err){toast(err.message)}finally{e.target.value=''}};
if(localMode){document.querySelector('footer span:last-child').textContent='브라우저에 저장 · 백업 파일로 코랩에 옮기기';}
// 앱 틀: 내 프로젝트 목록 → 프로젝트별 처음 시작 창 → 하위 창(대시보드·개인별 임무).
// 팀 채팅은 앱 밖 Discord에서 한다. 로그인 전까지는 '내 이름'을 직접 고른다.
let projects=[],projectId=null;
const VIEWS={login:'loginView',projects:'projectsView',home:'homeView',dashboard:'dashboardView',missions:'missionView'},meKey='pm-system-me:'+location.pathname;
function parseHash(){const [a,b]=(location.hash||'').replace('#','').split('/');if(a==='join'&&b)return {pid:null,view:'projects',invite:decodeURIComponent(b)};if(!a||a==='projects')return {pid:null,view:'projects'};return {pid:decodeURIComponent(a),view:b&&!['projects','login'].includes(b)&&Object.hasOwn(VIEWS,b)?b:'home'}}
function currentView(){return parseHash().view}
function showView(v){for(const [name,id] of Object.entries(VIEWS))$(id).classList.toggle('hidden',name!==v);$('dashboardActions').classList.toggle('hidden',v!=='dashboard');$('projectTabs').classList.toggle('hidden',v==='projects'||v==='login');$('backToProjects').classList.toggle('hidden',v==='projects'||v==='login');$('account').classList.toggle('hidden',!cloudMode||v==='login');$('chatLink').classList.toggle('hidden',cloudMode);$('crumb').textContent=v==='projects'||!state?'':state.project.title;for(const t of document.querySelectorAll('.tab'))t.setAttribute('aria-current',t.dataset.view===v?'page':'false');if(v==='login')return;if(v==='projects')renderProjects();else if(!state)return;else if(v==='dashboard')draw();else if(v==='missions')renderMissions();else renderHome()}
function go(v,pid=projectId){location.hash=v==='projects'?'projects':encodeURIComponent(pid)+'/'+v;return route()}
async function route(){if(cloudMode&&!cloud.signedIn){projectId=null;state=undefined;return showView('login')}const {pid,view,invite}=parseHash();if(invite)return acceptInvite(invite);if(!pid){projectId=null;state=undefined;clearTimeout(inboxTimer);showView('projects');return refreshProjects()}
if(pid!==projectId||!state){projectId=pid;state=undefined;chosenMember=null;inbox=null;seenProposed=null;team=null;renderTeam();renderInbox();try{state=await request(statePath());render();loadInbox();loadTeam()}catch(e){toast(e.message);location.hash='projects';projectId=null;showView('projects');return refreshProjects()}}showView(view)}
for(const t of document.querySelectorAll('.tab'))t.onclick=()=>go(t.dataset.view);
$('brand').onclick=()=>go('projects');$('backToProjects').onclick=()=>go('projects');$('goDashboard').onclick=()=>go('dashboard');$('goMissions').onclick=()=>go('missions');
if(typeof globalThis.addEventListener==='function')globalThis.addEventListener('hashchange',()=>route());
function stat(n,label){const s=el('span');s.append(el('strong','',String(n)),label);return s}
function me(){if(cloudMode)return cloud.name;try{return (localStorage.getItem(meKey)||'').trim()}catch(_){return ''}}
const lateTasks=s=>s.tasks.filter(t=>t.status==='차단'||(t.status!=='완료'&&day(t.end)<today()));
// 내 프로젝트 목록: 프로젝트마다 기간, 내 임무, 결정 대기를 보여 주고 누르면 그 프로젝트의 처음 시작 창으로 간다.
async function refreshProjects(){try{projects=await request('projects');renderProjects()}catch(e){toast(e.message);$('projectList').replaceChildren(el('p','error',e.message))}}
function renderProjects(){const who=me();$('me').value=who;const names=[...new Set(projects.flatMap(p=>p.state.tasks.map(t=>(t.owner||'').trim())).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'ko'));$('meOptions').replaceChildren(...names.map(n=>{const o=el('option');o.value=n;return o}));
const mine=p=>p.state.tasks.filter(t=>who&&(t.owner||'').trim()===who);const sorted=[...projects].sort((a,b)=>(mine(b).length>0)-(mine(a).length>0));$('projectList').replaceChildren();
for(const p of sorted){const s=p.state,my=mine(p),late=new Set(lateTasks(s).map(t=>t.id)),b=el('button','entry project-card');b.append(el('span','eyebrow',s.project.start+' — '+s.project.end),el('b','',s.project.title),el('span','muted purpose-line',s.project.purpose));const st=el('span','entry-stats');if(who)st.append(stat(my.filter(t=>t.status!=='완료').length,'내 임무'),stat(my.filter(t=>late.has(t.id)).length,'내 지연·차단'));st.append(stat(s.decisions.filter(d=>!d.done).length,'결정 대기'),stat(s.tasks.length,'전체 작업'));b.append(st);b.onclick=()=>go('home',p.id);$('projectList').append(b)}
if(!projects.length)$('projectList').append(el('p','muted','아직 프로젝트가 없습니다. 새 프로젝트를 만들어 시작하세요.'));$('projectsNote').textContent=who?who+' 님 기준으로 내 임무를 셉니다. 내 작업이 있는 프로젝트가 먼저 보입니다.':'내 이름을 입력하면 프로젝트마다 내 임무 수를 보여 줍니다.'}
$('me').onchange=async e=>{if(cloudMode){try{await cloud.rename(e.target.value);toast('이름을 바꿨습니다. 이미 배정된 작업의 담당자 이름은 그대로이니 필요하면 작업에서 바꿔 주세요.')}catch(err){toast(err.message)}renderAccount();return renderProjects()}try{localStorage.setItem(meKey,e.target.value.trim())}catch(_){}renderProjects()};
// 새 프로젝트는 이름부터 받는다. 같은 이름이 이미 있으면 구별되도록 막는다.
$('newProject').onclick=()=>{$('newProjectTitle').value='';$('newProjectError').textContent='';$('newProjectDialog').showModal()};
$('newProjectCancel').onclick=()=>$('newProjectDialog').close();
async function createProject(title){title=(title||'').trim();if(!title)throw new Error('프로젝트 이름을 입력하세요.');if(projects.some(p=>p.state.project.title.trim()===title))throw new Error('같은 이름의 프로젝트가 이미 있습니다. 다른 이름을 입력하세요.');const created=await request('projects',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({title})});projects.push(created);await go('home',created.id);return created}
$('newProjectForm').onsubmit=async e=>{e.preventDefault();try{await createProject($('newProjectTitle').value);$('newProjectDialog').close();toast('프로젝트를 만들었습니다. 목적과 기간은 대시보드의 프로젝트 편집에서 바꿀 수 있습니다.')}catch(err){$('newProjectError').textContent=err.message}};
// 처음 시작 창: 두 하위 창(대시보드·개인별 임무)으로 가는 입구와 지금 확인할 일.
function renderHome(){if(!state)return;const p=state.project;$('homeTitle').textContent=p.title;$('homeMeta').textContent=p.start+' — '+p.end+' · 오늘 '+iso(today());
const late=issues(),pending=state.decisions.filter(d=>!d.done);$('dashStats').replaceChildren(stat(state.goals.length,'목표'),stat(state.tasks.length,'작업'),stat(pending.length,'결정 대기'),stat(late.length,'지연·차단'));
const list=members(),saved=savedMember(),who=list.includes(saved)?saved:(list[0]??'');$('missionEntryTitle').textContent=list.length?(who||'담당 미정')+' 님의 임무':'내 임무';$('missionStats').replaceChildren();if(list.length){for(const [title,,items] of missionGroups(who).slice(0,3))$('missionStats').append(stat(items.length,title))}else $('missionStats').append(el('span','','담당자가 지정된 작업이 없습니다'));
const todo=[...late.map(t=>({kind:'tasks',id:t.id,title:t.title,when:t.end,label:t.status==='차단'?'차단':'기한 지남'})),...pending.map(d=>({kind:'decisions',id:d.id,title:d.title,when:d.due,label:'결정 대기'}))].sort((a,b)=>a.when.localeCompare(b.when)).slice(0,6);
$('homeTodo').replaceChildren();for(const t of todo){const b=el('button','todo-item');b.append(el('span','',t.title),el('span','muted',t.label+' · '+t.when));b.onclick=()=>openEditor(t.kind,t.id);$('homeTodo').append(b)}if(!todo.length)$('homeTodo').append(el('p','muted','지연·차단된 작업이나 결정 대기가 없습니다.'))}
function members(){return [...new Set([...(cloudMode?[cloud.name]:[]),...state.tasks.map(t=>(t.owner||'').trim())])].sort((a,b)=>a===''?1:b===''?-1:a.localeCompare(b,'ko'))}
let chosenMember=null;
function savedMember(){return chosenMember!==null?chosenMember:me()}
function missionGroups(who){const mine=state.tasks.filter(t=>(t.owner||'').trim()===who).sort((a,b)=>a.end.localeCompare(b.end)||a.title.localeCompare(b.title,'ko'));const late=new Set(issues().map(t=>t.id));return [['지연·차단','mIssue',mine.filter(t=>late.has(t.id))],['진행 중','mDoing',mine.filter(t=>!late.has(t.id)&&t.status==='진행 중')],['예정','mTodo',mine.filter(t=>!late.has(t.id)&&t.status==='예정')],['완료','mDone',mine.filter(t=>t.status==='완료')]]}
function renderMissions(){if(!state)return;const list=members(),sel=$('member'),saved=savedMember();const who=list.includes(saved)?saved:(list[0]??'');sel.replaceChildren();for(const m of list){const o=el('option','',m||'담당 미정');o.value=m;sel.append(o)}sel.value=who;$('missionList').replaceChildren();if(!list.length){$('missionList').append(el('p','muted','아직 작업이 없습니다. 대시보드에서 작업을 추가하고 담당자를 지정하세요.'));for(const id of ['mIssue','mDoing','mTodo','mDone'])$(id).textContent='0';return}const goals=new Map(state.goals.map(g=>[g.id,g.title]));for(const [title,count,items] of missionGroups(who)){$(count).textContent=items.length;if(!items.length)continue;const g=el('section','group');g.append(el('h2','',title+' '+items.length));for(const t of items){const b=el('button','mission-item');b.style.setProperty?.('--task-color',colors[t.status]);b.append(el('b','',t.title),el('span','meta',t.start+' — '+t.end+' · '+t.status+(t.goal&&goals.has(t.goal)?' · 목표: '+goals.get(t.goal):'')));if(t.note)b.append(el('p','meta',t.note));b.onclick=()=>openEditor('tasks',t.id);g.append(b)}$('missionList').append(g)}}
$('member').onchange=e=>{chosenMember=e.target.value;renderMissions()};
// 설치형 앱(PWA). 파일 직접 실행이나 지원하지 않는 브라우저에서는 건너뛴다.
if(!localMode&&globalThis.navigator&&'serviceWorker' in navigator&&globalThis.isSecureContext)navigator.serviceWorker.register('sw.js').catch(()=>{});

// Discord 제안함: 대화에서 Gemini가 찾은 목표·할 일을 띄우고, 사람이 추가/거절한다.
let inbox=null,inboxTimer=null,inboxPid=null,seenProposed=null;
const inboxPath=()=>'projects/'+encodeURIComponent(projectId)+'/inbox';
const post=(path,body)=>request(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
function kst(s){if(!s)return '';const d=new Date(s);return isNaN(d)?s:d.toLocaleString('ko-KR',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'})}
async function loadInbox(){if(localMode||!projectId){inbox=null;renderInbox();return}const pid=projectId;try{const data=await request(inboxPath());if(pid!==projectId)return;setInbox(data)}catch(e){$('chatStatus').textContent=e.message}scheduleInbox()}
function setInbox(data){inbox=data;const proposed=inbox.candidates.filter(c=>c.status==='proposed');if(seenProposed!==null&&inboxPid===projectId){const fresh=proposed.filter(c=>!seenProposed.has(c.id));if(fresh.length)toast('Discord 대화에서 새 제안 '+fresh.length+'개를 찾았습니다. 처음 창에서 추가할지 정해 주세요.')}seenProposed=new Set(proposed.map(c=>c.id));inboxPid=projectId;renderInbox()}
function scheduleInbox(){clearTimeout(inboxTimer);if(localMode||!projectId)return;inboxTimer=setTimeout(loadInbox,inbox&&inbox.syncing?3000:30000)}
function renderInbox(){const panel=$('inboxPanel'),setup=$('discordSetup');if(!panel)return;if(localMode||!inbox){panel.classList.add('hidden');setup.classList.add('hidden');$('chatStatus').textContent=localMode?'파일 직접 실행에서는 연결할 수 없습니다':'연결 전';return}
panel.classList.remove('hidden');setup.classList.remove('hidden');if(document.activeElement!==$('channelId'))$('channelId').value=inbox.channel_id;
const status=!inbox.discord_ready?'앱 서버에 Discord·Gemini 보안 비밀이 없습니다':!inbox.channel_id?'채널 연결 전':inbox.syncing?'가져오는 중… (1~2분)':inbox.last_error?'가져오기 실패: '+inbox.last_error:inbox.last_sync?(inbox.channel_name?'#'+inbox.channel_name+' ':'')+'연결됨 · 마지막 확인 '+kst(inbox.last_sync)+' · 10분마다 새 대화 확인':'연결됨 · 아직 가져오기 전';$('chatStatus').textContent=status;$('chatLink').textContent='팀 채팅 · Discord ('+(inbox.channel_id?'연결됨':'연결 전')+')';$('syncDiscord').disabled=!!inbox.syncing;
const proposed=inbox.candidates.filter(c=>c.status==='proposed').sort((a,b)=>(a.kind===b.kind?0:a.kind==='task'?-1:1)||(a.fields.due||'9').localeCompare(b.fields.due||'9'));$('inboxCount').textContent=proposed.length;const list=$('inboxList');list.replaceChildren();
for(const c of proposed){const row=el('div','cand'),info=el('div');info.append(el('b','',c.title));const f=c.fields||{},meta=[f.due&&'기한 '+f.due,f.owner_hint&&'담당 '+f.owner_hint].filter(Boolean).join(' · ');if(meta)info.append(el('div','meta',meta));if(f.description)info.append(el('div','meta',f.description));for(const e of (c.evidence||[]).slice(0,2)){if(!/^https:\/\/discord\.com\//.test(e.url||''))continue;const a=el('a','','대화 보기');a.href=e.url;a.target='_blank';a.rel='noopener';info.append(a,document.createTextNode(' '))}
const acts=el('div','acts'),ok=el('button','primary','추가'),no=el('button','','거절');ok.onclick=()=>decide(c,'accept');no.onclick=()=>decide(c,'reject');acts.append(ok,no);row.append(el('span','kind'+(c.kind==='goal'?' goal':''),c.kind==='goal'?'목표':'할 일'),info,acts);list.append(row)}
if(!proposed.length)list.append(el('p','muted',inbox.channel_id?'지금 확인할 제안이 없습니다.':'Discord 채널을 연결하면 대화에서 찾은 할 일이 여기에 뜹니다.'));
const handled=inbox.candidates.filter(c=>c.status!=='proposed').slice(-3).reverse();for(const c of handled)list.append(el('div','done-line',(c.status==='accepted'?'추가함 · ':'거절함 · ')+c.title));
const cl=$('conflictList');cl.replaceChildren();inbox.conflicts.forEach((c,i)=>{if(c.status==='resolved')return;const box=el('div','conflict');box.append(el('b','','확인 필요 · '),document.createTextNode(c.summary+' '));const ev=(c.evidence||[])[0];if(ev&&/^https:\/\/discord\.com\//.test(ev.url)){const a=el('a','','대화 보기');a.href=ev.url;a.target='_blank';a.rel='noopener';box.append(a,document.createTextNode(' '))}const done=el('button','','확인함');done.onclick=async()=>{try{setInbox(await post(inboxPath(),{action:'resolve_conflict',index:i,id:c.id}))}catch(e){toast(e.message)}};box.append(done);cl.append(box)});
const n=proposed.length,alert=$('discordAlert');if(alert){alert.classList.toggle('hidden',!n);alert.textContent='Discord 제안 '+n+'개 · 처음 창에서 추가할지 정하기'}}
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
function renderAccount(){$('accountName').textContent=cloud.name}
async function startCloud(){
  showView('login'); // 로그인 상태를 확인하는 동안 빈 목록을 보이지 않는다.
  $('meHint').textContent='Discord 계정으로 로그인했습니다. 작업 담당자 이름이 내 이름과 같으면 내 임무로 셉니다.';
  $('missionHint').textContent='담당자로 지정된 작업을 모아 봅니다. 처음에는 내 작업이 보입니다.';
  document.querySelector('footer span:last-child').textContent='팀 저장소에 저장 · 팀원과 함께 봅니다';
  let message='';
  try{message=await cloud.start(()=>route())}catch(e){message=e.message}
  $('loginError').textContent=message;$('login').textContent='Discord로 로그인';$('login').disabled=false;
  renderAccount();await route();setInterval(checkRemote,5000);
}
$('login').onclick=async()=>{$('loginError').textContent='';$('login').disabled=true;try{await cloud.login()}catch(e){$('loginError').textContent=e.message;$('login').disabled=false}};
$('logout').onclick=async()=>{await cloud.logout();$('login').disabled=false};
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
function renderTeam(){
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
