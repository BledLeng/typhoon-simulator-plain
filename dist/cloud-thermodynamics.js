// Reduced-order vertical sounding for synthetic satellite diagnostics.
// Condensate and finite-memory condensation determine cloud height, not
// cyclone wind or the enhancement palette. This is not an observed sounding.
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
const smooth=(lo,hi,x)=>{
  const f=clamp((x-lo)/(hi-lo),0,1);
  return f*f*(3-2*f);
};

export function cloudTopTemperature(water,activity,legacyTropopause,temperature,surface){
  const latitude=Math.pow(clamp((17-legacyTropopause)/6,0,1),2);
  const tropopause=17-5*latitude,coldPoint=-82+25*latitude;
  const w=Math.max(0,water),a=clamp(activity,0,1);
  // Retain the old shallow-cloud profile. Only thick, actively condensing
  // plumes get extra vertical reach, which favors embedded convective cells.
  const deepPlume=smooth(.70,.93,a)*smooth(.4,2,w);
  const height=Math.min(tropopause,1.2+3*w/(w+.6)+a*(tropopause-3)+1.85*deepPlume);
  const lower=clamp(temperature,-60,40),middle=lower-6*5;
  const top=height<=5?lower-6*height:
    middle+(coldPoint-middle)*(height-5)/(tropopause-5);
  // Only the strongest opaque towers can become markedly colder than the
  // local cold point. Finite condensate still limits the observed IR signal.
  const overshoot=smooth(.90,.995,a)*smooth(1.6,3.4,w)
    *smooth(tropopause-1.35,tropopause,height)*(1-.65*latitude);
  return Math.min(surface,top-12*overshoot);
}

// The large footprint sees both stratiform cloud AND detrainment. Solve
// successive transmissions in radiance space. A thin ice sheet cannot
// acquire the optical thickness of all the warmer liquid beneath it.
export function layeredRadiance(water,ice,a,trop,air,surface,below,rad){
  const frozen=clamp(ice,0,water), liquid=water-frozen;
  const lofted=liquid*(.026+.31*smooth(.41,.96,a)*smooth(.36,2.95,liquid));
  const lower=cloudTopTemperature(liquid,.38*a,trop,air,surface);
  const plume=cloudTopTemperature(liquid,a,trop,air,surface);
  const veil=Math.min(surface,-54+22*clamp((17-trop)/6,0,1));
  const deck=rad(lower)+(below-rad(lower))*Math.exp(-2.8*(liquid-lofted));
  const upper=rad(veil)+(deck-rad(veil))*Math.exp(-1.65*frozen);
  return rad(plume)+(upper-rad(plume))*Math.exp(-2.8*lofted);
}

// Kept beside the CPU expression; parity is checked against GPU readback.
export const cloudThermodynamicsGLSL=`
float cloudTopTemperature(float w,float a,float legacyTrop,float temperature,float surface){
 float latitude=pow(clamp((17.-legacyTrop)/6.,0.,1.),2.);
 float trop=17.-5.*latitude,coldPoint=-82.+25.*latitude;
 w=max(0.,w);a=clamp(a,0.,1.);
 float deepPlume=smoothstep(.70,.93,a)*smoothstep(.4,2.,w);
 float h=min(trop,1.2+3.*w/(w+.6)+a*(trop-3.)+1.85*deepPlume);
 float lower=clamp(temperature,-60.,40.),middle=lower-30.;
 float top=h<=5.?lower-6.*h:mix(middle,coldPoint,(h-5.)/(trop-5.));
 float overshoot=smoothstep(.90,.995,a)*smoothstep(1.6,3.4,w)
   *smoothstep(trop-1.35,trop,h)*(1.-.65*latitude);
 return min(surface,top-12.*overshoot);
}
float bandRadiance(float t){return 1./(exp(1396.87/(t+273.15))-1.);}
float layeredRadiance(float water,float ice,float a,float trop,float air,float surface,float below){
 float frozen=clamp(ice,0.,water),liquid=water-frozen;
 float lofted=liquid*(.026+.31*smoothstep(.41,.96,a)*smoothstep(.36,2.95,liquid));
 float lower=cloudTopTemperature(liquid,.38*a,trop,air,surface);
 float plume=cloudTopTemperature(liquid,a,trop,air,surface);
 float veil=min(surface,-54.+22.*clamp((17.-trop)/6.,0.,1.));
 float deck=mix(bandRadiance(lower),below,exp(-2.8*(liquid-lofted)));
 float upper=mix(bandRadiance(veil),deck,exp(-1.65*frozen));
 return mix(bandRadiance(plume),upper,exp(-2.8*lofted));
}`;
