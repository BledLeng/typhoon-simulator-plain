import test from 'node:test';
import assert from 'node:assert/strict';
import {bandReturn} from '../dist/cloud-overturning.js';
import {parcelAtlas} from '../dist/cloud-parcels.js';

function patch(){
  const w=32,h=28,n=w*h;
  const f={width:w,height:h,n,
    kmx:Float32Array.from({length:h},(_,i)=>5+i*.05),
    kmy:Float32Array.from({length:h},(_,i)=>5.2+i*.04)};
  for(const k of ['water','cold','convection','coreSupport','lift','sink'])f[k]=new Float32Array(n);
  return f;
}
test('a nested rainband displaces air locally, conserving area-weighted exchange even at an open edge',()=>{
  const f=patch(),i=f.width*14;
  f.water[i]=1.5;f.convection[i]=.5;
  bandReturn(f);
  assert.ok(f.lift[i]>0);
  assert.ok(f.lift.some(x=>x<0));
  assert.ok(f.sink.some(x=>x>0));
  let sum=0;
  f.lift.forEach((up,j)=>{
    const y=Math.floor(j/f.width);
    sum+=up*f.kmx[y]*f.kmy[y];
    if(j%f.width>=16)assert.equal(up,0);
  });
  assert.ok(Math.abs(sum)<1e-6);
  assert.equal(f.water[i],1.5);
  f.lift.fill(0);f.sink.fill(0);
  f.coreSupport[i]=1;
  bandReturn(f);
  assert.ok(f.lift.every(x=>x===0)&&f.sink.every(x=>x===0));
});
test('a homogeneous sheet generates no false flow, a rain-cooled pocket descends',()=>{
  const f=patch(),i=12*f.width+10;
  f.water.fill(1);f.convection.fill(.15);
  bandReturn(f);
  assert.ok(f.lift.every(x=>x===0));
  f.cold[i]=2;
  bandReturn(f);
  assert.ok(f.lift[i]<0&&f.sink[i]>0);
  assert.ok(f.lift.some(x=>x>0));
});
test('marine subcolumns have clear gaps and bright heads, and recover the same seed',()=>{
  const a=parcelAtlas(117);
  const liquid=a.filter((_,i)=>i%4===0);
  assert.ok(liquid.filter(x=>!x).length>liquid.length*.25);
  assert.ok(liquid.filter(x=>x>70).length>100);
  assert.notDeepEqual(parcelAtlas(12),a);
  assert.deepEqual(parcelAtlas(117),a);
});
