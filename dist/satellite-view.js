import {MAX_NESTS} from './cloud-steps.js';
import {straightBitmapUpload} from './bitmap-alpha.js';
import {solarPosition} from './day-night.js?v=global-39';
import {uploadParcels,parcelGLSL} from './cloud-parcels.js';
import {InnerAtlas,innerGLSL} from './inner-columns.js';
import {ExposureAtlas,motionGLSL} from './cloud-motion.js';
import {project} from './map-math.js';
import {scanLightGLSL,visibleOpacityGLSL} from './cloud-shadow.js?v=cloud-material-49';

const north=project(0,85).y;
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
uniform vec4 plane,core[${2*MAX_NESTS}],grid[${2*MAX_NESTS}],state[${2*MAX_NESTS}],jet[${2*MAX_NESTS}];
uniform vec2 drift[${2*MAX_NESTS}];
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
vec4 skyAt(vec2 p){
  if(phase>=1.)return readSky(sky1,p,1);
  if(phase<=0.)return readSky(sky0,p,0);
  return mix(readSky(sky0,p,0),readSky(sky1,p,1),phase);
}
vec4 readAir(sampler2D columns,vec2 p,int i){
  vec2 sz=vec2(textureSize(columns,0));
  #ifdef LOCAL_FOOTPRINT
  return texture(columns,(sampleCell[i].zw+delta(p,origin[i].xy)*stepCell[i])/sz);
  #else
  return texture(columns,uv(p)*vec2(1.,1.-160./sz.y));
  #endif
}
${parcelGLSL}
${innerGLSL}
${motionGLSL}
${visibleOpacityGLSL}
${scanLightGLSL}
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
// Reconstruct a sloping volume, not a circular aperture. Rising parcels
// spread outwards with height. Trace a nadir ray from the top down through
// the transported condensate. Both where the ray first encounters cloud
// and how much low deck is visible depend on the local, uneven wall.
vec2 wallRay(sampler2D columns,vec2 ij,vec2 skew,int j,vec2 rel,vec2 tilt,float sub){
  float through=1.,height=0.;
  vec2 size=vec2(textureSize(columns,0));
  for(int i=0;i<8;i++){
    float z=1.-(float(i)+.5)*.125;
    vec3 cell=sub>=1.?innerSample(j,rel+tilt*(.19-z)):
      textureLod(columns,(ij+skew*(.19-z))/size,0.).rgb;
    if(sub>0.&&sub<1.)cell=mix(cell,innerSample(j,rel+tilt*(.19-z)),sub);
    float water=cell.x*cell.x*10.42;
    float high=smoothstep(.04,.74,cell.b);
    float fill=(1.-exp(-.79*water))*smoothstep(z-.16,z+.16,.25+.89*high);
    float intercepted=through*fill*.84;
    height+=intercepted*z;
    through-=intercepted;
  }
  return vec2(1.-through,height/max(.001,1.-through));
}
vec4 sampleSky(sampler2D sky,sampler2D columns,int offset,vec2 p,float age,out vec4 env,out vec4 wall,out vec3 flow,out vec4 exhaust,out float relief,out float fidelity,out vec3 volume){
  env=readAir(columns,p,offset/NESTS);
  vec2 point=p;
  wall=vec4(0.);
  flow=vec3(0.);
  exhaust=vec4(0.);
  relief=0.;
  fidelity=0.;
  volume=vec3(0.);
  float sum=0.,runnerUp=0.,vortex=0.;
  for(int n=0;n<NESTS;n++){
    int j=offset+n;
    vec4 s=state[j];
    if(s.w<.001)continue;
    vec4 h=core[j],g=grid[j];
    vec2 r=delta(p,h.xy+age*drift[j])*h.z;
    float len=length(r),q=len/h.w;
    if(len>1250.)continue;
    float omega=columnSpin(s.x/h.w,q);
    float mask=(1.-smoothstep(1.65,5.5,q))*s.w;
    vortex=max(vortex,mask);
    vec2 source=turn(age*omega)*r;
    point+=mask*((source-r)/h.z-age*drift[j]);
    vec2 ij=g.xy+source*g.zw;
    vec2 edge=abs(ij-vec2(abs(s.z),float(textureSize(columns,0).y)-80.))/80.;
    float weight=s.w*(1.-smoothstep(.49,.95,length(edge)));
    float rot=parcelSpin(s.x,h.w,len);
    float reach=clamp(.87*jet[j].z,680.,1220.);
    float influence=(1.-smoothstep(.56*reach,reach,len))*s.w;
    runnerUp=max(runnerUp,min(abs(flow.z),abs(rot*influence)));
    if(abs(rot*influence)>abs(flow.z)){
      flow=vec3(r,rot*influence);
      exhaust=jet[j];
    }
    if(weight<.001)continue;
    vec4 column=innerColumn(columns,ij);
    column.rb=movingColumn(j,r,q,column.rb);
    float sub=resolveInner(j,q);
    if(sub>0.)column.rgb=mix(column.rgb,innerSample(j,source/h.w),sub);
    float cloud=pow(column.r*255./79.,2.);
    float low=pow(column.g*255./450.,2.);
    // A legacy tile has cold-pool loading in A, not transported ice.
    float ice=s.z>0.?pow(column.a*1.5,2.):0.;
    // Two moving nests can cover the same column. Resolve the overlap
    // by proximity to the local updraft, never by storm creation order.
    float contribution=weight*weight/(1.+q*q);
    sum+=contribution;
    float share=contribution/sum;
    float columnHeight=weight*(column.b*.52+cloud/(cloud+2.)*.48);
    vec3 sampleVolume=vec3(0.,0.,ice*weight);
    float shell=visibleOpacity(cloud+ice,ice);
    // The opening is a measured loss of optical depth; the track's eye
    // index lags the wall by hours. Include elevated ice over the eye.
    float gap=exp(-2.8*cloud-1.65*ice);
    float inner=gap*(1.-smoothstep(.70,1.46,q));
    // A 15 km global detector pixel can span both the eye and eyewall.
    // Where an open eye is actually resolved, reconstruct its radiance
    // from the finer columns before scattering and the shadow ray pass.
    float coreQuality=weight*(1.-smoothstep(1.18,2.95,q));
    float flank=weight*sub*(1.-smoothstep(1.02,1.63,q));
    if(flank>.001){
      vec2 tilt=source*(clamp(.20*h.w,3.,9.)/max(len,.33*h.w));
      vec2 hit=wallRay(columns,ij,tilt*g.zw,j,source/h.w,tilt/h.w,sub);
      shell=mix(shell,max(hit.x,.47*shell),flank);
      sampleVolume.xy=vec2(hit.y,flank);
    }
    // Warm-core subsidence ventilates the high canopy. Actual low-level
    // condensate may remain below the inversion; no painted eye circle.
    float strength=weight*max(smoothstep(.008,.16,cloud+ice),sqrt(inner));
    wall=mix(wall,vec4(shell,low*weight,inner,strength),share);
    volume=mix(volume,sampleVolume,share);
    fidelity=mix(fidelity,coreQuality,share);
    relief=mix(relief,columnHeight,share);
  }
  // In the saddle between vortices, ease into the shared moving-air
  // field rather than jumping abruptly to a different rotation origin.
  flow.z*=1.-smoothstep(.67,.998,runnerUp/max(.0001,abs(flow.z)));
  vec2 wind=env.xy*255.-128.;
  point-=(1.-vortex)*age*wind*(cosh(p.y)/6371.)*inversesqrt(1.+dot(wind,wind)/14400.);
  return readSky(sky,point,offset/NESTS);
}
// Local shear coordinates for tangled, sweeping cloud sheets. Derivatives
// must be evaluated *before* changing cell IDs; otherwise a diagonal on a
// triangle boundary samples the coarsest mip for a single row of pixels.
const mat2 basisKm=mat2(322.,0.,-161.,279.);
vec3 shearFold(vec2 tile,vec2 local,vec2 shift,float hem,vec4 jet,float km){
  vec2 centre=basisKm*tile+shift;
  vec2 d=basisKm*local;
  float r=max(85.,length(centre));
  vec2 radial=centre/r;
  vec2 tangent=hem*vec2(-radial.y,radial.x);
  vec3 localAir=textureLod(grain,(tile+vec2(187.5,35.5))/41.,1.).gba-.5;
  float q=r/max(jet.z,120.);
  vec2 wind=tangent*max(.10,1.-.65*q)+radial*(.23+.81*localAir.x+.43*q)+.016*jet.xy;
  vec2 axis=wind*inversesqrt(.001+dot(wind,wind));
  float x=dot(d,axis),y=hem*dot(d,vec2(axis.y,-axis.x));
  y+=.5*x*x*clamp(.76+.73*localAir.z,.4,1.3)/max(274.,r);
  // The carrier drifts continuously along the local axis; only the short
  // departure below responds to wind changes, not the whole elapsed time.
  vec2 foot=vec2((x+time*21.)*(.29+.21*localAir.x),y)+localAir.xy*664.;
  vec3 body=textureLod(grain,foot/4200.,max(0.,log2(km/9.))).gba-.5;
  vec3 edge=textureLod(grain,(foot+5.1*body.yz)/1524.,max(0.,log2(km/3.2))).gba-.5;
  return .88*body+.64*edge;
}
vec3 shearCloud(vec3 flow,vec4 jet,vec2 disturbance,float km){
  vec2 shift=(vec2(37.,-52.)+jet.xy)*.8+vec2(42.*sin(.16*time),55.*cos(.13*time));
  vec2 p=flow.xy-shift+disturbance;
  vec2 cell=vec2(p.x/322.+.5*p.y/279.,p.y/279.);
  vec2 base=floor(cell),f=fract(cell);
  vec2 x=vec2(1.,0.),y=vec2(0.,1.),d=vec2(step(1.,f.x+f.y));
  vec3 w=vec3(abs(1.-f.x-f.y),abs(f.x-d.x),abs(f.y-d.y));
  if(d.x>.5)w.yz=w.zy;
  w=w*w;w*=inversesqrt(dot(w,w));
  float h=sign(flow.z);
  return w.x*shearFold(base+d,f-d,shift,h,jet,km)
    +w.y*shearFold(base+x,f-x,shift,h,jet,km)
    +w.z*shearFold(base+y,f-y,shift,h,jet,km);
}
// Short semi-Lagrangian departure with two overlapping parcels.
vec3 detrain(vec2 p,vec2 wind,float age,float cell){
  vec2 x=p-wind*age+mod(vec2(524.,897.)*cell,3921.);
  return octaves(x,12.1).gba;
}
vec3 anvilCurrent(vec2 p,vec2 wind){
  const float life=5.4;
  float cell=floor(time/life),age=time-life*cell,t=smoothstep(0.,life,age);
  vec3 a=detrain(p,wind,age,cell);
  vec3 b=detrain(p,wind,age-life,cell+1.);
  return mix(a,b,t)*inversesqrt(t*t+(1.-t)*(1.-t));
}
void main(){
  vec2 p=plane.xy+screen*plane.zw;
  float cs=1./cosh(p.y);
  float light=diurnal==0.?1.:smoothstep(-.10452846,.10452846,cs*sun.z*cos(p.x-sun.x)-tanh(p.y)*sun.y);
  float resolved=1.-smoothstep(4.,22.,scale*cs);
  vec4 e0,e1,w0,w1,j0,j1;vec3 m0,m1;
  float z0,z1,k0,k1;
  vec3 f0,f1;
  // A paused map, single recorded frame, or a completed blend needs just
  // one set of curved departures, subcolumns and slant paths.
  vec4 a,b;
  if(phase<1.)a=sampleSky(sky0,aux0,0,p,dt*phase,e0,w0,m0,j0,z0,k0,f0);
  if(phase>0.)b=sampleSky(sky1,aux1,NESTS,p,dt*(phase-1.),e1,w1,m1,j1,z1,k1,f1);
  if(phase<=0.){b=a;e1=e0;w1=w0;m1=m0;j1=j0;z1=z0;k1=k0;f1=f0;}
  if(phase>=1.){a=b;e0=e1;w0=w1;m0=m1;j0=j1;z0=z1;k0=k1;f0=f1;}
  vec3 volume=mix(f0,f1,phase);
  float fidelity=mix(k0,k1,phase);
  vec4 src=mix(a,b,phase);
  if(resolved<.001){result=src;columnData=vec4(0.);return;}
  vec4 env=mix(e0,e1,phase),wall=mix(w0,w1,phase);
  // A missing nest has no meaningful relative coordinates. Feather its
  // influence, not the cyclone's position from/to the origin of the map.
  float h0=step(.000001,abs(m0.z)),h1=step(.000001,abs(m1.z));
  vec3 motion=mix(m0,m1,phase);
  if(h0!=h1)motion.xy=h0>0.?m0.xy:m1.xy;
  vec2 km=p*6371.;
  // Hand over moving parcels smoothly, never reseed per display frame.
  vec2 v=env.xy*255.-128.;
  vec2 wind=v*inversesqrt(1.+dot(v,v)/400.);
  float attached=smoothstep(.004,.063,abs(motion.z));
  // Outside the blend the unused set of parcel samples has zero weight.
  vec4 ambient=attached<1.?parcelsAt(km,wind,0.,time):vec4(0.);
  bool hasNest=abs(motion.z)>.001;
  vec4 local=hasNest?parcelsAt(motion.xy,vec2(0.),motion.z,time):ambient;
  vec4 tex=mix(ambient,local,attached);
  float radius=length(motion.xy);
  float speed=abs(motion.z)*radius;
  float strain=smoothstep(2.,36.,speed)*smoothstep(45.,195.,radius);
  vec4 feeder=hasNest?mix(ambient,rainCells(motion,time),smoothstep(.001,.042,abs(motion.z))):ambient;
  tex=mix(tex,feeder,(.48+.32*local.x)*strain);
  vec4 outflow=h0==h1?mix(j0,j1,phase):(h0>0.?j0:j1);
  float plume=smoothstep(.001,.024,abs(motion.z))*smoothstep(7.,48.,outflow.w)
    *smoothstep(.03,.16,volume.z+.069*smoothstep(.43,.70,env.w));
  vec3 ice=plume>.001?outflowStreak(motion,outflow,time):vec3(0.);
  float fingers=smoothstep(-.22,.32,.96*feeder.x-.54*local.w+.87*tex.y+.39*ice.z);
  plume*=.65+.35*fingers;
  ice=mix(vec3(tex.z,feeder.y,tex.w),ice,.69+.29*fingers);
  float vent=wall.z*wall.w;
  // A cell rim follows the horizontal parcel displacement. This changes
  // where the boundary lies, not the contrast of individual bright pixels.
  float edge=resolved*(1.-smoothstep(.055,.8,abs(motion.z)));
  vec2 deltaKm=(tex.xy+.062*tex.zw+plume*.16*ice.xy)*29.*edge;
  vec2 rim=p+deltaKm/6371.;
  vec4 displaced=skyAt(rim);
  src=mix(src,displaced,.82*edge);
  // A transported high deck extends downwind, above the local cells.
  float veil=(1.-attached)*smoothstep(.12,.67,env.w)*smoothstep(3.,14.,length(wind));
  if(veil>.001){
    vec2 trail=(wind+1.67*tex.zw)*(2.1/6371.);
    vec2 parcel=rim-trail;
    vec4 up=skyAt(parcel);
    parcel-=trail;
    vec4 far=skyAt(parcel);
    src=mix(src,up*.68+far*.32,veil*(.42+.19*tex.z));
  }
  // At night the observer encodes a translucent clear-sky backing. Remove
  // it before processing parcels or a clear ocean becomes a sheet of cloud.
  float clearSky=.82*(1.-light);
  float sourceCloud=clamp((src.a-clearSky)/(1.-clearSky),0.,1.);
  float opacity=mix(sourceCloud,wall.x,max(fidelity,wall.w*(.76+.24*sqrt(wall.z))));
  // Small parcels can break a translucent margin, never emboss a solid
  // anvil. Preserve the observer's cloud-top illumination and cast shadows.
  // Separate the bright diffusely scattering shield from fields of
  // broken cumulus. Limit exposed returns to partly filled footprints.
  float relief=mix(z0,z1,phase);
  float dense=smoothstep(.735,.913,opacity)*smoothstep(.29,.61,max(relief,.64*env.w));
  float margin=(1.-max(dense,smoothstep(.58,.94,opacity)*smoothstep(.25,.7,relief)))*(1.-vent);
  // Break up the subpixel liquid path, not the opacity after a hard
  // threshold. A thin spiral with 5–15% beam filling used to lose nearly
  // all of its water here, even with a saturated boundary layer.
  float pocket=2.5*tex.x+1.24*tex.z+1.32*tex.w;
  vec2 puffs=vec2(0.);
  if(margin>0.){
    float capture=smoothstep(.028,.155,abs(motion.z));
    float swept=smoothstep(.10,.59,opacity+.23*feeder.x+.13*local.x);
    capture=mix(capture,attached,.46*swept);
    if(capture<1.)puffs=streetCells(km,wind,0.,time);
    if(capture>0.){
      vec2 streets=turn(-.78*log(1.+radius/185.)*sign(motion.z))*motion.xy;
      float spin=motion.z/(1.+abs(motion.z)*.46);
      puffs=mix(puffs,streetCells(streets,vec2(0.),spin,time),capture);
    }
  }
  // Integrate the exposed shallow cells separately from the lofted ice.
  // Scale unresolved liquid path in optical-depth space. A partly filled
  // footprint can show open water, scattered towers and filaments of ice.
  float path=-log(max(.0001,1.-opacity));
  float fingersIce=smoothstep(-.25,.36,.78*ice.x-.54*ice.y+.46*volume.z);
  float icePath=min(.81*path,.72*volume.z+plume*fingersIce*.59*opacity);
  float sheets=exp(clamp(1.1*ice.x+1.13*ice.y+.64*ice.z-.19,-3.3,1.15));
  float liquid=path-icePath;
  float variation=.65*pocket+.31*puffs.y+.28*tex.w+.39*tex.y;
  float plumePath=exp(clamp(.98*variation-.16,-2.9,1.17));
  float scatter=mix(.54,.88,smoothstep(.06,.79,opacity));
  float clump=exp(clamp(1.01*puffs.y+1.05*tex.z-.21,-2.,.98));
  float energy=smoothstep(.27,.78,2.*relief+.46*attached+env.w*.57+.39*tex.y);
  float high=icePath*mix(clump,sheets,plume)+liquid*scatter*mix(plumePath,clump,.18+.27*opacity);
  float convectiveLift=smoothstep(.2,.61,relief);
  float lofted=max(convectiveLift,.63*smoothstep(.57,.91,env.w));
  float towers=smoothstep(.19,.68,relief)*smoothstep(.34,.74,opacity);
  float optical=mix(1.-exp(-high*(.53+.47*energy+.41*towers)),opacity,1.-margin);
  optical+=optical*(1.-optical)*(.08+.16*energy+.14*lofted)*smoothstep(.13,.9,opacity);
  float supply=env.z*(1.+.9*feeder.x+.76*tex.y);
  float moist=smoothstep(.03,.67,supply+.41*tex.w+.83*opacity+.28*feeder.x);
  float breakup=smoothstep(.025,.39,opacity)*(1.-smoothstep(.29,.81,opacity));
  float wet=max(0.,puffs.x*(1.+.73*feeder.x+.39*tex.z)+.011*puffs.y);
  float band=smoothstep(-.18,.27,.65*puffs.y+.82*feeder.y+.57*tex.y+.33*tex.x+.15*(moist-.65));
  float parcels=wet*(.37+1.06*band);
  float head=max(0.,parcels-.145+.073*band+.021*moist+.03*breakup);
  float returns=.70*(1.-exp(-head*(7.5+7.*breakup)));
  float below=1.-smoothstep(.11,.72,opacity);
  float cover=mix(.68+.25*smoothstep(.16,.82,opacity+.24*tex.z),.87,attached);
  float lower=returns*margin*(1.-fidelity)*moist*below*cover;
  float exposed=(1.-fidelity)*margin*smoothstep(.026,.26,opacity)*(1.-smoothstep(.38,.74,opacity));
  float humidity=smoothstep(.08,.68,env.z+.34*opacity);
  float tower=1.-exp(-7.4*max(0.,parcels-.027+.01*tex.z));
  float parcel=smoothstep(-.21,.25,.63*feeder.y+.77*tex.y+.66*puffs.y-.37*tex.w);
  lower+=(1.-lower)*exposed*tower*mix(.3,1.,humidity)*(.43+.57*parcel);
  float bulk=clamp(.46+1.23*pocket+.63*puffs.y+.51*feeder.w,0.,1.);
  float diffuse=(1.-exp(-.96*icePath*mix(1.,sheets,.94)));
  float coverA=(1.-exp(-liquid*(.16+bulk*bulk*1.31)));
  float sheet=1.-(1.-coverA)*(1.-diffuse);
  optical=mix(optical,sheet,exposed*(1.-smoothstep(.47,.84,opacity))*.79*smoothstep(.015,.041,abs(motion.z)));
  // Residence integral over source columns, traced opposite the upper
  // level branch. Dilution and settling thin downstream laminae.
  float aloft=smoothstep(.001,.023,abs(motion.z))*smoothstep(10.,64.,outflow.w);

  if(aloft>.001&&fidelity<.999&&radius>46.){
    float q=clamp(radius/max(100.,outflow.z),0.,1.);
    vec2 normal=motion.xy/max(92.,radius);
    vec2 tangent=sign(motion.z)*vec2(-normal.y,normal.x);
    float u=outflow.w*(1.-q*q)*(1.-q*q);
    vec2 flow=outflow.xy+u*(normal+.83*q*tangent);
    vec3 crossWind=anvilCurrent(motion.xy,.61*outflow.xy+.27*flow);
    vec2 anchor=motion.xy-.14*radius*crossWind.zy-outflow.xy*radius*.014;
    vec2 arc=turn(-sign(motion.z)*2.16*log(1.+length(anchor)/82.))*anchor;
    arc+=crossWind.xz*11.2;
    vec3 lanes=octaves(arc+vec2(43.,21.),8.3).gba;
    vec3 threads=octaves(arc+lanes.yz*6.,3.35).gba;
    // Redistribute only the transported optical path. Screen alpha in a
    // distant column includes night tint AND low clouds: neither contains
    // information about ice arriving in this column.
    vec3 front=shearCloud(motion,outflow,7.*lanes.zy+2.*tex.xy+12.*crossWind.xy,scale*cs);
    float jetFlux=dot(normal,outflow.xy)/(8.+length(outflow.xy));
    float shear=length(outflow.xy)/(22.+length(outflow.xy));
    float exposure=aloft*(1.-fidelity)*smoothstep(46.,174.,radius)*(1.-.83*dense);
    float fibre=.80*front.x+.39*front.z+.89*lanes.z+.67*crossWind.z+.43*threads.y+.46*ice.y;
    float depth=clamp(.81+.35*jetFlux+.21*shear+fibre,.12,1.93);
    float veilPath=min(path,.84*volume.z+.40*plume*path);
    // Prefer long, optically thin streaks in the exhaust. The density
    // comes from transported ice; texture cannot fill a clear column.
    float strand=smoothstep(-.49,.39,.77*lanes.x+.53*front.x+.36*threads.y+.52*ice.x+.41*fibre);
    float loft=(1.-exp(-veilPath*depth*(.74+1.73*strand)))*(1.-optical);
    optical+=loft*exposure;
    optical*=1.-exposure*.34*smoothstep(.08,.91,-fibre-.32*jetFlux)*(1.-smoothstep(.32,.88,opacity));
  }
  if(wall.y>0.&&opacity<.998){
    float cells=boundaryRolls(motion.xy,motion.z*1.62,time);
    float path=wall.y*mix(.43,1.,max(fidelity,vent))*exp(2.62*cells-.27);
    lower+= (1.-lower)*(1.-exp(-6.4*path));
  }
  vec3 color=mix(vec3(.81,.83,.88),src.rgb/max(.01,src.a),smoothstep(.015,.19,src.a));
  float shield=max(dense,smoothstep(.49,.94,optical));
  color=mix(color,vec3(.987,.992,1.),max(.596*shield,.51*fidelity));
  // A coherent updraft lifts the anvil, rather than embossing every tiny
  // ice crystal. Retain a little fine relief on the steep inner slopes.
  float lift=smoothstep(.27,.74,relief)*optical;
  float turrets=lift*smoothstep(-.06,.45,tex.z+.48*tex.w+.22*tex.x);
  float z=relief-.27*vent+.035*tex.y*wall.w+.094*turrets;
  vec2 lit=-scanLight(-tanh(p.y),cs,sun.yz).xy;
  if(diurnal>.5)lit=vec2(sin(p.x-sun.x)*sun.z,tanh(p.y)*cos(p.x-sun.x)*sun.z+cs*sun.y);
  // A shallow cumulus cell and the anvil share the same sun.
  float side=dot(vec2(dFdx(lower),-dFdy(lower)),lit);
  float lowLit=1.-.23*max(0.,-side)/(max(.31,scale*cs)+abs(side));
  float slope=dot(vec2(dFdx(z),-dFdy(z)),lit)*12./max(.65,scale*cs);
  float depth=mix(.065,.008,shield)*(tex.x+.52*tex.z+.45*tex.w);
  float brightness=.964+.024*lofted-.019*vent+depth+.014*turrets;
  float upwelling=smoothstep(.45,.99,opacity);
  float reflectance=smoothstep(.23,.82,relief);

  float mound=attached*(textureLod(grain,(motion.xy+vec2(17.,38.)*time)/13842.,0.).g-.5);
  brightness+=shield*(.023*tex.x+.013*tex.y-.048+.087*(reflectance-.42)+.052*mound);
  brightness+=.011*upwelling;
  brightness+=.006*volume.y+.004*wall.w*shield-.017*tex.y*(1.-lofted);
  brightness+=plume*(.062*ice.x+.036*ice.y)*(.08+.92*(1.-dense));
  vec3 roof=clamp(color*brightness+mix(.149,.087,shield)*slope/(1.+abs(slope)),0.,1.)*optical;
  // Diffuse light scattered from a sunlit inner wall reaches even a clear
  // eye. Use the height gradient rather than a constant dark circular disc.
  // At the centre the wall surrounds the observer. Opposite directions
  // cancel there; a unit radial vector would flip across a single texel.
  float scatterSpan=max(13.,6.*scale*cs);
  float scattered=dot(motion.xy,lit)*inversesqrt(dot(motion.xy,motion.xy)+scatterSpan*scatterSpan)
    /max(.001,length(lit));
  float wallLight=smoothstep(.04,.79,optical+.38*volume.x);
  float haze=max(vent,fidelity)
    *(.092+.083*wallLight+.087*scattered+.105*lower)*(1.-lower);
  vec3 lowColor=mix(vec3(.993,.985,.962),vec3(.91,.935,.962),fidelity)*lowLit;
  vec3 base=(lowColor*lower+haze*vec3(.96,.97,1.))*(1.-optical);
  lower=clamp(lower+haze,0.,1.);
  roof=mix(roof,vec3(optical),.22*fidelity*smoothstep(-.45,.34,scattered));
  roof+=optical*(1.-optical)*(1.-fidelity)*vec3(.130,.037,-.068);
  vec4 composed=vec4(roof+base,optical+lower*(1.-optical));
  if(light<1.){
    // Retain the measured thermal return. Redistribute cloud cover and
    // brightness within a footprint using the same moving columns as by day.
    // No visible-light cast shadows or white daylight fill at night.
    vec3 sea=vec3(6.,17.,32.)/255.;
    vec3 measured=(src.rgb-sea*clearSky*(1.-sourceCloud))/max(.045,sourceCloud);
    float observed=clamp((measured.r-.404)/.545,0.,1.);
    float column=mix(clamp(relief,0.,1.),volume.x,volume.y);
    float cloudTop=mix(observed,column,.35*max(wall.w,fidelity));
    float detail=(.058*tex.x+.035*tex.z+.027*tex.w+.06*turrets)*(.95-.42*shield);
    float cold=clamp(cloudTop+detail,0.,1.);
    vec3 tint=(vec3(103.,120.,145.)+cold*vec3(139.,126.,105.))/255.;
    float highCover=clamp(mix(sourceCloud,optical,.92)*mix(1.,.45+.55*cold,fidelity),0.,1.);
    highCover=max(highCover,lower*.28*(1.-optical));
    vec4 night=vec4(tint*highCover+sea*.82*(1.-highCover),.82+.18*highCover);
    composed=mix(night,composed,light);
  }
  result=mix(src,composed,resolved);
  // A shallow moving cell underneath the shield cannot punch a trench
  // through the overlying ice. Only a ventilated core lowers the canopy.
  float canopy=env.w*20.*(1.-max(vent,fidelity*(1.-optical)));
  float topKm=max(canopy,(3.1+14.2*max(0.,relief))*wall.w);
  float loft=clamp(volume.x+.18*(tex.x+.54*tex.z)*volume.x*(1.-volume.x),0.,1.);
  topKm=mix(topKm,1.25+16.6*loft,volume.y);
  // Sub-pixel optical variations are not mountain-sized protrusions.
  // High anvils are near the equilibrium level; only the most buoyant
  // overshoots cast a shadow across their diffuse upper surface.
  float bump=.58*tex.x+.32*tex.z+.36*turrets+.82*lift*smoothstep(.26,.55,tex.z+.35*tex.x);
  columnData=vec4(clamp((topKm+bump)/20.,0.,1.),optical,lower,light*resolved);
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
${scanLightGLSL}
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
  vec3 light=scanLight(sl,cs,sun.yz);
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
    vec3 h=texture(heights,uv+d*stepUV).rgb;
    float lowHeight=1.+1.5*h.z;
    land=max(land,h.z*smoothstep(.18,1.46,lowHeight-d*slope-1.6*here.b)*.77);
    // A grazing solar ray sees the optically thin lip before a vertical
    // observer sees the mean scattering height. Do not raise the receiver.
    float lip=clamp(16.8-20.*h.x,0.,5.)*smoothstep(.14,.72,h.y)*smoothstep(.12,.32,h.x);
    float head=20.*h.x+lip*.68-d*slope;
    float soft=.72+.043*d;
    cloud=max(cloud,h.y*smoothstep(.15,soft+1.1,head-lip*.68-receiver));
    land=max(land,h.y*smoothstep(.1,soft+1.3,head-1.1*here.b));
  }
  // Convert vertical transmittance to the solar slant path once per ray.
  vec2 blocked=1.-pow(max(vec2(.001),1.-vec2(cloud,land)),vec2(1./max(.15,light.z)));
  cloud=blocked.x;land=blocked.y;
  float radius=min(max(2.*km,7.),pad*km*.48);
  float facing=(heightAt(uv-stepUV*radius)-heightAt(uv+stepUV*radius))/(2.*radius);
  float direct=here.a*smoothstep(.01,.24,light.z);
  float diffuse=horizontal*.17*facing/(.21+abs(facing));
  float diffuseFill=smoothstep(9.,15.,receiver)*smoothstep(.74,.98,here.y);
  float shade=direct*smoothstep(.12,.79,here.y)*(.28*cloud-diffuse)*(1.-.66*diffuseFill);
  float nearStep=max(1.45,1.1*km);
  // Lateral diffusion by multiple scattering in an ice canopy. The mean
  // free path shrinks at a sharp wall; never mix ocean into the canopy.
  float ii=smoothstep(.63,.966,here.y)*(1.-smoothstep(3.,10.,km));
  if(ii>.001){
    vec2 reach=vec2(max(.8,2.7/km))/size;
    vec4 x=texture(cloudColor,uv+reach),y=texture(cloudColor,uv-reach);
    vec4 z=texture(cloudColor,uv+vec2(reach.x,-reach.y)),w=texture(cloudColor,uv-vec2(reach.x,-reach.y));
    float mask=smoothstep(.67,.96,min(min(x.a,y.a),min(w.a,z.a)));
    vec4 near=(x+y+z+w)*.25;
    col.rgb=mix(col.rgb,near.rgb*(col.a/max(.01,near.a)),ii*mask*.6);
    shade*=1.-.41*ii*mask;
  }
  float nearby=(heightAt(uv-stepUV*nearStep)-heightAt(uv+stepUV*nearStep))/(2.*nearStep);
  float face=clamp(nearby,-2.8,2.8);
  float normalLight=(light.z+horizontal*face)/sqrt(1.+face*face);
  float shaded=clamp(light.z-normalLight,-.32,1.);
  shade+=.215*direct*shaded*smoothstep(.1,.83,here.y)*(1.-.64*diffuseFill);
  col.rgb*=vec3(1.)-shade*vec3(1.,.91,.76);
  float shadow=direct*land*(1.-here.y)*(1.-.29*here.b);
  // Irradiance below a tall wall comes from the visible sky as well as
  // the direct beam. The same test shades slots between two cloud banks.
  float occlusion=0.;
  if(here.y<.94 && here.b>.02){
    vec2 crossSun=vec2(-ray.y,ray.x)/(size*km);
    vec2 a=stepUV*radius,b=crossSun*radius;
    vec4 rim=max(vec4(0.),vec4(heightAt(uv-a),heightAt(uv+a),heightAt(uv-b),heightAt(uv+b))-1.2);
    occlusion=dot(rim*rim/(rim*rim+radius*radius),vec4(.25));
  }
  float ambient=occlusion*here.b*direct*(1.-smoothstep(.0,.94,here.y));
  col.rgb*=1.-vec3(.39,.332,.256)*shadow-vec3(.16,.14,.10)*ambient;
  // Premultiplied: the dark, translucent layer must also attenuate the
  // underlying map in a pixel containing NO visible cloud.
  float a=(1.-col.a)*.48*shadow;
  color=vec4(min(vec3(col.a),col.rgb)+vec3(.008,.020,.046)*a,col.a+a);
}`;

export class SatelliteView{
  constructor(seed,local=false,surface=null){
    const canvas=this.canvas=surface??document.createElement('canvas');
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
    if(local)this.buildPass=build;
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
    for(const name of ['phase','scale','time','dt','top','sun','diurnal','plane','grid','state','core','drift','jet']){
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
    uploadParcels(g,seed);
    this.inner=new InnerAtlas(g,program,7);
    this.steps=new ExposureAtlas(g,program);
    this.grid=new Float32Array(8*MAX_NESTS);this.core=new Float32Array(8*MAX_NESTS);this.state=new Float32Array(8*MAX_NESTS);
    this.jet=new Float32Array(8*MAX_NESTS);
    this.drift=new Float32Array(4*MAX_NESTS);
  }
  upload(i,sky,data,shared=false){
    const g=this.g,t=this.textures;
    // A still exposure (including the globe) has two sampler slots but
    // only one sky/field pair. Keep separate storage for subsequent frames.
    const source=shared?0:i;
    g.activeTexture(g.TEXTURE0+i);g.bindTexture(g.TEXTURE_2D,t[source]);
    g.activeTexture(g.TEXTURE2+i);g.bindTexture(g.TEXTURE_2D,t[source+2]);
    if(this.images[i]===sky&&(!i||this.shared===shared))return;
    if(i)this.shared=shared;
    this.images[i]=sky;
    g.pixelStorei(g.UNPACK_PREMULTIPLY_ALPHA_WEBGL,false);
    this.inner.upload(g,i,data.meshes);
    if(shared){
      for(const a of [this.core,this.grid,this.state,this.jet])a.copyWithin(4*MAX_NESTS,0,4*MAX_NESTS);
      return;
    }
    g.activeTexture(g.TEXTURE2+i);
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
    for(let n=0;n<MAX_NESTS;n++){
      const k=4*(i*MAX_NESTS+n),s=data.meshes[n];
      if(!s){this.state[k+3]=0;continue}
      this.core.set([s.x,s.y,s.km,s.rm],k);
      this.grid.set([s.px,s.py,1/(s.dx*s.km),1/(s.dy*s.km)],k);
      this.state.set([s.wind,s.eye,(s.jet?1:-1)*(80+160*n),s.weight],k);
      this.jet.set(s.jet??[0,0,950,Math.min(82,.40*Math.abs(s.wind))*s.weight],k);
    }
  }
  drawPlate(ctx,{a,b,t},left,top,span,samples){
    const k=1800/span,x=(-Math.PI-left)*k,y=(north-top)*k;
    const box={a:{x,y},b:{x:x+2*Math.PI*k,y:y-2*north*k}};
    const previous=a||b,current=b||a;
    this.draw(ctx,{previous,current,prior:previous.aux,channels:current.aux,alpha:t,layer:'cloud'},
      box,1800,1350,samples/1800);
  }
  draw(ctx,frame,box,width,height,dpr,target=null){
    const g=this.g,c=this.canvas,u=this.uniforms;
    if(g.isContextLost())throw Error('GL context lost');
    const {previous,current,channels,prior,alpha,layer}=frame;
    if(this.images[1]===previous&&this.images[0]!==previous){
      this.images.reverse();
      this.inner.shift();
      for(const k of [0,2])[this.textures[k],this.textures[k+1]]=[this.textures[k+1],this.textures[k]];
      for(const array of [this.core,this.grid,this.state,this.jet])array.copyWithin(0,4*MAX_NESTS);
      this.images[1]=null;
    }
    this.upload(0,previous,prior);
    this.upload(1,current,channels,previous===current&&prior===channels);
    const density=Math.min(dpr,Math.sqrt(2304000/(width*height)));
    const w=Math.ceil(width*density),h=Math.ceil(height*density);
    if(!target&&(w!==c.width||h!==c.height)){c.width=w;c.height=h}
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
    this.inner.bind(g);
    this.steps.bind(g,frame.exposures,prior.meshes,channels.meshes);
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
      this.drift[2*i]=this.drift[2*(MAX_NESTS+j)]=(dx-2*Math.PI*Math.round(dx/(2*Math.PI)))/dt;
      this.drift[2*i+1]=this.drift[2*(MAX_NESTS+j)+1]=(b.y-a.y)/dt;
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
    g.uniform4fv(u.jet,this.jet);
    g.drawArrays(g.TRIANGLES,0,3);
    g.bindFramebuffer(g.FRAMEBUFFER,target);g.viewport(0,0,w,h);
    g.useProgram(this.lighting);camera(this.lightUniforms);
    g.uniform1f(this.lightUniforms.pad,pad);
    g.drawArrays(g.TRIANGLES,0,3);
    if(target)g.bindFramebuffer(g.FRAMEBUFFER,null);
    if(ctx)ctx.drawImage(c,0,0,width,height);
  }
  dispose(){this.g.getExtension('WEBGL_lose_context')?.loseContext()}
}
