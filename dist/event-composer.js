import {t,say,bindMarkup} from './i18n.js';
import {ENV_EVENTS,startEnvironmentEvent,eventState} from './environment-config.js?v=global-39';
import {destination} from './simulation.js?v=eye-42';
import {drawWrappedContour} from './wind-contour.js';
import {normalizeLongitude} from './map-math.js';
import {outbreaks,winterTerrain,coldState} from './cold-surge.js';

const icon=d=>'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="'+d+'"/></svg>';
const glyphs={
  cold:'M12 2v20M3.34 7l17.32 10M3.34 17l17.32-10M9 4l3 3 3-3M9 20l3-3 3 3M4 10l4-.3-.5-4M16.5 18.3l-.5-4 4-.3M4 14l4 .3-.5 4M16.5 5.7l-.5 4 4 .3',
  shear:'M3 8h17m-4-4 4 4-4 4M21 16H4m4-4-4 4 4 4',
  moist:'M12 2c-2 4-7.2 9-7.2 13a7.2 7.2 0 0 0 14.4 0C19.2 11 14 6 12 2ZM8 15a4 4 0 0 0 3 3.9',
  monsoon:'M2 7h10a2.5 2.5 0 1 0-2.5-2.5M2 12h17a2.5 2.5 0 1 0-2.5-2.5M5 17h8a2.5 2.5 0 1 1-2.5 2.5'
};
const pin=icon('M19.5 10c0 5-7.5 12-7.5 12S4.5 15 4.5 10a7.5 7.5 0 0 1 15 0Zm-5 0a2.5 2.5 0 1 0-5 0 2.5 2.5 0 1 0 5 0Z');
const fmt=(x,y)=>Math.abs(y).toFixed(1)+'°'+(y<0?'S':'N')+'  '+Math.abs(normalizeLongitude(x)).toFixed(1)+'°'+(normalizeLongitude(x)<0?'W':'E');
const settings=[
  ['drop','降温幅度',1,50,1,'°C',12],
  ['strength','事件强度',.25,3,.25,'×',1],
  ['radius','影响半径',250,2600,50,'km',1200]
];
const inputs=([id,name,min,max,step,unit,initial])=>`<label class="event-adjust" data-param="${id}">
  <span>${name}</span><output for="event-${id}"></output>
  <input type="range" id="event-${id}" min="${min}" max="${max}" step="${step}" value="${initial}">
</label>`;

