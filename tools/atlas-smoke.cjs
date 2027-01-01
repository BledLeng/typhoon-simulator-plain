const choose=require('./choose.cjs');
// NODE_PATH or a project-local installation of Playwright. No external website.
const {chromium} = require('playwright');
const assert = require('node:assert/strict');
const target = process.argv[2] || 'http://127.0.0.1:8786/';
(async()=>{
  const browser = await chromium.launch({channel:'chrome'});
  try {
    const ctx = await browser.newContext({viewport:{width:1250,height:810}});
    const page = await ctx.newPage();
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on('pageerror',e=>errors.push(e.message));
    const ready = () => page.waitForFunction(()=>Number(document.querySelector('#map').dataset.cloudWorkerFrames)>0);
    const click = id => page.locator('#'+id).click();
    const data = () => page.locator('#map').evaluate(e=>({...e.dataset}));
    await page.goto(target+'?lang=zh&case=pacific');
    await ready();
    await click('pause');
    await page.waitForFunction(()=>document.querySelector('#actual-rate').textContent==='已暂停');
    const time = (await data()).simulationHours;
    assert.equal(await page.textContent('#sim-calendar'),'8月28日 · 夏季');
    await click('find');
    await page.fill('#query','-28, 145');
    await page.keyboard.press('Enter');
    await page.waitForFunction(()=>document.querySelector('#sim-calendar').textContent==='8月28日 · 冬季');
    await click('environment-edit-toggle');
    await page.click('[aria-controls="adjust-seasonDay"]');
    await page.locator('#env-seasonDay').press('Home');
    assert.equal(await page.textContent('#sim-calendar'),'1月1日 · 夏季');
    await click('reset-environment');
    await click('editor-close');
    const eye=page.locator('#info-toggle'),eyeBox=await eye.boundingBox();
    await page.mouse.move(eyeBox.x+18,eyeBox.y+18);await page.mouse.down();
    const pressed=await eye.evaluate(e=>[getComputedStyle(e).filter,getComputedStyle(e).scale]);
    assert.match(pressed[0],/brightness\(0\.76\)/);
    assert.equal(pressed[1],'none');await page.mouse.up();
    await page.waitForSelector('.hide-info');
    assert.equal(await page.locator('#system-count,.map-footer,#bearing').count(),0);
    await page.keyboard.press('h');
    assert.equal(await page.locator('.hide-info').count(),0);
    assert.equal(await page.locator('#landfall-sound,#environment-toggle,#grid-toggle,#wind-rings').count(),0);
    await click('find');
    await page.fill('#query','01W');
    await page.keyboard.press('Enter');
    await click('expand-storm');
    await page.locator('#steer').waitFor();
    assert.equal((await data()).intervenedStorm,'');
    await click('close-panel');
    await page.keyboard.press('Shift');
    assert.equal((await data()).intervenedStorm,'');
    await click('find');
    await page.fill('#query','01W');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Shift');
    assert.ok((await data()).intervenedStorm);
    await page.keyboard.press('Escape');
    assert.equal((await data()).intervenedStorm,'');
    await click('environment-edit-toggle');
    await click('tab-2');
    await click('editor-close');
    await click('layer-toggle');
    const layers = await page.locator('[data-layer]').evaluateAll(all=>all.map(b=>b.dataset.layer));
    assert.ok(layers.includes('precipitation'));
    assert.ok(layers.includes('snow')&&layers.includes('outbreak'));
    for (const layer of layers.slice(1)) {
      // The departing, inert menu can still be onscreen for a few frames.
      if (await page.locator('#layer-menu').evaluate(el=>el.hidden)) await click('layer-toggle');
      const frames=Number((await data()).cloudWorkerFrames);
      await page.locator('[data-layer="'+layer+'"]').click();
      await page.waitForFunction(n=>Number(document.querySelector('#map').dataset.cloudWorkerFrames)>n,frames);
      const units={sst:'°C',humidity:'%',temperature:'°C',pressure:'hPa',shear:'m/s',cooling:'°C',ohc:'kJ/cm²'};
      if(units[layer]){
        await page.waitForFunction(l=>document.querySelector('#map').dataset.renderedLayer===l,layer);
        await page.mouse.move(710,440);
        await page.waitForSelector('#rain-probe:visible');
        const value=await page.innerText('#rain-probe');
        assert.ok(value.includes(units[layer])&&!value.includes('NaN'),layer+': '+value);
      }
      if(layer==='snow'||layer==='outbreak'){
        await page.waitForFunction(l=>document.querySelector('#map').dataset.renderedLayer===l,layer);
        assert.ok(await page.isVisible('#satellite-scale'));
      }
      if(layer==='precipitation'){
        await page.waitForFunction(()=>document.querySelector('#map').dataset.renderedLayer==='precipitation');
        await page.mouse.move(630,420);
        await page.waitForSelector('#rain-probe:visible');
        assert.match(await page.innerText('#rain-probe'),/mm\/h/);
        const overlaps=await page.evaluate(()=>{
          const a=document.querySelector('#satellite-scale').getBoundingClientRect();
          const b=document.querySelector('.simulation-clock').getBoundingClientRect();
          return a.left<b.right&&a.right>b.left&&a.top<b.bottom&&a.bottom>b.top;
        });
        assert.equal(overlaps,false);
      }
    }
    assert.equal((await data()).simulationHours,time);
    assert.ok(await page.isHidden('#language-toggle'));
    await click('open-home');await click('home-settings');await click('language-toggle');
    await click('play-game');await page.waitForSelector('#home',{state:'hidden'});
    await click('time-reveal');
    assert.equal(await page.textContent('#sim-calendar'),'Aug 28 · Summer');
    await choose(page,'#time-rate','24');
    const n=Math.floor(Number(time))+1+17/60;
    await page.locator('#day-time').evaluate((el,n)=>{
      el.value=n*60;el.dispatchEvent(new Event('input'));el.dispatchEvent(new Event('change'));
    },n);
    await click('pause');
    await page.waitForFunction(n=>Math.abs(+document.querySelector('#map').dataset.simulationHours-n)<1e-5,n);
    await page.waitForTimeout(300);
    assert.equal(await page.textContent('#actual-rate'),'Paused');
    console.log('PASS: inspect, close, steer, escape, events, '+layers.length+' layers, language, paused edits and scheduled stop');
    for (const [width,height] of [[1440,900],[1024,768],[740,680],[390,844],[320,640],[780,375]]) {
      await page.setViewportSize({width,height});
      await page.waitForTimeout(160);
      const clipped = await page.evaluate(()=>[...document.querySelectorAll('#find,.map-tools,#products,.simulation-clock')].filter(el=>{
        const r=el.getBoundingClientRect(); return r.left<-.5 || r.right>innerWidth+.5 || r.bottom>innerHeight+.5 || el.scrollWidth>el.clientWidth+1;
      }).map(e=>e.id||e.className));
      assert.deepEqual(clipped,[],width+'x'+height+': '+clipped);
      const axis=await page.locator('#day-time').boundingBox();
      assert.ok(axis.width>115);
      for(const fraction of [0,.5,1]){
        await page.mouse.move(axis.x+1+(axis.width-2)*fraction,axis.y+12);
        await page.mouse.down();
        const delta=await page.evaluate(f=>{
          const q=s=>document.querySelector(s).getBoundingClientRect(),track=q('.ticks'),dot=q('.ticks i');
          return Math.hypot(dot.x+dot.width/2-track.x-track.width*f,dot.y+dot.height/2-track.y-track.height/2);
        },fraction);
        assert.ok(delta<2,width+' cursor offset: '+delta);
        await page.mouse.up();
        await click('clear-stop');
        assert.ok(await page.isHidden('#clear-stop'));
      }
      assert.ok(await page.evaluate(()=>document.querySelector('#sim-calendar').getBoundingClientRect().right
        <=document.querySelector('.rates').getBoundingClientRect().left), 'calendar overlaps speed at '+width);
    }
    console.log('PASS: desktop, tablet, mobile and short landscape viewports');
    await page.evaluate(()=>navigator.serviceWorker.ready.then(()=>true));
    await ctx.setOffline(true);
    await page.reload();
    await ready();
    assert.equal((await data()).cloudKernel,'wasm-f64');
    assert.equal(await page.locator('#landfall-sound,#environment-toggle,#grid-toggle,#wind-rings').count(),0);
    assert.deepEqual(errors,[]);
    console.log('PASS: offline reload, terrain, cloud worker and WASM');
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1});
