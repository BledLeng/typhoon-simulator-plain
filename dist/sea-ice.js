// Bulk heat budget for a column of pack ice / open leads. OISST provides
// the initial area, not the answer at future timesteps. Volume in m³/m²
// permits thicker pack to survive a brief thaw even at 100% concentration.
import {iceMonths} from './polar-ice.generated.js';
import {climateMonths} from './basin-climate.js';

export const LIQUIDUS=-1.85;

const cache=new Map();
function iceMonth(m){
  let data=cache.get(m);
  if(data)return data;
  const bytes=atob(iceMonths[m]);
  data=new Uint8Array(360*720);
  let p=0;
  for(let i=0;i<bytes.length;i++){
    const v=bytes.charCodeAt(i);
    if(v<128)data[p++]=v;
    else{
      const end=p+bytes.charCodeAt(++i);
      data.fill(v&127,p,end);
      p=end;
    }
  }
  if(p!==data.length)throw Error('Invalid ice atlas');
  cache.set(m,data);
  return data;
}

// Initialise once in the actual field projection. Do not upsample the
// coarser periodic wind lattice, which has a 4.5° longitude interval.
export function initialPack(day){
  const [m,n,t]=climateMonths(day);
  for(const id of cache.keys())if(id!==m&&id!==n)cache.delete(id);
  const a=iceMonth(m),b=iceMonth(n);
  return (lon,lat,fallback=0)=>{
    const x=((lon*2-.5)%720+720)%720,y=Math.max(0,Math.min(359,2*lat+179.5));
    const ix=Math.floor(x),iy=Math.floor(y),dx=x-ix,dy=y-iy;
    let sum=0,weight=0;
    for(let j=0;j<2;j++)for(let i=0;i<2;i++){
      const p=Math.min(iy+j,359)*720+(ix+i)%720;
      const w=(i?dx:1-dx)*(j?dy:1-dy);
      if(a[p]<=100){sum+=a[p]*w*(1-t);weight+=w*(1-t)}
      if(b[p]<=100){sum+=b[p]*w*t;weight+=w*t}
    }
    return weight>1e-6?sum/(100*weight):fallback;
  };
}
const latent=917*334000; // J/m³
// Area closes rapidly for thin floes. Packed floes then thicken
// instead of clipping every initial concentration above ~84% to 100%.
const lead=.78;
export function iceVolume(area){
  const excess=Math.max(0,area-lead);
  return .32*area+18*excess*excess;
}
export function concentration(h){
  const extra=h-.32*lead;
  if(extra<=0)return Math.max(0,h/.32);
  return Math.min(1,lead+(Math.sqrt(.32*.32+72*extra)-.32)/36);
}
export function iceSkin(h,air){
  const r=h/(h+.13);
  return LIQUIDUS+Math.min(-LIQUIDUS,(air-LIQUIDUS)*r);
}
export function evolveIce(h,air,sea,wind,dt){
  // Heat transfer through existing ice is limited by its resistance. Open
  // water has to lose its sensible heat before a new sheet can nucleate.
  if(!h && (sea>LIQUIDUS+.42 || air>=LIQUIDUS))return 0;
  const exchange=7+Math.min(22,.38*wind);
  const upward=(LIQUIDUS-air)*exchange;
  const flux=upward/(1+(upward>0?h*exchange/2.2:0))-Math.max(-3,sea-LIQUIDUS)*27;
  return Math.max(0,h+flux*dt*3600/latent);
}

export function updateOceanIce(f,hours){
  if(!f.periodic)return;
  const first=!f.seaIce;
  const initial=first?initialPack((f.seasonDay??240)+hours/24):null;
  if(first)f.seaIce=new Float32Array(f.n);
  const dt=first?0:Math.max(0,hours-f.iceTime);
  f.iceTime=hours;
  const {land,seaIce,envFields:e}=f;
  for(let i=0;i<f.n;i++){
    if(land[i])continue;
    const sea=e.mixedTemp[i], air=e.temperature[i];
    let h=seaIce[i];
    if(first){
      const c=initial(f.lon[i%f.width],f.lat[Math.floor(i/f.width)],e.iceNormal[i]);
      h=iceVolume(c);
    }
    if(!h && sea>LIQUIDUS+.42)continue;
    if(dt>0)h=evolveIce(h,air,sea,Math.hypot(e.u[i],e.v[i]),dt);
    h=Math.fround(h);
    seaIce[i]=h;
    if(h<=0)continue;
    const cover=concentration(h);
    // Insulate the evaporation boundary; the sensor reads the skin, the
    // dynamical ocean still holds liquid water at the freezing interface.
    const iceVapor=3.8*Math.exp(.059*iceSkin(h,air))*.08;
    e.surfaceSaturation[i]+=(iceVapor-e.surfaceSaturation[i])*cover;
  }
}

export function skinTemperature(f,i){
  const liquid=Math.max(LIQUIDUS,f.envFields.sst[i]-f.seaCooling[i]);
  const h=f.seaIce?.[i]||0;
  return h?liquid+(iceSkin(h,f.temperature[i])-liquid)*concentration(h):liquid;
}
export function iceColor(percent){
  const t=Math.min(1,percent/100);
  return [96+140*t,188+64*t,255,Math.sqrt(t)*246];
}
