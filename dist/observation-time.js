import {expandReplay} from './relief-history.js';
import {longitudeDelta} from './geography.js';
import {project,unproject} from './map-math.js';

const mix=(a,b,t)=>a+(b-a)*t;
const longitude=(a,b,t)=>a+t*longitudeDelta(b,a);
const blend=(a,b,t)=>{
  const out=new Float32Array(a.length);
  for(let i=0;i<a.length;i++)out[i]=mix(a[i],b[i],t);
  return out;
};

// Interpolate columns, not already-coloured images. The fine mesh only moves
// when its guard band is exhausted. Align samples to the moving storm before
// combining them; otherwise a regrid looks like an instantaneous track jump.
function aligned(frame){
  const {storm,mesh}=frame;
  if(!mesh)return null;
  const {data,bounds,top,bottom}=mesh;
  const n=Math.sqrt(data.length/4),dx=bounds.east-bounds.west,dy=bottom-top;
  const x0=n*longitudeDelta(storm.lon,bounds.west)/dx-n/2;
  const y0=n*(project(0,storm.lat).y-top)/dy-n/2;
  const out=new Float32Array(data.length);
  for(let y=0,k=0;y<n;y++){
    const v=Math.max(0,Math.min(n-1,y+y0)),j=Math.min(n-2,Math.floor(v));
    for(let x=0;x<n;x++){
      const u=Math.max(0,Math.min(n-1,x+x0)),i=Math.min(n-2,Math.floor(u));
      const p=4*(j*n+i),q=p+4*n;
      for(let c=0;c<4;c++)out[k++]=mix(mix(data[p+c],data[p+c+4],u-i),mix(data[q+c],data[q+c+4],u-i),v-j);
    }
  }
  return {data:out,dx,dy,weight:mesh.weight??1};
}

function reader(records,resolve=i=>records[i]){
  // The timeline holds references to every record. A WeakMap would keep
  // all 320 expanded grids alive until the whole studio closed.
  const cache=new Map();
  const grid=f=>{
    if(!cache.has(f)){
      if(cache.size===4)cache.delete(cache.keys().next().value);
      cache.set(f,aligned(f));
    }
    return cache.get(f);
  };
  // Use the same fixed Mercator extent throughout a sequence. Never zoom
  // when the circulation contracts or jump between graticule spacings.
  const viewSpan=Math.min(...records.map(f=>f.span));
  return (j,hour)=>{
    const a=resolve(j),b=resolve(j+1)||a,t=b.hour===a.hour?0:(hour-a.hour)/(b.hour-a.hour);
    const storm={...(t<.5?a:b).storm,lon:longitude(a.storm.lon,b.storm.lon,t)};
    for(const key of ['age','lat','wind','pressure','radius','rotation','eye','organization','eyeBand','coreRadius']){
      const x=a.storm[key],y=b.storm[key];
      if(Number.isFinite(x)&&Number.isFinite(y))storm[key]=mix(x,y,t);
    }
    if(a.storm.eyewallCycle&&b.storm.eyewallCycle){
      storm.eyewallCycle={...storm.eyewallCycle};
      for(const key of ['radius','strength','inner'])storm.eyewallCycle[key]=mix(a.storm.eyewallCycle[key],b.storm.eyewallCycle[key],t);
    }
    // Lazy materialisation bounds memory when scrubbing a long archive.
    return {storm,hour,seed:a.seed,viewSpan,span:mix(a.span,b.span,t),radius:mix(a.radius,b.radius,t),
      ir:(a.ir||t===1)&&(b.ir||t===0)?{a:a.ir,b:b.ir,t}:null,
      iceChannel:t===1?b.iceChannel:a.iceChannel,
      get sky(){return t===0?a.sky:t===1?b.sky:blend(a.sky,b.sky,t)},
      get mesh(){
        const x=grid(a),y=grid(b);
        if(!x&&!y)return null;
        const dx=mix((x||y).dx,(y||x).dx,t),dy=mix((x||y).dy,(y||x).dy,t);
        const cy=project(0,storm.lat).y,top=cy-dy/2,bottom=cy+dy/2;
        const data=!x?y.data:!y||t===0?x.data:t===1?y.data:blend(x.data,y.data,t);
        return {top,bottom,weight:mix(x?.weight??0,y?.weight??0,t),data,
          bounds:{west:storm.lon-dx/2,east:storm.lon+dx/2,north:unproject(0,top).latitude,south:unproject(0,bottom).latitude},
        };
      }
    };
  };
}

export function observationTimeline(records,exact=false,samplesPerHour=8){
  const first=records[0],last=records.at(-1),duration=last.hour-first.hour;
  const steps=duration>0?Math.min(319,Math.max(records.length-1,Math.ceil(duration*samplesPerHour-1e-6))):0;
  const sample=reader(records);
  let j=0;
  return Array.from({length:exact?records.length:steps+1},(_,i)=>{
    const hour=exact?records[i].hour:i===steps?last.hour:first.hour+duration*i/steps;
    while(j+1<records.length-1&&records[j+1].hour<hour)j++;
    return sample(j,hour);
  });
}

// Scrubbing always lands on a real observation. In motion, use the same
// storm-relative grid and optical transport as the satellite viewer. Read
// just the current pair: materializing every intermediate would retain GBs
// of cloud columns during long tracks.
export function reliefTimeline(records){
  const decoded=new Map();
  const frameAt=i=>{
    if(!records[i]?.compact)return records[i];
    if(!decoded.has(i)){
      if(decoded.size>=2)decoded.delete(decoded.keys().next().value);
      decoded.set(i,expandReplay(records[i]));
    }
    return decoded.get(i);
  };
  const sample=reader(records,frameAt);
  const optics=f=>{
    if(f.inner)return f;
    const match=m=>m.id===f.storm.id;
    const m=f.ir?.aux?.meshes?.find(match)??f.ir?.profiles?.find(match);
    return {inner:m?.inner,rmw:m?.rm};
  };
  return position=>{
    const i=Math.floor(position),t=position-i,a=frameAt(i),b=frameAt(i+1);
    if(!t||!b)return a;
    const dt=b.hour-a.hour;
    // Decimated histories can contain gaps of several days. Never turn
    // those into a synthetic overpass or interpolate a storm backwards.
    if(!(dt>0&&dt<=12.00001))return a;
    const frame=sample(i,a.hour+t*dt);
    frame.seasonDay=a.seasonDay;
    const x=optics(a),y=optics(b);
    if(x.inner&&y.inner&&x.inner.length===y.inner.length){
      const data=frame.inner=new Uint8Array(x.inner.length);
      for(let j=0;j<data.length;j++)data[j]=Math.round(mix(x.inner[j],y.inner[j],t));
      if(x.rmw>0&&y.rmw>0)frame.rmw=mix(x.rmw,y.rmw,t);
    }
    return frame;
  };
}
