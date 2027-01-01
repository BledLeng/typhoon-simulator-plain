import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const {chromium}=createRequire(import.meta.url)('playwright');
const browser=await chromium.launch({channel:'chrome'});
try{
 const p=await browser.newPage({viewport:{width:430,height:860},isMobile:true,hasTouch:true,serviceWorkers:'block'});
 const errors=[];
 p.on('pageerror',e=>errors.push(e.stack||e.message));
 p.setDefaultTimeout(14500);
 const url=process.argv[2]||'http://127.0.0.1:8786/';
 await p.goto(url+'?lang=zh');
 await p.click('#manage-mods');
 assert.equal(await p.locator('.mod-row').count(),0);
 await p.setInputFiles('#mod-file',['intensity-lab','pacific-watch'].map(n=>new URL('../examples/'+n+'.tmod',import.meta.url).pathname));
 await p.waitForFunction(()=>document.querySelectorAll('.mod-row').length===2);
 await p.locator('.mod-toggle input').last().click();
 assert.equal(await p.locator('.mod-toggle input').last().isChecked(),false);
 await p.locator('.mod-toggle input').last().click();
 // Reproduce an installed overlay becoming ready before the terrain on reload.
 await p.route('**/data/ne_50m_land.geojson',async route=>{
   await new Promise(resolve=>setTimeout(resolve,350));
   await route.continue();
 },{times:1});
 await p.goto(url+'?lang=en&case=pacific');
 await p.waitForFunction(()=>Number(document.querySelector('#map').dataset.simulationHours)>1.3);
 await p.click('#find');
 await p.fill('#query','taipei');
 await p.locator('#matches .place-result').filter({hasText:'Taipei'}).first().click();
 await p.waitForTimeout(600);
 await p.click('#find');await p.fill('#query','01W');
 await p.locator('#matches button').filter({hasText:'01W'}).first().click();
 // An overlay is not an observation. The only installed viewer opens directly.
 await p.click('#storm-mods button[data-engine=dashboard]');
 await p.waitForSelector('.metric-grid article');
 assert.equal(await p.locator('.metric-grid article').count(),6);
 assert.ok(await p.locator('.metric-grid strong').first().innerText()!=='—');
 const [download]=await Promise.all([p.waitForEvent('download'),p.click('.metric-toolbar button')]);
 assert.equal(download.suggestedFilename(),'examples.intensity.csv');
 await p.click('#studio-close');
 assert.deepEqual(errors,[]);
 console.log('PASS new profile, multi-file install, disable/enable, offline city search, live dashboard + CSV',url);
}finally{await browser.close()}
