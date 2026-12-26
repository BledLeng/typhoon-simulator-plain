import test from 'node:test';
import assert from 'node:assert/strict';
import {Simulation} from '../dist/simulation.js';
import {MoistAtmosphere} from '../dist/cloud-field.js';
import {CloudDetails} from '../dist/cloud-detail.js';
import {CloudArchive} from '../dist/cloud-archive.js';
import {encode,decode} from '../dist/save-store.js';
import {resumeFields,packFields} from '../dist/field-checkpoint.js';
import {observationTimeline} from '../dist/observation-time.js';

test('load resumes the original solver state, both RNG streams and cloud history',async()=>{
  const sim=new Simulation(117);
  const s=sim.add('disturbance',134,17,{wind:55,radius:700,organization:.9});
  const f=new MoistAtmosphere(117,64,48),d=new CloudDetails(f),archive=new CloudArchive();
  for(let i=0;i<4;i++){
    sim.advance(.5);f.setOcean(sim.ocean.snapshot(sim.hours));
    f.advance(.5,sim.env,sim.systems);d.update(sim.systems,sim.env);
    archive.record(f,d,sim.systems,sim.hours);
  }
  const blob=await encode({sim:sim.checkpoint(),clouds:packFields(f,d,archive,1)});
  const save=await decode(blob),copy=Simulation.resume(save.sim);
  const g=new MoistAtmosphere(copy.seed,64,48);
  const restored=resumeFields(g,save.clouds,copy.env,true);
  assert.deepEqual(copy.systems,sim.systems);
  assert.deepEqual(copy.ocean.cells,sim.ocean.cells);
  const originals=archive.entries.get(s.id).frames;
  const copies=restored.archive.entries.get(s.id).frames;
  assert.equal(copies.length,originals.length);
  for(const [i,frame] of copies.entries()){
    assert.deepEqual(frame.sky,originals[i].sky);
    assert.deepEqual(frame.mesh,originals[i].mesh);
    assert.equal(frame.hour,originals[i].hour);
    for(const key of Object.keys(originals[i].storm))
      assert.deepEqual(frame.storm[key], originals[i].storm[key]);
  }
  assert.equal(copy.rng(),sim.rng());assert.equal(copy.names.random(),sim.names.random());
  assert.equal(copy.identifiers.formal.get('W:0'),sim.identifiers.formal.get('W:0'));
  assert.deepEqual(g.upperCloud.ice,f.upperCloud.ice);
  assert.deepEqual(g.water,f.water);
  for(const [world,field,details] of [[sim,f,d],[copy,g,restored.details]]){
    world.advance(.5);field.setOcean(world.ocean.snapshot(world.hours));
    field.advance(.5,world.env,world.systems);details.update(world.systems,world.env);
  }
  assert.deepEqual(g.water,f.water);
  assert.deepEqual(restored.details.patches.get(s.id).water,d.patches.get(s.id).water);
  await assert.rejects(()=>decode(blob.slice(0,-5)));
});

test('a thinned lifetime samples in time, keeps a stable scale and follows the short dateline arc',()=>{
  const record=(hour,lon,value)=>({hour,storm:{lon,lat:20,age:hour,wind:value},
    span:1+value/100,radius:300,sky:new Uint8Array([value])});
  const frames=observationTimeline([record(0,179,0),record(1,-179,40),record(1.25,-178,50)]);
  assert.deepEqual(frames.map(f=>f.hour),Array.from({length:11},(_,i)=>i/8));
  assert.equal(frames[4].storm.lon,180);
  assert.equal(new Set(frames.map(f=>f.viewSpan)).size,1);
  assert.deepEqual(frames.map(f=>f.sky[0]),Array.from({length:11},(_,i)=>i*5));
  assert.equal(observationTimeline([record(10,10,1)])[0].hour,10);
  const long=observationTimeline([record(0,10,0),record(550,90,120),record(660,100,200)]);
  assert.equal(long.length,320);assert.equal(long.at(-1).hour,660);
  assert.ok(long.every((f,i)=>i===0||Math.abs(f.hour-long[i-1].hour-660/319)<1e-9));
});

test('a recenter and a missing inner grid do not snap the eyewall to a new pixel',()=>{
  const record=(hour,offset)=>{
    const data=new Uint8Array(4*4*4);
    for(let j=0;j<4;j++)data[4*(4*j+1+offset)]=100;
    return {hour,storm:{lon:145,lat:0},span:1,radius:500,sky:new Uint8Array(8),
      mesh:{top:-.1,bottom:.1,bounds:{west:143-offset,east:147-offset},data}};
  };
  const missing={...record(1,0),mesh:null};
  const frames=observationTimeline([record(0,0),record(.5,1),missing]);
  for(const frame of frames){
    assert.equal(frame.mesh.data[4],100);
    assert.equal(frame.mesh.bounds.west,143);
  }
  assert.deepEqual(frames.map(f=>f.mesh.weight),[1,1,1,1,1,.75,.5,.25,0]);
});
