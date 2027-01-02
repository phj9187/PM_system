'use strict';
// 곡선을 같은 간격의 점으로 바꾼다.
const SAMPLES=36;
function sampleWay(pts){const raw=[pts[0]];for(let i=0;i+3<pts.length;i+=3){const [p,q,c,e]=pts.slice(i,i+4);for(let k=1;k<=24;k++){const t=k/24,u=1-t;raw.push([0,1].map(j=>u*u*u*p[j]+3*u*u*t*q[j]+3*u*t*t*c[j]+t*t*t*e[j]))}}
  const at=[0];for(let i=1;i<raw.length;i++)at.push(at[i-1]+Math.hypot(raw[i][0]-raw[i-1][0],raw[i][1]-raw[i-1][1]));const all=at.at(-1)||1,out=[];for(let i=0,k=1;i<=SAMPLES;i++){const d=all*i/SAMPLES;while(k<raw.length-1&&at[k]<d)k++;const f=Math.max(0,Math.min(1,(d-at[k-1])/((at[k]-at[k-1])||1)));out.push([0,1].map(j=>raw[k-1][j]+(raw[k][j]-raw[k-1][j])*f))}return out}
const curve=pts=>{let d='M'+pts[0];for(let i=1;i+2<pts.length;i+=3)d+=`C${pts[i]} ${pts[i+1]} ${pts[i+2]}`;return d};
// 연결 타임라인: 줄기나 가지는 없다. 가는 막대의 길이가 기간이고, 작업끼리만 선으로 이어진다(리니어의 프로젝트 디펜던시 방식).
// 앞 작업의 끝에서 다음 작업의 시작으로 선이 가고, 순서가 어긋나면 빨간 선에 표시를 단다. 팀과 목표는 타임라인에 나타내지 않는다(12-30 사용자: 시간과 연결성만 남긴다).
// 자리는 배율 1에서 한 번만 정하고, 확대하면 그 자리에서 날짜 간격이 넓어진다. 보이는 내용만 늘어난다.
// 세부가 펼쳐진 작업의 폭(화면 px): 막대, 세로로 쌓은 제목과 기간, 세부 단계가 차례로 붙는다.
// 낱말 단위로 줄이 바뀔 때의 줄 수를 어림한다.
const linesOf=(text,room)=>{let n=1,at=0;for(const word of text.split(' ')){const w=word.length*12;if(at&&at+4+w>room){n++;at=0}at+=(at?4:0)+w;while(at>room&&at>12){n++;at-=room}}return Math.min(5,n)};
const openW=phone=>phone?{head:92,step:104}:{head:104,step:106};
// 날짜(세로)는 배율대로 커지고, 줄 사이(가로)는 세부가 들어갈 만큼만 벌어진다. 그래서 확대해도 옆의 작업이 화면 밖으로 밀려나지 않는다.
let grip=0;const zMin=()=>focus?focus.min:1,zMax=()=>Math.max(plan.max,focus?focus.min*1.6:0),onBoard=()=>['dashboard','missions'].includes(currentView());
// 내 임무에서 작업을 고르면(grip=1) 배율과 상관없이 세부가 들어갈 폭을 준다.
const wide=z=>grip&&!survey?wideAt(z)+(Math.max(wideAt(z),plan.wmax)-wideAt(z))*grip:wideAt(z);
const wideAt=z=>plan?Math.min(plan.wmax,Math.max(1,z)**(Math.log(plan.wmax)/Math.log(plan.levels[2]))):1;
// 확대하는 동안에는 앞서 찾은 길을 함께 늘이기만 하고, 멈추면 길을 새로 찾는다.
let moving=false,settle=0;
let mapZ=1,fitRoom=0,mapFor='',plan=null,flight=0;const bornAt=new Map();
function makePlan(all,W,phone,u,lo){
  // 자리는 연결만 보고 정한다. 이어진 작업은 한 줄로 곧게, 선은 짧고 덜 엇갈리게, 이름이 들어갈 틈은 남긴다.
  const rank=t=>SIZES[sizeOf(t)],byId=new Map(all.map(t=>[t.id,t])),tasks=new Map(),order=[...all].sort((a,b)=>day(a.start)-day(b.start)||day(b.end)-day(a.end)),apart=(a,b)=>lastDay(a.t)<b.s||lastDay(b.t)<a.s;
  for(const t of order){const c={t,key:'',lane:0,s:day(t.start),e:day(t.end),y:(day(t.start)-lo+.2)*u,b:(day(t.end)-lo+.6)*u,rank:rank(t),side:1};const free=l=>[...tasks.values()].every(o=>o.lane!==l||apart(o,c)),from=predsOf(t).map(id=>tasks.get(id)).filter(Boolean).sort((a,b)=>b.e-a.e)[0];let l=from&&free(from.lane)?from.lane:0;while(!free(l))l++;c.lane=l;tasks.set(t.id,c)}
  const cs=[...tasks.values()],ties=cs.flatMap(c=>predsOf(c.t).map(id=>tasks.get(id)).filter(Boolean).map(a=>[a,c])),need=(phone?34:32)/u,most=Math.max(0,...cs.map(c=>c.lane))+1;
  const cost=()=>{let n=0;for(const [a,b] of ties){n+=Math.abs(a.lane-b.lane)*2;const lo=Math.min(a.lane,b.lane),hi=Math.max(a.lane,b.lane);for(const c of cs)if(c!==a&&c!==b&&c.lane>=lo&&c.lane<=hi&&c.s<=b.s&&c.e>=a.e&&(lo<hi||c.s>a.e&&c.e<b.s))n+=lo===hi?3:1.2}
    for(let i=0;i<ties.length;i++)for(let j=i+1;j<ties.length;j++){const [a,b]=ties[i],[c,d]=ties[j];if(a===c||b===d||a===d||b===c)continue;if(a.e<d.s&&c.e<b.s&&(a.lane-c.lane)*(b.lane-d.lane)<0)n+=3}
    for(let i=0;i<cs.length;i++)for(let j=0;j<cs.length;j++)if(i!==j&&cs[i].lane===cs[j].lane&&cs[j].s>cs[i].e&&cs[j].s-cs[i].s<need)n+=2.5;return n+Math.max(...cs.map(c=>c.lane),0)*.5};
  let low=cost();for(let turn=0;turn<6;turn++){let better=false;for(const c of cs)for(let l=0;l<=most;l++){const old=c.lane;if(l===old)continue;const hit=cs.filter(o=>o!==c&&o.lane===l&&!apart(o,c));if(hit.length>1||hit.length&&cs.some(o=>o!==c&&o!==hit[0]&&o.lane===old&&!apart(o,hit[0])))continue;c.lane=l;if(hit[0])hit[0].lane=old;const now=cost();if(now<low-.01){low=now;better=true}else{c.lane=old;if(hit[0])hit[0].lane=l}}
    for(let a=0;a<=most;a++)for(let b=a+1;b<=most;b++){const swap=()=>{for(const c of cs)c.lane=c.lane===a?b:c.lane===b?a:c.lane};swap();const now=cost();if(now<low-.01){low=now;better=true}else swap()}if(!better)break}
  const onlyIdeas=l=>cs.every(c=>c.lane!==l||c.t.idea),used=[...new Set(cs.map(c=>c.lane))].sort((a,b)=>onlyIdeas(a)-onlyIdeas(b)||a-b);for(const c of cs)c.lane=used.indexOf(c.lane);
  const lanes=used.length||1,lead=phone?22:46,edge=phone?8:34,x0=(phone?36:78)+(phone?4:8),room=W-x0-edge-(phone?4:10),lw=Math.max(phone?64:130,Math.min(phone?170:290,room/lanes)),left=edge+Math.max(0,(room-lanes*lw)/2);
  for(const c of cs){c.bx=c.x=left+c.lane*lw+lead;c.w=lw-lead-(phone?2:6)}
  const cap=(a,v,b)=>Math.max(a,Math.min(b,v)),list=[...tasks.values()],rowsOf=t=>{const e=[];for(const s of stepsOf(t)){let l=e.findIndex(x=>x<day(s.start));e[l<0?e.length:l]=day(s.end)}return e.length};
  const z2=cap(1.4,19/u,phone?2.2:1.7),z3=Math.max(z2*1.35,Math.min(4,27/u)),z4=z3*1.35,rows=Math.max(0,...list.map(c=>rowsOf(c.t))),wmax=Math.max(phone?1.25:1,rows?(openW(phone).head+openW(phone).step+(rows-1)*9+8)/(lw-lead-(phone?2:6)):1);
  for(const c of list)c.next=Math.min(Infinity,...list.filter(o=>o!==c&&o.key===c.key&&o.lane===c.lane&&o.y>c.y).map(o=>o.y));
  const links=visibleLinks(state.tasks,new Set(all.map(t=>t.id)));
  for(const c of list){const far=links.filter(l=>l.to===c.t.id&&l.via.length).sort((a,b)=>tasks.get(b.from).e-tasks.get(a.from).e),direct=links.some(l=>l.to===c.t.id&&!l.via.length);for(const l of far.slice(direct?0:1))links.splice(links.indexOf(l),1)}
  return {tasks,links:leanLinks(links),wmax,x0,width:left+lanes*lw,levels:[1,z2,z4],open:z3,max:z4*1.7,lo};
}
// 세부 단계의 제목이 길면 앞부분만 남긴다(1-2 사용자). 전체 제목은 커서를 올리거나 작업을 누르면 나온다.
const NAME_MAX=15,shortName=name=>{const all=[...name];return all.length>NAME_MAX+1?all.slice(0,NAME_MAX).join('').trimEnd()+'…':name};
// 연결선을 빨갛게 그릴 까닭. 다음 작업의 시작까지 날이 남아 아직 밀리지 않았어도, 앞 작업에 문제가 있으면 바로 알린다(1-2 사용자).
function heldBy(before,t,guess){
  if(t.status==='완료')return '';
  if(before.some(p=>guess.get(p.id).end>=day((t.plan||t).start)))return '앞 작업이 제때 끝나지 않아 ‘'+t.title+'’의 시작이 밀립니다';
  return before.some(p=>p.status==='차단'||isLate(p))?'앞 작업에 문제가 있어 ‘'+t.title+'’의 시작이 밀릴 수 있습니다':''}
// 화살촉(1-2 사용자): '중간'에서 가장 크고, '전체'로 갈수록 작아져 선 끝이 보이며, '세부'로 갈수록 작고 옅어지다 사라진다.
function tipOf(way,down){
  const [,mid,far]=plan.levels,z=Math.log(mapZ),m=Math.log(mid),near=Math.max(0,Math.min(1,z/m)),t=Math.max(boxG,Math.max(0,Math.min(1,(z-m)/(Math.log(far*.985)-m)))),gone=t*t*(3-2*t),[x,y]=way.at(-1);
  const k=(.55+.23*near)*(1-.6*gone),l=6*k,w=4*k,n=svgEl('path',{class:'tip',d:down?`M${x} ${y+.5}l${-w} ${-l}h${2*w}z`:`M${x+.5} ${y}l${-l} ${-w}v${2*w}z`});n.style.opacity=1-gone;return n}
