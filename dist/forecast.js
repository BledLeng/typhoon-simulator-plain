// Circling's small regional ensemble. No external forecast feeds or look-ahead
// to a saved storm's future. Each run advances its OWN copy of the dynamical
// model and mixed layer. Wind is m/s internally, steering components are km/h.
import {Simulation,random,clamp,distance,destination} from './simulation.js?v=eye-42';
import {normalizeLongitude} from './map-math.js';

export const MEMBERS=50, HORIZON=120, STEP=6;
export const LEADS=[0,12,24,36,48,60,72,96,120];
const deg=Math.PI/180;
const sq=x=>x*x;
export function forecastInput(sim,id){
  const target=sim.systems.find(s=>s.id===id);
  if(!target||target.merged||target.kind==='cloud')throw Error('Storm unavailable');
  const systems=sim.systems.filter(s=>s===target||s.kind!=='cloud'&&distance(target,s)<4000)
    .map(({trail,earlyTrack,bulletins,...s})=>({...s,trail:[]}));
  return structuredClone({id,seed:sim.seed,hour:sim.hours,env:sim.env,systems,
    pairs:sim.pairs,cells:sim.ocean.cells,rng:sim.rng.state(),track:target.trail.slice(-60)});
}

// Opposite perturbations in each pair avoid a finite-sample drift at launch.
// Coherent flow anomalies evolve on synoptic time scales, not random kicks
// to the storm heading. All tracks start at the same analysed centre.
function perturb(run,input,member){
  const odd=member%2?1:-1;
  const rng=random(input.seed^Math.imul(input.id,0x45d9f3b)^Math.round(input.hour*60)^Math.imul((member+1)>>1,0x9e3779b9));
  const normal=()=>odd*clamp(Math.sqrt(-2*Math.log(1-rng()))*Math.cos(rng()*2*Math.PI),-2.7,2.7);
  const e=run.env;
  e.ridgeLongitude+=2.1*normal();
  e.ridgeLatitude+=1.1*normal();
  e.ridgePressure+=1.4*normal();
  e.humidity=clamp(e.humidity+3.2*normal(),15,100);
  e.shear=Math.max(0,e.shear+1.55*normal());
  e.seaTemperature+=.28*normal();
  e.mixedLayer=Math.max(10,e.mixedLayer*(1+.12*normal()));
  const field=run.environmentAt.bind(run);
  let du=normal(),dv=normal(),pu=normal(),pv=normal();
  const waves=Array.from({length:HORIZON/12+2},()=>[
    du=.78*du+.626*normal(),dv=.78*dv+.626*normal(),
    pu=.67*pu+.742*normal(),pv=.67*pv+.742*normal()]);
  run.environmentAt=(lon,lat)=>{
    const state=field(lon,lat),lead=run.hours-input.hour;
    const i=Math.floor(lead/12),u=lead/12-i,a=u*u*(3-2*u);
    const coeff=k=>waves[i][k]*(1-a)+waves[i+1][k]*a;
    const scale=1.85+2.65*(1-Math.exp(-lead/52));
    const x=scale*coeff(0),y=scale*coeff(1);
    state.u+=x;state.v+=y;
    state.deepU+=x+coeff(2);state.deepV+=y+coeff(3);
    return state;
  };
}

