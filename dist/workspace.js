import {setChoices} from './game-menu.js';
import {present,dismiss,keep,retire,place} from './motion.js';
import {say,t,language,stormText} from './i18n.js';
import {prefs,savePrefs,clampWidth} from './preferences.js';
import {setAgency,canReview,currentBulletin,modelGrade} from './agency.js';
import {trackLabel} from './storm-identifiers.js';
import {systemName,toKnots} from './simulation.js?v=eye-42';
import {createDesk} from './desk.js';
import {dragSheet} from './interaction.js';

const $=id=>document.getElementById(id);
const root=document.documentElement, shell=$('map').closest('main');
const put=(node,text)=>{if(node.textContent!==text)node.textContent=text};
const icon=path=>'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="'+path+'"/></svg>';
const cross=icon('M6 6l12 12M18 6 6 18');
const side=icon('M5 4h14q3 0 3 3v10q0 3-3 3H5q-3 0-3-3V7q0-3 3-3ZM9 4v16M5 8h1m-1 4h1');
const note=icon('M14 3H6q-2 0-2 2v14q0 2 2 2h12q2 0 2-2V9Zm0 0v6h6M8 12h8M8 16h5');
const motion=icon('M3 8h8a3 3 0 1 0-3-3M2 12h16a3 3 0 1 0-3-3M3 16h11a3 3 0 1 1-3 3');
const time=icon('M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM10 9v6M14 9v6');
const globe=icon('M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM12 2q-9 10 0 20 9-10 0-20ZM3 9h18M3 15h18');
const toggle=(key,glyph,style)=>'<label class="choice-row"><i class="badge '+style+'">'+glyph+'</i><span id="caption-'+key+'"></span><input type="checkbox" role="switch" id="pref-'+key+'"></label>';
document.body.insertAdjacentHTML('beforeend',`
  <dialog id="preferences" class="task-sheet" aria-labelledby="preferences-title">
    <header><h2 id="preferences-title"></h2><button class="dismiss" autofocus>${cross}</button></header>
    <div class="task-content">
      <div class="inset-group">
        <label class="choice-row"><i class="badge indigo">${globe}</i><span id="language-caption"></span>
        <button id="pref-language" type="button" aria-labelledby="language-caption"></button></label>
        ${toggle('split',side,'blue')}
      </div>
      <h3 id="simulation-caption"></h3>
      <div class="inset-group">
        ${toggle('agency',note,'orange')}
        ${toggle('hold',time,'violet')}
      </div>
      <p id="agency-detail"></p>
      <h3 id="map-caption"></h3>
      <div class="inset-group">
        ${toggle('info',$('info-toggle').querySelector('svg').outerHTML,'teal')}
        ${toggle('particles',motion,'blue')}
        ${toggle('lightning',icon('M14 2 4 14h7l-1 8 10-13h-7z'),'orange')}
      </div>
      <a id="prefs-about" target="_blank" rel="noopener"></a>
    </div>
  </dialog>
  <dialog id="bulletin" class="task-sheet" aria-labelledby="bulletin-title">
    <header><h2 id="bulletin-title"></h2><button class="dismiss" autofocus>${cross}</button></header>
    <div class="task-content"></div>
  </dialog>`);

let game,fly,known=new Set();
const settings=$('preferences');
function setBlocked(){
  const open=settings.open||$('bulletin').open;
  root.toggleAttribute('data-sheet',open);
  if(game){game.previousTime=null;game.invalidate()}
}
function show(el,source=$('review-storm')){
  game?.menu?.close();game?.layerMenu?.close();
  present(el,source);setBlocked();
  el.querySelector('.task-content').scrollTop=0;
}
for(const el of [settings,$('bulletin')]){
  el.querySelector('.dismiss').onclick=()=>dismiss(el);
  el.onclose=setBlocked;
  dragSheet(el,el.querySelector('header'),()=>dismiss(el));
}
const desk=createDesk($('bulletin'),show);
function openSettings(event){
  if(document.querySelector('dialog[open]:not(#home)')||$('home').inert)return;
  localize();
  show(settings,event?.currentTarget||($('home').open?$('home-settings'):$('open-settings')));
}
for(const id of ['open-settings','start-preferences'])$(id).onclick=openSettings;
document.addEventListener('keydown',e=>{
  if((e.metaKey||e.ctrlKey)&&e.key===','&&!e.repeat&&!e.isComposing){
    e.preventDefault();openSettings();
  }
});
$('pref-language').onchange=e=>{
  if(e.target.value!==language)$('language-toggle').click();
};
function localize(){
  const label=say('设置','Settings');
  for(const id of ['open-settings','start-preferences']){
    $(id).title=label;$(id).setAttribute('aria-label',label);
  }
  put($('preferences-title'),label);
  for(const el of document.querySelectorAll('.task-sheet .dismiss'))el.setAttribute('aria-label',say('关闭','Close'));
  put($('language-caption'),say('语言','Language'));
  put($('caption-split'),say('分栏视图','Split view'));
  put($('simulation-caption'),say('模拟','Simulation'));
  put($('caption-agency'),say('气象厅模式','Weather agency'));
  put($('caption-hold'),say('发现新气旋时暂停','Pause on detection'));
  put($('agency-detail'),say('手动定级，达到热带风暴级时自动按洋区命名。定级不改变模拟风速和气压。','Grade storms yourself. At 34 kt they get the next regional name. Grades don’t change simulated wind or pressure.'));
  put($('map-caption'),say('地图','Map'));
  put($('caption-info'),say('气旋信息与风圈','Storm labels and wind radii'));
  put($('caption-lightning'),say('云内闪电','In-cloud lightning'));
  put($('caption-particles'),say('风场粒子','Wind particles'));
  put($('prefs-about'),say('关于 Circling','About Circling')+' · 1.0.23');
  $('prefs-about').href='./credits.html?lang='+language;
  setChoices($('pref-language'),[['en','English'],['zh','简体中文']],language);
  for(const key of ['split','agency','hold','particles','info','lightning'])$('pref-'+key).checked=prefs[key];
  if(game)$('pref-info').checked=!game.clouds.hideInfo;
  localizeSidebar();
}
for(const key of ['split','agency','hold','particles','info','lightning']){
  $('pref-'+key).onchange=e=>{
    const value=e.currentTarget.checked;
    savePrefs({[key]:value});
    if(key==='split'||key==='agency')layout(!$('home').open);
    if(!game)return;
    if(key==='hold')known=new Set(game.sim.systems.filter(canReview).map(s=>s.id));
    if(key==='agency')setAgency(game.sim,value);
    if(key==='info'&&game.clouds.hideInfo===value)$('info-toggle').click();
    game.updateUI();
    game.invalidate();
  };
}
$('info-toggle').addEventListener('click',e=>{
  if(game&&e.isTrusted)queueMicrotask(()=>savePrefs({info:!game.clouds.hideInfo}));
});