const levelNow=()=>{let n=1;for(let i=1;i<3;i++)if(plan&&mapZ>=plan.levels[i]*.985)n=i+1;return n};
// ── 확대할 때의 움직임: boxG는 상자가 펼쳐진 정도(0=막대, 1=상자).
let boxG=0,shapes=null,shapesFor='',survey=null;
const openness=z=>{const from=Math.log(plan.open*1.06),to=Math.log(plan.levels[2]*.985),k=Math.max(0,Math.min(1,(Math.log(z)-from)/Math.max(.01,to-from)));return k*k*(3-2*k)};
function drawLinks(vp,box,sides,all){
  if(flat())return drawFlat(vp,box,sides,all);
  if(!state||!vp.clientWidth)return;marks=[];
  const W=vp.clientWidth,phone=W<600,p=state.project,rulerW=phone?36:78,dates=[day(p.start),day(p.end),...all.flatMap(t=>[day(t.start),lastDay(t)])],lo=Math.min(...dates),hi=Math.max(...dates);
  const head=phone?14:16;
  const view=[projectId,currentView(),W,innerWidth,innerHeight,hi-lo,head].join(),room=stacked()?globalThis.innerHeight-210:vp.clientHeight;if(!survey&&(fitFor!==view||mapZ<1.001&&Math.abs(room-fitRoom)>4)){fitFor=view;fitRoom=room;fitScale=Math.max(3,Math.min(60,(room-head-TOP-40)/(hi-lo+1)))}
  const sign=[projectId,currentView(),all.map(t=>t.id).join(),W,fitScale.toFixed(3),lo,today(),JSON.stringify([state.tasks,state.goals,p.teams,all.filter(t=>t.idea)])].join('|');
  const where=[projectId,currentView(),currentView()==='missions'?missionWho():''].join('/');if(mapFor!==where){mapFor=where;cancelAnimationFrame(flight);clearTimeout(settle);moving=false;fresh=true;grip=focus?1:0;seen=new Set()}
  if(plan?.sign!==sign){plan=makePlan(all,W,phone,fitScale,lo);plan.sign=sign}
  if(fresh&&!survey)mapZ=homeZ();mapZ=Math.max(1,Math.min(zMax(),mapZ));const z=mapZ;scale=fitScale*z;origin=lo-head/scale;endDay=hi+1+40/scale;
  const y0=TOP+head,yOf=d=>TOP+(d-origin)*scale,zx=wide(z),X=v=>plan.x0+v*zx,Y=v=>y0+v*z,level=levelNow(),width=Math.max(W,Math.ceil(X(plan.width))),height=yOf(endDay),least=Math.min(3,...[...plan.tasks.values()].map(c=>c.rank)),shownAt=c=>level>=c.rank-(least-1);plan.y0=y0;if(!moving)boxG=level>2||grip&&!survey?1:0;
  box.replaceChildren();box.className='world tree lv'+level+(phone?' narrow':'');box.style.width=width+'px';box.style.height=height+'px';
  const ruler=el('div','ruler');ruler.style.width=rulerW+'px';box.append(ruler);
  const every=[1,3,7,14,28,91,364].find(n=>n*scale>=44)||364,ny=yOf(today())+scale/2,showToday=today()>=lo&&today()<=endDay;
  for(let d=lo,last=-99;d<=endDay;d++){const date=iso(d),month=date.endsWith('-01')&&scale*28>=30;if((d-lo)%every&&!month)continue;const y=yOf(d),line=el('div','grid'+(month?' major':''));line.style.top=y+'px';box.append(line);if(y-last<16||showToday&&Math.abs(y+8-ny)<15)continue;last=y;const tick=el('div','tick'+(month?' major':''),every>=364?date.slice(0,7):md(date));tick.style.top=y+'px';ruler.append(tick)}
  if(showToday){const n=el('div','today');n.style.top=ny+'px';const label=el('div','today-label',phone?'오늘':'오늘 '+md(iso(today())));label.style.top=ny+'px';ruler.append(label);box.append(n)}
  const now=performance.now(),shown=new Set(),fade=(n,key)=>{shown.add(key);if(!seen.has(key)&&seen.size)bornAt.set(key,now);const age=now-(bornAt.get(key)??-1e4);if(age<360){n.classList.add('born');n.style.animationDelay=-age+'ms'}};
  const svg=svgEl('svg',{class:'lines',width,height,'aria-hidden':'true'}),defs=svgEl('defs',{}),path=(d,color,w,cls='')=>{const n=svgEl('path',{d,fill:'none',stroke:color,'stroke-width':w,'stroke-linecap':'round','stroke-linejoin':'round',class:cls});svg.append(n);return n};
  for(const [id,c] of [['tip','#5e6ad2'],['tipBad','#e5484d']]){const m=svgEl('marker',{id,markerWidth:7,markerHeight:8,refX:5,refY:4,orient:'auto',markerUnits:'userSpaceOnUse'});m.append(svgEl('path',{d:'M0 0V8L6.5 4z',fill:c}));defs.append(m)}svg.append(defs);box.append(svg);
  const bad=t=>isLate(t)||t.status==='차단';
  const T=phone?9:12,guess=forecast(state),nowY=ny,nodes=new Map(),cards=[...plan.tasks.values()],tailOf=c=>c.t.till?Math.max(Y(c.b),Math.min(c.t.till===today()?nowY:yOf(c.t.till)+scale*.8,Y(c.next)-Math.min(10,scale*.5))):Y(c.b);
  // 작업: 가는 막대의 자리와 비율은 늘 같고, 커질수록 이름 → 기간과 담당 → 세부 단계가 옆에 나타난다.
  for(const c of plan.tasks.values()){
    const {t}=c,v=look(t),w=c.w*zx,h=(c.b-c.y)*z,room=Math.min(Math.max(h,150),(c.next-c.y)*z-2),full=shownAt(c)||bad(t),line=phone?14:16,named=w>=36&&room>=(full?12:26),flip=c.side<0,days=day(t.end)-day(t.start)+1,n=el('button','t-task '+v.cls+(named?'':' plain')+(flip?' flip':'')+(detail?.id===t.id?' sel':''));n.style.cssText=`left:${flip?X(c.bx)-w:X(c.bx)-T/2}px;top:${Y(c.y)}px;width:${w+T/2}px;height:${Math.max(h,named?Math.min(room,line):0)}px`;if(flip)n.style.width=w+T/2+'px';
    const teamNote=teamsOfTask(t).filter(Boolean).join(', '),label=`${t.title} (${v.label}, ${t.owner||'담당 미정'}, ${span(t)}, ${days}일${teamNote?', 팀: '+teamNote:''})`;n.title=label;n.setAttribute('aria-label',label);
    const stick=el('span','t-bar');stick.style.cssText=`width:${T}px;height:${h}px`;n.append(stick);
    const over=tailOf(c)-Y(c.b);if(over>3){const tail=el('div','t-tail'+(boxG>.001?' inside':''));tail.style.cssText=`left:${X(c.bx)-T/2}px;top:${Y(c.b)-3}px;width:${T}px;height:${over+3}px`;tail.title=tailTip(t);box.append(tail);marks.push({node:tail,ids:[t.id]});if(!(boxG>.001&&c.t.steps?.length)){const ring=el('span','t-ring');ring.style.cssText=`left:${flip?w-T/2:0}px;top:0;width:${T}px;height:${h+over}px`;n.append(ring)}}
    if(named){const steps=boxG>.001?stepsOf(t).map(s=>({...s})):[],peak=Math.max(z,plan.levels[2]),split=steps.length&&c.w*wide(peak)>=(phone?150:200)&&(c.b-c.y)*peak>=40,text=el('span','t-text'),b=marked('b','',v.icon,t.title),from=split?openW(phone).head:w,tall=split||level>2&&room>=line*5;if(tall)text.classList.add('tall');if(phone&&w<70&&!bad(t))b.firstChild.remove();const spare=Math.floor(room/line),info=spare>1&&w>=(phone?44:80);b.lastChild.style.webkitLineClamp=Math.max(1,Math.min(3,spare-(info?1:0)));text.style.width=from-T-(split?8:3)+'px';text.style.maxHeight=Math.max(room,line)+'px';text.append(b);
      if(info){const late=[slipNote(t)||isLate(t)&&(today()-day(t.end))+'일 지남',t.status==='차단'&&'막힘'].filter(Boolean).join(' · '),dates=days>1?md(t.start)+'~'+md(t.end):md(t.start);
        if(tall){text.append(el('span','t-meta',dates),metaLine(days+'일'+(late?' · '+late:'')),el('span','t-meta',[teamText(t),t.owner].filter(Boolean).join(' · ')||'담당 미정'));if(split&&room>=line*8)text.append(el('span','t-meta',v.label))}
        else text.append(metaLine(w<(phone?100:128)?days+'일'+(phone||days<2?'':' · '+md(t.end)+'까지'):dates+' · '+days+'일'+(w>=170&&late?' · '+late:'')))}
      if(level>2&&!steps.length&&t.note&&h>=90)text.append(el('span','t-meta',t.note.split('\n')[0]));
      n.append(text);
      if(split){const ends=[];for(const s of steps){let l=ends.findIndex(e=>e<day(s.start));if(l<0)l=ends.length;ends[l]=day(s.end);s.lane=l}
        const side=ends.length*9+3,sw=Math.max(24,Math.min(openW(phone).step+side-12,w-from-6)),fullW=from+sw+13,frameW=T+14+(fullW-T-14)*boxG,inner=Math.max(0,Math.min(1,(boxG-.35)/.65)),frame=el('span','t-frame');frame.style.cssText=`width:${frameW}px;height:${h+8+Math.max(0,over)}px;opacity:${Math.min(1,boxG*4)}`;n.prepend(frame);n.classList.add('open');n.style.width=from+sw+6+'px';
        // 겹치는 단계는 막대만 나란히 붙이고, 이름은 한 줄로 모아 서로 가리지 않게 아래로 민다.
        let below=-99;for(const s of steps){const k=stepLook(s),y=(day(s.start)-day(t.start))*scale,e=Math.min(h,(day(s.end)-day(t.start)+.5)*scale),at=Math.max(y,below),tallName=2+16*linesOf(shortName(s.title),sw-side-20),q=el('span','t-step '+k.cls),stick=el('i'),name=marked('span','',k.icon,shortName(s.title));below=at+tallName;stick.style.cssText=`left:${s.lane*9}px;height:${Math.max(8,e-y)}px`;name.style.marginTop=at-y+'px';q.append(stick,name);if(k.cls==='st-late'&&h+over-e>3){const more=el('em');more.style.cssText=`left:${s.lane*9}px;top:${Math.max(8,e-y)-2}px;height:${h+over-e+2}px`;q.append(more)}q.style.cssText=`left:${from}px;top:${y}px;width:${sw}px;padding-left:${side}px`;if(boxG<1)q.style.cssText+=`;opacity:${inner};transform:translateX(${(inner-1)*12}px);clip-path:inset(-4px ${Math.max(0,fullW-frameW)}px -40px 0)`;q.title=`${s.title} (${k.label}, ${span(s)})`;n.append(q)}}
      fade(text,t.id)}
    n.onclick=()=>tapTask(t.id);n.onpointerenter=e=>{if(e.pointerType==='mouse'&&!held){hovered=t.id;highlight()}};n.onpointerleave=()=>{if(hovered===t.id&&!held){hovered=null;highlight()}};marks.push({node:n,ids:[t.id]});nodes.set(t.id,n);box.append(n);
  }
  if(survey===null&&shapesFor!==plan.sign+(document.fonts?.status||'')){const was=fresh,at=[viewport.scrollLeft,viewport.scrollTop,globalThis.scrollY];pickShapes();redo=true;try{draw()}finally{redo=false}if(!was){viewport.scrollLeft=at[0];viewport.scrollTop=at[1];if(stacked()&&Math.abs(globalThis.scrollY-at[2])>1)globalThis.scrollTo(0,at[2])}return}
  // 연결선: 그려진 막대와 글자, 테두리의 실제 자리를 재어 그 사이로만 지나게 한다.
  const home=box.getBoundingClientRect(),walls=[{id:'ruler',x1:-999,y1:-99,x2:rulerW+4,y2:height+99}],ports=new Map();
  for(const c of cards){const n=nodes.get(c.t.id),open=n.classList.contains('open'),l=X(c.bx)-T/2-(open?7:0),t=Y(c.y)-(open?4*boxG:0),end=tailOf(c)+(open?4*boxG:0),rect=e=>{const q=e.getBoundingClientRect();return {id:c.t.id,x1:q.left-home.left,y1:q.top-home.top,x2:q.right-home.left,y2:q.bottom-home.top}};
    if(!survey){ports.set(c.t.id,{x:X(c.bx),lo:X(c.bx)-T/2,hi:open?l+n.querySelector('.t-frame').offsetWidth:X(c.bx)+T/2,t,t0:Y(c.y),b:end,lane:c.lane});continue}
    walls.push({id:c.t.id,x1:X(c.bx)-T/2,y1:Y(c.y),x2:X(c.bx)+T/2,y2:end});if(open)walls.push(rect(n.querySelector('.t-frame')));for(const e of n.querySelectorAll('.t-text>*'))walls.push(rect(e));
    ports.set(c.t.id,{x:X(c.bx),lo:X(c.bx)-T/2,hi:open?rect(n.querySelector('.t-frame')).x2:X(c.bx)+T/2,t0:Y(c.y),l,r:open?rect(n.querySelector('.t-frame')).x2:X(c.bx)+T/2,t,b:end,lane:c.lane})}
  // 줄마다 왼쪽에 비워 둔 자리. 상자가 펼쳐지면 그만큼만 옆으로 비켜난다.
  const slots=phone?[7,12,17,22]:[13,22,31,40,50],laneX=new Map(cards.map(c=>[c.lane,X(c.bx)])),opened=new Set(cards.filter(c=>nodes.get(c.t.id).classList.contains('open')).map(c=>c.lane)),lastLane=Math.max(-1,...laneX.keys()),trackX=(lane,i)=>lane>lastLane?Math.min(width-3,X(plan.width)-(phone?4:10)-i*5):(laneX.get(lane)??X(0))-T/2-(opened.has(lane)?7*boxG:0)-slots[i];
  const known=plan.links.filter(l=>ports.has(l.from)&&ports.has(l.to));
  if(survey){const tracks=[];for(const lane of laneX.keys())slots.forEach((_,i)=>{if(!lane||i<slots.length-(phone?1:2))tracks.push({lane,i})});tracks.push({lane:lastLane+1,i:0},{lane:lastLane+1,i:1});survey.push({known,ports,walls,tracks,trackX});return}
  const ways=new Map(known.map(l=>[l,railWay(l,ports,trackX)]));
  const reach=l=>{const w=ways.get(l),z=w[w.length-1];return Math.hypot(z[0]-w[0][0],z[1]-w[0][1])};
  for(const l of [...known].sort((p,q)=>reach(q)-reach(p))){
    const a=plan.tasks.get(l.from),b=plan.tasks.get(l.to),pts=ways.get(l),between=l.via.map(id=>state.tasks.find(t=>t.id===id)),red=heldBy([a.t,...between],b.t,guess),d=curve(pts);
    const n=svgEl('g',{class:'dep'+(red?' bad':'')+(between.length?' passing':''),fill:'none'});n.append(svgEl('path',{class:'halo',d}),svgEl('path',{class:'wire',d}),tipOf(pts,true));
    // 밀림 표시는 곡선의 가운데에 둔다.
    const wire=n.querySelector('.wire'),long=red?wire.getTotalLength():0,at=long?wire.getPointAtLength(long/2):null,mid=at&&[at.x,at.y];
    if(mid){const stop=el('div','dep-stop'+(long<26?' short':''));stop.style.cssText=`left:${mid[0]}px;top:${mid[1]}px`;stop.title=red;box.append(stop);marks.push({node:stop,ids:[l.from,l.to]})}
    const tip=svgEl('title',{});tip.textContent=[a.t,...between,b.t].map(t=>t.title+(between.includes(t)?'('+(t.owner||'담당 미정')+')':'')).join(' → ')+(red?' ('+red+')':'');n.append(tip);svg.append(n);marks.push({node:n,ids:[l.from,l.to]});
  }
  seen=shown.size?shown:new Set(['-']);
  if(!all.length){const e=el('div','empty');e.append(el('h2','',currentView()==='missions'?'맡은 작업이 없습니다.':'아직 작업이 없습니다.'),el('p','','작업을 추가하면 기간 막대가 생기고, 앞뒤 작업이 선으로 이어집니다.'));box.append(e)}
  sides.replaceChildren();
  [...$('levels').children].forEach((b,i)=>b.setAttribute('aria-pressed',String(i+1===level)));$('zoomOut').disabled=mapZ<=1.001;$('zoomIn').disabled=mapZ>=plan.max*.999;
  const left=box.querySelectorAll('.t-task.plain').length;const heldTask=held&&all.find(t=>t.id===held);board.classList.toggle('held',!!heldTask);$('levelNote').textContent=heldTask?'‘'+heldTask.title+'’과(와) 이어진 작업 '+all.filter(t=>t.id!==held&&chainOf(held).has(t.id)).length+'개 · 여백을 누르면 풀립니다':left?'이름이 없는 작업 '+left+'개는 확대하면 이름이 나타납니다':all.length&&level<3?'확대하면 세부 단계가 나타납니다':'';
  addAsks(box,c=>[X(c.bx)-8.5,Y(c.y)-2],d=>[rulerW-10,Math.max(4,yOf(d)+scale/2-8)]);addIdeaButtons(box,c=>[X(c.bx)+T,Y(c.y)+84]);highlight();placeNames();
}
// ── 이동과 확대: 가리킨 곳을 붙잡고 확대한다.
const spotAt=(px,py)=>flat()?flatSpot(px,py):({bx:(viewport.scrollLeft+px-plan.x0)/wide(mapZ),v:((stacked()?cropTop:viewport.scrollTop)+py-plan.y0)/mapZ});
const middle=()=>{if(!stacked())return [viewport.clientWidth/2,viewport.clientHeight/2];const r=viewport.getBoundingClientRect();return [viewport.clientWidth/2,Math.max(60,Math.min(r.height-60,innerHeight*.52-r.top))]};
function putSpot(s,px,py){if(flat())return flatPut(s,px,py);viewport.scrollLeft=plan.x0+s.bx*wide(mapZ)-px;const y=plan.y0+s.v*mapZ;if(stacked())globalThis.scrollBy(0,y-cropTop-py);else viewport.scrollTop=y-py}
const calm=()=>matchMedia('(prefers-reduced-motion:reduce)').matches;
// 네 확대 단계를 화면에 보이지 않게 그려 보고, 단계마다 알맞은 선의 모양을 고른다.
function pickShapes(){const keep=[mapZ,moving,seen,boxG],born=new Map(bornAt);shapesFor=plan.sign+(document.fonts?.status||'');survey=[];moving=false;try{for(const z of plan.levels){mapZ=z;draw()}shapes=survey.length?chooseShapes(survey[0].known,survey,viewport.clientWidth<600):new Map()}finally{survey=null;[mapZ,moving,seen,boxG]=keep;bornAt.clear();for(const [k,v] of born)bornAt.set(k,v)}}
// 타임라인 판은 하나다. 타임라인과 내 임무 중 보고 있는 화면에 놓는다.
function seat(){const home=document.querySelector(currentView()==='missions'?'#missionView .time':'#dashboardView .time');if(board.parentNode===home)return;home.prepend(board,$('legend'));held=hovered=null;setPull(0)}
// 내 임무에서 작업을 고르거나 놓을 때 그 작업으로 다가가거나 물러난다.
function turnFocus(){
  if(!plan)return; // 아직 그린 적이 없으면 옮겨 갈 자리도 없다.
  const c=plan.tasks.get((focus||left).id),z=focus?focus.min:left.z;
  if(stacked()||calm()){cancelAnimationFrame(flight);clearTimeout(settle);moving=false;grip=focus?1:0;mapZ=z;draw();if(!stacked()&&c)putSpot(spotOf(c),...middle());if(flat()){if(!focus&&!c)viewport.scrollLeft=0;return}viewport.scrollLeft=focus&&c?Math.max(0,plan.x0+c.bx*wide(mapZ)-(stacked()?46:120)):0;return}
  fly(z,c&&spotOf(c))}
const spotOf=c=>{if(flat())return flatHome(c);const keep=grip;if(focus)grip=1;const w=wide(focus?focus.min:left.z);grip=keep;return {bx:c.bx+Math.min(c.w/2,(viewport.clientWidth/2-plan.x0-40)/w),v:((c.s+c.e+1)/2-plan.lo)*fitScale}};
// held: 꾹 눌러 연결을 보고 있는 작업. 전체 화면에서 앞뒤로 이어진 작업과 선만 또렷하게 남긴다.
let held=null;
function tapTask(id){if(focus?.id===id)return;openDetail('tasks',id);if(stacked()&&focus){showFocus();if(!calm())world.animate([{opacity:.2,transform:'scale(.93)'},{opacity:1,transform:'none'}],{duration:240,easing:'ease-out'})}}
function holdLinks(id){
  if(!id&&held){const c=plan.tasks.get(held);mapZ=homeZ();held=hovered=null;draw();nearTask(c);return}
  if(id&&detail)closeDetail();held=hovered=id;if(!id)return draw();
  cancelAnimationFrame(flight);clearTimeout(settle);moving=false;grip=0;mapZ=1;draw();viewport.scrollLeft=0;if(stacked())board.scrollIntoView();else viewport.scrollTop=0}
{let press=null;const drop=()=>{if(!press)return;clearTimeout(press.timer);for(const k of ['touchmove','touchend','touchcancel'])press.node.removeEventListener(k,press[k]);press=null};
viewport.addEventListener('touchstart',e=>{drop();const task=e.target.closest('.t-task');if(e.touches.length!==1||!task||!plan)return;const {clientX:x,clientY:y}=e.touches[0],id=[...marks].find(m=>m.node===task)?.ids[0];if(!id)return;
  press={node:e.target,fired:false,touchmove:e=>{const t=e.touches[0];if(press.fired)e.preventDefault();else if(e.touches.length>1||Math.hypot(t.clientX-x,t.clientY-y)>9)drop()},touchend:e=>{if(press.fired)e.preventDefault();drop()},touchcancel:()=>drop(),timer:setTimeout(()=>{press.fired=true;try{navigator.vibrate?.(12)}catch(_){}holdLinks(id)},430)};
  for(const k of ['touchmove','touchend','touchcancel'])press.node.addEventListener(k,press[k],{passive:false})},{passive:true});
viewport.addEventListener('contextmenu',e=>{if(press||held)e.preventDefault()})}
let gap=0;
// 손을 떼면 상자는 마저 펼쳐지거나 접힌다.
function relax(){
  if(!onBoard()||!plan){moving=false;return}
  const g0=boxG,g1=focus||levelNow()>2?1:0,began=performance.now();if(calm()||Math.abs(g0-g1)<.01){moving=false;draw();zoomHold();zoomGrab=null;return}
  const step=now=>{const k=Math.min(1,Math.max(0,(now-began)/260)),e=1-(1-k)**3;moving=k<1;boxG=g0+(g1-g0)*e;draw();zoomHold();if(k<1)flight=requestAnimationFrame(step);else zoomGrab=null};step(began)}
