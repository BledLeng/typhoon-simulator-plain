import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {parseMod,Mods} from '../dist/mods.js';
import {computeDashboard,evaluate} from '../dist/mod-program.js';
const get=f=>parseMod(readFileSync(new URL('../'+f+'.tmod',import.meta.url),'utf8'));
const m=get('examples/intensity-lab'),o=get('examples/pacific-watch');
test('v2: real time interpolation, missing records, units, date line and independent calculations',()=>{
  const rows=computeDashboard(m,[[179,0,10,0],[-179,0,20,12,990],[-177,0,40,30,920]]);
  assert.equal(rows[0].dp,null);assert.equal(rows[2].dp,93);
  assert.ok(Math.abs(rows[2].trend-25*3.6/1.852)<1e-9);
  assert.equal(rows[1].trend,null);
  assert.ok(Math.abs(rows[2].traveled-444.78)<.1);
  assert.equal(rows[2].heading,90);
  assert.equal(evaluate(m.alerts[0].when,rows[2]),1);
  assert.equal(evaluate(['/',1,0],{}),null);
  assert.equal(evaluate(['if',1,2,['/',1,0]],{}),2);
});
test('v2: reject forged ids, scripts, unsupported operators, deep trees, nonfinite and huge geometry',async()=>{
  const deep=Array.from({length:11}).reduce(a=>['abs',a],1);
  for(const formula of ['location','constructor',['__proto__',2],['call',1],['+',1],deep,1e20])
    assert.throws(()=>parseMod(JSON.stringify({...m,metrics:[{...m.metrics[0],formula}]})));
  for(const extra of [{code:'x'},{author:5},{metrics:[]},{id:'circling.fake'},{url:'http://example.com'}])
    assert.throws(()=>parseMod(JSON.stringify({...m,...extra})));
  for(const bad of [{points:[[200,90]]},{color:'url(foo)'},{points:Array(1800).fill([0,1])}]){
    assert.throws(()=>parseMod(JSON.stringify({...o,features:[{...o.features[2],...bad}]})));
  }
  const lib=new Mods();
  await assert.rejects(()=>lib.add({...get('plugins/official-forecast'),name:'X'},false),/reserved/);
  await lib.add(m,false);await lib.add(o,false);
  await assert.rejects(()=>lib.add(m,false),/exists/);
  lib.disabled.add(m.id);
  await lib.add({...m,revision:2},false);
  assert.equal(lib.active()[0].id,o.id);
  assert.equal(lib.items.size,2);
});
test('no manifests ship with a fresh application',()=>{
  assert.deepEqual(readdirSync(new URL('../dist',import.meta.url)).filter(x=>x.endsWith('.tmod')),[]);
});
