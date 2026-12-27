// 파일 직접 실행 모드의 실제 앱 코드를 실행한다. 외부 패키지는 필요하지 않다.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const source=fs.readFileSync('dashboard/app.js','utf8');

function browser(storage=new Map()){
  const nodes=new Map();
  const node=()=>{const on=new Set();return {on,style:{},classList:{add:c=>on.add(c),remove:c=>on.delete(c),toggle:(c,f=!on.has(c))=>f?on.add(c):on.delete(c)},children:[],
    clientWidth:1200,scrollLeft:0,scrollTop:0,
    append(...x){this.children.push(...x)},replaceChildren(...x){this.children=x},
    addEventListener(){},setAttribute(){},focus(){},querySelector:()=>null,querySelectorAll:()=>[],dataset:{},showModal(){this.open=true},close(){this.open=false},
    click(){this.clicked=true},remove(){}}};
  const document={getElementById(id){if(!nodes.has(id))nodes.set(id,node());return nodes.get(id)},
    createElement:node,createElementNS:node,createTextNode:t=>({textContent:t}),querySelector:()=>node(),querySelectorAll:()=>[],body:node()};
  const context=vm.createContext({document,location:{protocol:'file:',pathname:'/test/index.html',href:'file:///test/index.html',hash:''},
    localStorage:{getItem:k=>storage.get(k)||null,setItem:(k,v)=>storage.set(k,v)},
    URL,Blob,Date,structuredClone,console,crypto:require('node:crypto').webcrypto,
    setTimeout:()=>0,clearTimeout(){},confirm:()=>true,
    fetch(){throw new Error('파일 모드에서 서버에 요청하면 안 됩니다.')}});
  vm.runInContext(source,context);
  const run=code=>vm.runInContext(code,context);
  // 새 프로젝트를 만들고 그 프로젝트의 처음 시작 창으로 들어간다.
  const open=async()=>{await new Promise(r=>setImmediate(r));const id=run('projects[0]?.id');if(id)await run(`go('home','${id}')`);else{await run(`createProject('새 프로젝트')`);await new Promise(r=>setImmediate(r))}};
  return {context,nodes,storage,run,open};
}


const settle=()=>new Promise(r=>setImmediate(r));

test('파일 모드에서 프로젝트 생성·목표 저장·재접속·타임라인 확대가 동작한다',async()=>{
  const app=browser();await settle();
  assert.equal(app.run('parseHash().view'),'projects');
  await app.open();
  assert.equal(app.nodes.get('projectTitle').textContent,'새 프로젝트');
  await app.run(`(async()=>{const next=structuredClone(state);next.project.title='검증 프로젝트';
    next.goals.push({id:'g',title:'저장된 목표',due:iso(today()+5),done:false,note:''});
    next.tasks.push({id:'t',title:'첫 작업',start:iso(today()),end:iso(today()+2),status:'진행 중',owner:'테스트',note:'',goal:'g',predecessor:''});await save(next)})()`);
  assert.equal(app.nodes.get('projectTitle').textContent,'검증 프로젝트');
  assert.equal(app.nodes.get('crumb').textContent,'검증 프로젝트');
  assert.equal(app.nodes.get('goals').children[0].children[1].textContent,'저장된 목표');
  app.run(`openEditor('goals','g')`);
  assert.equal(app.nodes.get('editor').open,true);
  app.nodes.get('zoomIn').onclick();
  assert.equal(app.nodes.get('zoom').textContent,'140%');
  const reloaded=browser(app.storage);await settle();
  assert.equal(reloaded.run('projects.length'),1);
  await reloaded.open();
  assert.equal(reloaded.nodes.get('projectTitle').textContent,'검증 프로젝트');
  assert.equal(reloaded.run('state.tasks[0].title'),'첫 작업');
});