// 목표 배율과 가운데로 둘 곳까지 부드럽게 옮겨 간다. 그동안 막대는 상자로 펼쳐지고 선은 모양을 지킨 채 비켜난다.
function fly(z,to){
  cancelAnimationFrame(flight);clearTimeout(settle);if(!plan)return;z=Math.max(zMin(),Math.min(zMax(),z));let [px,py]=middle();const h0=grip,h1=focus?1:0;const from=spotAt(px,py),z0=mapZ,end=to||from;let screen=py;if(stacked())screen=viewport.getBoundingClientRect().top+py;const aim=stacked()&&to?innerHeight*.66:screen;
  const keep0=plan.keep,still=calm(),g0=boxG-openness(z0),g1=(focus||z>=plan.levels[2]*.985?1:0)-openness(z),span=z===z0?300:460,began=performance.now();
  const step=now=>{const k=still?1:Math.min(1,Math.max(0,(now-began)/span)),e=k<.5?2*k*k:1-(2-2*k)**2/2;mapZ=k<1?z0*(z/z0)**e:z;grip=h0+(h1-h0)*e;moving=k<1;if(keep0!=null)plan.keep=moving?keep0*(1-e):null;if(moving)boxG=Math.max(0,Math.min(1,openness(mapZ)+g0*(1-e)+g1*e));const f=z===z0?e:(1/z0-1/mapZ)/(1/z0-1/z);draw();const s={bx:from.bx+(end.bx-from.bx)*f,v:from.v+(end.v-from.v)*f};putSpot(s,px,stacked()?screen+(aim-screen)*e-viewport.getBoundingClientRect().top:py);if(k<1)flight=requestAnimationFrame(step)};step(began);
}
// 폭이 화면보다 넓은 작업은 이름이 있는 왼쪽부터 보이게 한다.
const acrossOf=(c,z)=>c.x+Math.min(c.w/2,(viewport.clientWidth/2-plan.x0-(stacked()?16:40))/wide(z));
const topOf=(c,n)=>({bx:acrossOf(c,plan.levels[n-1]),v:Math.min((c.y+c.b)/2,c.y+(stacked()?innerHeight*.2:viewport.clientHeight*.32)/plan.levels[n-1])});
// 고른 작업이 없으면 화면 가운데에서 가장 가까운 작업으로 다가간다. 빈 곳만 확대되지 않게 한다.
function nearest(n){const [px,py]=middle(),s=spotAt(px,py),off=(a,x,b)=>Math.max(a-x,0,x-b);let best=null,low=Infinity;for(const c of plan.tasks.values()){if(c.rank>n||n===3&&!stepsOf(c.t).length)continue;const gap=Math.hypot(off(c.x,s.bx,c.x+c.w),off(c.y,s.v,c.b))+(c.t.status==='완료'?60:0);if(gap<low){low=gap;best=c}}return best?topOf(best,n):undefined}
function flyTask(id,level){if(!plan||!onBoard())return;const c=plan.tasks.get(id);if(!c)return;if(flat()){const z=Math.max(mapZ,plan.levels[(level||Math.min(2,c.rank))-1]);return fly(z,flatAim(c,z))}const need=plan.levels[(level||Math.min(2,c.rank))-1];fly(Math.max(mapZ,need),{bx:acrossOf(c,Math.max(mapZ,need)),v:Math.min((c.y+c.b)/2,c.y+viewport.clientHeight*.35/Math.max(mapZ,need))})}
function setLevel(n){if(!plan)return;if(flat())return flatLevel(n);const c=detail?.kind==='tasks'&&plan.tasks.get(detail.id);if(n===1)return fly(1,stacked()?undefined:{bx:plan.width/2,v:0});fly(plan.levels[n-1],c?topOf(c,n):nearest(n))}
$('zoomIn').onclick=()=>{if(plan&&focus)return fly(mapZ*1.35);if(plan){const n=levelNow();n<3?setLevel(n+1):fly(plan.max)}};$('zoomOut').onclick=()=>{if(plan&&focus)return fly(mapZ/1.35);if(plan){const n=levelNow(),at=plan.levels[n-1];setLevel(mapZ>at*1.05?n:Math.max(1,n-1))}};
function focusTask(id){if(currentView()==='dashboard'&&!stacked())flyTask(id)}
// 목록에서 고른 작업이 화면에 없거나 상자 안에 있으면 그 자리로 옮겨 간다.
const baseOpen=openDetail;openDetail=function(kind,id){const out=baseOpen(kind,id);const go=()=>{if(kind!=='tasks'||focus||currentView()!=='dashboard'||stacked()||!plan)return;const c=plan.tasks.get(id);if(!c)return;const x=plan.x0+(c.x+c.w/2)*wide(mapZ)-viewport.scrollLeft,y=plan.y0+c.y*mapZ-viewport.scrollTop;if(levelNow()<Math.min(2,c.rank)||x<60||x>viewport.clientWidth-60||y<20||y>viewport.clientHeight-40)flyTask(id)};out?.then?out.then(go):go();return out};
// 끌어서 옮기기, 바퀴와 두 손가락으로 확대하기
{let drag=null,pinch=null;
viewport.addEventListener('wheel',e=>{if(!plan)return;if(!e.ctrlKey){if(zooming()){e.preventDefault();return}zoomGrab=null;if(focus&&!stacked()&&!e.shiftKey){if(sheetTall()&&Math.abs(e.deltaY)>Math.abs(e.deltaX))return;e.preventDefault();if(!flat())viewport.scrollLeft+=e.deltaX;if(!moving)scrollFocus((flat()&&Math.abs(e.deltaX)>Math.abs(e.deltaY)?e.deltaX:e.deltaY)*(e.deltaMode===1?16:1))}return}e.preventDefault();const r=viewport.getBoundingClientRect();zoomAt(zoomBase()*Math.exp(-Math.max(-60,Math.min(60,e.deltaY))*.004),e.clientX-r.left,e.clientY-r.top)},{passive:false});
viewport.addEventListener('pointerdown',e=>{if(e.button!==0||e.pointerType!=='mouse')return;zoomGrab=null;cancelAnimationFrame(flight);if(moving){const at=middle(),s=spotAt(...at);moving=false;grip=focus?1:0;draw();if(!stacked())putSpot(s,...at)}drag={x:e.clientX,y:e.clientY,left:viewport.scrollLeft,top:viewport.scrollTop,on:false}});
globalThis.addEventListener('pointermove',e=>{if(!drag)return;const x=e.clientX-drag.x,y=e.clientY-drag.y;if(!drag.on&&Math.hypot(x,y)<5)return;drag.on=true;viewport.classList.add('dragging');if(focus&&flat()){viewport.scrollTop=drag.top-y;scrollFocus((drag.last??drag.x)-e.clientX);drag.last=e.clientX;return}viewport.scrollLeft=drag.left-x;if(focus&&!stacked()){scrollFocus((drag.last??drag.y)-e.clientY);drag.last=e.clientY}else viewport.scrollTop=drag.top-y});
globalThis.addEventListener('pointerup',()=>{if(drag?.on){const stop=e=>{e.stopPropagation();e.preventDefault()};viewport.addEventListener('click',stop,{capture:true,once:true});setTimeout(()=>viewport.removeEventListener('click',stop,{capture:true}),0)}drag=null;viewport.classList.remove('dragging')});
const two=e=>{const [a,b]=e.touches,r=viewport.getBoundingClientRect();return {d:Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY),x:(a.clientX+b.clientX)/2-r.left,y:(a.clientY+b.clientY)/2-r.top}};
// 확대하는 동안 화면을 다시 그리면 처음 닿은 요소가 사라지므로, 움직임은 그 요소에서 직접 받는다.
const move=e=>{if(!pinch||e.touches.length!==2)return;e.preventDefault();const t=two(e);zoomAt(pinch.z*t.d/pinch.d,t.x,t.y)},stop=()=>{for(const n of pinch?.nodes||[]){n.removeEventListener('touchmove',move);n.removeEventListener('touchend',stop);n.removeEventListener('touchcancel',stop)}pinch=null};
viewport.addEventListener('touchstart',e=>{if(e.touches.length!==2||!plan)return;e.preventDefault();stop();pinch={d:two(e).d,z:mapZ,nodes:[...new Set([...e.touches].map(t=>t.target))]};for(const n of pinch.nodes){n.addEventListener('touchmove',move,{passive:false});n.addEventListener('touchend',stop);n.addEventListener('touchcancel',stop)}},{passive:false})}
// ── 연결선(1-1 사용자: 최대한 가로로 곧게). 앞 작업의 줄을 따라 곧게 가다가 다음 작업 바로 앞에서 한 번만 줄을 바꾼다.
// 같은 작업으로 들어가는 선은 같은 자리에서 내려와 하나로 모인다. 좌표는 [줄 방향, 날짜 방향]이고 가로 화면은 그릴 때 둘을 바꾼다.
const RAIL={gate:16,out:12,r:7};
// 갈라지는 선은 한 줄기다(1-1 00:51 사용자: 확대해도 따로 떨어지지 않고 모양도 그대로). 확대 크기와 상관없이
// gate: 한 작업으로 들어가는 선이 모두 줄을 바꾸는 자리, bus: 한 작업에서 나가는 선이 모두 갈라지는 자리.
const railMemo=new WeakMap();
function railTurns(ports){let m=railMemo.get(ports);if(m)return m;railMemo.set(ports,m={gate:new Map(),bus:new Map()});const links=plan.links.filter(l=>ports.has(l.from)&&ports.has(l.to));
  for(const l of links){const b=ports.get(l.to);if(m.gate.has(l.to))continue;const ends=links.filter(k=>k.to===l.to).map(k=>ports.get(k.from).b).filter(e=>e<b.t-2),last=Math.max(-1e9,...ends);m.gate.set(l.to,Math.max((b.t0??b.t)-RAIL.gate,last+(b.t-last)*.4))}
  for(const l of links){const a=ports.get(l.from),b=ports.get(l.to),g=m.gate.get(l.to);if(a.x===b.x||g<=a.b)continue;m.bus.set(l.from,Math.min(g,m.bus.get(l.from)??1e9))}
  return m}
// 다른 길로 이미 이어져 있는 연결은 그리지 않는다(가→나→다가 있으면 가→다는 뺀다).
function leanLinks(links){const next=new Map();for(const l of links){if(!next.has(l.from))next.set(l.from,[]);next.get(l.from).push(l.to)}
  const far=(a,b)=>{const queue=(next.get(a)||[]).filter(x=>x!==b),done=new Set(queue);while(queue.length)for(const x of next.get(queue.shift())||[]){if(x===b)return true;if(!done.has(x)){done.add(x);queue.push(x)}}return false};
  return links.filter(l=>!far(l.from,l.to))}
// 꺾이는 점들. s: {at:줄을 바꾸는 자리} 또는 {out,at,lane,i:줄 사이 빈길}
function railDots(s,l,ports,trackX){const a=ports.get(l.from),b=ports.get(l.to),turns=railTurns(ports),gate=Math.max(a.t+3,turns.gate.get(l.to)??b.t-RAIL.gate);
  const spot=k=>{if(k==='end')return gate;if(k==='bus')return Math.min(gate,turns.bus.get(l.from)??gate);if(k==='out')return Math.min(gate,turns.bus.get(l.from)??gate,a.b+RAIL.out);const c=ports.get(k.id);return c?Math.max(Math.min(a.b,gate),Math.min(gate,k.after?c.b+10:c.t-10)):gate};
  if(a.x===b.x&&!s.track)return [[a.x,a.b],[b.x,b.t]];
  if(!s.track){const y=spot(s.at),low=b.x>a.x;return y<=a.b?[[low?a.hi:a.lo,y],[b.x,y],[b.x,b.t]]:[[a.x,a.b],[a.x,y],[b.x,y],[b.x,b.t]]}
  const x=trackX(s.lane,s.i),y=spot('out'),low=x>a.x;return y<=a.b?[[low?a.hi:a.lo,y],[x,y],[x,gate],[b.x,gate],[b.x,b.t]]:[[a.x,a.b],[a.x,y],[x,y],[x,gate],[b.x,gate],[b.x,b.t]]}
// 모서리만 살짝 굴린 곧은 선
function railCurve(dots){const p=dots.filter((d,i)=>!i||Math.hypot(d[0]-dots[i-1][0],d[1]-dots[i-1][1])>.01),out=[p[0]],line=q=>{const o=out.at(-1);out.push([o[0]+(q[0]-o[0])/3,o[1]+(q[1]-o[1])/3],[o[0]+(q[0]-o[0])*2/3,o[1]+(q[1]-o[1])*2/3],q)};
  for(let i=1;i<p.length;i++){const [a,b,c]=[p[i-1],p[i],p[i+1]];if(!c){line(b);break}const m=Math.hypot(b[0]-a[0],b[1]-a[1]),n=Math.hypot(c[0]-b[0],c[1]-b[1]),r=Math.min(RAIL.r,m/2,n/2),u=[(b[0]-a[0])/m,(b[1]-a[1])/m],v=[(c[0]-b[0])/n,(c[1]-b[1])/n];
    line([b[0]-u[0]*r,b[1]-u[1]*r]);out.push([b[0]-u[0]*r*.45,b[1]-u[1]*r*.45],[b[0]+v[0]*r*.45,b[1]+v[1]*r*.45],[b[0]+v[0]*r,b[1]+v[1]*r])}
  return out}
const railWay=(l,ports,trackX)=>railCurve(railDots(shapes?.get(l.from+'>'+l.to)||{at:'end'},l,ports,trackX));
// 선마다 길을 하나만 고른다: 작업을 가리지 않고, 다른 선과 덜 엇갈리고, 덜 꺾이는 길.
function chooseShapes(links,views){
  const legs=dots=>dots.slice(1).map((q,i)=>{const p=dots[i];return {x1:Math.min(p[0],q[0]),x2:Math.max(p[0],q[0]),y1:Math.min(p[1],q[1]),y2:Math.max(p[1],q[1]),up:Math.abs(p[0]-q[0])<.5}}).filter(s=>s.x2-s.x1+s.y2-s.y1>.5);
  const pick=new Map(),drawn=views.map(()=>new Map()),wallCost=(L,v,l)=>{let n=0;L.forEach((s,i)=>{for(const w of v.walls){const own=w.id===l.from&&i===0||w.id===l.to&&i===L.length-1,m=own?-2:1.5,a=Math.min(s.x2,w.x2+m)-Math.max(s.x1,w.x1-m),b=Math.min(s.y2,w.y2+m)-Math.max(s.y1,w.y1-m);if(a>=0&&b>=0&&a+b>1)n+=40+(s.up?b:a)*8}});return n};
  const meet=(L,o,near)=>{let n=0;for(const s of L)for(const t of o){if(s.up===t.up){const gap=s.up?Math.abs(s.x1-t.x1):Math.abs(s.y1-t.y1),len=s.up?Math.min(s.y2,t.y2)-Math.max(s.y1,t.y1):Math.min(s.x2,t.x2)-Math.max(s.x1,t.x1);if(len>1&&gap<4)n+=near?-Math.min(10,len*.1):90+len*2}else if(!near){const [h,v]=s.up?[t,s]:[s,t];if(v.x1>h.x1+1&&v.x1<h.x2-1&&h.y1>v.y1+1&&h.y1<v.y2-1)n+=30}}return n};
  const options=new Map(links.map(l=>{const v=views[0],a=v.ports.get(l.from),b=v.ports.get(l.to),list=[];
    if(a.x===b.x)list.push([{},0]);else{const many=links.filter(k=>k.from===l.from&&v.ports.get(k.to).x!==a.x).length>1;list.push([{at:'bus'},0],[{at:'end'},many?60:0],[{at:'out'},many?60:8]);const lo=Math.min(a.x,b.x),hi=Math.max(a.x,b.x);for(const [id,c] of v.ports)if(id!==l.from&&id!==l.to&&c.x>=lo&&c.x<=hi){if(c.b>a.b&&c.b<b.t-RAIL.gate)list.push([{at:{id,after:1}},many?70:14]);if(c.t>a.b&&c.t<b.t-RAIL.gate)list.push([{at:{id}},many?70:14])}}
    for(const t of v.tracks)if(t.lane>=Math.min(a.lane,b.lane)&&t.lane<=Math.max(a.lane,b.lane)+1)list.push([{track:1,lane:t.lane,i:t.i},55+t.i]);
    return [l,list.map(([s,extra])=>{const ways=views.map(v=>legs(railDots(s,l,v.ports,v.trackX)));return {s,ways,cost:extra*views.length+ways.reduce((n,L,i)=>n+wallCost(L,views[i],l)+L.length*6+L.reduce((m,s)=>m+(s.up?0:(s.x2-s.x1)*.12),0),0)}})]}));
  const order=[...links].sort((p,q)=>{const d=l=>{const a=views[0].ports.get(l.from),b=views[0].ports.get(l.to);return Math.abs(a.x-b.x)*2+Math.abs(b.t-a.b)};return d(p)-d(q)});
  for(let turn=0;turn<4;turn++){let same=true;for(const l of order){let best=null;for(const o of options.get(l)){let n=o.cost;if(best&&n>best.n+200)continue;for(const [m,q] of pick)if(m!==l)for(let i=0;i<views.length;i++)n+=meet(o.ways[i],q.ways[i],m.from===l.from||m.to===l.to);if(!best||n<best.n)best={n,o}}if(pick.get(l)!==best.o){same=false;pick.set(l,best.o)}}if(same)break}
  return new Map([...pick].map(([l,o])=>[l.from+'>'+l.to,o.s]))};
