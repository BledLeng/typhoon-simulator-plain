// Run against a real WebGL map. Force every other recorded overpass through
// the compact path, so a short smoke run crosses the same codec boundaries
// as a long archive without manufacturing any cloud observations.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const {chromium}=createRequire(import.meta.url)('playwright');
const b=await chromium.launch({channel:'chrome'});
try{
  const p=await b.newPage({viewport:{width:1230,height:800},serviceWorkers:'block'});
  const errors=[];
  p.on('pageerror',e=>errors.push(e.message));
  p.on('console',m=>{if(m.type()==='error')errors.push(m.text())});
  await (await import('./install-test-plugins.cjs')).default(p);
  await p.goto((process.argv[2]||'http://127.0.0.1:8786/')+'?lang=zh&case=pacific');
  await p.waitForFunction(()=>Number(document.querySelector('#map').dataset.simulationHours)>5);
  await p.click('#pause');
  await p.evaluate(async longRun=>{
    const {CloudRenderer}=await import('../cloud-renderer.js?v=cold-towers-52');
    const {CloudArchive}=await import('../cloud-archive.js');
    const {replayKey,expandReplay}=await import('../relief-history.js');
    const observe=CloudRenderer.prototype.observations;
    CloudRenderer.prototype.observations=async function(...args){
      const frames=await observe.apply(this,args);
      if(args[2]!=='incline')return frames;
      const target=frames[0],light=replayKey(target),rebuilt=expandReplay(light);
      const size=o=>ArrayBuffer.isView(o)?o.byteLength:o&&typeof o==='object'?
        Object.values(o).reduce((n,v)=>n+size(v),0):0;
      const shape=f=>[f.sky.length,f.mesh?.data.length,f.ir?.aux?.pixels.length];
      window.observed={full:size(target),compact:size(light),a:shape(target),b:shape(rebuilt),
        exposures:frames.length,interval:frames[1].hour-target.hour};
      if(longRun){
        // Stress a real GPU payload. Repeat the first exposure for budget
        // accounting only; the last five hours use the real changing frames.
        const source=await observe.call(this,args[0]);
        const archive=new CloudArchive(),entry={step:.5,frames:[]};
        const id=source[0].storm.id;
        archive.entries.set(id,entry);
        for(let i=0;i<=1440;i++){
          const fromTail=source.length-1-(1440-i);
          const raw=source[Math.max(0,fromTail)];
          entry.sampled=i/2;entry.frames.push({...raw,hour:i/2});
          archive.record(null,null,[raw.storm],entry.sampled);
        }
        const all=archive.past(id,'incline');
        Object.assign(window.observed,{plates:entry.frames.length,replay:all.length,
          gap:Math.max(...all.slice(1).map((f,i)=>f.hour-all[i].hour)),
          tail:all.at(-1).hour-all.at(-2).hour,seek:all.findIndex(f=>f.hour>=715)});
        return all;
      }
      return frames.map((f,i)=>i%2?replayKey(f):f);
    };
  },!!process.env.LONG);
  await p.click('#find');await p.locator('#matches button').filter({hasText:'01W'}).first().click();
  await p.click('#storm-mods button');await p.click('[data-engine=incline]');
  await p.waitForSelector('.scan-stage canvas[data-render=gpu]');
  const data=await p.evaluate(async()=>{
    const $=s=>document.querySelector(s);
    const canvas=$('.scan-stage canvas'),clock=$('#map').dataset.simulationHours;
    await Promise.allSettled($('#studio').getAnimations().map(a=>a.finished));
    const seek=$('#scan-index');seek.value=window.observed.seek||0;seek.dispatchEvent(new Event('input',{bubbles:true}));
    await new Promise(requestAnimationFrame);
    $('#scan-play').click();
    const start=performance.now(),ticks=[];
    let prev=NaN;
    while(performance.now()-start<3400){
      const now=await new Promise(requestAnimationFrame);
      const hour=+canvas.dataset.hour;
      if(prev!==hour){ticks.push([now-start,hour]);prev=hour}
    }
    $('#scan-play').click();await new Promise(requestAnimationFrame);
    return {...window.observed,ticks,paused:clock===$('#map').dataset.simulationHours,
      width:canvas.width,backend:canvas.dataset.render};
  });
  const {ticks,...info}=data;
  const delta=ticks.slice(1).map(([t],i)=>t-ticks[i][0]).sort((a,b)=>a-b);
  console.log(info,{count:ticks.length,elapsed:ticks.at(-1)[1]-ticks[0][1],fps:(ticks.length-1)*1e3/(ticks.at(-1)[0]-ticks[0][0]),p95:delta[Math.floor(.95*delta.length)]});
  assert.ok(info.compact<info.full);
  if(process.env.LONG){
    assert.ok(info.replay>info.plates);
    assert.equal(info.tail,.5);assert.ok(info.gap<=6);
    assert.ok(ticks[0][1]>=715);
  }
  assert.equal(info.backend,'gpu');
  assert.deepEqual(info.a,info.b);
  assert.equal(info.paused,true);
  assert.ok(ticks.length>5&&ticks.at(-1)[1]>ticks[0][1]);
  assert.ok(ticks.every(([,h],i)=>!i||h>ticks[i-1][1]),'No backwards jump or duplicate scan');
  assert.equal(info.width,1344);
  assert.deepEqual(errors,[]);
}finally{await b.close()}
