import {flaq_snowShare} from './marine.generated.js';

// Legacy snapshots have no falling-water store. Only reconstruct the
// old sink until the first step produces an actual surface measurement.
const flux=dt=>Math.expm1(dt/4)/dt;
const globalFlux=flux(.5),innerFlux=flux(.125);
export function rainRate(water,convection,coefficient=globalFlux){
  if(water<=.3)return 0;
  const c=Math.max(0,convection);
  return (water-.3)*coefficient*(1.6+6.4*c/(c+.045));
}
const smooth=x=>x<=0?0:x>=1?1:x*x*(3-2*x);
export function snowFraction(temperature,vapor){
  if(temperature>=7)return 0;
  if(temperature<=-1)return 1;
  const sat=3.8*Math.exp(.059*temperature);
  return flaq_snowShare(temperature,vapor??sat,sat);
}
export const maxRate=20;
export const rateUnits=512;
export function rateText(rate){
  return !rate?'0':rate<.01?'<0.01':rate<.1?rate.toFixed(2):rate.toFixed(1);
}

// Two 16-bit fixed-point fluxes (mm/h) in a filterable RGBA8 texture.
// Interpolate total and snow water separately, not sqrt(rate) or phase:
// dry neighbours neither erase a shower nor turn it into snow. The colour
// scale stops at 20 mm/h, the underlying measurement does not.
function grid(f,coefficient){
  const bytes=new Uint8Array(f.n*4);
  const measured=f.hasPrecipitation?f.landedRate:null;
  for(let i=0;i<f.n;i++){
    const rate=measured?measured[i]:rainRate(f.water[i],f.convection[i],coefficient);
    const total=Math.min(65535,Math.round(rate*rateUnits));
    if(!total)continue;
    const snow=Math.round(total*snowFraction(f.temperature[i],f.vapor?.[i]));
    const j=i*4;
    bytes[j]=total>>8;bytes[j+1]=total&255;
    bytes[j+2]=snow>>8;bytes[j+3]=snow&255;
  }
  return {width:f.width,height:f.height,bytes};
}
export function precipitationField(field,patches){
  const base=grid(field,globalFlux),span=field.bottom-field.top;
  const nests=[];
  for(const f of patches?.values()||[]){
    const weight=(f.detailWeight??1)*smooth((field.time-(f.createdAt??-3))/3);
    if(weight<=0)continue;
    const {east,west}=f.bounds;
    nests.push({...grid(f,innerFlux),weight,box:[
      (east+west)/720+.5,((f.top+f.bottom)*.5-field.top)/span,
      (east-west)/360,(f.bottom-f.top)/span
    ]});
  }
  return {...base,top:field.top,span,nests};
}

function read(g,u,v,out,weight,wrap){
  const w=g.width,h=g.height,a=g.bytes;
  const x=u*w-.5,y=Math.max(0,Math.min(h-1.00001,v*h-.5));
  const col=Math.floor(x),row=Math.floor(y),fx=x-col,fy=y-row;
  const left=wrap?(col+w)%w:Math.min(w-1,Math.max(0,col));
  const right=wrap?(left+1)%w:Math.max(0,Math.min(w-1,col+1));
  const j=4*(row*w+left),k=4*(row*w+right),stride=w*4;
  for(let c=0;c<2;c++){
    const l=j+c*2,r=k+c*2;
    const nw=a[l]*256+a[l+1],ne=a[r]*256+a[r+1];
    const sw=a[l+stride]*256+a[l+stride+1],se=a[r+stride]*256+a[r+stride+1];
    const top=nw+(ne-nw)*fx,bottom=sw+(se-sw)*fx;
    out[c]+=weight*((top+fy*(bottom-top))/rateUnits-out[c]);
  }
}
export function samplePrecipitation(map,u,v,out=[0,0]){
  u-=Math.floor(u);
  // Quadratic B-spline on the coarse globe. Four bilinear samples match
  // the shader, including at the first/last world column.
  const w=map.width,h=map.height,x=Math.floor(u*w),y=Math.floor(v*h);
  const fx=u*w-x,fy=v*h-y,r=.5*fx*fx,b=.5*fy*fy;
  const x0=(x+.5-.5*(1-fx)*(1-fx)/(1-r))/w,x1=(x+1.5)/w;
  const y0=(y+.5-.5*(1-fy)*(1-fy)/(1-b))/h,y1=(y+1.5)/h;
  read(map,x0,y0,out,1,true);read(map,x1,y0,out,r,true);
  const top=out[0],snow=out[1];
  read(map,x0,y1,out,1,true);read(map,x1,y1,out,r,true);
  out[0]=top+(out[0]-top)*b;out[1]=snow+(out[1]-snow)*b;
  for(const nest of map.nests){
    const [cx,cy,w,h]=nest.box;
    const dx=(u-cx-Math.round(u-cx))/w,dy=(v-cy)/h;
    const r2=dx*dx+dy*dy;
    if(r2<.25)read(nest,dx+.5,dy+.5,out,nest.weight*(1-smooth((r2-.09)/.16)),false);
  }
  out[1]=out[0]>0?Math.max(0,Math.min(1,out[1]/out[0])):0;
  return out;
}

// One lookup table for the map, CPU fallback and on-screen key.
const rain=[[0,184,222,255,0],[.035,184,222,255,0],[.1,169,215,255,164],[.35,133,190,253,232],
  [1.3,99,151,241,242],[2.5,69,93,213,245],[4,149,69,161,246],
  [6,219,84,111,247],[9,248,143,78,248],[14,255,209,75,250],[20,255,250,106,252]];
const snow=[[0,119,227,246,0],[.035,119,227,246,0],[.1,89,214,240,202],[1,36,180,219,243],[6,21,143,194,250],[20,26,91,159,253]];
export function precipColor(rate,frozen=false){
  const stops=frozen?snow:rain;
  const i=stops.findIndex(s=>s[0]>=rate);
  if(i<=0)return stops[i===0?0:stops.length-1].slice(1);
  const a=stops[i-1],b=stops[i],t=(rate-a[0])/(b[0]-a[0]);
  return a.slice(1).map((v,k)=>Math.round(v+(b[k+1]-v)*t));
}
export function precipRamp(){
  const colors=new Uint8Array(256*2*4);
  for(let i=0;i<256;i++){
    const rate=maxRate*(i/255)**2;
    colors.set(precipColor(rate),i*4);
    colors.set(precipColor(rate,true),1024+i*4);
  }
  return colors;
}
