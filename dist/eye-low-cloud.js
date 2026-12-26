// Reduced-order moist boundary layer beneath an eye's subsidence inversion.
// Not a cloud decal or a missing satellite scan. Advect vapour and condensate
// on the existing moving numerical nest; condensation transfers water between
// them. Marine exchange and drizzle are explicit source/sink terms. This layer
// does not masquerade as deep convection or feed the intensity diagnostic.
import {radiusOfMaximumWind, smooth} from './simulation.js?v=eye-42';
const cap=(x,a,b)=>Math.max(a,Math.min(b,x));
const saturation=t=>3.8*Math.exp(.059*t);
export const lowCloudHeight=w=>.45+.95*w/(w+.08);
export const lowCloudVisibleAlpha=w=>-Math.expm1(-5*Math.max(0,w));

export function advanceEyeLowCloud(f,storms,dt){
  if(!(dt>0))return;
  f.eyeWater??=new Float32Array(f.n);f.eyeVapor??=new Float32Array(f.n);
  f.eyeNext??=[new Float32Array(f.n),new Float32Array(f.n)];
  const hosts=storms.filter(s=>s.kind==='disturbance'&&s.eye>.10&&!s.absorbedBy).map(s=>{
    const p=f.point(s.lon,s.lat),r=radiusOfMaximumWind(s);
    // The visible opening controls ventilation of the inversion, not
    // the humidity of the sea itself. Weakly open eyes can still be moist.
    return {x:p.x,y:p.y,r,gate:smooth(.10,.35,s.eye)*(1-(s.transition||0))};
  }).filter(s=>{
    const row=cap(Math.round(s.y),0,f.height-1);
    return s.x>=-2*s.r/f.kmx[row]&&s.x<f.width+2*s.r/f.kmx[row]
      &&s.y>=-2*s.r/f.kmy[row]&&s.y<f.height+2*s.r/f.kmy[row];
  });
  if(!hosts.length&&!f.eyeWater.some(w=>w>1e-5)&&!f.eyeVapor.some(q=>q>1e-5))return;
  const steps=Math.max(1,Math.ceil(dt/.25)),h=dt/steps,exchange=-Math.expm1(-h/.9),phase=-Math.expm1(-h/.45);
  const inputs=f.eyeInputs??=new Float32Array(f.n*2);
  // A moving inversion rarely covers even a tenth of the nest. Compute
  // forcing only inside it, and saturation lazily for parcels carried outside.
  // Empty destinations still trace their donors, including cross-boundary flow.
  inputs.fill(0);
  function profile(i,x,y,gate){
    const surface=f.envFields.sst[i]-f.seaCooling[i];
    const grain=.65*f.forcingNoise(f.lon[x]*5.2+f.time*.027,f.lat[y]*5.2)
      +.35*f.forcingNoise(f.lon[x]*.43,f.lat[y]*.43-f.time*.011);
    inputs[2*i]=saturation(surface-4.9-2.2*(grain-.5));
    if(gate>0&&!f.land[i]){
      const supply=gate*smooth(18,28,surface),rh=cap(f.envFields.humidity[i]/100,0,1);
      const marineRH=rh+.19*(1-rh)*smooth(.48,.83,rh);
      const q=supply*saturation(surface-1.7)*marineRH*(.84+.30*grain);
      inputs[2*i+1]=Math.max(inputs[2*i+1],q);
    }
  }
  for(const s of hosts){
    for(let y=0;y<f.height;y++){
      const dy=(y-s.y)*f.kmy[y];
      if(Math.abs(dy)>1.45*s.r)continue;
      const radius=Math.sqrt(Math.max(0,(1.45*s.r)**2-dy*dy))/f.kmx[y];
      const end=Math.min(f.width-1,Math.floor(s.x+radius));
      for(let x=Math.max(0,Math.ceil(s.x-radius));x<=end;x++){
        const dx=(x-s.x)*f.kmx[y];
        profile(y*f.width+x,x,y,s.gate*(1-smooth(.62,1.45,Math.sqrt(dx*dx+dy*dy)/s.r)));
      }
    }
  }
  for(let step=0;step<steps;step++){
    const [water,vapor]=f.eyeNext,old=f.eyeWater,prior=f.eyeVapor;
    for(let y=0,i=0;y<f.height;y++)for(let x=0;x<f.width;x++,i++){
      // Low-level winds only: deliberately exclude the upper-air outflow.
      const hx=h/f.kmx[y],hy=h/f.kmy[y];
      let sx=f.u[i]*hx,sy=f.v[i]*hy;
      // Depart along a curved streamline. The implicit midpoint turn
      // preserves radius for solid rotation; the old explicit tangent
      // escaped into dry air in a few steps in compact, fast eyes.
      if(sx*sx+sy*sy>.25){
        const l=x>0?i-1:i,r=x+1<f.width?i+1:i;
        const n=y>0?i-f.width:i,s=y+1<f.height?i+f.width:i;
        const k=.25*((f.v[r]-f.v[l])*hx/(r-l)+(f.u[s]-f.u[n])*hy*f.width/(s-n));
        const a=h/(1+k*k);
        sx=a*(f.u[i]+k*f.v[i])/f.kmx[y];
        sy=a*(f.v[i]-k*f.u[i])/f.kmy[y];
      }
      const bx=cap(x-sx,0,f.width-1.001),by=cap(y+sy,0,f.height-1.001);
      let w=f.sample(old,bx,by),q=f.sample(prior,bx,by);
      if(!inputs[2*i]){
        if(!w&&!q){water[i]=0;vapor[i]=0;continue}
        profile(i,x,y,0);
      }
      q+=(inputs[2*i+1]-q)*exchange;
      const sat=inputs[2*i];
      const cond=Math.min(Math.max(0,.24-w),Math.max(0,q-sat)*phase*.086/(1+9*w));
      const evap=Math.min(w,Math.max(0,sat-q)*phase*.18);
      q+=evap-cond;w+=cond-evap;
      water[i]=Math.max(0,w*Math.exp(-h*(.32+1.65*w)));vapor[i]=Math.max(0,q);
    }
    f.eyeWater=water;f.eyeVapor=vapor;f.eyeNext=[old,prior];
  }
}
