import {maxRate,rateUnits,precipRamp,samplePrecipitation} from './precipitation.js';

// A single final pass on the existing cloud canvas. No GPU readback, no
// per-storm bitmap, no setup or rain textures until this layer is selected.
const programs=new WeakMap();
function setup(gl){
  const program=gl.createProgram();
  function stage(type,body){
    const shader=gl.createShader(type);
    gl.shaderSource(shader,'#version 300 es\n'+body);
    gl.compileShader(shader);
    if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(shader));
    gl.attachShader(program,shader);gl.deleteShader(shader);
  }
  stage(gl.VERTEX_SHADER,`out vec2 uv;
    void main(){
      vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);
      uv=vec2(p.x,1.-p.y);gl_Position=vec4(2.*p-1.,0.,1.);
    }`);
  stage(gl.FRAGMENT_SHADER,`precision highp float;
    in vec2 uv;out vec4 color;
    uniform highp sampler2D clouds,detail,ramp,world,core0,core1,core2;
    uniform vec4 box[3];
    uniform vec3 weight;
    vec2 flux(highp sampler2D tex,vec2 coord){
      vec4 z=texture(tex,coord);
      return (z.rb*256.+z.ga)*(255./${rateUnits}.);
    }
    void refine(inout vec2 a,highp sampler2D tex,vec4 b,float strength){
      if(strength<=0.)return;
      vec2 p=uv-b.xy;
      p.x-=round(p.x);p/=b.zw;
      float r2=dot(p,p);
      if(r2<.25)a=mix(a,flux(tex,p+.5),strength*(1.-smoothstep(.09,.25,r2)));
    }
    void main(){
      vec2 n=vec2(textureSize(world,0)),p=uv*n,f=fract(p);
      vec2 w=.5*f*f,lo=(floor(p)+.5-.5*(1.-f)*(1.-f)/(1.-w))/n,hi=(floor(p)+1.5)/n;
      vec2 a=mix(mix(flux(world,lo),flux(world,vec2(hi.x,lo.y)),w.x),
                 mix(flux(world,vec2(lo.x,hi.y)),flux(world,hi),w.x),w.y);
      refine(a,core0,box[0],weight.x);
      refine(a,core1,box[1],weight.y);
      refine(a,core2,box[2],weight.z);
      a=vec2(sqrt(clamp(a.r/${maxRate}.,0.,1.)),a.g/max(.00001,a.r));
      float x=(a.r*255.+.5)/256.;
      vec4 rain=mix(texture(ramp,vec2(x,.25)),texture(ramp,vec2(x,.75)),a.g);
      vec2 extra=texture(detail,uv).rg;
      float cloud=max(0.,texture(clouds,uv).r+extra.x)+.5*extra.y;
      float veil=.74*(1.-exp(-3.4*cloud))*(1.-rain.a);
      // Preserve the relief of the advected cloud deck in broad light rain.
      float shade=.91+.12*smoothstep(.15,1.1,cloud);
      color=vec4(rain.rgb*rain.a*mix(shade,1.,smoothstep(.08,.40,a.x))+vec3(.93,.95,.98)*veil,rain.a+veil);
    }`);
  gl.linkProgram(program);
  if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program));
  gl.useProgram(program);
  const loc=name=>gl.getUniformLocation(program,name);
  const textures=['clouds','detail','ramp','world','core0','core1','core2'].map((name,i)=>{
    gl.uniform1i(loc(name),i);
    if(i<2)return null;
    const tex=gl.createTexture();
    gl.activeTexture(gl.TEXTURE0+i);gl.bindTexture(gl.TEXTURE_2D,tex);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,i===3?gl.REPEAT:gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
    if(i===2)gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,256,2,0,gl.RGBA,gl.UNSIGNED_BYTE,precipRamp());
    return tex;
  });
  return {program,textures,box:loc('box[0]'),weight:loc('weight'),dims:[]};
}

export function precipitationImage(observer,map){
  const gl=observer.gl;
  if(!programs.has(gl))programs.set(gl,setup(gl));
  const state=programs.get(gl);
  gl.useProgram(state.program);gl.bindFramebuffer(gl.FRAMEBUFFER,null);
  gl.viewport(0,0,observer.width,observer.height);
  observer.texture(0,observer.a.texture);
  observer.texture(1,observer.deviations.texture);
  observer.texture(2,state.textures[2]);
  function upload(i,grid){
    if(!grid){observer.texture(i,state.textures[3]);return}
    const {width,height,bytes}=grid;
    observer.texture(i,state.textures[i]);
    if(!state.dims[i]){
      gl.texStorage2D(gl.TEXTURE_2D,1,gl.RGBA8,width,height);
      state.dims[i]=true;
    }
    gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,width,height,gl.RGBA,gl.UNSIGNED_BYTE,bytes);
  }
  upload(3,map);
  const boxes=new Float32Array(12),weights=new Float32Array(3);
  for(let i=0;i<3;i++){
    const nest=map.nests[i];upload(4+i,nest);
    if(nest){boxes.set(nest.box,i*4);weights[i]=nest.weight}
  }
  gl.uniform4fv(state.box,boxes);gl.uniform3fv(state.weight,weights);
  observer.draw();
  return observer.canvas.transferToImageBitmap();
}

const lut=precipRamp();
export function precipitationPixels(view,map){
  const {width,height,water,eyeWater}=view;
  const pixels=new Uint8ClampedArray(width*height*4),sample=[0,0];
  for(let y=0,i=0;y<height;y++)for(let x=0;x<width;x++,i++){
    samplePrecipitation(map,(x+.5)/width,(y+.5)/height,sample);
    const k=Math.round(255*Math.sqrt(Math.min(1,sample[0]/maxRate)))*4,snow=sample[1];
    const a=(lut[k+3]*(1-snow)+lut[k+1027]*snow)/255;
    const cloud=water[i]+.5*(eyeWater?.[i]||0);
    const veil=.74*(1-Math.exp(-3.4*cloud))*(1-a);
    if(a+veil<=0)continue;
    for(let c=0;c<3;c++){
      const color=lut[k+c]*(1-snow)+lut[k+c+1024]*snow;
      pixels[4*i+c]=(color*a+(237+6*c)*veil)/(a+veil);
    }
    pixels[4*i+3]=255*(a+veil);
  }
  return pixels;
}
