import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {forecastInput,integrateMember,summarizeForecast,passageSamples,separation,MEMBERS} from '../dist/forecast.js';
import {Simulation} from '../dist/simulation.js?v=eye-42';
import {parseMod,Mods} from '../dist/mods.js';

const sea={isLand:()=>false,elevation:()=>0};
const product=id=>parseMod(readFileSync(new URL('../plugins/official-'+id+'.tmod',import.meta.url),'utf8'));
test('older libraries keep only explicitly saved plugins; forecasts are opt-in',async()=>{
  const sat=product('satellite'),warm=product('warm-core'),forecast=product('forecast');
  const old=Object.getOwnPropertyDescriptor(globalThis,'localStorage');
  let data=JSON.stringify({schema:2,items:[warm]});
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{
    getItem:()=>data,setItem:(_,v)=>{data=v}
  }});
  try{
    const catalog=()=>new Mods().load();
    const lib=await catalog();
    assert.deepEqual([...lib.items.keys()],[warm.id]);
    await lib.add(forecast);
    lib.remove(forecast.id);
    assert.deepEqual([...(await catalog()).items.keys()],[warm.id]);
    assert.equal(await (await catalog()).add(forecast),true);
    assert.equal((await catalog()).items.size,2);
    for(const invalid of [{products:['rb']},{products:['members','members']},{fps:4},{members:500},{script:'x'},{engine:'__proto__'}]){
      assert.throws(()=>parseMod(JSON.stringify({...forecast,...invalid})));
    }
  }finally{
    if(old)Object.defineProperty(globalThis,'localStorage',old);
    else delete globalThis.localStorage;
  }
});

test('ensemble averages on the sphere, uses only active members and excludes the control',()=>{
  const run=(member,lon,wind,ended=false)=>({member,points:[{h:0,lon:179.7,lat:20,wind:30,pressure:980},
    ...ended?[]:[{h:6,lon,lat:20,wind,pressure:985}]]});
  const result=summarizeForecast([run(0,20,103),run(1,-179.6,50),run(2,179.6,40),run(3,104,60,true)]);
  assert.equal(result.path.length,2);
  const p=result.path[1];
  assert.ok(Math.abs(p.lon)>179.99);
  assert.equal(p.wind,45);
  assert.ok(p.radius>40&&p.radius<44);
  assert.equal(p.count,2);
  const pts=passageSamples(result.members[0]);
  assert.ok(pts.length>2&&pts.every(p=>Math.abs(p.lon)>179));
  assert.ok(pts.slice(1).every((p,i)=>separation(pts[i],p)<28.01));
});

test('50 genuine member trajectories, one repeatable control, no changes to simulation, naming, tracks or cold wake',()=>{
  const sim=new Simulation(117);
  const s=sim.add('disturbance',136,17,{wind:55,radius:510,organization:.9,convection:.8,warmCore:.9});
  sim.advance(.5);
  sim.select(s.id);sim.steer(1,0);
  const original=structuredClone(sim.checkpoint()),input=forecastInput(sim,s.id);
  const check=structuredClone(input);
  const all=Array.from({length:MEMBERS+1},(_,i)=>integrateMember(input,i,sea));
  const result=summarizeForecast(all);
  assert.equal(result.members.length,50);
  assert.equal(result.control.member,0);
  assert.deepEqual(integrateMember(input,0,sea),result.control);
  assert.deepEqual(integrateMember(input,25,sea),result.members[24]);
  assert.equal(new Set(all.map(m=>m.points[0].lon)).size,1);
  assert.equal(new Set(all.map(m=>m.points[4]?.lon)).size,51);
  assert.ok(result.path.length===21&&result.path[0].count===50);
  assert.ok(result.path.at(-1).radius>result.path[4].radius);
  for(const p of result.path){
    const points=result.members.map(m=>m.points[p.h/6]).filter(Boolean);
    assert.equal(p.count,points.length);
    assert.ok(points.filter(q=>separation(p,q)<=p.radius+1e-6).length>=Math.ceil(2*points.length/3));
    assert.ok(Number.isFinite(p.pressure+p.low+p.high+p.wind+p.radius));
    assert.ok(p.low<=p.high&&p.pressureLow<=p.pressureHigh);
  }
  assert.deepEqual(input,check);assert.deepEqual(sim.checkpoint(),original);
  const impact=integrateMember(input,0,{...sea,isLand:x=>x<135.4});
  assert.ok(impact.landfall?.h>0);
  assert.ok(impact.points[4].wind<result.control.points[4].wind);
});
