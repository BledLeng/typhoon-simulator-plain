// Uses a disposable browser context, never the player's database.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
(async()=>{
  const b=await chromium.launch({channel:'chrome'});
  try{
    const p=await b.newPage({viewport:{width:1280,height:810}});
    p.setDefaultTimeout(20000);
    p.on('console',m=>{if(m.type()==='error')console.error(m.text())});
    p.on('pageerror',e=>console.error(e.message));
    const url=process.argv[2]||'http://127.0.0.1:8786/';
    const click=id=>p.click('#'+id);
    const hours=()=>p.getAttribute('#map','data-simulation-hours');
    const find=async()=>{
      await click('find');await p.fill('#query','01W');await p.keyboard.press('Enter');
      await p.waitForSelector('#storm-mods button');
      return p.innerText('#system-title');
    };
    await (await import('./install-test-plugins.cjs')).default(p);
    await p.goto(url+'?lang=zh&case=pacific');
    await p.waitForFunction(()=>+document.querySelector('#map').dataset.simulationHours>=2.2);
    await click('pause');
    const clock=await hours(),title=await find();
    await click('close-panel');await click('layer-toggle');await p.click('[data-layer="ir-ott"]');
    await click('open-home');await click('manage-saves');
    await p.fill('#save-name','Pacific 01W');
    assert.ok(await p.isHidden('#save-run'));
    await p.press('#save-name','Enter');
    assert.ok(await p.isVisible('#save-run'));
    assert.equal(await p.locator('.open-save').count(),0);
    await p.click('#studio-title button');
    assert.ok(await p.isHidden('#save-run'));
    await p.click('#studio-title button');await click('save-run');
    await p.waitForSelector('.open-save');
    assert.equal(await p.innerText('.slot-list strong'),'Pacific 01W');
    console.log('Saved',await p.innerText('.slot-list'));
    await p.goto(url+'?lang=en');
    await p.setViewportSize({width:390,height:844});
    await click('manage-saves');await p.click('.open-save');
    await p.waitForSelector('#studio[open]',{state:'detached'});
    await p.waitForFunction(h=>document.querySelector('#map').dataset.simulationHours===h,clock);
    assert.equal(await p.textContent('#actual-rate'),'Paused');
    assert.equal(await p.getAttribute('main','data-cloud-layer'),'ir-ott');
    assert.equal((await find()).split(' · ')[0],title.split(' · ')[0]);
    await p.click('#storm-mods button');await p.click('#studio.plugin-picker [data-engine="satellite"]');
    await p.waitForSelector('#obs-time');
    assert.ok(Number(await p.getAttribute('#obs-time','max'))>=4);
    await click('studio-close');await click('close-panel');await click('pause');
    await p.waitForFunction(h=>+document.querySelector('#map').dataset.simulationHours>+h+.7,clock);
    await click('open-home');await click('manage-saves');
    await p.click('.open-save');await p.click('.load-save');
    await p.waitForSelector('#studio[open]',{state:'detached'});
    await p.waitForFunction(h=>document.querySelector('#map').dataset.simulationHours===h,clock);
    await click('open-home');await click('manage-saves');
    await p.click('.remove');await p.click('.remove');await p.waitForSelector('.slot-list .empty');
    console.log('PASS save, reload in other language, restore storm, layer, time and archive, advance, replace, delete');
  }finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
