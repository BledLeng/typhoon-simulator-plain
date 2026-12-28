// Visible-light observation only. Lighting never changes cloud water or IR.
// All lengths are geographic kilometres, not screen-space shadow offsets.
import {solarPosition} from './day-night.js?v=global-39';
import {lowCloudVisibleAlpha} from './eye-low-cloud.js';

const RAYS=[6,20,48], WEIGHTS=[.30,.52,.62];
const FLOOR=.17, MIN_SUN=.015, FULL_SUN=.24;
// The all-day visible product samples each longitude at 13:30 local
// solar time. Polar winter still needs a usable daylight reference.
const HOUR_ANGLE=Math.PI/8,MIN_DAY=.21;
export function scanLight(sl,cl,sun){
  const east=-Math.sin(HOUR_ANGLE)*sun.cosDecl,c=Math.cos(HOUR_ANGLE)*sun.cosDecl;
  const south=sl*c-cl*sun.sinDecl,up=Math.max(MIN_DAY,sl*sun.sinDecl+cl*c);
  const norm=Math.hypot(east,south,up);
  return [east/norm,south/norm,up/norm];
}
// Thick cloud scatters light back into itself; thin veils take on more of
// the sky tone. Shared by the GPU material and its CPU fallback.
const MATERIAL={thin:.892,body:.075,diffuseWrap:.36,shadowThin:1.18,shadowFill:.22,coolShadow:.4,
  tallCloudTone:.026,softOcclusion:.12};
const BODY_RAYS=[.56,.32,.12];
const rad=Math.PI/180;
const sat=x=>Math.max(0,Math.min(1,x));
const ramp=x=>{const t=sat(x);return t*t*(3-2*t);};
const glNum=n=>n.toFixed(4);

// A given mass of diffuse anvil ice intercepts less visible light than
// small liquid droplets. Keep this optical parameter out of the IR budget.
const ICE_EXTINCTION=.82;
export function visibleOpacity(w,ice=0){
  const frozen=Math.min(w,Math.max(0,ice));
  const tau=2.6*(w-frozen)+ICE_EXTINCTION*frozen;
  return .35*(1-Math.exp(-tau))+.65*tau/(1+tau);
}

// Thin cloud has no opaque vertical cliff. Deep condensate approaches the
// diagnosed cloud top; the sub-km relief depends on water, not random pixels.
function roof(w,c,trop){
  if(w<=0)return 0;
  const top=Math.min(trop,1.2+3*w/(w+.6)+c/(c+.045)*(trop-3));
  return (1-Math.exp(-2.8*w))*top+.65*w/(w+.6);
}
function blockage(height,receiver,rise,distance){
  return ramp((height-receiver-distance*rise-.2)/2.6);
}

