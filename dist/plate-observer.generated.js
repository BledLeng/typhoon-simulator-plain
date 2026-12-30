// Generated regional shader variant of world-cloud-observer.js using the
// offline observer-domain adapter. See tools/build-plates.mjs.
import {radiusOfMaximumWind} from './simulation.js?v=eye-42';
import {enhancementTexture} from './satellite-scales.js?v=ott-magenta-48';
import {solarPosition,TWILIGHT_SINE} from './day-night.js?v=global-39';
import {cloudShadowGLSL,scanLightGLSL} from './cloud-shadow.js?v=cloud-material-49';
import {random} from './simulation.js?v=eye-42';
import {cloudThermodynamicsGLSL} from './cloud-thermodynamics.js?v=cold-towers-52';

const vertex=`#version 300 es
out vec2 uv;
uniform vec4 box;
void main(){vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);
uv=box.xy+p*box.zw;gl_Position=vec4(uv*2.-1.,0.,1.);}`;
const head=`#version 300 es
precision highp float;in vec2 uv;out vec4 outp;
uniform sampler2D field,wind,previousField,history,noiseMap,forces,palette;
uniform float dt,clock,first,worldTop,worldSpan;
uniform vec2 metric;
uniform float longitudeWest,longitudeSpan;
uniform vec4 sourceUv;
uniform int periodic;
vec2 bounded(vec2 q){return vec2(periodic==1?fract(q.x):clamp(q.x,0.,1.),clamp(q.y,0.,1.));}
float longitudeOffset(float d){return periodic==1?fract(d+.5)-.5:d;}
vec4 sampleField(vec2 p){return texture(field,sourceUv.xy+p*sourceUv.zw);}
vec4 sampleWind(vec2 p){return texture(wind,sourceUv.xy+p*sourceUv.zw);}
vec4 samplePrevious(vec2 p){return texture(previousField,sourceUv.xy+p*sourceUv.zw);}
float smoothNoise(vec2 q){vec2 p=q*256.-.5;vec2 f=fract(p);return texture(noiseMap,(floor(p)+f*f*(3.-2.*f)+.5)/256.).r;}
`;
// Bake seeded subcolumn variability once. It contains no cloud shape or
// background water: in a dry column it produces no cloud at all.
const material=head+`
void main(){
 // Warp the subcolumns, not the satellite image. A continuous parcel
 // envelope breaks up the square lattice without stamping holes in a deck.
 vec2 geographic=sourceUv.xy+uv*sourceUv.zw;
 vec2 warp=vec2(smoothNoise(geographic+.27),smoothNoise(geographic+.61))-.5;
 vec2 p=geographic+warp*.004;
 float a=smoothNoise(p), b=smoothNoise(p*3.+vec2(.31,.63));
 float c=smoothNoise(p*vec2(6.,7.)+vec2(.71,.14));
 outp=vec4(.38*a+.24*b+.21*c+.17*smoothNoise(14.*p),0.,0.,1.);
}`;
// Predictor, reverse error and donor limits must all trace the same path.
// A straight 30-minute departure can jump from the eyewall into a dry slot.
const trajectory=`
vec2 boundPoint(vec2 p){return bounded(p);}
float turning(vec2 flow,vec2 km){
 // Half the local curl is the angular speed of a parcel. Obtain its
 // rotational part from adjacent shader invocations, not extra wind reads.
 vec2 metricInv=vec2(textureSize(history,0))/km;
 return .5*(dFdx(flow.y)*metricInv.x-dFdy(flow.x)*metricInv.y);
}
vec2 trace(vec2 p,vec2 flow,float spin,vec2 km,float interval){
 // Implicit midpoint on the rotational component (Cayley step).
 // For rigid rotation this preserves radius even across a large turn.
 float k=.5*interval*spin;
 vec2 chord=(flow+k*vec2(-flow.y,flow.x))/(1.+k*k);
 return boundPoint(p+interval*chord/km);
}`;
const dynamics=head+trajectory+`
uniform sampler2D prediction;
void main(){
 vec4 b=sampleField(uv),m=sampleWind(uv),g=texture(forces,uv);
 float merc=worldTop+uv.y*worldSpan, cs=1./cosh(merc);
 vec2 km=metric*cs;
 vec2 flow=(m.xy+g.xy)*vec2(1.,-1.);
 float spin=turning(flow,km);
 vec2 back=trace(uv,flow,spin,km,-dt);
 vec2 old=texture(prediction,uv).rg;
 if(first<.5 && dt>0.){
   vec2 forward=trace(uv,flow,spin,km,dt);
   vec2 err=.5*(texture(history,uv).rg-texture(prediction,forward).rg);
   vec2 grid=vec2(textureSize(history,0)),k=(floor(back*grid-.5)+.5)/grid;
   vec2 px=1./grid;
   vec2 a=texture(history,k).rg,b0=texture(history,k+vec2(px.x,0)).rg;
   vec2 c=texture(history,k+vec2(0,px.y)).rg,d=texture(history,k+px).rg;
   old=clamp(old+err,min(min(a,b0),min(c,d)),max(max(a,b0),max(c,d)));
 }
 // Subcolumn humidity varies continuously on the WHOLE globe. Material is
 // transported with the diagnosed cloud-level wind, not rotated as artwork.
 // Bound the unresolved excursion. The solved advection above transports
 // the cloud itself; extrapolating a fast core wind for hours draws spokes.
 float age=mod(clock,2.),f=smoothstep(0.,2.,age);
 vec2 transport=m.xy*vec2(1.,-1.)/km*inversesqrt(1.+dot(m.xy,m.xy)/324.);
 float grain=mix(texture(noiseMap,uv-transport*(age+2.)).r,
                 texture(noiseMap,uv-transport*age).r,f)-.5;
 // A cell average is not a continuous roof. Partition the same liquid
 // into rising parcels and clear returns, leaving anvils/overcast intact.
 float cellFraction=b.g/(max(b.g,0.)+.045);
 float ice=min(m.w,b.r),warm=b.r-ice;
 float filled=smoothstep(.55,1.42,warm);
 float broken=(1.-filled)*(.51+.38*smoothstep(.1,2.6,b.a-b.b));
 float fraction=.32+.26*smoothstep(.65,1.,m.z)+.17*smoothstep(.08,.97,warm)+.1*cellFraction;
 float parcel=smoothstep(-.24,.24,grain*inversesqrt(f*f+(1.-f)*(1.-f)));
 float wet=max(0.,parcel+fraction-1.)/fraction;
 float local=wet*(1.64+.54*wet)/fraction;
 float target=ice*(1.+.64*grain)+warm*mix(max(0.,1.+(1.25+1.3*cellFraction)*grain),local,broken);
 // Inner-core vertical motion is a *rate*. No switching, blending in a fine
 // image, or replacing a cloudy column with an empty one on mesh arrival.
 float cond=g.z*max(.25,1.+.85*grain);
 float liquid=first>.5?target:mix(old.x,target,1.-exp(-dt*(.357+.49*broken)));
 if(first<.5 && dt==0.)liquid+=b.r-samplePrevious(uv).r;
 liquid=(liquid+cond*dt)*exp(-max(0.,g.w)*dt);
 // cond is already the unresolved condensed-water source rate added above.
 // Attenuating that same source a second time only in the thermal diagnostic
 // produced dense visible towers with a much shallower, warmer IR roof.
 float activity=first>.5?b.g:mix(old.y,max(0.,b.g*(1.+1.6*grain)+cond),1.-exp(-dt/1.5));
 outp=vec4(clamp(liquid,0.,8.),clamp(activity,0.,6.),0.,1.);
}`;
const predict=head+trajectory+`
void main(){
 vec2 km=metric/cosh(worldTop+uv.y*worldSpan);
 vec2 vortex=texture(forces,uv).xy;
 vec2 flow=(sampleWind(uv).xy+vortex)*vec2(1.,-1.);
 vec2 departure=trace(uv,flow,turning(flow,km),km,-dt);
 outp=vec4(texture(history,departure).rg,0.,1.);
}`;
const vortex=head+`
uniform vec4 host; // continuous centre, circulation radius km, RMW km
uniform vec4 state; // wind km/h, signed rotation, organization, eye ventilation
uniform vec2 walls; // secondary radius / RMW, outer strength
uniform float innerWall,meshWeight;
uniform sampler2D columns;
uniform vec4 footprint;
uniform int deviations;
void main(){
 vec2 d=vec2(longitudeOffset(uv.x-host.x),uv.y-host.y)*metric/cosh(worldTop+host.y*worldSpan);
 d.y=-d.y;float r=length(d),R=host.z,rm=host.w;
 if(r>=R)discard;
 vec2 unit=d/max(.01,r),dn=vec2(-unit.y,unit.x)*state.y;
 float taper=1.-smoothstep(.55*R,R,r);
 float fineWater=0.,lowWater=0.;vec4 thermal=vec4(0.);
 vec2 location=bounded(uv);
 vec4 ambient=sampleField(location),motion=sampleWind(location);
 float q=r/rm;
 // Opposite samples cancel uniform steering. Restore only the missing
 // tangential velocity, never a second inflow on top of resolved convergence.
 float secondary=0.;
 if(walls.y>0. && walls.x>0.){float b=(q-walls.x)/(.32*walls.x);secondary=walls.y*exp(-b*b);}
 float primary=min(q,pow(max(1.,q),-.65))*(.65+.35*innerWall);
 float v=state.x*max(primary,.9*secondary)*taper;
 vec2 pair=.5*(motion.xy-sampleWind(2.*host.xy-uv).xy);
 float deficit=clamp(v-dot(pair,dn),0.,v);
 vec2 vel=dn*deficit*(1.-smoothstep(.6*rm,max(2.*rm,120.),r));
 float z=(q-1.)/1.35;
 float profile=exp(-z*z)*innerWall;
 // Spin is not condensation. Confine unresolved ascent to cloudy,
 // convecting sectors rather than prescribing an axisymmetric white core.
 float support=smoothstep(.015,.32,ambient.r)*(.34+.66*ambient.g/(ambient.g+.045));
 // A filled core has low-level convergence inside the wind maximum.
 // The annular correction only replaces it as ventilation opens an eye.
 float opened=smoothstep(.03,.56,state.w);
 float plume=ambient.g/(ambient.g+.16);
 float filled=state.x*(.36*exp(-.42*q*q)+.40*exp(-3.2*q*q))*sqrt(plume)*innerWall;
 float ascent=.0032*(mix(filled,v*profile,opened)+v*secondary)*state.z*support
     *smoothstep(.55,1.,motion.z)*smoothstep(17.,29.,ambient.a);
 if(footprint.z>0.){
   vec2 q=vec2(longitudeOffset(uv.x-footprint.x),uv.y-footprint.y)/footprint.zw+.5;
   float edge=max(abs(q.x-.5),abs(q.y-.5))*2.;
   if(edge<1.){
     float background=ascent;vec4 column=texture(columns,q);
     float weight=(1.-smoothstep(.55,.90,edge))*taper;
     thermal=vec4(column.x,column.b,column.a,1.)*weight;
     lowWater=max(0.,column.y)*(1.-smoothstep(.65,1.,edge));
     // Only the sub-footprint departure; a uniformly dry nest contributes
     // zero. Never replace the background with a rectangular cloud picture.
     vec2 dd=clamp(vec2(38.)/(footprint.zw*metric/cosh(worldTop+host.y*worldSpan)),vec2(.012),vec2(.22));
     float mean=(texture(columns,q+vec2(dd.x,0)).r+texture(columns,q-vec2(dd.x,0)).r+
                 texture(columns,q+vec2(0,dd.y)).r+texture(columns,q-vec2(0,dd.y)).r+
                 texture(columns,q+dd*.71).r+texture(columns,q-dd*.71).r+
                 texture(columns,q+vec2(dd.x,-dd.y)*.71).r+texture(columns,q-vec2(dd.x,-dd.y)*.71).r)*.125;
     // Do not high-pass sharpen every inner rainband into a white wire.
     float cellular=ambient.g/(ambient.g+.045);
     // A deviation in lower-level liquid cannot excavate the ice canopy.
     // Scale to the parent liquid budget; retain full detail in a vented eye.
     float localShare=min(1.,max(0.,ambient.r-motion.w)/max(.02,mean));
     fineWater=(column.x-mean)*(.52+.32*cellular)*mix(1.,.55,smoothstep(1.25,3.5,r/rm))*mix(localShare,1.,opened)*(1.-smoothstep(.60,1.,edge))*taper;
     // Parent already received the nest's latent heat. Convert only a
     // fraction of excess liquid above its local footprint back to a
     // sub-pixel plume. Never count the whole parent/nest mismatch as rain.
     ascent+=max(0.,column.x-mean)*.09*cellular*(1.-smoothstep(.65,1.,edge))*taper;
     ascent=mix(background,ascent,meshWeight);
     fineWater*=meshWeight;lowWater*=meshWeight;thermal*=meshWeight;
   }
 }
 // The velocity-based closure is unresolved ascent, not a new supply
 // of moisture. Bound it by the actual condensation rate in the cell.
 float available=.29*max(0.,ambient.g);
 ascent*=available/(available+ascent+.00001);
 // The nest already solved evaporation and descent. Never clear the
 // overlying scene a second time from the track's optical-eye index.
 float drying=footprint.z>0.?0.:state.w*1.15*exp(-pow(r/max(5.,rm*.80),2.));
 outp=deviations==2?thermal:deviations==1?vec4(fineWater,lowWater,0.,1.):vec4(vel,ascent,drying);
}`;
const detector=head+`
uniform int product;
void main(){
 // Four bilinear reads integrate a separable [1,2,1] footprint. Cloud water
 // arrives premultiplied, IR as radiance and convection as activity/opacity.
 vec2 d=.5/vec2(textureSize(forces,0));
 vec4 v=.25*(texture(forces,uv+d)+texture(forces,uv-d)+
              texture(forces,uv+vec2(d.x,-d.y))+texture(forces,uv-vec2(d.x,-d.y)));
 if(product==0||product==4){outp=v;return;}
 float level=v.r;
 if(product!=1){
   float tb=1396.87/log(1.+1./max(v.r,.000001))-273.15;
   level=clamp((tb+100.)/160.,0.,1.);
 }
 vec4 swatch=texture(palette,vec2((level*1023.+.5)/1024.,.5));
 float a=v.a*swatch.a;
 outp=vec4(swatch.rgb*a,a);
}`;
const display=head+`
uniform int product;
uniform vec3 solar; // subsolar longitude, sin(declination), cos(declination)
uniform sampler2D deviationsMap,thermalMap;
${cloudShadowGLSL}
${scanLightGLSL}
${cloudThermodynamicsGLSL}
float rad(float t){return 1./(exp(1396.87/(t+273.15))-1.);}
void main(){
 // GL canvas is presented top down; solver row zero is north.
 vec2 p=vec2(uv.x,1.-uv.y);
 vec2 s=columnAt(p);vec4 b=sampleField(p);
 vec4 resolved=texture(thermalMap,p);
 if(resolved.a>.0001){float weight=clamp(resolved.a,0.,1.);
   s.y=mix(s.y,max(0.,resolved.g/resolved.a),weight);
   b.b=mix(b.b,resolved.b/resolved.a,weight);}
 float w=s.x,c=max(s.y,0.),a=1.-exp(-2.6*w);
 float merc=worldTop+p.y*worldSpan;
 float sl=-tanh(merc),cs=1./cosh(merc);
 vec3 sun=scanLight(sl,cs,solar.yz);
 float day=1.;
 if(product==4){
   float ha=longitudeWest+p.x*longitudeSpan-solar.x,cosH=cos(ha)*solar.z;
   sun=vec3(-sin(ha)*solar.z,sl*cosH-cs*solar.y,sl*solar.y+cs*cosH);
   day=smoothstep(-${TWILIGHT_SINE},${TWILIGHT_SINE},sun.z);
 }
 vec4 visible=vec4(0.);
 if(product==0||product==6||(product==4&&day>0.)){
   float alpha=visibleOpacity(w,sampleWind(p).a);
   visible=visibleCloud(p,s,sun,metric*cs,17.-6.*abs(sl),alpha);
   if(product==0||(product==4&&day>=1.)){outp=visible;return;}
 }
 float e=1.-exp(-2.8*w),act=c/(c+.045);
 float level;
 if(product==1){level=act*e;a=e*(.35+.65*act);}
 else{
   float trop=17.-6.*abs(tanh(worldTop+p.y*worldSpan));
   float low=max(0.,texture(deviationsMap,p).g),le=1.-exp(-2.8*low);
   float lowTop=b.a-6.2*(.45+.95*low/(low+.08));
   float mixed=layeredRadiance(w,sampleWind(p).a,act,trop,b.b,b.a,mix(rad(b.a),rad(lowTop),le));
   e=1.-(1.-e)*(1.-le);
   float tb=1396.87/log(1.+1./mixed)-273.15;
   if(product==4){
     float cold=clamp((20.-tb)/100.,0.,1.);
     float cloud=e*(.35+.65*cold),clear=.82*(1.-cloud);
     vec3 night=(cloud*(vec3(103.,120.,145.)+cold*vec3(139.,126.,105.))+clear*vec3(6.,17.,32.))/255.;
     outp=mix(vec4(night,cloud+clear),visible,day);return;
   }
   level=mixed;
   a=product==2?e:1.;
 }
 // Archive the detector reading BEFORE palette lookup. Both enhancements
 // can subsequently use it without another integration of the atmosphere.
 if(product==5||product==6){
   float code=floor(level*65535.+.5);
   // Only the small recorder scissor requests product 6. Store the native
   // visible luminance and coverage in the two unused readback bytes.
   outp=vec4(vec2(floor(code/256.),mod(code,256.))/255.,product==6?visible.ga:vec2(0.,1.));return;
 }
 outp=vec4(level,0.,0.,a);
}`;

