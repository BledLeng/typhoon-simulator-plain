// Isolated viewer lifecycle. No fixture auto-installs or visible windows.
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
const {chromium,webkit}=createRequire(import.meta.url)('playwright');
const wk=process.argv.includes('--webkit');
const browser=await (wk?webkit:chromium).launch({headless:true,...(wk?{}:{channel:'chrome'})});
const url=process.argv[2]||'http://127.0.0.1:8786/';
try {
  const p=await browser.newPage({serviceWorkers:'block',viewport:{width:1260,height:800}});
  p.setDefaultTimeout(14000);
  const errors=[];
  p.on('pageerror',e=>errors.push(e.message));
  const esc=()=>p.evaluate(()=>window.dispatchEvent(new Event('circling-escape')));
  const closed=s=>p.waitForSelector(s,{state:'hidden'});
  const find=async()=>{
    await p.click('#find');await p.fill('#query','01W');
    await p.locator('#matches button').filter({hasText:'01W'}).first().click();
    await p.waitForSelector('#environment-panel:not([hidden])');
  };
  const empty=async()=>{
    assert.equal(await p.locator('#storm-mods button').count(),0);
    assert.ok(await p.isHidden('#storm-mods'));
  };
  async function stable(trigger){
    await p.click(trigger);
    const menu=p.locator(trigger+'-menu');
    await menu.waitFor();
    const data=await menu.evaluate(async m=>{
      const widths=new Set();
      for(let i=0;i<40;i++){widths.add(m.offsetWidth);await new Promise(requestAnimationFrame)}
      const {left,right}=m.getBoundingClientRect();
      return {widths:[...widths],fits:left>=0&&right<=innerWidth};
    });
    assert.deepEqual([data.widths.length,data.fits],[1,true],JSON.stringify(data));
    await esc();await menu.waitFor({state:'hidden'});
    console.log(trigger,data);
  }
  await p.goto(url+'?case=pacific&lang=en');
  await p.waitForFunction(()=>+document.querySelector('#map').dataset.simulationHours>1.4);
  await p.click('#pause');await find();await empty();
  await esc();await closed('#environment-panel');
  await stable('#time-rate');
  await p.click('#open-home');await p.click('#manage-mods');
  assert.equal(await p.locator('.mod-row').count(),0);
  await p.setInputFiles('#mod-file',fileURLToPath(new URL('../plugins/official-incline.tmod',import.meta.url)));
  const enabled=p.locator('.mod-toggle input');
  await enabled.waitFor();
  assert.ok(await enabled.isChecked());
  await esc();await closed('#studio');await p.click('#play-game');await closed('#home');
  await find();await p.click('#storm-mods [data-engine=incline]');
  await p.waitForSelector('#scan-rate');await stable('#scan-rate');
  assert.ok(await p.isVisible('#studio.incline'));
  await esc();await closed('#studio');
  await p.click('#open-home');await p.click('#manage-mods');
  await enabled.click();await empty();
  await enabled.click();await p.waitForSelector('#storm-mods [data-engine=incline]',{state:'attached'});
  await p.click('.remove');await p.click('.remove');await empty();
  await p.reload();await p.waitForSelector('#map[data-ready]');await find();await empty();
  assert.deepEqual(errors,[]);
  console.log('PASS no defaults, install, direct open, independent speed menus, Mac Escape, disable, enable, delete, reload');
}finally{await browser.close()}
