import test from 'node:test';
import assert from 'node:assert/strict';
import {MoistAtmosphere} from '../dist/cloud-field.js';
import {advanceEyeLowCloud} from '../dist/eye-low-cloud.js';
import {advanceOutflowTop} from '../dist/upper-cloud.js';

const storm={id:1,kind:'disturbance',eye:.72,wind:130,coreRadius:36,
  lon:150,lat:15,organization:.93,u:0,v:0};
const mid=16*33+16;
function column(humidity){
  const f=new MoistAtmosphere(3,33,33,null,{west:149,east:151,north:16,south:14});
  const uniform=x=>new Float32Array(f.n).fill(x);
  f.envFields={sst:uniform(30),humidity:uniform(humidity),shear:uniform(4),
    upperU:uniform(0),upperV:uniform(0)};
  f.forcingNoise=()=>.5;
  f.temperature.fill(27);
  f.vapor.fill(3.8*Math.exp(.059*27)*humidity/100);
  return f;
}

test('a marginal marine inversion can support broken low clouds without deep cloud',()=>{
  const f=column(64);
  advanceEyeLowCloud(f,[storm],8);
  const w=f.eyeWater[mid],q=f.eyeVapor[mid];
  assert.ok(q>0&&q<3.8*Math.exp(.059*(30-5.64)),'grid mean remains unsaturated');
  assert.ok(w>0&&w<.1,'a small cloudy fraction must survive');
  assert.equal(f.eyeWater[0],0);
  assert.ok(f.water.every(v=>v===0)&&f.convection.every(v=>v===0));
  advanceEyeLowCloud(f,[],4);
  assert.ok(f.eyeWater[mid]<w&&f.eyeVapor[mid]<q,'a departed eye leaves no permanent patch');
});

test('neither a high wind nor a clear optical opening can supply shallow water by itself',()=>{
  for(const variant of ['dry','land','cold']){
    const f=column(variant==='dry'?25:90);
    if(variant==='land')f.land.fill(1);
    if(variant==='cold')f.envFields.sst.fill(14);
    advanceEyeLowCloud(f,[storm],6);
    assert.ok(f.eyeWater.every(w=>w===0),variant);
  }
});

test('outflow keeps a higher top in moist sustained ascent, without creating condensate',()=>{
  const height=(rh,water)=>{
    const f=column(rh);
    f.water.fill(water);f.convection.fill(.085);f.lift.fill(.25);
    for(let i=0;i<6;i++)advanceOutflowTop(f,storm,storm.coreRadius,.5);
    assert.ok(f.water.every(w=>w===water));
    assert.ok(f.outflowTop.every(h=>Number.isFinite(h)&&h>=0&&h<=1));
    const high=f.outflowTop[mid];
    f.water.fill(0);
    advanceOutflowTop(f,storm,storm.coreRadius,.5);
    assert.equal(f.outflowTop[mid],0,'no cold canopy once the column is dry');
    return high;
  };
  assert.ok(height(94,3)>height(43,3)+.05);
  assert.equal(height(94,0),0);
});
