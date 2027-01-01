import choose from './choose.cjs';
// Isolated browser context only. No changes to the user's live simulation.
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
const {chromium}=createRequire(import.meta.url)('playwright');
const browser=await chromium.launch({channel:'chrome'});
const origin=process.argv[2]||'http://127.0.0.1:8786/';
const errors=[];
try{
  const p=await browser.newPage({viewport:{width:1290,height:795},reducedMotion:'reduce'});
  p.on('pageerror',err=>errors.push(err.message));
  p.setDefaultTimeout(16000);
  const click=s=>p.click(s);
  const wait=s=>p.waitForSelector(s);
  const shape=async s=>{
    await p.waitForFunction(selector=>[...document.querySelectorAll(selector)].every(node=>
      (node.style.clipPath+node.style.getPropertyValue('border-shape')).includes('path(')),s);
  };
  await p.goto(origin+'?lang=en');
  await click('#start-preferences');
  await choose(p,'#pref-language','zh');
  assert.equal(await p.textContent('#preferences-title'),'设置');
  await click('#pref-split');
  await click('#pref-agency');
  await click('#pref-hold');
  await click('#pref-particles');
  await shape('#preferences,#preferences .inset-group,.choice-row .badge,input[role=switch]');
  await click('#preferences .dismiss');
  assert.ok(await p.isVisible('#home'));
  await p.goto(origin+'?case=pacific');
  await wait('#map[data-ready]');
  await wait('#navigator .watch-row');
  assert.equal(await p.locator('html').getAttribute('lang'),'zh-CN');
  await click('#pause');
  await shape('#navigator .watch-row,#navigator #find,#navigator [data-product]');
  const checkDock=async width=>{
    const dock=await p.evaluate(()=>{
      const nav=document.getElementById('navigator'),r=nav.getBoundingClientRect();
      const clock=document.querySelector('.simulation-clock').getBoundingClientRect();
      return [r.left,r.top,r.width,innerHeight-r.bottom,getComputedStyle(nav).borderRadius,
        Math.round(clock.x+clock.width/2-(innerWidth+r.right)/2)];
    });
    assert.deepEqual(dock,[0,0,width,0,'0px',0]);
  };
  await checkDock(292);
  // Empty → first detection → crowded rail → dissipation. A tool already
  // under the pointer must not move and the last cyclone must be reachable.
  const rail=await p.evaluate(()=>{
    const list=document.querySelector('#watch-list'),empty=document.querySelector('#watch-empty');
    const original=[...list.children],row=original[0],bounds=()=>[...document.querySelectorAll('#navigator #products button, #navigator #find')]
      .map(e=>[e.offsetLeft,e.offsetTop,e.offsetWidth,e.offsetHeight]);
    const one=bounds();
    list.replaceChildren();empty.hidden=false;const zero=bounds();
    empty.hidden=true;
    for(let i=0;i<18;i++)list.append(row.cloneNode(true));
    list.lastChild.querySelector('strong').textContent='99W · A very long name even when the wind changes';
    list.lastChild.querySelector('b').textContent='158';
    list.lastChild.focus();
    const many=bounds(),visible=list.lastChild.getBoundingClientRect().bottom<=list.getBoundingClientRect().bottom+1;
    const fits=list.scrollWidth===list.clientWidth&&list.scrollTop>0;
    list.replaceChildren(...original);return {one,zero,many,visible,fits};
  });
  assert.deepEqual(rail.zero,rail.one);
  assert.deepEqual(rail.many,rail.one);
  assert.ok(rail.visible&&rail.fits);
  assert.match(await p.innerText('.watch-row'),/9\dW[\s\S]*待定级/);
  await p.press('#divider','ArrowRight');
  const width=await p.getAttribute('#divider','aria-valuenow');
  assert.equal(width,'300');
  await checkDock(300);
  await click('.watch-row');await click('#review-storm');
  await shape('#bulletin,.observations');
  assert.equal(await p.locator('#storm-name,#pick-name').count(),0);
  await choose(p,'#grade','热带低压');
  assert.ok(await p.isHidden('#assigned-name'));
  await choose(p,'#grade','热带风暴');
  const name=await p.innerText('#assigned-name strong');
  assert.ok(name);
  await click('#issue');
  const first=await p.textContent('#system-title');
  assert.equal(first,'01W · '+name+' · 热带风暴');
  assert.match(await p.innerText('.watch-row'),/待复核/);
  await click('#review-storm');
  await click('#adopt-grade');
  assert.match(await p.innerText('#issue'),/升级/);
  await click('#issue');
  await click('#review-storm');
  assert.equal(await p.locator('#issued li').count(),2);
  await choose(p,'#grade','热带低压');
  assert.match(await p.innerText('#issue'),/降级/);
  await click('#issue');
  await click('#close-panel');
  assert.equal(await p.getAttribute('#pause','aria-pressed'),'true');
  await click('#open-home');await click('#manage-saves');
  await p.fill('#save-name','Desk lifecycle');
  await p.press('#save-name','Enter');
  await click('#save-run');
  await wait('.open-save');
  await p.goto(origin);
  await p.setViewportSize({width:390,height:844});
  await click('#manage-saves');await click('.open-save');
  await wait('#watch-strip .watch-row');
  assert.match(await p.innerText('.watch-row'),/热带低压/);
  await click('.watch-row');
  await click('#review-storm');
  assert.equal(await p.locator('#issued li').count(),3);
  assert.equal(await p.textContent('#assigned-name strong'),name);
  await click('#bulletin .dismiss');
  await click('#close-panel');
  await p.setViewportSize({width:1420,height:965});
  await wait('#navigator');
  assert.equal(await p.getAttribute('#divider','aria-valuenow'),width);
  await click('[data-product="wind"]');
  await wait('#map[data-rendered-layer=wind]');
  await click('#open-settings');
  assert.equal(await p.isChecked('#pref-particles'),false);
  await click('#pref-agency');
  await click('#pref-split');
  await choose(p,'#pref-language','en');
  await click('#preferences .dismiss');
  assert.ok(await p.isHidden('#navigator'));
  assert.ok(await p.isHidden('#watch-strip'));
  assert.ok(await p.isVisible('main > #products'));
  assert.equal(await p.getAttribute('#pause','aria-pressed'),'true');
  assert.deepEqual(errors,[]);
  console.log('PASS settings, persistence, G2, split resize, manual promotion/demotion, restore with bulletins and compact layout');
}finally{await browser.close()}
