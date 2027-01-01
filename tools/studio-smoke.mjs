import choose from './choose.cjs';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const {chromium}=createRequire(import.meta.url)('playwright');
const b=await chromium.launch({channel:'chrome'});
try{
  const p=await b.newPage({viewport:{width:1280,height:800}});
  const errors=[];
  p.setDefaultTimeout(12500);
  p.on('pageerror',e=>errors.push(e.message));
  p.on('console',m=>{if(m.type()==='error'||m.text().includes('Plate GPU unavailable'))errors.push(m.text())});
  const origin=process.argv[2]||'http://127.0.0.1:8786/';
  const click=id=>p.click('#'+id);
  const hours=()=>p.locator('#map').getAttribute('data-simulation-hours');
  const delay=ms=>p.waitForTimeout(ms);
  await p.goto(origin+'?lang=zh');
  await p.waitForSelector('#home[open]');
  await p.waitForFunction(()=>Number(document.querySelector('#map').dataset.cloudWorkerFrames)>0);
  assert.equal(Number(await hours()),0);
  await click('manage-mods');
  assert.equal(await p.locator('.mod-row').count(),0);
  await p.setInputFiles('#mod-file',['satellite','warm-core','forecast'].map(name=>new URL('../plugins/official-'+name+'.tmod',import.meta.url).pathname));
  await p.waitForSelector('.mod-row:nth-of-type(4)');
  assert.equal(await p.locator('.mod-row').count(),3);
  await p.click('.remove');await p.click('.remove');
  await p.reload();await click('manage-mods');
  assert.equal(await p.locator('.mod-row').count(),2);
  await click('studio-close');
  const add=async file=>{const chooser=p.waitForEvent('filechooser');await click('add-mod');await (await chooser).setFiles(file)};
  await add({name:'bad.tmod',mimeType:'application/json',buffer:Buffer.from('{"script":"bad"}')});
  await p.waitForSelector('.home-notice:not(:empty)');
  assert.match(await p.textContent('.home-notice'),/无法/);
  await add(new URL('../plugins/official-satellite.tmod',import.meta.url).pathname);
  await p.waitForFunction(()=>document.querySelector('.home-notice').textContent.includes('已添加'));
  await click('play-game');
  await p.waitForFunction(()=>Number(document.querySelector('#map').dataset.simulationHours)>0);
  await click('open-home');await click('manage-mods');
  assert.equal(await p.locator('.mod-row').count(),3);
  console.log('PASS lobby, remove, invalid import, reinstall and resume');
  await p.goto(origin+'?lang=zh&case=pacific');
  await p.waitForFunction(()=>Number(document.querySelector('#map').dataset.simulationHours)>2.1);
  await click('find');
  await p.locator('#matches button').filter({hasText:'01W'}).first().click();
  await p.click('#storm-mods button');await p.click('#studio.plugin-picker [data-engine="satellite"]');
  await p.waitForSelector('#obs-hour');
  const frozen=await hours();
  const auto=await p.inputValue('#obs-wind');
  assert.ok(await p.isHidden('#obs-wind'));
  await click('edit-advisory');
  await p.fill('#obs-wind','133.2');
  await p.fill('#obs-pressure','908.5');
  const download=async id=>{
    assert.ok(await p.isHidden('#'+id));
    await click('studio-share');
    await p.locator('.format').nth(id==='save-loop'?1:0).click();
    assert.ok(await p.isHidden('#'+id));
    await click('save-title');
    const event=p.waitForEvent('download',{timeout:45000});
    await click(id);
    const file=await event;
    if(process.env.EXAMPLES)await file.saveAs(process.env.EXAMPLES+'/'+id+'.png');
    return readFile(await file.path());
  };
  const png=await download('save-image');
  assert.equal(png.readUInt32BE(16),1800);
  await click('auto-values');
  assert.equal(await p.inputValue('#obs-wind'),auto);
  // A seek to the same model time must always produce the same pixels,
  // regardless of the previous hour or infrared palette.
  for(let k=0;k<4;k++){
    await p.locator('.choices button').nth(k).click();
    const stats=await p.evaluate(()=>{
      const slider=document.querySelector('#obs-time'),canvas=document.querySelector('.plate-preview canvas');
      const ctx=document.createElement('canvas').getContext('2d',{willReadFrequently:true});
      ctx.canvas.width=120;ctx.canvas.height=90;
      function render(i){
        slider.value=i;slider.dispatchEvent(new Event('input'));
        ctx.drawImage(canvas,0,50,1800,1350,0,0,120,90);
        return ctx.getImageData(0,0,120,90).data;
      }
      const n=+slider.max,first=render(0),changes=[];
      let previous=first;
      for(let i=1;i<=n;i++){
        const data=render(i);
        changes.push(data.reduce((sum,v,j)=>sum+Math.abs(v-previous[j]),0)/(data.length*.75));
        previous=data;
      }
      const again=render(0);
      return {same:first.every((v,j)=>v===again[j]),peak:Math.max(...changes),n,differences:changes.map(x=>x.toFixed(1)).join(' ')};
    });
    assert.ok(stats.same);
    assert.ok(stats.peak<[10,32,36,15][k],JSON.stringify(stats));
    console.log('Product',k,stats);
  }
  await p.locator('.choices button').nth(1).click();
  await choose(p,'#obs-rate','12');
  await click('obs-play');await delay(340);await click('obs-play');
  const fingerprint=()=>p.locator('.plate-preview canvas').evaluate(c=>c.toDataURL());
  const preview=await fingerprint();
  const animation=await download('save-loop');
  assert.ok(preview===await fingerprint(),'Export must not repaint the preview');
  assert.equal(animation.readUInt32BE(animation.indexOf('acTL')+4),Number(await p.locator('#obs-time').getAttribute('max'))+1);
  assert.equal(animation.readUInt32BE(animation.indexOf('acTL')+8),1);
  assert.equal(animation.readUInt16BE(animation.indexOf('fcTL')+26),12);
  assert.equal(await hours(),frozen);
  if(process.env.EXAMPLES)await p.screenshot({path:process.env.EXAMPLES+'/studio.jpg'});
  await p.locator('#obs-time').evaluate(el=>{el.value=Number(el.max)-1;el.dispatchEvent(new Event('input'))});
  await click('obs-play');
  await p.waitForFunction(()=>document.querySelector('#obs-play').textContent==='播放');
  await delay(200);
  assert.equal(await p.inputValue('#obs-time'),await p.locator('#obs-time').getAttribute('max'));
  await p.keyboard.press('Escape');
  await p.waitForFunction(t=>Number(document.querySelector('#map').dataset.simulationHours)>Number(t),frozen);
  await click('pause');await delay(350);const before=await hours();
  await p.setViewportSize({width:390,height:844});
  await p.click('#storm-mods button');await p.click('#studio.plugin-picker [data-engine="satellite"]');await p.waitForSelector('#obs-rate');
  assert.equal(await p.locator('#obs-rate').evaluate(b=>b.value),'12');
  if(process.env.EXAMPLES){
    await p.waitForTimeout(430);
    await p.screenshot({path:process.env.EXAMPLES+'/mobile.jpg'});
  }
  await click('studio-close');await delay(360);
  assert.equal(await hours(),before);
  assert.deepEqual(errors,[]);
  console.log('PASS automatic and manual values, PNG, APNG @ 12fps, playback, freeze and preserve pause');
}finally{await b.close()}
