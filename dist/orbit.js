import {straightBitmapUpload} from './bitmap-alpha.js';
import {bezier} from './interaction.js';

// Inverse projection in screen space. s is a point on the tangent plane.
// The curved part samples an orthographic disc; unrolling replaces it by
// the same length on the Mercator plane, never by a stretched disc image.
const vertex=`#version 300 es
void main(){
  gl_Position=vec4(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.,0.,1.);
}`;
const fragment=`#version 300 es
precision highp float;
uniform sampler2D atlas,liveMap,sky;
uniform vec4 view;
uniform float reveal,skyOpacity;
uniform vec2 pixels,origin;
uniform vec3 disc;
uniform float roll,unroll;
out vec4 color;
const float tau=6.28318530718;
// Longitude wraps but the sampler's implicit screen derivatives don't.
// Passing the shortest gradients avoids a dark mip seam at the meridian.
vec4 worldSample(sampler2D src,vec2 uv) {
  vec2 dx=dFdx(uv),dy=dFdy(uv);
  dx.x-=round(dx.x);dy.x-=round(dy.x);
  return textureGrad(src,uv,dx,dy);
}
// Mercator ends at ±85°. Extend the *current* edge-ring colour to the
// pole instead of extrapolating individual meridians into bright spokes.
vec4 polarMean(sampler2D src,float north) {
  vec4 sum=vec4(0.);
  for(int i=0;i<12;i++)sum+=textureLod(src,vec2((float(i)+.5)/12.,north>0.?.01:.99),3.);
  return sum/12.;
}
void main(){
  vec2 p=(vec2(gl_FragCoord.x,pixels.y-gl_FragCoord.y)-disc.xy)/disc.z;
  float c=cos(roll),s=sin(roll);
  vec2 v=mat2(c,-s,s,c)*p;
  float k=1.-unroll;
  vec2 tangent=v*k;
  float d=length(tangent);
  vec3 n=vec3(tangent.x,-tangent.y,sqrt(max(0.,1.-d*d)));
  vec3 sun=normalize(vec3(-.34,.90,.29));
  float arc=clamp(dot(normalize(vec3(p,.0001)),vec3(sun.x,-sun.y,0.)),0.,1.);
  vec3 rim=vec3(.13,.54,1.);
  float a=max(d-1.,(1.-d)*2.25);
  float halo=(.14*exp(-a*10.)+.48*exp(-a*76.)+.72*exp(-a*330.))*(.025+.79*arc);
  float flare=length(tangent-vec2(-.353,-.936));
  vec3 glow=halo*rim+vec3(.65,.84,1.)*(.21*exp(-flare*6.)+.58*exp(-flare*35.));
  float edge=smoothstep(-1.2,1.2,(1.-d)*disc.z);
  if(edge==0.){
    color=vec4(glow,min(1.,glow.b));
    return;
  }
  float sy=-tanh(origin.y),cy=1./cosh(origin.y);
  float pole=n.y*cy+n.z*sy;
  vec2 world=vec2(origin.x+atan(n.x,n.z*cy-n.y*sy+1e-7),
                  -atanh(clamp(pole,-.99626,.99626)))+v*unroll/cy;
  vec2 uv=.5+world/tau;
  vec3 tex=worldSample(atlas,uv).rgb;
  // Optical frames are premultiplied and span ±85°, slightly inside
  // the square terrain atlas. The same cloud shadows travel with the map.
  vec2 skyUV=vec2(uv.x,.5+(uv.y-.5)*1.003287);
  vec4 cloud=worldSample(sky,skyUV);
  float cap=smoothstep(.98481,.99619,abs(pole))*(1.-unroll);
  if(cap>0.){
    tex=mix(tex,polarMean(atlas,pole).rgb,cap);
    cloud=mix(cloud,polarMean(sky,pole),cap);
  }
  cloud*=skyOpacity;
  float light=dot(n,sun);
  float ocean=smoothstep(.05,.18,tex.b-tex.g);
  vec3 albedo=tex*mix(vec3(.78,.85,.87),vec3(.50,.79,1.04),ocean);

  vec3 halfDir=normalize(sun+vec3(0.,0.,1.));
  float glint=pow(max(0.,dot(n,halfDir)),58.);
  albedo+=vec3(.48,.51,.54)*ocean*glint;
  tex=tex*(1.-cloud.a)+cloud.rgb;
  albedo=albedo*(1.-cloud.a)+cloud.rgb*vec3(.97,.99,1.);
  vec3 day=albedo*(.32+.81*max(light,0.))+.022*vec3(.2,.5,1.);
  vec3 night=tex*vec3(.012,.047,.105)+vec3(.002,.009,.021);
  vec3 earth=mix(night,day,smoothstep(-.29,.32,light));
  earth+=mix(vec3(.24,.52,.96),vec3(.71,.86,1.),arc)
      *(.08+.8*arc)*pow(1.-n.z,3.1);
  earth+=rim*(.006+.47*arc)*pow(1.-n.z,10.);
  earth=mix(earth+glow*.47,tex,unroll);
  if(reveal>0.){
    vec2 pos=.5+(world-view.xy)*view.zw;
    float border=max(abs(pos.x-.5),abs(pos.y-.5));
    // Fade *inside* the captured viewport. Outside, sampling a clamped
    // framebuffer would stretch the last texel into a stripe.
    float feather=max(.00001,.17*(1.-reveal));
    float mask=1.-smoothstep(.5-feather,.5,border);
    earth=mix(earth,texture(liveMap,pos).rgb,mask*reveal);
  }
  color=vec4(mix(glow,earth,edge),mix(min(1.,glow.b),1.,edge));
}`;

