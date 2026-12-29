// Synthetic microwave sounder. This is NOT an AMSU retrieval or a SATCON
// intensity estimate. A storm has a prognostic warm-core fraction but no
// atmospheric sounding; translate its column pressure deficit into a broad
// temperature residual and observe it through virtual sensor footprints.
import {columnReader} from './column-reader.js';
import {radiusOfMaximumWind} from './simulation.js?v=eye-42';

export const sensors={
  atms:{name:'ATMS',pitch:32,beams:96,first:6},
  amsu:{name:'AMSU-A',pitch:48,beams:30,first:5}
};
export const levels=[550,350,200,100];
const unit=x=>Math.max(0,Math.min(1,x));
const sq=x=>x*x;
const mix=(a,b,t)=>a+(b-a)*t;
const rad=Math.PI/180;

// A fixed geometry in Earth coordinates within one virtual pass, not
// random jitter per image. Same location, seed and overpass = same result.
function geometry(frame,sensor){
  const s=frame.storm,km=111.195*Math.cos(s.lat*rad);
  const orbit=rad*((frame.seed??0)%360+s.lon*3+s.lat+Math.floor(frame.hour/12)*41);
  const tilt=.163+.049*Math.cos(orbit),slope=Math.tan(tilt);
  const scan=.82*Math.sin(orbit);
  const pitch=sensor.pitch*(1+.58*sq(scan));
  const offsetX=.48*pitch*Math.sin(orbit*3.7),offsetY=.48*pitch*Math.cos(orbit*2.3);
  const rows=Math.ceil(594/pitch),cols=Math.ceil(1050/pitch);
  return {pitch,offsetX,offsetY,slope,rows,cols,km,
    fov:Math.round((sensor.beams+1+scan*(sensor.beams-1))*.5),scan};
}

function columnModel(frame,geo){
  const s=frame.storm,sample=columnReader(frame);
  const match=p=>p.id===s.id;
  const rm=frame.rmw??frame.ir?.profiles?.find(match)?.rm??frame.ir?.aux?.meshes?.find(match)?.rm??radiusOfMaximumWind(s);
  const eye=unit(s.eye??0);
  const org=unit(s.organization??0),transition=unit(s.transition??0);
  const heating=unit(s.sustainedHeating??s.fieldHeating??s.convection??org);
  const recorded=Number.isFinite(s.warmCore);
  const core=unit(recorded?s.warmCore:org*heating*(1-transition));
  const center=sample(0,0);
  const shear=unit((s.ambientShear??Math.hypot(center.u,center.v)/3.6)/24);
  const direction=s.shearAngle??Math.atan2(center.v,center.u);
  // Hypsometric scale: the column-mean anomaly that compensates for
  // a pressure deficit with a common 100 hPa height. The rotational
  // component and the cold/transition portion do not heat the column.
  const background=s.ambientPressure??1010;
  const deficit=Math.max(0,Math.log(background/Math.max(400,s.pressure)));
  const tMean=244+.52*center.air;
  const hydro=tMean*deficit/Math.log(background/100);
  const top=hydro*(.26*org*heating+.74*Math.sqrt(core))*(1-.86*transition);
  const width=Math.max(18,.92*rm+Math.sqrt(Math.max(5,frame.radius||s.radius||250))*.68);
  const eyeKm=2*rm*(.38+.27*org)*Math.sqrt(eye);
  const peak=[.54+.15*(1-org),.82+.14*(1-core),.72+.42*core,.24+.38*core];
  const nominal=[-3,-21,-44,-56];
  const col={};
  const layerBlur=[1.04,1.12,1.27,1.57];
  const shifts=[.12,.35,.8,1.25];
  const cloudScatter=[1.95,.86,.24,.04];
  const phase=geo.scan*.8;
  function radiance(x,y,out){
    // Each sample covers one part of the beam, not the point value at
    // the eye. Only the lower channels have a strong scattering response.
    sample(x,y,col);
    const scatter=(1-Math.exp(-1.6*col.water-.58*col.ice))*(.22+.78*col.loft);
    out[4]=scatter;
    for(let k=0;k<4;k++){
      const shift=(shear*shear+.16*transition)*width*shifts[k];
      const dx=(x-shift*Math.cos(direction))/(width*layerBlur[k]);
      const dy=(y+shift*Math.sin(direction))/(width*layerBlur[k]);
      const r2=dx*dx+dy*dy;
      const hot=top*peak[k]*(.58*Math.exp(-r2*.60)+.42*Math.exp(-r2*.081));
      const lat=s.lat-y/111.195;
      const base=nominal[k]+(.19-.053*k)*(col.air-25)+(.11-.028*k)*(col.sea-26)
        +(.15+.24*k)*Math.sin(phase+lat*.11)+.013*(Math.abs(lat)-20);
      out[k]=base+hot-scatter*cloudScatter[k]+.18*(col.rh-.72);
    }
  }
  return {rm,eyeKm,core,recorded,shear,radiance};
}

