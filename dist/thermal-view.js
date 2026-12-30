import {MAX_NESTS} from './cloud-steps.js';
import {enhancementTexture} from './satellite-scales.js?v=ott-magenta-48';
import {cloudThermodynamicsGLSL} from './cloud-thermodynamics.js?v=cold-towers-52';
import {parcelGLSL,uploadParcels} from './cloud-parcels.js';
import {innerGLSL,InnerAtlas} from './inner-columns.js';
import {motionGLSL,ExposureAtlas} from './cloud-motion.js';

// A live world and a cropped .tmod observation carry the same split 16-bit
// brightness temperatures. Reconstruct the scalar FIRST. Blending the final
// colours of the OTT / BD classes invents colours that aren't on the scale.
const vertex=`#version 300 es
out vec2 screen;
void main(){
  vec2 v=vec2((gl_VertexID<<1)&2,gl_VertexID&2);
  gl_Position=vec4(v*2.-1.,0.,1.);screen=vec2(v.x,1.-v.y);
}`;
const fragment=`#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 screen;
out vec4 result;
uniform sampler2D previous,current,lut;
uniform sampler2D small0,small1;
uniform sampler2D grain;
uniform vec4 scene0,scene1;
uniform float hour;
uniform vec2 rotation[${2*MAX_NESTS}];
uniform vec4 grid[${2*MAX_NESTS}],profile[${2*MAX_NESTS}],air[${2*MAX_NESTS}];
uniform vec2 motion[${2*MAX_NESTS}];
uniform float periodic;
uniform vec4 src0,src1;
uniform float phase;
${cloudThermodynamicsGLSL}
${parcelGLSL}
${innerGLSL}
${motionGLSL}
float level(vec2 bytes){return dot(bytes,vec2(256.,1.)/257.);}
// Shape-preserving Hermite: zero slope across extrema, bounded harmonic
// slopes elsewhere. No colder or warmer than the two bracketing readings.
vec2 slopes(vec2 a,vec2 b){
  return 2.*max(vec2(0.),a*b)*sign(b)/max(vec2(1.e-12),abs(a+b));
}
float cubic(vec4 z,float f){
  vec3 d=z.yzw-z.xyz;
  vec2 m=slopes(d.xy,d.yz);
  return mix(z.y,z.z,f*f*(3.-2.*f))+f*(1.-f)*dot(m,vec2(1.-f,-f));
}
float base(sampler2D s,vec2 xy){
  vec2 sz=vec2(textureSize(s,0));
  if(abs(dFdx(xy.x))>1.)return level(texture(s,xy/sz).rg);
  vec2 ij=floor(xy-.5)+.5,f=xy-ij;
  vec4 z;
  for(int y=0;y<4;y++){
    vec4 row;
    for(int x=0;x<4;x++)row[x]=level(texture(s,(ij+vec2(x-1,y-1))/sz).rg);
    z[y]=cubic(row,f.x);
  }
  return cubic(z,f.y);
}
float radiance(float x){return 1./(exp(1396.87/(173.15+160.*x))-1.);}
float brightness(float r){return (1396.87/log(1.+1./r)-173.15)/160.;}
vec4 column(sampler2D tex,vec2 ij){
  vec2 cell=floor(ij-.5)+.5,t=ij-cell,o=1.-t;
  vec2 a=o*o*o/6.,d=t*t*t/6.;
  vec2 m=a+2./3.-t*t*(1.-.5*t),n=1.-m;
  vec2 size=vec2(textureSize(tex,0));
  vec2 lo=(cell-a/m)/size,hi=(cell+1.+d/n)/size;
  return mix(mix(texture(tex,lo),texture(tex,vec2(hi.x,lo.y)),n.x),
             mix(texture(tex,vec2(lo.x,hi.y)),texture(tex,hi),n.x),n.y);
}
// Each RGBA texel in the last 16 rows per mesh holds four adjacent ice samples.
// These are square-root encoded like the visible columns, not temperatures.
float frozenAt(sampler2D field,ivec2 pos,int n){
  return texelFetch(field,ivec2(pos.x/4+16*(pos.y%4),64*NESTS+16*n+pos.y/4),0)[pos.x%4];
}
float iceMass(sampler2D field,vec2 ij,int n){
  ivec2 p=ivec2(ij-.5);
  vec2 t=fract(ij-.5);
  float a=mix(frozenAt(field,p,n),frozenAt(field,p+ivec2(1,0),n),t.x);
  float b=mix(frozenAt(field,p+ivec2(0,1),n),frozenAt(field,p+ivec2(1,1),n),t.x);
  float root=1.5*mix(a,b,t.y);
  return root*root;
}
float reconstruct(sampler2D s,sampler2D fine,vec4 box,int offset,vec2 shift){
  vec2 xy=box.xy+(screen+shift)*box.zw;
  float width=float(textureSize(s,0).x);
  // A world-space crossfade smears a fast, compact eye into two warm spots.
  // Trace the footprint back to its own endpoint, tapered into the canopy.
  // Archived tiles already follow the storm, so never move them twice.
  if(periodic>.5&&phase>0.&&phase<1.){
    vec2 displacement=vec2(0.);
    float best=0.;
    for(int n=0;n<NESTS;n++){
      int j=n+offset;
      if(profile[j].w<=0.)continue;
      vec2 d=xy-grid[j].xy-motion[j];
      d.x-=width*round(d.x/width);
      float q=length(d*grid[j].zw)*profile[j].z;
      float weight=(1.-smoothstep(1.5,4.4,q))*smoothstep(.03,.40,profile[j].w);
      if(weight>best){displacement=weight*motion[j];best=weight;}
    }
    xy-=displacement;
  }
  float coarse=base(s,xy);
  for(int n=0;n<NESTS;n++){
    int j=n+offset;
    vec4 g=grid[j],p=profile[j],a=air[j];
    if(p.w<=0.)continue;
    vec2 delta=xy-g.xy;
    delta.x-=width*round(delta.x/width)*periodic;
    vec2 d=delta*g.zw;
    float q=length(d)*p.z;
    if(q>5.75)continue;
    vec2 relative=d*p.z*rotation[j].y;
    if(periodic>.5&&phase>0.&&phase<1.){
      float spin=rotation[j].x/max(1.,rotation[j].y);
      float omega=columnSpin(spin,q);
      // Limit the departure tangent where each scan becomes authoritative.
      // The resolved optical envelope is not a rigid tracer. Keep the true
      // sample times, parcel rotation and translation on the linear clock.
      float swept=mix(phase,smoothstep(0.,1.,phase),.5);
      d=turn(.5*(swept-(j<NESTS?0.:1.))*omega)*d;
    }
    vec2 ij=p.xy+d;
    float edge=max(abs(ij.x-32.),abs(ij.y-32.));
    if(edge>=29.)continue;
    vec4 measured=column(fine,ij+vec2(0.,64.*float(n)));
    measured.rb=movingColumn(j,relative,q,measured.rb);
    float weight=resolveInner(j,q);
    if(weight>0.)measured.rgb=mix(measured.rgb,innerSample(j,d*p.z),weight);
    float water=pow(measured.r*255./79.,2.),low=pow(measured.g*255./450.,2.);
    float top=cloudTopTemperature(water,measured.b,a.x,measured.a*127.5-70.,a.y);
    float lowTop=a.y-6.2*(.45+.95*low/(low+.08));
    float sea=radiance((a.y+100.)/160.),shallow=radiance((lowTop+100.)/160.);
    float nested=mix(radiance((top+100.)/160.),mix(shallow,sea,exp(-2.8*low)),exp(-2.8*water));
    float resolve=p.w*(1.-smoothstep(19.,29.,edge))*(1.-smoothstep(2.2,5.75,q));
    // The large-scale canopy contains the overlying detrained ice. Do not
    // erase it in a marginally organized or newly formed inner circulation.
    float roof=smoothstep(.14,.95,water)*smoothstep(.14,.64,measured.b);
    float parent=radiance(coarse);
    if(a.w>0.){
      float ice=iceMass(fine,ij,n);
      float veil=min(a.y,-54.+22.*clamp((17.-a.x)/6.,0.,1.));
      // An elevated cirrus deck can obscure the sea or low cloud. An
      // overshooting cell has already risen above that deck, not below it.
      float upper=radiance((veil+100.)/160.);
      nested=mix(min(upper,nested),nested,exp(-1.65*ice));
    }else if(parent<nested)nested=mix(parent,nested,exp(-roof*a.z));
    coarse=brightness(mix(parent,nested,resolve));
  }
  return coarse;
}
vec3 circulation(vec4 box,int offset,float width){
  vec3 flow=vec3(0.);
  for(int n=0;n<NESTS;n++){
    int j=n+offset;
    vec2 vel=rotation[j];
    if(profile[j].w<=0.||vel.y<=0.)continue;
    vec2 d=box.xy+screen*box.zw-grid[j].xy;
    d.x-=width*round(d.x/width)*periodic;
    vec2 r=d*grid[j].zw*(profile[j].z*vel.y);
    float len=length(r);
    float spin=parcelSpin(vel.x,vel.y,len)*(1.-smoothstep(390.,710.,len))*profile[j].w;
    if(abs(spin)>abs(flow.z))flow=vec3(r,spin);
  }
  return flow;
}
void main(){
  vec4 plane=mix(scene0,scene1,phase);
  vec2 pos=plane.xy+screen*plane.zw;
  float cs=1./cosh(pos.y);
  float km=abs(dFdx(pos.x))*6371.*cs;
  float resolved=step(.001,km)*(1.-smoothstep(4.,22.,km));
  vec4 parcel=vec4(0.);
  vec2 shift=vec2(0.);
  float core=0.;
  if(resolved>.001){
    vec3 orbit=mix(circulation(src0,0,float(textureSize(previous,0).x)),
                   circulation(src1,NESTS,float(textureSize(current,0).x)),phase);
    float attached=smoothstep(.004,.063,abs(orbit.z));
    core=smoothstep(.055,.8,abs(orbit.z));
    vec4 ambient=parcelsAt(pos*6371.,vec2(0.),0.,hour);
    vec4 local=parcelsAt(orbit.xy,vec2(0.),orbit.z,hour);
    parcel=mix(ambient,local,attached);
    float spread=mix(28.,1.1,core);
    shift=spread*resolved*(parcel.xy+.11*parcel.zw)/(6371.*cs*plane.zw);
  }
  float x;
  if(phase<=0.)x=reconstruct(previous,small0,src0,0,shift);
  else if(phase>=1.)x=reconstruct(current,small1,src1,NESTS,shift);
  else{
    float a=radiance(reconstruct(previous,small0,src0,0,shift)),b=radiance(reconstruct(current,small1,src1,NESTS,shift));
    x=brightness(mix(a,b,phase));
  }
  // Cloud-top heterogeneity is smallest under the cold point, larger
  // at broken margins. Apply in thermal units, not in palette colours.
  float tb=160.*x-100.;
  float cloud=1.-smoothstep(2.,25.,tb);
  float depth=mix(2.6,22.,smoothstep(-80.,-34.,tb));
  float height=.66*parcel.z+.74*parcel.w+.27*parcel.x;
  x-=height*depth*cloud*resolved/160.;
  // A detector footprint covers a narrow interval of a class boundary.
  // Integrate just that subpixel span, without smudging whole colour bands.
  float stepT=clamp(.29*fwidth(x),0.,.004);
  vec2 q=vec2((x*1023.+.5)/1024.,.5),d=vec2(stepT,0.);
  result=.5*texture(lut,q)+.25*(texture(lut,q+d)+texture(lut,q-d));
}`;