// Only the controls move into the sidebar. The full-size canvas runs under
// its material, so neither resizing nor opening a sheet forks the simulation.
const wide=matchMedia('(min-width:900px) and (min-height:520px)');
const sidebar=document.createElement('aside');
sidebar.id='navigator';
sidebar.hidden=true;
sidebar.innerHTML=`
 <header><div><h2></h2></div></header>
 <div class="side-contents">
   <section id="watch">
     <h3><span></span><output></output></h3>
     <div id="watch-list"></div>
     <p id="watch-empty"></p>
   </section>
   <section id="side-layers"><h3></h3></section>
 </div>
 <div id="divider" role="separator" aria-orientation="vertical" aria-controls="navigator" tabindex="0"
    aria-valuemin="252" aria-valuemax="380"></div>`;
shell.prepend(sidebar);
const compact=document.createElement('aside');
compact.id='watch-strip';compact.className='surface';compact.hidden=true;
shell.append(compact);
const divider=$('divider'),watch=$('watch'),list=$('watch-list');
const spots=['open-home','open-settings','find','products'].map(id=>{
  const el=$(id),spot=document.createComment(id);el.before(spot);return {el,spot};
});
const resizeSide=w=>{
  const val=clampWidth(w);
  root.style.setProperty('--rail-width',val+'px');
  divider.setAttribute('aria-valuenow',val);
  return val;
};
let splitter=null;
divider.onpointerdown=e=>{
  if(e.button!==0||!e.isPrimary)return;
  divider.setPointerCapture(e.pointerId);
  splitter={id:e.pointerId,x:e.clientX,width:prefs.width};
};
divider.onpointermove=e=>{
  if(e.pointerId===splitter?.id)resizeSide(splitter.width+e.clientX-splitter.x);
};
divider.onlostpointercapture=()=>{
  if(splitter)savePrefs({width:Number(divider.getAttribute('aria-valuenow'))});
  splitter=null;
};
divider.ondblclick=()=>savePrefs({width:resizeSide(292)});
divider.onkeydown=e=>{
  if(!['ArrowLeft','ArrowRight','Enter','Home','End'].includes(e.key))return;
  e.preventDefault();e.stopPropagation();
  const value={Enter:292,Home:252,End:380}[e.key]??prefs.width+(e.key==='ArrowRight'?8:-8);
  savePrefs({width:resizeSide(value)});
};
function layout(animate=false){
  const pinned=prefs.split&&wide.matches;
  const strip=!pinned&&(prefs.split||prefs.agency);
  const current=!sidebar.hidden?sidebar:!compact.hidden?compact:null;
  const next=pinned?sidebar:strip?compact:null;
  if(current){
    if(animate&&current!==next){
      retire(current,()=>layout());
      return;
    }
    keep(current);
  }
  root.toggleAttribute('data-sidebar',pinned);
  sidebar.hidden=!pinned;
  root.toggleAttribute('data-watch',strip);
  compact.hidden=!strip;
  if(!pinned){
    for(const {el,spot} of spots)if(sidebar.contains(el))spot.after(el);
  }else if(!sidebar.contains($('products'))){
    const header=sidebar.querySelector('header'),bar=header.firstElementChild;
    bar.prepend($('open-home'));bar.append($('open-settings'));
    header.append($('find'));
    $('side-layers').append($('products'));
  }
  if(pinned)sidebar.querySelector('.side-contents').append(watch);
  else compact.append(watch);
  resizeSide(prefs.width);
  // Crossing the split threshold reparents the trigger after window.resize.
  // The dialog itself can stay 512px wide, so its observer won't fire.
  if($('search').open)place($('search'));
  if(game){game.layerMenu.close();game.invalidate()}
  localizeSidebar();
}
function localizeSidebar(){
  const title=prefs.agency?say('气象厅','Weather agency'):say('气旋追踪','Cyclones');
  put(sidebar.querySelector('h2'),title);
  sidebar.ariaLabel=compact.ariaLabel=title;
  put(watch.querySelector('h3 span'),prefs.agency?say('气象厅','Agency'):say('活跃气旋','Active storms'));
  put($('watch-empty'),prefs.agency?say('等待侦测气旋','Watching for cyclones'):say('暂无活跃气旋','No active storms'));
  put(sidebar.querySelector('#side-layers h3'),say('地图图层','Map layers'));
  divider.ariaLabel=say('调整分栏宽度','Resize sidebar');
  put($('find').querySelector('span'),sidebar.hidden?say('搜索','Search'):say('搜索气旋或地点','Storm or place'));
}
wide.addEventListener('change',()=>layout());

