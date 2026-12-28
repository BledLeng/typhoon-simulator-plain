// Neighbouring convective plumes share a finite supply of rising air.
// Couple their return flows on the parent mesh; nests resolve their own
// inflow and receive the changed thermodynamic state at their boundaries.
const ramp=x=>x<=0?0:x>=1?1:x*x*(3-2*x);

// Lift an entraining parcel through a parameterised sounding in 1.5 km
// increments. Carry its kinetic energy (J/kg) through layers of inhibition.
// Heights are km, temperatures C. There is no prescribed eye or wind class.
export function cloudDepth(t,rh,excess,deficit,shear,loading,trigger,top){
  if(rh<.57||trigger<=0)return 0;
  const base=Math.max(0,-2.1*Math.log(Math.min(1,rh)));
  const dilution=.07+.19*deficit+.004*Math.min(40,shear);
  let buoyant=excess,energy=trigger*48,depth=0;
  for(let z=0;z<top;z+=1.5){
    const dz=Math.min(1.5,top-z);
    const dry=Math.min(dz,Math.max(0,base-z));
    const env=t-6.6*z;
    const saturated=4.25+3.9*ramp((14-env)/57);
    const lapse=6.6*dz-9.8*dry-saturated*(dz-dry);
    const before=buoyant;
    buoyant=(buoyant+lapse-.68*deficit*dz)/(1+dilution*dz);
    const work=9810*dz*((before+buoyant)*.5/Math.max(193,env+273.15)-.001*loading);
    if(energy+work<=0){
      depth=z+dz*energy/Math.max(.001,-work);
      break;
    }
    energy=(energy+work)/(1+2*dilution*dz);
    depth=z+dz;
  }
  return depth>base?depth:0;
}


// Nests have open boundaries and a much shorter overturning length than
// the parent atmosphere. Exchange between a precipitating updraft and
// adjacent columns over ~2–3 cloud depths. Never wrap a patch, force a
// return inside the resolved core, or exchange vapour across the eye.
export function bandReturn(f) {
  const {width:w,height:h,n,kmx,kmy,water,cold,convection,coreSupport,lift,sink}=f;
  const mid=h>>1,dx=kmx[mid],dy=kmy[mid];
  if (dx>45 || dy>45 || w<6 || h<6) return;
  const plume=f.bandPlume??=new Float32Array(n);
  const change=f.bandExchange??=new Float32Array(n);
  change.fill(0);
  for(let i=0;i<n;i++){
    const active=convection[i]/(.16+convection[i]);
    const loaded=cold[i]/(1.5+cold[i]);
    const source=lift[i]+.58*active-.81*loaded;
    plume[i]=water[i]/(.46+water[i])*source;
  }
  // The same work is positive on the rising side and negative on the
  // returning side. Weight the two columns by physical, not pixel, area.
  const sx=Math.max(1,Math.round(39/dx)), sy=Math.max(1,Math.round(39/dy));
  const tx=Math.max(1,Math.round(24/dx)), ty=Math.max(1,Math.round(24/dy));
  for (let d=0;d<4;d++){
    const ox=d===0?sx:d===1?0:d===2?tx:-tx, oy=d===0?0:d===1?sy:ty;
    const start=Math.max(0,-ox), end=Math.min(w,w-ox), offset=oy*w+ox;
    for (let y=0;y<h-oy;y++){
      const here=kmx[y]*kmy[y],there=kmx[y+oy]*kmy[y+oy];
      const a=.105*there/(here+there), b=.105*here/(here+there);
      for (let i=y*w+start,limit=y*w+end;i<limit;i++){
        const j=i+offset;
        const flux=(plume[i]-plume[j])*(1-coreSupport[i])*(1-coreSupport[j]);
        change[i]+=a*flux;
        change[j]-=b*flux;
      }
    }
  }
  for(let i=0;i<n;i++){
    const rate=change[i];
    lift[i]+=rate;
    if(rate<0) sink[i]-=rate*(.16+.41*cold[i]/(1+cold[i]));
  }
}

