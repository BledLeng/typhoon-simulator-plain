import {test} from 'node:test';
import assert from 'node:assert/strict';
import {cloudSolutionKey,cloudDispatchInterval,cloudStepCost,SimulationClock} from '../dist/cloud-clock.js';
import {MoistAtmosphere} from '../dist/cloud-field.js';
import {environment} from '../dist/simulation.js';
import {CloudRenderer} from '../dist/cloud-renderer.js';
import {CloudPresentation} from '../dist/cloud-presentation.js';

test('fast forward and pause keep wind, pressure and rings on the displayed IR exposure',()=>{
  const a={id:1,lat:10,lon:179,wind:33,pressure:981,speed:10,windEnvelope:[[120]]};
  const b={...a,lon:-179,wind:37,pressure:975,windEnvelope:[[144]]};
  const pending={...b,wind:41,pressure:968,windEnvelope:[[183]]};
  const presentation={fromStorms:new Map([[1,a]]),storms:new Map([[1,b]]),alpha:.5};
  const view={showWindRings:true,presentation};
  const show=()=>CloudRenderer.prototype.displayed.call(view,pending);
  assert.deepEqual(show(),{...a,lon:180,wind:35,pressure:978,windEnvelope:[[132]]});
  presentation.alpha=1;view.paused=true;
  assert.deepEqual(show(),b);
  assert.equal(pending.wind,41);
});

test('startup and layer repaints do not throttle subsequent physics steps',()=>{
  let mean=cloudStepCost(undefined,1250,undefined,0);
  assert.equal(mean,0);
  mean=cloudStepCost(mean,80,0,.5);
  assert.equal(mean,80);
  assert.equal(cloudStepCost(mean,900,.5,.5),80);
  mean=cloudStepCost(mean,1800,.5,1);
  assert.equal(mean,100);
  for(let i=1;i<25;i++)mean=cloudStepCost(mean,180,i,i+.5);
  assert.ok(mean>175 && mean<180);
});

test('24 Hz presentation does not regenerate identical numerical cloud frames',()=>{
  const sim={hours:0,systems:[{id:1}],env:{revision:0}};
  const keys=new Set();
  for(let frame=0;frame<240;frame++){sim.hours=frame/24;keys.add(cloudSolutionKey(sim,'cloud'));}
  assert.equal(keys.size,20);
  const old=cloudSolutionKey(sim,'cloud');
  sim.systems=[{id:2}];assert.notEqual(cloudSolutionKey(sim,'cloud'),old,'same-count replacement still publishes');
  assert.notEqual(cloudSolutionKey(sim,'sst'),cloudSolutionKey(sim,'cloud'));
  const changed=cloudSolutionKey(sim,'cloud');sim.env.revision++;
  assert.notEqual(cloudSolutionKey(sim,'cloud'),changed);
});
test('deferred previous-state lighting produces the same blended pixels',()=>{
  const f=new MoistAtmosphere(42,64,48);f.advance(1,environment(42),[]);
  const expected=f.pixels('cloud',.5);
  f.lightTime=-Infinity;f.pixels('cloud',1);
  assert.equal(f.previousLightDirty,true);
  assert.deepEqual(f.pixels('cloud',.5),expected);
});
test('renderer sends a new solution on time ticks and cheap probe-only messages while paused',()=>{
  const sent=[],sim={hours:0,systems:[{id:1}],env:{revision:0},ocean:{snapshot:()=>({cells:[]})}};
  const r={simulation:sim,layer:'cloud',presentation:{paint:()=>false},pending:false,lastRequest:-Infinity,
    worker:{postMessage:d=>sent.push(d)},invalidate(){this.invalidated=true;}};
  CloudRenderer.prototype.update.call(r,0);r.pending=false;
  sim.hours=.25;CloudRenderer.prototype.update.call(r,250);assert.equal(sent.length,1);
  sim.hours=.5;CloudRenderer.prototype.update.call(r,500);r.pending=false;assert.equal(sent.length,2);
  r.probe={lon:140,lat:20};CloudRenderer.prototype.update.call(r,650);
  assert.deepEqual(sent[2],{type:'inspect',probe:r.probe});
  CloudRenderer.prototype.accept.call(r,{inspectionOnly:true,inspection:{temperature:27}});
  assert.equal(r.pending,false);assert.equal(r.inspection.temperature,27);assert.equal(r.invalidated,true);
  CloudRenderer.prototype.update.call(r,750);assert.equal(sent.length,3);
  r.fieldHours=.5;r.workMeanMs=900;
  sim.hours=1;CloudRenderer.prototype.update.call(r,1000);assert.equal(sent.length,4);
  CloudRenderer.prototype.update.call(r,1001);assert.equal(sent.length,4);
});
test('requested speed schedules numerical ticks independently of 24Hz presentation',()=>{
  assert.equal(cloudDispatchInterval(0,1),500);
  assert.equal(cloudDispatchInterval(0,24),1000/48);
  for(const workMs of [40,100,300])assert.equal(cloudDispatchInterval(workMs,24),workMs*1.08);
  assert.ok(cloudDispatchInterval(100,24)<cloudDispatchInterval(100,1));
});

