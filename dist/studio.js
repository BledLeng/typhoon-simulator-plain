import {setChoices,bindMapMenu} from './game-menu.js';
import {replayFrames} from './relief-history.js';
import {present,dismiss,pointOf,anchorPopover} from './motion.js';
import {say,language} from './i18n.js';
import {android,exportDocument} from './device.js';
import {showSupport} from './coffee.js';
import {Mods,parseMod,modes,rates,MAX_FILE,MAX_INSTALLED} from './mods.js';
import {mapArt,showDashboard} from './mod-view.js';
import {png,loopPNG} from './loop-png.js';
import {observationTimeline} from './observation-time.js';
import {showSaves} from './saves.js';
import {readSave} from './save-store.js';
import {pathOf,trackMap} from './storm-history.js';
import {segments,dragSheet,sliders,optionSheet,headingActions} from './interaction.js';
import {bindViewer} from './plate-viewer.js';
import {mountOrbit} from './orbit.js';

const $=id=>document.getElementById(id);
const home=$('home'),sheet=$('studio'),body=sheet.querySelector('.studio-body');
const entry=$('storm-mods'),file=$('mod-file');
const studioNote=sheet.querySelector('output');
dragSheet(sheet,sheet.querySelector('header'),()=>dismiss(sheet));
const display=mod=>say(mod.name,mod.nameEn||mod.name);
const msg=text=>{(sheet.open?studioNote:home.querySelector('output')).textContent=text};
const btn=(text,fn,cls='')=>Object.assign(document.createElement('button'),{type:'button',textContent:text,onclick:fn,className:cls});
function save(blob,name){
  if(android)return exportDocument(blob,name).catch(()=>msg(say('无法保存，请稍后重试。','Could not save. Try again.')));
  const link=Object.assign(document.createElement('a'),{download:name,href:URL.createObjectURL(blob)});
  link.click();setTimeout(()=>URL.revokeObjectURL(link.href),30000);
}
function showSheet(name,cls,source){
  resetShare();
  body.replaceChildren();studioNote.textContent='';
  $('studio-title').textContent=name;
  sheet.className=cls;present(sheet,source);sheet.scrollTop=0;
}
let game,lib,active,started=false,inspected,paths;
const root=document.documentElement;
const initialTap=home.classList.contains('waiting');
home.onkeydown=null;
function revealMap(){
  root.removeAttribute('data-launch');
  document.querySelector('.map-shell').inert=false;
}
const orbit=mountOrbit(home,$('play-game'),()=>{started=true;home.close()},revealMap);
const direct=new URLSearchParams(location.search).get('case')==='pacific';
export const blocked=()=>home.open||sheet.open||document.documentElement.hasAttribute('data-sheet');
export const refreshGlobe=()=>{if(home.open)orbit.snapshot()};
function sync(){
  if(!game)return;
  game.previousTime=null;
  // History belongs to the simulation, even when no viewer is installed.
  game.clouds.enableArchive(true);
  game.invalidate();
}
function localize(){
  for(const node of home.querySelectorAll('[data-en]'))node.textContent=say(node.dataset.zh,node.dataset.en);
  $('play-game').ariaLabel=started?say('返回当前地图','Return to map'):say('进入地图','Enter the map');
  $('studio-close').ariaLabel=say('关闭','Close');
  for(const action of ['add-mod','buy-coffee'])$(action).title=$(action).textContent.trim();
  $('open-home').ariaLabel=say('返回首页','Back to home');
  inspected=undefined;
}
export function openHome(){
  localize();home.querySelector('output').textContent='';
  if(!home.open){home.showModal();home.focus({preventScroll:true})}
  orbit.show(started);sync();
}
export function attachStudio(weather,land,coast,view){
  game=weather;paths=[land,coast];sync();
  $('manage-saves').onclick=async()=>{
    await ready;
    if(!home.open||sheet.open)return;
    showSheet(say('存档','Saved simulations'),'saves',$('manage-saves'));
    showSaves({game,started,view,sheet,body,msg,loaded(){
      inspected=undefined;started=true;revealMap();sheet.close();home.close();
    }});
  };
  return ()=>{
    orbit.connect(view.camera,()=>game.clouds);
    $('manage-saves').disabled=false;
  };
}
const actions=$('studio-actions');
const share=$('studio-share');
anchorPopover(actions,share);
anchorPopover($('home-options'),$('home-settings'));
let exportSheet;
function resetShare(){
  closeShare();
  actions.replaceChildren();
  share.hidden=true;exportSheet=null;
}
function offerExport(plates,rate,stop,oneFrame){
  const title=btn(say('保存选项','Save options'),null,'option-title');
  title.id='save-title';
  title.setAttribute('aria-controls','save-image save-loop');
  title.insertAdjacentHTML('beforeend','<svg aria-hidden="true" viewBox="0 0 16 16"><path d="m4 6 4 4 4-4"/></svg>');
  const slot=document.createElement('div');
  slot.className='option-slot';
  const info=document.createElement('div');
  info.className='option-summary';
  const still=btn(say('保存图片','Save image'),null,'option-command');
  const loop=btn(say('保存动图','Save animation'),null,'option-command');
  still.id='save-image';loop.id='save-loop';
  slot.append(info,still,loop);
  const png=btn(say('静态图片 · PNG','Still image · PNG'),null,'format');
  const apng=btn(say('动画 · APNG','Animation · APNG'),null,'format');
  apng.disabled=oneFrame;
  const heading=document.createElement('div');
  heading.className='section-caption';heading.textContent=say('保存格式','Save as');
  actions.append(title,slot,heading,png,apng);
  const options=optionSheet(actions,'.format',selected=>{
    const label=document.createElement('span'),value=document.createElement('span');
    const image=selected===png;
    label.textContent=image?say('保存尺寸','Image size'):say('保存帧率','Frame rate');
    value.textContent=image?plates.canvas.width+' × '+plates.canvas.height:rate.value+' fps';
    info.replaceChildren(label,value);
  });
  exportSheet=()=>{
    stop();
    png.disabled=still.disabled;
    options.reset();
    actions.scrollTop=0;
  };
  share.hidden=false;
  return {saveImage:still,animation:loop};
}
function pluginActions(run,past=false){
  return (lib?.active()??[]).filter(mod=>mod.engine!=='overlay'&&(!past||mod.engine!=='forecast')).map(mod=>{
    const b=btn(mod.id==='circling.satellite'?say('卫星云图','Satellite imagery'):display(mod),e=>run(mod,pointOf(e.currentTarget)));
    b.dataset.engine=mod.engine;
    return b;
  });
}
{
  const menu=actions;
  menu.addEventListener('beforetoggle',e=>{
    if(e.newState!=='open')return;
    exportSheet?.();
    const r=share.getBoundingClientRect();
    const css=getComputedStyle(document.documentElement);
    const gap=side=>Math.max(10,parseFloat(css.getPropertyValue('--inset-'+side))||0);
    const top=r.bottom+6;
    menu.style.top=top+'px';
    menu.style.right=Math.max(gap('right'),Math.min(innerWidth-238-gap('left'),innerWidth-r.right))+'px';
    menu.style.maxHeight=(innerHeight-top-gap('bottom'))+'px';
  });
  menu.addEventListener('click',e=>{
    if(e.target.closest('.option-command:not(:disabled)'))menu.hidePopover();
  },true);
}
export function closeShare(){
  const menu=document.querySelector('.share-menu:popover-open');
  if(!menu)return false;
  menu.hidePopover();return true;
}
window.addEventListener('resize',closeShare);
document.addEventListener('keydown',e=>{
  if(e.key==='Escape'&&closeShare())e.preventDefault();
},true);
export function stormActions(s){
  const id=s?.id??null;
  if(inspected===id)return;
  inspected=id;
  const list=id==null?[]:pluginActions((mod,source)=>openPlate(mod,id,null,source));
  if(list.length>1){
    entry.replaceChildren(btn(say('气旋观测','Observations'),()=>{
      showSheet(say('气旋观测','Observations'),'plugin-picker',entry.firstElementChild);
      body.append(...list);
      sync();
    }));
  }else entry.replaceChildren(...list);
  const launcher=entry.firstElementChild;
  if(launcher){
    launcher.ariaLabel=launcher.title=launcher.textContent;
    launcher.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="2"/><path d="m12 3 4 10m3.8-5.5-6.5 8m6.5 1-10.3-.8M12 21 8 11m-3.8 5.5 6.5-8m-6.5-1 10.3.8"/></svg>';
  }
  entry.hidden=!entry.childElementCount;
}
$('language-toggle').addEventListener('click',()=>{
  if($('home-options').matches(':popover-open'))$('home-options').hidePopover();
  queueMicrotask(localize);
});
$('buy-coffee').onclick=()=>{
  showSheet(say('请我喝杯咖啡','Buy me a coffee'),'coffee',$('buy-coffee'));
  const cup=$('buy-coffee').querySelector('svg').cloneNode(true);
  cup.classList.add('coffee-mark');
  cup.setAttribute('viewBox','-8 -8 40 40');
  cup.insertAdjacentHTML('afterbegin','<circle cx="12" cy="12" r="20" fill="#ffe3b8" stroke="none"/>');
  const title=document.createElement('h3'),note=document.createElement('p');
  title.textContent=say('谢谢你喜欢 Circling','Thanks for enjoying Circling');
  note.textContent=say('谢谢你陪我一起看云、追风，也让这个模拟器一点点变得更好。','Thanks for chasing storms with me and helping make this simulator better.');
  body.append(cup,title,note);
  showSupport(body);
};
bindMapMenu($('map'),$('open-home'),openHome,()=>game);
home.oncancel=e=>{
  e.preventDefault();
  if(started&&!orbit.busy)$('play-game').click();
};
home.onclose=()=>{if(!home.open){sync();$('map').focus({preventScroll:true})}};
$('studio-close').onclick=()=>dismiss(sheet);
sheet.oncancel=e=>{if(sheet.hasAttribute('aria-busy'))e.preventDefault()};
sheet.onclose=()=>{
  // WebKit may deliver a previous close event after the next sheet opened.
  // Do not discard freshly populated save slots or abort the next session.
  if(sheet.open)return;
  resetShare();
  active?.abort();active=null;sync();
  // The custom sheet can still be leaving the top layer. Keep its content
  // until the last painted frame. A reopen replaces it synchronously.
  const leaving=sheet.getAnimations().map(a=>a.finished);
  Promise.allSettled(leaving).then(()=>{if(!sheet.open)body.replaceChildren()});
};
if(direct){started=true;revealMap()}
else {
  openHome();
  if(initialTap)$('play-game').click();
}
let artwork=null;
function indexArtwork(){
  artwork=mapArt(lib.active().filter(m=>m.engine==='overlay'));
  forecastRevision++;
}
const ready=new Mods().load().then(library=>{
  lib=library;indexArtwork();inspected=undefined;sync();
});
function changed(ok,text){
  inspected=undefined;
  game?.updateUI();
  sync();
  indexArtwork();
  if(pinned&&(!lib.items.has(pinned.mod)||lib.disabled.has(pinned.mod)))clearForecast();
  if(sheet.open)manager();
  msg(ok?text:say('存储不可用，仅在本次游戏生效。','Storage unavailable. Change applies to this session only.'));
}
function manager(){
  body.replaceChildren();
  const menu=document.createElement('div');menu.id='plugin-actions';menu.className='mod-tools';
  $('studio-title').textContent=say('管理插件','Plugins');
  headingActions($('studio-title'),menu);
  body.append(menu);
  for(const mod of lib.items.values()){
    const row=document.createElement('div');row.className='mod-row';
    const desc=document.createElement('div'),title=document.createElement('strong'),source=document.createElement('small');
    title.textContent=display(mod);
    source.textContent=lib.catalog.has(mod.id)?say('Circling 官方','Official · Circling'):(mod.author||mod.id)+(mod.version===2?' · v'+(mod.revision??1):'');
    if(mod.description)desc.title=say(mod.description,mod.descriptionEn||mod.description);
    const mark=document.createElement('span');
    mark.className='plugin-icon';mark.setAttribute('aria-hidden','true');
    mark.dataset.kind=mod.engine;
    const tile=mod.engine==='incline'?'M2 9l10-5 10 5-10 5zM2 13l10 5 10-5M2 17l10 5 10-5':
      mod.engine==='forecast'?'M4 19Q7 6 20 4M4 19Q10 18 20 10M4 19Q13 16 20 16M4 18a1 1 0 1 0 0 2a1 1 0 1 0 0-2':mod.engine==='warm-core'
      ? 'M3 18Q5 15 8 8T16 8T21 18M7 18Q12 1 17 18M3 21H21M12 13v4'
      : 'M2 15l5-5 7 7-5 5zM10 7l5-5 7 7-5 5zM7 10l3-3m4 10 3-3M5 5l3 3M3 4a4 4 0 0 0 4-2m10 18a4 4 0 0 0 3-3M18 22a6 6 0 0 0 4-4';
    mark.innerHTML='<svg viewBox="0 0 24 24"><path d="'+tile+'"/></svg>';
    desc.append(mark,title,source);
    const del=btn(say('删除','Remove'),()=>{
      const cancel=btn(say('取消','Cancel'),manager);
      row.replaceChildren(desc,cancel,btn(say('确认删除','Confirm removal'),()=>{
        changed(lib.remove(mod.id),say('已删除。','Removed.'));
      },'remove'));
      cancel.focus();
    },'remove');
    const download=btn(say('导出','Export'),()=>save(new Blob([JSON.stringify(mod)],{type:'application/octet-stream'}),mod.id+'.tmod'));
    for(const control of [download,del]){
      control.classList.add('quick-action');
      control.title=control.textContent+' · '+title.textContent;
      control.setAttribute('aria-label',control.title);
    }
    download.replaceChildren($('studio-share').querySelector('svg').cloneNode(true));
    del.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h18M9 6V4q0-2 2-2h2q2 0 2 2v2M5 6l1 13q.2 2 2 2h8q1.8 0 2-2l1-13M10 10v7m4-7v7"/></svg>';
    const on=!lib.disabled.has(mod.id);
    const enabled=document.createElement('input');
    enabled.type='checkbox';enabled.setAttribute('role','switch');
    enabled.setAttribute('aria-label',title.textContent);enabled.checked=on;
    enabled.onchange=()=>changed(lib.toggle(mod.id),enabled.checked?say('已启用。','Enabled.'):say('已停用。','Disabled.'));
    const holder=document.createElement('span');
    holder.className='mod-toggle';holder.append(enabled);
    row.append(desc,holder,download,del);
    body.append(row);
  }
  menu.append(btn(say('添加插件','Add plugin'),()=>file.click(),'primary'));
  const info=document.createElement('small');
  info.textContent=lib.items.size
    ?say('插件仅保存在此设备。','Plugins stay on this device.')
    :say('暂无插件。选择一个或多个 .tmod 文件添加，官方插件也可单独导入。','No plugins yet. Choose one or more .tmod files. Official plugins are available separately.');
  body.append(info);
}
$('manage-mods').onclick=async()=>{
  await ready;if(!lib||!home.open)return;
  showSheet(say('管理插件','Plugins'),'plugins',$('manage-mods'));manager();
};
$('add-mod').onclick=()=>file.click();
file.onchange=async()=>{
  const files=Array.from(file.files);file.value='';if(!files.length)return;
  await ready;
  let success=0,problem='',last='';
  for(const f of files.slice(0,MAX_INSTALLED)){
    try{
      if(!/\.tmod$/i.test(f.name)||f.size>MAX_FILE)throw Error('format');
      const mod=parseMod(await f.text());
      const update=lib.items.has(mod.id);
      await lib.add(mod,false);
      last=(update?say('已更新：','Updated: '):say('已添加：','Added: '))+display(mod);
      success++;
    }catch(e){
      problem=e.message==='exists'?say('此插件已安装。','Already installed.'):
        e.message==='limit'?say('最多安装 32 个插件。','Up to 32 plugins.'):
        say('无法添加。请检查 .tmod 格式或版本。','Check the .tmod file format and version.');
    }
  }
  if(!success){msg(problem);return}
  const report=files.length===1?last:say('已导入 '+success+' / '+files.length,'Imported '+success+' / '+files.length);
  changed(lib.save(),report+(problem?' · '+problem:''));
};