export class WorldCloudObserver {
 constructor(canvas,gl,f){
   this.longitudeSpan=f.bounds.east-f.bounds.west;this.worldKm=f.dx*f.width*6371;this.periodic=f.periodic;this.canvas=canvas;this.gl=gl;this.time=null;this.width=canvas.width;this.height=canvas.height;
   this.programs=[dynamics,vortex,display,predict,material,detector].map(fragment=>{
     const p=gl.createProgram();
     for(const [kind,code] of [[gl.VERTEX_SHADER,vertex],[gl.FRAGMENT_SHADER,fragment]]){
       const s=gl.createShader(kind);gl.shaderSource(s,code);gl.compileShader(s);
       if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(s));
       gl.attachShader(p,s);gl.deleteShader(s);
     }
     gl.linkProgram(p);if(!gl.getProgramParameter(p,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(p));
     const u={};for(const name of ['box','dt','clock','first','worldTop','worldSpan','metric','host','state','product','field','wind','history','noiseMap','forces','palette','previousField','columns','footprint'])u[name]=gl.getUniformLocation(p,name);
     gl.useProgram(p);for(const [i,name] of ['field','wind','history','noiseMap','forces','palette','previousField','columns'].entries())gl.uniform1i(u[name],i);
     for(const [name,unit] of [['prediction',8],['deviationsMap',9],['thermalMap',10]]){u[name]=gl.getUniformLocation(p,name);gl.uniform1i(u[name],unit);}
     u.deviations=gl.getUniformLocation(p,'deviations');
     u.meshWeight=gl.getUniformLocation(p,'meshWeight');u.walls=gl.getUniformLocation(p,'walls');u.innerWall=gl.getUniformLocation(p,'innerWall');
     u.solar=gl.getUniformLocation(p,'solar');
     gl.uniform1f(u.worldTop,f.top);gl.uniform1f(u.worldSpan,f.bottom-f.top);
     gl.uniform2f(u.metric,this.worldKm,(f.bottom-f.top)*6371);
     gl.uniform1f(gl.getUniformLocation(p,'longitudeWest'),f.bounds.west*Math.PI/180);
     gl.uniform1f(gl.getUniformLocation(p,'longitudeSpan'),f.dx*f.width);
     gl.uniform1i(gl.getUniformLocation(p,'periodic'),f.periodic?1:0);
     gl.uniform4fv(gl.getUniformLocation(p,'sourceUv'),f.sourceUv);
     return {p,u};
   });
   const make=(w,h,format=gl.RGBA16F,repeat=false)=>{
     const tex=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,tex);
     gl.texStorage2D(gl.TEXTURE_2D,1,format,w,h);
     gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,repeat?gl.REPEAT:gl.CLAMP_TO_EDGE);
     gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
     for(const key of [gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER])gl.texParameteri(gl.TEXTURE_2D,key,gl.LINEAR);
     return tex;
   };
   const target=(format)=>{const texture=make(this.width,this.height,format,f.periodic),fb=gl.createFramebuffer();
     gl.bindFramebuffer(gl.FRAMEBUFFER,fb);gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,texture,0);
     if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE)throw Error('Incomplete world field');
     return {texture,fb};};
   this.field=make(f.width,f.height,gl.RGBA16F,f.periodic);this.previousField=make(f.width,f.height,gl.RGBA16F,f.periodic);this.wind=make(f.width,f.height,gl.RGBA16F,f.periodic);
   this.a=target(gl.RG16F);this.b=target(gl.RG16F);this.predicted=target(gl.RG16F);this.forces=target(gl.RGBA16F);this.deviations=target(gl.RG16F);this.thermo=target(gl.RGBA16F);
   this.noise=make(256,256,gl.R8,true);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.REPEAT);
   const rng=random(f.seed^0x691c99);gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,256,256,gl.RED,gl.UNSIGNED_BYTE,Uint8Array.from({length:65536},()=>rng()*256));
   const atlas=target(gl.R16F);
   this.texture(3,this.noise); this.use(4); gl.viewport(0,0,this.width,this.height); this.draw();
   gl.deleteFramebuffer(atlas.fb); gl.deleteTexture(this.noise); this.noise=atlas.texture;
   this.columnData=new Float32Array(160*160*4);
   this.columns=make(160,160,gl.RGBA16F);this.palette=make(1024,1,gl.RGBA8);gl.bindFramebuffer(gl.FRAMEBUFFER,null);
 }
 texture(i,t){const g=this.gl;g.activeTexture(g.TEXTURE0+i);g.bindTexture(g.TEXTURE_2D,t);}
 use(i){const {p,u}=this.programs[i];this.gl.useProgram(p);this.gl.uniform4f(u.box,0,0,1,1);return u;}
 draw(){this.gl.drawArrays(this.gl.TRIANGLES,0,3);}
 update(f,systems,meshes){
   this.storms=systems;
   this.seasonDay=f.seasonDay;
   const g=this.gl,time=f.time,init=this.time===null,dt=init?0:time-this.time;
   if(g.isContextLost())throw Error('Global observation context lost');
   if(!init && dt<=0 && this.injection===f.injectionRevision && this.env===f.envRevision)return;
   const b=f.fieldData,m=f.windData;
   for(const {p} of this.programs){
     g.useProgram(p);
     g.uniform4fv(g.getUniformLocation(p,'sourceUv'),f.sourceUv);
   }
   [this.field,this.previousField]=[this.previousField,this.field];this.texture(6,this.previousField);
   this.texture(0,this.field);g.texSubImage2D(g.TEXTURE_2D,0,0,0,f.width,f.height,g.RGBA,g.FLOAT,b);
   this.texture(1,this.wind);g.texSubImage2D(g.TEXTURE_2D,0,0,0,f.width,f.height,g.RGBA,g.FLOAT,m);
   this.texture(3,this.noise);this.texture(4,null);g.viewport(0,0,this.width,this.height);
   this.texture(9,null);this.texture(10,null);g.bindFramebuffer(g.FRAMEBUFFER,this.thermo.fb);g.clearColor(0,0,0,0);g.clear(g.COLOR_BUFFER_BIT);g.bindFramebuffer(g.FRAMEBUFFER,this.deviations.fb);g.clearColor(0,0,0,0);g.clear(g.COLOR_BUFFER_BIT);
   g.bindFramebuffer(g.FRAMEBUFFER,this.forces.fb);g.clear(g.COLOR_BUFFER_BIT);
   g.enable(g.BLEND);g.enable(g.SCISSOR_TEST);g.blendFunc(g.ONE,g.ONE);
   const v=this.use(1);
   this.texture(7,this.columns);
   for(const s of systems){
     if(s.kind==='cloud'||s.kind==='anticyclone'||s.wind<7)continue;
     const pt=f.point(s.lon,s.lat),x=((pt.x+.5)/f.width+1)%1,y=(pt.y+.5)/f.height,cs=Math.max(.09,Math.cos(s.lat*Math.PI/180));
     const nest=meshes?.get(s.id);g.uniform1f(v.meshWeight,nest?.weight??0);
     const rm=radiusOfMaximumWind(s),r=Math.max(2.5*rm,Math.min(s.radius*1.45,5*rm+(950-5*rm)*(nest?(nest.weight??1):0))),rx=r/(this.worldKm*cs),ry=r/((f.bottom-f.top)*6371*cs);
     if(nest){
       const x0=f.point(nest.bounds.west,nest.bounds.north),spanX=(nest.bounds.east-nest.bounds.west)/this.longitudeSpan,spanY=(nest.bottom-nest.top)/(f.bottom-f.top);
       g.uniform4f(v.footprint,(x0.x+.5)/f.width+spanX*.5,(x0.y+.5)/f.height+spanY*.5,spanX,spanY);
       for(let i=0;i<nest.n;i++){this.columnData[4*i]=nest.water[i];this.columnData[4*i+1]=nest.eyeWater?.[i]||0;this.columnData[4*i+2]=nest.convection[i];this.columnData[4*i+3]=nest.temperature[i];}
       g.texSubImage2D(g.TEXTURE_2D,0,0,0,nest.width,nest.height,g.RGBA,g.FLOAT,this.columnData);
     }else g.uniform4f(v.footprint,0,0,0,0);
     g.uniform4f(v.host,x,y,r,rm);g.uniform4f(v.state,s.wind*3.6,Math.sign(s.lat)||1,s.organization||0,s.eye||0);
     const c=s.eyewallCycle;
     g.uniform2f(v.walls,(c?.radius||0)/rm,c?.strength||0);
     g.uniform1f(v.innerWall,c?.inner??1);
     for(const shift of [0,...(this.periodic?(x<rx?[1]:x>1-rx?[-1]:[]):[])]){
       // The full-screen triangle would extend beyond a subrect; contributions
       // are exactly zero outside the physical radius in the fragment shader.
       const left=Math.floor((x-rx+shift)*this.width),bottom=Math.floor((y-ry)*this.height);
       g.scissor(left,bottom,Math.ceil((x+rx+shift)*this.width)-left,Math.ceil((y+ry)*this.height)-bottom);
       g.uniform4f(v.box,x-rx+shift,y-ry,2*rx,2*ry);
       g.bindFramebuffer(g.FRAMEBUFFER,this.forces.fb);g.uniform1i(v.deviations,0);this.draw();
       if(nest){g.bindFramebuffer(g.FRAMEBUFFER,this.deviations.fb);g.uniform1i(v.deviations,1);this.draw();g.bindFramebuffer(g.FRAMEBUFFER,this.thermo.fb);g.uniform1i(v.deviations,2);this.draw();}
     }
   }
   g.disable(g.BLEND);g.disable(g.SCISSOR_TEST);this.texture(4,this.forces.texture);
   const steps=Math.max(1,Math.ceil(dt/.1));
   for(let k=0;k<steps;k++){
     this.texture(2,this.a.texture);this.texture(8,null);g.bindFramebuffer(g.FRAMEBUFFER,this.predicted.fb);
     g.uniform1f(this.use(3).dt,dt/steps);this.draw();
     g.bindFramebuffer(g.FRAMEBUFFER,this.b.fb);this.texture(8,this.predicted.texture);
     const u=this.use(0);
     g.uniform1f(u.dt,dt/steps);g.uniform1f(u.clock,time-dt+(k+1)*dt/steps);
     g.uniform1f(u.first,init?1:0);this.draw();[this.a,this.b]=[this.b,this.a];
   }
   this.time=time;this.injection=f.injectionRevision;this.env=f.envRevision;
 }
 displayPass(){
   // Dynamics is complete. Reuse its force target for the raw samples.
   const g=this.gl,u=this.use(2);this.texture(4,null);g.bindFramebuffer(g.FRAMEBUFFER,this.forces.fb);g.viewport(0,0,this.width,this.height);
   this.texture(0,this.field);this.texture(2,this.a.texture);this.texture(9,this.deviations.texture);this.texture(10,this.thermo.texture);
   this.texture(5,this.palette); // texSubImage2D below writes to the active unit.
   const sun=solarPosition(this.time,this.seasonDay);
   g.uniform3f(u.solar,sun.lon,sun.sinDecl,sun.cosDecl);
   return u;
 }
 image(layer){
   const g=this.gl,u=this.displayPass();
   if(layer==='detector'){
     g.uniform1i(u.product,5);this.draw();
     return this.canvas.transferToImageBitmap();
   }
   if(layer!=='day-night'&&layer!=='cloud'&&this.paletteLayer!==layer){
     const rgba=enhancementTexture(layer);
     g.texSubImage2D(g.TEXTURE_2D,0,0,0,1024,1,g.RGBA,g.UNSIGNED_BYTE,rgba);this.paletteLayer=layer;
   }
   const product=layer==='day-night'?4:layer==='cloud'?0:layer==='convection'?1:layer==='infrared'?2:3;
   g.uniform1i(u.product,product);this.draw();
   g.bindFramebuffer(g.FRAMEBUFFER,null);this.texture(4,this.forces.texture);
   g.uniform1i(this.use(5).product,product);this.draw();
   return this.canvas.transferToImageBitmap();
 }
}
