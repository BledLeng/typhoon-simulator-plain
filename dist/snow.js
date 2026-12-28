import {heightAt} from './cold-surge.js';
import {concentration,iceColor} from './sea-ice.js';
import {rainRate, snowFraction} from './precipitation.js';

const sat = v => Math.min(1,Math.max(0,v));
const smooth = v => sat(v)**2*(3-2*sat(v));

// The reanalysis already includes continentality and mountain cooling.
// Only correct the height difference between the sounding and local DEM.
export function landAir(air,sst,lat,day,height,referenceHeight=0,solar=0) {
  const lapse=.0057-.0012*smooth((-air-5)/25);
  return air-lapse*(height-referenceHeight)+solar*4.6;
}

// Permanent ice is a separate boundary, never a fabricated precipitation
// reading. Only call for land: coastal fjords and the open sea stay visible.
export function iceSheet(lon,lat,h) {
  if (lat < -63) return smooth((-lat-63)/6+h/900);
  const x=((lon+540)%360+360)%360-180;
  if (lat>59 && lat<84 && x > -74 && x < -10 && x > -50-(lat-59)*1.08)
    return smooth((h-230+Math.max(0,lat-75)*42)/670);
  return 0;
}

export function initSnow(f) {
  if (!f.periodic || f.snowpack) return;
  f.snowpack=new Float32Array(f.n);
  f.iceSheet=new Uint8Array(f.n);
  const cells=[];
  for(let y=0;y<f.height;y++)for(let x=0;x<f.width;x++){
    const i=y*f.width+x;
    if(!f.land[i])continue;
    const h=heightAt(f.terrain,f.lon[x],f.lat[y]);
    f.iceSheet[i]=Math.round(255*iceSheet(f.lon[x],f.lat[y],h));
    const cold=smooth((1-f.envFields.temperature[i])/14);
    f.snowpack[i]=cold*(6+58*smooth((f.envFields.humidity[i]-30)/55));
    cells.push(i);
  }
  f.landCells=Uint32Array.from(cells);
}

// Retain water equivalent (mm), not snow height. Only the parent owns a
// surface budget; moving nests must not deposit snow twice or carry it along.
export function advanceSnow(f,dt) {
  if(!f.landCells?.length)return;
  const response=1-Math.exp(-dt/5);
  const coeff=Math.expm1(dt/4)/dt;
  const {landCells,snowpack,temperature,envFields,convection,water}=f;
  for(let k=0;k<landCells.length;k++){
    const i=landCells[k];
    const t=temperature[i]+(envFields.temperature[i]-temperature[i])*response;
    temperature[i]=t;
    if(t>=2 && !snowpack[i])continue;
    const amount=rainRate(water[i],convection[i],coeff)*dt;
    const frozen=amount*snowFraction(t);
    const melt=Math.min(snowpack[i]+frozen,Math.max(0,t)*(.125*dt+.012*(amount-frozen)));
    snowpack[i]+=frozen-melt;
    // The moist kernel already credited total precipitation to the soil.
    // Hold the frozen fraction in storage until meltwater becomes available.
    if(melt||frozen){
      const column=1.6+6.4*convection[i]/(convection[i]+.045);
      f.soilWater[i]=sat(f.soilWater[i]+.045*(melt-frozen)/column);
    }
  }
}

export function coverBytes(f) {
  const cover=new Uint8Array(f.n);
  if(f.seaIce)for(let i=0;i<f.n;i++)cover[i]=Math.round(255*concentration(f.seaIce[i]));
  for (const i of f.landCells)
    cover[i]=Math.max(f.iceSheet[i],Math.round(255*Math.sqrt(Math.min(1,f.snowpack[i]/22))));
  return cover;
}

// Low-bandwidth surface cache under satellite imagery, separate from the
// selected product. Repaint every three model hours, not each display frame.
export function surfaceSnapshot(f) {
  const stamp=Math.floor(f.time/3);
  if(f.coverStamp===stamp)return;
  f.coverStamp=stamp;
  return {width:f.width,height:f.height,cover:coverBytes(f)};
}

export function winterColor(snow,v,ice=false){
  const t=ice?1:sat(snow?Math.sqrt(v/60):v/18);
  return snow ? [69+t*181,175+t*78,255,234*smooth(v/.75+Number(ice))]
    : [77+158*t,128+116*t,255,225*smooth(v/4)];
}

export function winterPixels(field,layer) {
  const pixels=new Uint8ClampedArray(field.n*4);
  const snow=layer==='snow',sea=layer==='sea-ice';
  const values=snow?field.snowpack:field.envFields.outbreak;
  for(let i=0;i<field.n;i++){
    if(sea){
      if(field.seaIce[i]>0)pixels.set(iceColor(100*concentration(field.seaIce[i])),i*4);
      continue;
    }
    const ice=snow && field.iceSheet[i]>127;
    const v=values[i];
    if(!ice && v<.01) continue;
    pixels.set(winterColor(snow,v,ice),i*4);
  }
  return pixels;
}

// Never detach a prognostic buffer. Transfer only the selected scalar in
// tenths of a unit, with the high bit marking permanent land ice.
export function winterProbe(f,layer) {
  if(layer!=='outbreak' && layer!=='snow' && layer!=='sea-ice')return;
  const snow=layer==='snow',values=snow?f.snowpack:f.envFields.outbreak;
  const data=new Uint16Array(f.n);
  for(let i=0;i<f.n;i++)data[i]=layer==='sea-ice'?(f.land[i]?32768:Math.round(1000*concentration(f.seaIce[i]))):Math.min(32767,Math.round(values[i]*10))
    |(snow && f.iceSheet[i]>127 ? 32768:0);
  return {width:f.width,height:f.height,top:f.top,span:f.bottom-f.top,data};
}
