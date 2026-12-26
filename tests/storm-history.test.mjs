import test from 'node:test';
import assert from 'node:assert/strict';
import {CloudArchive} from '../dist/cloud-archive.js';
import {Simulation} from '../dist/simulation.js';
import {encode,decode} from '../dist/save-store.js';
import {indexStorms,pathOf,unwrapped} from '../dist/storm-history.js';
import {observationTimeline} from '../dist/observation-time.js';
import {CloudPresentation} from '../dist/cloud-presentation.js';
import {CloudRenderer} from '../dist/cloud-renderer.js';

test('retirement preserves real time stamps, peak, track and the original observation after save',async()=>{
  const sim=new Simulation(117,()=>false);
  const s=sim.add('disturbance',179.5,12,{wind:51,organization:.8});
  sim.advance(2);
  sim.finishSystem(s,'消散');
  const completed=sim.completed[0];
  assert.equal(pathOf(completed).length,s.trail.length+1);
  assert.ok(indexStorms({completed:sim.completed,systems:[]})[0].title.includes(s.trackCode));
  const a=new CloudArchive();
  const frames=Array.from({length:31},(_,i)=>({hour:i/2,span:2,sky:new Uint8Array([i]),storm:{...s,wind:i===17?75:51}}));
  a.entries.set(s.id,{frames,step:.5});
  a.retire([]);
  const old=a.past(s.id);
  assert.deepEqual(old,frames);
  a.trim(a.entries.get(s.id).expires);
  const compact=a.past(s.id);
  assert.equal(compact.length,8);
  assert.ok(compact.includes(frames[17]));
  assert.equal(compact[0],frames[0]);
  assert.equal(compact.at(-1),frames.at(-1));
  assert.equal(old.at(-1).hour,15);
  assert.ok(old.includes(frames[17]));
  const loaded=(await decode(await encode({history:a.entries}))).history;
  const shown=observationTimeline(loaded.get(s.id).frames,true);
  assert.deepEqual(shown.map(f=>f.hour),compact.map(f=>f.hour));
  assert.equal(shown.find(f=>f.hour===8.5).sky[0],17);
  assert.deepEqual(a.past(s.id+1),[]);
});

test('track across date line stays local; unavailable older paths stay unavailable',()=>{
  const p=unwrapped([[179,16,30],[-179,15,35],[-178,16,35]]);
  assert.ok(Math.abs(p[2].x-p[0].x)<.06);
  assert.deepEqual(pathOf({endHour:123}),[]);
});

test('buffer a fast second solve without snapping a partly displayed blend',()=>{
  const p=Object.assign(Object.create(CloudPresentation.prototype),
    {frameId:0,serial:0,alpha:1,lastPaint:-Infinity,detail:{}});
  const frame=h=>({layer:'cloud',fieldHours:h,bitmap:{width:10,height:10},channels:{hour:h}});
  const paint=t=>{p.paint(t);return p.fromHour+(p.hour-p.fromHour)*p.alpha};
  p.accept(frame(0),0,false,6);p.accept(frame(.5),85,false,6);
  const a=paint(117);
  p.accept(frame(1),135,false,6);
  assert.ok(a>0&&a<.5);
  assert.ok(paint(151)<.5);
  assert.ok(paint(216)>.5);
  p.finish(220);
  assert.equal(p.alpha,1);assert.equal(p.active,false);assert.equal(p.hour,1);
  p.accept({...frame(1),layer:'infrared'},230,true,6);
  assert.equal(p.layer,'infrared');assert.equal(p.duration,0);
});

test('overlay follows the displayed sky through the date line, without mutating the simulation',()=>{
  const a={id:1,lon:179,lat:10,wind:56,pressure:930,speed:14};
  const b={...a,lon:-179,wind:54,pressure:934};
  const r={presentation:{fromStorms:new Map([[1,a]]),storms:new Map([[1,b]]),alpha:.5}};
  const s=CloudRenderer.prototype.displayed.call(r,b);
  assert.equal(s.wind,55);assert.equal(s.pressure,932);assert.equal(s.lon,180);assert.equal(b.wind,54);
});