test('로컬 모드에서도 잘못된 일정과 동시 수정은 기존 데이터를 덮어쓰지 않는다',async()=>{
  const app=browser();await settle();await app.open();
  const key=[...app.storage.keys()].find(k=>k.startsWith('pm-system-project:'));
  const before=app.storage.get(key);
  await assert.rejects(app.run(`save({...structuredClone(state),project:{...state.project,end:'2000-01-01'}})`));
  assert.equal(app.storage.get(key),before);
  await app.run('save(structuredClone(state))');
  const saved=app.storage.get(key);
  await assert.rejects(app.run(`request(statePath(),{method:'POST',body:JSON.stringify({state,revision:0})})`));
  assert.equal(app.storage.get(key),saved);
});

test('개인별 임무 창은 내 이름을 기본으로 담당자별 작업을 나눠 보여 준다',async()=>{
  const app=browser(new Map([['pm-system-me:/test/index.html','준호']]));await settle();await app.open();
  await app.run(`(async()=>{const next=structuredClone(state);
    next.tasks.push({id:'a',title:'지연된 일',start:iso(today()-5),end:iso(today()-1),status:'진행 중',owner:'민지',note:'',goal:'',predecessor:''});
    next.tasks.push({id:'b',title:'진행 일',start:iso(today()),end:iso(today()+2),status:'진행 중',owner:'민지',note:'메모',goal:'',predecessor:''});
    next.tasks.push({id:'c',title:'다른 사람 일',start:iso(today()),end:iso(today()+2),status:'예정',owner:'준호',note:'',goal:'',predecessor:''});
    next.tasks.push({id:'d',title:'미정 일',start:iso(today()),end:iso(today()+2),status:'완료',owner:'',note:'',goal:'',predecessor:''});
    await save(next)})()`);
  assert.equal(app.run('JSON.stringify(members())'),JSON.stringify(['민지','준호','']));
  assert.equal(app.nodes.get('member').value,'준호');
  assert.equal(app.nodes.get('mTodo').textContent,1);
  app.nodes.get('member').value='민지';app.nodes.get('member').onchange({target:app.nodes.get('member')});
  assert.equal(app.nodes.get('mIssue').textContent,1);
  assert.equal(app.nodes.get('mDoing').textContent,1);
  const groups=app.nodes.get('missionList').children;
  assert.equal(groups.length,2);
  assert.equal(groups[0].children[1].children[0].textContent,'지연된 일');
});

test('이름 변경 전 키로 저장된 브라우저 데이터는 첫 프로젝트로 옮겨진다',async()=>{
  const old=new Map([['roh'+'ang-dashboard-v1:/test/index.html',JSON.stringify({version:1,revision:3,project:{title:'이전 데이터',purpose:'',success:'',start:'2026-11-01',end:'2026-11-30'},goals:[],tasks:[],decisions:[]})]]);
  const app=browser(old);await settle();
  assert.equal(app.run('projects[0].state.project.title'),'이전 데이터');
  await app.open();
  assert.equal(app.nodes.get('projectTitle').textContent,'이전 데이터');
  await app.run('save(structuredClone(state))');
  assert.equal(app.storage.has('pm-system-project:local-1:/test/index.html'),true);
});

test('처음 시작 창은 두 하위 창의 요약과 지금 확인할 일을 보여 주고 각 창으로 이동한다',async()=>{
  const app=browser(new Map([['pm-system-me:/test/index.html','민지']]));await settle();await app.open();
  await app.run(`(async()=>{const next=structuredClone(state);
    next.tasks.push({id:'a',title:'지연된 일',start:iso(today()-5),end:iso(today()-1),status:'진행 중',owner:'민지',note:'',goal:'',predecessor:''});
    next.decisions.push({id:'d',title:'예산 결정',due:iso(today()+3),done:false,note:''});await save(next)})()`);
  assert.equal(app.run('currentView()'),'home');
  assert.equal(app.nodes.get('missionEntryTitle').textContent,'민지 님의 임무');
  const todo=app.nodes.get('homeTodo').children.map(b=>b.children[0].textContent);
  assert.equal(JSON.stringify(todo),JSON.stringify(['지연된 일','예산 결정']));
  app.nodes.get('homeTodo').children[1].onclick();
  assert.equal(app.nodes.get('editor').open,true);
  await app.nodes.get('goMissions').onclick();
  assert.match(app.run('location.hash'),/\/missions$/);
});

