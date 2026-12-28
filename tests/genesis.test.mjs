import {test} from 'node:test';
import assert from 'node:assert/strict';
import {incubate,environment,Simulation,sampleEnvironment} from '../dist/simulation.js';
import {tropicalWave} from '../dist/circulation.js';

const cell=(sign=1)=>({lat:sign*14,organization:.58,fieldVorticity:sign*4.8e-6,fieldConvergence:3e-6,
  incubation:0,favorableHours:0,genesisThreshold:29});
function run(s,hours,{support=.64,heating=.8,shear=8,land=false,occupied=false,multiplier=1,dt=1/24}={}){
  for(let i=0;i<Math.round(hours/dt);i++)
    if(incubate(s,dt,support,heating,shear,land,occupied,multiplier))return (i+1)*dt;
  return Infinity;
}
test('only a persistent, moist, rotating circulation can develop, in either hemisphere',()=>{
  const north=run(cell(),100), south=run(cell(-1),100);
  assert(north>18&&north<90);
  assert.equal(north,south);
  assert.equal(run(cell(),100,{dt:.5}),Math.ceil(north*2)/2);
  assert(run(cell(),100,{multiplier:4})<north);
  for(const option of [{occupied:true},{land:true},{support:0},{heating:0},{shear:30}]){
    assert.equal(run(cell(),168,{...option,multiplier:4}),Infinity);
  }
  for(const change of [{lat:1},{fieldVorticity:-5e-6},{fieldConvergence:0},{organization:.12}])
    assert.equal(run({...cell(),...change},168,{multiplier:4}),Infinity);
});
test('short convective break is reversible, prolonged land or shear erodes the precursor',()=>{
  const s=cell(); run(s,17);const bank=s.incubation;
  run(s,2,{heating:0});assert(s.incubation>bank*.75);
  run(s,24,{land:true});assert(s.incubation<bank*.02);
  assert.equal(run(s,12),Infinity);
  assert(Number.isFinite(run(s,80)));
});
test('a partially incubated cyclone resumes without consuming a second random deviate',()=>{
  const sim=new Simulation(106);
  const q=sim.add('cloud',138,12,{injected:false,...cell()});
  run(q,16);
  const b=Simulation.resume(structuredClone(sim.checkpoint()));
  assert.equal(run(q,100),run(b.systems[0],100));
  assert.equal(sim.rng.state(),b.rng.state());
  assert.deepEqual(q,b.systems[0]);
});
test('tropical wave packets are seasonal, cyclonic at convergence and periodic across the date line',()=>{
  for(const [lon,lat,day] of [[247,12,205],[311,14,240],[65,-12,20],[176,-14,20]]){
    const e={...environment(11),seasonDay:day};
    const wave=(x,y,h)=>tropicalWave(e,x,y,h);
    let max=0,off=0,cyclonic=0;
    const other={...e,seasonDay:day+182};
    for(let h=0;h<300;h+=3){
      const a=wave(lon,lat,h);
      max+=a.convergence;
      off+=tropicalWave(other,lon,lat,h).convergence;
      const curl=(wave(lon+.5,lat,h).v-wave(lon-.5,lat,h).v)-
         (wave(lon,lat+.5,h).u-wave(lon,lat-.5,h).u);
      cyclonic+=Math.sign(lat)*curl*a.convergence;
    }
    assert(max>2*off&&cyclonic>0,JSON.stringify({lon,lat,max,off,cyclonic}));
    assert.deepEqual(sampleEnvironment(e,-180,lat,120),sampleEnvironment(e,180,lat,120));
  }
});
test('no automatic storms on a clock, in cold water or without cloud diagnostics',()=>{
  const sim=new Simulation(9);sim.env.seasonDay=182;sim.env.genesisMultiplier=4;
  sim.advance(12);
  assert.equal(sim.systems.length,0);
  sim.env.seaTemperature=15;
  const s=sim.add('cloud',137,14,{...cell(),fieldHumidity:90,convection:1,injected:false});
  for(let i=0;i<4;i++)sim.advance(12);
  assert.equal(s.kind,'cloud');assert.equal(s.incubation,0);
});