function fix(s,h,land){
  return {h,lon:normalizeLongitude(s.lon),lat:s.lat,wind:s.wind,pressure:s.pressure,kind:s.kind,land};
}
export function integrateMember(input,member,geo){
  const run=new Simulation(input.seed,geo.isLand,geo.elevation);
  run.env=structuredClone(input.env);run.hours=input.hour;run.rng=random(input.rng);
  run.systems=structuredClone(input.systems);run.pairs=structuredClone(input.pairs);
  run.ace.through=6*Math.floor(run.hours/6);
  // Ocean.stir replaces individual cells, never mutates the original values.
  run.ocean.cells=new Map(input.cells);
  if(member)perturb(run,input,member);
  const target=run.systems.find(s=>s.id===input.id);
  const points=[fix(target,0,run.isLand(target.lon,target.lat))];
  const genesis=run.systems.map(s=>({s,rh:s.fieldHumidity,heat:s.fieldHeating,conv:s.convection,closure:s.fieldClosure}));
  let landfall=null,over=points[0].land,ended=null;
  // Quarter-hour integration for five days. Reuse terrain, landfall, beta
  // drift, Fujiwhara coupling, shear, transition and cold-wake machinery.
  // No future cloud solver is available: relax initial column observations
  // into a moisture/shear-driven closure rather than freezing them for days.
  for(let n=1;n<=HORIZON*4;n++){
    const h=n/4;
    if(n%4===1){
      const memory=Math.exp(-(h-.25)/10);
      for(const {s,rh,heat,conv,closure} of genesis){
        const e=run.environmentAt(s.lon,s.lat);
        const moisture=clamp((e.humidity-39)/42,0,1);
        const sustain=moisture*(1-.72*clamp((e.shear-7)/23,0,1))*
          clamp((e.sst-23)/5,.04,1)*(1-.86*(s.landFraction||0));
        s.convection=conv*memory+(1-memory)*sustain;
        s.fieldHumidity=rh==null?null:e.humidity+(rh-e.humidity)*memory;
        if(Number.isFinite(heat))s.fieldHeating=heat*memory+(1-memory)*sustain*(.48+.32*s.organization);
        if(Number.isFinite(closure))s.fieldClosure=closure*memory+(1-memory)*Math.sqrt(sustain*s.organization);
      }
    }
    run.step(.25);
    if(!run.systems.includes(target)||target.merged||target.wind<7){
      ended=h;break;
    }
    const land=run.isLand(target.lon,target.lat);
    if(!over&&land&&!landfall)landfall=fix(target,h,true);
    over=land;
    if(n%(STEP*4)===0)points.push(fix(target,h,land));
  }
  return {member,points,landfall,ended};
}

function quantile(values,f){
  const a=values.slice().sort((a,b)=>a-b);
  const p=f*(a.length-1),i=Math.floor(p);
  return a[i]+(a[Math.ceil(p)]-a[i])*(p-i);
}
export function separation(a,b){
  const h=sq(Math.sin((a.lat-b.lat)*deg/2))+Math.cos(a.lat*deg)*Math.cos(b.lat*deg)*sq(Math.sin((a.lon-b.lon)*deg/2));
  return 12742*Math.asin(Math.sqrt(clamp(h,0,1)));
}
export function summarizeForecast(tracks){
  const control=tracks.find(m=>m.member===0);
  const members=tracks.filter(m=>m.member!==0);
  const path=[];
  for(let h=0;h<=HORIZON;h+=STEP){
    const fixes=members.map(m=>m.points[h/STEP]).filter(Boolean);
    if(!fixes.length)break;
    const sum=fn=>fixes.reduce((n,p)=>n+fn(p),0);
    const x=sum(p=>Math.cos(p.lat*deg)*Math.cos(p.lon*deg));
    const y=sum(p=>Math.cos(p.lat*deg)*Math.sin(p.lon*deg));
    const z=sum(p=>Math.sin(p.lat*deg));
    const center={h,lat:Math.atan2(z,Math.hypot(x,y))/deg,lon:Math.atan2(y,x)/deg};
    const radii=fixes.map(f=>separation(center,f)).sort((a,b)=>a-b);
    const winds=fixes.map(f=>f.wind),pressures=fixes.map(f=>f.pressure);
    path.push({...center,count:fixes.length,wind:sum(p=>p.wind)/fixes.length,
      pressure:sum(p=>p.pressure)/fixes.length,pressureLow:quantile(pressures,.1),pressureHigh:quantile(pressures,.9),low:quantile(winds,.1),high:quantile(winds,.9),
      radius:h?radii[Math.ceil(fixes.length*2/3)-1]:0,
      landfalls:members.filter(m=>m.landfall?.h<=h).length});
  }
  return {control,members,path,landfalls:members.filter(m=>m.landfall).length};
}

// Swath: a member contributes at most one vote per location, not one vote
// per six-hour fix. Subdivide great-circle segments for fast recurvatures.
export function passageSamples(member,until=HORIZON){
  const samples=[];
  for(const p of member.points){
    if(p.h>until)break;
    const a=samples.at(-1);
    if(a){
      const d=separation(a,p),n=Math.ceil(d/28);
      const dl=(p.lon-a.lon)*deg;
      const bearing=Math.atan2(Math.sin(dl)*Math.cos(p.lat*deg),
        Math.cos(a.lat*deg)*Math.sin(p.lat*deg)-Math.sin(a.lat*deg)*Math.cos(p.lat*deg)*Math.cos(dl))/deg;
      for(let i=1;i<n;i++)samples.push(destination(a.lon,a.lat,bearing,i*d/n));
    }
    samples.push(p);
  }
  return samples;
}