test('내 프로젝트 목록은 프로젝트마다 내 임무를 세고 내 작업이 있는 프로젝트를 먼저 보여 준다',async()=>{
  const app=browser(new Map([['pm-system-me:/test/index.html','민지']]));await settle();
  for(const [title,owner] of [['다른 팀 프로젝트','준호'],['내 프로젝트','민지']]){
    await app.run(`createProject(${JSON.stringify(title)})`);await settle();
    await app.run(`(async()=>{const next=structuredClone(state);
      next.tasks.push({id:'t',title:'일',start:iso(today()),end:iso(today()+2),status:'진행 중',owner:${JSON.stringify(owner)},note:'',goal:'',predecessor:''});await save(next)})()`);
  }
  await app.run(`go('projects')`);await settle();
  assert.equal(app.run('projects.length'),2);
  const cards=app.nodes.get('projectList').children;
  assert.equal(cards[0].children[1].textContent,'내 프로젝트');
  assert.equal(cards[0].children[3].children[0].children[0].textContent,'1');
  await cards[1].onclick();
  assert.equal(app.nodes.get('projectTitle').textContent,'다른 팀 프로젝트');
});

test('새 프로젝트는 이름을 받아 만들고, 같은 이름은 막으며, 프로젝트 안에서 목록으로 돌아갈 수 있다',async()=>{
  const app=browser();await settle();
  app.nodes.get('newProject').onclick();
  assert.equal(app.nodes.get('newProjectDialog').open,true);
  app.nodes.get('newProjectTitle').value='  ';
  await app.nodes.get('newProjectForm').onsubmit({preventDefault(){}});
  assert.match(app.nodes.get('newProjectError').textContent,/이름을 입력/);
  app.nodes.get('newProjectTitle').value='첫째';
  await app.nodes.get('newProjectForm').onsubmit({preventDefault(){}});
  assert.equal(app.nodes.get('projectTitle').textContent,'첫째');
  await app.nodes.get('brand').onclick();
  assert.equal(app.run('parseHash().view'),'projects');
  app.nodes.get('newProject').onclick();app.nodes.get('newProjectTitle').value='첫째';
  await app.nodes.get('newProjectForm').onsubmit({preventDefault(){}});
  assert.match(app.nodes.get('newProjectError').textContent,/같은 이름/);
  app.nodes.get('newProjectTitle').value='둘째';
  await app.nodes.get('newProjectForm').onsubmit({preventDefault(){}});
  await app.nodes.get('brand').onclick();
  assert.equal(app.run('projects.length'),2);
  const titles=app.nodes.get('projectList').children.map(c=>c.children[1].textContent).sort();
  assert.equal(JSON.stringify(titles),JSON.stringify(['둘째','첫째']));
  await app.nodes.get('projectList').children.find(c=>c.children[1].textContent==='둘째').onclick();
  assert.equal(app.nodes.get('projectTitle').textContent,'둘째');
});

test('세로 타임라인은 날짜가 겹치는 작업을 다른 줄에 놓고, 이어진 작업은 한 줄로 유지하며, 목표를 좌우로 나눈다',async()=>{
  const app=browser();await settle();await app.open();
  const spots=app.run(`(()=>{const t=(id,start,end,goal,predecessor='')=>({id,title:id,start,end,owner:'',status:'예정',goal,predecessor,note:''});
    const {spots}=arrange([t('a','2026-12-12','2026-12-16','g1'),t('b','2026-12-17','2026-12-23','g1','a'),t('c','2026-12-15','2026-12-20','g1'),t('d','2026-12-17','2026-12-19','g2')],[{id:'g1'},{id:'g2'}],d=>(d-day('2026-12-01'))*scale);
    return JSON.stringify(Object.fromEntries([...spots].map(([id,s])=>[id,[s.side,s.lane]])))})()`);
  assert.equal(spots,JSON.stringify({a:[0,0],b:[0,0],c:[0,1],d:[1,0]}));
});

