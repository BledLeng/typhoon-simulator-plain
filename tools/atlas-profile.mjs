// An isolated browser profile. Optional stage timers are inserted into the
// worker response for this run ONLY, never into production JS or saved games.
import {createRequire} from 'node:module';
import {writeFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
const {chromium}=createRequire(import.meta.url)('playwright');
const {RATE=6,STEPS=12,OUT,VIEW='1280x800',STAGES='1',LAYER='cloud',DPR=1,STORMS=1}=process.env;
const target=new URL('?case=pacific&lang=zh',process.argv[2]||'http://127.0.0.1:8786/');
const [width,height]=VIEW.split('x').map(Number);
const raw={errors:[],samples:[],frames:[],paints:[],longTasks:[]};
const browser=await chromium.launch({channel:'chrome'});
try {
  const page=await browser.newPage({viewport:{width,height},deviceScaleFactor:+DPR,serviceWorkers:'block'});
  page.setDefaultTimeout(120000);
  page.on('pageerror',e=>raw.errors.push(String(e)));
  if(process.env.FLUX_STRIPES==='0')await page.route(/\/moist-kernel-v2\.js(\?|$)/,async route=>{
    const response=await route.fetch(),source=await response.text();
    const serial=source.replace(/stripe\.riseOut=stripe\.exchange=[\s\S]*?f\.sink\.set\(stripe\.fallOut\);/,
      'f.exchange??=new Float32Array(f.n);exchangeRows(f,0,h);');
    assert.notEqual(source,serial);
    await route.fulfill({response,body:serial});
  });
  if(STAGES==='1')await page.route(/\/cloud-field\.js(\?|$)/,async route=>{
    const response=await route.fetch();
    let source=await response.text();
    if(process.env.ENV_STRIPES==='0')source=source.replace('if(this.kernel?.team){','if(false){');
    source=source.replace('this.envTime = hours;','const envStart=performance.now();this.envTime = hours;')
      .replace('initSnow(this);','initSnow(this);if(this.periodic&&globalThis.stages)globalThis.stages.environment=performance.now()-envStart;');
    for(const [key,token] of [['flow','this.flow(systems, reuseGeometry, dt);'],['plumes','if(this.periodic)overturn(this,dt);\n    else bandReturn(this,dt);'],
      ['moist','this.kernel.step(this, dt, transported);'],['snow','advanceSnow(this,dt);'],
      ['ice','this.upperCloud?.advance(this, systems, dt);']]){
      assert.ok(source.includes(token),token);
      source=source.replace(token,'{const t0=performance.now();'+token+
        'if(this.periodic&&globalThis.stages)globalThis.stages.'+key+'=performance.now()-t0;}');
    }
    await route.fulfill({response,body:source});
  });
  if(STAGES==='1')await page.route(/\/cloud-worker\.js(\?|$)/,async route=>{
    const response=await route.fetch();
    let source=await response.text();
    const markers=[['physics','field.advance('],['meshes','details.update('],['readback','archive?.finish();\n    let bitmap'],['observer','observer.update('],
      ['product','if(rain){'],['channels','const channels=data.layer'],['archive','archive?.record('],['surface','const surface=']];
    source=source.replace('const started = performance.now();',
      'const started = performance.now(), profile=globalThis.stages={};let mark=started, label="other";'+
      'function stage(next){const now=performance.now();profile[label]=now-mark;mark=now;label=next}');
    for(const [key,token] of markers) {
      assert.ok(source.includes(token),token);
      source=source.replace(token,'stage("'+key+'");'+token);
    }
    const send='self.postMessage({ spectrum,rain,';
    assert.ok(source.includes(send),send);
    source=source.replace(send,'stage("send");self.postMessage({ profile,spectrum,rain,');
    await route.fulfill({response,body:source});
  });
  if(STAGES==='1')await page.route(/\/cloud-detail\.js(\?|$)/,async route=>{
    const response=await route.fetch();
    let source=await response.text();
    for(const [key,token] of [['prepare','this.preparePatch(patch,env,systems);'],['solve','if(!wait)solve();'],
      ['wait','if(wait&&!wait())solve();'],['move','if (parent.time > patch.time) this.movePatch(patch, plan, env);'],
      ['upper','aloft.advance(patch,systems,elapsed);'],['inner','advanceInnerColumns(patch,storm,radiusOfMaximumWind(storm),elapsed);']]){
      assert.ok(source.includes(token),token);
      source=source.replace(token,'{const t=performance.now();'+token+
        'if(globalThis.stages)globalThis.stages.'+key+'=(globalThis.stages.'+key+'||0)+performance.now()-t;}');
    }
    await route.fulfill({response,body:source});
  });
  if(+STORMS>1)await page.route(/\/weather\.js(\?|$)/,async route=>{
    const response=await route.fetch();
    const source=(await response.text()).replace('this.sim.populate();',
      'this.sim.populate();for(const [lon,lat] of '+JSON.stringify([[-145,14],[67,-17],[-52,22],[103,18]].slice(0,+STORMS-1))+
      '){this.sim.add("disturbance",lon,lat,{radius:530,wind:55,organization:.9,convection:.85,warmCore:.76,eye:.52})}');
    await route.fulfill({response,body:source});
  });
  await page.addInitScript(()=>{
    const probe=window.probe={frames:[],paints:[],samples:[],longTasks:[]};
    if(PerformanceObserver.supportedEntryTypes.includes('longtask'))new PerformanceObserver(list=>{
      for(const e of list.getEntries())probe.longTasks.push({at:e.startTime,ms:e.duration});
    }).observe({type:'longtask'});
    const WorkerBase=window.Worker;
    window.Worker=class extends WorkerBase {
      constructor(url,opts){
        super(url,opts);
        if(!String(url).includes('cloud-worker.js'))return;
        this.addEventListener('message',({data:d})=>{
          if(d.fieldHours!==undefined)probe.samples.push({at:performance.now(),ms:d.workMs,h:d.fieldHours,
            kind:d.observation,lanes:d.lanes||1,layer:d.layer,archive:this.archive,detail:d.channels?.meshes?.length,...d.profile});
        });
      }
      postMessage(d,...args){
        if(d.type==='archive')this.archive=d.enabled;
        super.postMessage(d,...args);
      }
    };
    document.addEventListener('DOMContentLoaded',()=>{
      const canvas=document.querySelector('#map');
      new MutationObserver(()=>probe.paints.push({at:performance.now(),ms:+canvas.dataset.mapRenderMs}))
        .observe(canvas,{attributes:true,attributeFilter:['data-map-render-ms']});
      function frame(t){probe.frames.push(t);requestAnimationFrame(frame)}
      requestAnimationFrame(frame);
    });
  });
  await page.goto(target.href);
  await page.waitForFunction(()=>window.probe.samples.length,null,{timeout:20000}).catch(err=>{throw new Error(`Missing sample: ${raw.errors.join("; ")} ${err}`)});
  if(LAYER!=='cloud'){
    await page.locator('#layer-toggle').click();
    await page.locator('[data-layer="'+LAYER+'"]').click();
  }
  assert.ok(await page.locator('#time-rate option[value="'+RATE+'"]').count(),'Unknown RATE');
  await page.selectOption('#time-rate',String(RATE));
  await page.waitForFunction(({n,l})=>window.probe.samples.filter(s=>s.layer===l).length>=n,{n:+STEPS+3,l:LAYER});
  await page.locator('#pause').click();
  Object.assign(raw,await page.evaluate(()=>{
    const g=document.createElement('canvas').getContext('webgl2'),dbg=g?.getExtension('WEBGL_debug_renderer_info');
    return {...window.probe,gpu:dbg?g.getParameter(dbg.UNMASKED_RENDERER_WEBGL):'unknown',kernel:document.querySelector('#map').dataset.cloudKernel};
  }));
  const rows=raw.samples.filter(s=>s.layer===LAYER).slice(2,+STEPS+3),a=rows[0],b=rows.at(-1);
  const stats=xs=>{
    const values=xs.filter(Number.isFinite).sort((x,y)=>x-y);
    return [.5,.9].map(q=>+values[Math.floor(q*values.length)]?.toFixed(2));
  };
  const intervals=times=>stats(times.slice(1).flatMap((t,i)=>t>a.at&&t<=b.at?[t-times[i]]:[]));
  const report={gpu:raw.gpu,kernel:raw.kernel,rate:+RATE,layer:LAYER,width,height,dpr:+DPR,steps:rows.length-1,
    startup:Math.round(raw.samples[0].at),lanes:b.lanes,actual:+((b.h-a.h)*1000/(b.at-a.at)).toFixed(2),
    frame:intervals(raw.frames),paint:intervals(raw.paints.map(p=>p.at)),render:stats(raw.paints.filter(p=>p.at>a.at).map(p=>p.ms)),
    long:raw.longTasks.filter(x=>x.at>a.at).length,kind:b.kind,
    ...Object.fromEntries(['ms','physics','flow','plumes','moist','ice','snow','meshes','readback','observer','product','archive','channels','surface','environment','prepare','solve','wait','move','upper','inner'].map(k=>[k,stats(rows.slice(1).map(r=>r[k]))]))};
  console.log(JSON.stringify(report));
  if(OUT)await writeFile(OUT,JSON.stringify({report,...raw}));
  assert.deepEqual(raw.errors,[]);assert.ok(b.h>a.h);
}finally{await browser.close()}
