// Regional export uses the same atmospheric fields as the offline observer,
// then integrates the simulated instrument response before colour enhancement.
import {readFile,writeFile} from 'node:fs/promises';
import {regionalObserver} from './observer-domain.mjs';
const dir=new URL('../dist/', import.meta.url);
const input=await readFile(new URL('world-cloud-observer.js',dir),'utf8');
const detector=`const detector=head+\`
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
}\`;
`;
const generated=regionalObserver(input).replaceAll("from '/","from './")
  .replace("import {scanRows} from './cloud-sampling.js';\n",'')
  .replace('update(f,systems,meshes,optical=false)','update(f,systems,meshes)')
  .replace(/\/\/ One global[\s\S]*?import \{radius/,'// Generated regional shader variant of world-cloud-observer.js using the\n// offline observer-domain adapter. See tools/build-plates.mjs.\nimport {radius')
  .replace(/ static create\(field\)[\s\S]*? constructor\(/,' constructor(')
  .replace(/   const b=this.fieldData[\s\S]*?   \[this.field,/,'   const b=f.fieldData,m=f.windData;\n   for(const {p} of this.programs){\n     g.useProgram(p);\n     g.uniform4fv(g.getUniformLocation(p,\'sourceUv\'),f.sourceUv);\n   }\n   [this.field,')
  .replace(/   this.fieldData=new Float32Array.*\n/,'')
  .replace('.57*a+.32*b+.11*c','.38*a+.24*b+.21*c+.17*smoothNoise(14.*p)')
  .replace('(.52+.32*cellular)','(.52+.32*cellular)*mix(1.,.55,smoothstep(1.25,3.5,r/rm))')
  // Fine-grid retirement must not turn an entire core on/off at once.
  .replace('uniform float innerWall;', 'uniform float innerWall,meshWeight;')
  .replace('vec4 column=texture(columns,q);', 'float background=ascent;vec4 column=texture(columns,q);')
  .replace('*(1.-smoothstep(.65,1.,edge))*taper;', `*(1.-smoothstep(.65,1.,edge))*taper;
     ascent=mix(background,ascent,meshWeight);
     fineWater*=meshWeight;lowWater*=meshWeight;thermal*=meshWeight;`)
  .replace("u.walls=gl.getUniformLocation(p,'walls');","u.meshWeight=gl.getUniformLocation(p,'meshWeight');u.walls=gl.getUniformLocation(p,'walls');")
  .replace('const nest=meshes?.get(s.id);','const nest=meshes?.get(s.id);g.uniform1f(v.meshWeight,nest?.weight??0);')
  .replace('nest?950:5*rm','5*rm+(950-5*rm)*(nest?(nest.weight??1):0)')
  .replace('const display=head+',detector+'const display=head+')
  .replace('level=clamp((tb+100.)/160.,0.,1.);\n   a=product','level=mixed;\n   a=product')
  .replace('vec4 swatch=texture(palette,vec2((level*1023.+.5)/1024.,.5));\n a*=swatch.a;\n outp=vec4(swatch.rgb*a,a);','outp=vec4(level,0.,0.,a);')
  .replace('[dynamics,vortex,display,predict,material]','[dynamics,vortex,display,predict,material,detector]')
  .replace('const g=this.gl,u=this.use(2);g.bindFramebuffer(g.FRAMEBUFFER,null);',`// Dynamics is complete. Reuse its force target for the raw samples.
   const g=this.gl,u=this.use(2);this.texture(4,null);g.bindFramebuffer(g.FRAMEBUFFER,this.forces.fb);`)
  .replace("g.uniform1i(u.product,layer==='day-night'?4:layer==='cloud'?0:layer==='convection'?1:layer==='infrared'?2:3);this.draw();",`const product=layer==='day-night'?4:layer==='cloud'?0:layer==='convection'?1:layer==='infrared'?2:3;
   g.uniform1i(u.product,product);this.draw();
   g.bindFramebuffer(g.FRAMEBUFFER,null);this.texture(4,this.forces.texture);
   g.uniform1i(this.use(5).product,product);this.draw();`);
for(const marker of ['b=f.fieldData','level=mixed','outp=vec4(level,0.,0.,a)','material,detector','this.use(5)','const detector=head','transport*(age+2.)','smoothNoise(14.*p)','smoothstep(1.25,3.5,r/rm)','thermal*=meshWeight','u.meshWeight=','g.uniform1f(v.meshWeight','float background=ascent']){
  if(!generated.includes(marker))throw Error('Plate adapter out of date: '+marker);
}
await writeFile(new URL('plate-observer.generated.js',dir),generated.trimEnd()+'\n');