test('작업 상세는 상태와 기록을 저장하고, 결정은 정한 내용을 남기며 완료된다',async()=>{
  const app=browser(new Map([['pm-system-me:/test/index.html','민지']]));await settle();await app.open();
  await app.run(`(async()=>{const next=structuredClone(state),t=(id,predecessor)=>({id,title:id,start:iso(today()),end:iso(today()),owner:'민지',status:'예정',goal:'',predecessor,note:'처음 내용'});
    next.tasks.push(t('a',''),t('b','a'),t('c','b'));next.decisions.push({id:'d',title:'장소',due:iso(today()),done:false,note:''});await save(next)})()`);
  assert.equal(app.run(`followers('a').map(t=>t.id).join()`),'b,c');
  await app.run(`change('tasks','a',{status:'완료',note:withRecord(state.tasks[0].note,'확인함')},'')`);
  assert.equal(app.run('state.tasks[0].status'),'완료');
  assert.match(app.run('state.tasks[0].note'),/^처음 내용\n\[\d+\/\d+ 민지\] 확인함$/);
  assert.throws(()=>app.run(`withRecord('가'.repeat(2999),'더')`),/3,000자/);
  await app.run(`go('dashboard')`);app.run(`openDetail('decisions','d')`);
  app.run(`$('detail').children.at(-2).children.at(-2).children[0].value='실내로 한다'`);
  await app.run(`$('detail').children.at(-2).children.at(-1).onclick()`);
  assert.equal(app.run('state.decisions[0].done'),true);
  assert.match(app.run('state.decisions[0].note'),/결정: 실내로 한다$/);
});

test('내 프로젝트 목록은 모든 프로젝트의 작업을 거르고 검색한다',async()=>{
  const app=browser();await settle();await app.open();
  await app.run(`(async()=>{const next=structuredClone(state),t=(id,owner,end,status='예정')=>({id,title:id,start:iso(today()-5),end:iso(today()+end),owner,status,goal:'',predecessor:'',note:''});
    next.tasks=[t('나중','민지',3),t('늦음','지은',-2),t('오늘','민지',0),t('끝','민지',-4,'완료'),t('미정','',1)];await save(next)})()`);
  await app.run(`go('projects')`);await settle();
  const names=()=>app.nodes.get('myWork').children.filter(b=>b.className==='fbTask').map(b=>b.children[1].children[0].textContent);
  const pick=i=>{app.nodes.get('filters').children[i].onclick();return names()};
  assert.deepEqual(names(),[]); // 이름이 없으면 미배정 작업을 내 일로 세지 않는다.
  app.storage.set(app.run('meKey'),'민지');app.run('drawQueue()');
  assert.deepEqual(names(),['오늘','나중']);
  assert.deepEqual(pick(1),['늦음']);
  assert.deepEqual(pick(2),['오늘']);
  assert.deepEqual(pick(3),['늦음','오늘','미정','나중','끝']);
  app.nodes.get('finder').value='지은';app.nodes.get('finder').oninput();
  assert.deepEqual(names(),['늦음']);
});

