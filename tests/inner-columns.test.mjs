import test from 'node:test';
import assert from 'node:assert/strict';
import {MoistAtmosphere} from '../dist/cloud-field.js';
import {CloudDetails} from '../dist/cloud-detail.js';
import {advanceInnerColumns,observeInner} from '../dist/inner-columns.js';
import {environment} from '../dist/simulation.js';
import {packFields,resumeFields} from '../dist/field-checkpoint.js';
import {wallVentilation} from '../dist/intensity.js';
import {thermalColumns,visibleChannels} from '../dist/cloud-sampling.js';

const storm={id:1,kind:'disturbance',coreRadius:36,lat:18,lon:136,
  radius:510,wind:81,eye:.7,organization:.95,u:9,v:2};
function coverage(gap,hot=true){
  const f={point:()=>({x:0,y:0}),height:1,kmx:[4],kmy:[4],
    water:1,convection:2,sample(field,x,y){
      const index=(Math.round(Math.atan2(y,x)*16/Math.PI)+32)%32;
      if(gap(index))return 0;
      return field===1 ? 2.8 : hot ? .4 : 0;
    }};
  return MoistAtmosphere.prototype.coreStructure.call(f,storm).coreClosure;
}
test('a single missing quadrant matters more than distributed gaps; cold water alone is not heating',()=>{
  const full=coverage(()=>false),gaps=coverage(i=>i%4===0),open=coverage(i=>i<8);
  assert.ok(full>.98&&open<.34&&gaps>.70&&gaps<full);
  assert.ok(Math.abs(open-coverage(i=>i<4||i>=28))<1e-6);
  assert.equal(coverage(()=>false,false),0);
});
test('lost support is integrated over time, does not cap wind or punish unresolved eyes',()=>{
  const s={...storm};
  assert.equal(wallVentilation(s,.5),0);
  s.wallSupport=1;s.fieldClosure=0;
  const brief=wallVentilation(s,.25),long=wallVentilation(s,5);
  assert.ok(brief<.05&&long>.9);
  s.fieldClosure=1;
  assert.ok(wallVentilation(s,6)<.05);
  assert.equal(s.wind,storm.wind);
  assert.equal(wallVentilation({...s,wind:33,wallSupport:0,fieldClosure:0},8),0);
});
test('inner advection preserves both parent water budgets and cannot draw clouds on a dry nest',()=>{
  const f={time:5,point:()=>({x:80,y:80}),height:160,
    kmx:new Array(160).fill(7),kmy:new Array(160).fill(7),
    envFields:{upperU:4,upperV:2},water:2,eyeWater:.17,convection:.3,outflowTop:.88,
    sample:x=>x,forcingNoise:(x,y)=>.5+.5*Math.sin(x+y)};
  for(let i=0;i<5;i++){
    advanceInnerColumns(f,storm,36,.5);
    const mean=a=>a.reduce((x,y)=>x+y,0)/a.length;
    assert.ok(Math.abs(mean(f.inner.water)-f.water)<1e-6);
    assert.ok(Math.abs(mean(f.inner.low)-f.eyeWater)<1e-6);
    assert.ok(f.inner.top.every(x=>x>=0&&x<=1));
    f.time+=.5;
  }
  const prior=observeInner(f);
  f.water=0;f.eyeWater=0;
  advanceInnerColumns(f,storm,36,.5);
  assert.ok(f.inner.water.every(x=>x===0)&&f.inner.low.every(x=>x===0));
  assert.ok(prior[0]>0&&observeInner(f)[0]===0);
});
test('visible, IR, restarts and old saves use consistent nested columns',()=>{
  const env=environment(15),f=new MoistAtmosphere(15,192,96),d=new CloudDetails(f);
  for(let i=0;i<4;i++){f.advance(i===0?0:.5,env,[storm]);d.update([storm],env)}
  const a=visibleChannels(f,d,[storm]).meshes[0];
  const b=thermalColumns(f,d,[storm],384,192)[0];
  assert.equal(a.inner.length,64*64*4);
  assert.equal(a.inner,b.inner);
  assert.equal(b.ice.length,4096);
  const s=packFields(f,d,null,0),r=new MoistAtmosphere(15,192,96);
  const original=resumeFields(r,s,env,false).details;
  assert.deepEqual(observeInner(original.patches.get(1)),a.inner);
  delete s.patches[0].inner;
  delete s.patches[0].anvilIce;
  delete s.patches[0].outflowTop;
  const legacy=resumeFields(r,s,env,false).details;
  assert.equal(observeInner(legacy.patches.get(1)),undefined);
  r.advance(.5,env,[storm]);legacy.update([storm],env);
  assert.ok(observeInner(legacy.patches.get(1)));
});
