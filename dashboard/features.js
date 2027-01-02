'use strict';
// 타임라인 밖의 기능. app.js 뒤에 불러오고, 그 그리기 함수를 감싸 필요한 부분만 덧붙인다.
// 순서: 공통 창 → 일정 밀기와 예상 → 보고 → 결정 → 목표 맞춤 → 팀장 화면 → 소식 → 자료 확인
// 서버의 역할은 팀장과 팀원 둘이고, 팀원은 모든 내용을 고칠 수 있다(supabase/schema.sql). 로그인이 없는 방식에서는 혼자 쓰므로 팀장으로 본다.
const ROLES={owner:'팀장',member:'팀원'},role=()=>!projectId?null:cloudMode?cloud.role(projectId):'owner',may=t=>!!state&&!!t,leading=()=>role()==='owner';
const people=()=>cloudMode?cloud.people(projectId):[...new Set([me(),...state.tasks.flatMap(ownersOf)])].filter(Boolean).map(name=>({name,role:'owner'}));
const josa=(w,a,b)=>{const c=w.trim().replace(/[’'")\]]+$/,'').charCodeAt(w.trim().replace(/[’'")\]]+$/,'').length-1);return w+(c>=0xac00&&c<=0xd7a3&&(c-0xac00)%28?a:b)};
// ‘로/으로’는 ㄹ 받침일 때도 ‘로’다.
const ro=w=>josa(w,'으로','로').replace(/([가-힣])([’'")]*)으로$/,(all,c,q)=>(c.charCodeAt(0)-0xac00)%28===8?c+q+'로':all);
const btn=(text,run,cls='')=>{const b=el('button',cls,text);b.type='button';b.onclick=run;return b};

// ── 공통 창: 입력 창 하나와 확인 창 하나를 돌려 쓴다.
let onAsk=null;
function openAsk(title,nodes,submit,run,remove){$('askTitle').textContent=title;$('askFields').replaceChildren(...nodes);$('askError').textContent='';$('askSubmit').textContent=submit;$('askRemove').classList.toggle('hidden',!remove);$('askRemove').onclick=()=>finish(remove);onAsk=run;$('askDialog').showModal();$('askFields').querySelector('input,textarea,select')?.focus()}
async function finish(run){const b=$('askSubmit');b.disabled=true;$('askError').textContent='';try{const message=await run();$('askDialog').close();if(message)toast(message)}catch(e){$('askError').textContent=e.message}finally{b.disabled=false}}
$('askForm').onsubmit=e=>{e.preventDefault();finish(()=>onAsk(new FormData(e.target)))};$('askCancel').onclick=()=>$('askDialog').close();
function sure(text){return new Promise(ok=>{const d=$('sureDialog');$('sureText').textContent=text;let answer=false;$('sureYes').onclick=()=>{answer=true;d.close()};$('sureNo').onclick=()=>d.close();d.onclose=()=>ok(answer);d.showModal()})}
const must=(v,message)=>{v=(v||'').trim();if(!v)throw new Error(message);return v};

// ── 일정 밀기: 앞 작업이 늦어지면 이어진 작업을 필요한 만큼만 뒤로 옮긴다. 기간과 세부 단계의 간격은 그대로다.
const gapOf=(t,p)=>Math.max(0,Math.min(1,day(t.start)-day(p.end)));
function pushAfter(s,ids,gaps){const moved=[],queue=[...ids];let guard=0;while(queue.length&&guard++<5000){const now=queue.shift(),p=s.tasks.find(t=>t.id===now);for(const t of s.tasks){if(t.status==='완료'||!predsOf(t).includes(p.id))continue;const by=day(p.end)+(gaps.get(t.id+'|'+p.id)??1)-day(t.start);if(by<=0)continue;slide(t,by);if(!moved.includes(t))moved.push(t);queue.push(t.id)}}return moved}
function slide(t,by){const now={start:iso(day(t.start)+by),end:iso(day(t.end)+by)};if(t.steps?.length)t.steps=movedSteps(t,now);Object.assign(t,now)}
const gapsOf=s=>new Map(s.tasks.flatMap(t=>predsOf(t).map(p=>[t.id+'|'+p,gapOf(t,s.tasks.find(x=>x.id===p))])));
function delayTo(s,id,end){const gaps=gapsOf(s),t=s.tasks.find(t=>t.id===id);t.end=end;return pushAfter(s,[id],gaps)}
function shiftBy(s,id,days){const gaps=gapsOf(s),t=s.tasks.find(t=>t.id===id);if(t.status==='예정')slide(t,days);else t.end=iso(day(t.end)+days);return pushAfter(s,[id],gaps)}
// 예상: 오늘까지 끝나지 않은 일은 빨라야 오늘 끝난다고 보고, 이어진 일을 차례로 계산한다.
// 아직 시작하지 않은 일도 마감 전이면 늦은 것으로 치지 않는다(1-2 18:50 사용자: 새 작업의 늘어난 부분이 맞지 않음).
// 늦게 끝난 일은 실제로 끝낸 날(doneAt)까지로 센다. 완료해도 뒤로 밀린 일정은 계획한 날로 되돌아가지 않는다.
// slide: 앞 작업이 늦어 타임라인에서 옮겨 그릴 날 수. 시작했거나 끝난 일은 앞 작업이 실제로 끝난 날만큼만 옮긴다.
const doneDay=t=>Math.max(day(t.end),cleanDate(t.doneAt)?day(t.doneAt):0);
function forecast(s){
  const out=new Map(),byId=new Map(s.tasks.map(t=>[t.id,t])),gaps=gapsOf(s);
  const visit=t=>{if(out.has(t.id))return out.get(t.id);const plan=day(t.start),todo=t.status==='예정';
    let start=plan,fact=plan,from=null;for(const id of predsOf(t)){const over=byId.get(id).status==='완료';let e=visit(byId.get(id)).end+gaps.get(t.id+'|'+id);if(over&&!todo)e=Math.min(e,today());if(over)fact=Math.max(fact,e);if(e>start){start=e;from=id}}
    if(t.status==='완료'){const end=doneDay(t),slide=Math.min(fact-plan,end-day(t.end)),r={start:plan+slide,end,from:null,slide};out.set(t.id,r);return r}
    const slide=(todo?start:fact)-plan;
    const r={start,end:Math.max(today(),start+day(t.end)-plan),from,slide};out.set(t.id,r);return r};
  s.tasks.forEach(visit);return out;
}
function outlook(s,goal,f=forecast(s)){
  const mine=s.tasks.filter(t=>t.goal===goal.id),open=mine.filter(t=>t.status!=='완료');if(!mine.length)return null;
  const last=mine.reduce((a,t)=>f.get(t.id).end>f.get(a.id).end?t:a),end=f.get(last.id).end;let at=last;while(f.get(at.id).from)at=s.tasks.find(t=>t.id===f.get(at.id).from);
  return {end,over:end-day(goal.due),cause:open.length&&(at.status==='차단'||isLate(at)||f.get(at.id).end>day(at.end))?at:null,last,done:mine.length-open.length,all:mine.length};
}
const dday=n=>md(iso(n));
// 어떤 변경을 했을 때 옮겨지는 작업과 목표의 예상 완료일을 글로 보여 준다.
function effect(edit){
  const next=structuredClone(state),before=forecast(state);try{edit(next);validateState(next)}catch(e){return [e.message]}
  const old=new Map(state.tasks.map(t=>[t.id,t])),moved=next.tasks.filter(t=>t.start!==old.get(t.id)?.start||t.end!==old.get(t.id)?.end),after=forecast(next),lines=[];
  if(moved.length)lines.push('옮겨지는 일: '+moved.slice(0,3).map(t=>t.title+' '+md(old.get(t.id).end)+'→'+md(t.end)).join(', ')+(moved.length>3?' 외 '+(moved.length-3)+'개':''));
  for(const g of next.goals){const a=outlook(state,state.goals.find(x=>x.id===g.id),before),b=outlook(next,g,after);if(a&&b&&a.end!==b.end)lines.push(g.title+' 예상 완료 '+dday(a.end)+'→'+dday(b.end)+(b.over>0?' (마감보다 '+b.over+'일 늦음)':' (마감 안)'))}
  return lines.length?lines:['일정은 바뀌지 않습니다.'];
}
const effectBox=lines=>{const box=el('div','effect');for(const l of lines)box.append(el('div',/늦음\)/.test(l)?'bad':'',l));return box};

// ── 보고: 막혔어요 / 결정이 필요해요 / 늦어질 것 같아요
const bossNames=()=>people().filter(m=>m.role==='owner').map(m=>m.name);
function reportBlock(t){openAsk('막혔어요 · '+t.title,[el('p','muted','이유가 팀장 화면에 바로 보입니다. 상태는 ‘문제발생’으로 바뀝니다.'),field('reason','무엇 때문에 막혔나요?',t.block?.reason,'textarea')],'보고하기',async data=>{const reason=must(data.get('reason'),'막힌 이유를 적어 주세요.');const now=state.tasks.find(x=>x.id===t.id);await patch('tasks',t.id,{status:'차단',block:{reason,by:me(),at:iso(today())},note:withRecord(now.note,'막힘: '+reason)});return '막힌 이유를 보고했습니다.'})}
const unblock=t=>change('tasks',t.id,{status:'진행 중',note:withRecord(t.note,'막힌 것이 풀림')},'다시 진행 중으로 바꿨습니다.');
function reportDelay(t){
  const end=field('end','언제 끝낼 수 있나요?',iso(Math.max(today(),day(t.end))+1),'date'),box=el('div'),show=()=>box.replaceChildren(...(day(end.children[0].value)>day(t.end)?[effectBox(effect(s=>delayTo(s,t.id,end.children[0].value)))]:[]));end.children[0].min=iso(Math.max(today(),day(t.end)+1));end.children[0].oninput=()=>end.children[0].value&&show();show();
  const self=role()==='owner';
  openAsk('늦어질 것 같아요 · '+t.title,[el('p','muted','지금 끝나는 날: '+md(t.end)+(self?'':'. 팀장이 받아들이면 날짜가 바뀌고 이어진 일도 함께 옮겨집니다.')),end,box,field('reason','이유','', 'textarea')],self?'날짜 바꾸기':'팀장에게 요청',async data=>{
    const reason=must(data.get('reason'),'늦어지는 이유를 적어 주세요.'),date=data.get('end');if(!(day(date)>day(t.end)))throw new Error('지금 끝나는 날보다 뒤의 날짜를 골라 주세요.');const next=structuredClone(state),at=next.tasks.find(x=>x.id===t.id);if(!at)throw new Error('이미 삭제된 작업입니다.');
    if(self){const n=delayTo(next,t.id,date).length;at.note=withRecord(at.note,md(date)+'까지로 늦춤: '+reason);await save(next);return '날짜를 바꿨습니다.'+(n?' 이어진 일 '+n+'개도 함께 옮겼습니다.':'')}
    if(next.decisions.some(d=>!d.done&&d.task===t.id&&d.options?.some(o=>o.end)))throw new Error('이미 이 작업의 날짜를 요청해 두었습니다. 팀장의 결정을 기다려 주세요.');
    next.decisions.push({id:crypto.randomUUID(),title:'‘'+t.title.slice(0,120)+'’ 작업을 '+md(date)+'까지 늦춰도 될까요?',due:iso(today()+1),done:false,task:t.id,by:me(),to:bossNames()[0]||'',note:'이유: '+reason,options:[{id:'o1',text:'늦추기',end:date},{id:'o2',text:'원래 날짜 지키기'}]});await save(next);return '팀장에게 요청했습니다.'})}
function askDecision(t){
  const options=el('div','options'),add=()=>{const n=options.children.length,row=el('div','option-row'),text=field('option','선택지 '+(n+1),''),days=field('days','늦어지는 날 수','0','number');text.children[0].maxLength=200;text.children[0].required=n<2;days.children[0].min=0;days.children[0].max=365;row.append(text);if(t)row.append(days);options.append(row);more.classList.toggle('hidden',options.children.length>3)},more=btn('+ 선택지 더하기',add,'link');add();add();
  const names=people().filter(m=>m.role!=='viewer'),to=field('to','결정할 사람',bossNames()[0]||'','select',names.length?names.map(m=>[m.name,m.name+' · '+ROLES[m.role]]):[['','정하지 않음']]);
  openAsk('결정이 필요해요'+(t?' · '+t.title:''),[field('title','무엇을 정해야 하나요?',''),options,more,to,field('due','언제까지 필요한가요?',iso(today()+2),'date'),field('note','배경 (정하는 데 도움이 되는 내용)','','textarea')],'요청하기',async data=>{
    const days=data.getAll('days'),list=data.getAll('option').map((x,i)=>({id:'o'+(i+1),text:x.trim(),days:Math.max(0,Math.round(Number(days[i])||0))})).filter(o=>o.text);if(list.length<2)throw new Error('고를 수 있도록 선택지를 두 개 이상 적어 주세요.');
    const who=data.get('to');if(bossNames().length&&list.some(o=>o.days)&&!bossNames().includes(who))throw new Error('일정이 늦어지는 선택지가 있으면 팀장에게 요청해 주세요. 여러 사람의 날짜가 함께 바뀝니다.');
    const next=structuredClone(state);next.decisions.push({id:crypto.randomUUID(),title:must(data.get('title'),'정할 내용을 적어 주세요.'),due:data.get('due'),done:false,note:data.get('note').trim(),task:t?.id||'',by:me(),to:who,options:list});await save(next);return josa(who,'에게','에게')+' 결정을 요청했습니다.'})}
function reportRow(t){const row=el('div','report');if(t.status==='차단')row.append(btn('풀렸어요',()=>unblock(t),'primary'));else row.append(btn('막혔어요',()=>reportBlock(t)));row.append(btn('결정이 필요해요',()=>askDecision(t)),btn('늦어질 것 같아요',()=>reportDelay(t)));return row}
// 팀장이 담당자에게 묻거나 부탁한다. 담당자가 답하면 기록에 남는다.
function askOwner(t,text){openAsk('담당자에게 묻기 · '+t.title,[el('p','muted',(t.owner||'담당 미정')+' 님의 ‘내 임무’에 소식으로 뜹니다.'),field('text','묻거나 부탁할 내용',text||'지금 어디까지 됐나요?','textarea')],'보내기',async data=>{await patch('tasks',t.id,{ask:{by:me(),at:iso(today()),text:must(data.get('text'),'내용을 적어 주세요.').slice(0,500)}});return '보냈습니다.'})}
function answer(t){openAsk('답하기 · '+t.title,[el('p','',t.ask.by+': '+t.ask.text),field('text','답','','textarea')],'답 보내기',async data=>{const now=state.tasks.find(x=>x.id===t.id),next=structuredClone(state),at=next.tasks.find(x=>x.id===t.id);at.note=withRecord(now.note,'‘'+t.ask.text+'’ → '+must(data.get('text'),'답을 적어 주세요.'));delete at.ask;await save(next);return '답을 기록에 남겼습니다.'})}

// ── 결정: 선택지를 누르면 일정까지 한 번에 반영한다.
const applyOption=(s,d,o)=>{const t=s.tasks.find(t=>t.id===d.task);if(!t||t.status==='완료')return [];return o.end?day(o.end)>day(t.end)?delayTo(s,t.id,o.end):[]:o.days?shiftBy(s,t.id,o.days):[]};
// 결정할 사람을 정해 둔 결정은 그 사람과 팀장이, 정하지 않은 결정은 누구나 정한다.
const decides=d=>role()==='owner'||!!role()&&(!d.to||d.to===me());
async function choose(d,o,reason=''){try{const next=structuredClone(state),at=next.decisions.find(x=>x.id===d.id);if(!at||at.done)throw new Error('이미 정해진 일입니다.');const n=applyOption(next,at,o).length;Object.assign(at,{done:true,chosen:o.id,doneAt:iso(today()),note:withRecord(at.note,'결정: '+o.text+(reason?' · '+reason:''))});await save(next);toast(ro('‘'+o.text+'’')+' 정했습니다.'+(n?' 이어진 일 '+n+'개의 날짜도 옮겼습니다.':''))}catch(e){toast(e.message)}}
function optionList(d,reason){const box=el('div','choices');for(const o of d.options||[]){const b=el(decides(d)&&!d.done?'button':'div','choice'+(d.chosen===o.id?' chosen':''));b.append(el('b','',(d.chosen===o.id?'✓ ':'')+o.text));if(!d.done)b.append(effectBox(effect(s=>applyOption(s,d,o))));if(b.tagName==='BUTTON'){b.type='button';b.onclick=()=>choose(d,o,reason?.())}box.append(b)}return box}

// ── 목표 맞춤 확인: 구성 요소의 수치가 정한 조건에 맞는지 앱이 스스로 견준다.
const OPS={'≤':(a,b)=>a<=b,'≥':(a,b)=>a>=b,'=':(a,b)=>a===b},OPTEXT={'≤':'이하','≥':'이상','=':'같음'};
const specsOf=g=>(g.parts||[]).flatMap(p=>p.specs.map(s=>({...s,part:p,label:p.name+' '+s.name})));
function checks(g){const all=new Map(specsOf(g).map(s=>[s.id,s]));return (g.rules||[]).map(r=>({rule:r,goal:g,a:all.get(r.a),b:all.get(r.b)})).filter(c=>c.a&&c.b).map(c=>({...c,ok:OPS[c.rule.op](c.a.value,c.b.value),text:c.a.label+' '+c.a.value+c.a.unit+' · '+c.b.label+' '+c.b.value+c.b.unit,want:josa(c.a.label,'은','는')+' '+c.b.label+(c.rule.op==='='?'와(과) 같아야 함':' '+OPTEXT[c.rule.op]+'여야 함')}))}
const mismatches=()=>state.goals.filter(g=>!g.done).flatMap(checks).filter(c=>!c.ok);
const canPart=()=>may(state.project);
function editPart(g,p){
  const mine=state.tasks.filter(t=>t.goal===g.id),rows=el('div'),add=s=>{const r=el('div','spec-row'),n=field('sname','항목',s?.name||''),v=field('svalue','값',s?.value??'','number'),u=field('sunit','단위',s?.unit||'');v.children[0].step='any';r.dataset.id=s?.id||crypto.randomUUID();for(const x of [n,v,u])x.children[0].maxLength=60;r.append(n,v,u);rows.append(r)};for(const s of p?.specs||[])add(s);if(!p?.specs?.length)add();
  openAsk(p?'구성 요소 고치기':'구성 요소 추가',[el('p','muted','예: 배경음악 · 길이 · 75 · 초. 항목을 비우면 그 줄은 지워집니다.'),field('name','구성 요소 이름',p?.name||''),field('task','만드는 작업',p?.task||mine[0]?.id||'','select',[['','없음'],...mine.map(t=>[t.id,t.title])]),rows,btn('+ 항목 더하기',()=>add(),'link')],'저장',async data=>{
    const name=must(data.get('name'),'이름을 적어 주세요.'),specs=[...rows.children].map(r=>{const [n,v,u]=[...r.querySelectorAll('input')].map(i=>i.value.trim());if(n&&v==='')throw new Error('‘'+n+'’의 값을 숫자로 적어 주세요.');return {id:r.dataset.id,name:n,value:Number(v),unit:u}}).filter(s=>s.name),next=structuredClone(state),at=next.goals.find(x=>x.id===g.id),bad=new Set(mismatches().map(c=>c.rule.id));
    at.parts??=[];const i=at.parts.findIndex(x=>x.id===p?.id),value={id:p?.id||crypto.randomUUID(),name,task:data.get('task')||'',specs};if(i<0)at.parts.push(value);else at.parts[i]=value;const left=new Set(specsOf(at).map(s=>s.id));if(at.rules)at.rules=at.rules.filter(r=>left.has(r.a)&&left.has(r.b));await save(next);
    const fresh=mismatches().find(c=>!bad.has(c.rule.id));return fresh?'저장했습니다. 맞지 않는 곳이 생겼습니다: '+fresh.want:'저장했습니다.'},p&&(async()=>{const next=structuredClone(state),at=next.goals.find(x=>x.id===g.id);at.parts=at.parts.filter(x=>x.id!==p.id);const left=new Set(specsOf(at).map(s=>s.id));at.rules=(at.rules||[]).filter(r=>left.has(r.a)&&left.has(r.b));await save(next);return '구성 요소를 지웠습니다.'}))}
function addRule(g){const list=specsOf(g).map(s=>[s.id,s.label+' ('+s.value+s.unit+')']);if(list.length<2)return toast('조건을 정하려면 구성 요소의 항목이 두 개 이상 필요합니다.');openAsk('맞춰야 할 조건',[field('a','이 값은',list[0][0],'select',list),field('op','관계','≤','select',[['≤','아래 값 이하여야 함'],['≥','아래 값 이상이어야 함'],['=','아래 값과 같아야 함']]),field('b','기준이 되는 값',list[1][0],'select',list)],'조건 추가',async data=>{const [a,op,b]=['a','op','b'].map(k=>data.get(k));if(a===b)throw new Error('서로 다른 두 값을 골라 주세요.');const next=structuredClone(state),at=next.goals.find(x=>x.id===g.id);(at.rules??=[]).push({id:crypto.randomUUID(),a,op,b});await save(next);return '조건을 추가했습니다. 값이 바뀔 때마다 앱이 확인합니다.'})}
function fitSection(g){
  const box=el('section','fit');box.append(el('h2','','구성 요소와 맞춰야 할 조건'));if(!g.parts?.length)box.append(el('p','muted','목표를 이루는 부분과 길이·크기 같은 값을 적어 두면, 서로 맞지 않을 때 앱이 팀장에게 알려 줍니다.'));
  for(const p of g.parts||[]){const t=state.tasks.find(t=>t.id===p.task),row=el('div','part'),info=el('div');info.append(el('b','',p.name),el('div','muted',p.specs.map(s=>s.name+' '+s.value+s.unit).join(' · ')||'값 없음'),el('div','muted',t?t.title+' · '+(t.owner||'담당 미정'):'연결된 작업 없음'));row.append(info);if(canPart(p))row.append(btn('고치기',()=>editPart(g,p),'link'));box.append(row)}
  for(const c of checks(g)){const row=el('div','check '+(c.ok?'ok':'bad')),info=el('div');info.append(el('b','',(c.ok?'맞음 · ':'맞지 않음 · ')+c.want),el('div','',c.text));row.append(info);row.append(btn('삭제',async()=>{if(await sure('이 조건을 지울까요?'))change('goals',g.id,{rules:g.rules.filter(r=>r.id!==c.rule.id)},'조건을 지웠습니다.')},'link danger-link'));box.append(row)}
  const foot=el('div','row');foot.append(btn('+ 구성 요소',()=>editPart(g)));foot.append(btn('+ 조건',()=>addRule(g)));box.append(foot);return box;
}

// ── 이어진 흐름
function flowBox(t){
  const box=el('section','flow'),before=state.tasks.filter(x=>predsOf(t).includes(x.id)),after=state.tasks.filter(x=>predsOf(x).includes(t.id)),row=(label,list,none)=>{const r=el('div','flow-row');r.append(el('span','flow-label',label));const items=el('div','flow-items');for(const x of list){const v=look(x),b=el(x===t?'div':'button','flow-item '+v.cls+(x===t?' here':''));b.append(marked('b','',v.icon,x.title),el('span','',(x.owner||'담당 미정')+' · '+[span(slipOne(x)),slipNote(slipOne(x))].filter(Boolean).join(' · ')));if(x!==t){b.type='button';b.onclick=()=>openDetail('tasks',x.id)}items.append(b)}if(!list.length)items.append(el('span','muted',none));r.append(items);return r},arrow=on=>el('div','flow-arrow'+(on.some(x=>x.status==='차단'||isLate(x))?' bad':''),'↓');
  box.append(el('h2','','이어진 흐름'),row('앞',before,'먼저 끝나야 하는 작업이 없습니다.'));if(before.length)box.append(arrow(before));box.append(row('지금',[t],''));if(after.length)box.append(arrow([t]));box.append(row('다음',after,'이 작업을 기다리는 작업이 없습니다.'));
  if(stacked()&&currentView()==='dashboard')box.append(btn('타임라인에서 연결 보기',()=>{holdLinks(t.id)},'only-phone'));return box;
}

// ── 상세 정보에 보고, 결정 선택지, 맞춤 확인을 더한다.
const baseDetail=renderDetail;
renderDetail=function(){
  baseDetail();const box=$('detail'),item=detail&&state?.[detail.kind]?.find(x=>x.id===detail.id);if(!item||box.classList.contains('hidden'))return;
  const facts=box.querySelector('.facts'),fact=(name,node)=>{const d=el('div'),dd=el('dd');dd.append(node);d.append(el('dt','',name),dd);facts.append(d)},link=(kind,x)=>btn(x.title,()=>openDetail(kind,x.id),'link'),viewer=role()==='viewer';
  if(detail.kind==='tasks'){
    const can=may(item),f=forecast(state).get(item.id),more=[];
    // 앞 작업 → 이 작업 → 다음 작업을 이어진 모양으로 보여 준다. 글로만 적던 앞·다음 작업 칸은 뺀다.
    for(const d of [...facts.children])if(['앞 작업','다음 작업'].includes(d.firstChild.textContent))d.remove();
    more.push(flowBox(item));
    if(item.status!=='완료'&&f.end>day(item.end))fact('예상 완료',dday(f.end)+' (계획보다 '+(f.end-day(item.end))+'일 늦음)');
    if(item.block){const n=el('div','notice bad');n.append(el('b','','막힌 이유'),el('div','',item.block.reason),el('div','muted',item.block.by+' · '+md(item.block.at)));more.push(n)}
    if(item.ask){const n=el('div','notice');n.append(el('b','',item.ask.by+' 님의 물음'),el('div','',item.ask.text));if(ownersOf(item).includes(me()))n.append(btn('답하기',()=>answer(item),'primary'));more.push(n)}
    const open=state.decisions.filter(d=>d.task===item.id);if(open.length){const s=el('section');s.append(el('h2','','이 작업의 결정 요청'));for(const d of open){const b=el('button','line');b.append(el('span','',d.title),el('span','muted',d.done?'결정 완료':'결정 대기 · '+md(d.due)));b.onclick=()=>openDetail('decisions',d.id);s.append(b)}more.push(s)}
    if(can&&item.status!=='완료'){const s=el('section');s.append(el('h2','','보고하기'),reportRow(item));more.push(s)}else if(leading()&&item.status!=='완료'&&item.owner&&can)more.push(btn('담당자에게 묻기',()=>askOwner(item)));
    facts.after(...more);const seg=box.querySelector('.segments');
    if(can){const b=[...seg.children].find(b=>b.dataset.status==='차단');if(item.status!=='차단')b.onclick=()=>reportBlock(item)}
    else{seg.parentNode.remove();box.classList.add('readonly');for(const i of box.querySelectorAll('.plan-row input'))i.disabled=true;$('plan').append(el('p','muted',viewer?'보기만 할 수 있는 역할입니다.':'담당자와 팀장이 고칠 수 있는 작업입니다.'))}
    box.classList.toggle('readonly',!can);
  }else if(detail.kind==='goals'){
    const o=outlook(state,item);if(o&&!item.done)fact('예상 완료',dday(o.end)+(o.over>0?' (마감보다 '+o.over+'일 늦음)':' (마감 안)'));facts.after(fitSection(item));
  }else{
    const t=state.tasks.find(t=>t.id===item.task);if(item.by)fact('요청한 사람',item.by);fact('결정할 사람',item.to||'팀장');if(t)fact('작업',link('tasks',t));const can=decides(item);
    if(item.options?.length){const s=el('section');s.append(el('h2','',item.done?'선택지':can?'하나를 고르면 바로 반영됩니다':'선택지와 결과'),optionList(item,()=>$('recordText')?.value.trim()));facts.after(s);if(!item.done&&can){const l=$('recordText').parentNode;l.firstChild.textContent='이유 (고르기 전에 적으면 함께 남습니다)';$('recordText').placeholder='선택지에 없는 내용으로 정하려면 여기에 적고 아래 버튼을 누르세요.';l.nextElementSibling.textContent='적은 내용으로 정하기';l.nextElementSibling.className=''}}
    if(!item.done&&!can){const l=$('recordText').parentNode;l.nextElementSibling.remove();l.remove()}
  }
  if(viewer){const l=$('recordText')?.parentNode;l?.nextElementSibling?.remove();l?.remove()}
};

// ── 진행 보고서: 고른 기간의 기록과 지금 상태를 글로 정리한다. 앱에 있는 사실만 쓴다.
function reportText(days){
  const from=today()-days+1,f=forecast(state),L=[],part=(title,rows,none='없음')=>{L.push('',title);L.push(...(rows.length?rows.map(x=>'- '+x):['- '+none]))},who=t=>t.owner||'담당 미정';
  L.push(state.project.title+' 진행 보고','기간: '+dday(from)+'~'+dday(today()),'전체 작업 '+state.tasks.length+'개 중 '+state.tasks.filter(t=>t.status==='완료').length+'개 완료','',...headline());
  part('[목표]',state.goals.map(g=>{const o=outlook(state,g,f);return g.title+': '+(g.done?'완성':!o?'작업 없음':'마감 '+md(g.due)+', 예상 '+dday(o.end)+(o.over>0?' ('+o.over+'일 늦음'+(o.cause?', 원인 '+o.cause.title:'')+')':'')+', '+o.all+'개 중 '+o.done+'개 완료')}));
  const finished=state.tasks.filter(t=>t.status==='완료'&&day(t.doneAt||t.end)>=from);part('[끝낸 일]',finished.map(t=>t.title+' ('+who(t)+')'));
  part('[문제발생]',issues().map(t=>t.title+' ('+who(t)+'): '+(t.status==='차단'?'막힘'+(t.block?' - '+t.block.reason:''):(today()-day(t.end))+'일 지남')));
  part('[정한 일]',state.decisions.filter(d=>d.done&&d.doneAt&&day(d.doneAt)>=from).map(d=>d.title+' → '+(d.options?.find(o=>o.id===d.chosen)?.text||'결정 완료')));
  part('[정해야 할 일]',state.decisions.filter(d=>!d.done).map(d=>d.title+' ('+(d.to||'팀장')+', '+md(d.due)+'까지)'));
  part('[맞지 않는 곳]',mismatches().map(c=>c.goal.title+': '+c.want+' ('+c.text+')'));
  part('[앞으로 7일]',state.tasks.filter(t=>t.status!=='완료'&&day(t.start)<=today()+6).sort((a,b)=>a.end.localeCompare(b.end)).map(t=>t.title+' ('+who(t)+', '+md(t.end)+'까지)'));return L.join('\n');
}
function openReport(){const days=field('days','기간','7','select',[['1','오늘'],['7','최근 7일'],['30','최근 30일']]),text=field('text','보고서 (복사하기 전에 고칠 수 있습니다)',reportText(7),'textarea'),box=text.children[0];box.id='reportText';days.children[0].onchange=e=>box.value=reportText(Number(e.target.value));openAsk('진행 보고서',[days,text],'복사하기',async()=>{try{await navigator.clipboard.writeText(box.value)}catch{box.focus();box.select();throw new Error('자동으로 복사하지 못했습니다. 선택된 글을 직접 복사해 주세요.')}return '보고서를 복사했습니다. 팀 채팅에 붙여 넣으면 됩니다.'})}

// ── 팀장 화면
VIEWS.leader='leaderView';
function headline(){
  const f=forecast(state),slow=state.goals.filter(g=>!g.done).map(g=>({g,o:outlook(state,g,f)})).filter(x=>x.o?.over>0).sort((a,b)=>b.o.over-a.o.over),mine=state.decisions.filter(d=>!d.done&&decides(d)).length,bad=mismatches().length,late=issues().length,out=[];
  if(slow.length)out.push('‘'+slow[0].g.title+'’ 완성이 마감보다 '+slow[0].o.over+'일 늦어질 것으로 보입니다.'+(slow[0].o.cause?' 원인은 ‘'+slow[0].o.cause.title+'’입니다.':'')+(slow.length>1?' 늦어지는 목표가 '+(slow.length-1)+'개 더 있습니다.':''));
  else out.push(state.tasks.length?'지금 계획대로면 모든 목표가 마감 안에 끝납니다.':'작업을 추가하면 예상 완료일과 할 일을 여기에 정리합니다.');
  const todo=[mine&&'정할 일 '+mine+'개',late&&'문제발생 '+late+'개',bad&&'서로 맞지 않는 곳 '+bad+'개'].filter(Boolean);if(todo.length)out.push(todo.join(', ')+'가 기다리고 있습니다.');return out;
}
function renderLeader(){
  if(!state)return;const box=$('leaderBoard'),panel=(title,note,cls='')=>{const p=el('section','panel '+cls);p.append(el('h2','',title));if(note)p.append(el('p','muted',note));return p},f=forecast(state),open=(kind,id)=>()=>go('dashboard').then(()=>openDetail(kind,id));
  const top=el('section','panel summary');const bar=el('div','between');bar.append(el('div','muted','오늘의 요약 · '+md(iso(today()))),btn('진행 보고서 만들기',openReport,'back'));top.append(bar,...headline().map((x,i)=>el(i?'p':'h1','',x)));
  const act=panel('지금 정할 일','고르면 날짜와 기록에 바로 반영됩니다.','act'),card=(cls,tag,title,line,...rest)=>{const c=el('article','deal '+cls),h=el('div','between');h.append(el('span','kind',tag),el('span','muted',line));c.append(h,el('b','',title),...rest.filter(Boolean));return c};let n=0;
  for(const d of state.decisions.filter(d=>!d.done&&decides(d)).sort((a,b)=>a.due.localeCompare(b.due))){n++;act.append(card('dec','결정',d.title,(d.by?d.by+' 요청 · ':'')+md(d.due)+'까지',d.note&&el('p','',d.note.split('\n')[0]),d.options?.length?optionList(d):btn('열어서 정하기',open('decisions',d.id))))}
  const asked=t=>t.ask?el('p','muted','‘'+t.ask.text+'’라고 물었고 답을 기다립니다.'):null;
  for(const t of issues().sort((a,b)=>a.end.localeCompare(b.end))){n++;const after=followers(t.id).filter(x=>x.status!=='완료'),row=el('div','row');if(may(t)){if(t.status==='차단')row.append(btn('풀렸어요',()=>unblock(t)));if(!ownersOf(t).includes(me())&&t.owner)row.append(btn('담당자에게 묻기',()=>askOwner(t)));row.append(btn('날짜 바꾸기',()=>reportDelay(t)))}row.append(btn('작업 보기',open('tasks',t.id),'link'));
    act.append(card('late','문제발생',t.title,(t.owner||'담당 미정')+(isLate(t)?' · '+(today()-day(t.end))+'일 지남':''),t.block&&el('p','','이유: '+t.block.reason),after.length&&el('p','muted','함께 밀릴 수 있는 일: '+after.slice(0,3).map(x=>x.title).join(', ')+(after.length>3?' 외 '+(after.length-3)+'개':'')),asked(t),row))}
  for(const c of mismatches()){n++;const row=el('div','row');for(const [x,y] of [[c.a,c.b],[c.b,c.a]]){const t=state.tasks.find(t=>t.id===x.part.task);if(t&&may(t)&&t.status!=='완료'&&!t.ask)row.append(btn(x.part.name+' 쪽을 맞추기',()=>askOwner(t,josa(x.label,'을','를')+' '+y.value+y.unit+(c.rule.op==='='?'로':x===c.a?(c.rule.op==='≤'?' 이하로':' 이상으로'):(c.rule.op==='≤'?' 이상으로':' 이하로'))+' 맞춰 주세요. 끝나면 목표의 값을 고쳐 주세요.')))}row.append(btn('목표 보기',open('goals',c.goal.id),'link'));const waiting=[c.a,c.b].map(x=>state.tasks.find(t=>t.id===x.part.task)).find(t=>t?.ask);act.append(card('fitbad','맞지 않음',c.want,c.goal.title,el('p','','지금은 '+c.text),waiting&&el('p','muted',(waiting.owner||'담당자')+' 님에게 부탁하고 기다리는 중입니다.'),row))}
  const others=state.decisions.filter(d=>!d.done&&!decides(d));if(others.length)act.append(el('h2','sub','다른 사람이 정할 일'),...others.map(d=>{const b=el('button','line');b.append(el('span','',d.title),el('span','muted',(d.to||'팀장')+' · '+md(d.due)+'까지'));b.onclick=open('decisions',d.id);return b}));if(!n)act.append(el('p','empty','지금 정할 일이 없습니다.'));
  const goals=panel('목표별 예상 완료','늦은 일과 이어진 순서로 앱이 계산합니다. 막힌 일은 오늘 풀린다고 봅니다.');
  for(const g of [...state.goals].sort((a,b)=>a.due.localeCompare(b.due))){const o=outlook(state,g,f),b=el('button','outlook'),h=el('span','between'),bar=el('span','bar'),fill=el('i'),bad=!g.done&&o?.over>0;h.append(el('b','',g.title),el('span','pill '+(bad?'bad':'ok'),g.done?'완성':!o?'작업 없음':bad?o.over+'일 늦음':'마감 안'));fill.style.width=(g.done?100:o?o.done/o.all*100:0)+'%';bar.append(fill);b.append(h,bar,el('span','muted','마감 '+md(g.due)+(o&&!g.done?' · 예상 '+dday(o.end)+' · '+o.all+'개 중 '+o.done+'개 완료':'')));if(bad&&o.cause)b.append(el('span','muted','원인: '+o.cause.title+' ('+(o.cause.owner||'담당 미정')+')'));b.onclick=open('goals',g.id);goals.append(b)}if(!state.goals.length)goals.append(el('p','muted','목표가 없습니다.'));
  const load=panel('앞으로 7일의 할 일','숫자는 그날 맡은 작업 수입니다. 늦은 일은 오늘에 셉니다.'),table=el('table','load'),head=el('tr');head.append(el('th','','이름'),...Array.from({length:7},(_,i)=>{const th=el('th','',i?dday(today()+i):'오늘');th.scope='col';return th}));table.append(head);
  for(const name of [...new Set([...people().filter(m=>m.role!=='viewer').map(m=>m.name),...state.tasks.flatMap(ownersOf)])]){const tr=el('tr'),th=el('th','',name),mine=state.tasks.filter(t=>t.status!=='완료'&&ownersOf(t).includes(name));th.scope='row';tr.append(th,...Array.from({length:7},(_,i)=>{const at=today()+i,c=mine.filter(t=>day(t.start)<=at&&(day(t.end)>=at||i===0)).length,td=el('td','n'+Math.min(c,3),c||'');td.title=name+' '+dday(at)+': '+c+'개';return td}));table.append(tr)}load.append(table);
  const side=el('div','leader-side');side.append(goals,load);box.replaceChildren(top,act,side);
}

// ── 나에게 온 소식과 보고 버튼 (내 임무)
const baseNow=renderNow;
renderNow=function(who){
  baseNow(who);const box=$('nowTask'),mine=who===me(),card=box.querySelector('.now');if(!mine)return;
  const now=card&&state.tasks.find(t=>t.title===card.querySelector('h1').textContent&&ownersOf(t).includes(who)&&t.status!=='완료');if(now&&may(now)){card.append(reportRow(now));if(now.status==='차단')card.querySelector('.row .primary')?.remove()}
  const news=[],mineTasks=state.tasks.filter(t=>ownersOf(t).includes(who));
  for(const t of mineTasks)if(t.ask)news.push(['물음',t.ask.by+': '+t.ask.text,t.title,'답하기',()=>answer(t)]);
  for(const d of state.decisions)if(!d.done&&d.to===who)news.push(['결정',d.title,(d.by||'')+' 요청 · '+md(d.due)+'까지','정하기',()=>openDetail('decisions',d.id)]);
  for(const d of state.decisions)if(d.done&&d.by===who&&d.to!==who&&d.doneAt&&today()-day(d.doneAt)<=7)news.push(['결과',d.title,'→ '+(d.options?.find(o=>o.id===d.chosen)?.text||'결정 완료'),'보기',()=>openDetail('decisions',d.id)]);
  for(const t of mineTasks)if(t.status==='예정'&&day(t.start)<=today()+1&&predsOf(t).length&&predsOf(t).every(p=>state.tasks.find(x=>x.id===p)?.status==='완료'))news.push(['시작 가능',t.title,'앞 작업이 모두 끝났습니다.','보기',()=>openDetail('tasks',t.id)]);
  if(news.length){const p=el('article','panel news');p.append(el('h2','','나에게 온 소식 '+news.length));for(const [tag,title,line,label,run] of news.slice(0,6)){const r=el('div','news-row'),i=el('div');i.append(el('span','kind',tag),el('b','',title),el('div','muted',line));r.append(i,btn(label,run));p.append(r)}box.prepend(p)}
};

renderTeam=(base=>function(){base();if(currentView()==='leader'&&state)renderLeader()})(renderTeam);
const baseRender=render;
render=function(){baseRender();document.body.dataset.role=role()||'';for(const id of ['leaderTab','goLeader'])$(id).classList.toggle('hidden',!leading());$('leaderStats').replaceChildren(stat(state.decisions.filter(d=>!d.done&&decides(d)).length,'정할 일'),stat(mismatches().length,'맞지 않는 곳'));if(currentView()==='leader'){if(leading())renderLeader();else go('home')}};
const baseShow=showView;
showView=function(v){if(v==='leader'&&state&&!leading())return go('home');baseShow(v);if(v==='leader'&&state)renderLeader();measureHead()};
// 편집 창에서 끝나는 날을 바꾸면 이어진 일도 함께 옮긴다. 남의 일까지 바뀌면 보고로 안내한다.
function pushEdited(next,id){const old=state.tasks.find(t=>t.id===id),now=next.tasks.find(t=>t.id===id);if(!old||!now)return 0;const gaps=gapsOf(state),moved=pushAfter(next,[id],gaps);if(moved.some(t=>!may(t)))throw new Error('날짜를 바꾸면 다른 사람의 작업도 밀립니다. 작업 정보의 ‘늦어질 것 같아요’로 팀장에게 요청해 주세요.');return moved.length}
const cleanDate=v=>/^\d{4}-\d{2}-\d{2}$/.test(v||'')&&Number.isFinite(day(v))&&iso(day(v))===v&&Math.abs(day(v)-today())<3650?v:'';
const baseValidate=validateState;
validateState=function(s){baseValidate(s);const bad=()=>{throw new Error('자료의 형식이 올바르지 않습니다.')},str=(v,n)=>v===undefined||typeof v==='string'&&v.length<=n||bad();
  for(const d of s.decisions){for(const k of ['by','to','task'])str(d[k],100);if(d.options!==undefined){if(!Array.isArray(d.options)||d.options.length>6)bad();for(const o of d.options){if(!o||typeof o.text!=='string')bad();str(o.text,300);if(o.end&&!cleanDate(o.end)||o.days!==undefined&&!(Number.isInteger(o.days)&&o.days>=0&&o.days<=365))bad()}}}
  for(const t of s.tasks){if(t.block)str(t.block.reason,3000);if(t.ask)str(t.ask.text,500)}
  for(const g of s.goals){if(!Array.isArray(g.parts??[])||!Array.isArray(g.rules??[])||(g.parts||[]).length>50)bad();for(const p of g.parts||[]){if(typeof p?.name!=='string'||!Array.isArray(p.specs))bad();for(const x of p.specs)if(typeof x?.name!=='string'||!Number.isFinite(x.value)||typeof x.unit!=='string')bad()}for(const r of g.rules||[])if(!Object.hasOwn(OPS,r?.op))bad()}
  if(new Blob([JSON.stringify(s)]).size>2_000_000)throw new Error('저장할 데이터는 2MB 이하여야 합니다. 끝난 작업의 기록을 줄여 주세요.');return s};
