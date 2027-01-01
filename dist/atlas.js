import {citySearch} from './cities.js';
import {setChoices} from './game-menu.js';
import {present,dismiss,pointOf} from './motion.js';
import {say, t, stormText} from './i18n.js';
import {visibleSystem, systemLabel, toKnots} from './simulation.js?v=eye-42';
import {trackLabel} from './storm-identifiers.js';
import {TIME_RATES} from './weather-options.js?v=eyewall-45';
import {formatCoordinate} from './map-math.js';
import {segments,sliders} from './interaction.js';
import {historySearch} from './storm-history.js';

const $ = selector => document.querySelector(selector);
const places = [
  ['白令海','Bering Sea',-175,60], ['巴伦支海','Barents Sea',35,76], ['哈德孙湾','Hudson Bay',-85,59],
  ['南冰洋','Southern Ocean',70,-62], ['南极半岛','Antarctic Peninsula',-63,-67],
  ['关岛','Guam',144.8,13.48],
];

export function bindAtlas(weather, labels, fly) {
  const dialog = $('#search'), query = $('#query'), list = $('#matches');
  const speed = $('#time-rate'), cursor = $('#day-time');
  const products = [...document.querySelectorAll('[data-product]')];
  segments($('#products'),'[aria-pressed=true],.active');
  segments($('#ranking-mode'),'[aria-pressed=true]');
  segments($('#search-scopes'),'[aria-pressed=true]');
  sliders($('#spawn-menu'));
  const calendar=$('#time-reveal');
  const dayProgress=$('#pause .day-progress');
  let shownMinute=-1;
  function toggle(trigger,show=trigger.getAttribute('aria-expanded')!=='true'){
    // Animate the user's disclosure, not a rotation into the short layout.
    // Otherwise the scrub target drifts under a stationary finger.
    const clock=trigger.closest('.simulation-clock');
    clock?.setAttribute('data-unfolding','');
    trigger.setAttribute('aria-expanded',String(show));
    for(const id of trigger.getAttribute('aria-controls').split(' '))$('#'+id).hidden=!show;
    if(clock){
      const width=clock.getAnimations().find(a=>a.transitionProperty==='width');
      const settle=()=>{
        if(!clock.getAnimations().some(a=>a.transitionProperty==='width'))clock.removeAttribute('data-unfolding');
      };
      if(width)width.finished.then(settle,settle);else settle();
    }
  }
  calendar.onclick=()=>toggle(calendar);
  let nextStop = null, chosenHour = null;
  $('#find kbd').textContent = /Mac/.test(navigator.platform) ? '⌘ K' : 'Ctrl K';
  setChoices(speed,TIME_RATES.map(r=>[r,r+' h/s']),weather.rate);
  speed.onchange = () => { weather.rate = Number(speed.value); weather.invalidate(); };
  const axis=$('.timeline'), target=$('.ticks .target'), hint=$('#scrub-label'), clear=$('#clear-stop');
  const pad=n=>String(n).padStart(2,'0');
  const hhmm=m=>pad(Math.floor(m/60))+':'+pad(m%60);
  const stamp=h=>say('第 '+(Math.floor(h/24)+1)+' 天','Day '+(Math.floor(h/24)+1))+' · '+hhmm(Math.round(h*60)%1440);
  for(let i=0;i<=24;i+=3){
    const tick=document.createElement('span');
    tick.textContent=pad(i);$('.hours').append(tick);
  }
  // Drag the pause point continuously; do not fast-forward or rewind the solver.
  let preview=null;
  const position=m=>{
    axis.style.setProperty('--progress',m/14.4+'%');
    cursor.setAttribute('aria-valuetext',hhmm(Math.round(m)));
  };
  const cancel=()=>{
    preview=null;hint.hidden=true;weather.updateUI();
  };
  const commit=()=>{
    const minute=Math.round(cursor.valueAsNumber);
    const now=weather.sim.hours;
    chosenHour=minute/60;
    nextStop=Math.floor(now/24)*24+chosenHour;
    if(nextStop<=now+1e-8)nextStop+=24;
    cancel();
    weather.notify(say('定时暂停：','Pause at ')+stamp(nextStop)
      +(weather.paused?say(' · 播放后生效',' · on resume'):''));
  };
  cursor.oninput=()=>{
    preview=cursor.valueAsNumber;
    position(preview);hint.hidden=false;clear.hidden=true;
    hint.textContent=hhmm(Math.round(preview));
  };
  cursor.onchange=commit;
  cursor.onpointercancel=cancel;
  cursor.onblur=()=>{if(preview!==null)cancel()};
  cursor.onkeydown=e=>{
    const step=e.shiftKey?60:1;
    const m=Math.round((target.hidden?cursor.valueAsNumber:chosenHour*60));
    const v={ArrowLeft:m-step,ArrowDown:m-step,ArrowRight:m+step,ArrowUp:m+step,
      PageUp:m+60,PageDown:m-60,Home:0,End:1440}[e.key];
    if(v==null)return;
    e.preventDefault();cursor.value=v;commit();
  };
  clear.onclick=()=>{nextStop=chosenHour=null;cancel();cursor.focus({preventScroll:true})};

  const results = () => {
    const key = query.value.trim().toLowerCase();
    // Loading the save index can finish between two arrow keys. Preserve the
    // focused result when that asynchronous refresh replaces the button.
    const focused = list.contains(document.activeElement) ? document.activeElement.dataset.result : null;
    list.replaceChildren();
    const row = (title, detail, lon, lat, storm, city) => {
      const item = document.createElement('button'), meta = document.createElement('small');
      item.className=storm?'storm-result':'place-result';
      meta.textContent = detail;
      item.dataset.result=storm?`storm:${storm.id}`:`place:${lon}:${lat}`;
      const name=document.createElement('span');
      name.textContent=title;item.append(name,meta);
      item.onclick = () => {
        const source=pointOf(item);
        dialog.close();
        weather.pan();
        if (storm && !weather.sim.systems.some(s => s === storm && visibleSystem(s))) {
          weather.notify(say('该系统已消散','System no longer active')); return;
        }
        if (storm) weather.inspectSystem(storm.id,source);
        else weather.showPanel(false);
        fly(storm?.lon ?? lon, storm?.lat ?? lat, storm ? 30 : city ? 17 : 42, city);
      };
      list.append(item);
    };
    const ll = /^(-?\d+(?:\.\d+)?)\s*[,， ]\s*(-?\d+(?:\.\d+)?)$/.exec(key);
    if (history.all && ll && Math.abs(+ll[1])<=85 && Math.abs(+ll[2])<=180) row(say('坐标','Coordinates'),formatCoordinate(+ll[2],+ll[1]),+ll[2],+ll[1]);
    if(history.all)for (const s of weather.sim.systems.filter(visibleSystem)) {
      const title = [s.trackCode && t(trackLabel(s)),stormText(systemLabel(s))].filter(Boolean).join(' · ');
      if (title.toLowerCase().includes(key)) row(title,Math.round(toKnots(s.wind))+' kt',s.lon,s.lat,s);
    }
    history.append(key);
    if(history.all)for (const [zh,en,x,y] of [...labels.map(([name,x,y])=>[name,t(name),x,y]), ...places]) {
      if ((zh+en).toLowerCase().replaceAll(' ','').includes(key.replaceAll(' ',''))) row(say(zh,en),formatCoordinate(x,y),x,y);
    }
    if(history.all)for(const city of citySearch(key)){
      const [zh,en,x,y]=city;
      row(say(zh,en),formatCoordinate(x,y),x,y,null,city);
    }
    if (!list.children.length) list.textContent = say('找不到结果，可输入纬度, 经度','No matches. Try latitude, longitude.');
    if(focused){
      const target=Array.from(list.children).find(el=>el.dataset.result===focused);
      (target||query).focus({preventScroll:true});
    }else list.scrollTop = 0;
  };
  const history=historySearch(weather,dialog,query,list,results);
  query.oninput = results;
  list.onkeydown = e => {
    if(e.isComposing||!e.target.matches('button'))return;
    const row=e.target;
    const next={ArrowUp:row.previousElementSibling||query,ArrowDown:row.nextElementSibling,
      Home:list.firstElementChild,End:list.lastElementChild}[e.key];
    if(next){e.preventDefault();next.focus()}
  };
  query.onkeydown = e => {
    if (document.querySelector('#home[open],#studio[open]') || e.isComposing) return;
    if (e.key === 'Enter') { e.preventDefault(); list.firstElementChild?.click(); }
    if (e.key === 'ArrowDown') { e.preventDefault(); list.firstElementChild?.focus(); }
  };
  dialog.querySelector('form').onsubmit=e=>{e.preventDefault();dismiss(dialog)};
  dialog.onclick = e => { if (e.target === dialog) dismiss(dialog); };
  $('#find').onclick = () => {
    weather.menu.close(); weather.layerMenu.close(); weather.editor.show(false);
    query.value = ''; present(dialog,$('#find'));history.open();query.focus({preventScroll:true});
  };
  document.addEventListener('keydown', e => {
    if (e.isComposing || dialog.open || weather.ranking.open || weather.studio?.blocked()) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase()==='k') { e.preventDefault(); $('#find').click(); }
    if (e.code==='Space' && !e.repeat && e.target.matches('body,canvas')) { e.preventDefault(); $('#pause').click(); }
  });
  for (const button of products) button.onclick = () => {
    weather.layerMenu.close(); weather.menu.close();
    weather.selectLayer(button.dataset.product);
  };
  $('#steer').onclick = () => weather.beginIntervention();
  $('#stop').onclick = () => weather.release();
  return {
    collapse(restoreFocus=true){
      if(calendar.getAttribute('aria-expanded')!=='true')return false;
      toggle(calendar,false);
      if(restoreFocus)calendar.focus({preventScroll:true});
      return true;
    },
    schedule:()=>({nextStop,chosenHour}),
    restore(schedule){({nextStop,chosenHour}=schedule);preview=null;hint.hidden=true},
    localize() {
      for (const node of document.querySelectorAll('[data-cn]')) {
        const attr = node.hasAttribute('aria-label');
        node.dataset.en ??= attr ? node.getAttribute('aria-label') : node.textContent;
        const text = say(node.dataset.cn,node.dataset.en);
        if (attr) node.setAttribute('aria-label',text); else node.textContent = text;
        if (node.parentElement.dataset.product) {
          node.parentElement.title = text;
          node.parentElement.setAttribute('aria-label',text);
        }
      }
      hint.dataset.prefix=clear.dataset.prefix=say('定时暂停','Pause at');
      window.webkit?.messageHandlers?.circling?.postMessage(say('zh','en'));
      query.placeholder = say('搜索气旋或地点','Storm or place');
      query.setAttribute('aria-label',say('搜索名称、编号、存档、地点或坐标','Search by storm, ID, save, place or coordinates'));
    },
    layer(id, name) {
      const quick = products.some(b=>b.dataset.product===id);
      for (const b of products) b.setAttribute('aria-pressed',String(b.dataset.product===id));
      $('#layer-toggle').classList.toggle('active',!quick);
      const short={'ir-ott':'OTT','ir-bd':'BD','ir-bw':say('黑白红外','IR B&W'),
        'day-night':say('昼夜','Day/night'),infrared:say('冷云','Cold tops'),
        'sea-ice':say('海冰','Sea ice'),outbreak:say('冷空气','Cold air'),snow:say('积雪','Snow'),
        pressure:say('气压','Pressure'),temperature:say('气温','Air temp.'),humidity:say('湿度','Humidity'),
        ohc:say('热含量','OHC'),cooling:say('冷尾迹','Wake')}[id]||name;
      $('#more-title').textContent = quick ? say('全部图层','All layers') : short;
      $('#current-layer').textContent = products.find(b=>b.dataset.product===id)?.title || short;
      $('#layer-toggle').title = name;
      $('#layer-toggle').setAttribute('aria-label',say('地图显示类型：','Map layers: ')+name);
    },
    limit(hours, advance) { return nextStop === null ? advance : Math.min(advance,nextStop-hours); },
    reached(now) {
      if (nextStop===null || now < nextStop-1e-8) return false;
      nextStop = chosenHour = null;
      return true;
    },
    render(now) {
      // The ring describes elapsed local simulation time, never the
      // scheduled pause preview. Update only when the minute changes.
      const minute=Math.floor(now*60+1e-6)%1440;
      if(minute!==shownMinute){
        shownMinute=minute;
        dayProgress.setAttribute('stroke-dashoffset',String(1-minute/1440));
      }
      if(preview===null){
        cursor.value=(now%24)*60;
        position(cursor.valueAsNumber);
      }
      target.hidden=nextStop===null;
      clear.hidden=target.hidden||preview!==null;
      if(!target.hidden){
        axis.style.setProperty('--target',chosenHour/24*100+'%');
        clear.textContent=hhmm(Math.round(chosenHour*60))+' ×';
        clear.title=stamp(nextStop)+say(' · 取消',' · Cancel');
      }
    }
  };
}