// The same projector makes the first paint / reduced-capability poster.
export function projector(canvas,source,poster=false){
  const gl=canvas.getContext('webgl2',{alpha:true,depth:false,antialias:false,
    preserveDrawingBuffer:poster,powerPreference:'low-power'});
  if(!gl)return null;
  const straightBitmap=!poster&&straightBitmapUpload(gl);
  const program=gl.createProgram();
  for(const [type,code] of [[gl.VERTEX_SHADER,vertex],[gl.FRAGMENT_SHADER,fragment]]){
    const shader=gl.createShader(type);
    gl.shaderSource(shader,code);gl.compileShader(shader);
    if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(shader));
    gl.attachShader(program,shader);gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program));
  gl.useProgram(program);
  const loc=name=>gl.getUniformLocation(program,name);
  const pixels=loc('pixels'),disc=loc('disc'),origin=loc('origin'),angle=loc('roll'),unroll=loc('unroll');
  const tex=gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D,tex);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
  gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,source);
  gl.generateMipmap(gl.TEXTURE_2D);
  if(gl.getError()!==gl.NO_ERROR)throw Error('Globe texture unavailable');
  // Upload the paused map just once, not a copy per animation frame.
  const view=loc('view'),reveal=loc('reveal');
  gl.uniform1i(loc('liveMap'),1);
  gl.activeTexture(gl.TEXTURE1);
  gl.bindTexture(gl.TEXTURE_2D,gl.createTexture());
  for(const axis of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T])
    gl.texParameteri(gl.TEXTURE_2D,axis,gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
  const clear=()=>gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,1,1,0,gl.RGBA,gl.UNSIGNED_BYTE,null);
  clear();
  const skyOpacity=loc('skyOpacity');
  gl.uniform1i(loc('sky'),2);
  gl.activeTexture(gl.TEXTURE2);
  gl.bindTexture(gl.TEXTURE_2D,gl.createTexture());
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
  clear();
  gl.activeTexture(gl.TEXTURE1);
  let hasMap=false;
  const render=(x,y,r,lon,mercator,roll,k,blend=0,opacity=1)=>{
    gl.uniform1f(skyOpacity,opacity);
    gl.viewport(0,0,canvas.width,canvas.height);
    gl.uniform2f(pixels,canvas.width,canvas.height);
    gl.uniform3f(disc,x,y,r);
    gl.uniform2f(origin,lon,mercator);
    gl.uniform1f(angle,roll);
    gl.uniform1f(unroll,k);
    gl.uniform1f(reveal,hasMap?blend:0);
    gl.drawArrays(gl.TRIANGLES,0,3);
  };
  render.bindSky=image=>{
    gl.activeTexture(gl.TEXTURE2);
    try{
      if(!image){clear();return}
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,true);
      // WebKit can upload an ImageBitmap as straight RGB despite the
      // unpack flag. Associate RGB *before* generating the mip chain:
      // doing it in the fragment shader would leave a fringe at the limb.
      if(straightBitmap && image instanceof ImageBitmap){
        const stage=document.createElement('canvas');
        stage.width=image.width;stage.height=image.height;
        stage.getContext('2d').drawImage(image,0,0);
        gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,stage);
        stage.width=stage.height=1;
      }else gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,image);
      gl.generateMipmap(gl.TEXTURE_2D);
    }finally{
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,false);
      gl.activeTexture(gl.TEXTURE1);
    }
  };
  render.releaseMap=()=>{hasMap=false;clear()};
  render.clear=()=>{render.releaseMap();render.bindSky(null)};
  render.bindMap=(map,camera,x,w,h)=>{
    if(!map.dataset.renderedLayer||Math.max(map.width,map.height)>gl.getParameter(gl.MAX_TEXTURE_SIZE))return;
    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,map);
    gl.uniform4f(view,x,camera.y,camera.scale/w,camera.scale/h);
    hasMap=gl.getError()===gl.NO_ERROR;
  };
  return render;
}

