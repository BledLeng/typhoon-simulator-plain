import test from 'node:test';
import assert from 'node:assert/strict';
import {cloudDepth,overturn} from '../dist/cloud-overturning.js';
import {visibleOpacity} from '../dist/cloud-shadow.js';
import {UpperCloud} from '../dist/upper-cloud.js';

test('warm precipitation does not generate a false ice canopy; dense ice settles faster',()=>{
  const col=v=>new Float32Array(4).fill(v);
  const f={n:4,width:2,height:2,temperature:col(27),water:col(2),convection:col(.25),
    tower:col(2),kmx:[22,22],kmy:[22,22],sink:col(0),
    envFields:{shear:col(0),humidity:col(98),u:col(0),v:col(0),upperU:col(0),upperV:col(0)}};
  const sky=new UpperCloud(f.n);
  sky.advance(f,[],.5);
  assert.equal(sky.ice[0],0);
  f.tower[0]=14;
  sky.advance(f,[],.5);
  assert.ok(sky.ice[0]>0);
  f.water.fill(0);
  sky.ice.set([.10,1]);
  sky.advance(f,[],.5);
  assert.ok(sky.ice[0]*10>sky.ice[1]);
  assert.equal(visibleOpacity(0),0);
  assert.ok(visibleOpacity(.35,.35)<visibleOpacity(.35,0));
  assert.ok(visibleOpacity(2,0)>visibleOpacity(1,0));
});

test('dry entrainment, shear and cold pools inhibit ascent, even with the same lift',()=>{
  const rise=(rh,excess,dry,shear)=>cloudDepth(27,rh,excess,dry,shear,.4,.75,17);
  const tall=rise(.94,1.35,.12,5);
  assert.ok(tall>12 && tall<=17);
  assert.ok(rise(.94,1.35,.9,25)<tall-2);
  assert.ok(rise(.94,-3,.12,5)<tall*.2);
  assert.equal(rise(.47,1.35,.12,5),0);
  assert.equal(cloudDepth(27,1,3,.1,0,0,0,17),0);
});

test('plume return crosses the date line, conserves area flux and respects the core',()=>{
  const width=12,height=7,n=width*height;
  const a=x=>new Float32Array(n).fill(x);
  const f={width,height,n,kmx:[50,54,61,67,70,72,74],kmy:[71,72,73,74,78,80,81],
    land:a(0),water:a(.2),vapor:a(3.8*Math.exp(.059*24)*.94),cold:a(0),
    convection:a(0),temperature:a(24),seaCooling:a(0),coreSupport:a(0),lift:a(0),sink:a(0),
    envFields:{sst:a(28),humidity:a(75),convectiveActivity:a(0),front:a(0)}};
  overturn(f);
  assert.ok(f.lift.every(x=>x===0));
  const i=3*width;
  f.envFields.convectiveActivity[i]=.88;
  f.coreSupport[i+1]=1;
  overturn(f);
  assert.ok(f.lift[i]>0 && f.lift[i+width-1]<0 && f.sink[i+width-1]>0);
  assert.equal(f.lift[i+1],0);
  const sum=f.lift.reduce((s,v,k)=>s+v*f.kmx[Math.floor(k/width)]*f.kmy[Math.floor(k/width)],0);
  assert.ok(Math.abs(sum)<.001);
});
