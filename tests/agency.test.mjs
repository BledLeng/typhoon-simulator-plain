import test from 'node:test';
import assert from 'node:assert/strict';
import {Simulation, systemName} from '../dist/simulation.js';
import {setAgency, currentBulletin, publish, gradesFor, advisoryName, modelGrade} from '../dist/agency.js';
import {namePools} from '../dist/storm-names.js';

const add=(sim,lon=135,lat=15)=>sim.add('disturbance',lon,lat,{wind:21,organization:.8});
test('agency can hold and promote invests without forcing the model',()=>{
  const sim=new Simulation(117);
  setAgency(sim,true);
  const s=add(sim),first=s.trackCode;
  assert.match(first,/^9\dW$/);
  assert.equal(s.stormName,undefined);
  assert.equal(systemName(s),'待定级');
  assert.equal(modelGrade(s),'热带风暴');
  const [name]=namePools['northwest-pacific'];
  assert.equal(namePools['northwest-pacific'].length,180);
  const measured=[s.pressure,s.wind,s.organization,sim.rng.state()];
  publish(sim,s.id,{grade:'热带扰动'});
  assert.equal(s.trackCode,first);
  publish(sim,s.id,{grade:'台风'});
  assert.equal(s.trackCode,'01W');
  assert.equal(s.stormName,name);
  assert.equal(s.lastInvestCode,first);
  assert.equal(systemName(s),'台风');
  assert.deepEqual([s.pressure,s.wind,s.organization,sim.rng.state()],measured);
  s.wind=74;
  sim.trackExtrema(s);
  assert.equal(systemName(s),'台风');
  assert.equal(modelGrade(s),'超级台风');
  publish(sim,s.id,{grade:'强台风'});
  publish(sim,s.id,{grade:'热带低压'});
  assert.equal(s.trackCode,'01W');
  assert.equal(systemName(s),'热带低压');
  assert.equal(s.bulletins.length,4);
  const restored=Simulation.resume(structuredClone(sim.checkpoint()));
  const r=restored.systems[0];
  assert.equal(restored.agencyMode,true);
  assert.deepEqual(r.bulletins,s.bulletins);
  assert.equal(currentBulletin(r).grade,'热带低压');
  restored.finishSystem(r,'消散');
  assert.deepEqual(restored.completed[0].bulletins,r.bulletins);
});

test('reject invalid grades, duplicate names and stale or non-tropical targets',()=>{
  const sim=new Simulation(7);
  setAgency(sim,true);
  const a=add(sim),b=add(sim);
  const name=namePools['northwest-pacific'][0];
  publish(sim,a.id,{grade:'热带风暴'});
  const before=structuredClone(b);
  for(const decision of [{grade:'强台风',name},{grade:'台风',name:'not in the pool'},{grade:'第五类飓风'}]){
    assert.throws(()=>publish(sim,b.id,decision));
  }
  assert.deepEqual(b,before);
  const high=sim.add('anticyclone',35,48);
  assert.throws(()=>publish(sim,high.id,{grade:'热带风暴'}));
  assert.throws(()=>publish(sim,123456,{grade:'台风'}));
  setAgency(sim,false);
  assert.throws(()=>publish(sim,a.id,{grade:'台风'}));
  assert.ok(b.stormName&&b.stormName!==name);
  assert.equal(systemName(a),modelGrade(a));
});

test('cross-basin bulletins offer local grades and keep the original name',()=>{
  const sim=new Simulation(6);
  setAgency(sim,true);
  const s=add(sim,-131),name=namePools['northeast-pacific'][0];
  publish(sim,s.id,{grade:'第一类飓风'});
  assert.equal(s.trackCode,'01E');
  s.lon=155;sim.trackExtrema(s);
  assert.equal(advisoryName(sim,s,gradesFor(s)[0]),name);
  assert.equal(systemName(s),'第一类飓风');
  assert.ok(gradesFor(s).some(g=>g.name==='台风'));
  publish(sim,s.id,{grade:'台风'});
  assert.equal(systemName(s),'台风');
  assert.equal(s.stormName,name);
  assert.equal(s.bulletins[0].basin,'northeast-pacific');
  assert.equal(s.bulletins[1].basin,'northwest-pacific');
});

test('name queue advances on first qualifying grade only, never on preview, and survives saves',()=>{
  const sim=new Simulation(9); setAgency(sim,true);
  const [one,two,three]=namePools['northwest-pacific'];
  const a=add(sim),b=add(sim),c=add(sim);
  const ts=gradesFor(a).find(g=>g.minKnots===34);
  assert.equal(advisoryName(sim,b,ts),one);
  assert.equal(advisoryName(sim,a,ts),one);
  assert.equal(sim.names.decks.size,0);
  assert.equal(publish(sim,a.id,{grade:'热带低压'}).name,'');
  assert.equal(publish(sim,b.id,{grade:'强台风'}).name,one);
  assert.equal(publish(sim,b.id,{grade:'热带低压'}).name,one);
  assert.equal(publish(sim,b.id,{grade:'台风'}).name,one);
  assert.equal(publish(sim,a.id,{grade:ts.name}).name,two);
  const copy=Simulation.resume(structuredClone(sim.checkpoint()));
  assert.equal(publish(copy,c.id,{grade:ts.name}).name,three);
  assert.equal(copy.names.decks.get('northwest-pacific').length,177);
});
