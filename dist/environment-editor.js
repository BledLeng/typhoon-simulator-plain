import {anchor,place} from './motion.js';
import {bindMarkup, language, say, t} from './i18n.js';
import {modelCalendar} from './calendar.js';
import { ENV_CONTROLS, setEnvironmentValue } from './environment-config.js?v=global-39';

import {EventComposer} from './event-composer.js';
const groups = ['基础', '环流', '事件'];
const specs=ENV_CONTROLS;
// Use the same baseline and weight as the map toolbar. The value, not
// the whole row, keeps the accent colour as it changes during a drag.
const glyphs={
  backgroundPressure:'M3 18a10 10 0 1 1 18 0M6 14h1m1-5 1 1m3-3v1m5 6h1m-6 1 4-5m-4 5a1 1 0 1 0 .01 0',
  seaTemperature:'M2 16q2.5-3 5 0t5 0m-10 4q2.5-3 5 0t5 0M15 12V5a2 2 0 0 1 4 0v7a4 4 0 1 1-4 0Z',
  airOffset:'M7 13V5a3 3 0 0 1 6 0v8a5 5 0 1 1-6 0ZM10 17v-6m7-5h4m-4 4h2',
  humidity:'M12 2C9 7 5 11 5 15a7 7 0 1 0 14 0c0-4-4-8-7-13ZM8.5 15a3.5 3.5 0 0 0 3 3',
  shear:'M3 8h17l-4-4M21 16H4l4 4',
  mixedLayer:'M2 6q2.5-3 5 0t5 0 5 0 5 0M3 13h18M3 19h18',
  genesisMultiplier:'M19 5C5 0-1 17 10 18c7 1 9-10 1-9-4 .5-4 6 0 6m-6 4c12 8 23-9 11-13',
  seasonDay:'M5 5h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V7q0-2 2-2ZM8 3v4m8-4v4M3 10h18M8 15h2',
  upperCold:'M12 2v20M3 7l18 10M3 17 21 7M9 4l3 3 3-3M9 20l3-3 3 3',
  monsoon:'M3 8h9a3 3 0 1 0-3-3M2 12h17a2 2 0 1 0-2-2M4 16h10a3 3 0 1 1-3 3',
  ridgePressure:'M6 19V5M18 19V5M6 12h12',
  ridgeLongitude:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM12 2c-6 5-6 15 0 20 6-5 6-15 0-20Z',
  ridgeLatitude:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM4 7h16M2 12h20M4 17h16',
  ridgeMobility:'M2 12h20M7 7l-5 5 5 5M17 7l5 5-5 5',
  polarStrength:'M2 12a10 10 0 0 1 19-4l-5-1m5 5a10 10 0 0 1-18 5l5 1m0-6a4 4 0 1 0 8 0 4 4 0 1 0-8 0',
  polarDisplacement:'M5 19 19 5M10 5h9v9M3 13a8 8 0 0 0 8 8',
  enso:'M2 8q2.5-3 5 0t5 0 5 0 5 0M2 14q2.5-3 5 0t5 0 5 0 5 0M3 19h18'
};
const range = s => `<div class="setting">
  <button type="button" aria-expanded="false" aria-controls="adjust-${s.key}"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="${glyphs[s.key]}"/></svg><span id="name-${s.key}">${s.label}</span><output for="env-${s.key}"></output></button>
  <div id="adjust-${s.key}" hidden><input type="range" aria-labelledby="name-${s.key}" id="env-${s.key}" data-key="${s.key}" min="${s.min}" max="${s.max}" step="${s.step}"></div></div>`;

const settings = group => {
  const chunks=[];
  for(const spec of specs.filter(s=>s.group===group)){
    if(!chunks.length||['mixedLayer','genesisMultiplier','ridgePressure','polarStrength'].includes(spec.key))chunks.push([]);
    chunks.at(-1).push(range(spec));
  }
  return chunks.map(rows=>'<div class="inset-group">'+rows.join('')+'</div>').join('');
};

