import {random} from './simulation.js?v=eye-42';
import {marineCells} from './marine-cells.js';

// A periodic, band-limited spectrum for variability BELOW the grid scale.
// Store several octaves together: no noise generation or CPU readback per
// frame. No cloud geometry or photographic data is stored in this texture.
let lastSeed,atlas;
export function adoptParcels(seed,data){
  if(data?.byteLength===512*512*4){atlas=data;lastSeed=seed;}
}
export function parcelAtlas(seed) {
  if(atlas?.byteLength&&seed===lastSeed)return atlas;
  const n=512, rng=random(seed^0x4cc8b), data=new Uint8Array(n*n*4);
  marineCells(random(seed^0xd00551),data);
  // Keep the existing seed sequence of the upper layers independent.
  for(let i=0;i<data.length;i+=4)rng();
  const sums=new Float32Array(n*n*3);
  const weights=[
    [1,.15,.26],[.93,.26,.52],[.72,.47,.86],
    [.52,.76,1],[.40,1,.55],[.27,.78,.32]
  ];
  // Wrap each octave exactly. Use independent components to displace
  // parcels in both axes instead of repeating a single scalar emboss.
  for(let k=0;k<weights.length;k++){
    const cell=32>>k,m=n/cell,mask=m-1;
    const grid=Float32Array.from({length:m*m*3},()=>rng()-.5);
    for(let y=0,j=0;y<n;y++){
      const a=y/cell,lo=Math.floor(a),hi=(lo+1)&mask;
      let v=a-lo;v*=v*(3-2*v);
      for(let x=0;x<n;x++){
        const b=x/cell,l=Math.floor(b),r=(l+1)&mask;
        let u=b-l;u*=u*(3-2*u);
        for(let c=0;c<3;c++,j++){
          const top=grid[(lo*m+l)*3+c]*(1-u)+grid[(lo*m+r)*3+c]*u;
          const bottom=grid[(hi*m+l)*3+c]*(1-u)+grid[(hi*m+r)*3+c]*u;
          sums[j]+=weights[k][c]*(top*(1-v)+bottom*v);
        }
      }
    }
  }
  for(let i=0,j=0;i<data.length;i+=4)for(let c=1;c<=3;c++,j++)
    data[i+c]=Math.min(255,Math.max(0,Math.round(127.5+132*sums[j])));
  lastSeed=seed;atlas=data;
  return data;
}
export function uploadParcels(g,seed){
  // All four channels are independent fields; A is NOT an opacity mask.
  g.pixelStorei(g.UNPACK_PREMULTIPLY_ALPHA_WEBGL,false);
  g.texImage2D(g.TEXTURE_2D,0,g.RGBA8,512,512,0,g.RGBA,g.UNSIGNED_BYTE,parcelAtlas(seed));
  g.generateMipmap(g.TEXTURE_2D);
  g.texParameteri(g.TEXTURE_2D,g.TEXTURE_WRAP_S,g.REPEAT);
  g.texParameteri(g.TEXTURE_2D,g.TEXTURE_WRAP_T,g.REPEAT);
  g.texParameteri(g.TEXTURE_2D,g.TEXTURE_MIN_FILTER,g.LINEAR_MIPMAP_LINEAR);
}