// 확대 입력은 모아서 화면이 한 번 그려질 때 한 번만 처리하고, 잡은 자리를 끝까지 붙들어 가로 이동이 섞여도 밀리지 않게 한다(12-30 사용자: 확대할 때 랙).
let zoomWant=1,zoomGrab=null,zoomLast=-999,zoomTick=0;
const zoomBase=()=>zoomGrab&&performance.now()-zoomLast<220?zoomWant:mapZ,zooming=()=>zoomGrab&&performance.now()-zoomLast<220;
function zoomAt(z,px,py){const now=performance.now();cancelAnimationFrame(flight);clearTimeout(settle);
  if(!zooming()||Math.hypot(px-zoomGrab.px,py-zoomGrab.py)>14)zoomGrab={s:Object.assign(spotAt(px,py),flat()&&viewport.scrollTop+py>plan.tops.at(-1)?{top:true}:{}),px,py};
  zoomLast=now;zoomWant=Math.max(zMin(),Math.min(zMax(),z));if(!moving)gap=boxG-openness(mapZ);moving=true;if(!held)hovered=null;flight=requestAnimationFrame(zoomStep)}
const zoomHold=()=>{const g=zoomGrab;if(g)flat()?flatPut(g.s,g.px,g.py,true):putSpot(g.s,g.px,g.py)};
function zoomStep(now){if(!onBoard()||!plan||!zoomGrab){moving=false;return}
  const dt=Math.max(8,Math.min(50,now-zoomTick));zoomTick=now;const far=Math.log(zoomWant/mapZ),near=Math.abs(far)<.012;mapZ=near?zoomWant:mapZ*Math.exp(far*(1-Math.exp(-dt/36)));
  gap*=.75;setPull(0);boxG=focus?1:Math.max(0,Math.min(1,openness(mapZ)+gap));draw();zoomHold();
  if(near)settle=setTimeout(()=>{const [a,b]=flat()?slimEnds():[9,0];if(!focus&&mapZ>a*1.001&&mapZ<b*.999){zoomWant=mapZ>Math.sqrt(a*b)?b:1;zoomTick=performance.now();flight=requestAnimationFrame(zoomStep);return}zoomHold();relax()},140);else{zoomLast=performance.now();flight=requestAnimationFrame(zoomStep)}}
// ── 가로 타임라인(넓은 화면): 날짜는 왼쪽에서 오른쪽. 휴대폰은 세로 그대로(12-30 사용자가 가로 버전 요청).
// 겹치지 않는 작업은 한 줄에 놓아 높이를 줄이고, 연결선이 잘 드러나는 자리를 찾는다(12-30 사용자). 확대하면 날짜 간격만 넓어지고, 세부 단계가 있는 작업만 줄이 아래로 펼쳐진다.
// 지연은 이어진 작업까지 밀어 보여 준다(12-31 23:48 사용자). 저장된 날짜는 그대로 두고, 그릴 때만 예상 날짜로 옮긴 복사본을 쓴다.
// over: 계획보다 늦게 끝난 날 수 / slip: 앞 작업 때문에 밀린 날 수 / till: 옮기지 않은 작업이 실제로 끝날 것으로 보이는 날(막대 뒤의 점선이 여기까지 간다)
function slipped(list){const guess=forecast(state);return list.map(t=>{const f=guess.get(t.id);if(!f||t.idea)return t;
  let out=t;const by=f.slide;if(by>0){const now={start:iso(day(t.start)+by),end:iso(day(t.end)+by)};out={...t,...now,...(t.steps?.length?{steps:movedSteps(t,now)}:{}),plan:t,slip:by}}
  if(f.end>day(out.end))out={...out,till:f.end};const over=t.status==='완료'?f.end-day(t.end):0;return over>0?{...out,over}:out})}
const slipOne=t=>t?slipped([t])[0]:t,lastDay=t=>Math.max(day(t.end),t.till||0),tailDay=t=>!t.till?day(t.end)+.78:t.till===today()?today()+.5:t.till+.78;
const tailTip=t=>t.over?t.title+': 계획보다 '+t.over+'일 늦게 끝났습니다 ('+md(t.doneAt)+' 완료)':t.title+': '+(isLate(t)?'기한이 '+(today()-day(t.end))+'일 지났습니다':'기한을 넘길 것으로 보입니다')+(t.till>today()?' · 예상 완료 '+md(iso(t.till)):'');
// 'N일 밀림', 'N일 지남', 'N일 늦게 완료'만 빨간 글자로 나눠 담는다.
const metaLine=text=>{const n=el('span','t-meta');n.append(...text.split(/(\d+일 (?:밀림|지남|늦게 완료))/).filter(Boolean).map(x=>/일 (밀림|지남|늦게 완료)$/.test(x)?el('span','late-note',x):x));return n};
const slipNote=t=>t.over?t.over+'일 늦게 완료':t.slip?t.slip+'일 밀림':'';
const FLAT={x0:26,axis:36,text:17,bar:14,step:20,row:40,sheet:560,side:36,gap:14,edge:156},flat=()=>!stacked();
const inkOf=(()=>{let g=null;const known=new Map();return (text,font)=>{const k=font+text;if(!known.has(k)){g??=document.createElement('canvas').getContext('2d');g.font=font+' '+getComputedStyle(document.body).fontFamily;known.set(k,g.measureText(text).width)}return known.get(k)}})();
const flatInfo=(t,level,full)=>{const days=day(t.end)-day(t.start)+1,late=[slipNote(t)||isLate(t)&&(today()-day(t.end))+'일 지남',t.status==='차단'&&'막힘'].filter(Boolean).join(' · ');return [full||level>2?(days>1?md(t.start)+'~'+md(t.end):md(t.start)):'',days+'일',late,level>1?teamText(t):'',level>2?t.owner||(teamText(t)?'':'담당 미정'):''].filter(Boolean).join(' · ')};
const flatText=(t,info)=>Math.min(230,inkOf(t.title,'600 12.5px'))+inkOf(info,'11.5px')+(info?40:32);
// 작업을 놓을 줄 찾기. 값이 작을수록 좋다: 줄 수, 선의 길이, 막힌 선, 엇갈린 선. 같은 자료면 늘 같은 자리가 나온다.
// 한 번 정한 줄은 기억해 둔다. 작업을 끝내거나 제안을 추가해도 다른 작업은 제자리에 있어야 한다(12-31 22:48 사용자: 배치가 바뀌며 선이 이상해짐).
const laneMemo=new Map(),laneKey=id=>id.startsWith('idea:')?'n-'+id.slice(5):id;
function flatLanes(list,tasks,all,u,where){
  const n=list.length;if(!n)return;const pad=12/u,ties=leanLinks(visibleLinks(state.tasks,new Set(all.map(t=>t.id)))).map(l=>[tasks.get(l.from),tasks.get(l.to)]),tied=new Set(ties.map(([a,b])=>a.t.id+'>'+b.t.id));
  for(const c of list){c.a=c.s+.08;c.bar=tailDay(c.t);c.b=Math.max(c.bar,c.a+(Math.min(230,inkOf(c.t.title,'600 12.5px'))+24)/u);c.tx=c.a+flatText(c.t,flatInfo(c.t,2,true))/u}
  const clash=(a,b)=>a.a<b.b+pad&&b.a<a.b+pad,fits=(c,l,skip)=>list.every(o=>o===c||o===skip||o.lane!==l||!clash(o,c));
  // 처음 자리: 앞 작업의 줄이 비면 그 줄, 아니면 가장 가까운 빈 줄
  for(const c of list)c.lane=-1;for(const c of [...list].sort((a,b)=>a.a-b.a)){let l=0;while(!fits(c,l))l++;c.lane=l}
  const S=ties.length,cost=()=>{
    const rows=[],paths=[];let v=0,top=0;for(const c of list){(rows[c.lane]??=[]).push(c);if(c.lane>top)top=c.lane}v+=(top+1)*7;
    for(const row of rows){if(!row)continue;row.sort((a,b)=>a.a-b.a);for(let i=1;i<row.length;i++)if(!tied.has(row[i-1].t.id+'>'+row[i].t.id))v+=1.6}
    const bus=new Map();for(const [a,b] of ties)if(a.lane!==b.lane&&b.a-13/u>a.bar)bus.set(a,[Math.min(bus.get(a)?.[0]??1e9,b.a),(bus.get(a)?.[1]||0)+1]);
    for(const [a,b] of ties){const d=Math.abs(a.lane-b.lane),x1=a.bar,x2=b.a;v+=d*1.3;if(b.lane<a.lane&&a.tx>Math.max(a.bar,b.a-13/u)-4/u)v+=4;if(!d){paths.push([a,b,x2,x2,a.lane]);v+=(x2-x1)*u<26?5:0;for(const c of rows[a.lane])if(c!==a&&c!==b&&c.a>a.a&&c.a<b.a)v+=9;continue}
      const gx=b.a-13/u,many=bus.get(a)?.[1]>1,early=many?Math.min(gx,bus.get(a)[0]-13/u):Math.min(gx,x1+12/u),mid=x=>{for(let k=Math.min(a.lane,b.lane)+1;k<Math.max(a.lane,b.lane);k++)if((rows[k]||[]).some(c=>c.a-5/u<x&&c.b+5/u>x))return false;return true},run=(r,x,y)=>!(rows[r]||[]).some(c=>c!==a&&c!==b&&c.a<y&&c.b>x);
      if(gx<=x1){v+=mid(gx)?1:10;paths.push([a,b,gx,gx,a.lane])}else if((!many||early>gx-1/u)&&run(a.lane,x1,gx)&&mid(gx))paths.push([a,b,gx,gx,a.lane]);else if(run(b.lane,many?early:x1,gx)&&mid(early)&&run(a.lane,x1,early)){v+=many?0:1.5;paths.push([a,b,early,gx,b.lane])}else{v+=9;paths.push([a,b,early,gx,b.lane])}}
    // 엇갈림: 한 선의 세로 토막이 다른 선의 가로 토막을 지나는 곳
    for(let i=0;i<paths.length;i++)for(let j=0;j<paths.length;j++){if(i===j)continue;const [a,b,x]=paths[i],[c,d,,y,lane]=paths[j];if(a===c||b===d||a.lane===b.lane)continue;if(lane>Math.min(a.lane,b.lane)&&lane<Math.max(a.lane,b.lane)&&x>c.bar&&x<y)v+=5}
    return v};
  const settle=()=>{const rows=new Map();for(const c of list){c.row=c.lane;if(!rows.has(c.lane))rows.set(c.lane,[]);rows.get(c.lane).push(c)}for(const row of rows.values()){row.sort((a,b)=>a.a-b.a);row.forEach((c,i)=>c.next=row[i+1]||null)}laneMemo.set(where,new Map(list.map(c=>[laneKey(c.t.id),c.lane])))};
  const pack=()=>{const used=[...new Set(list.map(c=>c.lane))].sort((a,b)=>a-b);for(const c of list)c.lane=used.indexOf(c.lane)};
  const memo=laneMemo.get(where),known=memo?list.filter(c=>memo.has(laneKey(c.t.id))):[];let kept=null;
  if(known.length*2>=n){
    for(const c of list)c.lane=-1;const late=[];for(const c of known){const l=memo.get(laneKey(c.t.id));if(fits(c,l))c.lane=l;else late.push(c)}
    // 새 작업과 기간이 바뀌어 부딪히는 작업만 새 자리를 찾는다.
    for(const c of [...late,...list.filter(c=>!known.includes(c))]){const top=Math.max(-1,...list.map(o=>o.lane));let at=top+1,low=Infinity;for(let l=0;l<=top+1;l++){if(!fits(c,l))continue;c.lane=l;const rest=list.filter(o=>o.lane<0);for(const o of rest)o.lane=top+2;const v=cost();for(const o of rest)o.lane=-1;if(v<low){low=v;at=l}}c.lane=at}
    pack();kept={lanes:list.map(c=>c.lane),cost:cost()}}
  let seed=7;const rand=k=>{seed=(seed*1103515245+12345)%2147483648;return Math.floor(seed/2147483648*k)};
  let nowCost=cost(),best=nowCost,keep=list.map(c=>c.lane);const turns=n>60?1500:n>25?5000:7000;
  for(let i=0;i<turns;i++){const old=list.map(c=>c.lane),top=Math.max(...old),kind=rand(10),heat=6*(1-i/turns)**2+.02;
    if(kind<6){const c=list[rand(n)],l=rand(top+2);if(l===c.lane)continue;const hit=list.filter(o=>o!==c&&o.lane===l&&clash(o,c));if(hit.length>1)continue;const from=c.lane;if(hit.length&&!fits(hit[0],from,c))continue;c.lane=l;if(hit.length)hit[0].lane=from}
    else if(kind<9){const a=rand(top+1),b=rand(top+1);if(a===b)continue;for(const c of list)c.lane=c.lane===a?b:c.lane===b?a:c.lane}
    else{const c=list[rand(n)],l=rand(top+2);for(const o of list)if(o.lane>=l)o.lane++;c.lane=l}
    const used=[...new Set(list.map(c=>c.lane))].sort((a,b)=>a-b);for(const c of list)c.lane=used.indexOf(c.lane);
    const v=cost();if(v<=nowCost||rand(1e6)/1e6<Math.exp((nowCost-v)/heat)){nowCost=v;if(v<best-.001){best=v;keep=list.map(c=>c.lane)}}else list.forEach((c,k)=>c.lane=old[k])}
  // 기억한 자리가 아주 나빠졌을 때만 새로 정한 자리로 바꾼다.
  if(kept&&kept.cost<=best+Math.max(18,n*1.5)){list.forEach((c,k)=>c.lane=kept.lanes[k]);return settle()}
  // 위아래를 뒤집어도 값은 같으므로 먼저 시작하는 일이 위에 오게 한다.
  list.forEach((c,k)=>c.lane=keep[k]);const high=Math.max(...keep),early=list.reduce((v,c)=>v+(c.lane-high/2)*(c.s-list[0].s),0);if(early<0)for(const c of list)c.lane=high-c.lane;
  settle();
}
// '전체'로 축소하면 제목이 사라지고 막대와 선, 문제발생·결정 필요 아이콘만 남는다(12-31, 1-2 사용자). '중간'으로 확대하는 사이에 줄이 벌어지며 제목이 나타난다.
const SLIM_ROW=30,slimEnds=()=>[1.03,1+(plan.levels[1]-1)*.72],slimNow=()=>{const [a,b]=slimEnds(),k=1-Math.max(0,Math.min(1,Math.log(mapZ/a)/Math.log(b/a)));return k*k*(3-2*k)};
function flatPlan(all,W,H,lo,hi,where){
  const order=[...all].sort((a,b)=>day(a.start)-day(b.start)||day(a.end)-day(b.end)),tasks=new Map(),rank=t=>SIZES[sizeOf(t)];
  order.forEach((t,row)=>tasks.set(t.id,{t,row,lane:row,s:day(t.start),e:day(t.end),rank:rank(t),steps:stepsOf(t)}));
  const list=[...tasks.values()],days=hi-lo+1,room=W-FLAT.x0-14,least=Math.min(3,...list.map(c=>c.rank));
  // 맨 처음 크기: 모든 막대가 화면 폭에 들어가는 날짜 간격
  const u=Math.max(3,Math.min(60,(room-6)/days)),z4=Math.max(2.4,Math.min(6,62/u)),z2=z4**.36,z3=z4**.7;
  flatLanes(list,tasks,all,u*z2,where);const lanes=1+Math.max(-1,...list.map(c=>c.lane));
  const rowH=Math.max(50,Math.min(58,(H-FLAT.axis-14)/Math.max(1,lanes))),links=visibleLinks(state.tasks,new Set(all.map(t=>t.id)));
  for(const c of list){const far=links.filter(l=>l.to===c.t.id&&l.via.length).sort((a,b)=>tasks.get(b.from).e-tasks.get(a.from).e),direct=links.some(l=>l.to===c.t.id&&!l.via.length);for(const l of far.slice(direct?0:1))links.splice(links.indexOf(l),1)}
  return {tasks,links:leanLinks(links),u,rowH,rowFull:rowH,lanes,least,wmax:1,x0:FLAT.x0,y0:FLAT.axis,width:W,half:Math.round(W/2)+10,levels:[1,z2,z4],open:z3,max:z4*1.8,lo,tops:[],flat:true};
}
// 줄이 펼쳐진 정도. 작업에 집중하면 그 작업만 펼친다.
const flatOpen=c=>!c.steps.length?(c.grow?boxG*grip:0):survey?boxG:c.t.id===(focus||left)?.id?boxG:boxG*(1-grip);
// 세로 자리는 '몇째 줄의 어디'로 적는다. 앞 절반(0~.5)은 줄의 머리(이름과 막대, .25가 막대 한가운데), 뒤 절반은 펼쳐지는 세부.
// 그래서 세부가 펼쳐져도 막대를 가리키던 자리는 그 막대 위에 그대로 남는다.
const flatOff=(f,h,m,g)=>f<.25?f*4*m:f<.5?m+(f-.25)*4*(h-m):h+(f-.5)*2*g,flatPart=(o,h,m,g)=>o<m?o/m/4:o<h?.25+(o-m)/(h-m)/4:Math.min(.999,.5+(g>1?(o-h)/g/2:0));
const flatRowY=i=>{const T=plan.tops,n=T.length-1;if(n<1)return 0;i=Math.max(0,Math.min(n-.001,i));const k=Math.floor(i),h=plan.rowH;return T[k]+flatOff(i-k,h,plan.mid,Math.max(0,T[k+1]-T[k]-h))};
const flatRowAt=y=>{const T=plan.tops,n=T.length-1;if(n<1)return 0;let k=0;while(k<n-1&&T[k+1]<=y)k++;const h=plan.rowH;return k+flatPart(Math.max(0,y-T[k]),h,plan.mid,T[k+1]-T[k]-h)};
// 펼쳐진 뒤 작업 하나의 한가운데
const flatMid=c=>{const h=plan.rowFull,own=sheetOn()&&detail.id===c.t.id,g=c.steps.length||own?flatDeep(c,own?1:0)+12:0,mid=Math.min((h+g)/2,own?viewport.clientHeight/2-FLAT.axis-8:Infinity);return c.row+flatPart(mid,h,(h+FLAT.text)/2+3,g&&g+FLAT.gap)};
// 막대 아래로 펼쳐지는 높이. 고른 작업은 grow만큼 세부 줄이 넓어지고, 그 아래에 상태·팀·보고 칸(sheetPanel)이 붙는다.
const flatDeep=(c,grow)=>c.steps.length*FLAT.step+(grow?grow*(c.steps.length*(FLAT.row-FLAT.step)+10+sheetPanel(c.t.id).h):0);
const flatSpot=(px,py)=>({bx:flatRowAt(viewport.scrollTop+py),v:(viewport.scrollLeft+px-plan.x0)/mapZ});
// hold: 확대하는 중. 위쪽 줄이 펼쳐진 만큼 더 내려갈 수 있게 아래 자리를 넓혀, 보던 줄이 밀리지 않게 한다.
function flatPut(s,px,py,hold){
  viewport.scrollLeft=plan.x0+s.v*mapZ-px;const H=viewport.clientHeight,T=plan.tops,end=T.at(-1)+14+plan.edge,most=Math.max(0,end-H),grown=Math.max(0,T.at(-1)-T[0]-SLIM_ROW*(T.length-1))+plan.edge;
  plan.spare=hold?grown:moving?(plan.spare||0)*.82:0;const y=Math.max(0,Math.min(most+plan.spare,s.top?viewport.scrollTop:flatRowY(s.bx)-py));plan.need=y>most?Math.ceil(y+H):0;world.style.height=Math.max(H,end,plan.need)+'px';viewport.scrollTop=y}
