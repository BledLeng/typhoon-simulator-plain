import {monthlyClimate} from './basin-climate.js';
import {LIQUIDUS} from './sea-ice.js';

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
// Continental reservoirs and the gaps between them. Maritime air masses
// are broader but more moderated; the source meanders within each sector.
const sources = [
  [108,57,.25],[48,60,-.43],[-105,60,.32],[-68,-54,.3],[139,-51,.14],[24,-48,.18],
  [-64,58,.32],[-20,64,.38,.68],[12,60,-.22],[79,63,.05],[143,60,.32],
  [178,61,.54,.65],[-147,62,.31,.69],[-8,-54,.5,.76],[62,-53,.5,.7],
  [102,-57,.47,.7],[176,-54,.3,.8],[-143,-58,.45,.67],[-104,-55,.6,.69],[-37,-53,.3,.75]
];
const stride=81, rows=48, slotHours=144;
const caches=new WeakMap();
const sectors=new WeakMap();
// Conservative 10-degree bins: retain exact distances, arrival time,
// interpolation and accumulation order in coldAt. Edges wrap at ±180°.
function indexWaves(events){
  if(events.length<4)return;
  const bins=Array.from({length:648},()=>[]);
  for(const e of events){
    const reach=39*(e.pitch||1)+5;
    for(let row=0;row<18;row++){
      const y=(e.lat-(row*10-85))*e.sign;
      if(y<-(e.manual?e.width:9)-5||y>=rows+4)continue;
      for(let i=0;i<36;i++){
        const delta=((i*10+5-e.lon+540)%360+360)%360-180;
        if(Math.abs(delta)<=reach)bins[row*36+i].push(e);
      }
    }
  }
  sectors.set(events,bins);
}
function unchanged(prev,env,slot){
  if(!prev||prev.slot!==slot||prev.seed!==env.seed||
    prev.seasonDay!==env.seasonDay||prev.airOffset!==env.airOffset||
    prev.seaTemperature!==env.seaTemperature||prev.shear!==env.shear||
    prev.polarStrength!==env.polarStrength||prev.coldSurge!==env.coldSurge)return false;
  let j=0;
  for(const p of env.events||[]){
    if(p.type!=='cold')continue;
    const q=prev.pulses[j++];
    if(!q||p.start!==q.start||p.lat!==q.lat||p.lon!==q.lon||p.drop!==q.drop||
      p.radius!==q.radius||p.intensity!==q.intensity)return false;
  }
  return j===prev.pulses.length;
}
// Only a numerical noise floor, not a stop time. Resolve the reservoir
// until even the least mixed path cannot deliver a detectable anomaly.
const threshold=.02, minLoss=.013;
const longestTransit=111.2*(rows-1)/24;
const slotsBack=Math.ceil((Math.log(50/threshold)/minLoss+longestTransit+24)/slotHours);
function exchange(e,env,heights,lon,lat,day,rates,transit,i){
  const normal=monthlyClimate(lon,lat,day);
  const tropics=ramp((43-Math.abs(lat))/25);
  const shift=((env.seaTemperature??29)-29)*tropics;
  const air=normal.air+(env.airOffset??0)+.67*shift;
  // Near a coast the SST grid can borrow a value from the nearest ocean
  // cell. That does not turn an inland route into an open-water route.
  const coast=heights ? (heights[i]>0?0:1) : 1-ramp(normal.referenceHeight/60);
  const open=coast*normal.waterFraction*(1-normal.ice);
  const sea=(normal.sst??air)+.42*(env.airOffset??0)+shift;
  const contrast=Math.max(0,sea-air+e.drop*.65);
  const insolation=ramp((air+22)/44);
  // The bulk transfer coefficient saturates. Multiplying the full
  // source contrast by the remaining deficit would count it twice.
  const coupling=(.005+.016*insolation)*(1-open)+open*(.019+.021*contrast/(12+contrast));
  const mixing=.003+.00033*Math.max(0,(env.shear??7)+normal.shear-7)+.03/(2+e.width);
  const inverseDepth=Math.sqrt(1100/e.depth);
  rates[i]=minLoss+(mixing+coupling)*inverseDepth;
  // A stable reservoir can keep feeding the front over cold ground.
  // As the boundary layer warms, turbulent entrainment takes over.
  // This is a rate (per hour), distinct from decay after passage.
  const exposed=open*ramp((sea-LIQUIDUS)/27)+(1-open)*ramp((air+14)/22);
  const ventilation=Math.sqrt(e.drop/16);
  transit[i]=.0045+inverseDepth*(.085*(mixing+coupling)
    +exposed*(coupling+.65*mixing)*ventilation);
}
const distanceToEdge=(e,j)=>Math.max(0,j-(e.manual?e.width*.38:0));
const travel=(e,j,cost)=>111.2*distanceToEdge(e,j)/e.speed+cost*2.1;
const decay=(t,rise)=>{const d=Math.max(0,t-rise);return d*d/(d+.65*rise)};
const retention=(t,rise,rate)=>Math.exp(-rate*decay(t,rise));
const significant=(e,age)=>age<=longestTransit || e.drop*retention(age-longestTransit,e.rise,minLoss)>=threshold;