test('clock retains blocked time, bounds catch-up and clears it on pause',()=>{
  const clock=new SimulationClock();
  assert.equal(clock.advance(.1,24,true,0,0),.5);
  assert.equal(clock.advance(.1,24,true,.5,0),0);
  assert.equal(clock.debt,1);
  assert.equal(clock.advance(.001,24,true,.5,.5),.5);
  clock.advance(0,24,false,1,1);assert.equal(clock.debt,0);
  assert.equal(clock.advance(.001,1,true,1,1),.001);
});

test('fixed circulation steps consume the same time at 60, 90 and 120 Hz',()=>{
  for (const hz of [60,90,120]) for(const rate of [1,3,6,12,24]){
    const clock=new SimulationClock(true);
    let hours=0,ticks=0;
    for(let frame=0;frame<hz*5;frame++){
      const completed=.5*Math.floor(hours*2+1e-8);
      const step=clock.advance(1/hz,rate,true,hours,completed);
      assert.ok(Math.abs(24*step-Math.round(24*step))<1e-9);
      hours+=step;ticks+=Math.round(step*24);
    }
    assert.equal(ticks,rate*120);
    clock.advance(0,rate,false,hours,hours);
    assert.equal(clock.advance(1/2000,rate,true,hours,hours),0);
  }
  const legacy=new SimulationClock(true);
  assert.ok(Math.abs(legacy.advance(.3,1,true,.485,0)-.015)<1e-8);
});

test('a fast enough worker can advance 24 simulated hours per real second without coarsening steps',()=>{
  for(const rate of [1,3,6,12,24]) {
    const clock=new SimulationClock();let hours=0,completed=0;
    for(let i=0;i<1200;i++) {
      const step=clock.advance(1/120,rate,true,hours,completed);
      assert.ok(step<=.5+1e-9);hours+=step;
      completed=Math.floor((hours+1e-8)/.5)*.5;
    }
    assert.ok(Math.abs(hours-rate*10)<1e-6,`${rate}h/s advanced ${hours}h`);
  }
});
test('normal playback draws once per display frame until the exposure completes',()=>{
  for(const hz of [60,90,120]){
    let count=0;
    const p={current:{image:{},patches:[]},previous:{image:{},patches:[]},output:{},patchOutputs:new Map(),
      duration:1000,started:0,lastPaint:-Infinity,active:true,serial:0,mix:()=>count++};
    for(let frame=0;frame<=hz;frame++)if(CloudPresentation.prototype.paint.call(p,frame*1000/hz))count++;
    assert.equal(count,hz+1,`${hz}Hz display: ${count} cloud frames`);
    assert.equal(CloudPresentation.prototype.paint.call(p,1001),false);
  }
});