// Integrate nine samples, separable quadrature over an elliptical beam.
const offsets=[-.56,0,.56],weights=[.25,.5,.25];
export function warmAnalysis(frame,product='atms'){
  const sensor=Object.hasOwn(sensors,product)&&sensors[product];
  if(!sensor||!frame?.sky?.length||!Number.isFinite(frame.storm?.pressure))throw Error('Invalid sounder observation');
  const g=geometry(frame,sensor),m=columnModel(frame,g);
  const nx=2*g.cols+1,ny=2*g.rows+1;
  const images=levels.map(()=>new Float32Array(nx*ny));
  const env=new Float64Array(4),point=new Float64Array(5),beam=new Float64Array(5);
  let samples=0,scatter=0,weight=0;
  const max=levels.map(()=>-Infinity),absolute=levels.map(()=>-Infinity);
  const half=Math.min(818,Math.max(540,g.km*7.85));
  const near=Math.max(190,m.rm*2);
  for(let j=0;j<ny;j++)for(let i=0;i<nx;i++){
    const x=(i-g.cols)*g.pitch+g.offsetX;
    const y=(j-g.rows)*g.pitch+g.offsetY-x*g.slope;
    const r=Math.hypot(x,y);
    beam.fill(0);
    for(let a=0;a<3;a++)for(let b=0;b<3;b++){
      m.radiance(x+offsets[a]*g.pitch*(1+.30*sq(g.scan)),y+offsets[b]*g.pitch,point);
      for(let k=0;k<5;k++)beam[k]+=point[k]*weights[a]*weights[b];
    }
    const background=r>=.66*half&&r<=half;
    if(background)samples++;
    for(let k=0;k<4;k++){
      images[k][j*nx+i]=beam[k];
      if(background)env[k]+=beam[k];
      if(r<=near)max[k]=Math.max(max[k],beam[k]);
      if(Math.abs(x)<=half&&Math.abs(y)<=half)absolute[k]=Math.max(absolute[k],beam[k]);
    }
    if(r<near){
      const w=Math.exp(-sq(r/(m.rm+g.pitch)));
      scatter+=beam[4]*w;weight+=w;
    }
  }
  for(let i=0;i<4;i++){env[i]/=samples;max[i]-=env[i]}
  // Bilinear sampling is performed in scan coordinates. Return NaN for
  // space outside this overpass, never extend the last scan line.
  function tb(k,x,y,guard=false){
    const u=(x-g.offsetX)/g.pitch+g.cols,raw=(y+x*g.slope-g.offsetY)/g.pitch+g.rows;
    const v=guard?Math.min(ny-1.000001,Math.max(0,raw)):raw;
    if(u<0||v<0||u>=nx-1||v>=ny-1)return NaN;
    const data=images[k],i=(v|0)*nx+(u|0),a=u%1,b=v%1;
    return mix(mix(data[i],data[i+1],a),mix(data[i+nx],data[i+nx+1],a),b);
  }
  const anomaly=(k,x)=>tb(k,x,0)-env[k];
  function section(x,p){
    if(p>=550)return anomaly(0,x)*(.41+.59*Math.exp(-(p-550)/125));
    const lo=p>=350?0:p>=200?1:2;
    const a=Math.log(levels[lo]/p)/Math.log(levels[lo]/levels[lo+1]);
    return mix(anomaly(lo,x),anomaly(lo+1,x),a);
  }
  const signal=Math.max(...max),peak=levels[max.indexOf(signal)];
  const miss=Math.hypot(g.offsetX,g.offsetY);
  const resolvable=unit((m.eyeKm||m.rm*.7)/g.pitch);
  const opacity=scatter/Math.max(.001,weight);
  const range=unit((signal+.1)/3.6);
  const valid=!!frame.mesh&&m.recorded;
  const hasInner=frame.inner||frame.ir?.profiles?.some(p=>p.id===frame.storm.id&&p.inner)
    ||frame.ir?.aux?.meshes?.some(p=>p.id===frame.storm.id&&p.inner);
  // Diagnostic confidence, not probability of correct intensity.
  const score=9+22*resolvable+20*range+13*(1-opacity)+10*(1-m.shear)
    +12*(1-unit(miss/g.pitch/.8))+9*(1-Math.abs(g.scan))+5*(hasInner?1:0);
  const quality=Math.round(Math.min(valid?99:frame.mesh?64:46,score));
  return {sensor,g,images,nx,ny,env,absolute,max,peak,signal,half,tb,section,quality,
    label:quality>=75?'GOOD':quality>=50?'FAIR':'POOR',limited:!valid,
    underresolved:m.eyeKm>0&&m.eyeKm<g.pitch,miss,opacity,eyeKm:m.eyeKm};
}
