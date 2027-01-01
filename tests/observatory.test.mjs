import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {Mods,parseMod} from '../dist/mods.js';
import {warmAnalysis,levels} from '../dist/warm-core.js';
import {compactObservation} from '../dist/cloud-archive.js';
import {flashEnergy,cell} from '../dist/thunder.js';
import {project} from '../dist/map-math.js';
import {reliefTimeline} from '../dist/observation-time.js';

function frame(){
  const tile=(n,channels)=>{
    const buf=new Uint8Array(n*n*channels.length);
    for(let i=0;i<buf.length;i+=channels.length)buf.set(channels,i);
    return buf;
  };
  const storm={lat:14,lon:179.8,id:7,wind:63,pressure:926,eye:.83,radius:420,
    organization:.93,warmCore:.91,convection:.8,sustainedHeating:.84,ambientPressure:1011,
    ambientShear:5,shearAngle:.3};
  const inner=tile(64,[76,204,225,255]);
  return {hour:18,seed:504,radius:420,span:.8,storm,sky:tile(72,[32,23,188,199,113,131,130,0]),
    mesh:{data:tile(48,[65,46,41,190]),bounds:{west:175.8,east:183.8},
      top:project(0,18).y,bottom:project(0,10).y},
    ir:{profiles:[{id:7,rm:33,inner}],samples:tile(240,[0,0,0,0])}};
}
test('2.5D plays solved columns across the date line and never invents missing days',()=>{
  const a=frame(),b=frame(),c=frame();
  a.seasonDay=305;b.hour=a.hour+.5;b.storm.lon=-179.8;b.storm.pressure-=3;
  b.ir.profiles[0].inner[0]=120;
  c.hour=120;
  const sample=reliefTimeline([a,b,c]);
  assert.equal(sample(0),a);
  assert.equal(sample(1),b);
  assert.equal(sample(1.5),b);
  assert.equal(sample(2),c);
  const mid=sample(.5);
  assert.equal(mid.seasonDay,305);
  assert.equal(mid.hour,18.25);
  assert.ok(Math.abs(mid.storm.lon-180)<1e-6);
  assert.equal(mid.storm.pressure,924.5);
  assert.equal(mid.inner[0],98);
  assert.equal(a.ir.profiles[0].inner[0],76);
  assert.equal(mid.ir.a,a.ir);assert.equal(mid.ir.b,b.ir);
  assert.equal(mid.ir.t,.5);
  assert.equal(mid.rmw,33);
  assert.equal(reliefTimeline([c])(0),c);
});
test('ATMS and AMSU: finite swath through the date line, real footprint differences and stable compact output',()=>{
  const f=frame(),compact=compactObservation(f);
  assert.equal(compact.ir,undefined);
  assert.equal(compact.inner,f.ir.profiles[0].inner);
  const a=warmAnalysis(compact),b=warmAnalysis(compact,'amsu');
  assert.ok(a.g.pitch<b.g.pitch&&a.nx>b.nx);
  for(const o of [a,b]){
    const ref=warmAnalysis(f,o===a?'atms':'amsu');
    assert.deepEqual(o.images,ref.images);
    assert.equal(o.quality,ref.quality);
    assert.ok(Number.isInteger(o.quality)&&o.quality>0&&o.quality<=100);
    assert.ok(o.signal>0&&levels.includes(o.peak));
    assert.ok(Number.isNaN(o.tb(1,0,3000)));
    for(const p of [100,200,300,350,550,700,850,1000])
      for(const x of [-o.half,0,o.half])assert.ok(Number.isFinite(o.section(x,p)));
  }
});
test('Warm core responds to the thermodynamic state, not the displayed grade',()=>{
  const f=compactObservation(frame());
  const intense=warmAnalysis(f);
  f.storm.wind=12;
  assert.equal(warmAnalysis(f).signal,intense.signal);
  f.storm.warmCore=.04;f.storm.transition=.96;f.storm.ambientShear=27;
  assert.ok(warmAnalysis(f).signal<intense.signal*.36);
  delete f.storm.warmCore;delete f.mesh;delete f.inner;
  const historical=warmAnalysis(f);
  assert.ok(historical.limited&&historical.quality<=46);
  assert.throws(()=>warmAnalysis(f,'unknown'));
});
test('Isolated flash: one peak, no pulse outside convection or outside the envelope',()=>{
  const f=frame();
  assert.ok(cell(f,37));f.storm.convection=0;assert.equal(cell(f,37),null);
  assert.equal(flashEnergy(-1)+flashEnergy(0)+flashEnergy(1),0);
  assert.equal(flashEnergy(.074),1);
  assert.ok(flashEnergy(.4)<.09);
});
test('Optional instruments never appear on install or restart',async()=>{
  const get=id=>parseMod(readFileSync(new URL('../plugins/official-'+id+'.tmod',import.meta.url),'utf8'));
  const a=get('satellite'),b=get('warm-core');
  const old=Object.getOwnPropertyDescriptor(globalThis,'localStorage');
  let data='[]';
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{
    getItem:()=>data,setItem:(_,v)=>{data=v}
  }});
  try{
    let library=await new Mods().load();
    assert.deepEqual([...library.items.keys()],[]);
    await library.add(b);
    library.remove(b.id);
    library=await new Mods().load();
    assert.equal(library.items.size,0);
    await library.add(b);
    assert.equal((await new Mods().load()).items.size,1);
    for(const extra of [{products:['cloud']},{fps:6},{products:['amsu','amsu']},{script:'unsafe'}])
      assert.throws(()=>parseMod(JSON.stringify({...b,...extra})));
    await assert.rejects(()=>library.add({...b,name:'placeholder'}));
  }finally{
    if(old)Object.defineProperty(globalThis,'localStorage',old);
    else delete globalThis.localStorage;
  }
});