// March a shallow cold pool down successive latitude rows. Each column
// receives the least-cost upstream path: climb ridges, or arrive later via
// an adjacent pass. Costs accumulate, so air does not reappear in the lee.
function route(event,terrain,env) {
  const costs=new Float32Array(rows*stride);
  const rates=new Float32Array(costs.length),loss=new Float32Array(costs.length);
  const {lon,lat,sign,drift,depth,pitch=1}=event;
  const transit=new Float32Array(costs.length);
  const thinning=new Float32Array(stride);
  const heights=terrain.length?new Int16Array(costs.length):null;
  // Integrate heat uptake down the selected route, including time spent
  // stalled on the upslope. Sample each route column to preserve coasts.
  for(let y=0;y<rows;y++){
    const row=y*stride, latitude=lat-sign*y;
    const day=(env.seasonDay??240)+(event.start+travel(event,y,0))/24;
    for(let x=0;x<stride;x++){
      const i=row+x, longitude=lon+(x-40)*pitch;
      if(heights)heights[i]=heightAt(terrain,longitude,latitude);
      exchange(event,env,heights,longitude,latitude,day,rates,transit,i);
    }
  }
  for(let y=1;y<rows;y++){
    const row=y*stride, north=row-stride, latitude=lat-sign*y;
    // Effective inverse depth: spreading and erosion increase exposure,
    // with a residual mixed layer to keep nearly spent paths well behaved.
    for(let x=0;x<stride;x++)
      thinning[x]=1+3*(1-1/(1+.015*(y-1)+.5*loss[north+x]));
    for(let x=0;x<stride;x++){
      const longitude=lon+(x-40)*pitch;
      const h=heights?.[row+x]??0;
      let best=Infinity,source=north+x;
      for(let step=-1;step<=1;step++){
        if(x-step<0||x-step>=stride)continue;
        const from=heights?.[north+x-step]??0;
        const crest=Math.max(h,heightAt(terrain,longitude-.5*step*pitch,latitude+.5*sign));
        // Spreading and entrainment thin the moving pool. The same
        // ridge is harder to cross late in its journey than at release.
        const layer=depth/thinning[x-step];
        const obstacle=Math.max(0,crest-from-100)/layer;
        const turn=step*pitch-drift;
        const cost=costs[north+x-step]+.22*turn*turn+1.9*obstacle*obstacle
          +.14*Math.max(0,h/depth-1);
        if(cost<best){best=cost;source=north+x-step}
      }
      costs[row+x]=best;
      // Initial radius advances the arrival time, not the thermal
      // origin. Even the leading edge has mixed along the whole path.
      const hTrip=111.2/event.speed+(best-costs[source])*2.1;
      const exposure=Math.sqrt(thinning[source-north]);
      loss[row+x]=loss[source]+hTrip*.5*(transit[source]+transit[row+x])*exposure;
      rates[row+x]=minLoss+(rates[row+x]-minLoss)*exposure;
    }
  }
  return {costs,loss,rates};
}

