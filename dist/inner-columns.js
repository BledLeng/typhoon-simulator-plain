import {MAX_NESTS} from './cloud-steps.js';
// Storm-relative subcolumns of the innermost moving nest. Coordinates are in
// km, x east, y south. Only advance on a solver tick, never on camera changes.
// The small solution redistributes the nest's condensate, not a second heat
// or water source for the storm. Each sensor samples the same two decks.
const SIDE=64, N=SIDE*SIDE, MID=(SIDE-1)*.5;
const sat=x=>Math.min(1,Math.max(0,x));
function read(a,x,y){
  const ix=x|0,iy=y|0,i=ix+iy*SIDE,u=x-ix,v=y-iy;
  return (a[i]+u*(a[i+1]-a[i]))*(1-v)+(a[i+SIDE]+u*(a[i+SIDE+1]-a[i+SIDE]))*v;
}
function layer(){
  return {water:new Float32Array(N),low:new Float32Array(N),top:new Float32Array(N),
    cell:0};
}
export function advanceInnerColumns(f,s,rm,h){
  if(!(h>0))return;
  if(s.kind!=='disturbance'||!(rm>0)||!(s.eye>.045||s.wind>=50)){
    f.inner=null;return;
  }
  const at=f.point(s.lon,s.lat);
  const row=Math.min(f.height-1,Math.max(0,Math.round(at.y)));
  const cell=rm/24,dx=cell/f.kmx[row],dy=cell/f.kmy[row];
  const before=f.inner, next=f.innerNext??layer(),{water,low,top}=next;
  const oldKm=before?.cell||cell;
  const spin=Math.sign(s.lat)*s.wind*3.6/rm;
  const carry=before?Math.exp(-h/.76):0;
  const mix=before?Math.exp(-h/1.2):0;
  const shearX=f.sample(f.envFields.upperU,at.x,at.y);
  const shearY=-f.sample(f.envFields.upperV,at.x,at.y);
  const originX=s.lon*.7,originY=s.lat*.7;
  let highTotal=0,lowTotal=0,hi=0,lo=0;
  for(let j=0,i=0;j<SIDE;j++)for(let k=0;k<SIDE;k++,i++){
    const x=k-MID,y=j-MID;
    const px=at.x+dx*x,py=at.y+dy*y;
    const q2=(x*x+y*y)/(24*24);
    const background=f.sample(f.water,px,py);
    const shallow=f.sample(f.eyeWater,px,py);
    const active=f.sample(f.convection,px,py);
    const height=Math.max(f.sample(f.outflowTop,px,py),active/(.045+active));
    let a=background,b=shallow,c=height;
    if(before&&q2<1.7){
      // Backtrace along curved trajectories. At the top, the wind turns
      // more slowly and the upper flow carries moisture across the opening.
      const angle=spin*h/(1+.68*q2),scale=cell/oldKm;
      let co=Math.cos(.44*angle)*scale,si=Math.sin(.44*angle)*scale;
      let sx=MID+co*x-si*y-shearX*h/oldKm,sy=MID+si*x+co*y-shearY*h/oldKm;
      if(sx>=0&&sy>=0&&sx<SIDE-1&&sy<SIDE-1){
        const follow=carry*sat(2.1-1.3*q2);
        a+=(read(before.water,sx,sy)-a)*follow;
        c+=(read(before.top,sx,sy)-c)*follow;
      }
      co=Math.cos(.71*angle)*scale;si=Math.sin(.71*angle)*scale;
      sx=MID+co*x-si*y;sy=MID+si*x+co*y;
      if(sx>=0&&sy>=0&&sx<SIDE-1&&sy<SIDE-1)
        b+=(read(before.low,sx,sy)-b)*mix*sat(1.85-q2);
    }
    // Within a saturated cell, a small change of inversion height strongly
    // changes the liquid water path. Structure follows parcels and shear.
    const noise=f.forcingNoise(originX+x*cell*.126+f.time*.095,originY+y*cell*.126);
    const lift=(noise-.5)*2;
    const feed=.35+.65*sat(active/.11);
    highTotal+=background;lowTotal+=shallow;
    water[i]=a*(1+.55*(1-carry)*lift*feed);
    low[i]=b*Math.exp((1-mix)*lift*1.54);
    top[i]=sat(c+.11*lift*feed*(1-carry));
    hi+=water[i];lo+=low[i];
  }
  // Normalize column integrals after the remap, separately above and
  // below the inversion. No water on the parent means no optical residue.
  const w=hi>0?highTotal/hi:0,l=lo>0?lowTotal/lo:0;
  for(let i=0;i<N;i++){water[i]*=w;low[i]*=l}
  next.cell=cell;next.observed=null;f.inner=next;f.innerNext=before;
}
export function observeInner(f){
  const a=f.inner;
  if(!a)return;
  if(a.observed)return a.observed;
  const out=new Uint8ClampedArray(4*N);
  for(let i=0,k=0;i<N;i++,k+=4){
    out[k]=79*Math.sqrt(a.water[i]);
    out[k+1]=450*Math.sqrt(a.low[i]);
    out[k+2]=255*a.top[i];
    out[k+3]=255;
  }
  return a.observed=out;
}

