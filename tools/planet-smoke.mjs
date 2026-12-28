// Local UI/solver integration, disposable Chromium profile; no native app input.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdir} from 'node:fs/promises';
const {chromium}=createRequire(import.meta.url)('playwright');
const browser=await chromium.launch({channel:'chrome'});
try{
  const p=await browser.newPage({viewport:{width:1360,height:828},serviceWorkers:'block'});
  const errors=[];
  p.on('pageerror',e=>errors.push(e.message));
  const shot=async name=>{
    if(!process.env.EXAMPLES)return;
    await mkdir(process.env.EXAMPLES,{recursive:true});
    await p.screenshot({path:process.env.EXAMPLES+'/'+name+'.png'});
  };
  const click=sel=>p.locator(sel).click();
  const layer=async id=>{
    await click('#layer-toggle');await click('[data-layer="'+id+'"]');
    await p.waitForSelector('#map[data-rendered-layer="'+id+'"]');
    await p.waitForTimeout(440);
  };
  await p.goto(new URL('?case=pacific&lang=zh',process.argv[2]||'http://127.0.0.1:8786/').href);
  await p.waitForFunction(()=>+document.querySelector('#map').dataset.cloudWorkerFrames>0);
  await click('#pause');await layer('wind');
  const trails=p.locator('#wind-trails');
  await trails.waitFor();
  const pixels=()=>trails.evaluate(c=>{
    const rgba=c.getContext('2d').getImageData(0,0,c.width,c.height).data;
    let sum=0;
    for(let j=3;j<rgba.length;j+=4)sum+=rgba[j];
    return sum;
  });
  const still=await pixels();
  assert.ok(still>0);
  await p.waitForTimeout(210);
  assert.equal(await pixels(),still);
  await click('#pause');await p.waitForTimeout(350);
  const playing=await pixels();await p.waitForTimeout(150);
  assert.notEqual(await pixels(),playing);
  await click('#pause');await p.waitForTimeout(400);
  await shot('wind');
  await layer('cloud');await trails.waitFor({state:'hidden'});
  const hours=()=>p.locator('#map').getAttribute('data-simulation-hours');
  const frozen=await hours();
  await click('#environment-edit-toggle');
  assert.equal(await p.locator('#env-seaTemperature').getAttribute('min'),'15');
  await p.locator('#env-seasonDay').evaluate(el=>{
    el.value=15;el.dispatchEvent(new Event('input',{bubbles:true}));
  });
  await click('#tab-2');await p.waitForTimeout(430);
  await shot('events');
  await click('#editor-close');
  await click('#find');await p.fill('#query','76, 55');await p.keyboard.press('Enter');
  await p.waitForTimeout(800);await layer('sea-ice');await shot('january-ice');
  await layer('cloud');await shot('january-satellite');
  await click('#open-home');await p.waitForSelector('#home-projection[data-cryosphere=true]');
  await p.waitForTimeout(900);await shot('january-globe');
  assert.equal(await hours(),frozen);
  assert.deepEqual(errors,[]);
  console.log('PASS wind animation, paused frames, season change, ice layer, globe, frozen clock');
}finally{await browser.close()}