test('타임라인은 이어진 일과 문제 경로를 강조하고, 숨긴 목표는 대시보드에서만 빠진다',async()=>{
  const app=browser();await settle();await app.open();
  await app.run(`(async()=>{const next=structuredClone(state),t=(id,goal,predecessor,start,end)=>({id,title:id,start:iso(today()+start),end:iso(today()+end),owner:'민지',status:'예정',goal,predecessor,note:''});
    next.goals=['g1','g2'].map(id=>({id,title:id,due:iso(today()+9),done:false,note:''}));
    next.tasks=[t('늦음','g1','',-5,-2),t('다음','g2','늦음',0,2),t('별개','g2','',0,3)];await save(next)})()`);
  await app.run(`go('dashboard')`);
  const cards=(world='world')=>app.nodes.get(world).children.filter(n=>n.className?.startsWith('task '));
  const off=()=>cards().filter(n=>n.on.has('off')).map(n=>n.title.split(' ')[0]);
  assert.deepEqual(off(),[]);
  app.nodes.get('focusRisk').onclick();
  assert.deepEqual(off(),['별개']); // 늦은 일과 그 뒤에 이어진 일만 진하게 남는다.
  app.nodes.get('focusRisk').onclick();
  const lone=cards().find(n=>n.title.startsWith('별개'));
  lone.onpointerenter({pointerType:'mouse'});
  assert.deepEqual(off().sort(),['늦음','다음']);
  assert.ok(cards().includes(lone)); // 다시 그리지 않으므로 누르던 카드가 그대로 있다.
  lone.onpointerleave();assert.deepEqual(off(),[]);
  const pill=text=>app.nodes.get('sides').children.flatMap(n=>n.children||[]).find(n=>n.textContent===text);
  pill('g2').onclick();
  assert.equal(cards().length,1);
  await app.run(`go('missions')`);assert.equal(cards('mWorld').length,3);
  await app.run(`go('dashboard')`);pill('g2').onclick();
  assert.equal(cards().length,3);
});

test('내 계정에서 이름을 바꾸면 내 할 일의 기준이 바뀐다',async()=>{
  const app=browser();await settle();await app.open();
  await app.run(`(async()=>{const next=structuredClone(state);next.tasks=[{id:'t',title:'편집',start:iso(today()),end:iso(today()+1),owner:'민지',status:'예정',goal:'',predecessor:'',note:''}];await save(next)})()`);
  await app.run(`go('projects')`);await settle();
  app.nodes.get('account').onclick();
  assert.equal(app.nodes.get('accountDialog').open,true);
  assert.ok(app.nodes.get('accountLogin').on.has('hidden')); // 로그인이 없는 방식에서는 로그아웃을 보이지 않는다.
  app.nodes.get('me').value=' 민지 ';
  await app.nodes.get('accountForm').onsubmit({preventDefault(){}});
  assert.equal(app.run('me()'),'민지');
  assert.equal(app.nodes.get('accountDialog').open,false);
  assert.equal(app.nodes.get('myWork').children[0].className,'fbTask');
});

test('내 계정은 프로젝트 목록에만, 프로젝트 설정은 프로젝트 홈에서 열리고 다른 화면으로 가면 닫힌다',async()=>{
  const app=browser();await settle();const hidden=()=>app.nodes.get('account').on.has('hidden');
  assert.equal(hidden(),false);
  await app.open();
  assert.equal(hidden(),true);
  app.nodes.get('projectSettings').onclick();
  assert.equal(app.nodes.get('projectDialog').open,true);
  await app.run(`go('projects')`);await settle();
  assert.equal(app.nodes.get('projectDialog').open,false);
  assert.equal(hidden(),false);
});

test('세부 계획은 작업에 저장되고, 편집해도 남으며, 작업을 옮기면 함께 옮겨진다',async()=>{
  const app=browser();await settle();await app.open();
  await app.run(`(async()=>{const next=structuredClone(state);next.tasks=[{id:'t',title:'촬영',start:'2026-12-01',end:'2026-12-05',owner:'민지',status:'예정',goal:'',predecessor:'',note:''}];await save(next)})()`);
  await app.run(`savePlan('t',all=>[...all,{id:'s',title:'장비 점검',start:'2026-12-01',end:'2026-12-02',done:false}])`);
  assert.equal(app.run('planCount(state.tasks[0])'),'계획 0/1');
  // 길이를 그대로 두고 옮기면 같은 날수만큼 옮기고, 기간만 늘리면 그대로 둔다.
  assert.equal(app.run(`movedSteps(state.tasks[0],{start:'2026-12-04',end:'2026-12-08'})[0].start`),'2026-12-04');
  assert.equal(app.run(`movedSteps(state.tasks[0],{start:'2026-12-01',end:'2026-12-08'})[0].start`),'2026-12-01');
  app.run(`go('missions')`);app.run(`openDetail('tasks','t')`);
  assert.ok(app.nodes.get('mWorld').on.has('focus'));
  app.run('closeDetail()');
  assert.equal(app.nodes.get('mWorld').on.has('focus'),false);
  await assert.rejects(app.run(`savePlan('t',all=>all.map(s=>({...s,end:'2026-11-01'})))`));
  assert.equal(app.run('state.tasks[0].steps[0].end'),'2026-12-02');
});

