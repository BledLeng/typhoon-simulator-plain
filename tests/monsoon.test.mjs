import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Simulation, sampleEnvironment, environment } from '../dist/simulation.js';
import { MoistAtmosphere } from '../dist/cloud-field.js';
import { loadCloudKernel } from '../dist/cloud-kernel.js';
import { impactSamples } from '../dist/landfall-sound.js';
import { flaq_shallowTarget } from '../dist/marine.generated.js';

test('western Pacific shear, seasonal break, active surge, and no forcing when disabled',()=>{
  const e=environment(42);
  const sample=(y,h=0,env=e)=>sampleEnvironment(env,138,y,h);
  assert.ok(sample(8).u > 0 && sample(8).v > 0 && sample(16).u < 0);
  assert.ok(sample(12).trough > sample(12,480).trough);
  assert.ok(sample(12).trough > 3*sample(12,0,{...e,seasonDay:10}).trough);
  assert.equal(sample(12,0,{...e,monsoon:0}).trough,0);
  assert.deepEqual(sampleEnvironment(e,-222,12,0),sample(12));
});

test('new ocean parcel closure requires moisture and weakens in descending air',()=>{
  const parcel=(vapor,sink)=>flaq_shallowTarget(vapor,0,20,47,2.5,.78,.06,sink);
  assert.equal(parcel(4,0),0);
  assert.ok(parcel(15,0)>parcel(15,.5));
  assert.ok(parcel(15,0)<.15);
});

test('anvil export moves across the dateline, decays, and cannot come from wind alone',()=>{
  const f=new MoistAtmosphere(61,144,96);
  f.advance(0,environment(61),[]);
  const sky=f.upperCloud;
  f.water.fill(0);
  f.envFields.u.fill(50); f.envFields.v.fill(0);
  f.envFields.upperU.fill(0); f.envFields.upperV.fill(0);
  const storm={wind:46,kind:'disturbance',lat:12,lon:174,radius:500,organization:.85};
  sky.advance(f,[storm],.5);
  assert.ok(sky.ice.every(v=>v===0));
  const start=f.width*48-1;
  f.water[start]=2; f.convection[start]=.15;
  sky.advance(f,[],.5);
  assert.ok(sky.ice[start+1-f.width]>0);
  const mass=()=>sky.ice.reduce((sum,x)=>sum+x,0);
  const first=mass();
  f.water.fill(0);
  sky.advance(f,[],.5);
  assert.ok(mass()>0 && mass()<first);
});

test('landfall requires a qualified crossing and the impact is finite and tapered',()=>{
  const sim=new Simulation(17);
  const storm=sim.add('disturbance',128,16,{wind:40});
  const cross=(lon,onLand,hours)=>{storm.lon=lon; sim.detectLandfall(storm,onLand,hours);};
  cross(128,false,.5); cross(127.96,true,.25); cross(127.95,false,.5);
  assert.equal(sim.landfalls.length,0);
  cross(127.78,true,.5); cross(127.60,true,.5); cross(127.48,false,.3); cross(127.22,true,.5);
  assert.equal(sim.landfalls.length,1);
  cross(127,false,3); cross(126.8,true,.5);
  assert.equal(sim.landfalls.length,2);
  for(const rate of [44100,48000]){
    const wave=impactSamples(rate,40);
    assert.equal(wave[0],0);
    assert.ok(Math.abs(wave.at(-1))<.0001);
    assert.ok(wave.every(x=>Math.abs(x)<1) && wave.some(x=>x>.12));
  }
});

test('bundled WASM matches JS including marine condensation and ice',async()=>{
  await loadCloudKernel(await readFile(new URL('../dist/cloud-kernel.wasm',import.meta.url)));
  const a=new MoistAtmosphere(42,128,96), b=new MoistAtmosphere(42,128,96);
  assert.ok(a.kernel); b.kernel=null;
  const e=environment(42), storm={id:1,kind:'disturbance',lon:140,lat:18,wind:42,radius:560,organization:.84};
  for(let t=0;t<14;t++){a.advance(.5,e,[storm]);b.advance(.5,e,[storm]);}
  for(const name of ['vapor','water','temperature','convection'])
    assert.ok(a[name].every((x,i)=>Math.abs(x-b[name][i])<2e-5),name);
  assert.ok(a.upperCloud.ice.every((x,i)=>Math.abs(x-b.upperCloud.ice[i])<2e-5));
});
