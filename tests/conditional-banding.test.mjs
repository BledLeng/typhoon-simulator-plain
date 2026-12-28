import test from 'node:test';
import assert from 'node:assert/strict';
import {MoistAtmosphere} from '../dist/cloud-field.js';
import {environment} from '../dist/simulation.js';
import {evolveBanding, eyeStructure} from '../dist/eye-morphology.js';

const vortex={id:4,kind:'disturbance',wind:77,coreRadius:36,lon:155,lat:17,
  radius:410,organization:.96,warmCore:.9,eye:.1,coreSymmetry:.94};

// Supply exact radial columns to the stock diagnostic, independent of the
// transport kernel and the colour palette. Grid y is positive southwards.
function observe(active,lat=17){
  const f={point:()=>({x:0,y:0}),height:1,kmx:[4],kmy:[4],water:1,convection:2,
    sample(channel,x,y){
      const r=Math.hypot(x,y)/9,a=Math.atan2(y,x);
      return active(r,a)?channel===1?2.75:.45:0;
    }};
  return MoistAtmosphere.prototype.coreStructure.call(f,{...vortex,lat});
}
const arm=(slope,phase=0)=>(r,a)=>Math.cos(a-phase-slope*r)>.1;

test('a wrapping plume turns consistently across radii in its hemisphere',()=>{
  for(const lat of [17,-17]){
    const slope=2.3*Math.sign(lat);
    for(const phase of [0,2.97]){
      assert.ok(observe(arm(slope,phase),lat).coreBand>.95);
      assert.equal(observe(arm(-slope,phase),lat).coreBand,0);
    }
    assert.equal(observe(arm(0),lat).coreBand,0);
    assert.equal(observe(()=>true,lat).coreBand,0);
    assert.equal(observe(()=>false,lat).coreBand,0);
  }
});

test('intersecting all spokes once does not confer the support of a broad eyewall',()=>{
  const narrow=observe((r,a)=>Math.abs(r-1.55-.7*Math.sin(a))<.176);
  const broad=observe(()=>true);
  assert.ok(narrow.coreClosure<.28);
  assert.ok(broad.coreClosure>.98);
});

test('wind and low eye visibility alone never select a banding eye',()=>{
  for(const patch of [{},{fieldBand:0,fieldClosure:.3},{fieldBand:1,fieldClosure:.97},
    {fieldBand:1,fieldClosure:.32,dryIntrusion:.8},
    {fieldBand:1,fieldClosure:.32,eyewallCycle:{phase:'forming',strength:.6}}]){
    const s={...vortex,...patch};
    evolveBanding(s,1,1,6,83,24);
    assert.equal(s.eyeBand,0);
    assert.notEqual(eyeStructure(s),'banding');
  }
});

test('a transient burst is insufficient; a sustained arm can organize and later close',()=>{
  const {coreBand,coreClosure}=observe(arm(2.3));
  const s={...vortex,fieldBand:coreBand,fieldClosure:coreClosure};
  evolveBanding(s,1,1,6,83,.5);
  assert.equal(eyeStructure(s),null);
  evolveBanding(s,1,1,6,83,6);
  assert.equal(eyeStructure(s),'banding');
  s.fieldClosure=.98;
  evolveBanding(s,1,1,6,83,7);
  assert.equal(eyeStructure(s),null);
  assert.equal(s.wind,vortex.wind);
});

test('marine recovery needs a heat source; legacy spiral flags never force the flow',()=>{
  const n=80,domain={west:153,east:157,north:19,south:15};
  const f=new MoistAtmosphere(472,n,n,null,domain);
  f.refreshEnvironment(environment(472),0);
  const e=f.envFields;
  f.temperature.fill(25);f.vapor.fill(17);
  f.land.fill(0);f.water.fill(.15);f.convection.fill(.012);
  e.sst.fill(30);e.shear.fill(5);e.activitySector.fill(.24);
  const i=n*40+55; // on the inflow, well outside the eye
  const at=(heating,patch={})=>{
    f.flow([{...vortex,sustainedHeating:heating,...patch}],false,.125);
    return f.lift[i];
  };
  assert.ok(at(.86)>at(.18)+.1);
  assert.equal(at(.86),at(.86,{rotation:1.8,eyeBand:1}));
  assert.equal(at(.86,{dryIntrusion:.6}),at(.18,{dryIntrusion:.6}));
  f.seaCooling.fill(6);
  assert.equal(at(.86),at(.18));
  f.seaCooling.fill(0);e.shear.fill(22);
  assert.equal(at(.86),at(.18));
  e.shear.fill(5);f.land.fill(1);
  assert.equal(at(.86),at(.18));
  assert.equal(f.water[i],Math.fround(.15));
  assert.equal(f.vapor[i],17);
});
