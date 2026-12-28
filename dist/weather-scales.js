import {windColor} from './wind-field.js';
import {iceColor} from './sea-ice.js';

// The endpoints only describe the legend. Probe and solver values remain
// independent of the ramp, including extreme polar and continental air.
const air=[[-85,71,48,116],[-55,139,108,204],[-35,95,140,219],[-18,50,170,214],
  [-5,107,203,223],[0,204,237,242],[8,103,189,169],[18,111,180,106],
  [25,233,210,112],[33,237,144,68],[42,202,69,70],[55,121,42,91]];
const sea=[[-45,99,97,166],[-12,129,159,203],[-2,187,227,237],[0,48,79,146],[9,38,120,191],
  [16,22,164,192],[22,39,183,157],[26,227,209,99],[29,242,144,66],[32,210,66,62],[40,130,44,106]];
function interpolate(stops,t){
  let j=1;
  while(j<stops.length-1&&t>stops[j][0])j++;
  const a=stops[j-1],b=stops[j],f=Math.max(0,Math.min(1,(t-a[0])/(b[0]-a[0])));
  return [1,2,3].map(i=>Math.round(a[i]+(b[i]-a[i])*f));
}
export const scales={
  temperature:{min:-85,max:55,unit:'°C',color:t=>interpolate(air,t)},
  sst:{min:-45,max:40,unit:'°C',color:t=>interpolate(sea,t)},
  wind:{min:0,max:360,unit:'km/h',color:windColor},
  'sea-ice':{min:0,max:100,unit:'%',color:iceColor},
};
for(const name of ['sst','temperature']){
  const s=scales[name];
  s.palette=Array.from({length:(s.max-s.min)*10+1},(_,k)=>s.color(s.min+k/10));
}
export function renderScale(panel,key,title){
  const spec=scales[key];
  const {min,max,unit}=spec;
  const el=panel.querySelector('canvas'),n=300;
  el.width=n;
  const ctx=el.getContext('2d');
  const label=title+' · '+unit;
  panel.querySelector('strong').textContent=label;
  panel.setAttribute('aria-label',label);
  // Give ordinary winds half the scale; reserve the remainder for gales
  // and the eyewall. Zero is the centre stop for both temperature scales.
  const mid=key==='wind'?55:min<0?0:50;
  for(let i=0;i<n;i++){
    const t=i/(n-1),v=t<.5?min+(mid-min)*t*2:mid+(max-mid)*(t*2-1);
    const [r,g,b,a]=spec.color(v);
    ctx.fillStyle='rgba('+[r,g,b,a===undefined?1:a/255].join(',')+')';
    ctx.fillRect(i,0,1,1);
  }
  panel.querySelectorAll('small span').forEach((s,i)=>s.textContent=[min,mid,max][i]);
}