export function outbreaks(env,hours,terrain=flat) {
  const slot=Math.floor(hours/slotHours);
  const old=caches.get(terrain);
  if(unchanged(old,env,slot))return old.events;
  const {seed,seasonDay,airOffset,seaTemperature,shear,polarStrength,coldSurge}=env;
  const climate=[seasonDay,airOffset,seaTemperature,shear].join(':');
  const events=[];
  function add(e){
    e.rise=Math.min(12,Math.max(3,e.width*36/e.speed));
    if(!significant(e,slot*slotHours-e.start))return;
    const prev=old?.climate===climate&&old.events.find(a=>a.start===e.start&&a.lon===e.lon&&a.lat===e.lat
      &&a.drop===e.drop&&a.drift===e.drift&&a.speed===e.speed&&a.width===e.width&&a.manual===e.manual);
    if(prev)events.push(prev);
    else events.push(Object.assign(e,route(e,terrain,env)));
  }
  for(let i=0;i<sources.length;i++){
    const [x,y,d,marine=1]=sources[i],sign=Math.sign(y);
    for(let s=slot-slotsBack;s<=slot;s++){
      const r=k=>draw(env.seed,s,i,k);
      const start=(s+.08+.84*r(0))*slotHours;
      const day=(env.seasonDay??240)+start/24;
      const winter=ramp((.38+sign*Math.cos((day-15)*2*Math.PI/365))/1.38);
      const polar=Math.min(1.5,env.polarStrength??1);
      if(r(1)>=.91*Math.sqrt(winter)*polar)continue;
      const strength=(.48+.52*winter)*(.8+.2*polar)*(.88+.23*(env.coldSurge??.5));
      const drop=(8+14*r(2))*strength*marine;
      const e={start,sign,lat:y+Math.round((r(8)-.5)*8),lon:x+Math.round((r(3)-.5)*26),drop,
        drift:d+(r(4)-.5)*.55,speed:29+18*r(5),width:8+6*r(6),
        depth:650+drop*44};
      add(e);
    }
  }
  for(const pulse of env.events||[]){
    if(pulse.type!=='cold')continue;
    const {start,lon,lat,drop=12*(pulse.intensity??1),radius=1200}=pulse;
    if(!(drop>0))continue;
    const sign=lat<0?-1:1;
    const e={start,lon,lat,sign,drop,manual:true,depth:620+drop*44,
      drift:.28*Math.sin(lon*rad+start/192),width:radius/111.2,speed:24+Math.sqrt(drop)*4};
    // Keep the propagation corridor wide enough in kilometres near
    // either pole. Longitude spacing must also apply to the DEM lookup.
    e.pitch=Math.min(4.6,Math.max(1,e.width*1.7/(30*Math.cos(lat*rad))));
    add(e);
  }
  indexWaves(events);
  const pulses=(env.events||[]).filter(p=>p.type==='cold').map(p=>({...p}));
  caches.set(terrain,{slot,seed,seasonDay,airOffset,seaTemperature,shear,polarStrength,coldSurge,pulses,events,climate});
  return events;
}

function interpolate(d,k,a,b){
  return ((1-a)*d[k]+a*d[k+1])*(1-b)+((1-a)*d[k+stride]+a*d[k+stride+1])*b;
}
function strength(e,lag,cross,y,j,dx,cost,loss,rate){
  const poleward=e.manual?e.width:9;
  const taper=ramp((y+poleward)/poleward)*ramp((47-j)/14)*ramp((39-Math.abs(dx))/8);
  const mixing=loss+.24*cost+cross*cross+rate*decay(lag,e.rise);
  return e.drop*taper*ramp(lag/e.rise)*Math.exp(-mixing);
}
// Remaining reservoir anywhere in the advancing footprint. Include
// incoming air when the original source has already warmed up.
export function coldState(e,hours){
  const age=hours-e.start;
  if(age<0||!significant(e,age))return {active:false,remaining:0};
  let remaining=0,incoming=0;
  for(let j=0;j<47;j++){
    const width=e.manual?e.width/Math.max(.08,Math.cos((e.lat-e.sign*j)*rad)):e.width;
    for(let x=2;x<79;x+=2){
      const i=j*stride+x,dx=x-40,c=e.costs[i],t=age-travel(e,j,c);
      const cross=(dx*(e.pitch||1)-j*e.drift)/width;
      const v=strength(e,Math.max(e.rise,t),cross,j,j,dx,c,e.loss[i],e.rates[i]);
      if(t<e.rise)incoming=Math.max(incoming,v);
      remaining=Math.max(remaining,v*ramp(t/e.rise));
    }
  }
  return {active:Math.max(incoming,remaining)>=threshold,remaining};
}

export function coldAt(events,lon,lat,hours) {
  let drop=0,edge=0,u=0,v=0;
  const bins=sectors.get(events);
  const row=Math.floor((lat+90)*.1),col=Math.floor((lon%360+360)%360*.1);
  const candidates=bins&&row>=0&&row<18?bins[row*36+col]:events;
  for (const e of candidates) {
    const age=hours-e.start;
    const y=(e.lat-lat)*e.sign;
    if(age<0||y < -(e.manual?e.width:9)||y>=rows-1)continue;
    const distance=((lon-e.lon+540)%360+360)%360-180;
    const dx=distance/(e.pitch||1);
    if(Math.abs(dx)>=39)continue;
    const x=dx+40,j=Math.max(0,y),k=Math.floor(j)*stride+Math.floor(x);
    const a=x%1,b=j%1;
    const cost=interpolate(e.costs,k,a,b);
    const lag=age-travel(e,j,cost);
    if(lag<=0||!significant(e,age))continue;
    const cross=(distance-j*e.drift)*(e.manual?Math.cos(lat*rad):1)/e.width;
    const pulse=strength(e,lag,cross,y,j,dx,cost,interpolate(e.loss,k,a,b),interpolate(e.rates,k,a,b));
    if(pulse<threshold)continue;
    edge=Math.max(edge,pulse*ramp((e.rise+12-lag)/11));
    if(pulse>drop){drop=pulse;u=(e.drift+.4*cross)*pulse;v=-2*e.sign*pulse;}
  }
  return {drop,edge,u,v};
}