export class EventComposer{
  constructor(editor){
    this.editor=editor;
    this.weather=editor.weather;
    this.page=editor.element.querySelector('#env-page-2');
    const el=this.page, $=s=>el.querySelector(s);
    this.$=$;
    el.innerHTML=`
      <div class="event-kinds" role="group" aria-label="事件类型">
        ${Object.entries(ENV_EVENTS).map(([k,v])=>`<button data-event="${k}" aria-pressed="false">${icon(glyphs[k])}<span>${v}</span></button>`).join('')}
      </div>
      <div class="event-site inset-group">
        <button id="pick-event">${pin}<span>地图选点</span><b></b>${icon('m9 5 7 7-7 7')}</button>
        <div class="event-coords">
          <label><span>纬度</span><input id="event-lat" type="number" min="-85" max="85" step="any" required></label>
          <label><span>经度</span><input id="event-lon" type="number" min="-180" max="180" step="any" required></label>
        </div>
      </div>
      <div class="event-params inset-group">${settings.map(inputs).join('')}</div>
      <button id="start-event" class="primary"></button>
      <div class="event-status"><strong>正在发生</strong><button id="clear-events">结束所有事件</button></div>
      <div id="active-events" class="inset-group" role="status"></div>
      <div id="natural-events"></div>`;
    this.picker=document.createElement('div');
    this.picker.id='event-picker';
    this.picker.hidden=true;
    this.picker.innerHTML=`<div class="surface"><button id="cancel-pick">取消</button>
      <div><span>轻点地图选取位置</span><output></output></div>
      <button id="pick-center">选取中心</button></div>
      <svg viewBox="0 0 48 48" aria-hidden="true"><circle cx="24" cy="24" r="15"/><path d="M24 1v10m0 26v10M1 24h10m26 0h10"/></svg>`;
    this.weather.canvas.after(this.picker);
    bindMarkup(this.picker);
    this.lat=$('#event-lat');this.lon=$('#event-lon');
    this.boundaries=new WeakMap();
    this.inputs=settings.map(([key,name,min,max,step,unit])=>({key,unit,input:$('#event-'+key)}));
    this.type='cold';
    this.choose=type=>{
      this.type=type;
      for(const b of el.querySelectorAll('[data-event]'))b.setAttribute('aria-pressed',String(b.dataset.event===type));
      $('[data-param="drop"]').hidden=type!=='cold';
      $('[data-param="strength"]').hidden=type==='cold';
      this.values();
    };
    this.choose('cold');
    for(const b of el.querySelectorAll('[data-event]'))b.onclick=()=>this.choose(b.dataset.event);
    el.addEventListener('input',e=>{
      if(e.target===this.lat||e.target===this.lon)this.custom=true;
      this.values();
    });
    $('#pick-event').onclick=()=>{
      editor.show(false);
      this.picker.hidden=false;
      this.weather.canvas.closest('main').classList.add('picking-event');
      this.weather.canvas.focus({preventScroll:true});
      this.move();this.weather.invalidate();
    };
    this.picker.querySelector('#cancel-pick').onclick=()=>this.finish();
    this.picker.querySelector('#pick-center').onclick=()=>this.finish(this.center());
    $('#start-event').onclick=()=>this.start();
    $('#clear-events').onclick=()=>this.remove(null);
    $('#active-events').onclick=e=>{
      const row=e.target.closest('button[data-index]');
      if(row)this.remove(+row.dataset.index);
    };
  }
  get picking(){return !this.picker.hidden}
  center(){
    const c=this.weather.canvas;
    return this.weather.locate({x:c.clientWidth/2,y:c.clientHeight/2});
  }
  draw(ctx,scale,width) {
    const w=this.weather;
    if(!this.picking && w.clouds.hideInfo)return;
    const {env,hours}=w.sim;
    const editing=this.editor.isOpen&&!this.page.hidden;
    const sources=this.picking?[]:env.events||[];
    const products={cold:'outbreak',moist:'humidity',shear:'shear',monsoon:'wind'};
    if(!this.picking && !sources.length)return;
    const draw=(source,preview)=>{
      const {lon,lat,radius,type}=source;
      let ring=this.boundaries.get(source);
      if(!ring){
        ring=Array.from({length:96},(_,i)=>destination(lon,lat,i*3.75,radius||1800));
        this.boundaries.set(source,ring);
      }
      const color={cold:'#1572eb',shear:'#d17028',moist:'#008f9a',monsoon:'#8659d6'}[type]||'#1572eb';
      ctx.save();
      ctx.setLineDash([6,5]);
      ctx.lineWidth=preview?2:1.5;
      ctx.strokeStyle=color;ctx.fillStyle=color+'14';
      drawWrappedContour(ctx,source,ring,w.screenPoint,scale,width,preview);
      if(!preview){
        const p=w.screenPoint(lon,lat);
        ctx.setLineDash([]);ctx.fillStyle=color;ctx.strokeStyle='white';ctx.lineWidth=1.8;
        ctx.beginPath();ctx.arc(p.x,p.y,4.5,0,Math.PI*2);ctx.fill();ctx.stroke();
      }
      ctx.restore();
    };
    if(this.picking){
      const p=this.center();
      draw({lon:p.longitude,lat:p.latitude,radius:this.$('#event-radius').valueAsNumber,type:this.type},true);
      return;
    }
    for(const e of sources){
      if((editing||products[e.type]===w.clouds.layer)&&eventState(env,e,hours,winterTerrain(w.sim.elevation)).active)draw(e,false);
    }
  }
  move(){
    if(!this.picking)return;
    const p=this.center(),o=this.picker.querySelector('output');
    const label=fmt(p.longitude,p.latitude);
    if(o.textContent!==label)o.textContent=label;
  }
  focus(){
    if(this.custom)return;
    const w=this.weather, storm=w.sim.systems.find(s=>s.id===(w.inspectedId??w.sim.selectedId));
    this.location(storm?{longitude:storm.lon,latitude:storm.lat}:this.center());
  }
  location({longitude,latitude}){
    this.lon.value=normalizeLongitude(longitude).toFixed(2);
    this.lat.value=Math.min(85,Math.max(-85,latitude)).toFixed(2);
    this.values();
  }
  finish(point,reopen=true){
    if(!this.picking)return;
    this.picker.hidden=true;
    this.weather.canvas.closest('main').classList.remove('picking-event');
    if(point){this.custom=true;this.location(point)}
    if(reopen){
      this.editor.show(true);
      this.$('#pick-event').focus({preventScroll:true});
    }
    this.weather.invalidate();
  }
  values(){
    const valid=this.lat.validity.valid && this.lon.validity.valid;
    this.$('#start-event').disabled=!valid;
    const label=valid?fmt(this.lon.valueAsNumber,this.lat.valueAsNumber):say('超出地图范围','Outside map');
    this.$('#pick-event b').textContent=label;
    for(const {input,unit} of this.inputs){
      const description=input.value+' '+unit;
      input.previousOutput??=input.closest('label').querySelector('output');
      if(input.previousOutput.textContent!==description){
        input.previousOutput.textContent=description;
        input.setAttribute('aria-valuetext',description);
      }
    }
    const title=say('加入','Add ')+t(ENV_EVENTS[this.type]);
    if(this.$('#start-event').textContent!==title)this.$('#start-event').textContent=title;
  }
  start(){
    const {sim}=this.weather;
    if(!this.lat.reportValidity()||!this.lon.reportValidity())return;
    const params=Object.fromEntries(this.inputs.map(({key,input})=>[key,input.valueAsNumber]));
    const ok=startEnvironmentEvent(sim.env,this.type,sim.hours,{lon:this.lon.valueAsNumber,lat:this.lat.valueAsNumber,
      radius:params.radius,drop:params.drop,intensity:params.strength},winterTerrain(sim.elevation));
    if(!ok){this.weather.notify(t('最多同时设置 6 个事件'));return}
    // The active-event row is the confirmation, including for screen readers.
    this.editor.sync();
    this.weather.selectLayer({cold:'outbreak',moist:'humidity',shear:'shear',monsoon:'wind'}[this.type]);
    this.weather.invalidate();
    this.$('#active-events').scrollIntoView({block:'nearest'});
  }
  remove(index){
    const {env}=this.weather.sim;
    env.events=index===null?[]:env.events.filter((_,i)=>i!==index);
    env.revision++;
    this.sync(true);this.weather.invalidate();
  }
  sync(force=false){
    const w=this.weather,{env,hours}=w.sim;
    const stamp=[env.seed,env.revision,Math.floor(hours),t('冷空气侵入')].join(':');
    if(!force&&this.stamp===stamp)return;
    this.stamp=stamp;this.values();
    const list=this.$('#active-events');
    list.replaceChildren();
    (env.events||[]).forEach((e,index)=>{
      if(!Object.hasOwn(ENV_EVENTS,e.type))return;
      const state=eventState(env,e,hours,winterTerrain(w.sim.elevation));
      if(!state.active)return;
      const row=document.createElement('div'),name=document.createElement('strong'),detail=document.createElement('small');
      const reading=e.type==='cold'?'−'+state.remaining.toFixed(1)+' °C':state.remaining.toFixed(2)+'×';
      const phase=state.remaining<(e.type==='cold'?.05:.005)?(hours-e.start<1?say('形成中','Forming'):say('消散中','Dissipating')):reading;
      name.textContent=t(ENV_EVENTS[e.type])+' · '+phase;
      detail.textContent=fmt(e.lon,e.lat)+' · '+say('自然消散','Natural decay');
      const end=document.createElement('button');
      end.textContent=say('结束','End');end.dataset.index=index;
      end.setAttribute('aria-label',end.textContent+' '+name.textContent+' '+detail.textContent);
      row.append(name,detail,end);list.append(row);
    });
    this.$('#clear-events').disabled=!list.childElementCount;
    if(!list.childElementCount)list.textContent=say('没有手动事件','No custom events');
    const waves=outbreaks(env,hours,winterTerrain(w.sim.elevation)).filter(e=>!e.manual&&coldState(e,hours).active);
    this.$('#natural-events').textContent=waves.length?say('自然冷源 · ','Active cold sources · ')+waves.map(e=>fmt(e.lon,e.lat)).join(' / '):'';
  }
}