// 고른 작업은 이름과 세부까지 합친 상자 전체의 한가운데가 화면 가운데에 온다(12-31 22:53 사용자). 맨 앞뒤 작업도 가운데에 올 수 있게 집중하는 동안만 양옆에 빈자리를 둔다.
const flatPad=()=>Math.round(plan.half*grip);
const flatHome=c=>{if(!focus)return {bx:flatMid(c),v:((c.s+c.e+1)/2-plan.lo)*fitScale};const S=fitScale*focus.min,X=d=>(d-plan.lo)*S,m=flatMeasure(c,X,levelAt(focus.min),sheetOn()?1:0);return {bx:flatMid(c),v:(m.x1+(m.full-7-m.x1)/2)/focus.min}};
function flatRange(){const c=plan.tasks.get(focus.id),top=c.x1-7-FOCUS_PAD,bottom=c.full+FOCUS_PAD,h=viewport.clientWidth,mid=(top+bottom-h)/2;return bottom-top<=h+1?{top,bottom,lo:mid,hi:mid}:{top,bottom,lo:Math.max(0,top),hi:bottom-h}}
// 배율에 따라 작업 하나가 차지하는 가로 자리를 잰다.
const flatShown=(c,level)=>level>=c.rank-(plan.least-1),levelAt=z=>{let n=1;for(let i=1;i<3;i++)if(z>=plan.levels[i]*.985)n=i+1;return n};
function flatMeasure(c,X,level,grow=c.grow||0){
  const x1=X(c.s+.08),x2=Math.max(x1+5,X(c.e+.78)),tail=Math.max(x2,X(tailDay(c.t))),loud=flatShown(c,level)||isLate(c.t)||c.t.status==='차단';
  // 같은 줄의 다음 작업 앞까지만 쓴다. 자리가 모자라면 설명을 짧게 줄인다.
  const limit=c.next?X(c.next.s+.08)-10:Infinity,days=c.e-c.s+1;let info='';const room=grow>.5?Infinity:limit;for(const q of [flatInfo(c.t,level,loud),flatInfo(c.t,1,true),flatInfo(c.t,1,false),days+'일'])if(x1+flatText(c.t,q)-8<=room){info=q;break}const textW=Math.min(flatText(c.t,info),room-x1+8);
  // 세부 단계의 이름: 막대 오른쪽에 들어가면 오른쪽, 아니면 왼쪽
  const edge=limit-16,names=c.steps.map(s=>{const l=X(day(s.start)+.08),r=stepLook(s).cls==='st-late'?tail:Math.max(l+8,X(day(s.end)+.78)),w=inkOf(shortName(s.title),'12px')+24;return r+6+w<=tail?{w,x:r+6}:l-6-w>=x1?{w,x:l-6-w}:r+6+w<=edge?{w,x:r+6}:edge-r>l-x1?{w:Math.max(20,edge-r-6),x:r+6}:{w:Math.max(20,l-6-x1),x:x1}});
  let full=Math.max(tail,x1+textW-8,...names.map(q=>q.x+q.w))+7;
  // 고른 작업: 이름이 막대의 왼쪽 위로 옮겨 가고(1-2 사용자), 상자는 아래 칸이 들어갈 만큼 넓어진다.
  if(grow){const tops=c.steps.map(s=>({x:X(day(s.start)+.08),w:Math.min(440,inkOf(s.title,'12.5px')+30)})),wide=Math.max(tail+10,x1+FLAT.sheet,...tops.map(q=>q.x+q.w))+7,mix=(a,b)=>a+(b-a)*grow;names.forEach((q,i)=>{q.x=mix(q.x,tops[i].x);q.w=mix(q.w,tops[i].w)});full=mix(full,wide)}
  return {x1,x2,tail,info,textW,names,full}}
function flatHold(){if(!focus||moving)return;const {lo,hi}=flatRange(),x=Math.max(lo,Math.min(hi,viewport.scrollLeft));if(Math.abs(x-viewport.scrollLeft)>1)viewport.scrollLeft=x}
function flatScroll(d){
  const {lo,hi}=flatRange();
  if(pull&&Math.sign(d)!==Math.sign(pull)){const rest=pull+d;if(Math.sign(rest)===Math.sign(pull)){setPull(rest);return releasePull()}return setPull(0)}
  const want=viewport.scrollLeft+d,x=Math.max(lo,Math.min(hi,want)),over=want-x;viewport.scrollLeft=x;
  if(Math.abs(over)>.5){setPull(Math.max(-PULL_MAX,Math.min(PULL_MAX,pull+over*.55*(1-Math.abs(pull)/PULL_MAX))));releasePull()}}
// 가까이 볼 때는 막대의 시작이 화면 왼쪽에 오게 한다.
const flatAim=(c,z)=>({bx:flatMid(c),v:Math.min((c.s+c.e+1)/2-plan.lo,c.s-plan.lo+viewport.clientWidth*.36/(fitScale*z))*fitScale});
function flatLevel(n){
  if(n===1)return fly(1,{bx:flatRowAt(viewport.clientHeight/2),v:0});
  const [px,py]=middle(),s=flatSpot(px,py),z=plan.levels[n-1],off=(a,x,b)=>Math.max(a-x,0,x-b);const half=viewport.clientWidth/2-30,seenAt=[...plan.tasks.values()].filter(c=>(c.e+1-plan.lo)*fitScale*z>s.v*z-half&&(c.s-plan.lo)*fitScale*z<s.v*z+half),inRows=viewport.scrollTop+py<plan.tops.at(-1);let best=null,low=Infinity;
  for(const c of plan.tasks.values()){if(c.rank>n||n===3&&!c.steps.length)continue;const gap=off((c.s-plan.lo)*fitScale*mapZ,s.v*mapZ,(c.e+1-plan.lo)*fitScale*mapZ)+Math.abs(c.row+.5-s.bx)*plan.rowH+(c.t.status==='완료'?90:0);if(gap<low){low=gap;best=c}}
  if(seenAt.length)return fly(z,{bx:inRows?s.bx:flatMid(seenAt.sort((a,b)=>Math.abs(a.row+.5-s.bx)-Math.abs(b.row+.5-s.bx))[0]),v:s.v});
  fly(z,best?flatAim(best,z):undefined)}
// 작업 묶음이 화면의 위쪽에 몰리지 않고 세로 가운데에 오게 비워 둘 위쪽 자리(1-2 사용자).
// 세부에서는 작업이 화면보다 길어도 위아래에 숨 쉴 자리(plan.edge)를 남긴다.
// 확대해서 세부가 펼쳐지는 동안에는 커서가 가리키던 줄이 밀리지 않는 만큼만 줄이고, 작업 하나를 고르면 그 작업을 가운데에 둔다.
function flatLead(cards,H){
  const room=h=>Math.max(plan.edge,(H-FLAT.axis-14-h)/2),mid=room(plan.tops.at(-1)-FLAT.axis),most=Math.max(mid,room(plan.lanes*plan.rowH)),g=!survey&&moving&&zoomGrab;
  if(g&&!focus)plan.keep=g.s.top?plan.lead:g.py-flatRowY(g.s.bx);
  let lead=survey||plan.keep==null?mid:Math.max(mid,Math.min(most,plan.keep));
  const c=grip&&!survey&&cards.find(c=>c.t.id===(focus||left)?.id);if(c)lead+=(Math.max(0,H/2-flatRowY(flatMid(c)))-lead)*grip;
  if(!survey)plan.lead=lead;return lead}
