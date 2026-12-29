import {test} from 'node:test';
import assert from 'node:assert/strict';
import {environment,sampleEnvironment,Simulation} from '../dist/simulation.js';
import {monthlyClimate} from '../dist/basin-climate.js';
import {outbreaks,coldAt} from '../dist/cold-surge.js';
import {setEnvironmentValue,startEnvironmentEvent,environmentEventEffects,dissipateEvents,eventState} from '../dist/environment-config.js';
import {MoistAtmosphere} from '../dist/cloud-field.js';
import {concentration,iceVolume,initialPack,evolveIce,LIQUIDUS,iceSkin} from '../dist/sea-ice.js';
import {coverBytes,winterProbe} from '../dist/snow.js';
import {windField,windPixels,sampleWind,windBearing} from '../dist/wind-field.js';
import {packFields,resumeFields} from '../dist/field-checkpoint.js';

test('air climatology retains a continental winter, a seasonal reversal, and no -25°C floor',()=>{
  for(const seed of [15,117,236,1251]){
    const env={...environment(seed),seasonDay:15};
    const mohe=sampleEnvironment(env,122,53,0);
    const south=sampleEnvironment(env,113,23,0);
    assert.ok(mohe.temperature < south.temperature-22);
    assert.ok(sampleEnvironment(env,160,82).temperature < -25);
    assert.equal(setEnvironmentValue(env,'seaTemperature',10),true);
    assert.equal(env.seaTemperature,15);
    assert.equal(sampleEnvironment(env,160,82).sst,sampleEnvironment({...env,seaTemperature:38},160,82).sst);
    assert.ok(sampleEnvironment(env,144,14).sst<18);
  }
  assert.ok(monthlyClimate(122,53,199).air>monthlyClimate(122,53,15).air+35);
  assert.ok(monthlyClimate(30,-40,15).air>monthlyClimate(30,-40,199).air);
  assert.deepEqual(monthlyClimate(180,72,380),monthlyClimate(-180,72,15));
  assert.ok(monthlyClimate(160,82,15).ice>.80);
  assert.ok(monthlyClimate(144,14,15).ice<.01);
});

test('local events lose strength locally across the dateline without an expiry time',()=>{
  const env={...environment(90),polarStrength:0};
  const point={lon:179,lat:-53,radius:1000,duration:60,drop:27,intensity:1.5};
  assert.equal(startEnvironmentEvent(env,'cold',0,{...point,lon:NaN}),false);
  assert.ok(startEnvironmentEvent(env,'cold',0,point));
  const waves=outbreaks(env,15);
  const pulse=(x,y,h=15)=>coldAt(waves,x,y,h);
  assert.ok(!('duration' in env.events[0]));
  assert.equal(pulse(179,-53,waves[0].rise).drop,27);
  assert.ok(pulse(179,-53).v>0);
  assert.ok(pulse(-179,-53).drop>pulse(179,-53).drop*.91);
  assert.equal(pulse(-30,-53).drop,0);
  assert.equal(pulse(179,-53,0).drop,0);
  assert.ok(pulse(179,-53,59).drop>pulse(179,-53,60).drop && pulse(179,-53,61).drop>0);
  assert.equal(pulse(179,-53,500).drop,0);
  assert.ok(eventState(env,env.events[0],100).remaining>pulse(179,-53,100).drop);
  assert.ok(pulse(179,-44,42).drop>pulse(179,-44,6).drop);
  for(const type of ['moist','shear','monsoon']){
    assert.ok(startEnvironmentEvent(env,type,0,point));
    const near=environmentEventEffects(env,179,-53,12)[type];
    assert.ok(near>0 && near<1.5);
    assert.ok(environmentEventEffects(env,-179,-53,12)[type]>near*.9);
    assert.ok(environmentEventEffects(env,48,-53,12)[type]<.001);
    assert.ok(environmentEventEffects(env,179,-53,60)[type]>0);
    assert.equal(environmentEventEffects(env,179,-53,750)[type],0);
  }
  assert.ok(environmentEventEffects(env,179,-53,12).u>0);
  dissipateEvents(env,750);assert.equal(env.events.length,0);
});

test('a cold pool loses more heat deficit over warm ocean than winter land; legacy timers are ignored',()=>{
  const env={...environment(90),polarStrength:0,seasonDay:14};
  for(const [lon,lat] of [[122,53],[140,16]])startEnvironmentEvent(env,'cold',0,{lon,lat,radius:1000,drop:27});
  const waves=outbreaks(env,60);
  const r=(lon,lat,h=60)=>coldAt(waves,lon,lat,h).drop;
  assert.ok(r(122,53)>2*r(140,16)&&r(140,16)>0);
  const legacy=structuredClone(env);legacy.events[0].duration=6;
  assert.equal(coldAt(outbreaks(legacy,60),122,53,60).drop,r(122,53));
  const late=outbreaks(env,144);
  assert.equal(coldAt(late,122,53,144).drop,r(122,53,144));
});