const rows=new Map();
function newRow(id){
  const el=document.createElement('button');
  el.type='button';
  el.className='watch-row';
  el.innerHTML='<span class="cyclone-icon"><svg viewBox="0 0 24 24" aria-hidden="true"><use href="#vortex-path"/></svg></span><span><strong></strong><small></small></span><span class="reading"><b></b> kt</span>';
  el.onclick=()=>{
    const raw=game.sim.systems.find(s=>s.id===id&&canReview(s));
    if(!raw)return;
    const point=game.clouds.displayed(raw);
    game.inspectSystem(id,el);
    fly(point.lon,point.lat,30);
  };
  list.append(el);
  const row={el,title:el.querySelector('strong'),grade:el.querySelector('small'),wind:el.querySelector('b')};
  rows.set(id,row);
  return row;
}
function updateWatch(active){
  const seen=new Set();
  put(watch.querySelector('output'),String(active.length));
  $('watch-empty').hidden=!!active.length;
  let pending=0;
  for(const s of active){
    seen.add(s.id);
    const r=rows.get(s.id)||newRow(s.id);
    const issue=currentBulletin(s), review=prefs.agency&&issue?.grade!==modelGrade(s);
    if(review)pending++;
    put(r.title,[s.trackCode||'#'+s.id,s.stormName].filter(Boolean).join(' · '));
    put(r.grade,stormText(systemName(s))+(review&&issue?say(' · 待复核',' · Review'):''));
    put(r.wind,String(Math.round(toKnots(s.wind))));
    const selected=(game.inspectedId??game.sim.selectedId)===s.id;
    if(selected!==r.el.hasAttribute('aria-current')){
      if(selected)r.el.setAttribute('aria-current','true');
      else r.el.removeAttribute('aria-current');
    }
    r.el.classList.toggle('needs-review',review);
  }
  for(const [id,row] of rows)if(!seen.has(id)){row.el.remove();rows.delete(id)}
  watch.classList.toggle('pending',pending>0);
}
function reset(){
  rows.clear();list.replaceChildren();
  setAgency(game.sim,prefs.agency);
  known=new Set(game.sim.systems.filter(canReview).map(s=>s.id));
}
function detectedSystem(){
  if(!prefs.hold)return;
  const seen=new Set();
  let newStorm;
  for(const s of game.sim.systems)if(canReview(s)){
    seen.add(s.id);
    if(!known.has(s.id))newStorm??=s;
  }
  known=seen;
  return newStorm;
}
const reviewButton=$('review-storm');
let reviewing;
reviewButton.onclick=()=>desk.edit(game,reviewing);
function refresh(){
  const current=game.sim.systems.find(s=>s.id===(game.sim.selectedId??game.inspectedId));
  reviewing=current?.id;
  reviewButton.hidden=!prefs.agency||!canReview(current)||game.panel.hidden;
  if(!reviewButton.hidden)put(reviewButton,currentBulletin(current)?say('复核','Review'):say('定级','Grade'));
  if(!prefs.agency&&!prefs.split)return;
  updateWatch(game.sim.systems.filter(canReview));
}
function detection(){
  const storm=detectedSystem();
  if(!storm||game.paused)return;
  $('pause').click();
  if(!game.editor.isOpen&&game.inspectedId==null&&game.sim.selectedId==null&&!game.ranking.open){
    game.inspectSystem(storm.id);
    fly(storm.lon,storm.lat,32);
  }
  game.notify(say('发现气旋 · ','Detected · ')+t(trackLabel(storm)));
}
export const workspace={
  attach(weather,move){
    game=weather;fly=move;reset();
    if(!prefs.info)$('info-toggle').click();
    localize();refresh();
  },
  reset,refresh,localize,detection,
  centerOffset(){
    return sidebar.hidden?0:(sidebar.offsetLeft+sidebar.offsetWidth)/2;
  }
};
layout();
localize();
