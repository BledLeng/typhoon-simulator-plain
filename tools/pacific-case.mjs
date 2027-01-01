// Drive the stock Pacific sandbox at fixed times in an isolated browser profile.
// The worker and user-facing render path run unmodified. No screenshots of user tabs.
import {createRequire} from 'node:module';
const {chromium}=createRequire(import.meta.url)('playwright');
const browser=await chromium.launch({channel:'chrome'});
try{
  const page=await browser.newPage({viewport:{width:1320,height:820}});
  page.on('pageerror',err=>console.error(err));
  page.on('console',m=>{if(['error','warning'].includes(m.type()))console.log(m.text().slice(0,240))});
  page.setDefaultTimeout(90000);
  await (await import('./install-test-plugins.cjs')).default(page);
  await page.goto(new URL('?case=pacific&lang=zh',process.argv[2]||'http://127.0.0.1:8786/').href);
  await page.evaluate(async()=>{
    const {WeatherSandbox}=await import('./weather.js?v=cold-towers-52');
    const update=WeatherSandbox.prototype.update;
    WeatherSandbox.prototype.update=function(time){
      if(!window.sandbox){
        window.sandbox=this;
        window.durations=[];
        const accept=this.clouds.accept;
        this.clouds.accept=function(message){
          if(message.workMs>0)window.durations.push(message.workMs);
          return accept.call(this,message);
        };
      }
      this.rate=4;
      this.atlas.limit=(hour,d)=>Math.min(19-hour,d);
      if(this.sim.hours>=19-1e-8 && this.running)document.querySelector('#pause').click();
      return update.call(this,time);
    };
  });
  await page.waitForFunction(()=>window.sandbox?.clouds.error ||
    window.sandbox?.sim.hours>=19-1e-8&&!window.sandbox.running);
  const error=await page.evaluate(()=>window.sandbox.clouds.error);
  if(error)throw Error(error);
  const report=await page.evaluate(async()=>{
    const s=window.sandbox,{global:f,patches}=await s.clouds.checkpoint();
    const storm=s.sim.systems.find(s=>s.kind==='disturbance');
    const nest=patches.find(p=>p.hostId===storm.id),m=s.clouds.presentation.channels?.meshes.find(m=>m.id===storm.id);
    let core;
    if(nest&&m){
      const x=Math.floor(m.px),y=Math.floor(m.py-512);
      core={cell:m.dx*m.km,rm:m.rm,x,y};
      for(const k of ['water','eyeWater','eyeVapor','convection']){
        const a=nest[k];
        core[k]=Array.from(a.subarray(y*160+x-6,y*160+x+7),v=>+v.toFixed(3));
      }
    }
    const {project}=await import('./map-math.js');
    const o=project(storm.lon,storm.lat),km=6371*Math.cos(storm.lat*Math.PI/180);
    const a=project(-180,85),b=project(180,-85),w=640,h=512;
    const bins=Array.from({length:6},()=>({n:0,liquid:0,ice:0,convection:0,top:0,thick:0,thin:0,wet:0}));
    for(let y=0,i=0;y<h;y++)for(let x=0;x<w;x++,i++){
      const dx=a.x+(x+.5)*(b.x-a.x)/w-o.x,dy=a.y+(y+.5)*(b.y-a.y)/h-o.y;
      const bin=bins[Math.floor(km*Math.hypot(dx,dy)/150)];
      if(!bin)continue;
      bin.n++;
      const water=f.water[i],ice=f.ice[i];
      bin.liquid+=water;bin.ice+=ice;bin.convection+=f.convection[i];bin.top+=f.tower[i];
      bin.thick+=+(water+ice>1.2);bin.thin+=+(water+ice<.15);bin.wet+=+(water>1.2);
    }
    for(const row of bins)for(const k in row)if(k!=='n')row[k]=+(row[k]/row.n).toFixed(3);
    const times=window.durations.slice(2).sort((a,b)=>a-b);
    const percentile=q=>times[Math.floor(q*times.length)];
    return {bins,core,wind:storm.wind,eye:storm.eye,fieldTime:f.time,workerMs:s.clouds.workMeanMs,
      median:percentile(.5),p90:percentile(.9),frames:times.length,kernel:s.clouds.kernel};
  });
  if(report.fieldTime!==19)throw new Error('Incomplete atmospheric checkpoint: '+report.fieldTime);
  console.table(report.bins);delete report.bins;console.log(report);
  await page.keyboard.press('h');await page.mouse.move(715,490);
  for(let i=0;i<3;i++){await page.mouse.wheel(0,-160);await page.waitForTimeout(100)}
  await page.waitForTimeout(850);
  if(process.env.OUT)await page.screenshot({path:process.env.OUT});
  if(process.env.SERIES){
    const capture=async tag=>{
      await page.waitForFunction(()=>!sandbox.clouds.pending&&!sandbox.clouds.presentation.active);
      await page.waitForTimeout(240);
      await page.screenshot({path:process.env.SERIES+'-'+tag+'.png'});
    };
    const focus=await page.evaluate(()=>{
      const a=sandbox.sim.systems.find(s=>s.kind==='disturbance');
      return sandbox.screenPoint(a.lon,a.lat);
    });
    await page.mouse.move(focus.x,focus.y);
    for(let i=0;i<3;i++){await page.mouse.wheel(0,-160);await page.waitForTimeout(100)}
    await capture('regional');
    for(const layer of ['ir-ott','precipitation','day-night','cloud']){
      await page.locator('#layer-toggle').click();
      await page.locator('[data-layer="'+layer+'"]').click();
      await page.waitForFunction(l=>sandbox.clouds.lastLayer===l,layer);
      await capture(layer);
    }
    await page.mouse.move(focus.x,focus.y);
    for(let i=0;i<4;i++){await page.mouse.wheel(0,-160);await page.waitForTimeout(100)}
    await capture('eye');
    if(process.env.PLATES){
      await page.keyboard.press('h');
      await page.evaluate(()=>sandbox.inspectSystem(sandbox.sim.systems.find(s=>s.kind==='disturbance').id));
      await page.waitForSelector('#storm-mods button');
      await capture('info');
      await page.click('#storm-mods button');await page.click('#studio.plugin-picker [data-engine="satellite"]');
      await page.waitForSelector('#edit-advisory');
      await page.click('#edit-advisory');
      await page.locator('.choices button').first().click();
      await capture('studio');
      for(const [i,key] of ['water','ott','rb'].entries()){
        await page.locator('.choices button').nth(i).click();
        const file=page.waitForEvent('download');
        await page.click('#studio-share');await page.click('#save-title');await page.click('#save-image');
        await (await file).saveAs(process.env.SERIES+'-'+key+'.png');
      }
    }
  }
}finally{await browser.close()}
