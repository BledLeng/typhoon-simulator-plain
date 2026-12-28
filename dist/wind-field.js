// East/north components in km/h. Copy only the chosen product. In
// particular the worker never detaches a simulation or WASM buffer.
const ramp=t=>t<=0?0:t>=1?1:t*t*(3-2*t);
const stops=[
  [0,29,53,87],[7,41,84,137],[16,32,138,176],[27,32,175,164],
  [40,110,194,117],[55,234,206,91],[75,245,144,65],[100,219,73,72],
  [140,172,56,111],[200,109,55,146],[275,192,132,221],[360,250,238,250]
];
export function windColor(kmh){
  let i=1;
  while(i<stops.length-1 && kmh>stops[i][0])i++;
  const a=stops[i-1],b=stops[i],t=Math.min(1,(kmh-a[0])/(b[0]-a[0]));
  return [1,2,3].map(k=>Math.round(a[k]+(b[k]-a[k])*t));
}
const colors=Array.from({length:721},(_,i)=>windColor(i*.5));
function vectors(f,systems,refresh){
  let flow=f;
  if(refresh||!f.hasTransportWind){
    if(!systems.length)flow=f.envFields;
    else {
      // Paused edits have no transport step. Diagnose without changing
      // prognostic arrays or the next trajectory by switching map layers.
      flow=Object.create(f);
      for(const k of ['u','v','dryMix','dryVapor','lift','sink','coreSupport','inflowAscent'])
        flow[k]=new Float32Array(f.n);
      flow.flowRows=flow.flowGeometry=null;
      flow.arcs=f.periodic?null:new Float32Array(f.n*4);
      flow.flow(systems);
    }
  }
  const uv=new Int16Array(f.n*2);
  for(let i=0;i<f.n;i++){
    uv[2*i]=Math.round(flow.u[i]*10);
    uv[2*i+1]=Math.round(flow.v[i]*10);
  }
  return {uv,width:f.width,height:f.height};
}
export function windField(field,patches,systems=[],refresh=false){
  const base=vectors(field,systems,refresh),span=field.bottom-field.top,nests=[];
  for(const f of patches?.values()||[]){
    const weight=f.detailWeight??1;
    if(weight<=0)continue;
    const {east,west}=f.bounds;
    nests.push({...vectors(f,systems,refresh),weight,box:[
      (east+west)/720+.5,((f.top+f.bottom)*.5-field.top)/span,
      (east-west)/360,(f.bottom-f.top)/span
    ]});
  }
  return {...base,top:field.top,span,nests};
}
function read(m,u,v,out,weight){
  const w=m.width,h=m.height;
  const x=(u-Math.floor(u))*w-.5,y=Math.max(0,Math.min(h-1,v*h-.5));
  const ix=Math.floor(x),iy=Math.floor(y),a=x-ix,b=y-iy;
  const i=2*(iy*w+(ix+w)%w),j=2*(iy*w+(ix+1)%w),d=iy<h-1?2*w:0;
  const f=m.uv;
  for(let k=0;k<2;k++){
    const p=f[i+k]+a*(f[j+k]-f[i+k]),q=f[i+d+k]+a*(f[j+d+k]-f[i+d+k]);
    out[k]+=((p+b*(q-p))*.1-out[k])*weight;
  }
}
function feather(r2){return 1-ramp((r2-.092)/.148)}
export function sampleWind(m,u,v,out=[0,0]){
  out[0]=out[1]=0;
  read(m,u,v,out,1);
  for(const g of m.nests){
    const [cx,cy,w,h]=g.box;
    const dx=(u-cx-Math.round(u-cx))/w,dy=(v-cy)/h;
    const weight=g.weight*feather(dx*dx+dy*dy);
    if(weight>0)read(g,dx+.5,dy+.5,out,weight);
  }
  return out;
}
export function windPixels(m){
  const n=m.width*m.height,rgba=new Uint8ClampedArray(n*4);
  for(let i=0;i<n;i++){
    const u=m.uv[2*i],v=m.uv[2*i+1];
    const color=colors[Math.min(720,Math.round(Math.sqrt(u*u+v*v)*.2))];
    const k=i*4;
    rgba[k]=color[0];rgba[k+1]=color[1];rgba[k+2]=color[2];
    if(m.box){
      const dx=(i%m.width+.5)/m.width-.5,dy=(Math.floor(i/m.width)+.5)/m.height-.5;
      rgba[k+3]=255*m.weight*feather(dx*dx+dy*dy);
    }else rgba[k+3]=210;
  }
  return rgba;
}
export function windBearing(u,v){
  return (Math.round(Math.atan2(-u,-v)*180/Math.PI)+360)%360;
}