test('a frozen ocean loses vapor and heat, not the underlying liquid boundary',()=>{
  assert.equal(evolveIce(0,-35,19,50,24),0);
  const h=evolveIce(0,-25,LIQUIDUS,22,24);
  assert.ok(h>0&&h<.32);
  assert.ok(iceSkin(h,-25)<-2);
  assert.equal(evolveIce(h,12,9,45,120),0);
  assert.ok(concentration(h)>.1);
  const env={...environment(82),seasonDay:20,airOffset:-34,seaTemperature:15};
  const fresh=()=>new MoistAtmosphere(env.seed,72,60,new Uint8Array(72*60));
  const f=fresh();f.advance(0,env,[]);
  const initial=f.seaIce.slice();
  f.advance(12,env,[]);
  assert.ok(f.seaIce.some((h,i)=>initial[i]===0&&h>0));
  const index=f.seaIce.findIndex(h=>h>iceVolume(.9996));
  assert.ok(index>=0);
  assert.equal(coverBytes(f)[index],255);
  assert.equal(winterProbe(f,'sea-ice').data[index],1000);
  assert.ok(f.envFields.surfaceSaturation[index]<1);
  assert.ok(f.temperature.every(Number.isFinite));
  const state=structuredClone(packFields(f,null,null,0));
  const restored=fresh();resumeFields(restored,state,env,false);
  assert.deepEqual(restored.seaIce,f.seaIce);
  delete state.global.seaIce;
  const legacy=fresh();resumeFields(legacy,state,env,false);
  assert.ok(legacy.seaIce.every(Number.isFinite));
});

test('sea-ice area is invertible, does not saturate at 84%, and wraps at the dateline',()=>{
  for(const c of [0,.05,.6,.78,.84,.95,1])assert.ok(Math.abs(c-concentration(iceVolume(c)))<1e-9);
  for(let i=0;i<12;i++){
    const ice=initialPack(15+i*30);
    assert.equal(ice(-180,-65),ice(180,-65));
    assert.ok(ice(143,15)<.01);
  }
});

test('manual start month rebases the cover, but not the clock or saved reservoirs',()=>{
  const e={...environment(117),seasonDay:225};
  const f=new MoistAtmosphere(e.seed,144,120,new Uint8Array(144*120));
  f.advance(0,e,[]);
  const index=f.lat.findIndex(lat=>lat<75)*144+f.lon.findIndex(lon=>lon>=152);
  const air=f.temperature[index], old=f.seaIce;
  setEnvironmentValue(e,'seasonDay',15);
  f.advance(0,e,[]);
  assert.notEqual(f.seaIce,old);
  assert.ok(f.temperature[index]<air-8);
  assert.equal(f.time,0);
  const ice=f.seaIce;
  setEnvironmentValue(e,'humidity',55);
  f.advance(0,e,[]);
  assert.equal(f.seaIce,ice);
});

test('wind readout is meteorological, periodic, with subgrid interpolation and no state writes',()=>{
  assert.deepEqual([[0,-1],[-1,0],[0,1],[1,0]].map(([u,v])=>windBearing(u,v)),[0,90,180,270]);
  const map={uv:Int16Array.of(60,-40,60,-40,60,-40,60,-40),width:2,height:2,nests:[]};
  assert.deepEqual(sampleWind(map,.2,.6),[6,-4]);
  map.nests.push({box:[0,.5,.12,.12],weight:1,uv:Int16Array.of(780,0),width:1,height:1});
  assert.deepEqual(sampleWind(map,1,.5),[78,0]);
  assert.deepEqual(sampleWind(map,-.02,.5),sampleWind(map,.98,.5));
  assert.deepEqual(sampleWind(map,.06,.5),[6,-4]);
  assert.equal(windPixels(map).length,16);
  const sim=new Simulation(82);
  sim.add('disturbance',144,14,{wind:42,radius:550});
  const f=new MoistAtmosphere(sim.seed,80,60,new Uint8Array(80*60));
  f.advance(0,sim.env,sim.systems);
  const before=structuredClone(packFields(f,null,null,0));
  const wind=windField(f,null,sim.systems,true);
  assert.ok(wind.uv.some(x=>x!==0));
  assert.deepEqual(packFields(f,null,null,0),before);
});
