import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {channels,support} from '../dist/coffee.js';
import {Mods,parseMod} from '../dist/mods.js';

const plugin=path=>parseMod(readFileSync(new URL(path,import.meta.url),'utf8'));

test('2.5D is an optional validated viewer, not a default observation',async()=>{
  const library=new Mods();
  const mod=plugin('../plugins/official-incline.tmod');
  assert.deepEqual(library.active(),[]);
  await library.add(mod,false);
  assert.deepEqual(library.active(),[mod]);
  assert.ok(library.catalog.has(mod.id));
  assert.throws(()=>parseMod(JSON.stringify({...mod,products:['track']})),/format/);
  assert.throws(()=>parseMod(JSON.stringify({...mod,fps:4})),/format/);
  await assert.rejects(()=>new Mods().add({...mod,name:'Replacement'},false),/reserved/);
  library.toggle(mod.id);
  assert.deepEqual(library.active(),[]);
  library.toggle(mod.id);
  assert.equal(library.active().length,1);
  library.remove(mod.id);
  assert.deepEqual(library.active(),[]);
});

test('published two-channel .tmod is importable alongside the official preset',async()=>{
  const mods=new Mods();
  assert.equal(mods.items.size,0);
  await mods.add(plugin('../plugins/official-satellite.tmod'),false);
  const mod=plugin('../examples/wide-ir.tmod');
  assert.equal(await mods.add(mod,false),true);
  assert.equal(mods.items.size,2);
  assert.deepEqual(mod.products,['ir-ott','ir-rbtop']);
  assert.equal(mod.fps,6);
  assert.equal(mod.extent,1.25);
  await assert.rejects(()=>mods.add(mod,false),/exists/);
  await assert.rejects(()=>mods.add({...mod,id:'circling.someone'},false),/reserved/);
  for(const bad of [{script:'code'},{fps:9},{products:['cloud','cloud']},{extent:0.2}]){
    assert.throws(()=>parseMod(JSON.stringify({...mod,...bad})),/format/);
  }
});

test('coffee sheet points to the public Circling creator page, not a feed or user profile',()=>{
  const creator=channels(support).find(item=>item.id==='afdian');
  assert.equal(creator.url(),'https://ifdian.net/a/bledleng');
  for(const slug of ['../feed','https://example.org','bledleng/plan','bledleng#other']){
    assert.deepEqual(channels({afdian:slug}),[]);
  }
});

test('support actions require configured public handles or local, scoped assets',()=>{
  assert.deepEqual(channels({}),[]);
  assert.deepEqual(channels({paypal:'@wrong',afdian:'x?continue=bad',wechat:{6:'https://example.org/code.png'},alipay:{open:'../x.png'}}),[]);
  const [wechat,alipay,creator,pp]=channels({wechat:{open:'support-wechat.png',6:'support-wechat-6.png'},alipay:{12:'support-alipay-12.png'},afdian:'demo-creator',paypal:'demo'});
  assert.equal(wechat.fixed(6),true);
  assert.equal(wechat.fixed(12),false);
  assert.equal(wechat.image(12),'support-wechat.png');
  assert.deepEqual(alipay.amounts,[12]);
  assert.equal(creator.url(),'https://ifdian.net/a/demo-creator');
  assert.equal(pp.url(5),'https://paypal.me/demo/5USD');
  assert.equal(pp.url(-1),null);
});
