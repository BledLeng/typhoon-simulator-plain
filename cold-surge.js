// Reconstruct outbreaks from seed and simulated time, not render ticks or the
// storm RNG. The main thread and the solver share the same half-degree DEM.
const terrains = new WeakMap();
const flat = new Int16Array(0);
const ramp = x => x <= 0 ? 0 : x >= 1 ? 1 : x*x*(3-2*x);
const rad = Math.PI/180;
export function winterTerrain(elevation) {
  if (!elevation) return flat;
  let grid = terrains.get(elevation);
  if (grid) return grid;
  grid = new Int16Array(720*341);
  for (let y=0;y<=340;y++) for (let x=0;x<720;x++)
    grid[y*720+x] = Math.round(elevation(x*.5-180,85-y*.5));
  terrains.set(elevation,grid);
  return grid;
}
export function heightAt(grid,lon,lat) {
  if (!grid?.length) return 0;
  const x = ((Math.round(lon*2)+360)%720+720)%720;
  return grid[Math.min(340,Math.max(0,Math.round(170-lat*2)))*720+x];
}

function draw(seed,slot,region,k) {
  let n = seed ^ Math.imul(slot,0x9e3779b9) ^ Math.imul(region+1,0x85ebca6b) ^ Math.imul(k,0xc2b2ae35);
  n = Math.imul(n^(n>>>16),0x7feb352d);
  n = Math.imul(n^(n>>>15),0x846ca68b);
  return ((n^(n>>>16))>>>0)/4294967296;
}
// Longitude, signed source latitude, mean eastward drift per equatorward degree.
const sources = [[108,57,.25],[48,60,-.43],[-105,60,.32],[-68,-54,.3],[139,-51,.14],[24,-48,.18]];
const stride=81, rows=48, slotHours=144;
const caches=new WeakMap();

// March a shallow cold pool down successive latitude rows. Each column
// receives the least-cost upstream path: climb ridges, or arrive later via
// an adjacent pass. Costs accumulate, so air does not reappear in the lee.
function route(event,terrain) {
  const costs=new Float32Array(rows*stride);
  const {lon,lat,sign,drift,depth}=event;
  for(let y=1;y<rows;y++){
    const row=y*stride, north=row-stride, latitude=lat-sign*y;
    for(let x=0;x<stride;x++){
      const longitude=lon+x-40;
      const h=heightAt(terrain,longitude,latitude);
      let best=Infinity;
      for(let step=-1;step<=1;step++){
        if(x-step<0||x-step>=stride)continue;
        const from=heightAt(terrain,longitude-step,latitude+sign);
        const crest=Math.max(h,heightAt(terrain,longitude-.5*step,latitude+.5*sign));
        const obstacle=Math.max(0,crest-from-100)/depth;
        const turn=step-drift;
        const cost=costs[north+x-step]+.22*turn*turn+1.9*obstacle*obstacle
          +.14*Math.max(0,h/depth-1);
        best=Math.min(best,cost);
      }
      costs[row+x]=best;
    }
  }
  return costs;
}

export function outbreaks(env,hours,terrain=flat) {
  const slot=Math.floor(hours/slotHours);
  const key=[env.seed,env.seasonDay,env.polarStrength,env.coldSurge,slot].join(':');
  const old=caches.get(terrain);
  if(old?.key===key)return old.events;
  const events=[];
  for(let i=0;i<sources.length;i++){
    const [x,y,d]=sources[i],sign=Math.sign(y);
    for(let s=slot-2;s<=slot;s++){
      const r=k=>draw(env.seed,s,i,k);
      const start=(s+.08+.84*r(0))*slotHours;
      const day=(env.seasonDay??240)+start/24;
      const winter=ramp((.38+sign*Math.cos((day-15)*2*Math.PI/365))/1.38);
      const polar=Math.min(1.5,env.polarStrength??1);
      if(r(1)>=.91*Math.sqrt(winter)*polar)continue;
      const strength=(.48+.52*winter)*(.8+.2*polar)*(.88+.23*(env.coldSurge??.5));
      const drop=(8+14*r(2))*strength;
      const e={start,sign,lat:y,lon:x+Math.round((r(3)-.5)*20),drop,
        drift:d+(r(4)-.5)*.55,speed:29+18*r(5),width:8+6*r(6),
        depth:650+drop*44,duration:40+44*r(7)};
      const prev=old?.events.find(a=>a.start===start&&a.lon===e.lon&&a.depth===e.depth);
      e.costs=prev?.costs??route(e,terrain);
      events.push(e);
    }
  }
  caches.set(terrain,{key,events});
  return events;
}

export function coldAt(events,lon,lat,hours) {
  let drop=0,edge=0,u=0;
  for (const e of events) {
    const age=hours-e.start;
    const y=(e.lat-lat)*e.sign;
    if(age<0||age>260||y < -9||y>=rows-1)continue;
    const dx=((lon-e.lon+540)%360+360)%360-180;
    if(Math.abs(dx)>=39)continue;
    const x=dx+40, j=Math.max(0,y), k=Math.floor(j)*stride+Math.floor(x);
    const a=x%1,b=j%1,c=e.costs;
    const cost=((1-a)*c[k]+a*c[k+1])*(1-b)+((1-a)*c[k+stride]+a*c[k+stride+1])*b;
    const lag=age-111.2*j/e.speed-cost*2.1;
    if(lag<=0||lag>=e.duration)continue;
    const cross=(dx-j*e.drift)/e.width;
    const amplitude=e.drop*Math.exp(-cross*cross-.24*cost)*ramp((y+9)/9)
      *ramp((47-j)/14)*(1-.38*j/47);
    const pulse=amplitude*ramp(lag/11)*ramp((e.duration-lag)/(e.duration*.64));
    edge=Math.max(edge,amplitude*ramp(lag/5)*ramp((20-lag)/12));
    if(pulse>drop){drop=pulse;u=(e.drift+.4*cross)*pulse;}
  }
  return {drop,edge,u};
}
