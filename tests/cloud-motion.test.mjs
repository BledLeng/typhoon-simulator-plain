import { test } from 'node:test';
import assert from 'node:assert/strict';
import { convectiveWork } from '../dist/intensity.js';
import { wallSubsidence } from '../dist/eye-low-cloud.js';
import { triggerPlumes } from '../dist/cloud-overturning.js';
import { CloudDetails } from '../dist/cloud-detail.js';
import { MoistAtmosphere } from '../dist/cloud-field.js';
import { environment } from '../dist/simulation.js';
import { thermalColumns, visibleChannels } from '../dist/cloud-sampling.js';
import { packFields, resumeFields } from '../dist/field-checkpoint.js';
import { exposureSize, prepareExposures, exposeStep, readExposures } from '../dist/cloud-steps.js';
import { ExposureAtlas } from '../dist/cloud-motion.js';

test('heat from active towers leads wind response, not stored liquid or the current wind speed',()=>{
  const s={kind:'disturbance',convection:1,fieldHeating:0,wind:80,
    coreSymmetry:.95,fieldClosure:.98,organization:.93,warmCore:.85};
  const dry=convectiveWork(s,.5);
  assert.ok(dry<.2);
  assert.equal(wallSubsidence(s,2),0);
  s.fieldHeating=.95;
  const developing=convectiveWork(s,.5);
  assert.ok(dry<developing && developing<.9);
  const sustained=convectiveWork(s,6);
  assert.ok(sustained>developing);
  assert.ok(wallSubsidence(s,2)>.85);
  assert.equal(wallSubsidence(s,22),0);
  s.fieldHeating=0;
  assert.ok(convectiveWork(s,.5)>dry,'a single gap must not destroy the warm core');
  assert.ok(convectiveWork(s,18)<.2);
});

test('gust fronts lift moist marine air without painting condensate, including on the dry side',()=>{
  const array=v=>new Float32Array(81).fill(v);
  const f={width:9,height:9,land:array(0),water:array(.25),vapor:array(19),temperature:array(27),
    cold:array(0),convection:array(0),seaCooling:array(0),lift:array(0),sink:array(0),kmx:array(16),kmy:array(16),
    envFields:{sst:array(31),shear:array(4)},u:array(0),v:array(0)};
  f.cold[40]=1.5;f.land[39]=1;f.vapor[41]=2;f.envFields.shear[49]=29;
  const w=f.water.slice(),q=f.vapor.slice();
  triggerPlumes(f,.125);
  assert.ok(f.lift[31]>.2);
  for(const i of [39,40,41,49])assert.equal(f.lift[i],0);
  assert.deepEqual(f.water,w);assert.deepEqual(f.vapor,q);
});

test('capture three independent substeps; no stale pixels after a batch, a pause or a transfer',()=>{
  const f={width:160,height:160,water:[1],convection:[0],point:()=>({x:80,y:79}),dx:.001,dy:.002};
  prepareExposures(f,true,.5);
  for(let i=0;i<4;i++){f.water[0]=(i+1)**2;f.convection[0]=.045*i;exposeStep(f,i,4)}
  const transfer=[],snap=readExposures({patches:new Map([[23,f]])},[{id:23,lon:0,lat:0}],[{id:23}],transfer);
  assert.equal(f.exposures,null);
  assert.equal(transfer.length,1);
  const [frame]=structuredClone(snap,{transfer});
  assert.equal(snap[0].pixels.byteLength,0);
  assert.equal(frame.pixels.length,exposureSize);
  const stride=exposureSize/3;
  assert.deepEqual([0,1,2].map(n=>frame.pixels[n*stride]),[79,158,237]);
  for(const [live,t] of [[true,0],[true,1],[false,.5]]){
    prepareExposures(f,true,.5);prepareExposures(f,live,t);assert.equal(f.exposures,null);
  }
});

test('four independent walls survive the visible and thermal paths and a checkpoint while a close neighbour reuses its host',()=>{
  const parent=new MoistAtmosphere(76,640,180),env=environment(76);
  parent.advance(0,env,[]);
  const storms=[[125.68,14.02,52],[130.37,17.78,56],[140.34,16.54,48],[179.8,12.39,37],[-179.9,12.39,21]].map(([lon,lat,wind],i)=>({
    id:i+1,kind:'disturbance',organization:.84,eye:.15,wind,lat,lon,radius:350,injected:false,
  }));
  const d=new CloudDetails(parent);
  d.exposeSteps=true;d.update(storms,env);
  const ids=[...d.patches.keys()];
  assert.deepEqual(ids.slice().sort(),[1,2,3,4]);
  parent.advance(.5,env,storms);d.update(storms,env);
  const visible=visibleChannels(parent,d,storms,null,new Uint8ClampedArray(parent.n*4));
  const ir=thermalColumns(parent,d,storms,640,180);
  assert.deepEqual(visible.meshes.map(m=>m.id),ids);
  assert.deepEqual(ir.map(m=>m.id),ids);
  const saved=packFields(parent,d);
  assert.ok(saved.patches.every(p=>!p.exposures));
  const pointers=readExposures(d,storms,ir);
  assert.deepEqual(pointers.map(m=>m.id),ids);
  for(const m of pointers){
    assert.equal(m.pixels.length,exposureSize);
    assert.notDeepEqual(m.pixels.slice(0,exposureSize/3),m.pixels.slice(exposureSize/3,2*exposureSize/3));
  }
  const field=new MoistAtmosphere(76,640,180);
  const {details}=resumeFields(field,saved,env,false);
  assert.deepEqual([...details.patches.keys()],ids);
  for(const [id,p] of details.patches)assert.deepEqual(p.water,d.patches.get(id).water);
  assert.throws(()=>resumeFields(field,{...saved,patches:[...saved.patches,saved.patches[0]]},env,false));
});

test('substep atlas follows IDs, including a dateline crossing and a disappearing nest',()=>{
  const uploaded=[];
  const gl={getUniformLocation:(_,k)=>k,createTexture:()=>({}),uniform1i(){},activeTexture(){},bindTexture(){},
    texStorage2D(){},texParameteri(){},texSubImage2D(...args){uploaded.push(args[3]);},uniform4fv(){}};
  const atlas=new ExposureAtlas(gl,{});
  const first=[1,2,3,4].map(id=>({id,x:638,y:32,wind:120,rm:20,dx:1.5,dy:1}));
  const next=[4,1,2,5].map(id=>({...first[0],id,x:2,y:34}));
  const data=[4,3,1,2].map(id=>({id,x:80,y:80,dx:.05,dy:.05,pixels:new Uint8ClampedArray(exposureSize)}));
  atlas.bind(gl,data,first,next,640);
  assert.deepEqual(uploaded,[0,480,960]);
  assert.deepEqual(Array.from(atlas.slots.slice(12,16)),[6,2,1,6]);
  assert.deepEqual(atlas.slots.slice(12,16),atlas.slots.slice(16,20));
  assert.equal(atlas.slots[2*4+2],0);
  assert.equal(atlas.slots[7*4+2],0);
  atlas.bind(gl,data,first,next,640);
  assert.equal(uploaded.length,3);
  atlas.bind(gl,null,null,null);
  assert.ok(!atlas.slots.some(Boolean));
});
