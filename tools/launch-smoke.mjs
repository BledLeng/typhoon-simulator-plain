// Run against the local server. Force a cold cache and interrupt the module
// graph and the coastline independently; a fast loopback masks both races.
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
const {chromium}=createRequire(import.meta.url)('playwright');
const browser=await chromium.launch({channel:'chrome'});
const origin=process.argv[2]||'http://127.0.0.1:8786/';
const pauseRequest=async (page,match)=>{
  let release,seen;
  const wait=new Promise(resolve=>{release=resolve});
  const received=new Promise(resolve=>{seen=resolve});
  await page.route(match,async route=>{
    seen(); await wait; await route.continue();
  });
  return {release,received};
};
async function cold(reduce){
  const page=await browser.newPage({serviceWorkers:'block',hasTouch:reduce,
    reducedMotion:reduce?'reduce':'no-preference',
    viewport:reduce?{width:390,height:844}:{width:1260,height:800}});
  page.setDefaultTimeout(12000);
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  const mod=await pauseRequest(page,'**/app.js*');
  const land=await pauseRequest(page,'**/ne_50m_land.geojson');
  const homeOnly=async()=>{
    const state=await page.evaluate(()=>{
      const home=document.querySelector('#home'), shell=document.querySelector('.map-shell');
      const touch=document.elementFromPoint(innerWidth/2,innerHeight*.55);
      return [home.open,home.scrollTop,shell.inert,getComputedStyle(shell).visibility,touch.id];
    });
    assert.deepEqual(state,[true,0,true,'hidden','play-game']);
  };
  try{
    await page.goto(origin+'?lang=zh',{waitUntil:'commit'});
    await mod.received;
    await page.waitForSelector('#home[open]');
    await homeOnly();
    assert.equal(await page.innerText('#home .home-name p'),'热带气旋模拟器');
    const motion=await page.evaluate(()=>getComputedStyle(document.querySelector('.home-earth')).animationName);
    assert.equal(motion,reduce?'none':'rise');
    if(reduce)await page.touchscreen.tap(195,460);else await page.mouse.click(630,440);
    await page.waitForSelector('#home.waiting');
    mod.release();
    await land.received;
    // Wait past the former forced entry timeout.
    await page.waitForTimeout(1250);
    await homeOnly();
    land.release();
    await page.waitForSelector('#home',{state:'hidden'});
    await page.waitForSelector('#map[data-ready][data-map-render-ms]');
    assert.equal(await page.locator('.map-shell').evaluate(el=>el.inert),false);
    assert.deepEqual(errors,[]);
  }finally{mod.release();land.release();await page.close()}
}
try{
  await cold(false); await cold(true);
  const p=await browser.newPage({serviceWorkers:'block'});
  await p.route('**/ne_50m_land.geojson',r=>r.abort());
  await p.goto(origin+'?lang=en');
  await p.waitForSelector('#home[open] #launch-retry',{timeout:12000});
  assert.equal(await p.isVisible('#map'),false);
  await p.unroute('**/ne_50m_land.geojson');
  await p.click('#launch-retry');
  await p.waitForSelector('#home[open] #manage-saves:enabled');
  assert.equal(await p.isVisible('#launch-retry'),false);
  console.log('PASS: cold start, queued tap, reduced motion, slow coastline, failure and retry');
}finally{await browser.close()}
