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

// Both the downdraught aloft and the shallow inversion beneath it exist
// before an optical opening is visible through the canopy.
export function wallSubsidence(s,shear) {
  const hybrid=s.subtropicality??Number(s.kind==='subtropical');
  const closure=s.wallSupport??s.fieldClosure;
  const heating=Number.isFinite(s.fieldHeating)?s.sustainedHeating??s.fieldHeating:null;
  const overturn=Number.isFinite(heating)?smooth(.27,.82,heating):1;
  const coherent=Number.isFinite(closure)?(.18+.82*smooth(.17,.83,closure)):1;
  return smooth(42,72,s.wind)*smooth(.45,.83,s.coreSymmetry??0)*overturn*coherent
    *smooth(.25,.72,s.warmCore??0)*smooth(.55,.88,s.organization)
    *(1-smooth(8,20,shear))*(1-smooth(.15,.7,s.dryIntrusion||0))
    *(s.eyewallCycle?.inner??1)*(1-hybrid);
}

export function advanceEyeLowCloud(f,storms,dt){
  if(!(dt>0))return;
  f.eyeWater??=new Float32Array(f.n);f.eyeVapor??=new Float32Array(f.n);
  f.eyeNext??=[new Float32Array(f.n),new Float32Array(f.n)];
  const hosts=storms.filter(s=>s.kind==='disturbance'&&(s.eye>.10||s.wind>10)&&!s.absorbedBy).map(s=>{
    const p=f.point(s.lon,s.lat),r=radiusOfMaximumWind(s);
    // The visible opening controls ventilation of the inversion, not
    // the humidity of the sea itself. Weakly open eyes can still be moist.
    const strength=Math.max(s.eye||0,wallSubsidence(s,f.sample(f.envFields.shear,p.x,p.y)));
    const swirl=smooth(10,28,s.wind)*smooth(.25,.78,s.organization||0)*(1-(s.transition||0));
    return {x:p.x,y:p.y,r,swirl,reach:Math.max(2*r,Math.min(620,(s.radius||0)*1.38)),gate:smooth(.10,.31,strength)*(1-(s.transition||0))};
  }).filter(s=>{
    const row=cap(Math.round(s.y),0,f.height-1);
    return (s.gate>0||s.swirl>0)&&s.x>=-2*s.r/f.kmx[row]&&s.x<f.width+2*s.r/f.kmx[row]
      &&s.y>=-2*s.r/f.kmy[row]&&s.y<f.height+2*s.r/f.kmy[row];
  });
  if(!hosts.length&&!f.eyeWater.some(w=>w>1e-5)&&!f.eyeVapor.some(q=>q>1e-5))return;
  const steps=Math.max(1,Math.ceil(dt/.25)),h=dt/steps,exchange=-Math.expm1(-h/.9),phase=-Math.expm1(-h/.45);
  const inputs=f.eyeInputs??=new Float32Array(f.n*2);
  const coupling=f.eyeExchange??=new Float32Array(f.n);
  // A moving inversion rarely covers even a tenth of the nest. Compute
  // forcing only inside it, and saturation lazily for parcels carried outside.
  // Empty destinations still trace their donors, including cross-boundary flow.
  inputs.fill(0);
  coupling.fill(0);
  function profile(i,x,y,gate){
    const surface=f.envFields.sst[i]-f.seaCooling[i];
    const grain=.65*f.forcingNoise(f.lon[x]*5.2+f.time*.027,f.lat[y]*5.2)
      +.35*f.forcingNoise(f.lon[x]*.43,f.lat[y]*.43-f.time*.011);
    // Evaluate saturation at the inversion (roughly 0.8–1.1 km),
    // rather than at the temperature of the surface mixed layer.
    inputs[2*i]=saturation(surface-5.64-2.2*(grain-.5));
    if(gate>0&&!f.land[i]){
      const supply=gate*smooth(18,28,surface),rh=cap(f.envFields.humidity[i]/100,0,1);
      // The inversion traps a humid, shallow marine layer. Use the solved
      // boundary air as well as the environmental humidity, with a little
      // drying in downdrafts. Do not import humidity from the upper ice deck.
      const local=cap(f.vapor[i]/saturation(f.temperature[i]),0,1);
      const mixed=.78*rh+.22*local;
      const marineRH=mixed+(.21+.23*smooth(.53,.83,mixed))*(1-mixed);
      const q=saturation(surface-1.43)*marineRH*(.9+.205*grain);
      // A partly obscured eye exchanges moisture more slowly. Multiplying
      // the equilibrium humidity by optical openness instead prevented
      // saturation until the eye was already almost completely clear.
      if(supply>coupling[i]){
        coupling[i]=supply;
        inputs[2*i+1]=q;
      }
    }
  }
  // Air which fails to penetrate the inversion still feeds cloud streets
  // over warm water. Drive those parcels with the resolved boundary-layer
  // velocity (including inflow), not the upper-level displacement.
  for(const s of hosts){
    if(s.swirl>0)for(let y=1;y<f.height-1;y++){
      const dy=(s.y-y)*f.kmy[y];
      if(Math.abs(dy)>=s.reach)continue;
      const span=Math.sqrt(s.reach*s.reach-dy*dy)/f.kmx[y];
      const end=Math.min(f.width-2,Math.floor(s.x+span));
      for(let x=Math.max(1,Math.ceil(s.x-span));x<=end;x++){
        const i=y*f.width+x;
        if(f.land[i])continue;
        const speed2=f.u[i]*f.u[i]+f.v[i]*f.v[i];
        if(speed2<121)continue;
        const sea=f.envFields.sst[i]-f.seaCooling[i];
        const lift=smooth(19,28,sea)*smooth(-.3,3.4,sea-f.temperature[i]);
        const dx=(x-s.x)*f.kmx[y],r=Math.sqrt(dx*dx+dy*dy);
        const gate=s.swirl*lift*smooth(121,2600,speed2)*(1-smooth(.52,1,r/s.reach))
          *(1-s.gate*(1-smooth(.8,1.5,r/s.r)));
        if(gate<=.01)continue;
        const local=cap(f.vapor[i]/saturation(f.temperature[i]),0,1);
        const humid=.66*local+.0034*f.envFields.humidity[i];
        const conv=(f.u[i-1]-f.u[i+1])/f.kmx[y]+(f.v[i+f.width]-f.v[i-f.width])/f.kmy[y];
        const gust=smooth(-.16,.28,conv);
        const streak=f.forcingNoise(f.lon[x]*1.84+f.time*.021,f.lat[y]*1.84);
        const saturationLevel=saturation(sea-3.2-1.85*gust-3*streak);
        const entrainment=.12+.25*gate;
        const target=saturation(sea-1.85)*(humid+entrainment*(1-humid));
        if(gate>coupling[i]){
          inputs[2*i]=saturationLevel;
          inputs[2*i+1]=target;
          coupling[i]=gate;
        }
      }
    }
    if(!s.gate)continue;
    for(let y=0;y<f.height;y++){
      const dy=(y-s.y)*f.kmy[y];
      if(Math.abs(dy)>1.45*s.r)continue;
      const radius=Math.sqrt(Math.max(0,(1.45*s.r)**2-dy*dy))/f.kmx[y];
      const end=Math.min(f.width-1,Math.floor(s.x+radius));
      for(let x=Math.max(0,Math.ceil(s.x-radius));x<=end;x++){
        const dx=(x-s.x)*f.kmx[y];
        const gate=s.gate*(1-smooth(.77,1.45,Math.sqrt(dx*dx+dy*dy)/s.r));
        if(gate>=coupling[y*f.width+x])profile(y*f.width+x,x,y,gate);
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
      const target=inputs[2*i+1],mix=coupling[i];
      if(mix>0){
        // Replacement air under the inversion comes from the humid
        // inflow, not an empty zero-vapour boundary beyond the eye.
        const ambient=Math.min(f.vapor[i],target);
        q+=Math.max(0,ambient-q)*mix;
        q+=(target-q)*exchange*mix;
        q+=(ambient-q)*exchange*(1-mix)*(1-mix);
      }else q*=1-exchange;
      // Cloud at the top of the mixed layer is entrained into active
      // towers. Do not advect a saturated deck through the eyewall and
      // fill the eye with it. Return removed condensate to this reservoir.
      const entrained=w*(-Math.expm1(-h*(.18+3.6*f.convection[i]/(.035+f.convection[i]))));
      q+=entrained;w-=entrained;
      const sat=inputs[2*i];
      // A 4–8 km cell spans both shallow cloud streets and clear slots.
      // Integrate the saturated tail of a uniform humidity distribution
      // centred on q. Its mean is unchanged; condensation consumes vapour.
      const excess=q-sat,spread=.134*sat*mix;
      const wet=excess>=spread?excess:excess<=-spread?0:
        (excess+spread)*(excess+spread)/(4*spread);
      const cond=Math.min(Math.max(0,q),Math.max(0,.24-w),wet*phase*.084/(1+10*w)/(1+9*f.convection[i]));
      const evap=Math.min(w,Math.max(0,-excess)*phase*.18);
      q+=evap-cond;w+=cond-evap;
      water[i]=Math.max(0,w*Math.exp(-h*(.32+1.65*w)));vapor[i]=Math.max(0,q);
    }
    f.eyeWater=water;f.eyeVapor=vapor;f.eyeNext=[old,prior];
  }
}
