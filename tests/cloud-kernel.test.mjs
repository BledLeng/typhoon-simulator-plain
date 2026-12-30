import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {loadCloudKernel} from '../dist/cloud-kernel.js';
import {MoistAtmosphere,addArc} from '../dist/cloud-field.js';
import {environment} from '../dist/simulation.js';
import {CloudDetails} from '../dist/cloud-detail.js';

await loadCloudKernel(await readFile(new URL('../dist/cloud-kernel.wasm',import.meta.url)));
test('rapid parcel transport preserves radius and reverses in both hemispheres',()=>{
  for(const turn of [-2.3,-1.1,.12,1.55,3.04]){
    const xy=new Float32Array(4);
    const x=19,y=-26;
    addArc(xy,0,x,y,turn,0);
    for(const sign of [-1,1]){
      const i=sign>0?2:0;
      const X=x-sign*turn*y+xy[i],Y=y+sign*turn*x+xy[i+1];
      assert.ok(Math.abs(Math.hypot(X,Y)-Math.hypot(x,y))<1e-5);
      assert.ok(Math.abs(X-(x*Math.cos(turn)-sign*y*Math.sin(turn)))<1e-5);
      assert.ok(Math.abs(Y-(y*Math.cos(turn)+sign*x*Math.sin(turn)))<1e-5);
    }
  }
});
test('a moving grid cannot reuse a world kernel missing the arc scratch slot',()=>{
  const parent=new MoistAtmosphere(11,48,32);
  const nest=new MoistAtmosphere(11,48,32,null,{west:137,east:143,north:21,south:15},parent.kernel);
  assert.notEqual(nest.kernel,parent.kernel);
  assert.equal(nest.arcs,nest.kernel.arcs);
  assert.equal(nest.arcs.length,4*nest.n);
});

test('rotating inflow has inverse radial scale factors in the predictor and corrector',()=>{
  for(const inward of [-.08,.13,.43]){
    const xy=new Float32Array(4),turn=-1.72,x=24,y=7;
    addArc(xy,0,x,y,turn,inward);
    for(const sign of [-1,1]){
      const i=sign>0?2:0;
      const X=x-sign*(turn*y+inward*x)+xy[i],Y=y+sign*(turn*x-inward*y)+xy[i+1];
      assert.ok(Math.abs(Math.hypot(X,Y)-25*Math.exp(-sign*inward))<1e-5);
    }
  }
});
for(const periodic of [true,false])test(`compiled moist physics matches JS, periodic=${periodic}`,()=>{
  const bounds=periodic?undefined:{west:137,east:143,north:21,south:15};
  const land=Uint8Array.from({length:80*64},(_,i)=>i%3===0?1:0);
  const a=new MoistAtmosphere(42,80,64,land,bounds),b=new MoistAtmosphere(42,80,64,land,bounds);
  assert.ok(a.kernel);b.kernel=null;
  const env=environment(42),systems=[{id:1,kind:'disturbance',lon:140,lat:18,wind:45,
    radius:350,organization:.8,eye:.3,dryIntrusion:.2,dryAirHumidity:50,dryAirAngle:.8}];
  a.advance(0,env,systems);b.advance(0,env,systems);
  a.seaCooling.fill(1);b.seaCooling.fill(1);
  for(let n=0;n<16;n++){a.advance(.5,env,systems);b.advance(.5,env,systems);}
  for(const key of ['water','vapor','temperature','cold','convection','soilWater','soilHeat','falling','landedRate','fallout']) {
    let error=0;for(let i=0;i<a.n;i++)error=Math.max(error,Math.abs(a[key][i]-b[key][i]));
    assert.ok(error<2e-5,`${key}: ${error}`);
  }
});

test('compiled state remains finite through fine-mesh movement, regridding and retirement',()=>{
  const env=environment(42),field=new MoistAtmosphere(42,64,48),details=new CloudDetails(field);
  const storm={id:1,kind:'disturbance',lon:140,lat:18,wind:40,radius:300,organization:.7,eye:.2,u:20,v:0};
  field.advance(0,env,[storm]);details.update([storm],env);
  for(let n=0;n<12;n++) {
    storm.lon+=.12;field.advance(.5,env,[storm]);details.update([storm],env);
    for(const mesh of [field,...details.patches.values()]) {
      assert.ok(mesh.kernel);
      for(const key of ['water','vapor','temperature','convection','falling','landedRate','fallout'])assert.ok(mesh[key].every(Number.isFinite),key);
      for(const scratch of mesh.regridBuffers??[]){
        for(const key of ['convection','soilHeat','soilWater','eyeVapor','eyeWater','anvilIce','outflowTop','falling','landedRate','fallout']){
          const view=mesh[key];
          assert.ok(view.buffer!==scratch.buffer||view.byteOffset!==scratch.byteOffset,
            'moving nest may not overwrite donor '+key);
        }
      }
    }
  }
  assert.ok(details.patches.get(1).meshMoves>0);
  field.advance(1,env,[]);details.update([],env);
  assert.ok(details.patches.get(1).water.some(v=>v>0),'retiring clouds remain physical state');
});
