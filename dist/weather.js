import {setChoice} from './game-menu.js';
import {present,dismiss,anchor,pointOf,moveAnchor,place,trackedId} from './motion.js';
import {bindMarkup, language, say, t, stormText, eventText} from './i18n.js';
import {prefs} from './preferences.js';
import {bindRanking} from './ace-view.js';
import {modelCalendar} from './calendar.js';
import {winterColor} from './snow.js';
import {scales,renderScale} from './weather-scales.js';
import {bindAtlas} from './atlas.js';
import { Simulation, systemLabel, systemName, regionalGrade, gradeNote, isHighLatitudeSystem, visibleSystem, toKnots, pacificLongitude, windRadii } from './simulation.js?v=eye-42';
import { CloudRenderer } from './cloud-renderer.js?v=cold-towers-52';
import { formatCoordinate,project } from './map-math.js';
import { eyeStructureDetails } from './eye-morphology.js?v=eye-42';
import { EnvironmentEditor } from './environment-editor.js?v=eye-42';
import { PopupMenu } from './popup-menu.js';
import {optionSheet,headingActions} from './interaction.js';
import { MAP_LAYERS, INITIAL_RADIUS, radiusFromPosition, positionFromRadius, spawnOptions } from './weather-options.js?v=eyewall-45';
import { pressureRange } from './pressure-field.js';
import { circulationRadius } from './wind-rings.js?v=eye-42';
import { trackLabel } from './storm-identifiers.js';
import {SimulationClock,TICKS_PER_HOUR} from './cloud-clock.js';
import { isInfrared, scaleRGBA } from './satellite-scales.js?v=ott-magenta-48';
import { OTT_CHART, ottChartPixels } from './ott-chart.js';
import {precipColor,maxRate,samplePrecipitation,rateText} from './precipitation.js';

// Reuse the toolbar glyphs for the same products so the compact menu
// and the desktop selector never teach different symbols for one layer.
function layerSymbol(key){
  const id=key.startsWith('ir-')||key==='infrared'?'ir-rbtop':key;
  const path={
    'day-night':'M20 15A8.6 8.6 0 0 1 9 4 8.6 8.6 0 1 0 20 15ZM17 2v6M14 5h6',
    'sea-ice':'m3 15 4-9 5-2 4 5 2 6M2 16q2 2 5 0t5 0 5 0 5 0M4 20h16M12 4l-2 7 3-1-1 5',
    snow:'M12 2v20M3.3 7l17.4 10M3.3 17 20.7 7M9 4l3 3 3-3M9 20l3-3 3 3M4 10l3.5-.5L6 6m12 12-1.5-3.5 3.5-.5M6 18l1.5-3.5L4 14m16-4-3.5-.5L18 6',
    outbreak:'M3 6h14a2 2 0 1 0-2-2M2 11h18M6 11v7m-3-3 3 3 3-3m6-4v10m-3-3 3 3 3-3',
    humidity:'M12 2c-2 3-7 9-7 13a7 7 0 0 0 14 0c0-4-5-10-7-13ZM9 15a3 3 0 0 0 3 3',
    pressure:'M4 18a10 10 0 1 1 16 0H4ZM12 14l5-5M6 12h1m5-6v1M5 21h14',
    temperature:'M10 13V5a3 3 0 0 1 6 0v8a5 5 0 1 1-6 0ZM13 17V8M5 5h2m-2 4h2',
    ohc:'M3 16q2 2 4.5 0t4.5 0 4.5 0 4.5 0M4 20h16M7 12Q2 9 7 5m5 7Q7 8 12 2m5 10q-5-3 0-7',
    cooling:'M12 2v11m-4-4 4 4 4-4M3 16q2 2 4.5 0t4.5 0 4.5 0 4.5 0M4 20h16'
  }[id];
  const glyph=document.querySelector('#products [data-product="'+id+'"] svg')?.innerHTML;
  return '<svg class="layer-symbol" aria-hidden="true" viewBox="0 0 24 24">'+(glyph||'<path d="'+path+'"/>')+'</svg>';
}

