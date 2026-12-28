// Run the real browser worker and 150 s circulation loop, without changing player saves.
// node tools/basin-run.mjs OUTPUT_DIR seed:ordinal:days [...] (one isolated tab per case)
import {createRequire} from 'node:module';
import {mkdir,writeFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
const {chromium}=createRequire(import.meta.url)('playwright');
const [out,...specs]=process.argv.slice(2);
assert(out && specs.length);
const multiplier=Number(process.env.GENESIS_MULTIPLIER??1);
assert(Number.isFinite(multiplier)&&multiplier>=.25&&multiplier<=4);
await mkdir(out,{recursive:true});
const b=await chromium.launch({channel:'chrome',args:['--disable-background-timer-throttling','--disable-renderer-backgrounding']});
async function experiment(spec){
 const [seed,ordinal,days]=spec.split(':').map(Number);
 assert(seed>0&&ordinal>0&&days>0&&days<=365);
 const page=await b.newPage({serviceWorkers:'block',viewport:{width:1440,height:1080}});
 const fname=out+'/'+spec.replaceAll(':','-')+'.json';
 page.on('pageerror',e=>console.error(spec,e.message));
 page.on('console',m=>{if(m.type()==='error')console.error(spec,m.text().slice(0,200))});
 await page.exposeFunction('saveProgress',async data=>{
   await writeFile(fname,JSON.stringify(data));
   const counts={};
   for(const r of data.records)if(r.ty!==undefined||r.ts!==undefined)counts[r.namedIn]=(counts[r.namedIn]||0)+1;
   console.log(spec,'day',data.hours/24,'elapsed',data.seconds,'s',counts);
 });
 await page.route('**/app.js*',async r=>{
   const res=await r.fetch();
   const body=(await res.text()).replace('if(animation){','if(weather)return; if(animation){')
     .replace('studio.attachStudio(weather,landPath','weather.paused=true;window.experiment=weather;return;studio.attachStudio(weather,landPath');
   await r.fulfill({response:res,body});
 });
 await page.route('**/weather.js*',async r=>{
   const res=await r.fetch();
   const body=(await res.text()).replace('crypto.getRandomValues(new Uint32Array(1))[0]',String(seed))
     .replace('this.sim.populate();','this.sim.env.seasonDay='+ordinal+';this.sim.env.genesisMultiplier='+multiplier+';this.sim.identifiers.startDay='+ordinal+';this.sim.populate();');
   await r.fulfill({response:res,body});
 });
 await page.goto((process.env.ORIGIN||'http://127.0.0.1:8786')+'/?lang=zh');
 await page.waitForFunction(()=>window.experiment);
 await page.evaluate(async({days,seed,ordinal,multiplier})=>{
   const {sim,clouds}=window.experiment;
   const {namingBasin}=await import('./storm-names.js');
   const {toKnots}=await import('./cyclone-grades.js');
   const {CLOUD_STEP_HOURS:step,TICKS_PER_HOUR:hz}=await import('./cloud-clock.js');
   if(sim.seed!==seed||sim.env.seasonDay!==ordinal||sim.env.genesisMultiplier!==multiplier||sim.hours||step*hz!==12)throw Error('Bad initial conditions');
   clouds.view={west:100,east:180,south:0,north:51.3260350499197};
   clouds.paused=true;clouds.invalidate=()=>{};
   const start=performance.now(),m=new Map();
   const observe=(tick,full)=>{
     for(const s of sim.systems){
       if(s.kind!=='cloud'&&s.kind!=='disturbance')continue;
       if(s.kind==='cloud'&&!full)continue;
       if(s.injected)throw Error('Manual insertion');
       const basin=namingBasin(s.lon,s.lat),kt=toKnots(s.wind);
       if(!m.has(s.id))m.set(s.id,{id:s.id,basin,init:[tick/hz,s.lon,s.lat],threshold:s.genesisThreshold,
         fav:0,inc:0,org:0,max:0,hours:0,wet:0,rot:0,conv:0,heat:0,good:0});
       const d=m.get(s.id);
       if(s.kind==='cloud'){
         d.fav=Math.max(d.fav,s.favorableHours);
         d.inc=Math.max(d.inc,s.incubation);d.org=Math.max(d.org,s.organization);
         const e=sim.environmentAt(s.lon,s.lat);
         const rot=Math.sign(s.lat)*s.fieldVorticity>1.56e-6,con=s.fieldConvergence>6.7e-7,
           moist=s.convection>.34,hot=e.sst>=27&&e.shear<19;
         d.hours+=step;d.rot+=rot*step;d.conv+=con*step;d.wet+=moist*step;d.heat+=hot*step;
         d.good+=(rot&&con&&moist&&hot)*step;
       }else{
         if(d.form===undefined){d.form=tick/hz;d.origin=basin;d.genPos=[s.lon,s.lat]}
         if(kt>=34&&d.ts===undefined){d.ts=tick/hz;d.namedIn=basin;d.name=s.stormName;d.code=s.trackCode}
         if(kt>=64&&d.ty===undefined){d.ty=tick/hz;d.strongIn=basin}
         if(kt>d.max){d.max=kt;d.peakAt=tick/hz;d.peakIn=basin;d.p=s.pressure}
         d.last=tick/hz;
       }
     }
   };
   for(let i=0;i<days*48;i++){
     await new Promise((resolve,reject)=>{
       const timeout=setTimeout(()=>reject(Error('Worker timeout '+clouds.error)),15000);
       clouds.onPublish=()=>{clearTimeout(timeout);resolve()};
       clouds.update(performance.now());
       if(!clouds.worker||clouds.error)reject(Error('No worker'));
     });
     if(Math.abs(i*step-clouds.fieldHours)>1e-6)throw Error('Field lag');
     for(let k=0;k<12;k++){observe(i*12+k,k===0);sim.step(1/hz)}
     if((i+1)%240===0||i+1===days*48)await window.saveProgress({seed,ordinal,env:sim.env,hours:(i+1)*step,
       seconds:Math.round((performance.now()-start)/1000),kernel:clouds.kernel,records:[...m.values()]});
   }
 },{seed,ordinal,days,multiplier});
 await page.close();
}
try{await Promise.all(specs.map(experiment))}finally{await b.close()}
