// Force an unavailable Worker and unavailable WebGL without touching any
// real game. The CPU path must keep resolved meshes, not just a global map.
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
const {chromium}=createRequire(import.meta.url)('playwright');
const browser=await chromium.launch({channel:'chrome',args:['--disable-webgl']});
try{
  const p=await browser.newPage();
  const errors=[];
  p.on('console',e=>{if(e.type()==='error')errors.push(e.text())});
  p.on('pageerror',e=>errors.push(e.message));
  await p.goto(new URL('credits.html',process.argv[2]||'http://127.0.0.1:8786/').href);
  const result=await p.evaluate(async()=>{
    const {CloudRenderer}=await import('./cloud-renderer.js');
    const {Simulation}=await import('./simulation.js');
    const {Plates}=await import('./plates.js');
    const {observationTimeline}=await import('./observation-time.js');
    const sim=new Simulation(83);
    const s=sim.add('disturbance',158,19,{radius:570,wind:55,organization:.88,eye:.58});
    const local=state=>new CloudRenderer(()=>{},sim,(w,h)=>new Uint8Array(w*h),state,true);
    self.Worker=class {constructor(){throw Error('Blocked for test')}};
    const original=local();
    await original.flush();
    sim.advance(.5);
    const state=await original.checkpoint();
    original.dispose();
    self.Worker=class {
      postMessage(message,transfers){
        structuredClone(message,{transfer:transfers});
        setTimeout(()=>this.onerror({preventDefault(){}}),0);
      }
      terminate(){}
    };
    const restored=local(state);
    await new Promise(r=>setTimeout(r,30));
    let channels=0;
    for(const name of ['cloud','pressure','precipitation','ir-ott']){
      restored.layer=name;
      await restored.flush();
      if(restored.error||restored.lastLayer!==name)throw Error(restored.error||name);
      if(name==='cloud')channels=restored.presentation.channels.meshes.length;
    }
    const next=await restored.checkpoint();
    const frames=observationTimeline(await restored.observations(s));
    const plates=new Plates(frames,1,new Path2D(),new Path2D());
    for(const product of ['cloud','ir-rbtop','convection'])plates.draw(frames.length-1,product,null);
    const bytes=(await new Promise(done=>plates.canvas.toBlob(done))).size;
    plates.destroy();restored.dispose();
    return {meshes:next.patches.length,channels,frames:frames.length,bytes,time:next.global.time,
      same:next.patches[0]?.eyeWater.every((v,i)=>v===state.patches[0].eyeWater[i])};
  });
  assert.ok(result.meshes===1&&result.channels===1&&result.same&&result.frames>1&&result.time===.5&&result.bytes>10000);
  assert.deepEqual(errors,[]);
  console.log('PASS local-only optics, observations, frozen meshes and restore',result);
}finally{await browser.close()}
