import test from 'node:test';
import assert from 'node:assert/strict';
import { MoistAtmosphere } from '../dist/cloud-field.js';
import { environment } from '../dist/simulation.js';
import { advanceEyeLowCloud } from '../dist/eye-low-cloud.js';
import { UpperCloud } from '../dist/upper-cloud.js';
import { eyeAperture } from '../dist/slant-render.js';

function experiment({shear=18,direction=1,lat=14,wind=40,rh=.82}={}){
  const f=new MoistAtmosphere(117,96,96,null,{west:146,east:154,north:lat+4,south:lat-4});
  f.refreshEnvironment(environment(117),0);
  const s={id:1,lon:150,lat,kind:'disturbance',radius:334,coreRadius:38,wind,organization:.88,
    warmCore:.81,convection:.85,eye:0,u:0,v:0};
  const e=f.envFields;
  for(const [name,n] of Object.entries({u:0,v:0,upperU:direction*1.2*shear,upperV:0,humidity:rh*100,
    temperature:26,sst:30,activitySector:.53,convectiveActivity:.55,shear,shearCos:direction,shearSin:0,
    shearContrast:.55*Math.min(1,Math.max(0,(shear-3)/19))}))e[name].fill(n);
  f.temperature.fill(26);f.vapor.fill(rh*3.8*Math.exp(.059*26));f.water.fill(0);f.cold.fill(0);
  f.flow([s],false,.125);
  return {s,f};
}

function centroid(f,s,values,limit){
  let x=0,y=0,w=0;
  f.forStorm(s,limit,(i,dx,dy)=>{
    const a=Math.max(0,values[i]);x+=dx*a;y+=dy*a;w+=a;
  });
  return {x:x/w,y:y/w,w};
}

test('vertical shear displaces ascent, not the low-level centre, and reverses handedness across the equator',()=>{
  const probe=opts=>{const {s,f}=experiment(opts);return centroid(f,s,f.lift,125)};
  const a=probe({}),b=probe({direction:-1}),c=probe({lat:-14}),quiet=probe({shear:1});
  assert.ok(a.x>30&&a.y<0&&b.x< -30&&b.y>0);
  assert.ok(Math.abs(a.x-c.x)<2&&Math.abs(a.y+c.y)<2);
  assert.ok(Math.abs(quiet.x)<.2*a.x&&probe({wind:82}).x<a.x);
  const {s,f}=experiment({});
  const left=f.point(149.3,14),right=f.point(150.7,14);
  assert.ok(f.sample(f.v,left.x,left.y)<-35&&f.sample(f.v,right.x,right.y)>35);
  advanceEyeLowCloud(f,[s],2);
  let west=0,east=0;
  f.forStorm(s,240,(i,dx)=>{if(dx<0)west+=f.eyeWater[i];else east+=f.eyeWater[i]});
  assert.ok(west>.2&&east>.2,'non-precipitating low cells survive under and outside the displaced anvil');
  assert.ok(f.water.every(v=>v===0));
});

test('a shallow warm marine inflow does not become new cirrus when a shear vector is present',()=>{
  const {s,f}=experiment({rh:.35});
  const sky=new UpperCloud(f.n);
  advanceEyeLowCloud(f,[s],3);
  sky.advance(f,[s],.5);
  assert.ok(sky.ice.every(v=>v===0)&&f.eyeWater.every(v=>v===0));
});

test('2.5D exposes air underneath the canopy only for a measured opening',()=>{
  const storm={id:6,eye:.91},inner=new Uint8ClampedArray(64*64*4);
  const frame={storm,rmw:32,inner};
  assert.equal(eyeAperture(frame).weight,0);
  for(let i=0;i<4096;i++)inner[4*i]=((i%64-31.5)**2+((i>>6)-31.5)**2)>150?140:16;
  assert.ok(eyeAperture(frame).weight>.9);
  storm.eye=.08;
  assert.equal(eyeAperture(frame).weight,0);
  storm.eye=.91;
  inner.fill(164);
  assert.equal(eyeAperture(frame).weight,0);
  assert.equal(eyeAperture({storm}).weight,0);
});
