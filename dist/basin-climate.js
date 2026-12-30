// Offline monthly normals provided by NOAA PSL, Boulder, Colorado, USA.
// Grid: Jan..Dec, latitude -85..85, longitude 0..355, every five degrees.
import {packedNormals} from './monthly-normals.generated.js';
import {surfaceNormals} from './surface-normals.generated.js';
const data = Uint8Array.from(atob(packedNormals), c => c.charCodeAt(0));
// Two-degree cell centres at 1°E, 89°S. Never interpolate a missing
// ocean neighbour as zero degrees. Both axes wrap except at the poles.
const cells=180*90, bytes=atob(surfaceNormals), surface=new Uint8Array(bytes.length);
for(let i=0;i<surface.length;i++)surface[i]=bytes.charCodeAt(i);
function surfaceAt(lon,lat,m,n,t){
  const x=((lon-1)%360+360)%360*.5, y=Math.min(89,Math.max(0,(lat+89)*.5));
  const ix=Math.floor(x), iy=Math.floor(y), fx=x-ix, fy=y-iy;
  let sst=0,ice=0,water=0,air=0,z=0;
  for(let j=0;j<2;j++)for(let i=0;i<2;i++){
    const p=Math.min(89,iy+j)*180+(ix+i)%180;
    const w=(i?fx:1-fx)*(j?fy:1-fy);
    z+=w*(surface[2*p]+256*surface[2*p+1]);
    const a=2*cells+3*(m*cells+p), b=2*cells+3*(n*cells+p);
    air+=w*((1-t)*surface[a]+t*surface[b]);
    if(surface[a+1]!==255){sst+=w*(1-t)*surface[a+1];ice+=w*(1-t)*surface[a+2];water+=w*(1-t);}
    if(surface[b+1]!==255){sst+=w*t*surface[b+1];ice+=w*t*surface[b+2];water+=w*t;}
  }
  return {air:air*.5-84,referenceHeight:z,waterFraction:Math.min(1,water),sst:water>1e-6?sst/(6*water)-3:null,
    ice:water>1e-6?Math.min(1,ice/(250*water)):0};
}
const W = 72, H = 35, stride = W * H * 2;
const mid = [15.5,45,74.5,105,135.5,166,196.5,227.5,258,288.5,319,349.5];
let lastDay, m0, m1, t;
function season(day) {
  if (day !== lastDay) {
    lastDay = day;
    let d = ((day-1)%365 + 365)%365 + 1;
    if (d < mid[0]) d += 365;
    let m = 11;
    while (m > 0 && d < mid[m]) m--;
    m0 = m*stride; m1 = (m+1)%12*stride;
    t = (d-mid[m]) / ((m === 11 ? mid[0]+365 : mid[m+1]) - mid[m]);
  }
}

export function climateMonths(day){
  season(day);
  return [m0/stride,m1/stride,t];
}

export function monthlyClimate(lon, lat, day) {
  season(day);
  const x = ((lon%360+360)%360)/5, y = Math.max(0,Math.min(H-1,(lat+85)/5));
  const ix = Math.floor(x), iy = Math.floor(y), fx = x-ix, fy = y-iy;
  let sum = 0, cover = 0, shear = 0;
  for (let j=0;j<2;j++) for (let i=0;i<2;i++) {
    const k = (Math.min(H-1,iy+j)*W + (ix+i)%W)*2, w = (j ? fy : 1-fy)*(i ? fx : 1-fx);
    const a = data[k+m0], b = data[k+m1];
    if (a !== 255) { sum += a*w*(1-t); cover += w*(1-t); }
    if (b !== 255) { sum += b*w*t; cover += w*t; }
    shear += w*(data[k+m0+1]*(1-t) + data[k+m1+1]*t);
  }
  const result=surfaceAt(lon,lat,m0/stride,m1/stride,t);
  if(result.sst===null && cover>0)result.sst=sum/(5*cover)-2;
  result.shear=shear*.25;
  return result;
}