export const visibleOpacityGLSL=`
float visibleOpacity(float w,float ice){
  float frozen=clamp(ice,0.,w);
  float tau=2.6*(w-frozen)+${glNum(ICE_EXTINCTION)}*frozen;
  return .35*(1.-exp(-tau))+.65*tau/(1.+tau);
}`;
export const cloudShadowGLSL=`
${visibleOpacityGLSL}
float roof(vec2 wc,float trop){
  vec2 t=max(vec2(0.),wc);
  float top=min(trop,1.2+3.*t.x/(t.x+.6)+t.y/(t.y+.045)*(trop-3.));
  return (1.-exp(-2.8*t.x))*top+.65*t.x/(t.x+.6);
}
vec2 columnAt(vec2 p){
  vec2 wc=texture(history,p).rg;
  wc.x=max(0.,wc.x+texture(deviationsMap,p).r);
  return wc;
}
float shadowAt(vec3 heights,float receiver,float rise){
  vec3 blocked=smoothstep(vec3(.2),vec3(2.8),heights-receiver-vec3(${RAYS.map(glNum).join(',')})*rise);
  blocked*=vec3(${WEIGHTS.map(glNum).join(',')});
  return max(blocked.x,max(blocked.y,blocked.z));
}
vec4 visibleCloud(vec2 p,vec2 wc,vec3 sun,vec2 km,float trop,float a){
  // Scattering from dilute cloud edges. Vanishes in empty air and in
  // optically thick cores; IR continues to use its own emissivity.
  float tenuous = max(0.,1.-4.*a);
  a += 1.8*a*tenuous*tenuous;
  sun=normalize(sun);
  float direct=smoothstep(${glNum(MIN_SUN)},${glNum(FULL_SUN)},sun.z);
  float horizontal=max(length(sun.xy),.0001);
  vec2 ray=sun.xy/(horizontal*km);
  float rise=max(sun.z,${glNum(FLOOR)})/horizontal;
  vec3 heights=vec3(roof(columnAt(p+ray*${glNum(RAYS[0])}),trop),
    roof(columnAt(p+ray*${glNum(RAYS[1])}),trop),roof(columnAt(p+ray*${glNum(RAYS[2])}),trop));
  float here=roof(wc,trop),surfaceShadow=direct*shadowAt(heights,here,rise);
  float body=a*a*(3.-2.*a);
  float lofty=smoothstep(4.,14.,here);
  // Soft shadow from the same roof samples, not a new blur pass or a
  // subpixel edge boost. It rounds out the cloud body between sharp towers.
  float cavity=smoothstep(.35,4.85,dot(heights,vec3(${BODY_RAYS.map(glNum).join(',')}))-here);
  float light=${glNum(MATERIAL.thin)}+(${glNum(MATERIAL.body)}-${glNum(MATERIAL.tallCloudTone)}*lofty)*body
    -${glNum(MATERIAL.softOcclusion)}*cavity*direct*body;
  // Central height derivatives avoid directional embossing. Clear pixels
  // skip the normal stencil but can still receive an eyewall's cast shadow.
  if(a>.02){
    vec2 cell=1./vec2(textureSize(history,0));
    vec2 gradient=vec2(
      roof(columnAt(p+vec2(cell.x,0.)),trop)-roof(columnAt(p-vec2(cell.x,0.)),trop),
      roof(columnAt(p+vec2(0.,cell.y)),trop)-roof(columnAt(p-vec2(0.,cell.y)),trop))/(2.*km*cell);
    float facing=max(0.,dot(normalize(vec3(-gradient,1.)),sun))-max(0.,sun.z);
    light+=direct*.26*facing/(.35+abs(facing))*(1.-${glNum(MATERIAL.diffuseWrap)}*body);
  }
  light-=.46*surfaceShadow*(${glNum(MATERIAL.shadowThin)}-${glNum(MATERIAL.shadowFill)}*body);
  float low=max(0.,texture(deviationsMap,p).g),lowCoverage=1.-exp(-5.*low);
  float lowHeight=.45+.95*low/(low+.08);
  float lowShadow=direct*shadowAt(heights,lowHeight,rise);
  float groundShadow=direct*shadowAt(heights,0.,rise);
  float lowAlpha=(1.-a)*lowCoverage;
  float groundAlpha=(1.-a)*(1.-lowCoverage)*.38*groundShadow;
  float cool=1.+${glNum(MATERIAL.coolShadow)}*surfaceShadow;
  vec3 high=min(vec3(1.),vec3(light)+vec3(0.,.012,.024)*cool);
  vec3 lowLight=(vec3(.80,.825,.85)+.10*clamp(sun.z,0.,1.))*(1.-.60*lowShadow);
  return vec4(high*a+lowLight*lowAlpha+vec3(.07,.10,.14)*groundAlpha,a+lowAlpha+groundAlpha);
}`;
export const scanLightGLSL=`
vec3 scanLight(float sl,float cs,vec2 decl){
  float c=decl.y*${Math.cos(HOUR_ANGLE).toFixed(8)};
  return normalize(vec3(-decl.y*${Math.sin(HOUR_ANGLE).toFixed(8)},sl*c-cs*decl.x,
      max(${glNum(MIN_DAY)},sl*decl.x+cs*c)));
}`;

function sample(v,w,h,x,y){
  x-=w*Math.floor(x/w);y=Math.max(0,Math.min(h-1,y));
  const ix=Math.floor(x),iy=Math.floor(y),j=iy*w+ix;
  const next=ix+1===w?1-w:1,down=iy+1===h?0:w,fx=x-ix,fy=y-iy;
  const a=v[j]+fx*(v[j+next]-v[j]),b=v[j+down]+fx*(v[j+down+next]-v[j+down]);
  return a+fy*(b-a);
}
function stencil(w,h,y,dx,dy){
  const sx=Math.floor(dx),yy=Math.max(0,Math.min(h-1,y+dy)),sy=Math.floor(yy);
  return {sx,fx:dx-sx,fy:yy-sy,row:sy*w,next:Math.min(sy+1,h-1)*w};
}
function rowSample(v,w,x,s){
  let ix=(x+s.sx)%w;if(ix<0)ix+=w;
  const j=s.row+ix,k=s.next+ix,off=ix+1===w?1-w:1;
  const a=v[j]+s.fx*(v[j+off]-v[j]),b=v[k]+s.fx*(v[k+off]-v[k]);
  return a+s.fy*(b-a);
}