export const viewpoint={x:144*Math.PI/180,y:Math.asinh(Math.tan(10*Math.PI/180)),roll:-.16};

// A static overlay for browsers without WebGL2. Project only the visible
// disc, once per snapshot; never ask the CPU to animate a full screen.
function posterClouds(image){
  const source=document.createElement('canvas');
  const raw=image instanceof ImageData;
  source.width=raw?image.width:Math.min(image.width,1024);
  source.height=raw?image.height:Math.min(image.height,1024);
  const ctx=source.getContext('2d',{willReadFrequently:true});
  if(!raw)ctx.drawImage(image,0,0,source.width,source.height);
  const pixels=raw?image.data:ctx.getImageData(0,0,source.width,source.height).data;
  const sky=document.createElement('canvas'),size=576,radius=size/(2*1.275);
  sky.className='home-poster';sky.ariaHidden='true';sky.width=sky.height=size;
  const out=sky.getContext('2d'),frame=out.createImageData(size,size),rgba=frame.data;
  const sy=-Math.tanh(viewpoint.y),cy=1/Math.cosh(viewpoint.y);
  const c=Math.cos(viewpoint.roll),s=Math.sin(viewpoint.roll),tau=2*Math.PI;
  for(let j=0;j<size;j++)for(let i=0;i<size;i++){
    const dx=(i+.5-size/2)/radius,dy=(j+.5-size/2)/radius;
    const x=c*dx+s*dy,y=s*dx-c*dy,zz=1-x*x-y*y;
    if(zz<=0)continue;
    const z=Math.sqrt(zz),light=(-.34*x+.90*y+.29*z)/Math.hypot(.34,.90,.29);
    if(light<-.22)continue;
    const u=.5+(viewpoint.x+Math.atan2(x,z*cy-y*sy))/tau;
    const v=.5-Math.atanh(y*cy+z*sy)*1.003287/tau;
    if(v<0||v>=1)continue;
    const from=4*(Math.floor(v*source.height)*source.width+Math.floor((u-Math.floor(u))*source.width));
    const to=4*(j*size+i),shade=.32+.81*Math.max(0,light);
    for(let k=0;k<3;k++)rgba[to+k]=pixels[from+k]*shade;
    rgba[to+3]=pixels[from+3]*Math.min(1,z*5,(light+.22)*2.4);
  }
  out.putImageData(frame,0,0);
  return sky;
}

