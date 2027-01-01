import choose from './choose.cjs';
// Capture the actual UI and exercise the example plugin in a fresh browser context.
import {createRequire} from 'node:module';
import {mkdir} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
const {chromium}=createRequire(import.meta.url)('playwright');
const site=process.argv[2]||'http://127.0.0.1:8786/';
const output=process.env.EXAMPLES || fileURLToPath(new URL('../docs/views/',import.meta.url));
const sample=fileURLToPath(new URL('../examples/wide-ir.tmod',import.meta.url));
await mkdir(output,{recursive:true});
const b=await chromium.launch({channel:'chrome'});
try{
  for(const lang of (process.env.LANGUAGES||'en,zh').split(',')){
    const p=await b.newPage({viewport:{width:1440,height:864},colorScheme:'dark',serviceWorkers:'block'});
    p.setDefaultTimeout(30000);
    const errors=[];
    p.on('pageerror',e=>errors.push(e.message));
    const click=id=>p.click('#'+id);
    async function snap(name){
      await p.mouse.move(1320,50);
      await p.waitForTimeout(650);
      await p.screenshot({path:output+'/'+lang+'-'+name+'.jpg',quality:91});
      console.log(lang,name);
    }
    await (await import('./install-test-plugins.cjs')).default(p);
    await p.goto(site+'?lang='+lang);
    await p.waitForSelector('#home[open]');
    await snap('home');
    const chooser=p.waitForEvent('filechooser');
    await click('add-mod');
    await (await chooser).setFiles(sample);
    await p.waitForSelector('.home-notice:not(:empty)');
    await click('manage-mods');
    assert.equal(await p.locator('.mod-row').count(),5);
    await p.goto(site+'?lang='+lang+'&case=pacific');
    await p.waitForFunction(()=>+document.querySelector('#map').dataset.cloudWorkerFrames>0);
    await p.locator('#day-time').evaluate(el=>{
      el.value=19*60;
      for(const type of ['input','change'])el.dispatchEvent(new Event(type));
    });
    await choose(p,'#time-rate','6');
    const time=()=>p.locator('#map').getAttribute('data-simulation-hours');
    await p.waitForFunction(()=>Math.abs(+document.querySelector('#map').dataset.simulationHours-19)<1e-5,null,{timeout:95000});
    const when=await time();
    await click('find');await p.fill('#query','01W');await p.keyboard.press('Enter');
    await p.waitForSelector('#storm-mods button');
    await p.waitForTimeout(700);
    await snap('track');
    await click('close-panel');
    await click('zoom-in');await p.waitForTimeout(500);
    await p.keyboard.press('h');await snap('bands');
    await p.keyboard.press('h');
    for(const layer of ['ir-ott','precipitation','cooling']){
      await click('layer-toggle');await p.click('[data-layer="'+layer+'"]');
      await p.waitForFunction(layer=>document.querySelector('#map').dataset.renderedLayer===layer,layer);
      await snap(layer);
    }
    await click('find');await p.fill('#query','01W');await p.keyboard.press('Enter');
    await p.click('#storm-mods button');
    await p.locator('#studio.plugin-picker button').filter({hasText:lang==='zh'?'广角双红外':'Wide infrared'}).click();
    await p.waitForSelector('.plate-preview canvas');
    assert.equal(await p.locator('.choices button').count(),2);
    assert.equal(await p.locator('#obs-rate').evaluate(b=>b.value),'6');
    await p.locator('.choices button').last().click();
    await snap('plugin');
    await click('studio-share');
    await click('save-title');
    const download=p.waitForEvent('download');
    await click('save-image');
    const file=await download;
    assert.equal(await file.failure(),null);
    assert.match(file.suggestedFilename(),/\.png$/);
    assert.equal(await time(),when);
    assert.deepEqual(errors,[]);
    await p.close();
    console.log('PASS',lang,'sample plugin, two IR products, 6 fps, PNG export and paused clock');
  }
}finally{await b.close()}