import {segments,dragSheet,sliders} from './interaction.js';
export class EnvironmentEditor {
  constructor(weather) {
    this.weather = weather;
    this.initialEnvironment = structuredClone(weather.sim.env);
    const el = this.element = document.querySelector('#environment-editor');
    el.innerHTML = `<header class="panel-title"><strong>环境自定义</strong><button id="editor-close" aria-label="关闭环境设置"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button></header>
      <nav role="tablist" aria-label="环境设置分类">${groups.map((g,i) => `<button role="tab" id="tab-${i}" aria-controls="env-page-${i}">${g}</button>`).join('')}</nav>
      <div class="environment-scroll">${groups.map((g,i) => `<section id="env-page-${i}" role="tabpanel" aria-labelledby="tab-${i}">${settings(g)}
      </section>`).join('')}
      <p id="genesis-note">生成倍率只调节概率；即便调到 4×，也需要适宜的环境。</p><button id="reset-environment">恢复本次随机环境</button></div>`;
    this.events=new EventComposer(this);
    bindMarkup(el);
    this.controls = specs.map(spec => [spec, el.querySelector('#env-'+spec.key)]);
    for(const button of el.querySelectorAll('.setting button')){
      const adjust=document.getElementById(button.getAttribute('aria-controls'));
      button.onclick=()=>{
        adjust.hidden=!adjust.hidden;
        button.setAttribute('aria-expanded',String(!adjust.hidden));
        if(!adjust.hidden)adjust.scrollIntoView({block:'nearest'});
      };
    }
    const tabs = [...el.querySelectorAll('[role=tab]')];
    const scroll=el.querySelector('.environment-scroll');
    const offsets=tabs.map(()=>0);
    let current=-1;
    const select = index => {
      if(current===index)return;
      if(current>=0)offsets[current]=scroll.scrollTop;
      tabs.forEach((tab,i) => {
        tab.setAttribute('aria-selected', String(i === index)); tab.tabIndex = i === index ? 0 : -1;
        document.getElementById(tab.getAttribute('aria-controls')).hidden = i !== index;
      });
      el.querySelector('#genesis-note').hidden=index!==0;
      el.querySelector('#reset-environment').hidden=index===2;
      if(index===2){this.events.focus();this.events.sync(true)}
      scroll.scrollTop=offsets[index];
      if(current>=0&&!matchMedia('(prefers-reduced-motion:reduce)').matches){
        const page=document.getElementById(tabs[index].getAttribute('aria-controls'));
        page.animate([{opacity:.64,transform:'translateX('+Math.sign(index-current)*10+'px)'},
          {opacity:1,transform:'none'}],{duration:210,easing:'cubic-bezier(.19,.76,.21,1)'});
      }
      current=index;
    };
    tabs.forEach((tab,i) => {
      tab.onclick = () => select(i);
      tab.onkeydown = e => {
        const next = {ArrowRight:(i+1)%3, ArrowLeft:(i+2)%3, Home:0, End:2}[e.key];
        if (next !== undefined) { e.preventDefault(); select(next); tabs[next].focus(); }
      };
    });
    select(0);
    segments(el.querySelector('nav'),'[aria-selected=true]');
    this.syncFill=sliders(el);
    dragSheet(el,el.querySelector('header'),()=>this.show(false));
    el.addEventListener('input', ({target}) => {
      if (!target.matches('input[type=range]')) return;
      const {key} = target.dataset;
      if(!key || !setEnvironmentValue(weather.sim.env,key,target.valueAsNumber))return;
      weather.save();
      this.sync(); weather.updateUI(); weather.invalidate();
    });
    el.querySelector('#editor-close').onclick = () => this.show(false);
    el.querySelector('#reset-environment').onclick = () => {
      weather.sim.env = {...structuredClone(this.initialEnvironment),revision:weather.sim.env.revision+1};
      this.sync(); weather.updateUI(); weather.invalidate();
    };
    this.sync();
  }
  get isOpen() { return !this.element.hidden; }
  show(open) {
    if(this.events.picking)this.events.finish(null,false);
    if (open === this.isOpen) return;
    const trigger = document.querySelector('#environment-edit-toggle');
    if(!open)place(this.element);
    trigger.setAttribute('aria-pressed',String(open));
    if (open) {
      this.events.focus();this.weather.menu.close(); this.weather.layerMenu.close(); this.weather.showPanel(false); this.sync();
    } else if (this.element.contains(document.activeElement)) trigger.focus({preventScroll:true});
    this.element.hidden = !open;
    if(open)anchor(this.element,trigger);
    if (open) this.element.querySelector('[aria-selected=true]').focus({preventScroll:true});
  }
  sync() {
    const {env} = this.weather.sim;
    this.controls.forEach(([s,input]) => {
      const v = env[s.key] ?? (s.key==='airOffset'?0:s.min);
      if(input.valueAsNumber!==v)input.value = v;
      const text = s.key === 'seasonDay'
        ? modelCalendar(v, 0, this.weather.southernView, language).label
        : Number(v.toFixed(2))+t(s.unit);
      if(input.getAttribute('aria-valuetext')!==text){
        input.setAttribute('aria-valuetext',text);
        input.closest('.setting').querySelector('output').textContent=text;
      }
    });
    this.syncFill();
    if(this.isOpen&&!this.events.page.hidden)this.events.sync();
  }
}
