// 파일 직접 실행 모드의 실제 앱 코드를 실행한다. 외부 패키지는 필요하지 않다.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
// 화면(index.html)이 불러오는 순서 그대로 실행한다. 타임라인은 폭이 0이면 그리지 않으므로, 여기서는 계산과 저장만 시험한다.
const source=['app','features','timeline'].map(f=>new vm.Script(fs.readFileSync(`dashboard/${f}.js`,'utf8'),{filename:f+'.js'}));

function browser(storage=new Map()){
  const nodes=new Map();
  // 화면 요소를 흉내 낸다. 선택자는 '.이름', '이름', 그 둘을 붙인 것만 안다.
  const node=(tag='div')=>{const on=new Set(),find=q=>{const m=/^([\w-]*)((?:\.[\w-]+)*)$/.exec(q.split(' ').at(-1)),hit=x=>m&&(!m[1]||x.tagName===m[1].toUpperCase())&&m[2].split('.').filter(Boolean).every(c=>x.classList.contains(c)),out=[],walk=x=>{for(const c of x.children||[]){if(typeof c!=='object')continue;if(c.classList&&hit(c))out.push(c);walk(c)}};walk(n);return out};
    const own=x=>{x.forEach(c=>{if(c&&typeof c==='object'){c.parentNode?.remove&&c.parentNode!==n&&(c.parentNode.children=c.parentNode.children.filter(k=>k!==c));c.parentNode=n}});return x};
    const n={tagName:String(tag).toUpperCase(),on,style:{setProperty(){}},classList:{contains:c=>on.has(c)||(n.className||'').split(' ').includes(c),add:c=>on.add(c),remove:c=>on.delete(c),toggle:(c,f=!on.has(c))=>f?on.add(c):on.delete(c)},children:[],
      clientWidth:0,offsetWidth:0,offsetHeight:0,scrollLeft:0,scrollTop:0,isConnected:true,
      get firstChild(){return n.children[0]},get lastChild(){return n.children.at(-1)},get nextElementSibling(){return n.parentNode?.children[n.parentNode.children.indexOf(n)+1]||null},
      append(...x){n.children.push(...own(x))},prepend(...x){n.children.unshift(...own(x))},replaceChildren(...x){n.children=own(x)},
      after(...x){n.parentNode?.children.splice(n.parentNode.children.indexOf(n)+1,0,...x);x.forEach(c=>c.parentNode=n.parentNode)},
      remove(){if(n.parentNode)n.parentNode.children=n.parentNode.children.filter(c=>c!==n);n.parentNode=null},
      addEventListener(){},setAttribute(){},focus(){},closest:()=>node(),querySelector:q=>find(q)[0]||null,querySelectorAll:find,dataset:{},showModal(){n.open=true},close(){n.open=false},
      getBoundingClientRect:()=>({top:0,left:0,right:0,bottom:0,width:0,height:0}),scrollIntoView(){},animate(){},click(){n.clicked=true}};return n};
  const document={getElementById(id){if(!nodes.has(id)){const made=[...nodes.values()].flatMap(n=>n.querySelectorAll('textarea')).find(n=>n.id===id);if(made)return made;nodes.set(id,node())}return nodes.get(id)},
    documentElement:node(),createElement:node,createElementNS:(_,tag)=>node(tag),createTextNode:t=>({textContent:t}),querySelector:()=>node(),querySelectorAll:()=>[],body:node()};
  const context=vm.createContext({document,location:{protocol:'file:',pathname:'/test/index.html',href:'file:///test/index.html',hash:''},
    localStorage:{getItem:k=>storage.get(k)||null,setItem:(k,v)=>storage.set(k,v)},
    URL,Blob,Date,structuredClone,console,crypto:require('node:crypto').webcrypto,
    setTimeout:()=>0,clearTimeout(){},requestAnimationFrame:()=>0,cancelAnimationFrame(){},matchMedia:()=>({matches:true}),MutationObserver:class{observe(){}},addEventListener(){},innerWidth:1366,innerHeight:800,scrollTo(){},scrollBy(){},confirm:()=>true,
    fetch(){throw new Error('파일 모드에서 서버에 요청하면 안 됩니다.')}});
  for(const script of source)script.runInContext(context);
  const run=code=>vm.runInContext(code,context);
  // 새 프로젝트를 만들고 그 프로젝트의 처음 시작 창으로 들어간다.
  const open=async()=>{await new Promise(r=>setImmediate(r));const id=run('projects[0]?.id');if(id)await run(`go('home','${id}')`);else{await run(`createProject('새 프로젝트')`);await new Promise(r=>setImmediate(r))}};
  return {context,nodes,storage,run,open};
}


