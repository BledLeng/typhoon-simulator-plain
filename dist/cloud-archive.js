import {replayKey,replayFrames} from './relief-history.js';
import {project} from './map-math.js';
import {observeIR} from './infrared-archive.js';
import {thermalColumns,visibleChannels,cropChannels} from './cloud-sampling.js';
import {visibleSystem,isHighLatitudeSystem,radiusOfMaximumWind} from './simulation.js?v=eye-42';
import {observeInner} from './inner-columns.js';
import {circulationRadius} from './wind-rings.js?v=eye-42';

// Store solved columns, not pictures. A bounded per-session archive keeps
// birth and recent observations, thinning old intervals under memory pressure.
export const SIDE=72;
const rad=Math.PI/180;
function snapshot(f,s,nest,hour,observer,queue,profiles,channels){
  const center=project(s.lon,s.lat), radius=circulationRadius(s);
  const span=Math.min(5.8,Math.max(2400,radius*3.5)*1.85/(6371*Math.cos(s.lat*rad)));
  const sky=new Uint8ClampedArray(SIDE*SIDE*8), e=f.envFields;
  for(let y=0,k=0;y<SIDE;y++){
    const row=Math.max(0,Math.min(f.height-1.001,(center.y+((y+.5)/SIDE-.5)*span-f.top)/f.dy-.5));
    const y0=Math.floor(row),fy=row-y0;
    for(let x=0;x<SIDE;x++,k+=8){
      const u=(center.x+((x+.5)/SIDE-.5)*span)/(2*Math.PI)+.5;
      const tx=(u-Math.floor(u))*f.width-.5,ix=Math.floor(tx),fx=tx-ix;
      const i=y0*f.width+(ix+f.width)%f.width,j=y0*f.width+(ix+1)%f.width;
      const value=a=>((1-fx)*a[i]+fx*a[j])*(1-fy)+((1-fx)*a[i+f.width]+fx*a[j+f.width])*fy;
      sky[k]=Math.sqrt(value(f.water)+(f.upperCloud?value(f.upperCloud.ice):0))*64;
      sky[k+1]=Math.sqrt(value(f.convection))*64;
      const temperature=value(f.temperature);
      sky[k+2]=2*temperature+140;
      sky[k+3]=2*(value(f.land)>.5?value(f.soilHeat):value(e.sst)-value(f.seaCooling))+140;
      sky[k+4]=value(f.u)+value(e.upperU)+128; sky[k+5]=value(f.v)+value(e.upperV)+128;
      sky[k+6]=160*value(f.vapor)/(3.8*Math.exp(.059*temperature));
      sky[k+7]=f.upperCloud?Math.sqrt(value(f.upperCloud.ice))*96:0;
    }
  }
  let mesh=null;
  if(nest){
    const data=new Uint8ClampedArray(nest.n*4);
    for(let i=0,j=0;i<nest.n;i++,j+=4){
      data[j]=Math.sqrt(nest.water[i])*64;
      data[j+1]=Math.sqrt(nest.eyeWater?.[i]||0)*120;
      data[j+2]=Math.sqrt(nest.convection[i])*64;
      data[j+3]=2*nest.temperature[i]+140;
    }
    mesh={data,bounds:{...nest.bounds},top:nest.top,bottom:nest.bottom,weight:nest.detailWeight??1};
  }
  const {id,age,lon,lat,wind,pressure,kind,rotation,eye,organization,coreRadius,eyeBand,eyewallCycle,trackCode,stormName}=s;
  const storm={id,age,lon,lat,wind,pressure,kind,rotation,eye,organization,coreRadius,eyeBand,eyewallCycle:eyewallCycle&&{...eyewallCycle},trackCode,stormName,radius:s.radius};
  const ir=observer?observeIR(observer,f,center,span,queue,profiles):null;
  if(ir?.light&&channels)ir.aux=cropChannels(f,channels,ir,center);
  // Keep the thermodynamic state at the time of observation. Never borrow
  // the current storm's core or classification for an older overpass.
  for(const key of ['warmCore','sustainedHeating','fieldHeating','convection','transition','subtropicality','wasLand','fieldHumidity','ambientPressure','ambientShear','shearAngle'])
    if(s[key]!=null)storm[key]=s[key];
  return {storm,hour,radius,span,sky,mesh,ir,iceChannel:true,seed:f.seed,seasonDay:f.seasonDay};
}
// An analysis reads one storm's columns, not the RGB/IR swath or the
// profiles of neighbouring storms. Do this before structured cloning.
export function compactObservation({ir,...frame}){
  const match=p=>p.id===frame.storm.id;
  const profile=ir?.profiles?.find(match)??ir?.aux?.meshes?.find(match);
  if(profile?.inner)frame.inner=profile.inner;
  frame.rmw=profile?.rm??frame.rmw??radiusOfMaximumWind(frame.storm);
  return frame;
}
// Preserve the exact visible satellite material and parallax channels.
// The volumetric camera needs neither the IR radiances nor their profiles.
function reliefObservation(f){
  const frame=compactObservation(f);
  if(f.ir?.light&&f.ir?.aux){
    const {light,width,height,aux}=f.ir;
    frame.ir={light,width,height,aux};
  }
  return frame;
}
const size=frame=>frame.sky.byteLength+(frame.mesh?.data.byteLength||0)+(frame.ir?.samples?.byteLength||0)
  +(frame.ir?.light?.byteLength||0)+(frame.ir?.aux?.pixels.byteLength||0)
  +(frame.ir?.aux?.tiles?.reduce((n,t)=>n+t.byteLength,0)||0)
  +(!frame.ir?.aux&&frame.inner?.byteLength||0)
  +(frame.ir?.profiles?.reduce((n,p)=>n+(p.data?.byteLength||0)+(p.ice?.byteLength||0)+(p.inner?.byteLength||0),0)||0)
  +(frame.ir?.aux?.meshes?.reduce((n,m)=>n+(m.inner?.byteLength||0),0)||0);