export async function openTrack(id,slot,source){
  if(sheet.open)return;
  active=new AbortController();
  const {signal}=active;
  showSheet(say('历史路径','Storm track'),'track',source);sync();
  msg(say('正在读取路径…','Loading track…'));
  try{
    await ready;
    if(signal.aborted)return;
    const saved=slot?await readSave(slot):null;
    if(signal.aborted)return;
    const state=saved?.simulation.state||game.sim;
    const s=state.completed.find(v=>v.id===id)||state.systems.find(v=>v.id===id);
    if(!s)throw Error('Missing storm');
    const track=pathOf(s);
    const frames=slot?saved.atmosphere.history?.get(id)?.frames||[]:await game.clouds.observations(s,true);
    if(signal.aborted)return;
    const name=[s.trackCode,s.stormName].filter(Boolean).join(' ')||'#'+id;
    $('studio-title').textContent=name+' · '+say('历史路径','Storm track');
    const peak=Math.round((s.peakWind??s.wind)*3.6/1.852);
    const low=(s.minimumPressure??s.pressure).toFixed(1);
    body.innerHTML='<small></small><canvas id="history-map"></canvas><div class="history-date"><strong></strong><span></span></div><input type="range" id="history-time" step="1" min="0"><div id="history-tools"></div>';
    body.querySelector('small').textContent=(slot?.name||say('本局','This run'))+'   ·   '+
      say('峰值 ','Peak ')+peak+' kt   ·   '+say('最低气压 ','Min ')+low+' hPa';
    const bar=$('history-time'),sample=frames.length?frames:
      track.map(([lon,lat,wind,hour,pressure])=>({storm:{lon,lat,wind,pressure},hour}));
    bar.max=Math.max(0,sample.length-1);bar.hidden=sample.length<2;
    bar.setAttribute('aria-label',say('路径时刻','Track time'));
    const canvas=$('history-map');
    canvas.setAttribute('aria-label',say('模拟路径及选中时刻的位置','Simulated track and selected position'));
    const render=trackMap(canvas,track,sample,paths,i=>{bar.value=i;paint()});
    const paint=()=>{
      const i=bar.valueAsNumber,f=sample[i];
      if(!f)return;
      render(i);
      const m=Math.round(f.hour*60);
      const time=Number.isFinite(m)?say('第 '+(1+Math.floor(m/1440))+' 天','Day '+(1+Math.floor(m/1440)))+
        '   '+String(Math.floor(m/60)%24).padStart(2,'0')+':'+String(m%60).padStart(2,'0'):'#'+(i+1);
      const reading=Math.round(f.storm.wind*3.6/1.852)+' kt'+(Number.isFinite(f.storm.pressure)?'   ·   '+f.storm.pressure.toFixed(1)+' hPa':'');
      body.querySelector('strong').textContent=time;
      body.querySelector('.history-date span').textContent=reading;
      bar.setAttribute('aria-valuetext',time+' · '+reading);
    };
    let best=0;
    for(let i=1;i<sample.length;i++)if(sample[i].storm.wind>sample[best].storm.wind)best=i;
    bar.value=best;bar.oninput=paint;paint();
    sliders(body,signal);
    const historyTools=$('history-tools');
    if(frames.length)historyTools.append(...pluginActions((mod,source)=>
      openPlate(mod,id,{storm:s,frames,index:bar.valueAsNumber,slot,entry:saved?.atmosphere.history?.get(id)},source),true));
    historyTools.hidden=!historyTools.childElementCount;
    msg(!track.length?say('这份旧存档没有保留路径。','Track not recorded in this save.'):
      !frames.length?say('仅存路径，没有可用的历史云图。','Track only. No satellite frames retained.'):
      say('已保留 '+frames.length+' 个观测时刻，可点选路径。',frames.length+' observations. Select a point on the track.'));
  }catch{
    if(!signal.aborted)msg(say('无法读取这条历史记录。','Could not read this record.'));
  }
}