function drawFlat(vp,box,sides,all){
  if(!state||!vp.clientWidth)return;marks=[];
  const W=vp.clientWidth,H=vp.clientHeight,p=state.project,dates=[day(p.start),day(p.end),...all.flatMap(t=>[day(t.start),lastDay(t)])],lo=Math.min(...dates),hi=Math.max(...dates);
  const where=[projectId,currentView(),currentView()==='missions'?missionWho():'','flat'].join('/');if(mapFor!==where){mapFor=where;cancelAnimationFrame(flight);clearTimeout(settle);moving=false;fresh=true;grip=focus?1:0;seen=new Set()}
  // 자리와 선 모양은 자료나 창 크기가 바뀔 때만 다시 정한다. 스크롤 막대는 숨겨 두어(1-2 사용자) 자리를 차지하지 않으므로 화면 크기가 도중에 바뀌지 않고,
  // 확대하는 동안에는 자료가 같으면 절대 다시 계산하지 않는다(12-30 사용자: 확대할 때 심한 랙).
  const fixW=W+(currentView()==='dashboard'?$('dashInfo').offsetWidth:0),fixH=H,data=['flat',where,all.map(t=>t.id).join(),lo,today(),JSON.stringify([state.tasks,state.goals,p.teams,all.filter(t=>t.idea)])].join('|'),sign=[data,fixW,fixH,document.fonts?.status].join('|');
  if(plan?.sign!==sign&&!(moving&&plan?.flat&&plan.data===data)){const keep=plan?.flat&&plan.where===where&&plan.levels&&mapZ>1.001?plan.keep:null;plan=flatPlan(all,fixW,fixH,lo,hi,where);plan.where=where;plan.keep=keep;plan.sign=sign;plan.data=data}
  fitScale=plan.u;fitFor='';if(fresh&&!survey)mapZ=homeZ();mapZ=Math.max(1,Math.min(zMax(),mapZ));const z=mapZ,level=levelNow(),slim=slimNow(),head=FLAT.text*(1-slim),named=Math.max(0,1-slim*1.7);plan.rowH=plan.rowFull+(SLIM_ROW-plan.rowFull)*slim;plan.mid=(plan.rowH+head)/2+3*(1-slim);scale=fitScale*z;const pad=survey?0:flatPad();plan.x0=FLAT.x0+pad;origin=lo-plan.x0/scale;if(!moving)boxG=level>2||grip&&!survey?1:0;
  const X=d=>(d-origin)*scale,cards=[...plan.tasks.values()],tops=[FLAT.axis];
  if(focus)sheetId=sheetOn()?focus.id:null;else if(!grip)sheetId=null;
  for(const c of cards){c.grow=!survey&&c.t.id===sheetId?grip:0;c.open=flatOpen(c);c.deep=flatDeep(c,c.grow)}for(let l=0;l<plan.lanes;l++)tops.push(tops.at(-1)+plan.rowH+Math.max(0,...cards.filter(c=>c.lane===l).map(c=>c.open*(c.deep+12+FLAT.gap))));plan.tops=tops;plan.edge=FLAT.edge*boxG;
  const lead=flatLead(cards,fixH);if(lead)for(let i=0;i<tops.length;i++)tops[i]+=lead;
  const nx=X(today()+.5),guess=forecast(state),bad=t=>isLate(t)||t.status==='차단',shownAt=c=>flatShown(c,level);
  for(const c of cards){Object.assign(c,flatMeasure(c,X,level));c.y=tops[c.lane]+(plan.rowH-head-FLAT.bar)/2+3*(1-slim);c.barY=c.y+head}
  const wants=Math.ceil(Math.max(X(hi+1)+14,...cards.map(c=>Math.max(c.x1+(slim>.5?0:c.textW),c.open?c.full:0)+10))),width=(wants-pad<W+4&&!pad?W:wants+pad),height=Math.max(H,tops.at(-1)+14+plan.edge,plan.need||0);
  const typed=sheetHeld();box.replaceChildren();box.className='world tree flat lv'+level+(slim>.5?' slim':'');box.style.width=width>W?width+'px':'100%';box.style.height=height+'px';
  const ruler=el('div','ruler');ruler.style.width=width>W?width+'px':'100%';box.append(ruler);
  const every=[1,2,3,7,14,28,91,364].find(n=>n*scale>=46)||364,showToday=today()>=lo&&today()<=hi+2;
  for(let d=lo-Math.ceil(pad/scale),last=-99;X(d)<=width;d++){const date=iso(d),month=date.endsWith('-01')&&scale*28>=40;if((d-lo)%every&&!month)continue;const x=X(d),line=el('div','grid'+(month?' major':''));line.style.left=x+'px';box.append(line);if(x-last<36||x>width-20||showToday&&Math.abs(x+14-nx)<54)continue;last=x;const tick=el('div','tick'+(month?' major':''),every>=364?date.slice(0,7):md(date));tick.style.left=x+'px';ruler.append(tick)}
  if(showToday){const n=el('div','today');n.style.left=nx+'px';const label=el('div','today-label','오늘 '+md(iso(today())));label.style.left=nx+'px';ruler.append(label);box.append(n)}
  const now=performance.now(),shown=new Set(),svg=svgEl('svg',{class:'lines',width,height,'aria-hidden':'true'});box.append(svg);
  for(const c of cards){
    const {t}=c,v=look(t),days=c.e-c.s+1,n=el('button','t-task '+v.cls+(shownAt(c)||bad(t)?'':' minor')+(detail?.id===t.id?' sel':''));n.style.cssText=`left:${c.x1}px;top:${c.y}px;width:${slim>.5?c.x2-c.x1:Math.max(c.x2-c.x1,c.textW-8)}px;height:${head+FLAT.bar}px`;
    const teamNote=teamsOfTask(t).filter(Boolean).join(', '),label=`${t.title} (${v.label}, ${t.owner||'담당 미정'}, ${span(t)}, ${days}일${t.slip?', 앞 작업이 늦어 '+t.slip+'일 밀림, 원래 '+span(t.plan):''}${t.over?', 계획보다 '+t.over+'일 늦게 완료':''}${teamNote?', 팀: '+teamNote:''})`;n.title=label;n.setAttribute('aria-label',label);
    const stick=el('span','t-bar'),text=el('span','t-text'),b=marked('b','',v.icon,t.title);text.style.cssText=`top:${head-FLAT.text-2}px;opacity:${named}`;if(slim>.5){if(!c.lane&&tops[0]-FLAT.axis<24)n.classList.add('first');text.style.setProperty('--dx',Math.min(0,W-12-c.x1-c.textW)+'px')}stick.style.cssText=`top:${head}px;width:${c.x2-c.x1}px;height:${FLAT.bar}px`;text.append(b);if(c.info)text.append(metaLine(c.info));if(c.next&&c.grow<.5)text.style.maxWidth=Math.max(24,X(c.next.s+.08)-c.x1-8)+'px';
    if(c.tail-c.x2>3){const tail=el('div','t-tail'+(c.open?' inside':''));tail.style.cssText=`left:${c.x2-3}px;top:${c.barY}px;width:${c.tail-c.x2+3}px;height:${FLAT.bar}px`;tail.title=tailTip(t);box.append(tail);marks.push({node:tail,ids:[t.id]})}
    if(c.open>.001){const frame=el('span','t-frame'),full=c.deep+8,inner=Math.max(0,Math.min(1,(c.open-.3)/.7)),wide=c.tail-c.x1+14+(c.full-c.tail-7)*c.open;c.fr=c.x1-7+wide;frame.style.cssText=`width:${wide}px;height:${FLAT.text+FLAT.bar+10+full*c.open}px;opacity:${Math.min(1,c.open*4)}`;n.prepend(frame);n.classList.add('open');n.style.height=FLAT.text+FLAT.bar+full*c.open+'px';n.style.width=wide-8+'px';
      if(c.grow)drawSheet(box,c,X,inner);else c.steps.forEach((s,i)=>{const k=stepLook(s),x=X(day(s.start)+.08)-c.x1,w=Math.max(8,X(day(s.end)+.78)-c.x1-x),q=el('span','t-step '+k.cls),bar=el('i'),name=marked('span','',k.icon,shortName(s.title));bar.style.width=w+'px';name.style.cssText=`left:${c.names[i].x-c.x1-x}px;width:${c.names[i].w}px`;q.style.cssText=`left:${x}px;top:${FLAT.text+FLAT.bar+7+i*FLAT.step*(.55+.45*c.open)}px;width:${w}px;height:16px;opacity:${inner}`;q.append(bar,name);if(k.cls==='st-late'&&c.tail-c.x1-x-w>3){const over=el('em');over.style.cssText=`left:${w-2}px;width:${c.tail-c.x1-x-w+2}px`;q.append(over)}q.title=`${s.title} (${k.label}, ${span(s)})`;n.append(q)})}
    if(c.tail-c.x2>3&&!(c.open>.001)){const ring=el('span','t-ring');ring.style.cssText=`left:0;top:${head}px;width:${c.tail-c.x1}px;height:${FLAT.bar}px`;n.append(ring)}
    n.append(stick,text);shown.add(t.id);
    n.onclick=()=>tapTask(t.id);n.onpointerenter=e=>{if(e.pointerType==='mouse'&&!held&&!moving){hovered=t.id;highlight()}};n.onpointerleave=()=>{if(hovered===t.id&&!held){hovered=null;highlight()}};marks.push({node:n,ids:[t.id]});box.append(n);
  }
  if(survey===null&&shapesFor!==plan.sign+(document.fonts?.status||'')&&!(moving&&shapes&&shapesFor.startsWith(plan.data))){const was=fresh,at=[viewport.scrollLeft,viewport.scrollTop,globalThis.scrollY];pickShapes();redo=true;try{draw()}finally{redo=false}if(!was){viewport.scrollLeft=at[0];viewport.scrollTop=at[1];if(stacked()&&Math.abs(globalThis.scrollY-at[2])>1)globalThis.scrollTo(0,at[2])}return}
  // 연결선(rail.js)은 세로 화면과 함께 쓴다. 가로와 세로를 바꿔 넘기고, 받은 길을 다시 바꾼다.
  const ports=new Map(),walls=[{id:'ruler',x1:-99,y1:-999,x2:FLAT.axis+2,y2:width+99}],wall=(id,l,t,r,b)=>walls.push({id,x1:t,y1:l,x2:b,y2:r});
  for(const c of cards){const out=c.open?Math.max(c.tail,c.x2+(c.fr-c.x2)*Math.min(1,c.open*4)):c.tail;ports.set(c.t.id,{x:c.barY+FLAT.bar/2,t:c.x1-(c.open?7*Math.min(1,c.open*4):0),t0:c.x1,b:out,lo:c.barY,hi:c.barY+FLAT.bar+(c.open?c.open*(c.deep+10):0),lane:c.lane});
    if(survey){wall(c.t.id,c.x1,c.barY,c.tail,c.barY+FLAT.bar);if(slim<.5)wall(c.t.id,c.x1,c.y-1,c.x1+c.textW-10,c.barY);if(c.open)wall(c.t.id,c.x1-7,c.y-4,c.fr,c.barY+FLAT.bar+c.steps.length*FLAT.step+10)}}
  const trackX=(lane,i)=>lane>=plan.lanes?tops.at(-1)+4+i*5:tops[lane]+[4,-1][i],known=plan.links.filter(l=>ports.has(l.from)&&ports.has(l.to));
  if(survey){const tracks=[];for(let lane=0;lane<=plan.lanes;lane++)for(let i=0;i<(plan.lanes>14?1:2);i++)tracks.push({lane,i});survey.push({known,ports,walls,tracks,trackX});return}
  const ways=new Map(known.map(l=>[l,railWay(l,ports,trackX).map(([a,b])=>[b,a])])),reach=l=>{const w=ways.get(l);return Math.hypot(w.at(-1)[0]-w[0][0],w.at(-1)[1]-w[0][1])};
  const stopped=new Set(),placed=[],redOf=l=>!!heldBy([plan.tasks.get(l.from).t,...l.via.map(id=>state.tasks.find(t=>t.id===id))],plan.tasks.get(l.to).t,guess);for(const l of [...known].sort((p,q)=>redOf(p)-redOf(q)||reach(q)-reach(p))){
    const a=plan.tasks.get(l.from),b=plan.tasks.get(l.to),between=l.via.map(id=>state.tasks.find(t=>t.id===id)),red=heldBy([a.t,...between],b.t,guess),d=curve(ways.get(l));
    const n=svgEl('g',{class:'dep'+(red?' bad':'')+(between.length?' passing':''),fill:'none'});n.append(svgEl('path',{class:'halo',d}),svgEl('path',{class:'wire',d}),tipOf(ways.get(l)));
    // 표시 자리는 길 위의 점에서 바로 구한다(그림을 되묻지 않아 가볍다). 확대하는 동안에는 선 위의 같은 자리를 지킨다.
    if(red&&!stopped.has('>'+l.to)){stopped.add('>'+l.to);const pts=sampleWay(ways.get(l)),key=l.from+'>'+l.to,at_=k=>{const [x,y]=pts[Math.round(k*SAMPLES)];return {x,y}},apart=k=>{const q=at_(k);return placed.every(o=>Math.hypot(o.x-q.x,o.y-q.y)>16)},free=k=>{const q=at_(k);return !cards.some(c=>q.x>c.x1-9&&q.x<Math.max(c.tail,c.x1+c.textW-8)+7&&q.y>c.y-7&&q.y<c.barY+FLAT.bar+7)};plan.stopAt??=new Map();if(!moving||!plan.stopAt.has(key))plan.stopAt.set(key,(spots=>spots.find(k=>free(k)&&apart(k))??spots.find(apart)??.5)([.5,.42,.58,.34,.66,.26,.74,.18,.82,.9]));const at=at_(plan.stopAt.get(key));placed.push(at);const stop=el('div','dep-stop'+(reach(l)<22?' short':''));stop.style.cssText=`left:${at.x}px;top:${at.y}px`;stop.title=red;box.append(stop);marks.push({node:stop,ids:[l.from,l.to]})}
    const tip=svgEl('title',{});tip.textContent=[a.t,...between,b.t].map(t=>t.title+(between.includes(t)?'('+(t.owner||'담당 미정')+')':'')).join(' → ')+(red?' ('+red+')':'');n.append(tip);svg.append(n);marks.push({node:n,ids:[l.from,l.to]});
  }
  seen=shown.size?shown:new Set(['-']);
  if(!all.length){const e=el('div','empty');e.append(el('h2','',currentView()==='missions'?'맡은 작업이 없습니다.':'아직 작업이 없습니다.'),el('p','','작업을 추가하면 기간 막대가 생기고, 앞뒤 작업이 선으로 이어집니다.'));box.append(e)}
  sides.replaceChildren();[...$('levels').children].forEach((b,i)=>b.setAttribute('aria-pressed',String(i+1===level)));$('zoomOut').disabled=mapZ<=1.001;$('zoomIn').disabled=mapZ>=plan.max*.999;
  const heldTask=held&&all.find(t=>t.id===held);board.classList.toggle('held',!!heldTask);$('levelNote').textContent=heldTask?'‘'+heldTask.title+'’과(와) 이어진 작업 '+all.filter(t=>t.id!==held&&chainOf(held).has(t.id)).length+'개 · 여백을 누르면 풀립니다':slim>.5?'커서를 올리면 작업 이름이 나타납니다':all.length&&level<3?'확대하면 담당자와 세부 단계가 나타납니다':'';
  // '전체'에서는 이름이 없으므로 문제발생 아이콘을 막대 앞머리에 단다. 결정 물음표는 그 옆에 둔다.
  const warned=c=>slim>.5&&bad(c.t);for(const c of cards)if(warned(c)){const n=el('span','t-warn');n.append(icon('late'));n.style.cssText=`left:${c.x1-2}px;top:${c.barY-2.5}px;opacity:${slim*2-1}`;box.append(n);marks.push({node:n,ids:[c.t.id]})}
  typed();if(!survey)quickShow();
  addAsks(box,c=>[c.x1+(warned(c)?20:1),c.barY-1.5],d=>[Math.max(4,Math.min(width-20,X(d+.5)-8)),27]);addIdeaButtons(box,c=>[c.x1,c.barY+FLAT.bar+10]);
  highlight();
}
// ── 왼쪽 네 칸을 타임라인 안으로(12-31 22:26 사용자)
//  · 프로젝트 정보와 목표는 프로젝트 홈으로, 결정 대기는 물음표로, 대화에서 찾은 제안은 옅은 작업으로 옮겼다.
//  · 제안은 저장된 작업이 아니다. 그릴 때만 작업 모양으로 바꿔 쓰고, '추가'를 눌러야 실제 작업이 된다.
const ideaId=c=>'idea:'+c.id;let ideaKey='',ideaList=[];
function ideas(){
  if(currentView()!=='dashboard'||!inbox||inboxPid!==projectId)return [];
  const open=inbox.candidates.filter(c=>c.status==='proposed'&&c.kind!=='goal'),key=[projectId,today(),JSON.stringify(open),state.goals.map(g=>g.id).join()].join('|');
  if(key!==ideaKey){ideaKey=key;ideaList=open.map(c=>({...proposalItem(c),id:ideaId(c),idea:c,size:'큰'}))}return ideaList}
