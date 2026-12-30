import {SatelliteView} from './satellite-view.js';
import {project} from './map-math.js';
import {columnReader} from './column-reader.js';
import {SATELLITE_MAP} from './map-cartography.js';
import {visibleOpacity} from './cloud-shadow.js?v=cloud-material-49';

// Project real visible-band color and cloud height attachments. Pan/tilt
// reuses the two textures without re-running a satellite pass or readPixels.
const fragment=`#version 300 es
precision highp float;
in vec2 screen;
out vec4 pixel;
uniform sampler2D visible,heights,world,sounding,grain;
uniform vec2 vent; // RMW km, observed clearance confidence
// The visible radiance contains light returned by the near wall and low
// cloud. Neither is a solid obstacle at the altitude of the upper canopy.
vec4 aperture(vec2 p){
  if(vent.y<=0.||dot(p,p)>=1.44*vent.x*vent.x)return vec4(0.);
  vec2 q=p/vent.x;
  vec3 raw=textureLod(sounding,.5+.375*q,0.).rgb;
  float influence=vent.y*(1.-smoothstep(.78,1.2,length(q)));
  return vec4(raw,influence);
}
uniform vec4 camera; // sin(heading), cos(heading), tilt, horizontal km
uniform vec3 tile;   // tile km, usable fraction in padded height map, aspect
uniform vec4 transient; // light centre, radius, energy
vec2 coord(vec2 p){return .5+vec2(1.,-1.)*p/tile.x;}
vec4 layers(vec2 p){return textureLod(heights,.5+(coord(p)-.5)*tile.y,0.);}
float surface(vec2 p){
  vec4 v=layers(p);
  float sky=max(1.9*v.z,20.*v.x*smoothstep(.055,.8,v.y));
  vec4 m=aperture(p);
  float cap=mix(1.22*min(1.,m.g*1.8),max(2.1,17.8*m.b),smoothstep(.174,.416,m.r));
  return mix(sky,min(sky,cap),m.a);
}
void main(){
  vec2 v=(screen-.5)*vec2(1.,tile.z);
  float cs=cos(camera.z), sn=sin(camera.z);
  mat2 yaw=mat2(camera.y,camera.x,-camera.x,camera.y);
  float perspective=1./(1.+v.y*.58*sn/max(1.,tile.z));
  vec2 ground=yaw*(v*vec2(1.,1./cs))*camera.w*perspective;
  // Keep the sight line through the mid-troposphere, not the upper lid.
  vec2 ray=yaw*vec2(-.44*sn*v.x,(sn-.39*sn*v.y)/cs);
  vec2 start=ground-7.*ray;
  vec2 p=start;
  if(camera.z>.001){
    // First intersection, then bracket on the near side. No hard-edged
    // vertical cylinders and no hand-drawn eye or concentric masks.
    float near=20.,far=0.;
    for(int k=1;k<=14;k++){
      float t=20.*(1.-float(k)/14.);
      if(surface(start+t*ray)>=t){far=t;break;}
      near=t;
    }
    for(int k=0;k<5;k++){
      float t=.5*(near+far);
      if(surface(start+t*ray)>=t)far=t;else near=t;
    }
    p=start+.5*(near+far)*ray;
  }
  vec4 c=textureLod(visible,coord(p),0.);
  vec3 sea=textureLod(world,coord(start),0.).rgb;
  vec4 air=aperture(p);
  float clear=air.a*(1.-smoothstep(.16,.39,air.r))*smoothstep(.0,.36,sn);
  if(clear>.001){
    // Condensate is a grid-cell average. Resolve fractional coverage
    // using the same parcel atlas as the visible channel, not its alpha.
    vec2 eddy=textureLod(grain,p/288.,0.).gb-.5;
    vec2 tuft=textureLod(grain,(p+eddy*1.23)/81.,0.).gb-.5;
    float street=.58*eddy.x+.49*eddy.y+.39*tuft.x+.27*tuft.y+.16*(layers(p).z-.42);
    float broken=smoothstep(-.03,.23,street+.18*(air.g-.52));
    float low=(.04+.51*broken)*smoothstep(.08,.63,air.g)+.35*smoothstep(.15,.4,air.r);
    // Low stratus and sea occupy the floor. Soften the illuminated wall
    // return progressively as the view leaves the vertical.
    c=mix(c,vec4(vec3(.58,.646,.748)*low,low),clear);
    sea*=1.-.5*clear*sn;
  }
  float h=surface(p),stepKm=tile.x/float(textureSize(visible,0).x);
  float r=max(1.5,2.2*stepKm);
  vec2 ex=vec2(r,0.);
  vec2 normal=vec2(surface(p-ex)-surface(p+ex),surface(p-ex.yx)-surface(p+ex.yx))/(2.*r);
  float shade=dot(normal,vec2(-.74,-.25))*inversesqrt(1.+dot(normal,normal));
  float cover=smoothstep(.05,.72,c.a);
  vec3 col=c.rgb*(1.+.25*sn*shade*cover)+sea*(1.-c.a);
  // Soft shoulder in oblique light. Preserve the original vertical view;
  // prevent opaque anvil highlights from clipping subtle slope variations.
  float white=smoothstep(.69,1.,dot(col,vec3(.21,.72,.07)));
  col-=sn*white*vec3(.080,.071,.056);
  col+=sn*cover*.039*shade;
  float mist=.085*sn*smoothstep(.12,0.92,.58-v.y)*(.5+.5*cover);
  col=mix(col,vec3(.68,.775,.86),mist);
  if(transient.w>0.){
    vec2 d=(p-transient.xy)/transient.z;
    float scatter=exp(-1.5*dot(d,d))+.19*exp(-.29*dot(d,d));
    col+=vec3(.77,.81,1.)*transient.w*scatter*cover*sqrt(max(0.,1.-col.r))*(.58+.42*h/20.);
  }
  pixel=vec4(col,1.);
}`;
function floorMap(canvas,paths,x,y,span){
  const c=canvas.getContext('2d'),side=canvas.width;
  c.fillStyle=SATELLITE_MAP.sea;c.fillRect(0,0,side,side);
  if(!paths?.[0])return;
  const scale=side/span,left=x-span/2;
  c.save();c.scale(scale,scale);c.translate(-left,span/2-y);
  c.fillStyle=SATELLITE_MAP.land;
  const wrap=2*Math.PI;
  for(let k=Math.floor((left+Math.PI)/wrap);k<=Math.floor((left+span+Math.PI)/wrap);k++){
    c.save();c.translate(k*wrap,0);c.fill(paths[0],'evenodd');c.restore();
  }
  c.restore();
}