// Share parcel coordinates between reflective and thermal sensors. World
// wavelengths close around the antimeridian; the inner solution translates
// with its own centre. Origins overlap in time so the small scales evolve
// without resetting every cycle or swimming around during a pan.
export const parcelGLSL=`
mat2 turn(float a){float c=cos(a),s=sin(a);return mat2(c,s,-s,c);}
vec4 octaves(vec2 coord,float km) {
  float period=floor(40030.174/(512.*km)+.5)/40030.174;
  vec2 uv=coord*vec2(period,1./(512.*km));
  return textureGrad(grain,uv,dFdx(uv),dFdy(uv))-.5;
}
vec4 columnParcel(vec2 loc,vec2 v,float spin,float age,vec2 phaseShift){
  vec2 trail=turn(spin*age)*(loc-v*age)+phaseShift;
  vec3 cell=octaves(trail,5.6).gba;
  vec2 w=trail+cell.xz*22.;
  vec3 mid=octaves(w,1.88).gba;
  vec2 midKm=w+mid.xz*4.6;
  vec3 fine=octaves(midKm,.51).gba;
  return vec4(.68*cell.x+.67*mid.x+.38*fine.y,
              .59*cell.z+.64*mid.z+.57*fine.x,
              .64*fine.z+.48*fine.y+.46*mid.y+.41*cell.y,
              .77*mid.x+.39*mid.y+.55*fine.x);
}
vec4 parcelsAt(vec2 loc,vec2 v,float spin,float hour){
  const float life=1.36;
  float bin=floor(hour/life),a=hour-life*bin,t=smoothstep(0.,life,a);
  vec2 offset=mod(vec2(731.,1241.)*bin,4093.);
  vec2 other=mod(vec2(731.,1241.)*(bin+1.),4093.);
  vec4 x=columnParcel(loc,v,spin,a,offset);
  vec4 y=columnParcel(loc,v,spin,a-life,other);
  return mix(x,y,t)*inversesqrt(t*t+(1.-t)*(1.-t));
}
// Mesoscale advection uses height-dependent differential rotation.
// No mask at the eye wall: inside the RMW the air approaches solid rotation.
float parcelSpin(float peak,float rm,float range){
  float q=range/max(.5,rm);
  return peak*.32/(rm*pow(1.+q*q*.68,.76));
}
// Tangential strain in the return flow draws out a moist parcel along
// a streamline. Deform coordinates, never add water at a given bearing.
vec4 rainCells(vec3 motion,float hour){
  float r=length(motion.xy);
  float shear=log(1.+r/78.)*sign(motion.z);
  vec2 curved=turn(-1.86*shear)*motion.xy;
  vec4 streak=parcelsAt(curved*.75,vec2(0.),motion.z,hour);
  return streak;
}
// Detrain ice along the diverging upper branch. The inverse deformation
// compresses the radial coordinate while preserving the angular one.
// Streamlines turn away from the low-level circulation. Translate their
// origin downshear instead of stretching the whole cloud in one direction.
vec3 exitPlume(vec2 p,float signLat,vec4 outflow,float age,float id){
  float d=length(p), q=clamp(d/max(100.,outflow.z),0.,1.);
  float speed=outflow.w*(1.-q*q)*(1.-q*q);
  vec2 adv=p*(1.-age*speed/max(110.,d))-outflow.xy*(age+.0027*d);
  vec2 origin=mod(vec2(775.,323.)*id,2423.);
  // Fine radial streamers detach from the upper branch and gradually
  // turn sideways. Shorter filaments in the turbulent, lofting region.
  vec2 bent=turn(-signLat*.27*length(adv)/max(290.,outflow.z))*adv;
  bent+=octaves(bent,4.5).ga*9.2;
  vec2 r=bent*pow(1.+dot(bent,bent)/(90.*90.),-.392);
  vec3 billow=octaves(r+origin,1.34).gba;
  r+=origin+billow.zx*1.23;
  vec3 strands=octaves(r,.343).gba;
  vec3 wisps=octaves(r+strands.xz*.27,.179).gba;
  return .62*billow+.87*strands+.43*wisps;
}
vec3 outflowStreak(vec3 pos,vec4 jet,float t){
  float i=floor(t*.68),age=t-i/.68,a=smoothstep(0.,1./.68,age);
  vec3 x=exitPlume(pos.xy,sign(pos.z),jet,age,i);
  vec3 y=exitPlume(pos.xy,sign(pos.z),jet,age-1./.68,i+1.);
  return mix(x,y,a)*inversesqrt(a*a+(1.-a)*(1.-a));
}
// Subcolumns smaller than a feeder cloud: a maritime cloud street is
// narrow along the cross-wind axis and broken along the wind. Each
// generation advects at the boundary-layer speed, not the anvil speed.
// Three overlapping footprints share airmass coordinates, not screen
// pixels. Wrap lattice columns along the meridian and preserve the mip
// footprint at triangle edges so the swaths have no hard tile boundaries.
float seaPatch(vec2 cell,vec2 relative,vec2 dx,vec2 dy,vec2 flow){
  vec3 hash=fract(vec3(mod(cell.x,281.),mod(cell.y,251.),cell.y)*vec3(.1049,.1811,.0956));
  hash+=dot(hash,hash.yzx+29.137);
  hash=fract((hash.xxy+hash.yzz)*hash.zyx);
  mat2 basis=turn(hash.z*6.28318530718)*mat2(143.,0.,-65.,124.)*(.0067+.0071*hash.x);
  // Local strain follows the wind, without projecting a global position
  // onto a moving direction (which would make distant cells jump).
  basis*=mat2(1.)-.6*outerProduct(flow,flow);
  return textureGrad(grain,basis*relative+hash.xy,basis*dx*.4,basis*dy*.4).r;
}
vec2 fragments(vec2 pos,vec2 v,float spin,float t,float id){
  vec2 p=turn(spin*t)*(pos-v*t)+mod(vec2(351.,183.)*id,2021.);
  vec3 a=octaves(p,6.78).gba;
  p+=a.xz*3.;
  vec2 lattice=vec2(p.x*(281./40030.174)+p.y/273.,p.y/124.);
  vec2 base=floor(lattice),f=lattice-base;
  vec2 x=vec2(1.,0.),y=vec2(0.,1.),diag=vec2(step(1.,f.x+f.y));
  vec2 dx=dFdx(lattice),dy=dFdy(lattice);
  vec3 w=vec3(abs(1.-f.x-f.y),abs(f.x-diag.x),abs(f.y-diag.y));
  if(diag.x>.5)w.yz=w.zy;
  w=w*w;
  w/=dot(w,vec3(1.));
  vec2 flow=v*inversesqrt(96.+dot(v,v));
  vec3 c=vec3(seaPatch(base+diag,f-diag,dx,dy,flow),seaPatch(base+x,f-x,dx,dy,flow),seaPatch(base+y,f-y,dx,dy,flow));
  float water=dot(w,c);
  return vec2(water,.59*a.z+.6*a.y);
}
vec2 streetCells(vec2 p,vec2 v,float spin,float t){
  float i=floor(t),age=t-i,q=smoothstep(0.,1.,age);
  vec2 a=fragments(p,v,spin,age,i);
  vec2 b=fragments(p,v,spin,age-1.,i+1.);
  // The positive liquid path must not pulse at the half-hour blend.
  // Normalize only the zero-centred perturbation in the second channel.
  return mix(a,b,q)*vec2(1.,inversesqrt(q*q+(1.-q)*(1.-q)));
}
// Roll convection below an inversion. Stretch along local streamlines,
// keeping a separate finer cumulus scale and breaks in the sheet.
float lowDeck(vec2 r,float spin,float age,float bin){
  vec2 p=turn(spin*age)*r,offset=mod(vec2(843.,236.)*bin,1431.);
  // The centre rotates almost as a solid body. Wind up the outer
  // rolls weakly; twisting every scale into a second vortex pins the
  // same tight spiral to the geometric centre of every large eye.
  vec3 eddy=octaves(p+offset,1.27).gba;
  p+=eddy.xz*4.3;
  vec2 flow=turn(.72*bin+sign(spin)*.44*log(1.+.0018*dot(p,p)))*p;
  vec3 streets=octaves(flow*vec2(.69,1.14)+offset,.48).gba;
  vec3 clumps=octaves(p+offset+1.35*streets.yz,.205).gba;
  return .71*streets.y+.63*streets.x+.38*clumps.x+.31*clumps.y+.84*eddy.x+.46*eddy.y;
}
float boundaryRolls(vec2 r,float spin,float hour){
  const float period=.89;
  float bin=floor(hour/period),age=hour-period*bin,u=smoothstep(0.,period,age);
  vec2 pos=r;
  float a=lowDeck(pos,spin,age,bin),b=lowDeck(pos,spin,age-period,bin+1.);
  return mix(a,b,u)*inversesqrt(u*u+(1.-u)*(1.-u));
}
`;