const taskAt=id=>state.tasks.find(t=>t.id===id)||ideas().find(t=>t.id===id);
const ideaButtons=(c,cls)=>{const box=el('div','row '+cls);for(const [name,action,look] of [['추가','accept','primary'],['거절','reject','']]){const b=btn(name,async e=>{for(const x of box.children)x.disabled=true;await decide(c,action);for(const x of box.children)x.disabled=false},look);b.addEventListener('click',e=>e.stopPropagation());b.type='button';box.append(b)}return box};
// 결정이 필요한 작업의 막대 앞머리에 물음표를 단다. 작업이 정해지지 않은 결정은 기한 날짜 아래에 단다.
function addAsks(box,at,loose){
  const byTask=new Map();for(const d of state.decisions)if(!d.done){const key=plan.tasks.has(d.task)?d.task:state.tasks.some(t=>t.id===d.task)?null:'due:'+d.due;if(key)byTask.set(key,[...(byTask.get(key)||[]),d])}
  for(const [key,list] of byTask){const free=key.startsWith('due:');if(free&&currentView()!=='dashboard')continue;
    const [x,y]=free?loose(day(list[0].due)):at(plan.tasks.get(key)),b=el('button','t-ask'+(free?' loose':''));b.type='button';b.append(icon('dec'));b.style.cssText=`left:${x}px;top:${y}px`;
    b.title='결정 필요: '+list.map(d=>d.title+' ('+md(d.due)+'까지)').join(', ');b.setAttribute('aria-label',b.title);
    b.onclick=e=>{e.stopPropagation();list.length>1?listing('결정 요청',list,'decisions'):openAsked(list[0])};
    if(!free){b.onpointerenter=e=>{if(e.pointerType==='mouse'&&!held&&!moving){hovered=key;highlight()}};b.onpointerleave=()=>{if(hovered===key&&!held){hovered=null;highlight()}};marks.push({node:b,ids:[key]})}(free?box.querySelector('.ruler'):box).append(b)}
}
function openAsked(d){openDetail('decisions',d.id);const c=plan?.tasks.get(d.task);if(!c||!flat())return;const l=(c.s-origin)*scale,r=(c.e+1-origin)*scale,x=viewport.scrollLeft,w=viewport.clientWidth;if(l<x+20)viewport.scrollLeft=l-60;else if(r>x+w-20)viewport.scrollLeft=Math.min(l-60,r-w+60)}
function addIdeaButtons(box,at){const t=focus&&ideas().find(t=>t.id===focus.id),c=t&&plan.tasks.get(t.id);if(!c||role()==='viewer')return;const n=ideaButtons(t.idea,'idea-acts'),[x,y]=at(c);n.style.cssText=`left:${x}px;top:${y}px`;box.append(n)}
// 제안을 눌렀을 때의 정보. 그 밖의 정보는 앞의 방식 그대로다.
const detailBefore=renderDetail;
renderDetail=function(){
  const side=$('dashInfo'),was=side.offsetWidth,idea=detail?.kind==='tasks'&&state&&ideas().find(t=>t.id===detail.id);
  if(detail?.id!==sheetMore)sheetMore=null;
  if(!idea){detailBefore();if(sheetOn()){const back=$('detail').querySelector('.between>.link');if(sheetMore){if(back)back.onclick=()=>moreSheet(false)}else{side.classList.remove('has-detail','has-task');$('detail').classList.add('hidden')}}}
  else{
    const box=$('detail'),c=idea.idea,facts=el('dl','facts'),fact=(k,v)=>{const d=el('div');d.append(el('dt','',k),el('dd','',v));facts.append(d)},head=el('div');
    side.classList.add('has-detail','has-task');if(box.parentNode!==side)side.append(box);box.classList.remove('hidden','readonly');box.dataset.item=idea.id;
    const back=btn('← 닫기',closeDetail,'link');back.style.justifySelf='start';head.append(marked('span','badge st-idea','idea','대화에서 찾은 제안'),el('h1','',idea.title));
    fact('담당자',idea.owner||'담당 미정');fact('기간',span(idea)+' ('+(day(idea.end)-day(idea.start)+1)+'일)');const goal=state.goals.find(g=>g.id===idea.goal);if(goal)fact('목표',goal.title);
    const parts=[back,head,facts];if(c.fields?.description){const s=el('section');s.append(el('h2','','제안한 까닭'),el('div','record',c.fields.description));parts.push(s)}
    const links=(c.evidence||[]).filter(e=>/^https:\/\/discord\.com\//.test(e.url||'')).slice(0,3);if(links.length)parts.push(noteBox(links.map(e=>e.url).join('\n')));
    if(role()==='viewer')parts.push(el('p','muted','보기만 할 수 있는 역할입니다.'));else parts.push(ideaButtons(c,''),el('p','muted','추가하면 실제 작업이 되고, 그다음부터 날짜와 담당자를 고칠 수 있습니다.'));
    box.replaceChildren(...parts)}
  // 정보 칸이 열리고 닫혀도 막대가 화면의 같은 자리에 있게 한다.
  const by=side.offsetWidth-was;if(by&&flat()&&currentView()==='dashboard')viewport.scrollLeft+=by};

// ── 고른 작업의 상자(1-2 02:22 사용자). 넓은 화면의 타임라인에서는 옆 칸 대신 상자가 커지며 자주 쓰는 것을 그 안에서 고친다.
//  · 설명과 기록, 날짜 수정은 '더 보기'를 눌렀을 때만 옆 칸으로 연다. 휴대폰과 '내 임무'는 앞의 방식 그대로다.
//  · 세부 작업끼리의 연결은 steps[].after(앞 세부 작업의 id 목록)에 저장한다.
var sheetId,sheetMore,sheetMade,tie;
function sheetOn(){return flat()&&currentView()==='dashboard'&&detail?.kind==='tasks'&&!!state?.tasks.some(t=>t.id===detail.id)}
function sheetTall(){const c=sheetId&&plan?.tasks.get(sheetId);return !!c&&c.deep+plan.rowFull>viewport.clientHeight-FLAT.axis-20}
function moreSheet(on){sheetMore=on?detail.id:null;renderDetail();draw();const c=focus&&plan?.tasks.get(focus.id);if(c)fly(focus.min,flatHome(c))}
// 그릴 때마다 상자를 새로 붙이므로, 누르고 있던 단추로 초점을 돌려준다.
function sheetHeld(){const key=document.activeElement?.closest?.('.t-sheet')&&document.activeElement.dataset.key;return ()=>{if(key)[...world.querySelectorAll('.t-sheet [data-key]')].find(n=>n.dataset.key===key)?.focus({preventScroll:true})}}
// 상자 아래쪽 칸. 내용이 바뀔 때만 새로 만들고 높이를 잰다.
function sheetPanel(id){
  const t=state.tasks.find(t=>t.id===id);if(!t)return sheetMade?.id===id?sheetMade:{h:0,node:el('div')};
  const asks=state.decisions.filter(d=>d.task===id&&!d.done),can=may(t),key=JSON.stringify([t,asks,state.project.teams,can,sheetMore===id,me()]);if(sheetMade?.key===key)return sheetMade;
  const box=el('div','s-panel'),line=(name,...nodes)=>{const r=el('div','s-line');r.append(el('span','s-label',name),...nodes);box.append(r)};
  if(t.block){const n=el('div','notice bad');n.append(el('b','','막힌 이유'),el('span','',' '+t.block.reason));box.append(n)}
  if(t.ask){const n=el('div','notice');n.append(el('b','',t.ask.by+' 님의 물음'),el('span','',' '+t.ask.text+' '));if(ownersOf(t).includes(me()))n.append(btn('답하기',()=>answer(t)));box.append(n)}
  for(const d of asks){const b=btn('',()=>openDetail('decisions',d.id),'s-ask');b.append(icon('dec'),el('span','','결정 필요: '+d.title+' ('+md(d.due)+'까지)'));box.append(b)}
  if(can){const seg=el('div','segments');for(const name of Object.keys(colors)){const b=btn(named(name),()=>t.status===name||(name==='차단'?reportBlock(t):change('tasks',id,{status:name},'상태를 ‘'+named(name)+'’(으)로 바꿨습니다.')));b.setAttribute('aria-pressed',String(t.status===name));seg.append(b)}line('상태',seg)}
  line('담당자',el('b','',t.owner||'담당 미정'));line('팀',can?teamPicks(t):el('b','',teamsOfTask(t).filter(Boolean).join(', ')||'없음'));
  const foot=el('div','s-foot');if(can){foot.append(btn('+ 세부 작업',()=>editStep(id)));if(t.status!=='완료')foot.append(...reportRow(t).children)}
  foot.append(btn(sheetMore===id?'접기':'더 보기',()=>moreSheet(sheetMore!==id),'s-more'));box.append(foot);
  [...box.querySelectorAll('button')].forEach((b,i)=>b.dataset.key='p'+i);
  const host=el('div','t-sheet measure');host.append(box);world.append(host);const h=box.offsetHeight||0;host.remove();
  return sheetMade={id,key,node:box,h}}
function editStep(id,s){
  const t=state.tasks.find(t=>t.id===id),last=stepsOf(t).at(-1),next=last?iso(Math.min(day(last.end)+1,day(t.end))):t.start,at=next<t.start?t.start:next;
  const title=field('title','세부 작업 이름',s?.title||''),start=field('start','시작',s?.start||at,'date'),end=field('end','끝',s?.end||at,'date');title.children[0].maxLength=200;title.children[0].autocomplete='off';
  openAsk(s?'세부 작업 고치기':'세부 작업 추가',[title,start,end],'저장',async data=>{
    const value={title:must(data.get('title'),'이름을 적어 주세요.'),start:data.get('start'),end:data.get('end')};
    if(value.end<value.start)throw new Error('끝나는 날은 시작일 이후여야 합니다.');if(value.start<t.start||value.end>t.end)throw new Error('작업 기간('+span(t)+') 안의 날짜를 골라 주세요.');
    await savePlan(id,all=>s?all.map(x=>x.id===s.id?{...x,...value}:x):[...all,{id:crypto.randomUUID(),...value,done:false}]);return s?'세부 작업을 고쳤습니다.':'세부 작업을 추가했습니다.'},
    s&&(async()=>{await savePlan(id,all=>all.filter(x=>x.id!==s.id));return '세부 작업을 삭제했습니다.'}))}
// 두 세부 작업을 잇는다. 거꾸로 이었으면 먼저 하는 일을 앞으로 둔다.
async function joinSteps(id,from,to){
  const all=stepsOf(state.tasks.find(t=>t.id===id));let a=all.find(s=>s.id===from),b=all.find(s=>s.id===to);if(!a||!b||a===b)return;
  if(b.start<a.start&&b.end<=a.start)[a,b]=[b,a];
  if(b.after?.includes(a.id))return toast('이미 이어져 있습니다.');
  try{await savePlan(id,list=>list.map(s=>s.id===b.id?{...s,after:[...(s.after||[]),a.id]}:s));toast('‘'+a.title+'’ 다음에 ‘'+b.title+'’을(를) 이었습니다.')}catch(e){toast(e.message)}}
async function cutSteps(id,a,b){if(!await sure('‘'+a.title+'’과(와) ‘'+b.title+'’의 연결을 지울까요?'))return;try{await savePlan(id,list=>list.map(s=>s.id===b.id?{...s,after:(s.after||[]).filter(x=>x!==a.id)}:s));toast('연결을 지웠습니다.')}catch(e){toast(e.message)}}
function endTie(){tie?.stop?.();tie=null;world.querySelector('.t-sheet')?.classList.remove('tying');for(const n of world.querySelectorAll('.s-row.aim,.s-row.from'))n.classList.remove('aim','from');world.querySelector('.s-draft')?.setAttribute('d','')}
function drawSheet(box,c,X,inner){
  const id=c.t.id,g=c.grow,mix=(a,b)=>a+(b-a)*g,can=may(state.tasks.find(t=>t.id===id)),ready=g>.99,left=c.x1-7,sheet=el('div','t-sheet'+(ready?' ready':'')+(tie?' tying':'')),head=4+FLAT.text+FLAT.bar+7+5*g,pitch=mix(FLAT.step*(.55+.45*c.open),FLAT.row),spots=new Map();
  sheet.style.cssText=`left:${left}px;top:${c.y-4}px;width:${c.fr-left}px;height:${FLAT.text+FLAT.bar+10+(c.deep+8)*c.open}px`;
  const svg=svgEl('svg',{class:'s-lines','aria-hidden':'true'}),draft=svgEl('path',{class:'s-draft'});sheet.append(svg);
  c.steps.forEach((s,i)=>{
    const k=stepLook(s),x=X(day(s.start)+.08)-left,w=Math.max(8,X(day(s.end)+.78)-left-x),late=k.cls==='st-late'&&c.tail-left-x-w>3,far=late?c.tail-left:x+w,y=head+i*pitch,at=mix(4,21),q=c.names[i],row=el('div','s-row t-step '+k.cls),bar=el('i'),name=g>.5?btn('',()=>tie?pick(s.id):can&&editStep(id,state.tasks.find(t=>t.id===id).steps.find(x=>x.id===s.id)),'s-name'):el('span','s-name');
    row.dataset.step=s.id;row.style.cssText=`top:${y}px;height:${pitch}px;opacity:${inner}`;bar.style.cssText=`left:${x}px;top:${at}px;width:${w}px`;spots.set(s.id,{a:x,b:far,y:y+at+4,late:k.cls==='st-late'});
    if(g>.5&&can){const tick=el('input','s-tick');tick.type='checkbox';tick.checked=s.done;tick.dataset.key='t'+s.id;tick.setAttribute('aria-label',s.title+' 완료');tick.style.cssText=`left:${q.x-left}px;top:${mix(0,1)}px`;tick.onchange=()=>savePlan(id,all=>all.map(x=>x.id===s.id?{...x,done:tick.checked}:x)).then(()=>toast(tick.checked?'세부 작업을 완료했습니다.':'다시 진행 중으로 바꿨습니다.'),e=>toast(e.message));row.append(tick);name.textContent=s.title;name.style.paddingLeft='19px';name.dataset.key='n'+s.id}
    else name.append(marked('span','',k.icon,g>.5?s.title:shortName(s.title)));
    name.style.left=q.x-left+'px';name.style.top=mix(0,1)+'px';name.style.width=q.w+'px';name.title=`${s.title} (${k.label}, ${span(s)})`;row.append(bar,name);
    if(late){const over=el('em');over.style.cssText=`left:${x+w-2}px;top:${at}px;width:${far-x-w+2}px`;row.append(over)}
    if(ready&&can&&c.steps.length>1){const b=btn('',()=>{},'s-tie');b.style.cssText=`left:${far-3}px;top:${at-4}px`;b.dataset.key='h'+s.id;b.title='끌어서 다음 세부 작업에 놓으면 이어집니다';b.setAttribute('aria-label',s.title+' 다음에 할 세부 작업 잇기');
      b.onclick=e=>{if(e.detail&&b.moved)return;if(tie)return endTie();tie={from:s.id};sheet.classList.add('tying');row.classList.add('from');toast('이어서 할 세부 작업을 누르세요. 그만두려면 Esc를 누르세요.')};b.onpointerdown=e=>pull_(e,b,s.id,row);row.append(b)}
    row.onclick=e=>{if(tie&&!e.target.closest('.s-tie,.s-name')){pick(s.id)}};sheet.append(row)});
  const pick=to=>{const from=tie?.from;endTie();if(from&&from!==to)joinSteps(id,from,to)};
  // 손잡이를 끌면 선이 따라오고, 놓은 줄의 세부 작업과 이어진다.
  const pull_=(e,b,from,row)=>{if(e.button)return;e.stopPropagation();endTie();b.moved=false;const sx=e.clientX,sy=e.clientY,o=spots.get(from),hit=e=>{const r=sheet.getBoundingClientRect(),i=Math.floor((e.clientY-r.top-head)/pitch);return e.clientX>r.left&&e.clientX<r.right?c.steps[i]?.id:null};
    const move=e=>{if(!b.moved&&Math.hypot(e.clientX-sx,e.clientY-sy)<5)return;if(!b.moved){b.moved=true;tie={from,stop};sheet.classList.add('tying');row.classList.add('from')}const r=sheet.getBoundingClientRect(),to=hit(e);draft.setAttribute('d',`M${o.b} ${o.y}L${e.clientX-r.left} ${e.clientY-r.top}`);for(const n of sheet.querySelectorAll('.s-row'))n.classList.toggle('aim',n.dataset.step===to&&to!==from)},
    up=e=>{if(!b.moved)return stop();const to=hit(e);endTie();if(to&&to!==from)joinSteps(id,from,to);setTimeout(()=>b.moved=false)},stop=()=>{globalThis.removeEventListener('pointermove',move);globalThis.removeEventListener('pointerup',up);globalThis.removeEventListener('pointercancel',stop)};
    globalThis.addEventListener('pointermove',move);globalThis.addEventListener('pointerup',up);globalThis.addEventListener('pointercancel',stop)};
  // 세부 작업 사이의 선: 앞 막대의 끝에서 나와 다음 막대의 머리로 들어간다.
  if(g>.5)for(const s of c.steps)for(const from of s.after||[]){const a=spots.get(from),b=spots.get(s.id),first=c.steps.find(x=>x.id===from);if(!a||!b)continue;
    const down=b.y>a.y?1:-1,gate=b.a-9,turn=a.b+9,lane=down>0?b.y-26:b.y+10,dots=gate>=a.b+3?[[a.b,a.y],[gate,a.y],[gate,b.y],[b.a,b.y]]:[[a.b,a.y],[turn,a.y],[turn,lane],[gate,lane],[gate,b.y],[b.a,b.y]],d=curve(railCurve(dots)),held=a.late&&!s.done,stop=held&&el('span','dep-stop short'),n=svgEl('g',{class:'s-link'+(held?' bad':'')});
    n.append(svgEl('path',{class:'s-wire',d}));if(can){const hot=svgEl('path',{class:'s-hot',d,tabindex:0,role:'button','aria-label':first.title+' 다음에 '+s.title+', 연결 지우기'}),tip=svgEl('title',{}),cut=()=>cutSteps(id,first,s);tip.textContent='누르면 연결을 지웁니다';hot.append(tip);hot.onclick=cut;hot.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();cut()}};n.append(hot)}svg.append(n);if(stop){stop.style.cssText=dots.length>4?`left:${(turn+gate)/2}px;top:${lane}px`:`left:${gate}px;top:${(a.y+b.y)/2}px`;stop.style.opacity=g*2-1;sheet.append(stop)}}
  svg.style.opacity=Math.max(0,g*2-1);svg.append(draft);
  const panel=sheetPanel(id).node;panel.style.cssText=`top:${head+c.steps.length*pitch+4}px;opacity:${Math.max(0,g*2-1)}`;sheet.append(panel);box.append(sheet)}
globalThis.addEventListener?.('keydown',e=>{if(e.key==='Escape'&&tie){e.stopImmediatePropagation();endTie()}},true);
{let wide=null;globalThis.addEventListener?.('resize',()=>{const now=flat();if(wide!==null&&now!==wide&&detail&&state){renderDetail();draw()}wide=now})}
const inboxBefore=setInbox;setInbox=function(data){inboxBefore(data);if(!state||currentView()!=='dashboard')return;const old=ideaKey;ideas();if(old!==ideaKey){if(detail?.id?.startsWith('idea:'))renderDetail();draw()}};
const editorBefore=openEditor;openEditor=function(kind,id){editorBefore(kind,id);if(kind!=='decisions'||!state)return;const item=state.decisions.find(d=>d.id===id),now=item?item.task:detail?.kind==='tasks'&&state.tasks.some(t=>t.id===detail.id)?detail.id:'';$('fields').children[0].after(field('task','어느 작업의 결정인가요? (그 작업에 물음표가 뜹니다)',now||'','select',[['','정하지 않음'],...state.tasks.map(t=>[t.id,t.title])]))};
// ── 다크모드(12-31 23:15 사용자). 고른 모드는 이 브라우저에 기억한다.
{const KEY='pm-system-look',b=$('look'),set=v=>{document.documentElement.dataset.look=v;const name=v==='dark'?'밝은 화면으로 바꾸기':'어두운 화면으로 바꾸기';b.title=name;b.setAttribute('aria-label',name)};set(document.documentElement.dataset.look==='dark'?'dark':'light');b.onclick=()=>{const next=document.documentElement.dataset.look==='dark'?'light':'dark';set(next);try{localStorage.setItem(KEY,next)}catch(_){}};
// 로그인 화면에는 머리줄이 없으므로 버튼만 오른쪽 위에 띄운다.
const head=document.querySelector('header'),home=b.parentNode,place=()=>{const loose=head.classList.contains('hidden');if(loose===b.classList.contains('loose'))return;b.classList.toggle('loose',loose);if(loose)document.body.append(b);else home.append(b)};place();new MutationObserver(place).observe(head,{attributes:true,attributeFilter:['class']})}
if(cloudMode)startCloud();else route();
// ── 타임라인에서 바로 만들고 잇고 옮기기(1-2 18:35 사용자). 마우스를 쓰는 가로 타임라인에서만 쓴다.
//  · Ctrl: 커서가 있는 날의 칸이 옅은 주황으로 칠해지고(1-2 18:46 사용자), 누른 날부터 다음에 누른 날까지 막대가 생긴 뒤 이름을 적는다.
//  · Ctrl로 작업 둘을 누르면 이어지고, 이미 이어진 둘이면 끊는다. Ctrl+Shift로 끌면 옮긴다. Ctrl로 누른 작업은 백스페이스로 지운다. Ctrl+Z는 되돌린다.
const quick={on:false,x:0,y:0,inside:false,make:null,from:null,pick:null,move:null,layer:null,timer:0},MAC=/Mac/.test(globalThis.navigator?.platform||''),ctrlOf=e=>MAC?e.metaKey:e.ctrlKey;
const quickReady=()=>flat()&&currentView()==='dashboard'&&!!state&&!!plan?.flat&&!focus&&!held&&!document.querySelector('dialog[open]');
const quickSpot=()=>{const r=viewport.getBoundingClientRect();return [quick.x-r.left-viewport.clientLeft+viewport.scrollLeft,quick.y-r.top-viewport.clientTop+viewport.scrollTop]};
const quickDay=()=>Math.floor(quickSpot()[0]/scale+origin);
const quickTask=node=>{const n=node?.closest?.('.t-task');if(n)return marks.find(m=>m.node===n)?.ids[0];
  // 막대 위의 물음표나 빗금을 눌러도 그 작업으로 본다.
  const [x,y]=quickSpot();return [...plan.tasks.values()].find(c=>x>c.x1-4&&x<c.tail+4&&y>c.barY-4&&y<c.barY+FLAT.bar+4)?.t.id};