export class ThermalView{
  constructor(world=false){
    const canvas=this.canvas=document.createElement('canvas');
    const g=this.g=canvas.getContext('webgl2',{antialias:false,alpha:false,depth:false,stencil:false});
    if(!g)throw Error('No WebGL2 thermal reconstruction');
    const p=g.createProgram();
    for(const [type,source] of [[g.VERTEX_SHADER,vertex],[g.FRAGMENT_SHADER,fragment]]){
      const s=g.createShader(type);
      g.shaderSource(s,source);g.compileShader(s);
      if(!g.getShaderParameter(s,g.COMPILE_STATUS))throw Error(g.getShaderInfoLog(s));
      g.attachShader(p,s);g.deleteShader(s);
    }
    g.linkProgram(p);
    if(!g.getProgramParameter(p,g.LINK_STATUS))throw Error(g.getProgramInfoLog(p));
    g.useProgram(p);
    this.u={};
    for(const key of ['src0','src1','phase','scene0','scene1','hour','rotation'])this.u[key]=g.getUniformLocation(p,key);
    this.rotation=new Float32Array(4*MAX_NESTS);
    this.sources=[];
    if(world){this.motion=new Float32Array(4*MAX_NESTS);this.u.motion=g.getUniformLocation(p,'motion')}
    g.uniform1f(g.getUniformLocation(p,'periodic'),Number(world));
    for(const key of ['grid','profile','air']){
      this.u[key]=g.getUniformLocation(p,key);this[key]=new Float32Array(8*MAX_NESTS);
    }
    this.textures=['previous','current','lut','small0','small1'].map((key,i)=>{
      const tex=g.createTexture();
      g.activeTexture(g.TEXTURE0+i);g.bindTexture(g.TEXTURE_2D,tex);
      g.uniform1i(g.getUniformLocation(p,key),i);
      if(i>=3)g.texStorage2D(g.TEXTURE_2D,1,g.RGBA8,64,80*MAX_NESTS);
      g.texParameteri(g.TEXTURE_2D,g.TEXTURE_WRAP_S,world&&i<2?g.REPEAT:g.CLAMP_TO_EDGE);
      g.texParameteri(g.TEXTURE_2D,g.TEXTURE_WRAP_T,g.CLAMP_TO_EDGE);
      for(const k of [g.TEXTURE_MIN_FILTER,g.TEXTURE_MAG_FILTER])g.texParameteri(g.TEXTURE_2D,k,g.LINEAR);
      return tex;
    });
    this.parcels=g.createTexture();
    this.inner=new InnerAtlas(g,p,6);
    this.steps=new ExposureAtlas(g,p);
    g.uniform1i(g.getUniformLocation(p,'grain'),5);
    g.pixelStorei(g.UNPACK_ALIGNMENT,1);g.disable(g.DITHER);
  }
  upload(slot,source,profiles){
    const g=this.g;
    g.activeTexture(g.TEXTURE0+slot);g.bindTexture(g.TEXTURE_2D,this.textures[slot]);
    if(this.sources[slot]===source)return;
    this.inner.upload(g,slot,profiles);
    g.activeTexture(g.TEXTURE0+slot);
    if(source.samples){
      const data=new Uint8Array(2*source.samples.length);
      for(let i=0;i<source.samples.length;i++){
        data[i*2]=source.samples[i]>>>8;data[i*2+1]=source.samples[i]&255;
      }
      g.texImage2D(g.TEXTURE_2D,0,g.RG8,source.width,source.height,0,g.RG,g.UNSIGNED_BYTE,data);
    }else g.texImage2D(g.TEXTURE_2D,0,g.RGBA,g.RGBA,g.UNSIGNED_BYTE,source);
    const start=4*MAX_NESTS*slot;
    this.profile.fill(0,start,start+4*MAX_NESTS);
    this.rotation.fill(0,start/2,start/2+2*MAX_NESTS);
    g.activeTexture(g.TEXTURE3+slot);
    for(let i=0;i<Math.min(MAX_NESTS,profiles?.length||0);i++){
      const p=profiles[i],j=start+i*4;
      if(p.data?.length!==64*64*4||!Number.isFinite(p.sea))continue;
      // A cloud-filled eye still has resolved, often very cold, columns.
      // Use their optical depth, never a visible-eye flag, to open a hole.
      this.grid.set([p.x,p.y,p.dx,p.dy],j);
      this.profile.set([p.px,p.py,p.scale,p.weight],j);
      const ice=p.ice?.byteLength===64*64;
      this.air.set([p.trop,p.sea,p.iceDepth||0,+ice],j);
      this.rotation.set([p.wind||0,p.rm||0],j/2);
      g.texSubImage2D(g.TEXTURE_2D,0,0,i*64,64,64,g.RGBA,g.UNSIGNED_BYTE,p.data);
      if(ice)g.texSubImage2D(g.TEXTURE_2D,0,0,64*MAX_NESTS+16*i,64,16,g.RGBA,g.UNSIGNED_BYTE,p.ice);
    }
    this.sources[slot]=source;
  }
  draw(ctx,layer,a,b,t,rect,width,height,dpr=1,attachments,exposures){
    const {g,canvas,u}=this;
    if(g.isContextLost())throw Error('Thermal context lost');
    if(this.sources[1]===a&&this.sources[0]!==a){
      this.sources.reverse();
      this.inner.shift();
      for(const n of [0,3])[this.textures[n],this.textures[n+1]]=[this.textures[n+1],this.textures[n]];
      for(const data of [this.grid,this.profile,this.air])data.copyWithin(0,4*MAX_NESTS);
      this.rotation.copyWithin(0,2*MAX_NESTS);
      this.sources[1]=null;
    }
    for(let i=3;i<5;i++){g.activeTexture(g.TEXTURE0+i);g.bindTexture(g.TEXTURE_2D,this.textures[i])}
    const prior=attachments?.get(a)??a.profiles,next=attachments?.get(b)??b.profiles;
    this.upload(0,a,prior);this.upload(1,b,next);
    this.inner.bind(g);
    this.steps.bind(g,exposures,prior,next,a.width);
    const sa=prior?.scene??a.scene,sb=next?.scene??b.scene;
    const seed=sb?.seed??sa?.seed??0;
    g.activeTexture(g.TEXTURE5);g.bindTexture(g.TEXTURE_2D,this.parcels);
    if(this.seed!==seed){uploadParcels(g,seed);this.seed=seed}
    const scene=(info,src)=>{
      if(!info)return [0,0,0,0];
      const v=rect(src),[ox,oy]=info.origin,[dx,dy]=info.step;
      return [ox+dx*v[0],oy+dy*v[1],dx*v[2],dy*v[3]];
    };
    g.uniform4fv(u.scene0,scene(sa,a));g.uniform4fv(u.scene1,scene(sb,b));
    g.uniform1f(u.hour,(sa?.hour??0)*(1-t)+(sb?.hour??0)*t);
    g.uniform2fv(u.rotation,this.rotation);
    if(this.motion&&t>0&&t<1){
      const m=this.motion;m.fill(0);
      for(let i=0;i<Math.min(MAX_NESTS,prior?.length||0);i++){
        const p=prior[i],j=next?.findIndex(q=>q.id===p.id)??-1;
        if(j<0||j>=MAX_NESTS)continue;
        const q=next[j],x=q.x-p.x,dx=x-a.width*Math.round(x/a.width),dy=q.y-p.y;
        m[i*2]=t*dx;m[i*2+1]=t*dy;
        m[2*(MAX_NESTS+j)]=(t-1)*dx;m[2*(MAX_NESTS+j)+1]=(t-1)*dy;
      }
      g.uniform2fv(u.motion,m);
    }
    for(const key of ['grid','profile','air'])g.uniform4fv(u[key],this[key]);
    if(this.layer!==layer){
      g.activeTexture(g.TEXTURE2);
      g.texImage2D(g.TEXTURE_2D,0,g.RGBA,1024,1,0,g.RGBA,g.UNSIGNED_BYTE,enhancementTexture(layer));
      this.layer=layer;
    }
    const ratio=Math.min(dpr,Math.sqrt(3000000/(width*height)));
    const w=Math.round(width*ratio),h=Math.round(height*ratio);
    if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h}
    g.viewport(0,0,w,h);
    g.uniform4fv(u.src0,rect(a));g.uniform4fv(u.src1,rect(b));g.uniform1f(u.phase,t);
    g.drawArrays(g.TRIANGLES,0,3);
    ctx.drawImage(canvas,0,0,width,height);
  }
  dispose(){this.sources=[];this.g.getExtension('WEBGL_lose_context')?.loseContext()}
}
