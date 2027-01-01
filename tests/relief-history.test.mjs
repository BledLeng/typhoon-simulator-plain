import test from 'node:test';
import assert from 'node:assert/strict';
import {CloudArchive} from '../dist/cloud-archive.js';
import {replayKey,replayFrames,expandReplay} from '../dist/relief-history.js';
import {reliefTimeline} from '../dist/observation-time.js';
import {Simulation} from '../dist/simulation.js';
import {MoistAtmosphere} from '../dist/cloud-field.js';
import {CloudDetails} from '../dist/cloud-detail.js';
import {encode,decode} from '../dist/save-store.js';

test('long recording: recent sampling does not slow down, peak, birth and latest remain exportable',()=>{
  const sim=new Simulation(117),archive=new CloudArchive();
  const s=sim.add('disturbance',134,17,{wind:55,radius:700,organization:.9});
  const f=new MoistAtmosphere(117,64,48),d=new CloudDetails(f);
  f.advance(.5,sim.env,[s]);d.update([s],sim.env);
  // Reuse one solved grid to measure archive retention, not storm lifetime.
  for(let i=0;i<=1440;i++){
    s.wind=i===355?75:45;
    archive.record(f,d,[s],i/2);
  }
  const full=archive.past(s.id),play=archive.past(s.id,'incline');
  assert.ok(full.length<=320);
  assert.equal(full[0].hour,0);
  assert.equal(full.at(-1).hour,720);
  assert.ok(full.find(t=>t.hour===177.5));
  assert.ok(play.length>4*full.length);
  assert.ok(play.slice(1).every((f,i)=>f.hour>play[i].hour&&f.hour<=play[i].hour+1));
  assert.equal(play.at(-1).hour-play.at(-2).hour,.5);
  assert.ok(full.every(f=>!f.compact));
  const read=reliefTimeline(play);
  assert.ok(read(200.35).hour>play[200].hour);
  assert.equal(read(200.35).mesh.data.length,160*160*4);
});

test('GPU keys keep independent nested grids, texture coordinates and inner columns after storage',async()=>{
  const width=320,height=41,rows=height+160,pixels=new Uint8Array(width*rows*4).fill(201);
  for(let y=height;y<rows;y++){
    pixels.fill(37,y*width*4,(y*width+160)*4);
    pixels.fill(85,(y*width+160)*4,(y+1)*width*4);
  }
  const inner=new Uint8Array(64*64*4).fill(53);
  const aux={width,height,rows,pixels,meshes:[{id:1,rm:28,inner},{id:2,rm:52,inner}],
    origin:[1,.2,123.5,101],sample:[341,340,42,31],step:[1,1]};
  const light=new Uint8Array(243*201*2).fill(103);
  const f={sky:new Uint8ClampedArray(72*72*8).fill(61),
    ir:{width:243,height:201,light,aux,samples:new Uint16Array(243*201)},storm:{id:1,wind:46,kind:'disturbance'},hour:10};
  const key=replayKey(f);
  assert.deepEqual(key.ir.aux.sample,[170.5,170,42,31]);
  assert.deepEqual(key.ir.aux.origin,[1,.2,61.75,50.5]);
  assert.equal(key.ir.light.length,122*101*2);
  assert.equal(key.ir.samples,undefined);
  const recovered=expandReplay(await decode(await encode(key)));
  assert.deepEqual(recovered.ir.aux.pixels,pixels);
  assert.deepEqual(recovered.inner,inner);
  assert.deepEqual([...recovered.sky],[...f.sky]);
  const archive=new CloudArchive();
  archive.entries.set(1,{frames:[f],sampled:10,step:.5,inserts:[{...key,hour:9.5}]});
  archive.record(null,null,[f.storm],10);
  assert.deepEqual(replayFrames(archive.entries.get(1)).map(f=>f.hour),[9.5,10]);
  archive.retire([]);
  assert.ok(archive.entries.get(1).bytes>pixels.byteLength+light.byteLength);
  assert.equal(archive.past(1,'incline').length,2);
  assert.equal(archive.past(1).length,1);
});