function texture(g,i){
  const tex=g.createTexture();
  g.activeTexture(g.TEXTURE0+i);g.bindTexture(g.TEXTURE_2D,tex);
  for(const p of [g.TEXTURE_MIN_FILTER,g.TEXTURE_MAG_FILTER])g.texParameteri(g.TEXTURE_2D,p,g.LINEAR);
  for(const p of [g.TEXTURE_WRAP_S,g.TEXTURE_WRAP_T])g.texParameteri(g.TEXTURE_2D,p,g.CLAMP_TO_EDGE);
  return tex;
}
const deg=Math.PI/180;
const north=project(0,85).y;
// Measure a difference in cloud burden, not a wind threshold: overcast
// cores, closed eyes and legacy observations have no opening to project.
export function eyeAperture(frame){
  const m=frame.ir?.aux?.meshes?.find(a=>a.id===frame.storm.id);
  const inner=frame.inner??m?.inner,rmw=frame.rmw??m?.rm;
  if(!(rmw>0)||inner?.length!==64*64*4)return {rmw:1,weight:0};
  let core=0,edge=0,n=0,k=0;
  for(let i=0;i<4096;i++){
    const r2=((i%64-31.5)**2+((i>>6)-31.5)**2)/576;
    if(r2<.085){core+=inner[4*i];n++}
    if(r2>.58&&r2<1.2){edge+=inner[4*i];k++}
  }
  const ramp=x=>{x=Math.max(0,Math.min(1,x));return x*x*(3-2*x)};
  const weight=ramp(((frame.storm.eye??0)-.19)/.58)*ramp((edge/k-core/n-14)/49)*ramp((81-core/n)/46);
  return {inner,rmw,weight};
}
export class SlantView{
  constructor(canvas,paths,seed){
    this.paths=paths;
    const view=this.view=new SatelliteView(seed,true,canvas);
    const g=this.g=view.g;
    const program=this.program=view.buildPass(fragment);
    this.floor=document.createElement('canvas');this.floor.width=this.floor.height=768;
    g.useProgram(program);
    this.visible=texture(g,9);this.base=texture(g,10);this.alt=texture(g,11);this.sound=texture(g,12);
    this.target=g.createFramebuffer();
    for(const [key,i] of [['visible',9],['heights',6],['world',10],['sounding',12],['grain',4]])g.uniform1i(g.getUniformLocation(program,key),i);
    for(const name of ['camera','tile','transient','heights','vent'])this[name]=g.getUniformLocation(program,name);
  }
  prepare(frame,km,resolution){
    const {g,view}=this,s=frame.storm,center=project(s.lon,s.lat);
    const span=km/(6371*Math.cos(s.lat*deg));
    floorMap(this.floor,this.paths,center.x,center.y,span);
    g.activeTexture(g.TEXTURE10);
    g.pixelStorei(g.UNPACK_FLIP_Y_WEBGL,true);
    g.texImage2D(g.TEXTURE_2D,0,g.RGBA,g.RGBA,g.UNSIGNED_BYTE,this.floor);
    g.pixelStorei(g.UNPACK_FLIP_Y_WEBGL,false);
    const {inner,rmw,weight}=eyeAperture(frame);
    this.rmw=rmw;this.confidence=weight;
    g.activeTexture(g.TEXTURE12);
    g.bindTexture(g.TEXTURE_2D,this.sound);
    const size=inner?64:1;
    g.texImage2D(g.TEXTURE_2D,0,g.RGBA,size,size,0,g.RGBA,g.UNSIGNED_BYTE,inner||null);
    const previous=frame.ir?.a??frame.ir,current=frame.ir?.b??frame.ir;
    this.km=km;
    if(previous?.light&&previous.aux&&current?.light&&current.aux){
      const k=resolution/span;
      const x=(-Math.PI-center.x+span/2)*k,y=(north-center.y+span/2)*k;
      const box={a:{x,y},b:{x:x+2*Math.PI*k,y:y-2*north*k}};
      // The satellite lighting pass writes straight to the relief texture.
      // No canvas resize, framebuffer copy or readback between movie frames.
      if(this.tileSize!==resolution){
        g.activeTexture(g.TEXTURE9);
        g.texImage2D(g.TEXTURE_2D,0,g.RGBA8,resolution,resolution,0,g.RGBA,g.UNSIGNED_BYTE,null);
        g.bindFramebuffer(g.FRAMEBUFFER,this.target);
        g.framebufferTexture2D(g.FRAMEBUFFER,g.COLOR_ATTACHMENT0,g.TEXTURE_2D,this.visible,0);
        if(g.checkFramebufferStatus(g.FRAMEBUFFER)!==g.FRAMEBUFFER_COMPLETE)throw Error('Relief lighting buffer');
        g.bindFramebuffer(g.FRAMEBUFFER,null);
        this.tileSize=resolution;
      }
      view.draw(null,{previous,current,prior:previous.aux,channels:current.aux,alpha:frame.ir.t??1,layer:'cloud'},
        box,resolution,resolution,1,this.target);
      this.pad=resolution/view.sw;
      this.heightSlot=6;
    }else{
      const {color,height,n}=legacy(frame,km);
      this.tileSize=0;
      g.activeTexture(g.TEXTURE9);
      g.texImage2D(g.TEXTURE_2D,0,g.RGBA,n,n,0,g.RGBA,g.UNSIGNED_BYTE,color);
      g.activeTexture(g.TEXTURE11);
      g.texImage2D(g.TEXTURE_2D,0,g.RGBA,n,n,0,g.RGBA,g.UNSIGNED_BYTE,height);
      this.pad=1;this.heightSlot=11;
    }
  }
  draw(p,w,h,flash){
    const {view,g}=this,c=view.canvas;
    if(c.width!==w||c.height!==h){c.width=w;c.height=h}
    g.useProgram(this.program);g.uniform1i(this.heights,this.heightSlot);
    g.uniform2f(this.vent,this.rmw,this.confidence);
    g.uniform4f(this.camera,Math.sin(p.heading),Math.cos(p.heading),p.tilt,p.span);
    g.uniform3f(this.tile,this.km,this.pad,h/w);
    g.uniform4fv(this.transient,flash);
    g.viewport(0,0,w,h);g.drawArrays(g.TRIANGLES,0,3);
  }
  dispose(){this.view.dispose()}
}

