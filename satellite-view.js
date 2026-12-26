import {solarPosition} from './day-night.js?v=global-39';
import {random} from './simulation.js?v=eye-42';
import {project} from './map-math.js';
import {studioLightGLSL} from './cloud-shadow.js?v=cloud-material-49';

const north=project(0,85).y;
// Transferred ImageBitmaps can ignore UNPACK_PREMULTIPLY_ALPHA_WEBGL.
// Measure a known translucent texel once, not a frame of the simulation.
function straightBitmapUpload(g){
  if(typeof OffscreenCanvas==='undefined')return false;
  const c=new OffscreenCanvas(1,1),ctx=c.getContext('2d');
  if(!ctx||!c.transferToImageBitmap)return false;
  ctx.fillStyle='rgba(255,255,255,.25)';ctx.fillRect(0,0,1,1);
  const bitmap=c.transferToImageBitmap(),tex=g.createTexture(),fb=g.createFramebuffer();
  try{
    g.bindTexture(g.TEXTURE_2D,tex);
    g.pixelStorei(g.UNPACK_PREMULTIPLY_ALPHA_WEBGL,true);
    g.texImage2D(g.TEXTURE_2D,0,g.RGBA,g.RGBA,g.UNSIGNED_BYTE,bitmap);
    g.bindFramebuffer(g.FRAMEBUFFER,fb);
    g.framebufferTexture2D(g.FRAMEBUFFER,g.COLOR_ATTACHMENT0,g.TEXTURE_2D,tex,0);
    const pixel=new Uint8Array(4);
    g.readPixels(0,0,1,1,g.RGBA,g.UNSIGNED_BYTE,pixel);
    return pixel[0]>pixel[3]+1;
  }finally{
    g.bindFramebuffer(g.FRAMEBUFFER,null);g.deleteFramebuffer(fb);
    g.deleteTexture(tex);bitmap.close();
  }
}
const vertex=`#version 300 es
out vec2 screen;
void main(){
  vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);
  screen=vec2(p.x,1.-p.y);
  gl_Position=vec4(2.*p-1.,0.,1.);
}`;
const fragment=`#version 300 es
precision highp float;
in vec2 screen;
layout(location=0) out vec4 result;
layout(location=1) out vec4 columnData;
uniform sampler2D sky0,sky1,aux0,aux1,grain;
uniform vec2 straightAlpha;
uniform vec4 plane,core[6],grid[6],state[6];
uniform vec2 drift[6];
uniform vec3 sun;
uniform float time,dt,phase,scale,top,diurnal;
const float tau=6.28318530718;
vec2 uv(vec2 p){return vec2(.5+p.x/tau,.5-.5*p.y/top);}
vec2 delta(vec2 p,vec2 centre){return vec2(mod(p.x-centre.x+3.14159265,tau)-3.14159265,p.y-centre.y);}
#ifdef LOCAL_FOOTPRINT
uniform vec4 origin[2],sampleCell[2];
uniform vec2 stepCell[2];
#endif
vec4 readSky(sampler2D sky,vec2 p,int i){
#ifdef LOCAL_FOOTPRINT
  vec2 q=origin[i].zw+delta(p,origin[i].xy)*sampleCell[i].xy;
  vec2 ga=texture(sky,q/vec2(textureSize(sky,0))).rg;
  vec3 tint=vec3(-.012,0.,.012)*ga.y;
  return vec4(clamp(ga.xxx+tint,vec3(0.),ga.yyy),ga.y);
#else
  vec4 cloud=texture(sky,uv(p));
  cloud.rgb*=mix(1.,cloud.a,straightAlpha[i]);
  return vec4(min(cloud.rgb,vec3(cloud.a)),cloud.a);
#endif
}
vec4 readAir(sampler2D columns,vec2 p,int i){
  vec2 sz=vec2(textureSize(columns,0));
#ifdef LOCAL_FOOTPRINT
  return texture(columns,(sampleCell[i].zw+delta(p,origin[i].xy)*stepCell[i])/sz);
#else
  return texture(columns,uv(p)*vec2(1.,1.-160./sz.y));
#endif
}
mat2 turn(float a){float c=cos(a),s=sin(a);return mat2(c,s,-s,c);}
float field(vec2 km,float cell){
  float n=max(1.,floor(6371.*tau/(512.*cell)+.5));
  vec2 coord=km*vec2(n/(6371.*tau),1./(512.*cell));
  vec2 q=coord*512.-.5,f=fract(q);
  vec2 cubic=(floor(q)+f*f*(3.-2.*f)+.5)/512.;
  return textureGrad(grain,cubic,dFdx(coord),dFdy(coord)).r-.5;
}
// Four overlapping parcel scales. Metric coordinates and a fixed seed keep
// features tied to the same air mass during camera pan and zoom.
vec3 parcels(vec2 p,vec2 wind,vec3 orbit,float age,float detail){
  // Curve trajectories in the local moving frame; never integrate a
  // tangential velocity along a straight line across the eye.
  vec2 adv=p-age*wind+(turn(orbit.z*age)*orbit.xy-orbit.xy);
  vec2 warp=vec2(field(adv,48.),field(adv+127.,56.));
  vec2 k=adv+warp*26.;
  // Interleave oblique and geographic cells. Integer basis vectors keep
  // the longitude seam periodic and avoid axis-aligned shelves.
  vec2 oblique=vec2(k.x+k.y,k.y-k.x);
  float mid=field(oblique,76.)+.62*field(k,26.);
  float small=field(k,6.)+.54*field(k,2.9)*detail;
  vec2 strand=k-.36*wind*age;
  float ice=field(strand,31.)+.43*field(oblique,20.);
  return vec3(mid,small,ice);
}
// Cubic reconstruction of the four solved channels. Four paired linear
// taps, positive weights; no rectangular facets or negative water at a rim.
vec4 innerColumn(sampler2D tex,vec2 ij){
  vec2 cell=floor(ij-.5)+.5,t=ij-cell,o=1.-t;
  vec2 a=o*o*o/6.,d=t*t*t/6.;
  vec2 b=vec2(2./3.)-t*t*(1.-.5*t),c=vec2(2./3.)-o*o*(1.-.5*o);
  vec2 m=a+b,n=c+d;
  vec2 sz=vec2(textureSize(tex,0));
  vec2 lo=(cell-a/m)/sz,hi=(cell+1.+d/n)/sz;
  return mix(mix(texture(tex,lo),texture(tex,vec2(hi.x,lo.y)),n.x),
             mix(texture(tex,vec2(lo.x,hi.y)),texture(tex,hi),n.x),n.y);
}
// Read a solved endpoint along a short curved air-parcel trajectory. The
// interior rotates faster than the rainbands. Both ends meet at model time.
vec4 sampleSky(sampler2D sky,sampler2D columns,int offset,vec2 p,float age,out vec4 env,out vec4 wall,out vec3 flow,out float relief,out float fidelity){
  env=readAir(columns,p,offset/3);
  vec2 point=p;
  wall=vec4(0.);
  flow=vec3(0.);
  relief=0.;
  fidelity=0.;
  for(int n=0;n<3;n++){
    int j=offset+n;
    vec4 s=state[j];
    if(s.w<.001)continue;
    vec4 h=core[j],g=grid[j];
    vec2 r=delta(p,h.xy+age*drift[j])*h.z;
    float len=length(r),q=len/h.w;
    if(len>900.)continue;
    float speed=s.x*min(q,pow(max(1.,q),-.64));
    float omega=.44*speed/max(.5,len);
    float mask=(1.-smoothstep(1.65,5.5,q))*s.w;
    vec2 source=turn(age*omega)*r;
    point+=mask*((source-r)/h.z-age*drift[j]);
    vec2 ij=g.xy+source*g.zw;
    vec2 edge=abs(ij-vec2(s.z,float(textureSize(columns,0).y)-80.))/80.;
    float weight=s.w*(1.-smoothstep(.48,.93,max(edge.x,edge.y)));
    float rot=s.x*.235/(h.w*pow(1.+q*q,.81));
    float influence=(1.-smoothstep(380.,720.,len))*s.w;
    if(abs(rot*influence)>abs(flow.z))flow=vec3(r,rot*influence);
    if(weight<.001)continue;
    vec4 column=innerColumn(columns,ij);
    float cloud=pow(column.r*255./79.,2.);
    float low=pow(column.g*255./450.,2.);
    float shell=1.-exp(-2.8*cloud);
    float gap=1.-smoothstep(.018,.35,cloud);
    float inner=smoothstep(.08,.65,s.y)*gap*(1.-smoothstep(.85,1.62,q));
    // A 15 km global detector pixel can span both the eye and eyewall.
    // Where an open eye is actually resolved, reconstruct its radiance
    // from the finer columns before scattering and the shadow ray pass.
    fidelity=weight*smoothstep(.15,.45,s.y)*(1.-smoothstep(1.18,2.95,q));
    // Warm-core subsidence ventilates the high canopy. Actual low-level
    // condensate may remain below the inversion; no painted eye circle.
    wall=vec4(shell,1.-exp(-5.*low),inner,weight);
    wall.w*=max(smoothstep(.025,.4,cloud),sqrt(inner));
    relief=weight*(column.b*.48+cloud/(cloud+2.)*.52-.42*column.a);
  }
  return readSky(sky,point,offset/3);
}
void main(){
  vec2 p=plane.xy+screen*plane.zw;
  float cs=1./cosh(p.y);
  float light=diurnal==0.?1.:smoothstep(-.06,.16,cs*sun.z*cos(p.x-sun.x)-tanh(p.y)*sun.y);
  float resolved=1.-smoothstep(4.,22.,scale*cs);
  vec4 e0,e1,w0,w1;vec3 m0,m1;
  float z0,z1,k0,k1;
  vec4 a=sampleSky(sky0,aux0,0,p,dt*phase,e0,w0,m0,z0,k0);
  vec4 b=sampleSky(sky1,aux1,3,p,dt*(phase-1.),e1,w1,m1,z1,k1);
  float fidelity=mix(k0,k1,phase);
  vec4 src=mix(a,b,phase);
  if(light*resolved<.001){result=src;columnData=vec4(0.);return;}
  vec4 env=mix(e0,e1,phase),wall=mix(w0,w1,phase);
  vec3 motion=mix(m0,m1,phase);
  vec2 km=p*6371.;
  // Hand over moving parcels smoothly, never reseed per display frame.
  float age=mod(time,1.6),f=smoothstep(0.,1.6,age);
  float detail=1.-smoothstep(.9,4.,scale*cs);
  vec2 v=env.xy*255.-128.;
  vec2 wind=v*inversesqrt(1.+dot(v,v)/400.)*(1.-smoothstep(.01,.16,abs(motion.z)));
  vec3 tex=mix(parcels(km,wind,motion,age+1.6,detail),parcels(km,wind,motion,age,detail),f);
  tex*=inversesqrt(f*f+(1.-f)*(1.-f));
  float vent=wall.z*wall.w;
  // A cell rim follows the horizontal parcel displacement. This changes
  // where the boundary lies, not the contrast of individual bright pixels.
  float edge=resolved*(1.-smoothstep(.012,.24,abs(motion.z)));
  vec2 deltaKm=(tex.xz*vec2(34.,32.)+tex.zx*10.)*edge;
  vec2 rim=p+deltaKm/6371.;
  vec4 displaced=mix(readSky(sky0,rim,0),readSky(sky1,rim,1),phase);
  src=mix(src,displaced,.82*edge);
  float opacity=mix(src.a,wall.x,max(fidelity,wall.w*(.24+.76*sqrt(wall.z))));
  // Small parcels can break a translucent margin, never emboss a solid
  // anvil. Preserve the observer's cloud-top illumination and cast shadows.
  float margin=(1.-smoothstep(.36,.97,opacity))*(1.-vent);
  float optical=clamp(opacity+margin*opacity*(1.-opacity)*(1.43*tex.x+.84*tex.z),0.,1.);
  float cirrus=smoothstep(.42,.7,env.w)*(.082+.085*tex.z)*margin*smoothstep(.0,.12,opacity);
  optical+=cirrus*(1.-optical);
  float cumulus=smoothstep(.27,.71,tex.y+.54*tex.x)*env.z;
  float cells=smoothstep(-.39,.44,tex.y+.5*tex.z);
  float lower=clamp(.32*cumulus*margin+wall.y*wall.w*(.28+1.42*cells),0.,1.);
  vec3 color=mix(vec3(.84,.86,.9),src.rgb/max(.01,src.a),smoothstep(.015,.19,src.a));
  color=mix(color,vec3(.946,.958,.977),fidelity);
  float relief=mix(z0,z1,phase);
  // A coherent updraft lifts the anvil, rather than embossing every tiny
  // ice crystal. Retain a little fine relief on the steep inner slopes.
  float lift=smoothstep(.26,.74,relief)*optical;
  float turrets=lift*smoothstep(-.08,.58,tex.x+.34*tex.z+.16*tex.y);
  float z=relief-vent+.041*tex.y*wall.w+.13*turrets;
  vec2 lit=vec2(.79,.56);
  if(diurnal>.5)lit=vec2(sin(p.x-sun.x)*sun.z,tanh(p.y)*cos(p.x-sun.x)*sun.z+cs*sun.y);
  float slope=dot(vec2(dFdx(z),-dFdy(z)),lit)*12./max(.65,scale*cs);
  float depth=mix(.089,.035,smoothstep(.55,1.,opacity))*(tex.x+.38*tex.z);
  float brightness=.987+.047*(relief-.56*wall.w)-.18*vent+depth+.025*turrets;
  vec3 roof=clamp(color*brightness+.19*slope/(1.+abs(slope)),0.,1.)*optical;
  // Diffuse light scattered from a sunlit inner wall reaches even a clear
  // eye. Use the height gradient rather than a constant dark circular disc.
  float haze=vent*(.11+.29*smoothstep(-.7,.65,slope))*(1.-lower);
  vec3 base=(vec3(.76,.84,.93)*lower*(1.-.32*vent)+haze*vec3(.72,.81,.9))*(1.-optical);
  lower+=haze;
  result=mix(src,vec4(roof+base,optical+lower*(1.-optical)),resolved*light);
  // A shallow moving cell underneath the shield cannot punch a trench
  // through the overlying ice. Only a ventilated core lowers the canopy.
  float canopy=env.w*20.*(1.-vent);
  float topKm=max(canopy,(3.1+14.2*max(0.,relief))*wall.w);
  columnData=vec4(clamp((topKm+1.95*turrets+.9*tex.x+.48*tex.z)/20.,0.,1.),optical,lower,light*resolved);
}`;

