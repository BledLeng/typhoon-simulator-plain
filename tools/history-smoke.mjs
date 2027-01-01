import choose from './choose.cjs';
// A disposable browser context only. Exercise retirement and a legacy
// checkpoint with no catalog without adding any hooks to the game.
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
const {chromium}=createRequire(import.meta.url)('playwright');
const browser=await chromium.launch({channel:'chrome'});
try{
 const p=await browser.newPage({serviceWorkers:'block'}),errors=[];
 p.on('pageerror',e=>errors.push(e.message));
 await p.route(/\/app\.js(\?|$)/,async r=>{
   const response=await r.fetch();await r.fulfill({response,body:await response.text()+'\nglobalThis.game=()=>weather;'});
 });
 await (await import('./install-test-plugins.cjs')).default(p);
 await p.goto(new URL('?case=pacific&lang=en',process.argv[2]||'http://127.0.0.1:8786/').href);
 await p.waitForFunction(()=>window.game?.()?.clouds?.collecting);
 await choose(p,'#time-rate','6');
 await p.waitForFunction(()=>game().sim.hours>4);
 await p.click('#pause');
 const past=await p.evaluate(async()=>{
   const w=game();await w.clouds.flush();
   const {putSave}=await import('./save-store.js');
   const s=w.sim.systems.find(x=>x.trackCode==='01W');
   w.sim.finishSystem(s,'消散');w.sim.systems=w.sim.systems.filter(x=>x!==s);
   const save=await w.checkpoint();
   const entry=save.atmosphere.history.get(s.id);
   if(!entry?.retired)throw Error('Missing retired storm');
   await putSave({id:crypto.randomUUID(),name:'Legacy',date:Date.now(),hours:w.sim.hours},save);
   return {count:entry.frames.length,hour:w.sim.hours};
 });
 assert.ok(past.count>=2);
 for(const scope of ['run','saves']){
   await p.click('#find');await p.click('#search-source');await p.click('[data-scope='+scope+']');
   await p.fill('#query',scope==='run'?'01w':'legacy');
   await p.click('#matches .history-result');
   await p.waitForSelector('#history-map');
   assert.equal(await p.locator('#history-tools [data-engine=incline]').count(),scope==='run'?1:0);
   assert.equal(+(await p.getAttribute('#history-time','max')),past.count-1);
   await p.locator('#history-time').press('Home');
   await p.click('#history-tools [data-engine=satellite]');
   await p.waitForSelector('#obs-time');
   assert.equal(await p.inputValue('#obs-time'),'0');
   await p.locator('.choices button').nth(1).click();
   const result=p.waitForEvent('download');
   assert.ok(await p.isHidden('#save-image'));
   await p.click('#studio-share');
   await p.click('#save-title');
   await p.click('#save-image');
   const file=await result;
   assert.match(file.suggestedFilename(),/ir-ott.*png$/);
   assert.equal(await file.failure(),null);
   await p.click('#studio-close');
   await p.waitForTimeout(430);
   assert.deepEqual(await p.evaluate(()=>[game().sim.hours,game().paused,game().sim.completed.length]),[past.hour,true,1]);
   if(scope==='run'){
     // Deleting the viewer must not remove frames or resurrect it from a save.
     await p.click('#open-home');await p.click('#manage-mods');
     const row=p.locator('.mod-row:has([data-kind=incline])');
     await row.locator('.remove').click();await row.locator('.remove').click();
     assert.equal(await row.count(),0);
     await p.click('#studio-close');await p.click('#play-game');
     await p.waitForSelector('#home',{state:'hidden'});
   }
 }
 assert.deepEqual(errors,[]);
 console.log('PASS: ended track, old slot without index, exact frame, OTT download; run unchanged',past);
}finally{await browser.close()}