// Older saves may only contain solved columns. Build a low-cost pair of
// optical & height tiles; never substitute a stock typhoon or a dummy eye.
function legacy(frame,km){
  const n=384,color=new Uint8ClampedArray(n*n*4),height=new Uint8ClampedArray(color.length);
  const read=columnReader(frame),o={};
  for(let y=0,i=0;y<n;y++)for(let x=0;x<n;x++,i+=4){
    read(((x+.5)/n-.5)*km,(.5-(y+.5)/n)*km,o);
    const high=visibleOpacity(o.water,o.ice),low=visibleOpacity(o.low);
    const a=high+low*(1-high),tone=.83+.17*o.loft;
    color[i]=a*tone*242;color[i+1]=a*tone*248;color[i+2]=a*252;color[i+3]=a*255;
    height[i]=(1.8+15.7*o.loft)*12.75;height[i+1]=255*high;height[i+2]=255*low;
    height[i+3]=255;
  }
  return {n,color,height};
}

// Devices without WebGL 2 still get the same controls and a height-aware
// forward projection. A rear-to-front walk fills occlusions in each column.
export class SoftwareSlant{
  constructor(canvas,paths){
    this.canvas=canvas;this.paths=paths;this.floor=document.createElement('canvas');
    this.c=canvas.getContext('2d',{alpha:false});
  }
  prepare(frame,km){
    this.km=km;
    const {lat,lon}=frame.storm,p=project(lon,lat),span=km/(6371*Math.cos(lat*deg));
    const {n,color,height}=legacy(frame,km);
    this.floor.width=this.floor.height=n;
    floorMap(this.floor,this.paths,p.x,p.y,span);
    const base=this.floor.getContext('2d').getImageData(0,0,n,n).data;
    for(let i=0;i<n*n;i++){
      const f=1-color[i*4+3]/255,j=((n-1-(i/n|0))*n+i%n)*4;
      for(let k=0;k<3;k++)color[i*4+k]+=f*base[j+k];
    }
    this.fields={n,color,height};
  }
  draw(p,w,h,flash){
    const ratio=h/w;
    w=Math.min(800,w);h=Math.round(w*ratio);
    const {canvas,c,fields:{n,color,height}}=this;
    if(canvas.width!==w||canvas.height!==h){
      canvas.width=w;canvas.height=h;this.image=c.createImageData(w,h);
    }
    const dst=this.image.data;
    const step=p.span/w,sn=Math.sin(p.tilt),cs=Math.cos(p.tilt),a=Math.cos(p.heading),b=Math.sin(p.heading);
    const lookup=q=>Math.min(n-1,Math.max(0,Math.floor(n*(.5+q/this.km))));
    for(let i=0;i<w;i++){
      const vx=(i-w*.5)*step;
      let last=0,prev=0;
      const margin=Math.ceil(15/step);
      for(let j=-margin;j<h+margin;j++){
        const vy=(j-h*.5)*step/cs,x=vx*a-vy*b,y=vx*b+vy*a;
        const src=4*(n*lookup(-y)+lookup(x));
        const top=height[src]/12.75*Math.min(1,height[src+1]/155);
        const bottom=Math.max(0,Math.min(h,Math.round(j-(top-7)*sn/step)));
        const lum=.11*(top-prev)+flash[3]*Math.exp(-((x-flash[0])**2+(y-flash[1])**2)/flash[2]**2);
        for(let r=Math.min(last,bottom);r<bottom;r++){
          const q=4*(r*w+i);
          for(let k=0;k<3;k++)dst[q+k]=color[src+k]*(1+.14*lum);
          dst[q+3]=255;
        }
        last=bottom;prev=top;
      }
    }
    c.putImageData(this.image,0,0);
  }
  dispose(){this.floor.width=this.floor.height=1;this.image=this.fields=null}
}