// Illuminate the combined visible column, not individual storm sprites.
// The extra gutter includes casters just outside the current viewport.
const illumination=`#version 300 es
precision highp float;
in vec2 screen;
out vec4 color;
uniform sampler2D cloudColor,heights;
uniform float scale,diurnal,pad;
uniform vec3 sun;
uniform vec4 plane;
float heightAt(vec2 uv){
  vec2 h=texture(heights,uv).rg;
  return 20.*h.x*smoothstep(.065,.68,h.y);
}
void main(){
  vec2 size=vec2(textureSize(heights,0));
  vec2 uv=(gl_FragCoord.xy+pad)/size;
  vec4 col=texture(cloudColor,uv),here=texture(heights,uv);
  if(here.a<.005){color=col;return;}
  vec2 p=plane.xy+vec2(uv.x,1.-uv.y)*plane.zw;
  float cs=1./cosh(p.y),sl=-tanh(p.y);
  vec3 light=normalize(${studioLightGLSL});
  if(diurnal>.5){
    float ha=p.x-sun.x,cosH=cos(ha)*sun.z;
    light=vec3(-sin(ha)*sun.z,sl*cosH-cs*sun.y,sl*sun.y+cs*cosH);
  }
  float horizontal=length(light.xy);
  if(light.z<=0.||horizontal<.005){color=col;return;}
  vec2 ray=vec2(light.x,-light.y)/horizontal;
  float km=max(.1,scale*cs),slope=max(.085,light.z/horizontal);
  vec2 stepUV=ray/(size*km);
  // Cast through the high layer onto both lower condensate and terrain.
  // Vary the penumbra with travel distance. No offset outline at the rim.
  float receiver=20.*here.x;
  float land=0.,cloud=0.;
  float limit=min((pad-1.)*km,19./slope);
  for(int i=1;i<=9;i++){
    float t=float(i)/9.,d=limit*t*t;
    vec2 h=texture(heights,uv+d*stepUV).rg;
    float head=20.*h.x-d*slope;
    float soft=.72+.043*d;
    cloud=max(cloud,h.y*smoothstep(.15,soft+1.1,head-receiver));
    land=max(land,h.y*smoothstep(.1,soft+1.3,head-1.1*here.b));
  }
  // Convert vertical transmittance to the solar slant path once per ray.
  vec2 blocked=1.-pow(max(vec2(.001),1.-vec2(cloud,land)),vec2(1./max(.15,light.z)));
  cloud=blocked.x;land=blocked.y;
  float radius=min(max(2.*km,7.),pad*km*.48);
  float facing=(heightAt(uv-stepUV*radius)-heightAt(uv+stepUV*radius))/(2.*radius);
  float direct=here.a*smoothstep(.01,.24,light.z);
  float diffuse=horizontal*.17*facing/(.21+abs(facing));
  float shade=direct*smoothstep(.12,.79,here.y)*(.28*cloud-diffuse);
  col.rgb*=vec3(1.)-shade*vec3(1.,.91,.76);
  float shadow=direct*land*(1.-here.y);
  col.rgb*=1.-.29*shadow;
  // Premultiplied: the dark, translucent layer must also attenuate the
  // underlying map in a pixel containing NO visible cloud.
  float a=(1.-col.a)*.48*shadow;
  color=vec4(min(vec3(col.a),col.rgb)+vec3(.008,.020,.046)*a,col.a+a);
}`;