// Wall time, not model hours: even at 24 h/s there is time to open history.
export const REPLAY_WINDOW = 10*60*1000;
const replayBudget=40*1024*1024;
function trimReplay(entry,budget){
  const list=entry.inserts;
  if(!list?.length)return;
  let bytes=list.reduce((n,f)=>n+size(f),0);
  if(bytes<=budget)return;
  const all=replayFrames(entry);
  const peak=all.reduce((a,b)=>a.storm.wind>b.storm.wind?a:b);
  const keep=new Set(list);
  while(bytes>budget&&keep.size){
    // Spend samples on larger gaps and recent evolution, not on closely
    // spaced duplicate observations. Always sample the next solve normally.
    let index=-1,best=Infinity;
    for(let i=0;i<all.length;i++){
      const f=all[i];
      if(!keep.has(f))continue;
      const cost=(all[i+1]?.hour??f.hour+12)-(all[i-1]?.hour??f.hour-12)
        +(f===peak?48:0)+Math.max(0,6-(all.at(-1).hour-f.hour)*.25);
      if(cost<best){best=cost;index=i}
    }
    const [f]=all.splice(index,1);keep.delete(f);bytes-=size(f);
  }
  entry.inserts=list.filter(f=>keep.has(f));
}
const retiredBudget = 96*1024*1024;
function summarize(entry){
  const f=entry.frames;
  delete entry.inserts;
  const keep=new Set([f.reduce((a,b)=>b.storm.wind>a.storm.wind?b:a)]);
  for(let i=0;i<=6;i++)keep.add(f[Math.round(i*(f.length-1)/6)]);
  entry.frames=f.filter(frame=>keep.has(frame));
  entry.bytes=entry.frames.reduce((sum,frame)=>sum+size(frame),0);
  delete entry.expires;
}
export class CloudArchive{
  entries=new Map();
  pending=[];
  checked=new WeakMap();
  // GPU reads overlap presentation and the next solver step. Never serialize
  // queue objects or expose a partially read exposure to the studio.
  finish(){
    for(const read of this.pending)read();
    this.pending.length=0;
  }
  record(field,details,systems,hour,observer,profiles,channels){
    this.finish();
    this.retire(systems);
    for(const s of systems){
      if(!visibleSystem(s)||isHighLatitudeSystem(s))continue;
      if(!this.entries.has(s.id))this.entries.set(s.id,{step:.5,frames:[]});
      const entry=this.entries.get(s.id),{frames}=entry;
      if(hour-(entry.sampled??frames.at(-1)?.hour??-Infinity)<.5-1e-6)continue;
      entry.sampled=hour;
      if(observer?.gl)profiles??=thermalColumns(field,details,systems,observer.width,observer.height);
      if(observer?.gl)channels??=visibleChannels(field,details,systems,observer.windData);
      const frame=snapshot(field,s,details.patches.get(s.id),hour,observer,this.pending,profiles,channels);
      frames.push(frame);
    }
    // Submit the full batch once. No CPU wait here; finish() unpacks it
    // before the next observation, or immediately on save / export.
    if(this.pending.length)observer?.gl?.flush();
    let live=0;
    for(const e of this.entries.values())if(!e.retired)live++;
    const max=Math.max(2,Math.floor(320/Math.max(1,live)));
    const budget=80*1024*1024/Math.max(1,live);
    for(const entry of this.entries.values()){
      if(entry.retired)continue;
      // The atmosphere may solve many times between exposures. Don't walk
      // a month's images on each tick while its fair-share limit is stable.
      const seen=this.checked.get(entry);
      if(seen?.live===live&&seen.last===entry.frames.at(-1))continue;
      // Demote the most redundant interior record. Never discard the new
      // sample or transcode half a long archive in a single display tick.
      const frames=entry.frames;
      let bytes=frames.reduce((n,f)=>n+size(f),0);
      while(frames.length>2&&(frames.length>max||bytes>budget)){
        let pick=1,best=Infinity;
        const peak=frames.reduce((a,b)=>a.storm.wind>b.storm.wind?a:b);
        for(let i=1;i<frames.length-1;i++){
          const span=frames[i+1].hour-frames[i-1].hour+(frames[i]===peak?48:0);
          if(span<best){pick=i;best=span}
        }
        const [old]=frames.splice(pick,1);
        bytes-=size(old);
        this.deferKey(entry,old);
      }
      this.checked.set(entry,{live,last:frames.at(-1)});
      if(this.pending.length)this.pending.push(()=>trimReplay(entry,replayBudget/live));
      else trimReplay(entry,replayBudget/live);
    }
  }
  deferKey(entry,frame){
    const append=()=>{(entry.inserts??=[]).push(replayKey(frame))};
    // A queued readPixels must finish before we can bin that exposure.
    if(this.pending.length)this.pending.push(append);else append();
  }
  retire(systems,now=Date.now()){
    for(const [id,e] of this.entries){
      if(e.retired||systems.some(s=>s.id===id))continue;
      if(!e.frames.length){this.entries.delete(id);continue}
      e.retired=true;
      const all=replayFrames(e);
      e.end=all.at(-1).hour;
      e.bytes=all.reduce((sum,f)=>sum+size(f),0);
      e.expires=now+REPLAY_WINDOW;
    }
    this.trim(now);
  }
  trim(now=Date.now()){
    let total=0;
    for(const e of this.entries.values()){
      if(!e.retired)continue;
      if(e.expires<=now)summarize(e);
      total+=e.bytes;
    }
    if(total<=retiredBudget)return;
    // Under pressure thin older replays first, before dropping even a peak.
    const oldest=[...this.entries].filter(([,e])=>e.retired).sort((a,b)=>a[1].end-b[1].end);
    for(const [,e] of oldest){
      if(!e.expires)continue;
      total-=e.bytes;summarize(e);total+=e.bytes;
      if(total<=retiredBudget)return;
    }
    for(const [,e] of oldest){
      const peak=e.frames.reduce((a,b)=>b.storm.wind>a.storm.wind?b:a);
      total-=e.bytes-size(peak);e.frames=[peak];e.bytes=size(peak);
      if(total<=retiredBudget)return;
    }
    for(const [id,e] of oldest){
      this.entries.delete(id);total-=e.bytes;
      if(total<=retiredBudget)break;
    }
  }
  past(id,compact=false){
    this.finish();this.trim();
    const entry=this.entries.get(id);
    return compact==='incline'?replayFrames(entry).map(f=>f.compact?f:reliefObservation(f)):entry?.frames.slice()||[];
  }
  read(field,details,system,hour,observer,compact=false){
    this.finish();
    const entry=this.entries.get(system.id);
    const frames=compact==='incline'?replayFrames(entry):entry?.frames.slice()||[];
    if(frames.length&&hour-frames.at(-1).hour<.02)frames.pop();
    if(compact===true||compact==='warm-core'){
      const nest=details.patches.get(system.id);
      const current=snapshot(field,system,nest,hour);
      if(nest)current.inner=observeInner(nest);
      frames.push(current);
      return frames.map(compactObservation);
    }
    const profiles=compact!=='incline'&&observer?.gl?thermalColumns(field,details,observer.storms||[system],observer.width,observer.height):null;
    const channels=observer?.gl?visibleChannels(field,details,observer.storms||[system],observer.windData):null;
    frames.push(snapshot(field,system,details.patches.get(system.id),hour,observer,null,profiles,channels));
    return compact==='incline'?frames.map(f=>f.compact?f:reliefObservation(f)):frames;
  }
}