// Two time endpoints, each with up to four independent storm grids. Keep
// this small texture separate so old .tmod observations need no repacking.
export class InnerAtlas{
  constructor(g,program,first){
    this.first=first;
    this.u=g.getUniformLocation(program,'observed');
    this.enabled=new Float32Array(2*MAX_NESTS);
    this.t=[0,1].map(i=>{
      g.uniform1i(g.getUniformLocation(program,'inner'+i),first+i);
      const tex=g.createTexture();
      g.activeTexture(g.TEXTURE0+first+i);g.bindTexture(g.TEXTURE_2D,tex);
      g.texStorage2D(g.TEXTURE_2D,1,g.RGBA8,SIDE,SIDE*MAX_NESTS);
      for(const k of [g.TEXTURE_MIN_FILTER,g.TEXTURE_MAG_FILTER])g.texParameteri(g.TEXTURE_2D,k,g.LINEAR);
      for(const k of [g.TEXTURE_WRAP_S,g.TEXTURE_WRAP_T])g.texParameteri(g.TEXTURE_2D,k,g.CLAMP_TO_EDGE);
      return tex;
    });
  }
  shift(){this.t.reverse();this.enabled.copyWithin(0,MAX_NESTS)}
  upload(g,slot,meshes){
    g.activeTexture(g.TEXTURE0+this.first+slot);g.bindTexture(g.TEXTURE_2D,this.t[slot]);
    for(let i=0;i<MAX_NESTS;i++){
      const data=meshes?.[i]?.inner;
      const present=data?.byteLength===4*N;
      this.enabled[MAX_NESTS*slot+i]=Number(present);
      if(present)g.texSubImage2D(g.TEXTURE_2D,0,0,i*SIDE,SIDE,SIDE,g.RGBA,g.UNSIGNED_BYTE,data);
    }
  }
  bind(g){
    for(let i=0;i<2;i++){
      g.activeTexture(g.TEXTURE0+this.first+i);g.bindTexture(g.TEXTURE_2D,this.t[i]);
    }
    g.uniform1fv(this.u,this.enabled);
  }
}
export const innerGLSL=`
const int NESTS=${MAX_NESTS};
uniform sampler2D inner0,inner1;
uniform float observed[2*NESTS];
vec3 innerSample(int j,vec2 r){
  vec2 pos=clamp(32.+r*24.,vec2(.5),vec2(63.5));
  pos.y+=64.*float(j%NESTS);
  vec2 uv=pos/vec2(64.,64.*float(NESTS));
  if(j<NESTS)return textureLod(inner0,uv,0.).rgb;
  return textureLod(inner1,uv,0.).rgb;
}
float resolveInner(int j,float q){return observed[j]*(1.-smoothstep(.88,1.27,q));}
`;