test('내 임무에서 고른 작업은 꽉 차는 크기보다 축소되지 않고, 닫으면 원래 크기로 돌아온다',async()=>{
  const app=browser();app.nodes.get('mViewport').clientHeight=668;app.context.innerWidth=1366;await settle();await app.open();
  await app.run(`(async()=>{const next=structuredClone(state);const t=(id,a,b,predecessor)=>({id,title:id,start:iso(today()+a),end:iso(today()+b),owner:'민지',status:'예정',goal:'',predecessor,note:''});next.tasks=[t('앞',0,1,''),t('고른',2,6,'앞'),t('뒤',7,60,'고른')];await save(next)})()`);
  app.run(`go('missions')`);app.run(`openDetail('tasks','고른')`);
  assert.equal(app.run('scale'),120); // (668-34*2)/5일
  app.run('zoom(.1)');assert.equal(app.run('scale'),120);
  app.run('zoom(1.4)');assert.equal(app.run('scale'),168);
  // 한계 안에서는 스크롤만 하고, 넘으면 넘은 쪽 작업이 나타난다.
  app.run(`$('mViewport').scrollTop=focusRange().lo;scrollFocus(-100)`);
  assert.ok(app.run('pull')<0);assert.ok(app.nodes.get('peekBefore').style.opacity>0);assert.equal(app.nodes.get('peekAfter').style.opacity,0);
  assert.equal(app.nodes.get('peekBefore').children[0].children.length,1);
  app.run('closeDetail()');assert.equal(app.run('scale'),42);
});

test('내 임무 타임라인에는 고른 담당자의 작업만 나오고, 이어진 다른 사람의 작업은 앞뒤 안내로만 나온다',async()=>{
  const app=browser();app.context.innerWidth=1366;await settle();await app.open();
  await app.run(`(async()=>{const next=structuredClone(state);const t=(id,a,b,owner,predecessor)=>({id,title:id,start:iso(today()+a),end:iso(today()+b),owner,status:'예정',goal:'',predecessor,note:''});next.tasks=[t('가',0,1,'민수',''),t('나',2,3,'도윤','가'),t('다',4,5,'지은','나')];await save(next)})()`);
  app.run(`go('missions')`);app.run(`$('member').onchange({target:{value:'도윤'}})`);
  const ids=k=>app.run(`JSON.stringify(missionTasks().${k}.map(t=>t.id))`);
  assert.equal(ids('tasks'),'["나"]');assert.equal(ids('near'),'["가","다"]');
  app.run(`openDetail('tasks','다')`);assert.equal(ids('tasks'),'["나","다"]');
  app.run('closeDetail()');assert.equal(ids('tasks'),'["나"]');
});

