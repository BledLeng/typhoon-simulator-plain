import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {outbreaks,coldAt,winterTerrain} from '../dist/cold-surge.js';
import {iceSheet,advanceSnow,landAir} from '../dist/snow.js';
import {Terrain} from '../dist/terrain.js';
import {environment,sampleEnvironment} from '../dist/simulation.js';
import {MoistAtmosphere} from '../dist/cloud-field.js';
import {packFields,resumeFields} from '../dist/field-checkpoint.js';

const env={...environment(117),seasonDay:15};

test('the same seeded cold wave advances, a ridge delays and attenuates it, a pass admits it',()=>{
  const ridge=winterTerrain((x,y)=>Math.abs(y-43)<=.55?3000:0);
  const gap=winterTerrain((x,y)=>Math.abs(y-43)<=.55&&Math.abs(x-121)>1?3000:0);
  function peak(lat,relief){
    let max=0,at=0;
    for(let h=410;h<535;h++){
      const events=outbreaks(env,h,relief);
      const {drop}=coldAt(events,118,lat,h);
      if(drop>max){max=drop;at=h}
    }
    return {max,at};
  }
  const north=peak(45),plain=peak(35),blocked=peak(35,ridge),pass=peak(35,gap);
  assert.ok(north.at<plain.at&&plain.at<blocked.at);
  assert.ok(plain.max>10 && blocked.max<plain.max*.4);
  assert.ok(pass.max>blocked.max*2 && pass.at<blocked.at);
  const e=sampleEnvironment(env,118,35,plain.at),base=sampleEnvironment(env,118,35,plain.at,[]);
  assert.ok(e.temperature<base.temperature-8 && e.v<base.v && e.pressure>base.pressure);
});

test('seasonal cold source changes hemispheres, timing varies, seed replay is exact',()=>{
  const winter=outbreaks(env,432);
  const summer=outbreaks({...env,seasonDay:197},432);
  assert.ok(winter.length && winter.every(e=>e.sign>0));
  assert.ok(summer.length && summer.every(e=>e.sign<0));
  assert.deepEqual(outbreaks(env,432),winter);
  assert.notEqual(outbreaks({...env,seed:18},432)[0].start,winter[0].start);
});

test('Greenland and Antarctic interiors have permanent land ice, not permanent snowfall',()=>{
  const bytes=readFileSync(new URL('../dist/data/elevation.i16',import.meta.url));
  const terrain=new Terrain(new Int16Array(bytes.buffer,bytes.byteOffset,bytes.length/2));
  for(const [lon,lat] of [[-43,72],[82,-78]]){
    const h=terrain.elevation(lon,lat);
    assert.equal(iceSheet(lon,lat,h),1);
    for(const day of [15,200])assert.ok(landAir(-2,-1,lat,day,h)<0);
  }
  assert.equal(iceSheet(116,38,100),0);
});

test('snow requires condensate, persists after clearing, resumes and thaws without covering sea',()=>{
  const land=new Uint8Array(64*64);
  const i=16*64+10;
  land[i]=1;
  const fresh=()=>new MoistAtmosphere(env.seed,64,64,land);
  const f=fresh();
  f.advance(0,env,[]);
  f.snowpack.fill(0);
  f.temperature.fill(-6);f.envFields.temperature.fill(-6);
  f.water.fill(0);
  advanceSnow(f,.5);
  assert.equal(f.snowpack[i],0);
  f.water.fill(2);
  advanceSnow(f,.5);
  assert.ok(f.snowpack[i]>0);
  assert.equal(f.snowpack[i+1],0);
  const amount=f.snowpack[i];
  f.water.fill(0);
  advanceSnow(f,1);
  assert.equal(f.snowpack[i],amount);
  const state=structuredClone(packFields(f,null,null,0)),restored=fresh();
  resumeFields(restored,state,env,false);
  assert.deepEqual(restored.snowpack,f.snowpack);
  restored.temperature.fill(10);restored.envFields.temperature.fill(10);
  advanceSnow(restored,4);
  assert.equal(restored.snowpack[i],0);
  delete state.global.snowpack;
  const old=fresh();
  resumeFields(old,state,env,false);
  assert.ok(old.snowpack.every(Number.isFinite));
});


test('outbreak index retains unbinned values, dateline/extreme latitudes and in-place edits',()=>{
  const cold={type:'cold',lon:-179,lat:76,start:345,drop:42,radius:2600};
  const local={...env,events:[cold]};
  const waves=outbreaks(local,432),all=waves.slice();
  assert.ok(all.length>4);
  for(const time of [350,432,515]){
    for(let lat=-85;lat<90;lat+=5)for(let lon=-190;lon<=365;lon+=5)
      assert.deepEqual(coldAt(waves,lon,lat,time),coldAt(all,lon,lat,time));
  }
  assert.equal(outbreaks(local,435),waves);
  cold.lon=81;
  assert.notEqual(outbreaks(local,435),waves);
});
