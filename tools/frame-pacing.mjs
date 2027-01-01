import choose from './choose.cjs';
// Inspect visible map pacing, not just requestAnimationFrame or worker throughput.
// Usage: node tools/frame-pacing.mjs http://127.0.0.1:8786/ [seconds per stage]
import {createRequire} from 'node:module';
import {writeFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
const {chromium}=createRequire(import.meta.url)('playwright');
const browser=await chromium.launch({channel:'chrome'});
const errors=[], results={};
const seconds=Number(process.argv[3]||5), dpr=Number(process.env.DPR||2);
try {
  const page=await browser.newPage({viewport:{width:1440,height:900},deviceScaleFactor:dpr,serviceWorkers:'block'});
  page.on('pageerror',err=>errors.push(err.message));
  await page.route(/\/app\.js(\?|$)/,async route=>{
    const response=await route.fetch();
    const body=(await response.text()).replace('canvas.dataset.mapRenderMs =',String.raw`
    if(weather) {
      const p=weather.clouds.presentation;
      const hour=p.channels?.hour,from=p.prior?.hour??hour;
      draws.push([time,performance.now(),from+(hour-from)*p.alpha,p.alpha,terrain.builds,weather.clouds.workerFrames,performance.now()-renderStarted,weather.sim.hours]);
    }
    canvas.dataset.mapRenderMs =`)+ '\nglobalThis.draws=[];globalThis.live=()=>weather;';
    await route.fulfill({response,body});
  });
  await page.goto(new URL('?case=pacific&lang=zh',process.argv[2]).href);
  await page.waitForFunction(()=>window.draws?.at(-1)?.[5]>1);
  if(+process.env.STORMS>1)await page.evaluate(n=>{
    for(const [lon,lat] of [[-145,14],[67,-17],[-52,22],[103,18]].slice(0,n-1))
      window.live().sim.add('disturbance',lon,lat,{radius:530,wind:55,organization:.9,convection:.85,warmCore:.76,eye:.52});
  },+process.env.STORMS);
  for(const name of (process.env.STAGES||'1,6,24,pan,zoom').split(',')){
    await choose(page,'#time-rate',Number(name)?name:'6');
    await page.waitForTimeout(650);
    if(name==='pan'){await page.mouse.move(625,395);await page.mouse.down()}
    const rows=results[name]=await page.evaluate(async({name,seconds})=>{
      const map=document.querySelector('#map'),start=performance.now();draws.length=0;
      const pointer=x=>map.dispatchEvent(new PointerEvent('pointermove',{pointerId:1,pointerType:'mouse',clientX:x,clientY:395,button:-1,buttons:1,bubbles:true}));
      while(performance.now()-start<seconds*1000){
        await new Promise(requestAnimationFrame);
        const angle=(performance.now()-start)*.004;
        if(name==='pan') pointer(625+180*Math.sin(angle));
        if(name==='zoom') map.dispatchEvent(new WheelEvent('wheel',{clientX:625,clientY:395,deltaY:-9*Math.cos(angle),bubbles:true}));
      }
      return draws.slice();
    },{name,seconds});
    if(name==='pan')await page.mouse.up();
    const gaps=[], advances=[],late=[], hours=[],costs=[];
    for(let i=1;i<rows.length;i++){
      const a=rows[i-1],b=rows[i];
      gaps.push(b[0]-a[0]);costs.push(b[6]);
      if(b[2]>rows[advances.at(-1)??0][2]+1e-6){
        late.push(b[0]-rows[advances.at(-1)??0][0]);advances.push(i);
      }
      hours.push((b[2]-a[2])*1000/Math.max(1,b[0]-a[0]));
    }
    const stats=a=>{a.sort((a,b)=>a-b);return [.5,.95,1].map(p=>+a[Math.floor((a.length-1)*p)]?.toFixed(1))};
    console.log(name,{draw:stats(gaps),motion:stats(late),velocity:stats(hours),cost:stats(costs),
      pauses:late.filter(x=>x>66.9).length,builds:rows.at(-1)[4]-rows[0][4],fps:Math.round(rows.length/seconds),
      speed:+((rows.at(-1)[7]-rows[0][7])/seconds).toFixed(1)});
  }
  if(process.env.OUT)await writeFile(process.env.OUT,JSON.stringify(results));
  assert.deepEqual(errors,[]);
}finally{await browser.close()}
