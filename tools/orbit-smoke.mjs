// Run with a local server and Playwright. Uses isolated, disposable browser profiles.
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
const {chromium}=createRequire(import.meta.url)('playwright');
const browser=await chromium.launch({channel:'chrome'});
const origin=process.argv[2]||'http://127.0.0.1:8786/';
const errors=[];
const out=process.env.EXAMPLES;
if(out)await mkdir(out,{recursive:true});
async function check(mode){
  const mobile=mode==='touch';
  const p=await browser.newPage({hasTouch:mobile,reducedMotion:mode==='reduced'?'reduce':'no-preference',
    viewport:mobile?{width:390,height:844}:{width:1440,height:900}});
  p.setDefaultTimeout(9800);
  p.on('pageerror',e=>errors.push(e.message));
  if(mode==='poster')await p.addInitScript(()=>{
    const get=HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext=function(...args){
      return this.id==='home-projection'?null:get.apply(this,args);
    };
  });
  const photo=async name=>{if(out)await p.screenshot({path:out+'/'+mode+'-'+name+'.png'})};
  const hours=()=>p.getAttribute('#map','data-simulation-hours');
  const camera=()=>p.getAttribute('#map','data-view');
  const press=s=>mobile?p.tap(s):p.click(s);
  await p.goto(origin+'?lang='+ (mobile?'en':'zh'));
  await p.waitForFunction(()=>+document.querySelector('#map').dataset.cloudWorkerFrames>0);
  const fallback=mode==='poster';
  await p.waitForSelector(fallback?'.home-poster':'#home-projection');
  await p.waitForSelector('#home-projection[data-cloud-seed][data-cloud-hour="0"]',{state:'attached'});
  if(fallback)await p.waitForSelector('canvas.home-poster');
  assert.equal(Number(await hours()),0);
  assert.doesNotMatch(await p.innerText('#home'),/开始模拟|Start simulation/i);
  const box=await p.locator('#play-game').boundingBox();
  assert.ok(Math.abs(box.height-box.width)<1);
  await p.mouse.click(box.x+3,box.y+3);
  assert.ok(await p.isVisible('#home'));
  await photo('globe');
  if(fallback||mode==='reduced')await p.locator('#play-game').press('Enter');
  else {
    await press('#play-game');
    await p.waitForSelector('#home.departing');
    await p.waitForTimeout(325);
    assert.ok(await p.isVisible('#home-projection'));
    assert.equal(Number(await hours()),0);
    await photo('unfold');
  }
  await p.waitForSelector('#home',{state:'hidden'});
  await p.waitForFunction(()=>Number(document.querySelector('#map').dataset.simulationHours)>0);
  await press('#pause');
  if(fallback||mode==='reduced'){await p.close();return}
  await p.waitForTimeout(150);
  await photo('map');
  const frozen=await hours(),view=await camera();
  await p.evaluate(()=>document.querySelector('[data-layer="ir-bd"]').click());
  await p.waitForFunction(()=>document.querySelector('#map').dataset.renderedLayer==='ir-bd');
  await press('#open-home');
  await p.waitForSelector('#home.returning');
  await p.waitForSelector('#home-projection[data-cloud-hour]');
  assert.ok(Math.abs(+await p.getAttribute('#home-projection','data-cloud-hour')-Number(frozen))<=.51);
  await photo('fold');
  assert.equal(await hours(),frozen);
  await p.waitForSelector('#home:not(.returning)');
  await press('#play-game');
  await p.waitForSelector('#home',{state:'hidden'});
  assert.equal(await camera(),view);
  assert.equal(await p.getAttribute('#map','data-rendered-layer'),'ir-bd');
  await p.evaluate(()=>document.querySelector('[data-layer="cloud"]').click());
  await p.waitForFunction(()=>document.querySelector('#map').dataset.renderedLayer==='cloud');
  if(mobile){
    await p.touchscreen.tap(143,318);
    await p.waitForTimeout(520);
    assert.ok(await p.isHidden('#spawn-menu'));
    const session=await p.context().newCDPSession(p);
    await session.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:143,y:318}]});
    await p.waitForSelector('#spawn-menu');
    await session.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  }else await p.mouse.click(309,307);
  await p.waitForSelector('#spawn-menu');
  await press('[data-spawn=low]');
  assert.ok(await p.isHidden('#spawn-go'));
  assert.equal(await p.getAttribute('#map','data-last-spawn-kind'),null);
  await press('#spawn-title');
  await press('#spawn-go');
  assert.equal(await p.getAttribute('#map','data-last-spawn-kind'),'low');
  assert.equal(await hours(),frozen);
  console.log('PASS',mode,'entry, paused return, camera and explicit creation');
  for(const [width,height] of mobile?[[320,640],[390,844],[852,393]]:[[1440,900],[1241,850],[950,800],[780,375]]){
    await p.setViewportSize({width,height});
    await p.waitForTimeout(160);
    const positions=await p.evaluate(()=>{
      const $=s=>document.querySelector(s),all=new Set();
      for(let lang=0;lang<2;lang++){
        for(const layer of ['cloud','precipitation','ir-bd','pressure','outbreak','sst']){
          $('[data-layer="'+layer+'"]').click();
          all.add(['#products','#layer-toggle','#pause','.rates','#find','#open-home'].map(s=>{
            const r=$(s).getBoundingClientRect();
            return [r.left,r.right].map(Math.round).join(':');
          }).join(' '));
        }
        $('#language-toggle').click();
      }
      return [...all];
    });
    assert.equal(positions.length,1,'controls moved at '+width+': '+positions);
  }
  await p.close();
}
try{
  for(const mode of ['desktop','touch','reduced','poster'])await check(mode);
  assert.deepEqual(errors,[]);
  console.log('PASS fixed controls, reduced motion, keyboard and WebGL fallback');
}finally{await browser.close()}
