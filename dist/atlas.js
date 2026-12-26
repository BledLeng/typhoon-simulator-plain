import {say, t, stormText} from './i18n.js';
import {visibleSystem, systemLabel, toKnots} from './simulation.js?v=eye-42';
import {trackLabel} from './storm-identifiers.js';
import {TIME_RATES} from './weather-options.js?v=eyewall-45';
import {formatCoordinate} from './map-math.js';
import {segments,dragSheet,sliders} from './interaction.js';
import {historySearch} from './storm-history.js';

const $ = selector => document.querySelector(selector);
const places = [
  ['马尼拉','Manila',120.98,14.6], ['东京','Tokyo',139.7,35.68], ['香港','Hong Kong',114.17,22.31],
  ['上海','Shanghai',121.47,31.23], ['台北','Taipei',121.56,25.04], ['胡志明市','Ho Chi Minh City',106.7,10.77],
  ['海口','Haikou',110.33,20.03], ['关岛','Guam',144.8,13.48], ['檀香山','Honolulu',-157.86,21.3],
  ['迈阿密','Miami',-80.19,25.76], ['新加坡','Singapore',103.82,1.35], ['悉尼','Sydney',151.21,-33.87],
  ['孟买','Mumbai',72.88,19.08], ['伦敦','London',-.13,51.5], ['纽约','New York',-74,40.71],
];

export function bindAtlas(weather, labels, fly) {
  const dialog = $('#search'), query = $('#query'), list = $('#matches');
  const speed = $('#time-rate'), cursor = $('.ticks i');
  const products = [...document.querySelectorAll('[data-product]')];
  segments($('#products'),'[aria-pressed=true],.active');
  sliders($('#spawn-menu'));
  dragSheet(weather.panel,weather.panel.querySelector('.panel-title'),()=>weather.showPanel(false));
  let nextStop = null, chosenHour = null;
  $('#find kbd').textContent = /Mac/.test(navigator.platform) ? '⌘ K' : 'Ctrl K';
  for (const rate of TIME_RATES) speed.add(new Option(rate+' h/s', rate));
  speed.onchange = () => { weather.rate = Number(speed.value); weather.invalidate(); };
  const hours = [0,3,6,9,12,15,18,21,24].map(h => {
    const button = document.createElement('button');
    button.textContent = String(h).padStart(2,'0');
    button.onclick = () => {
      const now = weather.sim.hours;
      const target = Math.floor(now/24)*24+h;
      const stop = target <= now + .00001 ? target+24 : target;
      nextStop = nextStop === stop ? null : stop;
      chosenHour = nextStop === null ? null : h;
      weather.updateUI();
      if (nextStop !== null) weather.notify(say('定时暂停：','Pause at ')+stamp(stop)
        + (weather.paused ? say(' · 播放后生效',' · on resume') : ''));
    };
    $('.hours').append(button);
    return button;
  });
  const stamp = time => say('第 '+(Math.floor(time/24)+1)+' 天','Day '+(Math.floor(time/24)+1))
    +' · '+String(time%24).padStart(2,'0')+':00';

  const results = () => {
    const key = query.value.trim().toLowerCase();
    list.replaceChildren();
    const row = (title, detail, lon, lat, storm) => {
      const item = document.createElement('button'), meta = document.createElement('small');
      meta.textContent = detail;
      item.append(title,meta);
      item.onclick = () => {
        dialog.close();
        weather.pan();
        if (storm && !weather.sim.systems.some(s => s === storm && visibleSystem(s))) {
          weather.notify(say('该系统已消散','System no longer active')); return;
        }
        if (storm) weather.inspectSystem(storm.id);
        else weather.showPanel(false);
        fly(storm?.lon ?? lon, storm?.lat ?? lat, storm ? 30 : 42);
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
    if (!list.children.length) list.textContent = say('找不到结果，可输入纬度, 经度','No matches. Try latitude, longitude.');
    list.scrollTop = 0;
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
  dialog.onclick = e => { if (e.target === dialog) dialog.close(); };
  $('#find').onclick = () => {
    weather.menu.close(); weather.layerMenu.close(); weather.editor.show(false);
    query.value = ''; dialog.showModal();history.open();query.focus();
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
    schedule:()=>({nextStop,chosenHour}),
    restore(schedule){({nextStop,chosenHour}=schedule)},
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
      window.webkit?.messageHandlers?.circling?.postMessage(say('zh','en'));
      query.placeholder = say('名称、编号、存档、地点或坐标','Storm, ID, save, place or coordinates');
      query.setAttribute('aria-label',query.placeholder);
    },
    layer(id, name) {
      const quick = products.some(b=>b.dataset.product===id);
      for (const b of products) b.setAttribute('aria-pressed',String(b.dataset.product===id));
      $('#layer-toggle').classList.toggle('active',!quick);
      const short={'ir-ott':'OTT','ir-bd':'BD','ir-bw':say('黑白红外','IR B&W'),
        'day-night':say('昼夜','Day/night'),infrared:say('冷云','Cold tops')}[id]||name;
      $('#more-title').textContent = quick ? say('图层','Layers') : short;
      $('#current-layer').textContent = products.find(b=>b.dataset.product===id)?.title || short;
      $('#layer-toggle').title = name;
      $('#layer-toggle').setAttribute('aria-label',say('地图显示类型：','Map layers: ')+name);
    },
    limit(hours, advance) { return nextStop === null ? advance : Math.min(advance,nextStop-hours); },
    reached(now) {
      if (nextStop===null || now < nextStop-1e-8) return false;
      nextStop = null;
      return true;
    },
    render(now) {
      cursor.parentElement.style.setProperty('--progress', (now%24/24*100)+'%');
      for (let i=0;i<hours.length;i++) {
        const active = nextStop!==null && i*3===chosenHour;
        const hint = active ? stamp(nextStop)+say(' · 取消',' · Cancel') :
          say('到该时刻自动暂停，再点取消','Pause at next occurrence; click again to cancel');
        if (hours[i].title !== hint) {
          hours[i].title = hint;
          hours[i].setAttribute('aria-label',hours[i].textContent+':00 · '+hint);
          hours[i].setAttribute('aria-pressed',String(active));
        }
      }
    }
  };
}