// One issued outlook at a time. It belongs to this simulation object,
// not to the next save loaded in the same window or to an identical ID.
let pinned=null;
const clearButton=btn('',clearForecast,'surface');
clearButton.id='clear-forecast';clearButton.hidden=true;
document.querySelector('.map-shell').append(clearButton);
// At compact sizes the forecast badge shares the column above the time
// controls with the legend. Watch the latter only while a track is pinned.
const legendSize=new ResizeObserver(([e])=>{
  const h=e.borderBoxSize?.[0]?.blockSize??e.target.offsetHeight;
  clearButton.style.setProperty('--legend-gap',h?h+9+'px':'0px');
});
export let forecastRevision=0;
function clearForecast(){
  legendSize.disconnect();
  pinned=null;clearButton.hidden=true;forecastRevision++;game?.invalidate();
}
export function drawForecast(c,camera,width,height){
  // Saved overlays can load before the first terrain frame has a weather model.
  if(!game)return;
  if(artwork&&!game.clouds.hideInfo)artwork(c,camera,width,height);
  if(!pinned)return;
  const elapsed=game.sim.hours-pinned.route.hour;
  if(pinned.sim!==game.sim||elapsed>120||elapsed<0){clearForecast();return}
  clearButton.hidden=game.clouds.hideInfo;
  if(!clearButton.hidden)pinned.paint(c,camera,width,height);
}
function pinForecast(mod,route,paint,member){
  pinned={route,paint,sim:game.sim,mod:mod.id};
  legendSize.observe($('satellite-scale'));
  const name=(route.storm.trackCode||'#'+route.storm.id)+(member?' · #'+String(member).padStart(2,'0'):'');
  clearButton.textContent=say('预报 · ','Outlook · ')+name+'   ×';
  clearButton.ariaLabel=say('移除预报路径','Remove forecast track')+' · '+name;
  clearButton.hidden=false;forecastRevision++;
  dismiss(sheet);game.invalidate();
}
async function openPlate(mod,id,history=null,source){
  if(lib?.items.get(mod.id)!==mod||lib.disabled.has(mod.id))return;
  const s=history?.storm??game.sim.systems.find(s=>s.id===id);
  if(!s||(!history&&sheet.open&&!sheet.classList.contains('plugin-picker')))return;
  if(history)active?.abort();
  active=new AbortController();
  const {signal}=active;
  const analysis=mod.engine!=='satellite';
  showSheet(display(mod),analysis?'observatory '+mod.engine:'plates',source);sync();
  msg(say('已暂停 · 正在读取云场…','Paused · Reading observations…'));
  try{
    if(mod.engine==='dashboard'){
      const path=pathOf(s).slice();
      if(s.endHour==null&&path.length)path[path.length-1]=[s.lon,s.lat,s.wind,game.sim.hours,s.pressure];
      showDashboard({mod,path,s,body,save,msg,sliders,signal});
      return;
    }
    if(mod.engine==='forecast'){
      msg(say('正在准备预测…','Preparing forecast…'));
      const {analyze}=await import('./forecast-analysis.js');
      if(signal.aborted)return;
      await analyze({mod,s,game,signal,body,paths,save,msg,share,actions,onShare:fn=>{exportSheet=fn},
        pin:(route,paint,member)=>pinForecast(mod,route,paint,member)});
      return;
    }
    if(analysis){
      const relief=mod.engine==='incline'&&history;
      const [{observe},frames]=await Promise.all([
        import('./observatory.js'),relief?(history.entry?replayFrames(history.entry):game.clouds.observations(s,true,'incline')):
          history?.frames??game.clouds.observations(s,false,mod.engine)
      ]);
      if(signal.aborted)return;
      await observe({mod,s,frames,index:relief?Math.max(0,frames.findIndex(f=>f.hour>=history.frames[history.index].hour)):(history?.index??frames.length-1),signal,body,paths,save,msg,share,actions,sliders,
        title:$('studio-title'),onShare:fn=>{exportSheet=fn}});
      return;
    }
    const [{Plates,suggested},observations]=await Promise.all([import('./plates.js'),history?.frames??game.clouds.observations(s)]);
    if(signal.aborted)return;
    // Fast cloud-top evolution in the first hours needs a shorter step.
    // Archived storms still display their original frames without retiming.
    const frames=observationTimeline(observations,!!history,12);
    const plates=new Plates(frames,mod.extent,...paths);
    const title=[s.trackCode,s.stormName].filter(Boolean).join(' ');
    if(title)$('studio-title').textContent=title+' · '+say('卫星云图','Satellite');
    signal.addEventListener('abort',()=>plates.destroy(),{once:true});
    body.innerHTML='<div class="plate-grid"><button type="button" class="plate-preview"></button><aside>'+
      '<div class="choices"></div><div class="field"><div class="row"><label for="obs-time">'+say('活动周期','Storm lifetime')+
      '</label><output id="obs-hour"></output></div>'+
      '<div class="transport"><button id="obs-play"></button><input id="obs-time" type="range" min="0" step="1">'+
      '<button type="button" id="obs-rate" aria-label="'+say('帧率','Frame rate')+'"></button></div></div>'+
      '<div class="field advisory"><div class="row"><strong>'+say('参考风压','Advisory values')+'</strong><button id="auto-values">'+say('自动填写','Auto-fill')+'</button></div>'+
      '<button id="edit-advisory" aria-expanded="false" aria-controls="manual-values"></button>'+
      '<div id="manual-values" hidden><div class="inputs"><label>'+say('风速','Wind')+' · kt<input id="obs-wind" required type="number" min="0" step="0.1"></label>'+
      '<label>'+say('气压','Pressure')+' · mb<input id="obs-pressure" required type="number" min="0.1" step="0.1"></label></div></div></div>'+
      '<small id="obs-note"></small></aside></div>';
    let caption;
    bindViewer(body.querySelector('.plate-preview'),plates.canvas,stop,signal,()=>caption);
    const time=$('obs-time'),wind=$('obs-wind'),pressure=$('obs-pressure'),rate=$('obs-rate');
    const play=$('obs-play'),auto=$('auto-values');
    const last=frames.length-1;
    const {saveImage,animation}=offerExport(plates,rate,stop,!last);
    const edit=$('edit-advisory'),values=$('manual-values');
    edit.onclick=()=>{
      stop();
      values.hidden=!values.hidden;
      edit.setAttribute('aria-expanded',String(!values.hidden));
      if(!values.hidden)values.scrollIntoView({block:'nearest'});
    };
    let layer=mod.products.includes(game.clouds.layer)?game.clouds.layer:mod.products[0],timer=0,manual=null;
    time.max=last;time.value=history?.index??last;
    const syncTime=sliders(body,signal);
    const replayKey=JSON.stringify([history?.slot?.id??null,id,mod.id]);
    const memory=game.clouds.replayRates;
    const preferred=memory.get(replayKey)??mod.fps;
    setChoices(rate,rates.map(fps=>[fps,fps+' fps']),preferred);
    const buttons=mod.products.map(key=>{
      const b=btn(say(...modes[key]),()=>{layer=key;paint(false)});
      body.querySelector('.choices').append(b);return b;
    });
    segments(body.querySelector('.choices'),'[aria-pressed=true]',signal);
    function paint(fill=true){
      syncTime();
      const i=time.valueAsNumber,f=frames[i],v=suggested(f);
      buttons.forEach((b,k)=>b.setAttribute('aria-pressed',layer===mod.products[k]));
      const minutes=Math.round(f.storm.age*60);
      const elapsed='T+'+Math.floor(minutes/60)+':'+String(minutes%60).padStart(2,'0');
      const label=elapsed+' · '+(i+1)+' / '+frames.length;
      $('obs-hour').textContent=label;time.setAttribute('aria-valuetext',label);
      if(fill){wind.value=v.wind;pressure.value=v.pressure;manual=null}
      auto.setAttribute('aria-pressed',!manual);
      const valid=wind.validity.valid&&pressure.validity.valid;
      edit.textContent=valid?wind.value+' kt   /   '+pressure.value+' mb':
        say('检查风速和气压','Check wind and pressure');
      saveImage.disabled=!valid;
      if(valid){
        plates.draw(i,layer,manual);
        caption={title:[f.storm.trackCode,f.storm.stormName].filter(Boolean).join(' ')||display(mod),
          subtitle:say(...modes[layer])+' · '+elapsed,
          wind:wind.value,pressure:pressure.value,manual:!!manual};
      }
      $('obs-note').textContent=manual?say('手填值仅标注这张图片。','Edits label this still only.'):'';
    }
    function stop(){
      cancelAnimationFrame(timer);timer=0;
      play.classList.remove('playing');
      play.textContent=say('播放','Play');
    }
    function start(){
      const delay=1000/Number(rate.value);
      let next=performance.now()+delay;
      if(time.valueAsNumber===last){time.value=0;paint()}
      play.classList.add('playing');play.textContent=say('暂停','Pause');
      const tick=now=>{
        if(signal.aborted)return;
        if(now>=next){
          time.stepUp();
          paint();
          if(time.valueAsNumber===last){stop();return}
          next+=delay;
          if(next<=now)next=now+delay;
        }
        timer=requestAnimationFrame(tick);
      };
      timer=requestAnimationFrame(tick);
    }
    signal.addEventListener('abort',stop,{once:true});
    play.onclick=()=>timer?stop():start();
    // The native thumb follows the pointer. Multiple input events between
    // screen refreshes only need one scan. Flush the exact frame on release.
    let scrub=null,queued=0;
    function seek(){
      if(queued)cancelAnimationFrame(queued);
      queued=0;paint();
    }
    time.onpointerdown=e=>{if(e.isPrimary&&e.button===0){stop();scrub=e.pointerId}};
    function endScrub(e){
      if(e.pointerId!==scrub)return;
      scrub=null;
      if(queued)seek();
    }
    for(const type of ['pointerup','pointercancel','lostpointercapture'])
      window.addEventListener(type,endScrub,{capture:true,signal});
    signal.addEventListener('abort',()=>cancelAnimationFrame(queued),{once:true});
    time.oninput=()=>{
      if(scrub===null){stop();seek()}
      else if(!queued)queued=requestAnimationFrame(seek);
    };
    auto.onclick=()=>{stop();seek()};
    wind.onfocus=pressure.onfocus=stop;
    wind.oninput=pressure.oninput=()=>{
      manual={wind:wind.valueAsNumber,pressure:pressure.valueAsNumber};
      paint(false);
    };
    rate.onchange=()=>{
      memory.delete(replayKey);
      memory.set(replayKey,Number(rate.value));
      if(memory.size>128)memory.delete(memory.keys().next().value);
      if(timer){stop();start()}
    };
    const base=()=>'Circling-'+(s.trackCode||s.id)+'-'+layer;
    saveImage.onclick=async()=>{
      stop();
      try{
        const name=base()+'-T'+frames[time.valueAsNumber].storm.age.toFixed(2)+'.png';
        const blob=await png(plates.canvas);
        if(!signal.aborted)save(blob,name);
      }catch{if(!signal.aborted)msg(say('保存失败。','Could not save image.'))}
    };
    animation.onclick=async()=>{
      stop();
      const count=frames.length,fps=Number(rate.value);
      const target=document.createElement('canvas');
      target.width=plates.canvas.width;target.height=plates.canvas.height;
      const previous=studioNote.textContent;
      const controls=[...body.querySelectorAll('button,select,input'),$('studio-share')];
      controls.forEach(el=>el.disabled=true);
      try{
        const data=await loopPNG(count,fps,i=>{
          msg(say('正在生成动图 ','Encoding ')+(i+1)+' / '+count);
          return plates.draw(i,layer,null,target);
        },signal);
        if(!signal.aborted)save(data,base()+'-'+fps+'fps.png');
      }catch{if(!signal.aborted)msg(say('导出失败。','Export failed.'));return}
      finally{
        if(!signal.aborted){
          controls.forEach(el=>el.disabled=false);
          saveImage.disabled=!wind.validity.valid||!pressure.validity.valid;
        }
      }
      if(!signal.aborted)msg(previous);
    };
    stop();paint();
    time.disabled=play.disabled=animation.disabled=rate.disabled=!last;
    msg(history?say('历史观测 · 仅保留的时刻','History · Retained observations only'):
      last?'':say('目前只有一帧。继续模拟半小时后可导出动图。','Only one observation. Play for half a simulated hour to record more.'));
  }catch(e){
    if(!signal.aborted){
      console.error(e);msg(say('无法读取云场，请关闭后重试。','Cannot load observations. Close and retry.'));
    }
  }
}