test('팀을 나누면 대시보드를 팀별로 볼 수 있고, 팀마다 줄이 섞이지 않으며, 프로젝트를 편집해도 팀이 남는다',async()=>{
  const app=browser();await settle();await app.open();
  await app.run(`(async()=>{const next=structuredClone(state),t=(id,owner,start,end,predecessor='')=>({id,title:id,start:iso(today()+start),end:iso(today()+end),owner,status:'예정',goal:'',predecessor,note:''});
    next.tasks=[t('촬영','민수',0,3),t('편집','도윤',4,6,'촬영'),t('대본','지은',0,3),t('자막','지은',2,5),t('미정','',0,1)];
    let teams=[];for(const [who,name] of [['민수','촬영팀'],['도윤','편집팀'],['지은','기획팀'],['지은','대본팀'],['도윤','편집팀']])teams=joinTeam(teams,who,name);
    next.project.teams=teams;await save(next)})()`);
  assert.equal(app.run('JSON.stringify(state.project.teams)'),JSON.stringify([{name:'촬영팀',members:['민수']},{name:'편집팀',members:['도윤']},{name:'대본팀',members:['지은']}]));
  await app.run(`go('dashboard')`);app.nodes.get('byTeam').onclick();
  const of=cls=>app.nodes.get('world').children.filter(n=>n.className?.startsWith(cls));
  assert.deepEqual(of('band-name').map(n=>n.children[0].textContent),['촬영팀','편집팀','대본팀','팀 미정']);
  const box=n=>/left:([\d.-]+)px.*?width:([\d.]+)px/.exec(n.style.cssText).slice(1).map(Number),bands=of('band ').map(box).sort((a,b)=>a[0]-b[0]);
  for(let i=1;i<bands.length;i++)assert.ok(bands[i-1][0]+bands[i-1][1]<=bands[i][0]);
  for(const card of of('task ').map(box))assert.equal(bands.filter(b=>card[0]>=b[0]&&card[0]+card[1]<=b[0]+b[1]).length,1);
  const pill=app.nodes.get('sides').children.find(n=>n.textContent==='대본팀');pill.onclick();
  assert.equal(of('task ').length,3);
  app.nodes.get('byGoal').onclick();assert.equal(of('task ').length,5);assert.equal(of('band').length,0);
  await assert.rejects(app.run(`(async()=>{const next=structuredClone(state);next.project.teams=[{name:'',members:[]}];await save(next)})()`));
});

test('팀별 보기에서도 작업의 목표가 꼬리표로 보이고, 꼬리표를 누르면 그 목표의 일만 강조된다',async()=>{
  const app=browser();await settle();await app.open();
  await app.run(`(async()=>{const next=structuredClone(state),t=(id,owner,goal)=>({id,title:id,start:iso(today()),end:iso(today()+4),owner,status:'예정',goal,predecessor:'',note:''});
    next.goals=['g1','g2'].map(id=>({id,title:'목표 '+id,due:iso(today()+9),done:false,note:''}));next.project.teams=[{name:'촬영팀',members:['민수']},{name:'편집팀',members:['도윤']}];
    next.tasks=[t('가','민수','g1'),t('나','도윤','g1'),t('다','도윤','g2'),t('라','','')];await save(next)})()`);
  await app.run(`go('dashboard')`);
  const cards=()=>app.nodes.get('world').children.filter(n=>n.className?.startsWith('task ')),tags=()=>Object.fromEntries(cards().map(n=>[n.title[0],n.children.find(c=>c.className?.startsWith('tag '))?.children[1].textContent]));
  const pills=()=>app.nodes.get('sides').children.find(n=>n.className==='side tags').children,off=()=>cards().filter(n=>n.on.has('off')).map(n=>n.title[0]).sort();
  assert.deepEqual(tags(),{가:'촬영팀',나:'편집팀',다:'편집팀',라:undefined});
  app.nodes.get('byTeam').onclick();
  assert.deepEqual(tags(),{가:'목표 g1',나:'목표 g1',다:'목표 g2',라:undefined});
  assert.equal(app.run(`JSON.stringify(teamShare(state.goals[0]))`),JSON.stringify([{name:'촬영팀',done:0,all:1},{name:'편집팀',done:0,all:1}]));
  assert.deepEqual([...app.run(`lastTasks({id:'g'},[{id:'a',goal:'g'},{id:'b',goal:'g',predecessor:'a'},{id:'c',goal:'g'},{id:'d',goal:'h',predecessor:'c'}]).map(t=>t.id)`)],['b','c']);
  pills()[0].onclick();assert.deepEqual(off(),['다','라']);
  pills()[0].onclick();assert.deepEqual(off(),[]);
  pills()[1].onclick();app.nodes.get('byGoal').onclick();assert.deepEqual(off(),[]);
});