function put(el,value){
  const next=String(value);
  if(el.textContent!==next)el.textContent=next;
}
export class WeatherSandbox {
  constructor({ canvas, studio, workspace, screenPoint, locate, follow, invalidate, isLand, elevation, makeLandMask, labels, fly }) {
    this.studio=studio;
    this.canvas = canvas; this.screenPoint = screenPoint; this.locate = locate;
    this.follow = follow; this.invalidate = invalidate;
    const demo = new URLSearchParams(location.search).get('case') === 'pacific';
    const seed = demo ? 117 : crypto.getRandomValues(new Uint32Array(1))[0];
    this.sim = new Simulation(seed, isLand, elevation);
    this.sim.agencyMode=prefs.agency;
    this.sim.populate();
    // Optional fully simulated Pacific case; regular runs retain stochastic genesis.
    if (demo) {
      Object.assign(this.sim.env,{humidity:82, shear:5, seaTemperature:30, mixedLayer:94});
      this.sim.add('disturbance',134,17,{radius:530,wind:55,organization:.9,convection:.85,warmCore:.76,eye:.52});
    }
    this.clouds = new CloudRenderer(invalidate, this.sim, makeLandMask);
    this.connectClock(this.clouds);
    this.makeLandMask=makeLandMask;
    this.paused = false; this.rate = 1; this.previousTime = null;
    this.clock = new SimulationClock(true);
    const info = document.querySelector('#info-toggle');
    info.onclick = () => {
      this.clouds.hideInfo = !this.clouds.hideInfo;
      info.setAttribute('aria-pressed', String(!this.clouds.hideInfo));
      this.clouds.showWindRings = !this.clouds.hideInfo;
      this.canvas.closest('main').classList.toggle('hide-info', this.clouds.hideInfo);
      if (this.clouds.hideInfo && !this.panel.hidden) this.showPanel(false);
      this.invalidate();
    };
    this.lastUI = -Infinity; this.lastSave = -Infinity; this.menuLocation = null; this.inspectedId = null;
    this.panel = document.querySelector('#environment-panel');
    this.menuElement = document.querySelector('#spawn-menu');
    this.layers = MAP_LAYERS; this.spawnRadius = INITIAL_RADIUS.default; this.randomRadius = false;
    const randomRadius = document.querySelector('#random-radius');
    randomRadius.addEventListener('click', () => {
      this.randomRadius = !this.randomRadius;
      randomRadius.setAttribute('aria-pressed', String(this.randomRadius));
      const slider = document.querySelector('#spawn-radius');
      slider.inert = this.randomRadius;
      slider.setAttribute('aria-disabled', String(this.randomRadius));
      this.radiusControl?.setActive(!this.randomRadius);
      document.querySelector('#spawn-radius-value').textContent = this.randomRadius
        ? '70–800 km' : this.spawnRadius + ' km';
      this.invalidate();
    });
    this.layerMenuElement = document.querySelector('#layer-menu');
    const layerGroups={cloud:['云图','Imagery'],'ir-bw':['红外色阶','Infrared scales'],
      sst:['海洋','Ocean'],wind:['大气与地表','Air & surface']};
    this.layerMenuElement.querySelector('.menu-content').innerHTML = this.layers.map(([key,title]) =>{
      const row=layerGroups[key];
      const group=row?`<div class="section-caption" role="presentation" data-cn="${row[0]}">${row[1]}</div>`:'';
      return group+`<button role="menuitemradio" aria-checked="${key === 'cloud'}" data-layer="${key}">${layerSymbol(key)}<svg class="layer-check" viewBox="0 0 24 24"><path d="m5 12 4 4L19 6"/></svg><span>${title}</span></button>`;
    }).join('');
    this.fields = document.querySelector('#environment-values');
    const fieldNames = ['海表温度', '相对湿度', '垂直风切变', '环境气压', '低层气流', 'ENSO', '副高中心', '副高强度', '海洋热含量', '26°C 水层深度', '季风槽 / 冷空气', '气温 / 凝结水'];
    fieldNames.push('积雪水当量','冷空气降温');
    const detail = document.querySelector('#environment-detail');
    this.values = fieldNames.map((name,i) => {
      const dt = document.createElement('dt'), dd = document.createElement('dd');
      dt.textContent = name; (i<3?this.fields:detail).append(dt, dd); return dd;
    });
    const rateName=document.createElement('dt'),rateValue=document.createElement('dd');
    rateName.textContent='降水强度';this.fields.append(rateName,rateValue);
    this.rainRow=[rateName,rateValue];
    bindMarkup(this.layerMenuElement); bindMarkup(this.fields);bindMarkup(detail);
    this.metrics=[...document.querySelectorAll('#system-metrics b')];
    this.quadrants=[7,10,12].map(()=>{
      const row=document.querySelector('#wind-quadrants tbody').insertRow();
      const th=document.createElement('th'); th.scope='row'; row.append(th);
      return [th,...Array.from({length:4},()=>row.insertCell())];
    });
    this.panel.addEventListener('toggle',()=>{if(!this.panel.hidden)this.updateUI()},true);
    const submit=document.getElementById('spawn-go');
    this.spawnSheet=optionSheet(this.menuElement,'[data-spawn]',item=>{
      submit.textContent=item.textContent;
      this.spawnKind=item.dataset.spawn;
      const manual=['low','disturbance','subtropical'].includes(this.spawnKind);
      this.menuElement.querySelector('.spawn-size').inert=!manual;
    });
    this.menu = new PopupMenu(this.menuElement, '#spawn-go', () => this.spawn(this.spawnKind), null, 'button');
    this.layerMenu = new PopupMenu(this.layerMenuElement, '[data-layer]', item => this.selectLayer(item.dataset.layer), () => this.setLayerExpanded(false));
    const radius = document.querySelector('#spawn-radius');
    radius.value = positionFromRadius(this.spawnRadius);
    const updateRadius = () => {
      this.spawnRadius = radiusFromPosition(radius.valueAsNumber);
      radius.setAttribute('aria-valuetext', this.spawnRadius + ' km');
      document.querySelector('#spawn-radius-value').textContent = this.spawnRadius + ' km';
    };
    radius.addEventListener('input', updateRadius); updateRadius();
    this.ranking = document.querySelector('#ranking-panel');
    const note=this.ranking.querySelector('.ranking-note');
    note.id='ranking-note';
    this.showCriteria=headingActions(document.getElementById('ranking-title'),note);
    this.updateRanking=bindRanking(this.ranking,()=>this.renderRankings(true));
    this.ranking.addEventListener('close', () => {
      document.querySelector('#ranking-toggle').setAttribute('aria-expanded','false');
    });
    document.querySelector('#ranking-toggle').addEventListener('click', () => this.showRanking());
    document.querySelector('#ranking-close').addEventListener('click', () => dismiss(this.ranking));
    document.querySelector('#pause').addEventListener('click', () => {
      this.paused = !this.paused; this.previousTime = null;
      this.canvas.dataset.simulationHours=String(this.sim.hours);
      this.lastMetrics = -Infinity;
      const button = document.querySelector('#pause');
      button.setAttribute('aria-label', t(this.paused ? '继续模拟' : '暂停模拟'));
      button.setAttribute('aria-pressed',String(this.paused));
      this.updateUI();
      invalidate();
    });
    this.atlas = bindAtlas(this, labels, fly);
    this.editor = new EnvironmentEditor(this);
    document.querySelector('#environment-edit-toggle').addEventListener('click', () => this.editor.show(!this.editor.isOpen));
    for (const id of ['weather-layer','layer-toggle']) {
      const button=document.getElementById(id);
      this.layerMenu.bindTrigger(button,()=>this.showLayers(button));
    }
    const expand=document.querySelector('#expand-storm');
    const metrics=[...document.querySelectorAll('#system-metrics button')];
    const details=document.getElementById('storm-details');
    const groups=[...details.querySelectorAll('details')];
    const reflect=()=>metrics.forEach((el,i)=>el.setAttribute('aria-expanded',
      String(!details.hidden&&(!groups[i]||groups[i].open))));
    for(const group of groups)group.addEventListener('toggle',reflect);
    this.expandStorm=open=>{
      expand.setAttribute('aria-expanded',String(open));
      details.hidden=!open;
      reflect();
      if(!open)this.clouds.probe=null;
    };
    metrics.forEach((button,i)=>button.onclick=()=>{
      if(!groups[i]){expand.click();return}
      const open=details.hidden||!groups[i].open;
      groups.forEach((group,j)=>group.open=open&&i===j);
      this.expandStorm(open);
      this.updateUI();this.invalidate();
      if(open)groups[i].scrollIntoView({block:'nearest'});
    });
    expand.onclick=()=>{
      this.expandStorm(expand.getAttribute('aria-expanded')!=='true');
      this.updateUI();this.invalidate();
    };
    document.querySelector('#close-panel').addEventListener('click', () => this.showPanel(false));
    document.querySelector('#release-storm').addEventListener('click', () => this.release());
    document.addEventListener('pointerdown', event => {
      if (!this.menuElement.contains(event.target) && this.menu?.isOpen) this.menu.close();
      if (!this.layerMenuElement.contains(event.target) && !event.target.closest('#layer-toggle,#weather-layer') && this.layerMenu?.isOpen) this.layerMenu.close();
    }, true);
    document.addEventListener('keydown', event => this.handleKeyDown(event));
    document.addEventListener('visibilitychange', () => { this.previousTime = null; if (!document.hidden) invalidate(); });
    window.addEventListener('pagehide', () => this.save());
    this.workspace=workspace;
    workspace?.attach(this,fly);
    this.refreshLanguage();
  }
  refreshLanguage() {
    this.atlas.localize();
    if(this.ranking.open)this.renderRankings(true);
    document.querySelector('#pause').setAttribute('aria-label', t(this.paused ? '继续模拟' : '暂停模拟'));
    document.querySelector('#actual-rate').textContent = this.paused ? t('已暂停') : say('实际 ','Actual ')+this.clock.actualRate.toFixed(1)+'h/s';
    document.querySelector('#notification').hidden = true;
    this.lastMetrics = -Infinity;
    this.editor.sync();
    this.selectLayer(this.clouds.layer);
    this.updateUI();
  }
  get running() { return !this.studio?.blocked() && !this.paused && !document.hidden; }
  handleKeyDown(event) {
    if(this.studio?.blocked()||event.defaultPrevented)return;
    if (event.target?.closest?.('#search')) return;
    if (event.key?.toLowerCase() === 'h' && !event.repeat && !event.ctrlKey && !event.metaKey && !event.altKey
      && !event.target?.closest?.('input,select,textarea,[contenteditable="true"],dialog')) {
      document.querySelector('#info-toggle').click();
      return;
    }
    if (event.key === 'Shift' && !event.repeat && !event.defaultPrevented
      && !event.target?.closest?.('input,textarea,[contenteditable="true"]')) {
      this.beginIntervention();
    } else if (event.key === 'Escape' && !event.isComposing) {
      event.preventDefault();
      if(!event.repeat)this.escapeMap();
    }
  }
  escapeMap() {
    // Escape also releases steering/camera ownership when closing a panel.
    this.release();
    if (this.editor?.events?.picking) this.editor.events.finish();
    else if (this.ranking.open) dismiss(this.ranking);
    else if (this.layerMenu?.isOpen) this.layerMenu.close();
    else if (this.editor.isOpen) this.editor.show(false);
    else if (this.menu?.isOpen) this.menu.close();
    else if (!this.panel.hidden) this.showPanel(false);
    else this.atlas?.collapse();
  }
  inspectSystem(id,source) {
    const system = this.sim.systems.find(s => s.id === id && visibleSystem(s));
    if (!system) return;
    // Inspection must not alter the trajectory, grab the camera, or keep
    // steering a previously selected storm while the new data is displayed.
    this.sim.release(); this.inspectedId = id;
    this.menu?.close(); this.layerMenu?.close(); this.showPanel(true,source);
    this.updateUI(); this.invalidate();
  }
  beginIntervention() {
    if (this.inspectedId === null || this.editor.isOpen || this.ranking.open) return false;
    const system = this.sim.systems.find(s => s.id === this.inspectedId && visibleSystem(s));
    if (!system || isHighLatitudeSystem(system)) return false;
    this.menu?.close(); this.layerMenu?.close(); this.editor.show(false);
    this.ranking?.close(); this.showPanel(false);
    this.sim.select(system.id);
    this.updateUI(); this.invalidate();
    return true;
  }
  setLayerExpanded(open) {
    for (const id of ['weather-layer','layer-toggle']) document.querySelector(`#${id}`).setAttribute('aria-expanded',String(open));
  }
  showLayers(trigger) {
    if (!this.layerMenu) return;
    if (this.layerMenu.isOpen) { this.layerMenu.close(); return; }
    this.menu?.close(); this.editor.show(false);
    const r = trigger.getBoundingClientRect();
    this.layerMenu.open(r.left, r.bottom, trigger, r.top);
    this.setLayerExpanded(true);
  }
  selectLayer(layer) {
    const choice = this.layers.find(([key]) => key === layer); if (!choice) return;
    this.clouds.layer = layer;
    this.atlas.layer(layer,t(choice[1]));
    this.canvas.closest('.map-shell').dataset.cloudLayer = layer;
    const legend = document.querySelector('#cloud-product-legend');
    const conv = layer === 'convection', ir = isInfrared(layer), solar = layer === 'day-night';
    const rain=layer==='precipitation';
    const snow=layer==='snow',winter=snow||layer==='outbreak',numeric=scales[layer];
    this.rainRow.forEach(el=>el.hidden=!rain);
    legend.hidden = !(conv || ir || solar || rain || winter || numeric || layer === 'pressure'); legend.dataset.product = layer;
    legend.textContent = rain ? say('降水 · 模拟水当量 mm/h，青色为雪，灰白色为云。','Precipitation · Simulated mm/h water equivalent. Cyan: snow. Grey: clouds.')
      : conv ? t('根据上升凝结和云水估算活跃度；灰色为不活跃云，不是雷达回波。')
      : solar ? t('金线为晨昏线。日侧看可见光云水，夜侧看热红外，冷云顶更亮。时间为模拟 UTC。')
      : layer === 'infrared' ? t('模拟亮温：深红是冷云顶，较暖的云呈浅色到绿色，+8 °C 及以上透明。')
      : t('同一时刻的模拟红外亮温，仅改变增强色表；非实测卫星资料。');
    const scale = document.querySelector('#satellite-scale');
    scale.hidden = !(conv || ir || solar || rain || winter || numeric);
    scale.toggleAttribute('data-precip',rain);
    scale.toggleAttribute('data-ott-chart', layer === 'ir-ott');
    scale.querySelector('canvas').hidden = solar;scale.querySelector('small').hidden = solar;
    if (solar) scale.querySelector('strong').textContent = t('昼夜 · 金线为晨昏线（模拟 UTC）');
    if(rain){
      const strip=scale.querySelector('canvas');
      strip.width=320;
      const ctx=strip.getContext('2d');
      for(let x=0;x<320;x++){
        const snow=x>=256;
        const value=maxRate*(snow?((x-256)/64)**2:(x/256)**2);
        const [r,g,b]=precipColor(Math.max(.05,value),snow);
        ctx.fillStyle='rgb('+[r,g,b].join(',')+')';ctx.fillRect(x,0,1,1);
      }
      scale.querySelector('strong').textContent=say('雨','Rain');
      const ticks=[say('小','Light'),say('中','Moderate'),say('大','Heavy')];
      scale.querySelectorAll('small span').forEach((s,i)=>s.textContent=ticks[i]);
      scale.dataset.snow=say('雪','Snow');
      scale.setAttribute('aria-label',legend.textContent);
    } else if(numeric){
      renderScale(scale,layer,t(choice[1]));
      legend.textContent=scale.getAttribute('aria-label');
    } else if (winter) {
      legend.textContent=snow?say('地面积雪水当量（mm），常年冰盖为白色。当前降雪请看「降水」。',
        'Ground snow in mm of water equivalent. White includes ice sheets. See Precipitation for falling snow.')
        :say('冷空气造成的模拟降温，不是当地实测气温。','Simulated cooling from cold outbreaks, not absolute air temperature.');
      scale.querySelector('strong').textContent=snow?say('积雪水当量 · mm','Snow water equivalent · mm'):say('冷空气降温 · °C','Cold air cooling · °C');
      const strip=scale.querySelector('canvas');
      strip.width=240;
      const ctx=strip.getContext('2d');
      for(let i=0;i<240;i++){
        const [r,g,b]=winterColor(snow,(snow?60:18)*i/239);
        ctx.fillStyle='rgb('+[r,g,b].join(',')+')';ctx.fillRect(i,0,1,1);
      }
      scale.querySelectorAll('small span').forEach((s,i)=>s.textContent=(snow?['0','30','60+']:['0','9','18+'])[i]);
      scale.setAttribute('aria-label',legend.textContent);
    } else if (layer === 'ir-ott') {
      scale.querySelector('strong').textContent = 'ENHANCED INFRARED / OTT';
      const strip = scale.querySelector('canvas');
      if (strip.width !== OTT_CHART.width) strip.width = OTT_CHART.width;
      strip.getContext('2d').putImageData(new ImageData(ottChartPixels(), OTT_CHART.width, 1), 0, 0);
      scale.querySelectorAll('small span').forEach((span, i) => { span.textContent = OTT_CHART.ticks[i]; });
    } else if (conv || ir) {
      scale.querySelector('strong').textContent = t(choice[1]) + ' · ' + t(conv ? '模拟活跃度' : '模拟亮温 °C');
      const strip = scale.querySelector('canvas');
      if (strip.width !== 261) strip.width = 261;
      const ctx = strip.getContext('2d');
      const warm=layer==='infrared'?8:40, cold=-90;
      ctx.clearRect(0,0,strip.width,strip.height);
      for (let x=0;x<strip.width;x++) {
        const f=x/(strip.width-1);
        const [r,g,b,a]=scaleRGBA(layer,conv?f:warm+(cold-warm)*f);
        ctx.fillStyle=`rgba(${r},${g},${b},${a/255})`;
        ctx.fillRect(x,0,1,1);
      }
      const ticks = conv ? ['弱','0.5','强'] : [`+${warm}`,`−${-(warm+cold)/2}`,`−${-cold}`];
      scale.querySelectorAll('small span').forEach((span,i)=>{span.textContent=t(ticks[i]);});
    }
    if(!rain&&!winter&&!numeric)scale.setAttribute('aria-label',t('模拟云图色标'));
    document.querySelector('#weather-layer').textContent = `${say("图层：","Layer: ")}${t(choice[1])} ▾`;
    for (const item of this.layerMenuElement.querySelectorAll('[data-layer]')) item.setAttribute('aria-checked',String(item.dataset.layer === layer));
    if (layer === 'pressure') this.updatePressureLegend();
    this.invalidate();
  }
  updatePressureLegend() {
    const [min,max] = this.clouds.pressureRange || pressureRange(this.sim.systems);
    document.querySelector('#cloud-product-legend').textContent = say(`气压 ${min}—${max} hPa · 蓝色较低，橙色较高 · 包含气旋与高压（模拟）`, `Pressure ${min}–${max} hPa · Blue: lower, orange: higher · Cyclones and highs (simulated)`);
  }
  showRanking() {
    this.menu.close(); this.layerMenu.close(); this.showPanel(false); this.editor.show(false);
    this.showCriteria(false);this.renderRankings(true); present(this.ranking,document.getElementById('ranking-toggle'));
    document.querySelector('#ranking-toggle').setAttribute('aria-expanded', 'true');
    document.querySelector('#ranking-close').focus({ preventScroll:true });
  }
  renderRankings(force=false) {
    if(!this.updateRanking(this.sim,force))return;
    const rows = document.querySelector('#ranking-rows');
    const records = this.sim.rankings;
    rows.replaceChildren();
    if (!records.length) {
      const empty = document.createElement('p'); empty.className = 'ranking-empty';
      const symbol = document.querySelector('#ranking-toggle svg').cloneNode(true);
      symbol.setAttribute('aria-hidden','true');
      empty.append(symbol,t('还没有结束生命周期的气旋。')); rows.append(empty); return;
    }
    for (const [index, record] of records.entries()) {
      const row = document.createElement('article'); row.className = 'ranking-row';
      const rank = document.createElement('span'); rank.textContent = String(index + 1).padStart(2, '0');
      const title = document.createElement('div'), name = document.createElement('strong'), detail = document.createElement('small');
      const issued=record.bulletins?.reduce((peak,item)=>!peak||item.minKnots>=peak.minKnots?item:peak,null);
      name.textContent = [t(trackLabel(record)), record.stormName,
        issued?say('最高定级：','Highest issued: ')+t(issued.grade):t(record.name)].filter(Boolean).join(' · ');
      detail.textContent = `${say("持续 ","Duration: ")}${(record.endHour - record.startHour).toFixed(1)} ${say("小时","h")} · ${t(record.reason)}`;
      const credit=this.sim.ace.records.get(record.id);
      if(credit)detail.textContent+=' · ACE '+credit.total.toFixed(2);
      title.append(name, detail);
      const result = document.createElement('div'); result.className = 'ranking-result';
      const wind = document.createElement('strong'), pressure = document.createElement('small');
      wind.textContent = `${record.peakKnots} kt`; pressure.textContent = `${record.minimumPressure.toFixed(1)} hPa`;
      if (record.gradeColor) wind.style.color = issued?.color||record.gradeColor;
      if (record.gradeNote) row.title = t(record.gradeNote);
      result.append(wind, pressure); row.append(rank, title, result); rows.append(row);
    }
  }
  connectClock(clouds){
    clouds.onPublish=()=>{
      if(this.clouds!==clouds||this.rate<6||!this.running)return;
      const now=performance.now();
      this.advanceClock(now);
      if(this.running)clouds.update(now,true);
    };
  }
  advanceClock(time) {
    time=Math.max(time,this.previousTime??time);
    const elapsed = this.previousTime === null ? 0 : Math.min(.25, Math.max(0, (time - this.previousTime) / 1000));
    this.previousTime = time;
    // Camera/controls remain on the display clock. Circulation integrates on
    // fixed 150-second ticks, not 120 full-system scans per second.
    this.physicsElapsed = (this.physicsElapsed || 0) + (this.running ? elapsed : 0);
    if (this.running && this.clouds.fieldHours!==undefined && this.physicsElapsed >= (this.rate >= 6 ? 0 : 1 / 24)) {
      // Back-pressure keeps circulation and moist-field time together on slow devices.
      // Never let the visible numerical atmosphere fall hours/days behind the markers.
      const advance = this.atlas.limit(this.sim.hours, this.clock.advance(this.physicsElapsed, this.rate, true, this.sim.hours, this.clouds.fieldHours ?? 0));
      const started = performance.now();
      if (advance > 1e-8) {
        const count=Math.max(1,Math.ceil(advance*TICKS_PER_HOUR-1e-8));
        for(let i=0;i<count;i++)this.sim.step(advance/count);
      }
      if (this.atlas.reached(this.sim.hours)) document.querySelector('#pause').click();
      if(advance>0 && prefs.hold)this.workspace?.detection();
      this.physicsPeakMs = Math.max(this.physicsPeakMs || 0, performance.now() - started);
      this.physicsElapsed = 0;
    }
    if (!this.running) { this.physicsElapsed = 0; this.clock.advance(0, this.rate, false, this.sim.hours, 0); }
  }
  update(time){
    const dt=Math.min(.08,Math.max(0,(time-(this.followTime??time))/1000));
    this.followTime=time;
    this.advanceClock(time);
    this.clouds.paused = !this.running;
    this.clouds.requestedRate = this.rate;
    this.clouds.update(time);
    // Diagnostics and DOM labels are not an animation clock. Rewriting all
    // of them on every display frame also woke layout while a menu was held.
    if (!this.running || time - (this.lastMetrics ?? -Infinity) >= 250) {
      this.lastMetrics = time;
      this.canvas.dataset.cloudFrames = String(this.clouds.frameCount);
      this.canvas.dataset.cloudWorkerFrames = String(this.clouds.workerFrames || 0);
      this.canvas.dataset.renderedLayer = this.clouds.lastLayer || '';
      this.canvas.dataset.cloudHours = String(this.clouds.lastHours);
      this.canvas.dataset.cloudKernel = this.clouds.kernel || 'initializing';
      this.canvas.dataset.cloudLanes = String(this.clouds.lanes || 1);
      this.canvas.dataset.cloudWorkMs = String(this.clouds.workMs || 0);
      this.canvas.dataset.cloudWorkMeanMs = String(this.clouds.workMeanMs || 0);
      this.canvas.dataset.cloudDetailCount = String(this.clouds.patches.length);
      this.canvas.dataset.simulationHours = String(this.sim.hours);
      this.canvas.dataset.simulationStepPeakMs = String(this.physicsPeakMs || 0);
      this.canvas.dataset.simulationActualRate = String(this.clock.actualRate);
      this.canvas.dataset.simulationTargetRate = String(this.rate);
      const rate = document.querySelector('#time-rate');
      rate.title = say(`目标 ${this.rate}h/s · 实际 ${this.clock.actualRate.toFixed(1)}h/s（保留完整网格与物理步长）`,`Target ${this.rate} h/s · Actual ${this.clock.actualRate.toFixed(1)} h/s (full grid and solver steps)`);
      put(document.querySelector('#actual-rate'),this.running
        ? `${say("实际 ","Actual ")}${this.clock.actualRate.toFixed(1)}h/s` : t('已暂停'));
      this.physicsPeakMs = 0;
    }
    const lastEvent = this.sim.events.at(-1);
    if (lastEvent && lastEvent !== this.lastEvent) { this.lastEvent = lastEvent; this.notify(lastEvent.message); }
    const selected = this.sim.systems.find(s => s.id === this.sim.selectedId);
    if (selected) {
      const shown=this.clouds.displayed(selected);
      this.follow(shown.lon, shown.lat, dt);
    }
    if (!this.running || time - this.lastUI > 250 || this.lastSelectedUI !== this.sim.selectedId) {
      this.lastUI = time; this.lastSelectedUI = this.sim.selectedId; this.updateUI();
    }
    if (this.running && time-this.lastSave > 30000) { this.lastSave = time; this.save(); }
  }
  draw(context, scale, width, height, drawCartography) {
    const visible=this.clouds.draw(context, this.sim, this.screenPoint, scale, width, height, drawCartography);
    // Use the actual exposure, including camera motion and interpolation.
    // The animation still has a subject while the inspector is closing,
    // even though inspection and manual steering have already ended.
    const id=trackedId(this.panel);
    if(id!=null){
      const storm=visible?.find(s=>s.id===id);
      if(storm)moveAnchor(this.panel,this.screenPoint(storm.lon,storm.lat));
    }
    if(this.menu.isOpen&&this.menuLocation)
      moveAnchor(this.menuElement,this.screenPoint(this.menuLocation.longitude,this.menuLocation.latitude));
    this.editor.events.draw(context,scale,width);
  }
  showPanel(show,source) {
    const opening=show&&this.panel.hidden;
    const storm=show&&this.clouds.displayed(this.sim.systems.find(s=>s.id===this.inspectedId));
    const origin=storm?this.screenPoint(storm.lon,storm.lat):pointOf(source);
    if(!show&&!this.panel.hidden){
      const live=trackedId(this.panel)==null&&this.clouds.displayed(this.sim.systems.find(s=>s.id===this.inspectedId));
      if(live)anchor(this.panel,this.screenPoint(live.lon,live.lat),live.id);
      else place(this.panel);
    }
    if (show) { this.editor?.show(false); this.menu.close(); this.layerMenu.close(); }
    else this.inspectedId = null;
    if(!show)this.studio?.stormActions(null);
    if(show && this.panel.hidden){
      this.expandStorm(false);
      this.panel.scrollTop=0;
    }
    this.panel.hidden = !show;
    this.updateUI();
    if(show){
      // A search result or sidebar row launches from the actual button.
      // Don't teleport halfway across the map when the camera starts flying.
      const button=opening&&pointOf(source);
      anchor(this.panel,button||origin,button?undefined:storm?.id);
      if(button&&storm){
        const reveal=this.panel.getAnimations().find(a=>a.transitionProperty==='transform');
        const attach=()=>{
          if(this.inspectedId!==storm.id||this.panel.hidden||trackedId(this.panel)!=null)return;
          const current=this.clouds.displayed(this.sim.systems.find(s=>s.id===storm.id));
          if(current)anchor(this.panel,this.screenPoint(current.lon,current.lat),current.id);
        };
        if(reveal)reveal.finished.then(attach,()=>{});
        else attach();
      }
    }
    this.invalidate();
  }
  release() { this.sim.release(); this.updateUI(); this.invalidate(); }
  pan() { this.menu?.close(); this.layerMenu?.close(); this.release(); }
  move(position) {
    if (this.ranking.open) return;
    if (this.menu.isOpen || this.layerMenu.isOpen || this.editor.isOpen) return;
    const selected = this.sim.systems.find(s => s.id === this.sim.selectedId);
    if (!selected || isHighLatitudeSystem(selected)) return;
    const center = this.screenPoint(selected.lon, selected.lat);
    const dx = position.x - center.x, dy = center.y - position.y;
    if (Math.hypot(dx, dy) > 26) this.sim.steer(dx, dy);
    this.invalidate();
  }
  tap(position, onEmpty) {
    if(this.editor.events.picking){this.editor.events.finish(this.locate(position));return}
    if (this.layerMenu.isOpen) { this.layerMenu.close(); return; }
    const nearest = this.sim.systems.filter(visibleSystem).map(s => {
      const shown=this.clouds.displayed(s);
      const p = this.screenPoint(shown.lon, shown.lat); return { s, distance: Math.hypot(p.x - position.x, p.y - position.y) };
    }).sort((a, b) => a.distance - b.distance)[0];
    if (nearest?.distance < 24) {
      this.inspectSystem(nearest.s.id); return;
    }
    if (this.editor.isOpen) { this.editor.show(false); return; }
    if (!this.panel.hidden) { this.showPanel(false); return; }
    if (this.sim.selectedId !== null) { this.move(position); return; }
    if (onEmpty) { onEmpty(position); return; }
    this.offerSpawn(position);
  }
  offerSpawn(position) {
    this.menuLocation = this.locate(position);
    this.menuLocation.longitude = pacificLongitude(this.menuLocation.longitude);
    if (Math.abs(this.menuLocation.latitude) > 85) {
      this.notify(t('墨卡托模拟范围为南北纬 85° 之间')); return;
    }
    this.spawnSheet.reset();
    document.getElementById('spawn-point').textContent=formatCoordinate(this.menuLocation.longitude,this.menuLocation.latitude);
    this.menu.open(position.x, position.y, this.canvas);
  }
  spawn(kind) {
    if (!this.menuLocation) return;
    const { longitude, latitude } = this.menuLocation;
    if (kind === 'disturbance' && this.sim.isLand(longitude, latitude)) {
      this.notify(t('热带扰动需要海面；陆地上可以生成云团')); return;
    }
    const options = spawnOptions(kind, this.spawnRadius, this.randomRadius ? this.sim.rng : null);
    const created = this.sim.add(kind === 'low' ? 'disturbance' : kind, longitude, latitude, options);
    if (created) { this.canvas.dataset.lastSpawnRadius = String(created.radius); this.canvas.dataset.lastSpawnKind = kind; }
    if (!created) this.notify(t('当前已达 160 个环流候选的计算上限'));
    else this.notify(kind === 'cloud' ? t('云团已生成，将随环境演变')
      : [stormText(systemLabel(created)) + say('已生成',' created'), options.customRadius ? say('环流 ','Circulation: ') + created.birthRadius + ' km' : '', t('点击中心查看')].filter(Boolean).join(' · '));
    this.updateUI(); this.save(); this.invalidate();
  }
  notify(message) {
    const element = document.querySelector('#notification');
    element.textContent = eventText(message); element.hidden = false;
    clearTimeout(this.notificationTimer);
    this.notificationTimer = setTimeout(() => { element.hidden = true; this.invalidate(); }, 2600);
    this.invalidate();
  }
  get southernView() {
    const view = this.clouds.view;
    return !!view && view.north + view.south < 0;
  }
  updateUI() {
    this.workspace?.refresh();
    if (this.ranking.open) this.renderRankings();
    if (this.clouds.layer === 'pressure') this.updatePressureLegend();
    const minutes = Math.floor(this.sim.hours * 60 + 1e-6);
    this.atlas.render(this.sim.hours);
    const days = Math.floor(minutes / 1440);
    const south = this.southernView;
    const calendar = document.querySelector('#sim-calendar');
    const {label} = modelCalendar(this.sim.env.seasonDay, days, south, language);
    if (calendar.textContent !== label) {
      calendar.textContent = label;
      if (this.editor.isOpen) this.editor.sync();
      calendar.title = south ? say('地图中心 · 南半球','Map center · Southern Hemisphere')
        : say('地图中心 · 北半球','Map center · Northern Hemisphere');
    }
    put(document.querySelector('#sim-day'),say('第 ' + (days + 1) + ' 天', 'Day ' + (days + 1)));
    put(document.querySelector('#sim-time'),String(Math.floor(minutes / 60) % 24).padStart(2,'0') + ':' + String(minutes % 60).padStart(2,'0'));
    const storms = this.sim.systems.filter(visibleSystem);
    if (this.clouds.error && this.reportedError !== this.clouds.error) {
      this.reportedError = this.clouds.error;
      this.notify(t('云场计算异常 · 请刷新'));
    }
    if (this.inspectedId !== null && !storms.some(s => s.id === this.inspectedId)) {
      this.inspectedId = null;
      this.panel.hidden = true;
      this.studio?.stormActions(null);
    }
    const selected = this.clouds.displayed(this.sim.systems.find(s => s.id === (this.sim.selectedId ?? this.inspectedId)));
    this.canvas.dataset.systemCount = String(this.sim.systems.length);
    this.canvas.dataset.selectedStorm = selected ? String(selected.id) : '';
    this.canvas.dataset.intervenedStorm = this.sim.selectedId === null ? '' : String(this.sim.selectedId);
    const status = document.querySelector('#selected-status');
    status.hidden = !selected || this.sim.selectedId === null;
    document.querySelector('#steering').hidden = status.hidden;
    document.querySelector('#steer').hidden = !selected || isHighLatitudeSystem(selected) || !status.hidden;
    if (selected) {
      let wind = status.querySelector('.selected-wind');
      if (!wind) { wind = document.createElement('span'); wind.className = 'selected-wind'; status.replaceChildren(wind, document.createTextNode('')); }
      wind.textContent = `${Math.round(toKnots(selected.wind))} kt`;
      wind.style.color = regionalGrade(selected)?.color || 'inherit';
      status.title = `${stormText(systemLabel(selected))} · ${t(gradeNote(selected))}`;
      status.setAttribute('aria-label', `${stormText(systemLabel(selected))}${say("，",", ")}${Math.round(toKnots(selected.wind))} ${say("节，","kt, ")}${Math.round(selected.pressure)} ${say("百帕，","hPa, ")}${selected.speed.toFixed(1)} ${say("公里每小时","km/h")}`);
      status.lastChild.textContent = ` · ${Math.round(selected.pressure)} hPa · ${selected.speed.toFixed(1)} km/h`;
    }
    // The docked wind/speed display above stays live. Closed inspectors need
    // neither quadrant diagnostics nor worker round-trips for pointer sampling.
    if (this.panel.hidden || !selected) { this.clouds.probe = null; return; }
    this.studio?.stormActions(!isHighLatitudeSystem(selected) ? selected : null);
    const point = selected;
    const code=isHighLatitudeSystem(selected)&&!selected.trackCode?'':t(trackLabel(selected));
    const identity=[code,selected.stormName].filter(Boolean).join(' · '),title=document.getElementById('system-title'),grade=stormText(systemName(selected));
    put(title.firstElementChild,identity||grade);
    put(title.querySelector('i'),identity?' · ':'');
    put(title.lastElementChild,identity?grade:'');
    const summary=document.querySelector('#system-summary');
    const windGroup=document.querySelector('#wind-group'),airGroup=document.querySelector('#atmosphere-group');
    const viewing=selected?.id??null;
    if(this.inspectorKey!==viewing){
      if(this.inspectorKey!=null)this.expandStorm(false);
      this.inspectorKey=viewing;
      airGroup.open=false;
      windGroup.open=false;
      document.querySelector('#storm-details').scrollTop=0;
    }
    document.querySelector('#system-metrics').hidden=windGroup.hidden=false;
    const wind=Math.round(toKnots(selected.wind)),actual=selected.wind.toFixed(1);
    put(this.metrics[0],wind);put(this.metrics[1],Math.round(selected.pressure));put(this.metrics[2],selected.speed.toFixed(1));
    this.metrics[0].parentElement.title=actual+' m/s · '+say('1 分钟平均','1 min mean');
    summary.hidden=false;
    const phase=selected.absorbedBy?say('正在被吞并','Merging'):selected.fuji>.1?say('双涡作用','Binary interaction'):'';
    const credit=this.sim.ace.records.get(selected.id);
    const energy=credit?(this.sim.ace.since?say('续算 ACE ','Partial ACE '):'ACE ')+credit.total.toFixed(2):'';
    put(summary,[formatCoordinate(point.lon,point.lat),actual+' m/s '+say('（1 分钟）','(1 min)'),energy,phase].filter(Boolean).join(' · '));
    put(document.querySelector('#circulation-value'),Math.round(circulationRadius(selected))+' km');
    if(document.querySelector('#storm-details').hidden){this.clouds.probe=null;return}
    document.querySelector('#release-storm').hidden = this.sim.selectedId === null;
    if(windGroup.open){
      windRadii(selected).forEach((radii,i)=>{
        const row=this.quadrants[i],level=[7,10,12][i];
        put(row[0],say(level+'级','F'+level));
        for(let j=0;j<4;j++)put(row[j+1],Math.round(radii[j])||'—');
      });
      const eye=isHighLatitudeSystem(selected)?'':say('风眼组织度 ','Eye organization ')+
        Math.round((selected.eye||0)*100)+'%'+eyeStructureDetails(selected,language)+'\n';
      put(document.querySelector('#wind-radii'),eye+say('四象限模拟半径 · 7 / 10 / 12 级：13.9 / 24.5 / 32.7 m/s。环流半径不对应固定风速。',
        'Simulated quadrants · F7 / 10 / 12: 13.9 / 24.5 / 32.7 m/s. Circulation has no fixed wind threshold.'));
    }
    if(!airGroup.open){this.clouds.probe=null;return}
    const e = this.sim.environmentAt(point.lon, point.lat);
    this.clouds.probe = { lon: point.lon, lat: point.lat };
    const grid = this.clouds.inspection;
    if(this.clouds.layer==='precipitation'){
      const rain=this.clouds.rain;
      const p=project(point.lon,point.lat);
      this.rainRow[1].textContent=rain?rateText(samplePrecipitation(rain,.5+p.x/(2*Math.PI),(p.y-rain.top)/rain.span)[0])+' mm/h':'—';
    }
    if (grid && Math.hypot(grid.lon - point.lon, grid.lat - point.lat) < 1) Object.assign(e, {
      sst: grid.sst, humidity: grid.humidity, shear: grid.shear, pressure: grid.pressure, ohc: grid.ohc,
      temperature: grid.temperature, water: grid.water,
    });
    const enso = e.enso > .5 ? '厄尔尼诺' : e.enso < -.5 ? '拉尼娜' : '中性';
    const data = [`${e.sst.toFixed(1)} °C`, `${Math.round(selected?.fieldHumidity ?? e.humidity)} %`, `${e.shear.toFixed(1)} m/s`, `${e.pressure.toFixed(0)} hPa`, `${Math.hypot(e.u, e.v).toFixed(1)} km/h`, `${t(enso)} ${e.enso > 0 ? '+' : ''}${e.enso.toFixed(1)}`, `${e.ridgeLon.toFixed(1)}°E ${e.ridgeLat.toFixed(1)}°N`, `${this.sim.env.ridgePressure.toFixed(0)} hPa`, `${e.ohc.toFixed(1)} kJ/cm²`, `${Math.round(e.depth26)} m`, `${Math.round(e.trough * 100)}% / ${Math.round(e.cold * 100)}%`];
    data.push(`${e.temperature.toFixed(1)}°C / ${(e.water ?? selected?.convection ?? 0).toFixed(2)} g/kg`);
    const local=grid && Math.hypot(grid.lon-point.lon,grid.lat-point.lat)<1;
    data.push(local&&grid.snowpack!=null ? grid.snowpack.toFixed(1)+' mm'+(grid.ice?say(' · 冰盖',' · Ice sheet'):'') : '—',
      e.outbreak.toFixed(1)+' °C'+(e.outbreak>=10?say(' · 寒潮',' · Cold wave'):''));
    data.forEach((value, i) => { put(this.values[i],value); });
    const extra = document.querySelector('#diagnostics');
    extra.hidden = !selected || isHighLatitudeSystem(selected) || !Number.isFinite(selected.ventilation);
    if (!extra.hidden) {
      const metrics = [
        [say('热力潜力','Thermal potential'), toKnots(selected.thermalCapacity).toFixed(1)+' kt'],
        [say('通风修正后','Ventilated potential'), toKnots(selected.ventilatedCapacity).toFixed(1)+' kt'],
        [say('入流湿度','Inflow RH'), Math.round(selected.inflowHumidity)+'%'],
        [say('海面降温','Ocean cooling'), selected.coldWake.toFixed(2)+' °C']
      ];
      metrics.forEach(([key,value],i)=>{
        if(!extra.children[i*2])extra.append(document.createElement('dt'),document.createElement('dd'));
        put(extra.children[i*2],key);put(extra.children[i*2+1],value);
      });
    }
    document.querySelector('#seed-info').textContent = `${say("种子 ","Seed ")}${this.sim.seed.toString(16).toUpperCase()} · ${say("NOAA 1991–2020 气候背景 · 非实况","NOAA 1991–2020 climate · not observations")}`;
  }
  async checkpoint(){
    if(this.running)throw Error('Pause before saving');
    const atmosphere=await this.clouds.checkpoint();
    const {showWindRings,hideInfo,layer}=this.clouds;
    return {version:1,atmosphere,simulation:this.sim.checkpoint(),layer,showWindRings,hideInfo,
      initial:this.editor.initialEnvironment,rate:this.rate,schedule:this.atlas.schedule()};
  }
  async restore(save){
    if(save.version!==1||!this.layers.some(([key])=>key===save.layer)
       ||![save.view?.x,save.view?.y,save.view?.zoom].every(Number.isFinite))throw Error('Invalid save');
    const sim=Simulation.resume(save.simulation,this.sim.isLand,this.sim.elevation);
    const clouds=new CloudRenderer(()=>{},sim,this.makeLandMask,save.atmosphere,this.clouds.collecting);
    clouds.layer=save.layer;
    clouds.paused=true;
    // Don't replace the current world until the new worker has rendered it.
    try{
      clouds.update(performance.now());
      const deadline=performance.now()+15000;
      while(!clouds.workerFrames){
        if(clouds.error||performance.now()>deadline)throw Error('Could not resume atmosphere');
        await new Promise(done=>setTimeout(done,20));
      }
    }catch(error){clouds.dispose();throw error}
    this.clouds.dispose();
    this.sim=sim;this.clouds=clouds;clouds.invalidate=this.invalidate;
    this.workspace?.reset();
    this.connectClock(clouds);
    this.menu.close();this.layerMenu.close();this.editor.show(false);
    this.inspectedId=null;this.showPanel(false);
    this.editor.initialEnvironment=save.initial;
    this.editor.events.custom=false;
    this.atlas.restore(save.schedule);
    this.previousTime=null;this.physicsElapsed=0;
    this.clock=new SimulationClock(true);
    this.rate=save.rate;setChoice(document.querySelector('#time-rate'),save.rate);
    clouds.hideInfo=!save.hideInfo;
    document.querySelector('#info-toggle').click();
    if(!this.paused)document.querySelector('#pause').click();
    this.refreshLanguage();
    this.update(performance.now());
    this.invalidate();
  }
  save() {
    try { localStorage.setItem('typhoon-plain:last-numerical-state', JSON.stringify(this.sim.snapshot())); }
    catch { /* Storage denial/quota never stops the simulation. */ }
  }
}