const settle=()=>new Promise(r=>setImmediate(r));

test('파일 모드에서 프로젝트 생성·목표 저장·재접속이 동작한다',async()=>{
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
  await settle();assert.equal(app.run('currentView()'),'dashboard');assert.equal(app.run('detail.id'),'d'); // 결정을 누르면 타임라인에서 상세가 열린다.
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
  assert.equal(app.run('focus.id'),'t');app.run('closeDetail()');assert.equal(app.run('focus'),null);
  await assert.rejects(app.run(`savePlan('t',all=>all.map(s=>({...s,end:'2026-11-01'})))`));
  // 세부 작업끼리 잇기: 돌고 도는 연결은 막고, 지운 단계로 가는 연결은 함께 지운다.
  assert.throws(()=>app.run(`checkStepLinks([{id:'a',after:['b']},{id:'b',after:['a']}])`),/돌고/);
  assert.throws(()=>app.run(`checkStepLinks([{id:'a',after:['x']}])`),/연결/);
  app.run(`checkStepLinks([{id:'a'},{id:'b',after:['a']},{id:'c',after:['a','b']}])`);
  assert.equal(app.run(`JSON.stringify(dropLostLinks([{id:'b',after:['a']},{id:'c',after:['a','b']}]))`),'[{"id":"b"},{"id":"c","after":["b"]}]');
  assert.equal(app.run('state.tasks[0].steps[0].end'),'2026-12-02');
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

// 오늘을 기준으로 작업을 만드는 글귀. 앞 작업은 여러 개일 수 있다.
const T="const t=(id,a,b,status='예정',preds=[],more={})=>({id,title:id,start:iso(today()+a),end:iso(today()+b),owner:'민지',status,goal:'',predecessor:preds[0]||'',also:preds.slice(1),note:'',...more})";

test('팀은 이름으로 나누고, 함께하는 작업은 참여하는 팀마다 세며, 잘못된 팀은 저장하지 않는다',async()=>{
  const app=browser();await settle();await app.open();
  await app.run(`(async()=>{${T};const next=structuredClone(state);let teams=[];for(const [who,name] of [['민수','촬영팀'],['도윤','편집팀'],['지은','기획팀'],['지은','대본팀']])teams=joinTeam(teams,who,name);
    next.project.teams=teams;next.goals=[{id:'g',title:'영상',due:iso(today()+9),done:false,note:''}];next.tasks=[t('답사',0,1,'완료',[],{owner:'민수, 지은',goal:'g'}),t('편집',2,3,'예정',[],{owner:'도윤',goal:'g'})];await save(next)})()`);
  assert.equal(app.run('JSON.stringify(state.project.teams.map(t=>t.name))'),JSON.stringify(['촬영팀','편집팀','기획팀','대본팀']));
  assert.equal(app.run('JSON.stringify(teamShare(state.goals[0]))'),JSON.stringify([{name:'촬영팀',done:1,all:1},{name:'대본팀',done:1,all:1},{name:'편집팀',done:0,all:1}]));
  await assert.rejects(app.run(`(async()=>{const next=structuredClone(state);next.project.teams=[{name:'',members:[]}];await save(next)})()`));
});

test('팀은 팀원 없이도 만들 수 있고, 작업에 정한 팀이 담당자의 팀보다 먼저다',async()=>{
  const app=browser();await settle();await app.open();
  const teams=()=>JSON.parse(app.run('JSON.stringify(state.tasks.map(teamsOfTask))'));
  await app.run(`(async()=>{${T};const next=structuredClone(state);for(const n of ['촬영팀','편집팀'])next.project.teams=addTeam(next.project.teams||[],n);next.project.teams=joinTeam(next.project.teams,'민수','촬영팀');
    next.tasks=[t('답사',0,1,'예정',[],{owner:'민수'}),t('자막',0,1,'예정',[],{owner:'민수',teams:['편집팀']}),t('시사회',2,3,'예정',[],{owner:'',teams:['촬영팀','편집팀']})];await save(next)})()`);
  assert.deepEqual(teams(),[['촬영팀'],['편집팀'],['촬영팀','편집팀']]);
  assert.throws(()=>app.run(`addTeam(teamsOf(),' 촬영팀 ')`),/같은 이름/);
  // 편집 창에서 손대지 않은 팀은 담당자를 따라가고, 고른 팀과 새 팀은 작업에 적힌다.
  assert.equal(app.run(`pickedTeams(structuredClone(state),state.tasks[0],['촬영팀'],'')`),undefined);
  assert.equal(app.run(`{const n=structuredClone(state),list=pickedTeams(n,state.tasks[0],['촬영팀'],'음향팀');JSON.stringify([list,n.project.teams.map(t=>t.name)])}`),JSON.stringify([['촬영팀','음향팀'],['촬영팀','편집팀','음향팀']]));
  await app.run(`(async()=>{const next=structuredClone(state);next.project.teams=renameTeam(next,'편집팀','후반팀');await save(next)})()`);
  assert.deepEqual(teams(),[['촬영팀'],['후반팀'],['촬영팀','후반팀']]);
  await app.run(`(async()=>{const next=structuredClone(state);next.project.teams=dropTeam(next,'후반팀');await save(next)})()`);
  assert.deepEqual(teams(),[['촬영팀'],['촬영팀'],['촬영팀']]);assert.equal(app.run(`'teams' in state.tasks[1]`),false);
  await assert.rejects(app.run(`(async()=>{const next=structuredClone(state);next.tasks[0].teams=[3];await save(next)})()`));
});

test('앞 작업은 여러 개를 가질 수 있고, 순환하거나 날짜가 앞서면 저장하지 않는다',async()=>{
  const app=browser();await settle();await app.open();
  await app.run(`(async()=>{${T};const next=structuredClone(state);next.tasks=[t('가',0,1),t('나',0,2),t('다',3,4,'예정',['가','나'])];await save(next)})()`);
  assert.equal(app.run(`[...chainOf('다')].sort().join()`),'가,나,다');
  await assert.rejects(app.run(`(async()=>{const next=structuredClone(state);next.tasks[1].also=['다'];await save(next)})()`),/순환/);
  await assert.rejects(app.run(`(async()=>{const next=structuredClone(state);next.tasks[1].end=iso(today()+9);await save(next)})()`),/선행 작업/);
});

test('늦은 작업에 이어진 작업은 밀려 보이지만 저장된 날짜는 그대로다',async()=>{
  const app=browser();await settle();await app.open();
  await app.run(`(async()=>{${T};const next=structuredClone(state);next.tasks=[t('늦음',-5,-2,'진행 중'),t('다음',-1,1,'예정',['늦음']),t('별개',3,4)];await save(next)})()`);
  const drawn=JSON.parse(app.run(`JSON.stringify(slipped(state.tasks).map(t=>({start:day(t.start)-today(),slip:t.slip||0})))`));
  assert.equal(drawn[1].start,1);assert.equal(drawn[1].slip,2);assert.equal(drawn[2].slip,0);
  assert.equal(app.run(`day(state.tasks[1].start)-today()`),-1);
});

test('타임라인의 세부 단계 제목은 길 때만 앞부분을 남기고 줄인다',()=>{
  const app=browser(),short=name=>app.run(`shortName(${JSON.stringify(name)})`);
  assert.equal(short('팀에 보여 주고 의견 받기'),'팀에 보여 주고 의견 받기');
  assert.equal(short('직접 가서 보기 그리고 관계자에게 전달하기'),'직접 가서 보기 그리고 관계…');
});

test('앞 작업에 문제가 있으면 다음 작업까지 날이 남아도 연결선으로 알린다',async()=>{
  const app=browser();await settle();await app.open();
  await app.run(`(async()=>{${T};const next=structuredClone(state);next.tasks=[t('늦음',-5,-2,'진행 중'),t('다음',3,4,'예정',['늦음']),t('그다음',5,6,'예정',['다음']),t('막힘',0,2,'차단'),t('뒤',5,6,'예정',['막힘'])];await save(next)})()`);
  const held=(a,b)=>app.run(`heldBy([state.tasks.find(t=>t.id==='${a}')],state.tasks.find(t=>t.id==='${b}'),forecast(state))`);
  assert.match(held('늦음','다음'),/밀릴 수 있습니다/);assert.match(held('막힘','뒤'),/밀릴 수 있습니다/);assert.equal(held('다음','그다음'),'');
  await app.run(`change('tasks','늦음',{status:'완료'},'')`);assert.equal(held('늦음','다음'),'');
});

test('되돌리기는 내가 바꾼 항목만 되돌리고 팀원이 고친 것은 지킨다',async()=>{
  const app=browser();await settle();await app.open();
  const add=id=>app.run(`(async()=>{const n=structuredClone(state);n.tasks.push({id:'${id}',title:'${id}',start:'2026-12-01',end:'2026-12-02',status:'예정',note:''});await save(n)})()`);
  await add('a');await add('b');await app.run(`patch('tasks','a',{title:'바꾼 이름'})`);
  await app.run('undo()');assert.equal(app.run(`state.tasks[0].title`),'a');
  await app.run('undo()');assert.equal(app.run(`state.tasks.map(t=>t.id).join()`),'a');
  // 내가 바꾼 뒤 다른 사람이 같은 항목을 또 고쳤으면 그대로 둔다.
  await app.run(`patch('tasks','a',{title:'내 이름'})`);app.run(`state=structuredClone(state);state.tasks[0].title='팀원 이름'`);
  await app.run('undo()');assert.equal(app.run(`state.tasks[0].title`),'팀원 이름');
});

test('마감 전인 작업에는 늘어난 부분이 없고, 기한이 지난 작업은 오늘까지만 늘어난다',async()=>{
  const app=browser();await settle();await app.open();
  await app.run(`(async()=>{const n=structuredClone(state),T=(id,a,b)=>({id,title:id,start:iso(today()+a),end:iso(today()+b),status:'예정',note:''});n.tasks.push(T('지남',-5,-3),T('마감 전',-3,2));await save(n)})()`);
  const till=()=>app.run(`JSON.stringify(slipped(state.tasks).map(t=>t.till===undefined?null:t.till-today()))`);
  assert.equal(till(),'[0,null]');
  await app.run(`patch('tasks','지남',{start:iso(today()+1),end:iso(today()+3)})`);assert.equal(till(),'[null,null]');
});

test('늦은 작업을 완료해도 늦은 기간과 뒤 작업의 밀림이 남는다',async()=>{
  const app=browser();await settle();await app.open();
  const drawn=()=>JSON.parse(app.run(`JSON.stringify(slipped(state.tasks).map(t=>({start:day(t.start)-today(),end:day(t.end)-today(),till:t.till===undefined?null:t.till-today(),slip:t.slip||0,over:t.over||0})))`));
  await app.run(`(async()=>{${T};const next=structuredClone(state);next.tasks=[t('늦음',-5,-2,'진행 중'),t('다음',-1,1,'예정',['늦음']),t('그다음',2,3,'예정',['다음']),t('제때',-5,0,'진행 중'),t('별개',1,2,'예정',['제때'])];await save(next)})()`);
  const before=drawn();
  await app.run(`change('tasks','늦음',{status:'완료'},'')`);await app.run(`change('tasks','제때',{status:'완료'},'')`);
  const after=drawn();
  assert.deepEqual(after[0],{start:-5,end:-2,till:0,slip:0,over:2});
  assert.deepEqual(after.slice(1,3),before.slice(1,3));assert.equal(after[1].slip,2);
  assert.deepEqual([after[3].over,after[4].slip],[0,0]);
  // 저장된 날짜는 그대로이고, 시작하거나 끝내도 계획한 자리로 되돌아가지 않는다.
  assert.equal(app.run(`day(state.tasks[1].start)-today()`),-1);
  await app.run(`change('tasks','다음',{status:'진행 중'},'')`);assert.equal(drawn()[1].start,0);
  // 실제로 끝낸 날을 계획한 날로 고치면 밀림도 사라진다.
  await app.run(`change('tasks','늦음',{doneAt:iso(today()-2)},'')`);assert.deepEqual(drawn().slice(0,2).map(t=>[t.over,t.slip]),[[0,0],[0,0]]);
  // 끝낸 날이 적히지 않은 예전 작업은 계획대로 그린다.
  await app.run(`change('tasks','늦음',{doneAt:undefined},'')`);assert.equal(drawn()[0].till,null);
});

test('날짜를 늦추면 이어진 작업과 그 세부 단계도 필요한 만큼만 옮긴다',async()=>{
  const app=browser();await settle();await app.open();
  await app.run(`(async()=>{${T};const next=structuredClone(state);next.tasks=[t('가',0,1,'진행 중'),t('나',2,3,'예정',['가'],{steps:[{id:'s',title:'준비',start:iso(today()+2),end:iso(today()+2),done:false}]}),t('멀리',20,21,'예정',['나'])];await save(next)})()`);
  const r=JSON.parse(app.run(`(()=>{const s=structuredClone(state),n=delayTo(s,'가',iso(today()+4)).length;return JSON.stringify([n,...s.tasks.map(t=>day(t.start)-today()),day(s.tasks[1].steps[0].start)-today()])})()`));
  assert.deepEqual(r,[1,0,5,20,5]);
});

test('상태가 바뀌면 지난 보고는 지우고 끝낸 날을 적으며, 결정 선택지는 날짜까지 반영한다',async()=>{
  const app=browser();await settle();await app.open();
  await app.run(`(async()=>{${T};const next=structuredClone(state);next.tasks=[t('가',0,1,'차단',[],{block:{reason:'장비 없음',by:'민지',at:iso(today())}})];
    next.decisions=[{id:'d',title:'늦출까요?',due:iso(today()),done:false,note:'',task:'가',options:[{id:'o1',text:'늦추기',end:iso(today()+3)},{id:'o2',text:'그대로'}]}];await save(next)})()`);
  await app.run(`choose(state.decisions[0],state.decisions[0].options[0])`);
  assert.equal(app.run(`day(state.tasks[0].end)-today()`),3);assert.equal(app.run('state.decisions[0].chosen'),'o1');
  await app.run(`change('tasks','가',{status:'완료'},'')`);
  assert.equal(app.run('state.tasks[0].block'),undefined);assert.equal(app.run('state.tasks[0].doneAt===iso(today())'),true);
  assert.match(app.run('reportText(7)'),/\[끝낸 일\]\n- 가 \(민지\)/);
});

test('목표의 구성 요소가 정한 조건에 맞지 않으면 찾아낸다',async()=>{
  const app=browser();await settle();await app.open();
  await app.run(`(async()=>{const next=structuredClone(state),part=(id,value)=>({id,name:id,task:'',specs:[{id:'v'+id,name:'길이',value,unit:'초'}]});
    next.goals=[{id:'g',title:'영상',due:iso(today()+9),done:false,note:'',parts:[part('음악',75),part('본편',60)],rules:[{id:'r',a:'v음악',op:'≤',b:'v본편'}]}];await save(next)})()`);
  assert.equal(app.run('mismatches().length'),1);
  await app.run(`(async()=>{const next=structuredClone(state);next.goals[0].parts[0].specs[0].value=60;await save(next)})()`);
  assert.equal(app.run('mismatches().length'),0);
});

test('Supabase 방식은 연결된 이름을 그 팀원이 지금 쓰는 이름으로 맞춰 읽는다',async()=>{
  const pid='11111111-1111-4111-8111-111111111111',raw={version:1,project:{teams:[{name:'가',members:['준호쌤']},{name:'나',members:['준호','민지']}]},goals:[],
    tasks:[{id:'t1',owner:'준호쌤, 민지,준호',ask:{by:'준호쌤',text:''}},{id:'t2',owner:'외부,업체'}],decisions:[{id:'d1',by:'민지',to:'준호쌤'}]};
  const rows={profiles:{id:'u2',name:'준호'},projects:{id:pid,state:raw,revision:3},project_members:[{project_id:pid,role:'member'}],
    project_names:[{project_id:pid,name:'준호',user_id:'u2',main:true},{project_id:pid,name:'준호쌤',user_id:'u2',main:false},{project_id:pid,name:'민지',user_id:'u1',main:true}]};
  const from=table=>{const q={then:(ok,no)=>Promise.resolve({data:structuredClone(rows[table])}).then(ok,no)};for(const k of ['select','eq','order','limit','maybeSingle'])q[k]=()=>q;return q};
  const context=vm.createContext({PM_CONFIG:{supabaseUrl:'https://x.supabase.co',supabaseKey:'sb_publishable_x'},location:{protocol:'https:',search:'',hash:'',pathname:'/',origin:'https://x'},
    sessionStorage:{getItem:()=>null,removeItem(){}},URLSearchParams,structuredClone,console,document:{createElement:()=>({}),head:{append:s=>s.onload()}},
    supabase:{createClient:()=>({from,auth:{getSession:async()=>({data:{session:{user:{id:'u2'}}}}),onAuthStateChange(){}}})}});
  vm.runInContext(fs.readFileSync('dashboard/cloud.js','utf8'),context);const cloud=context.PMCloud;await cloud.start(()=>{});
  const s=JSON.parse(JSON.stringify(await cloud.request(`projects/${pid}/state`)));
  assert.equal(s.tasks[0].owner,'준호, 민지');assert.equal(s.tasks[0].ask.by,'준호');assert.equal(s.tasks[1].owner,'외부,업체');assert.equal(s.decisions[0].to,'준호');
  assert.deepEqual(s.project.teams.map(t=>t.members),[['준호'],['민지']]);assert.equal(s.revision,3);
  assert.equal(cloud.nameIn(pid),'준호');assert.equal(cloud.isLinked(pid,'준호쌤'),true);assert.equal(cloud.isLinked(pid,'외부'),false);
});