// GPU work is limited to a short arrival, the unroll and actual resizes.
// The dialog keeps the simulation clock stopped until the hand-off.
export function mountOrbit(home,button,enter,revealMap){
  const canvas=home.querySelector('#home-projection');
  const poster=home.querySelector('.home-poster');
  const reduced=matchMedia('(prefers-reduced-motion:reduce)');
  const linear=t=>Math.min(1,Math.max(0,t));
  const ease=bezier(.37,0,.23,1);
  const dissolve=bezier(.36,0,.56,1);
  const gather=bezier(.27,.08,.18,1);
  const reveal=bezier(.18,.58,.24,1);
  const mix=(a,b,t)=>a+(b-a)*t;
  const atlas=new Image();
  let draw,frame=0,arrived=0,ready=false,box,queued=false,hasView=false;
  const measure=()=>{
    const rect=button.getBoundingClientRect();
    const w=home.clientWidth,h=home.clientHeight;
    if(!w||!h)return;
    const scale=Math.min(devicePixelRatio,2,Math.sqrt(3100000/(w*h)));
    box={x:rect.left+rect.width/2,y:rect.top+rect.height/2,r:rect.width/2,w,h,scale};
    const size=[Math.round(w*scale),Math.round(h*scale)];
    if(canvas.width!==size[0])canvas.width=size[0];
    if(canvas.height!==size[1])canvas.height=size[1];
  };
  const tick=()=>{if(!frame&&home.open&&!document.hidden)frame=requestAnimationFrame(paint)};
  let target,getClouds,source,revision=-1,generation=0,cloudStart=0;
  // Store the rendered state, not the clock. Returning first reveals the
  // matched flat frame, then gathers the globe with a long, gentle landing.
  // If tapped mid-return the next flight starts at that exact pose.
  let flight=null,position=0,handoff=0,still,approach=0;
  function snapshot(){
    // Keep one exposure throughout the projection. A cold worker result
    // arriving after takeoff belongs on the live map, not on the shrinking
    // globe: baking and uploading it here can block several display frames.
    if(queued||flight?.to===1||home.classList.contains('departing'))return;
    const clouds=getClouds?.();
    if(!home.open||!ready||!clouds?.workerFrames||clouds.error)return;
    const id=clouds.presentation.frameId;
    if(source===clouds&&revision===id)return;
    source=clouds;revision=id;
    const token=++generation,hour=clouds.fieldHours;
    clouds.withGlobeFrame(image=>{
      if(!home.open||generation!==token||home.classList.contains('departing'))return;
      if(draw)draw.bindSky(image);
      else{
        still?.remove();
        still=posterClouds(image);
        poster.after(still);
      }
      cloudStart=reduced.matches||position>0 ? 0 : performance.now();
      canvas.dataset.cloudHour=String(hour);
      canvas.dataset.optics=image.dataset.optics;
      canvas.dataset.cryosphere=String(!!clouds.snowCanvas);
      canvas.dataset.cloudSeed=String(clouds.simulation.seed);
      tick();
    }).catch(error=>console.warn('Globe snapshot unavailable:',error));
  }
  function paint(now){
    frame=0;
    if(!home.open||!draw||!box)return;
    const {x,y,r,w,h,scale}=box;
    if(!arrived)arrived=now;
    const idle=reduced.matches?1:ease((now-arrived)/1350);
    const progress=flight?linear((now-flight.start)/flight.duration):0;
    if(flight?.to===1){
      position=mix(flight.from,1,ease(progress/.77));
      handoff=mix(flight.opacity,1,dissolve((progress-.77)/.23));
    }else if(flight){
      handoff=1-reveal(progress/.16);
      position=1-gather((progress-.16)/.84);
    }
    const travel=position;
    const bend=dissolve((travel-.08)/.88);
    const lon=viewpoint.x+.034*idle;
    const dest=target?.()??viewpoint;
    const heading=Math.atan2(Math.sin(dest.x-lon),Math.cos(dest.x-lon));
    if(flight&&!hasView){
      draw.bindMap(document.getElementById('map'),dest,lon+heading,w,h);
      hasView=true;
    }
    const latitude=mix(viewpoint.y,dest.y,travel);
    // Match the tangent scale before flattening the last part of the disc.
    const radius=travel?r*(dest.scale*Math.cosh(dest.y)/r)**travel:r;
    const opacity=cloudStart?linear((now-cloudStart)/180):1;
    draw(mix(x,w/2,travel)*scale,mix(y,h/2,travel)*scale,radius*scale,
      lon+heading*travel,latitude,viewpoint.roll*(1-travel),bend,dissolve((travel-.52)/.48),opacity);
    canvas.hidden=false;
    poster.hidden=true;
    if(flight){
      home.style.opacity=String(1-handoff);
      if(flight.to===0&&progress>=.51)home.classList.remove('returning');
      if(progress===1){
        if(flight.to===1){finish();return}
        flight=null;
        home.style.removeProperty('opacity');
        hasView=false;draw.releaseMap();
      }
    }
    if(flight||idle<1||opacity<1)tick();
  }
  function prepare(){
    if(!home.open)return;
    if(!atlas.src){
      atlas.src='./earth.webp';
      atlas.decode().then(()=>{
        ready=true;
        prepare();
        if(queued)open();
      }).catch(()=>{ready=true;resetReturn();if(queued)open()});
    }
    if(!ready)return;
    if(!draw){
      try{draw=projector(canvas,atlas)}
      catch(error){console.warn('Using globe poster:',error)}
    }
    if(!draw){resetReturn();snapshot();return}
    measure();snapshot();tick();
  }
  function resetReturn(){
    if(flight?.to!==0)return;
    flight=null;position=handoff=0;
    home.classList.remove('returning');
    home.style.removeProperty('opacity');
  }
  const finish=()=>{
    queued=false;flight=null;
    enter();
  };
  function open(){
    if(!home.open||home.classList.contains('departing'))return;
    const sheet=home.ownerDocument.querySelector('#studio[open]');
    if(sheet){
      // Keep a return-to-map command sent while the save sheet retreats.
      if(sheet.hasAttribute('data-leaving'))sheet.addEventListener('close',open,{once:true});
      return;
    }
    if(!target||(!ready&&!reduced.matches&&!document.hidden)){
      queued=true;
      home.classList.add('waiting');
      return;
    }
    // Move toward the planet immediately using the compositor while the
    // cold satellite pass finishes. Never wait for a subsequent solve.
    const now=performance.now(),clouds=getClouds?.();
    if(draw&&!reduced.matches&&!document.hidden&&!approach&&clouds?.pending&&!clouds.workerFrames){
      approach=now;queued=true;
      home.classList.add('waiting','approaching');
      const map=document.getElementById('map');
      const readyForMap=()=>{
        if(!approach||!home.open)return;
        if(!map.dataset.renderedLayer&&!clouds.error&&performance.now()-approach<540&&!reduced.matches)
          requestAnimationFrame(readyForMap);
        else open();
      };
      requestAnimationFrame(readyForMap);
      return;
    }
    const lead=approach?Math.min(215,(now-approach)*.55):0;
    approach=0;
    revealMap();
    if(document.hidden||reduced.matches){finish();return}
    queued=false;
    home.classList.remove('waiting','returning','approaching');
    home.classList.add('departing');
    home.inert=true;
    if(!draw){
      home.classList.add('fading');
      setTimeout(finish,250);
      return;
    }
    measure();
    flight={start:now,from:position,opacity:handoff,to:1,
      duration:Math.max(90,(840-lead)*(1-.77*position-.23*handoff))};
    tick();
  }
  button.onclick=open;
  home.addEventListener('keydown',event=>{
    if(event.target!==home||event.repeat||!['Enter',' '].includes(event.key))return;
    event.preventDefault();
    open();
  });
  home.addEventListener('close',()=>{
    if(home.open)return;
    home.removeAttribute('data-arrival');
    cancelAnimationFrame(frame);frame=0;
    queued=false;flight=null;arrived=position=handoff=cloudStart=approach=0;
    generation++;source=null;still?.remove();still=null;
    delete canvas.dataset.cloudHour;
    delete canvas.dataset.cloudSeed;
    home.inert=false;
    home.classList.remove('waiting','departing','returning','approaching','fading');
    home.style.removeProperty('opacity');
    canvas.hidden=true;poster.hidden=false;
    hasView=false;draw?.clear();
    canvas.width=canvas.height=1;
  });
  canvas.addEventListener('webglcontextlost',e=>{
    e.preventDefault();draw=null;generation++;source=null;
    canvas.hidden=true;poster.hidden=false;
    resetReturn();
    if(flight)finish();
  });
  canvas.addEventListener('webglcontextrestored',()=>{
    still?.remove();still=null;source=null;
    prepare();
  });
  const resize=new ResizeObserver(prepare);
  resize.observe(home);
  resize.observe(button);
  reduced.addEventListener('change',()=>{
    if(reduced.matches){
      resetReturn();cloudStart=0;
      if(flight)finish();
      else if(queued)open();
    }
    prepare();
  });
  document.addEventListener('visibilitychange',()=>{
    if(document.hidden){
      if(flight?.to===1)finish();
      else if(queued&&target)open();
      else resetReturn();
    }else prepare();
  });
  return {
    show(returning){
      if(returning&&target&&!reduced.matches&&!document.hidden){
        arrived=performance.now()-1350;
        position=handoff=1;
        flight={start:performance.now(),to:0,duration:655};
        home.style.opacity='0';
        home.classList.add('returning');
      }
      prepare();
    },
    snapshot,
    connect(view,clouds){
      target=view;getClouds=clouds;
      if(queued){
        if(document.hidden)open();
        else requestAnimationFrame(open);
      }
    },
    get busy(){return queued||flight?.to===1||home.classList.contains('departing')}
  };
}