export class SatelliteView{
  constructor(seed,local=false){
    const canvas=this.canvas=document.createElement('canvas');
    const g=this.g=canvas.getContext('webgl2',{antialias:false,alpha:true,premultipliedAlpha:true,depth:false,stencil:false});
    if(!g)throw Error('WebGL2 not supported');
    const build=source=>{
      const program=g.createProgram();
      for(const [type,code] of [[g.VERTEX_SHADER,vertex],[g.FRAGMENT_SHADER,source]]){
        const shader=g.createShader(type);
        g.shaderSource(shader,code);g.compileShader(shader);
        if(!g.getShaderParameter(shader,g.COMPILE_STATUS))throw Error(g.getShaderInfoLog(shader));
        g.attachShader(program,shader);g.deleteShader(shader);
      }
      g.linkProgram(program);
      if(!g.getProgramParameter(program,g.LINK_STATUS))throw Error(g.getProgramInfoLog(program));
      return program;
    };
    this.local=local;
    this.straightBitmap=!local&&straightBitmapUpload(g);
    this.program=build(local?fragment.replace('#version 300 es','#version 300 es\n#define LOCAL_FOOTPRINT'):fragment);
    this.lighting=build(illumination);
    const l=this.lightUniforms={};
    g.useProgram(this.lighting);
    for(const name of ['plane','sun','scale','diurnal','pad','cloudColor','heights'])
      l[name]=g.getUniformLocation(this.lighting,name);
    this.framebuffer=g.createFramebuffer();
    this.outputs=[l.cloudColor,l.heights].map((loc,i)=>{
      const texture=g.createTexture();
      g.activeTexture(g.TEXTURE5+i);g.bindTexture(g.TEXTURE_2D,texture);
      g.uniform1i(loc,5+i);
      g.texParameteri(g.TEXTURE_2D,g.TEXTURE_MIN_FILTER,g.LINEAR);
      g.texParameteri(g.TEXTURE_2D,g.TEXTURE_MAG_FILTER,g.LINEAR);
      for(const t of [g.TEXTURE_WRAP_S,g.TEXTURE_WRAP_T])g.texParameteri(g.TEXTURE_2D,t,g.CLAMP_TO_EDGE);
      return texture;
    });
    const program=this.program;
    g.useProgram(program);
    const u=this.uniforms={};
    u.straightAlpha=g.getUniformLocation(program,'straightAlpha');
    for(const name of ['phase','scale','time','dt','top','sun','diurnal','plane','grid','state','core','drift']){
      u[name]=g.getUniformLocation(program,name);
    }
    g.uniform1f(u.top,north);
    if(local)for(const key of ['origin','sampleCell','stepCell']){
      u[key]=g.getUniformLocation(program,key);
    }
    const names=['sky0','sky1','aux0','aux1','grain'];
    this.images=[];
    g.pixelStorei(g.UNPACK_PREMULTIPLY_ALPHA_WEBGL,true);
    this.textures=names.map((name,i)=>{
      const t=g.createTexture();
      g.activeTexture(g.TEXTURE0+i);g.bindTexture(g.TEXTURE_2D,t);
      g.uniform1i(g.getUniformLocation(program,name),i);
      g.texParameteri(g.TEXTURE_2D,g.TEXTURE_WRAP_S,local&&i!==4?g.CLAMP_TO_EDGE:g.REPEAT);
      g.texParameteri(g.TEXTURE_2D,g.TEXTURE_WRAP_T,i===4?g.REPEAT:g.CLAMP_TO_EDGE);
      for(const key of [g.TEXTURE_MIN_FILTER,g.TEXTURE_MAG_FILTER])g.texParameteri(g.TEXTURE_2D,key,g.LINEAR);
      return t;
    });
    const rng=random(seed^0x4cc8b);
    g.texImage2D(g.TEXTURE_2D,0,g.R8,512,512,0,g.RED,g.UNSIGNED_BYTE,Uint8Array.from({length:512*512},()=>rng()*256));
    g.generateMipmap(g.TEXTURE_2D);
    g.texParameteri(g.TEXTURE_2D,g.TEXTURE_MIN_FILTER,g.LINEAR_MIPMAP_LINEAR);
    this.grid=new Float32Array(24);this.core=new Float32Array(24);this.state=new Float32Array(24);
    this.drift=new Float32Array(12);
  }
  upload(i,sky,data){
    const g=this.g,t=this.textures;
    g.activeTexture(g.TEXTURE0+i);g.bindTexture(g.TEXTURE_2D,t[i]);
    g.activeTexture(g.TEXTURE2+i);g.bindTexture(g.TEXTURE_2D,t[i+2]);
    if(this.images[i]===sky)return;
    this.images[i]=sky;
    g.pixelStorei(g.UNPACK_PREMULTIPLY_ALPHA_WEBGL,false);
    g.texImage2D(g.TEXTURE_2D,0,g.RGBA,data.width,data.rows??data.height+160,0,g.RGBA,g.UNSIGNED_BYTE,data.pixels);
    g.activeTexture(g.TEXTURE0+i);
    if(this.local){
      g.pixelStorei(g.UNPACK_ALIGNMENT,1);
      g.texImage2D(g.TEXTURE_2D,0,g.RG8,sky.width,sky.height,0,g.RG,g.UNSIGNED_BYTE,sky.light);
      g.pixelStorei(g.UNPACK_ALIGNMENT,4);
    }else{
      g.pixelStorei(g.UNPACK_PREMULTIPLY_ALPHA_WEBGL,true);
      g.texImage2D(g.TEXTURE_2D,0,g.RGBA,g.RGBA,g.UNSIGNED_BYTE,sky);
    }
    for(let n=0;n<3;n++){
      const k=4*(i*3+n),s=data.meshes[n];
      if(!s){this.state[k+3]=0;continue}
      this.core.set([s.x,s.y,s.km,s.rm],k);
      this.grid.set([s.px,s.py,1/(s.dx*s.km),1/(s.dy*s.km)],k);
      this.state.set([s.wind,s.eye,80+160*n,s.weight],k);
    }
  }
  drawPlate(ctx,{a,b,t},left,top,span,samples){
    const k=1800/span,x=(-Math.PI-left)*k,y=(north-top)*k;
    const box={a:{x,y},b:{x:x+2*Math.PI*k,y:y-2*north*k}};
    const previous=a||b,current=b||a;
    this.draw(ctx,{previous,current,prior:previous.aux,channels:current.aux,alpha:t,layer:'cloud'},
      box,1800,1350,samples/1800);
  }
  draw(ctx,frame,box,width,height,dpr){
    const g=this.g,c=this.canvas,u=this.uniforms;
    if(g.isContextLost())throw Error('GL context lost');
    const {previous,current,channels,prior,alpha,layer}=frame;
    if(this.images[1]===previous&&this.images[0]!==previous){
      this.images.reverse();
      for(const k of [0,2])[this.textures[k],this.textures[k+1]]=[this.textures[k+1],this.textures[k]];
      for(const array of [this.core,this.grid,this.state])array.copyWithin(0,12);
      this.images[1]=null;
    }
    this.upload(0,previous,prior);this.upload(1,current,channels);
    const density=Math.min(dpr,Math.sqrt(2304000/(width*height)));
    const w=Math.ceil(width*density),h=Math.ceil(height*density);
    if(w!==c.width||h!==c.height){c.width=w;c.height=h}
    const dx=2*Math.PI/(box.b.x-box.a.x),dy=-2*north/(box.b.y-box.a.y);
    const pad=72,sw=w+2*pad,sh=h+2*pad;
    g.bindFramebuffer(g.FRAMEBUFFER,this.framebuffer);
    if(sw!==this.sw||sh!==this.sh){
      for(let i=0;i<2;i++){
        g.activeTexture(g.TEXTURE5+i);
        g.texImage2D(g.TEXTURE_2D,0,g.RGBA8,sw,sh,0,g.RGBA,g.UNSIGNED_BYTE,null);
        g.framebufferTexture2D(g.FRAMEBUFFER,g.COLOR_ATTACHMENT0+i,g.TEXTURE_2D,this.outputs[i],0);
      }
      g.drawBuffers([g.COLOR_ATTACHMENT0,g.COLOR_ATTACHMENT1]);
      if(g.checkFramebufferStatus(g.FRAMEBUFFER)!==g.FRAMEBUFFER_COMPLETE)throw Error('Cloud lighting buffer');
      this.sw=sw;this.sh=sh;
    }
    g.useProgram(this.program);g.viewport(0,0,sw,sh);
    if(this.straightBitmap)g.uniform2f(u.straightAlpha,+(previous instanceof ImageBitmap),+(current instanceof ImageBitmap));
    if(this.local){
      g.uniform4fv(u.origin,[...prior.origin,...channels.origin]);
      g.uniform4fv(u.sampleCell,[...prior.sample,...channels.sample]);
      g.uniform2fv(u.stepCell,[...prior.step,...channels.step]);
    }
    const dt=channels.hour-prior.hour,hour=prior.hour+dt*alpha;
    this.drift.fill(0);
    if(dt>0)for(let i=0;i<prior.meshes.length;i++){
      const a=prior.meshes[i],j=channels.meshes.findIndex(b=>b.id===a.id);
      if(j<0)continue;
      const b=channels.meshes[j],dx=b.x-a.x;
      this.drift[2*i]=this.drift[6+2*j]=(dx-2*Math.PI*Math.round(dx/(2*Math.PI)))/dt;
      this.drift[2*i+1]=this.drift[7+2*j]=(b.y-a.y)/dt;
    }
    g.uniform2fv(u.drift,this.drift);
    const sun=solarPosition(hour,channels.season);
    const camera=loc=>{
      g.uniform4f(loc.plane,-Math.PI-(box.a.x+pad*width/w)*dx,north-(box.a.y+pad*height/h)*dy,
        sw*width*dx/w,sh*height*dy/h);
      g.uniform1f(loc.scale,6371*dx*width/w);
      g.uniform3f(loc.sun,sun.lon,sun.sinDecl,sun.cosDecl);
      g.uniform1f(loc.diurnal,+(layer==='day-night'));
    };
    camera(u);
    g.uniform1f(u.time,hour);g.uniform1f(u.dt,dt);g.uniform1f(u.phase,alpha);
    g.uniform4fv(u.core,this.core);g.uniform4fv(u.grid,this.grid);g.uniform4fv(u.state,this.state);
    g.drawArrays(g.TRIANGLES,0,3);
    g.bindFramebuffer(g.FRAMEBUFFER,null);g.viewport(0,0,w,h);
    g.useProgram(this.lighting);camera(this.lightUniforms);
    g.uniform1f(this.lightUniforms.pad,pad);
    g.drawArrays(g.TRIANGLES,0,3);
    ctx.drawImage(c,0,0,width,height);
  }
  dispose(){this.g.getExtension('WEBGL_lose_context')?.loseContext()}
}