// CPU fallback shares the GPU equations. Roofs and normals are cached by
// field state, so changing observation products never rebuilds geometry.
export function visiblePixels(f,solar,cache){
  const {width:w,height:h,water,convection}=f;
  const roofKm=cache.roofKm??=new Float32Array(f.n),opacity=cache.opacity??=new Float32Array(f.n);
  const gx=cache.normalX??=new Float32Array(f.n),gy=cache.normalY??=new Float32Array(f.n);
  const valid=cache.water===water&&cache.time===f.time&&cache.revision===f.injectionRevision;
  const sun=solarPosition(f.time,f.seasonDay),pixels=new Uint8ClampedArray(f.n*4);
  const sinHA=solar?(cache.sinHA??=new Float64Array(w)):null,cosHA=solar?(cache.cosHA??=new Float64Array(w)):null;
  if(solar)for(let x=0;x<w;x++){
    const ha=f.lon[x]*rad-sun.lon;sinHA[x]=Math.sin(ha);cosHA[x]=Math.cos(ha);
  }
  if(!valid){
    for(let y=0,i=0;y<h;y++){
      const trop=17-6*Math.abs(Math.sin(f.lat[y]*rad));
      for(let x=0;x<w;x++,i++){
        const q=Math.max(0,water[i]);roofKm[i]=roof(q,Math.max(0,convection[i]),trop);
        const alpha=q>0?visibleOpacity(q,f.anvilIce?.[i]??f.upperCloud?.ice?.[i]??0):0;
        const tenuous=Math.max(0,1-4*alpha);
        opacity[i]=alpha+1.8*alpha*tenuous*tenuous;
      }
    }
    for(let y=0,i=0;y<h;y++)for(let x=0;x<w;x++,i++){
      gx[i]=(roofKm[i+(x+1===w?1-w:1)]-roofKm[i+(x===0?w-1:-1)])/(2*f.kmx[y]);
      gy[i]=(roofKm[i+(y+1===h?0:w)]-roofKm[i+(y===0?0:-w)])/(2*f.kmy[y]);
    }
    cache.water=water;cache.time=f.time;cache.revision=f.injectionRevision;
  }
  for(let y=0,i=0;y<h;y++){
    const sl=Math.sin(f.lat[y]*rad),cl=Math.cos(f.lat[y]*rad),kx=1/f.kmx[y],ky=1/f.kmy[y];
    const studio=scanLight(sl,cl,sun);
    const fixedHorizontal=Math.hypot(studio[0],studio[1]);
    const fixed=solar?null:RAYS.map(d=>stencil(w,h,y,d*studio[0]/fixedHorizontal*kx,d*studio[1]/fixedHorizontal*ky));
    for(let x=0;x<w;x++,i++){
      const mu=solar?sl*sun.sinDecl+cl*sun.cosDecl*cosHA[x]:studio[2];
      if(solar&&mu<-.105)continue;
      const east=solar?-sun.cosDecl*sinHA[x]:studio[0];
      const south=solar?sl*sun.cosDecl*cosHA[x]-cl*sun.sinDecl:studio[1];
      const horizontal=Math.max(.0001,Math.hypot(east,south)),rise=Math.max(mu,FLOOR)/horizontal;
      const dx=east/horizontal*kx,dy=south/horizontal*ky,here=roofKm[i];
      const low=Math.max(0,f.eyeWater?.[i]||0),lowHeight=.45+.95*low/(low+.08);
      let surfaceShadow=0,lowShadow=0,groundShadow=0,shoulder=0;
      for(let r=0;r<RAYS.length;r++){
        const d=RAYS[r],height=solar?sample(roofKm,w,h,x+d*dx,y+d*dy):rowSample(roofKm,w,x,fixed[r]);
        shoulder+=BODY_RAYS[r]*height;
        surfaceShadow=Math.max(surfaceShadow,WEIGHTS[r]*blockage(height,here,rise,d));
        lowShadow=Math.max(lowShadow,WEIGHTS[r]*blockage(height,lowHeight,rise,d));
        groundShadow=Math.max(groundShadow,WEIGHTS[r]*blockage(height,0,rise,d));
      }
      const direct=solar?ramp((mu-MIN_SUN)/(FULL_SUN-MIN_SUN)):1;
      const a=opacity[i],lowCoverage=lowCloudVisibleAlpha(low),lowAlpha=(1-a)*lowCoverage;
      const groundAlpha=(1-a)*(1-lowCoverage)*.38*direct*groundShadow,alpha=a+lowAlpha+groundAlpha;
      if(!alpha)continue;
      const facing=a>.02?Math.max(0,(-gx[i]*east-gy[i]*south+mu)/Math.hypot(gx[i],gy[i],1))-Math.max(0,mu):0;
      const body=a*a*(3-2*a),shadow=direct*surfaceShadow, cool=1+MATERIAL.coolShadow*shadow;
      const lofty=ramp((here-4)/10),cavity=ramp((shoulder-here-.35)/4.5);
      const light=MATERIAL.thin+(MATERIAL.body-MATERIAL.tallCloudTone*lofty)*body
        -MATERIAL.softOcclusion*cavity*direct*body
        +direct*.26*facing/(.35+Math.abs(facing))*(1-MATERIAL.diffuseWrap*body)
        -.46*shadow*(MATERIAL.shadowThin-MATERIAL.shadowFill*body);
      const lowGain=1-.60*direct*lowShadow,lightSun=.10*sat(mu),gain=255/alpha,k=i*4;
      pixels[k]=(Math.min(1,light)*a+(.80+lightSun)*lowGain*lowAlpha+.07*groundAlpha)*gain;
      pixels[k+1]=(Math.min(1,light+.012*cool)*a+(.825+lightSun)*lowGain*lowAlpha+.10*groundAlpha)*gain;
      pixels[k+2]=(Math.min(1,light+.024*cool)*a+(.85+lightSun)*lowGain*lowAlpha+.14*groundAlpha)*gain;
      pixels[k+3]=255*alpha;
    }
  }
  return pixels;
}