// This pass reads only the old sounding. Partition at complete latitude
// rows, retaining the global periodic donor domain, including both halos.
export function plumeRows(f,dt,start,end){
  const {width:w,height:h,kmx,kmy,envFields:e,land,water,vapor,cold,convection,
    temperature,soilWater,soilHeat,seaCooling,coreSupport,lift,sink}=f;
  const {plumes,tower:height,towerNext:next}=f;
  const build=-Math.expm1(-dt/.82);
  for(let y=start,i=start*w;y<end;y++){
    const resolved=ramp((230-Math.max(kmx[y],kmy[y]))/115);
    const top=17-5*Math.sin((f.lat?.[y]??0)*Math.PI/180)**2;
    for(let x=0;x<w;x++,i++){
      const surface=land[i]?soilHeat[i]:e.sst[i]-seaCooling[i];
      const heat=surface-temperature[i],fuel=land[i]?soilWater[i]:1;
      const buoyancy=ramp((heat-.2)/3.5)*ramp((surface-4)/20)*fuel;
      const support=resolved*(1-coreSupport[i])/(1+8*sink[i]);
      const unstable=buoyancy+.48*e.front[i];
      const active=convection[i]/(.025+convection[i]);
      if(unstable<=0&&active<.002&&height[i]<.01){plumes[i]=0;next[i]=0;continue}
      const rh=vapor[i]/(3.8*Math.exp(.059*temperature[i]));
      const supply=ramp((rh-.66)/.32);
      // Surface thermals and recent condensation sustain an updraft until
      // precipitation loading and its evaporatively cooled downdraft win.
      const trigger=ramp((e.convectiveActivity[i]-.30)/.44);
      const load=1+1.75*cold[i]+.35*water[i];
      const shear=e.shear?.[i]??0;
      const dry=ramp((94-e.humidity[i])/51);
      const forcing=Math.min(1,.52*trigger*unstable+active+Math.max(0,lift[i]));
      let previous=height[i];
      if(f.u&&(previous>.01||water[i]>.01||active>.02)){
        let bx=x-dt*(f.u[i]+e.upperU[i])/kmx[y];
        if(bx<0||bx>=w)bx-=Math.floor(bx/w)*w;
        const by=Math.max(0,Math.min(h-1.001,y+dt*(f.v[i]+e.upperV[i])/kmy[y]));
        const ix=Math.floor(bx),iy=Math.floor(by),a=bx-ix,b=by-iy;
        const left=iy*w+ix,right=ix===w-1?iy*w:left+1;
        previous=(height[left]*(1-a)+height[right]*a)*(1-b)
          +(height[left+w]*(1-a)+height[right+w]*a)*b;
      }
      const target=cloudDepth(temperature[i],rh,Math.min(3,.43*heat*fuel)+.72*forcing-cold[i],
        dry,shear,water[i],forcing,top)*ramp(forcing/.52);
      const decay=dt*(.38+.6*dry+.025*shear+sink[i]);
      next[i]=previous+(target-previous)*(target>previous?build:decay/(1+decay));
      const depth=next[i]/top;
      plumes[i]=support*supply*unstable*(.27*trigger*trigger+.16*active)/load*(.63+.90*depth);
    }
  }
}
export function overturn(f,dt=.5){
  const h=f.height;
  if(!f.kernel?.plumes?.(f,dt)){
    f.plumes??=new Float32Array(f.n);
    f.tower??=new Float32Array(f.n);
    f.towerNext??=new Float32Array(f.n);
    plumeRows(f,dt,0,h);
    f.exchange??=new Float32Array(f.n);
    exchangeRows(f,0,h);
  }
  const old=f.tower;f.tower=f.towerNext;f.towerNext=old;
}
export function exchangeRows(f,start,end){
  const {width:w,height:h,plumes,exchange,kmx,kmy,envFields:e,land,water,
    cold,convection,temperature,seaCooling,coreSupport,lift,sink}=f;
  exchange.fill(0,start*w,end*w);
  // Each stripe owns both write targets. Reconstruct the incoming face
  // before the first horizontal sum, retaining the serial rounding order.
  if(start>0&&start<end){
    const above=kmx[start-1]*kmy[start-1],area=kmx[start]*kmy[start];
    const vertical=.5*area/(above+area);
    for(let i=start*w;i<(start+1)*w;i++){
      const down=vertical*(plumes[i-w]-plumes[i])*(1-coreSupport[i-w])*(1-coreSupport[i]);
      exchange[i]-=down*above/area;
    }
  }
  // Exchange across faces, in km²-weighted units. A uniform deck has no
  // preference; the same flux that lifts a cell sinks the neighbouring air.
  for(let y=start,i=start*w;y<end;y++){
    const rowArea=kmx[y]*kmy[y],below=y<h-1?kmx[y+1]*kmy[y+1]:0;
    const vertical=.5*below/(rowArea+below);
    const horizontal=.5*kmy[y]/(kmx[y]+kmy[y]);
    for(let x=0;x<w;x++,i++){
      const right=x===w-1?i+1-w:i+1;
      const free=1-coreSupport[i];
      const across=horizontal*(plumes[i]-plumes[right])*free*(1-coreSupport[right]);
      exchange[i]+=across;exchange[right]-=across;
      if(below){
        const down=vertical*(plumes[i]-plumes[i+w])*free*(1-coreSupport[i+w]);
        exchange[i]+=down;
        if(y+1<end)exchange[i+w]-=down*rowArea/below;
      }
    }
  }
  const rise=f.riseOut??lift,fall=f.fallOut??sink;
  for(let i=start*w;i<end*w;i++){
    const up=exchange[i];
    // Entrainment only in the descending branch. Re-evaporation and
    // corresponding cooling use the same water budget in JS and WASM.
    rise[i]=lift[i]+up;
    fall[i]=up<0?sink[i]-up*(.16+.47*ramp((92-e.humidity[i])/30)):sink[i];
    // Precipitation can stabilise a warm, nearly saturated sector even
    // when all its neighbours are raining too (zero exchange across faces).
    // Evaporative downdrafts diminish over a ventilated warm surface and
    // never compete with the resolved eyewall's own return circulation.
    if(cold[i]>.24 && water[i]>.12){
      const recovery=land[i]?0:ramp((e.sst[i]-seaCooling[i]-temperature[i])/3.4);
      const stratiform=.055/(.055+convection[i]);
      const exhausted=ramp((cold[i]-.24)/1.35)*ramp((water[i]-.12)/.64);
      const descent=exhausted*stratiform*(1-coreSupport[i])*(1-.64*recovery);
      rise[i]-=.12*descent;
      fall[i]+=.054*descent;
    }
  }
}
