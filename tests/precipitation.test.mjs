import test from 'node:test';
import assert from 'node:assert/strict';
import {environment} from '../dist/simulation.js';
import {rainRate,snowFraction,precipitationField,samplePrecipitation} from '../dist/precipitation.js';
import {precipitationPixels} from '../dist/precipitation-renderer.js';

function grid(water,temperature=20){
  const column=x=>new Float32Array(64).fill(x);
  return {width:8,height:8,n:64,time:6,top:-2,bottom:2,
    water:column(water),temperature:column(temperature),convection:column(.1)};
}

test('new runs have a drier background without removing seed variability',()=>{
  const rh=Array.from({length:128},(_,i)=>environment(i).humidity);
  assert.ok(Math.min(...rh)>=60&&Math.max(...rh)<74);
  assert.ok(Math.max(...rh)-Math.min(...rh)>12);
});

test('precipitation derives from the solver sink, not elevated ice or cloud cover',()=>{
  const f=grid(.2);
  f.upperCloud={ice:new Float32Array(f.n).fill(7)};
  assert.equal(samplePrecipitation(precipitationField(f),.5,.5)[0],0);
  assert.equal(rainRate(.3,1),0);
  assert.ok(rainRate(2,.2)>rainRate(2,0));
  const excess=1.6,remaining=excess*Math.exp(-.5/4);
  assert.ok(Math.abs(rainRate(.3+remaining,0)*.5/1.6-(excess-remaining))<1e-8);
  assert.equal(snowFraction(-2),1);assert.equal(snowFraction(8),0);
  const cold=grid(4,-4),hot=grid(4);
  const [r,g,b]=precipitationPixels(cold,precipitationField(cold));
  assert.ok(b>r&&g>r);
  const rgb=precipitationPixels(hot,precipitationField(hot));
  assert.ok(rgb[0]>rgb[2]);
});

test('a fine rainband wraps at 180°, fades at its rim and does not mutate the atmosphere',()=>{
  const base=grid(0),nest={...grid(3),bounds:{west:160,east:200},top:-.3,bottom:.3,createdAt:0};
  const map=precipitationField(base,[nest]);
  const at=x=>samplePrecipitation(map,x,.5)[0];
  assert.ok(at(0)>1);
  assert.equal(at(0),at(1));
  assert.equal(at(-.002),at(.002));
  assert.ok(at(.05)<at(.02));
  assert.equal(at(.06),0);
  assert.equal(at(.5),0);
  assert.ok(base.water.every(x=>x===0)&&nest.water.every(x=>x===3));
});
