// Offline domain adapter: keep production moisture/observation equations,
// but use a finite regional longitude interval rather than a 360-degree globe.
// Every replacement is checked. This is not loaded by either interactive app.
export function regionalObserver(source){
  function replace(from,to){
    if(!source.includes(from))throw Error('Observer domain adapter out of date: '+from);
    source=source.replaceAll(from,to);
  }
  replace("from './","from '/");
  replace('uniform vec2 metric;',`uniform vec2 metric;
uniform float longitudeWest,longitudeSpan;
uniform vec4 sourceUv;
uniform int periodic;
vec2 bounded(vec2 q){return vec2(periodic==1?fract(q.x):clamp(q.x,0.,1.),clamp(q.y,0.,1.));}
float longitudeOffset(float d){return periodic==1?fract(d+.5)-.5:d;}
vec4 sampleField(vec2 p){return texture(field,sourceUv.xy+p*sourceUv.zw);}
vec4 sampleWind(vec2 p){return texture(wind,sourceUv.xy+p*sourceUv.zw);}
vec4 samplePrevious(vec2 p){return texture(previousField,sourceUv.xy+p*sourceUv.zw);}`);
  replace('vec2 warp=vec2(smoothNoise(uv+.27),smoothNoise(uv+.61))-.5;',`vec2 geographic=sourceUv.xy+uv*sourceUv.zw;
 vec2 warp=vec2(smoothNoise(geographic+.27),smoothNoise(geographic+.61))-.5;`);
  replace('vec2 p=uv+warp*.004;','vec2 p=geographic+warp*.004;');
  replace('vec2 boundPoint(vec2 p){return vec2(fract(p.x),clamp(p.y,0.,1.));}','vec2 boundPoint(vec2 p){return bounded(p);}');
  replace('fract(uv.x-host.x+.5)-.5','longitudeOffset(uv.x-host.x)');
  replace('vec2 location=vec2(fract(uv.x),uv.y);','vec2 location=bounded(uv);');
  replace('fract(uv.x-footprint.x+.5)-.5','longitudeOffset(uv.x-footprint.x)');
  replace('(p.x-.5)*6.28318530718-solar.x','longitudeWest+p.x*longitudeSpan-solar.x');
  replace('this.canvas=canvas;this.gl=gl;', 'this.longitudeSpan=f.bounds.east-f.bounds.west;this.worldKm=f.dx*f.width*6371;this.periodic=f.periodic;this.canvas=canvas;this.gl=gl;');
  replace('gl.uniform2f(u.metric,2*Math.PI*6371,(f.bottom-f.top)*6371);',`gl.uniform2f(u.metric,this.worldKm,(f.bottom-f.top)*6371);
     gl.uniform1f(gl.getUniformLocation(p,'longitudeWest'),f.bounds.west*Math.PI/180);
     gl.uniform1f(gl.getUniformLocation(p,'longitudeSpan'),f.dx*f.width);
     gl.uniform1i(gl.getUniformLocation(p,'periodic'),f.periodic?1:0);`);
  replace("gl.uniform1i(gl.getUniformLocation(p,'periodic'),f.periodic?1:0);",`gl.uniform1i(gl.getUniformLocation(p,'periodic'),f.periodic?1:0);
     gl.uniform4fv(gl.getUniformLocation(p,'sourceUv'),f.sourceUv);`);
  replace('target=(format)=>{const texture=make(this.width,this.height,format,true)', 'target=(format)=>{const texture=make(this.width,this.height,format,f.periodic)');
  replace('make(f.width,f.height,gl.RGBA16F,true)','make(f.width,f.height,gl.RGBA16F,f.periodic)');
  replace('rx=r/(40030*cs)','rx=r/(this.worldKm*cs)');
  replace('(nest.bounds.east-nest.bounds.west)/360','(nest.bounds.east-nest.bounds.west)/this.longitudeSpan');
  replace('[0,...(x<rx?[1]:x>1-rx?[-1]:[])]','[0,...(this.periodic?(x<rx?[1]:x>1-rx?[-1]:[]):[])]');
  // Only global-source textures use global UVs; history/forces stay in the
  // observation window. Arrays are shared with the original global solver.
  for(const [name,fn] of [['field','sampleField'],['wind','sampleWind'],['previousField','samplePrevious']]){
    const split=source.indexOf('const material=head+');
    source=source.slice(0,split)+source.slice(split).replaceAll('texture('+name+',',fn+'(');
  }
  // Both products use the same adaptive midpoint trajectory. Retain the
  // shorter integration interval for the higher-resolution regional grid.
  replace('const steps=Math.max(1,Math.ceil(dt/.5));','const steps=Math.max(1,Math.ceil(dt/.1));');
  // Carry the nested thermodynamics as well as its condensate. Previously
  // only two channels arrived, so high-res water and low-res IR disagreed.
  replace('this.deviations=target(gl.RG16F)','this.deviations=target(gl.RG16F);this.thermo=target(gl.RGBA16F)');
  replace('this.columnData=new Float32Array(160*160*2)','this.columnData=new Float32Array(160*160*4)');
  replace('this.columns=make(160,160,gl.RG16F)','this.columns=make(160,160,gl.RGBA16F)');
  replace('this.columnData[2*i]=nest.water[i];this.columnData[2*i+1]=nest.eyeWater?.[i]||0;',
    'this.columnData[4*i]=nest.water[i];this.columnData[4*i+1]=nest.eyeWater?.[i]||0;this.columnData[4*i+2]=nest.convection[i];this.columnData[4*i+3]=nest.temperature[i];');
  replace('nest.width,nest.height,g.RG,g.FLOAT,this.columnData','nest.width,nest.height,g.RGBA,g.FLOAT,this.columnData');
  replace('float fineWater=0.,lowWater=0.;','float fineWater=0.,lowWater=0.;vec4 thermal=vec4(0.);');
  replace('vec2 column=texture(columns,q).rg;',`vec4 column=texture(columns,q);
     float weight=(1.-smoothstep(.55,.90,edge))*taper;
     thermal=vec4(column.x,column.b,column.a,1.)*weight;`);
  replace('outp=deviations==1?vec4(fineWater,lowWater,0.,1.):vec4(vel,ascent,drying);',
    'outp=deviations==2?thermal:deviations==1?vec4(fineWater,lowWater,0.,1.):vec4(vel,ascent,drying);');
  replace('uniform sampler2D deviationsMap;','uniform sampler2D deviationsMap,thermalMap;');
  replace("[['prediction',8],['deviationsMap',9]]","[['prediction',8],['deviationsMap',9],['thermalMap',10]]");
  replace('this.texture(9,null);g.bindFramebuffer(g.FRAMEBUFFER,this.deviations.fb);',
    'this.texture(9,null);this.texture(10,null);g.bindFramebuffer(g.FRAMEBUFFER,this.thermo.fb);g.clearColor(0,0,0,0);g.clear(g.COLOR_BUFFER_BIT);g.bindFramebuffer(g.FRAMEBUFFER,this.deviations.fb);');
  replace('if(nest){g.bindFramebuffer(g.FRAMEBUFFER,this.deviations.fb);g.uniform1i(v.deviations,1);this.draw();}',
    'if(nest){g.bindFramebuffer(g.FRAMEBUFFER,this.deviations.fb);g.uniform1i(v.deviations,1);this.draw();g.bindFramebuffer(g.FRAMEBUFFER,this.thermo.fb);g.uniform1i(v.deviations,2);this.draw();}');
  replace('this.texture(9,this.deviations.texture);','this.texture(9,this.deviations.texture);this.texture(10,this.thermo.texture);');
  replace('vec2 s=columnAt(p);vec4 b=sampleField(p);',`vec2 s=columnAt(p);vec4 b=sampleField(p);
 vec4 resolved=texture(thermalMap,p);
 if(resolved.a>.0001){float weight=clamp(resolved.a,0.,1.);
   s.y=mix(s.y,max(0.,resolved.g/resolved.a),weight);
   b.b=mix(b.b,resolved.b/resolved.a,weight);}`);
  return source;
}