function quickStop(){const was=quick.make||quick.from||quick.move||quick.pick;quick.make=quick.from=quick.move=quick.pick=null;quickShow();return !!was}
function quickShow(){
  const {make,move,from}=quick,live=quickReady();if(!live)quick.make=quick.from=quick.move=quick.pick=null;
  const busyNow=live&&(quick.make||quick.move||quick.on);viewport.classList?.toggle('q-on',!!(live&&quick.on));
  for(const m of marks)if(m.node.classList?.contains('t-task')){m.node.classList.toggle('q-from',live&&(m.ids[0]===quick.from||m.ids[0]===quick.pick));m.node.classList.toggle('q-moving',live&&m.ids[0]===quick.move?.id&&quick.move.on)}
  if(!busyNow){quick.layer?.remove();quick.layer=null;clearInterval(quick.timer);quick.timer=0;return}
  if(!quick.layer){quick.layer=el('div','q-layer');quick.layer.append(el('div','q-line'),el('div','q-day'),el('div','q-bar'),el('div','q-tie'));viewport.append(quick.layer)}
  const [line,day_,bar,tie_]=quick.layer.children,X=d=>(d-origin)*scale,[x,y]=quickSpot(),put=(n,on,css)=>{n.hidden=!on;if(on)n.style.cssText=css};
  // 막대는 커서가 있는 날의 칸 끝까지 찬다.
  if(make&&!make.input)make.end=Math.max(make.start,quickDay());
  const a=make?make.start:move?.on?move.start:0,b=make?make.end:move?.on?move.start+move.days:0,box=make||move?.on,at=move?.on?a:make?b:quickDay(),top=make?make.y:move?y-move.grab:0;
  put(line,!from&&(box||quick.inside),`left:${X(at)}px;top:${viewport.scrollTop}px;width:${scale}px;height:${viewport.clientHeight}px`);
  const half=box?66:24;put(day_,!line.hidden,`left:${Math.max(viewport.scrollLeft+half,Math.min(viewport.scrollLeft+viewport.clientWidth-half,X(at+.5)))}px;top:${viewport.scrollTop+7}px`);day_.textContent=box?md(iso(a))+' ~ '+md(iso(b))+' · '+(b-a+1)+'일':md(iso(at));
  put(bar,!!box,`left:${X(a+.08)}px;top:${top-FLAT.bar/2}px;width:${Math.max(5,X(b+.78)-X(a+.08))}px`);
  const c=from&&plan.tasks.get(from);if(c){const x0=c.tail,y0=c.barY+FLAT.bar/2;put(tie_,quick.inside,`left:${x0}px;top:${y0-1}px;width:${Math.hypot(x-x0,y-y0)}px;transform:rotate(${Math.atan2(y-y0,x-x0)}rad)`)}else tie_.hidden=true;
  if(make?.input){make.input.style.left=Math.max(viewport.scrollLeft+8,Math.min(viewport.scrollLeft+viewport.clientWidth-250,X(a+.08)))+'px';make.input.style.top=make.y-FLAT.bar/2-36+'px'}
  // 화면 끝에 커서를 두면 그쪽으로 넘어간다.
  const r=viewport.getBoundingClientRect(),edge=box&&!make?.input&&(quick.x>r.right-34?1:quick.x<r.left+34?-1:0);
  if(edge&&!quick.timer)quick.timer=setInterval(()=>{const old=viewport.scrollLeft;viewport.scrollLeft+=edge*9;if(viewport.scrollLeft!==old){quickAim();quickShow()}},30);else if(!edge&&quick.timer){clearInterval(quick.timer);quick.timer=0}
}
// 옮기는 작업이 갈 수 있는 가장 이른 날: 앞 작업이 끝나는 날(늦어지고 있으면 끝날 것으로 보이는 다음 날)
function quickFloor(t){const f=forecast(state);return Math.max(-Infinity,...predsOf(t).map(id=>{const p=state.tasks.find(x=>x.id===id),end=day(p.end),till=f.get(id).end;return t.status==='예정'&&till>end?till+1:end}))}
function quickAim(){const m=quick.move;if(!m?.on)return;const want=m.from+Math.round((quickSpot()[0]-m.x)/scale);m.start=Math.max(want,m.floor);m.stopped=want<m.floor}
// 놓은 높이에 가까운 줄을 기억해 둔다. 그 줄이 차 있으면 가까운 자리를 자동으로 찾는다.
function quickRow(id,y){
  const memo=laneMemo.get(plan.where),old=memo&&new Map(memo),where=plan.where,lanes=plan.lanes,tops=plan.tops;if(!memo)return ()=>{};
  let row=tops.findIndex((t,i)=>i<lanes&&y<tops[i+1]);if(y<tops[0]-4){for(const [k,v] of memo)memo.set(k,v+1);row=0}else if(row<0)row=lanes;memo.set(id,row);
  return ()=>{laneMemo.set(where,old);if(plan){plan.sign='';shapesFor=''}}}
function quickName(){
  const m=quick.make,input=el('input','q-name');input.placeholder='작업 이름을 적고 Enter';input.maxLength=200;input.autocomplete='off';input.setAttribute('aria-label','새 작업 이름');m.input=input;quickShow();quick.layer.append(input);quickShow();input.focus({preventScroll:true});
  const done=async()=>{if(m.saving||quick.make!==m)return;const title=input.value.trim();if(!title){quickStop();return toast('이름이 없어 작업을 만들지 않았습니다.')}
    m.saving=true;const id=crypto.randomUUID(),next=structuredClone(state),lanes=quickRow(id,m.y);next.tasks.push({id,title,owner:role()==='owner'?'':me(),status:'예정',start:iso(m.start),end:iso(m.end),predecessor:'',also:[],size:'',goal:'',note:''});
    try{await save(next);undoLog.at(-1).lanes=lanes;if(quick.make===m)quickStop();quickSeen(id);toast('‘'+title+'’을(를) 만들었습니다. Ctrl+Z를 누르면 되돌립니다.')}catch(e){lanes();m.saving=false;toast(e.message);input.focus()}};
  input.onkeydown=e=>{e.stopPropagation();if(e.isComposing)return;if(e.key==='Enter'){e.preventDefault();done()}else if(e.key==='Escape'){e.preventDefault();quickStop()}};input.onblur=()=>{if(quick.make===m&&document.hasFocus())done()}}
// 방금 만들거나 옮긴 작업이 화면 밖에 놓였으면 보이게 한다.
function quickSeen(id){const c=plan?.tasks.get(id);if(!c)return;const top=c.y-FLAT.axis-10,low=c.barY+30-viewport.clientHeight;if(viewport.scrollTop>top)viewport.scrollTop=top;else if(viewport.scrollTop<low)viewport.scrollTop=low}
async function quickLink(one,two){
  let a=state.tasks.find(t=>t.id===one),b=state.tasks.find(t=>t.id===two);if(!a||!b)return toast('제안은 먼저 추가한 뒤에 이을 수 있습니다.');
  if(predsOf(a).includes(b.id)||!predsOf(b).includes(a.id)&&a.end>b.start&&b.end<=a.start)[a,b]=[b,a];
  const cut=predsOf(b).includes(a.id);if(!cut&&b.start<a.end)return toast('‘'+b.title+'’이(가) ‘'+a.title+'’이(가) 끝나기 전에 시작해서 이을 수 없습니다. 먼저 날짜를 옮겨 주세요.');
  const list=cut?predsOf(b).filter(x=>x!==a.id):[...predsOf(b),a.id];
  try{await patch('tasks',b.id,{predecessor:list[0]||'',also:list.slice(1)});toast(cut?'‘'+a.title+'’과(와) ‘'+b.title+'’의 연결을 끊었습니다.':'‘'+a.title+'’ 다음에 ‘'+b.title+'’을(를) 이었습니다.')}catch(e){toast(e.message)}}
// Ctrl로 누른 작업을 지운다(1-2 18:54 사용자). 묻지 않고 지우는 대신 Ctrl+Z로 되돌릴 수 있다.
async function quickDelete(id){
  const t=state.tasks.find(t=>t.id===id);if(!t)return toast('제안은 여기에서 지울 수 없습니다. 작업 아래의 단추를 써 주세요.');
  const next=structuredClone(state);next.tasks=next.tasks.filter(x=>x.id!==id);for(const x of next.tasks){if(x.predecessor===id)x.predecessor='';if(x.also)x.also=x.also.filter(p=>p!==id)}
  quick.from=quick.pick=null;try{await save(next);toast('‘'+t.title+'’을(를) 지웠습니다. Ctrl+Z를 누르면 되돌립니다.')}catch(e){toast(e.message)}}
async function quickMove(m,y){
  const t=state.tasks.find(t=>t.id===m.id);if(!t)return;const by=m.start-day(t.start),shown=m.start!==m.from,lanes=quickRow(m.id,y),next=structuredClone(state),it=next.tasks.find(x=>x.id===m.id);
  if(!shown){const row=plan.tasks.get(m.id)?.lane;plan.sign='';shapesFor='';draw();if(plan.tasks.get(m.id)?.lane!==row)keepUndo(null,null,{lanes});if(m.stopped)toast('앞 작업이 끝나야 해서 더 앞으로는 옮길 수 없습니다.');return}
  const gaps=gapsOf(next);slide(it,by);if(it.doneAt)it.doneAt=iso(Math.min(today(),day(it.doneAt)+by));const moved=pushAfter(next,[m.id],gaps);
  try{await save(next);undoLog.at(-1).lanes=lanes;quickSeen(m.id);toast('‘'+t.title+'’을(를) '+span(it)+'(으)로 옮겼습니다.'+(moved.length?' 이어진 일 '+moved.length+'개도 함께 옮겼습니다.':'')+(m.stopped?' 앞 작업이 끝나야 해서 더 앞으로는 옮길 수 없습니다.':''))}catch(e){lanes();draw();toast(e.message)}}
viewport.addEventListener('pointerdown',e=>{
  if(e.button!==0||e.pointerType!=='mouse'||!quickReady()||e.target.closest('.q-name'))return;const ctrl=ctrlOf(e);if(!ctrl&&!quick.make)return;e.stopImmediatePropagation();
  if(quick.make?.input)return;e.preventDefault();quick.x=e.clientX;quick.y=e.clientY;quick.inside=true;quick.on=ctrl;const id=quickTask(e.target),[x,y]=quickSpot();
  if(ctrl&&e.shiftKey){const c=id&&plan.tasks.get(id),t=state.tasks.find(t=>t.id===id);if(c&&t){quick.from=null;quick.move={id,x,y,grab:y-c.barY-FLAT.bar/2,from:c.s,start:c.s,days:c.e-c.s,floor:quickFloor(t),on:false}}return}
  if(!quick.make&&!id&&!quick.from){quick.make={start:quickDay(),end:quickDay(),y,px:e.clientX,fresh:true};quickShow()}},{capture:true});
viewport.addEventListener('click',e=>{
  if(quick.swallow){quick.swallow=false;e.stopImmediatePropagation();e.preventDefault();return}
  if(!quickReady()||e.target.closest('.q-name'))return;const ctrl=ctrlOf(e),m=quick.make;if(quick.pick&&!ctrl){quick.pick=null;quickShow()}if(!ctrl&&!m||e.detail===0)return;e.stopImmediatePropagation();e.preventDefault();
  if(m?.input)return;if(m){if(m.fresh&&Math.abs(e.clientX-m.px)<6){m.fresh=false;return}quickShow();return quickName()}
  if(e.shiftKey)return;const id=quickTask(e.target);if(!id){quick.from=quick.pick=null;return quickShow()}if(!quick.from){quick.from=quick.pick=id;return quickShow()}const from=quick.from;quick.from=quick.pick=null;if(from===id)return quickShow();quickShow();quickLink(from,id)},{capture:true});
globalThis.addEventListener?.('pointermove',e=>{
  quick.x=e.clientX;quick.y=e.clientY;quick.inside=!!e.target?.closest?.('#viewport');if(!quick.on&&!quick.make&&!quick.move&&!ctrlOf(e))return;if(!quick.make?.input)quick.on=ctrlOf(e);if(!quick.on)quick.from=null;
  const m=quick.move;if(m){const [x,y]=quickSpot();if(!m.on&&Math.hypot(x-m.x,y-m.y)>4)m.on=true;quickAim()}quickShow()});
globalThis.addEventListener?.('pointerup',()=>{const m=quick.move;if(!m)return;const y=quickSpot()[1];quickAim();quick.move=null;quick.swallow=true;setTimeout(()=>quick.swallow=false);quickShow();if(m.on)quickMove(m,y)});
viewport.addEventListener('scroll',()=>{if(quick.layer)quickShow()});
globalThis.addEventListener?.('blur',()=>{quick.on=false;quick.from=quick.move=null;quickShow()});
globalThis.addEventListener?.('keydown',e=>{
  const typing=e.target?.closest?.('input,textarea,select,[contenteditable]')&&e.target.type!=='checkbox';
  if(e.key==='Escape'&&quickStop()){e.stopImmediatePropagation();return}
  if(e.key===(MAC?'Meta':'Control')&&!quick.on&&!typing){quick.on=true;quickShow()}
  if((e.key==='Backspace'||e.key==='Delete')&&quick.pick&&!quick.make&&!typing&&quickReady()){e.preventDefault();if(!e.repeat)quickDelete(quick.pick)}
  if(ctrlOf(e)&&!e.shiftKey&&!e.altKey&&e.code==='KeyZ'&&!typing&&state&&projectId&&!document.querySelector('dialog[open]')){e.preventDefault();if(!e.repeat)undo()}},true);
globalThis.addEventListener?.('keyup',e=>{if(e.key===(MAC?'Meta':'Control')){quick.on=false;quick.from=null;quickShow()}},true);
// 보기 좋게 정리(1-2 18:50 사용자): 날짜와 기간은 그대로 두고, 기억해 둔 줄을 지워 선이 짧고 덜 엇갈리는 자리를 처음부터 다시 찾는다.
function tidyUp(){
  if(!state||!flat()||!plan?.flat||focus)return;if(held)holdLinks(null);const where=plan.where,old=laneMemo.get(where),rows=()=>[...plan.tasks.values()].map(c=>c.t.id+c.lane).join(),was=rows(),spots=new Map([...plan.tasks.values()].map(c=>[c.t.id,c.barY])),again=()=>{plan.sign='';shapesFor=''};
  laneMemo.delete(where);again();draw();if(rows()===was)return toast('이미 가장 보기 좋은 자리에 있습니다.');
  keepUndo(null,null,{lanes:()=>{laneMemo.set(where,old);if(plan)again()}});
  if(!calm())for(const m of marks){const c=m.node.classList?.contains('t-task')&&plan.tasks.get(m.ids[0]),by=c?spots.get(m.ids[0])-c.barY:0;if(by)m.node.animate([{transform:`translateY(${by}px)`},{transform:'none'}],{duration:320,easing:'ease-out'})}
  toast('날짜는 그대로 두고 작업의 자리를 정리했습니다.')}
$('tidyUp').onclick=tidyUp;
