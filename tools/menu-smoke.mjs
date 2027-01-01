// Test real popup layers, not synthetic form value assignments.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const {chromium}=createRequire(import.meta.url)('playwright');
const b=await chromium.launch({channel:'chrome'});
const url=(process.argv[2]||'http://127.0.0.1:8786/')+'?lang=zh&case=pacific';
try{
  for(const touch of [false,true]){
    const p=await b.newPage({viewport:touch?{width:390,height:844}:{width:1240,height:780},
      isMobile:touch,hasTouch:touch,serviceWorkers:'block'});
    p.setDefaultTimeout(9500);
    const issues=[],start='.game-menu:popover-open:not([inert])',menu=p.locator(start);
    p.on('pageerror',e=>issues.push(e.message));
    await p.goto(url);await p.waitForSelector('#map[data-ready=true]');
    await p.click('#pause');
    const time=()=>p.getAttribute('#map','data-simulation-hours');
    const at=await time();
    const menuAtRest=async()=>{
      await menu.waitFor();
      const state=await menu.evaluate(async el=>{
        await Promise.allSettled(el.getAnimations().map(a=>a.finished));
        const r=el.getBoundingClientRect(),s=getComputedStyle(el);
        return [s.filter,s.backdropFilter,s.clipPath.slice(0,4),
          r.left>=0&&r.top>=0&&r.bottom<=innerHeight&&r.right<=innerWidth];
      });
      assert.equal(state[0],'none');assert.match(state[1],/blur/);
      assert.deepEqual(state.slice(2),['path',true]);
    };
    assert.equal(await p.locator('select').count(),0);
    if(!touch){
      const motions=await p.evaluate(()=>{
        document.querySelector('#time-rate').click();
        return document.querySelector('.game-menu').getAnimations().map(a=>a.transitionProperty);
      });
      assert.ok(['opacity','filter','transform'].every(n=>motions.includes(n)));
      await menuAtRest();
      const active=()=>p.evaluate(()=>document.activeElement.dataset.value);
      assert.equal(await active(),'1');
      await p.keyboard.press('ArrowDown');assert.equal(await active(),'3');
      await p.keyboard.press('End');await p.keyboard.press('Enter');
      assert.equal(await p.locator('#time-rate').evaluate(e=>e.value),'24');
      await p.locator('#time-rate').press('ArrowDown');
      await menuAtRest();assert.equal(await active(),'24');
      await p.keyboard.press('Escape');
      assert.equal(await p.evaluate(()=>document.activeElement.id),'time-rate');
      await p.mouse.click(851,370,{button:'right'});await menuAtRest();
      await menu.locator('[data-value=find]').click();
      await p.waitForSelector('#search[open]');await p.keyboard.press('Escape');
      await p.waitForSelector('#search[open]',{state:'detached'});
      await p.locator('#map').press('Shift+F10');await menuAtRest();
      await p.mouse.click(301,390);
      assert.equal(await p.isVisible('#spawn-menu'),false);
      assert.equal(await menu.count(),0);
      await p.emulateMedia({reducedMotion:'reduce'});
      await p.click('#time-rate');
      assert.deepEqual(await menu.evaluate(el=>el.getAnimations().map(a=>a.transitionProperty)),[]);
      await p.keyboard.press('Escape');
    }else{
      const session=await p.context().newCDPSession(p);
      const point=async sel=>{
        const q=await p.locator(sel).boundingBox();return {x:q.x+q.width/2,y:q.y+q.height/2};
      };
      const send=(type,...touchPoints)=>session.send('Input.dispatchTouchEvent',{type,touchPoints});
      await send('touchStart',await point('#time-rate'));await menuAtRest();
      await send('touchMove',await point(start+' [data-value="6"]'));await send('touchEnd');
      assert.equal(await p.locator('#time-rate').evaluate(e=>e.value),'6');
      await send('touchStart',await point('#open-home'));await menuAtRest();await send('touchEnd');
      assert.equal(await p.isVisible('#home'),false);
      await p.tap(start+' [data-value="find"]');
      await p.waitForSelector('#search[open]');await p.keyboard.press('Escape');
      await p.waitForSelector('#search[open]',{state:'detached'});
      await p.setViewportSize({width:844,height:390});
      await send('touchStart',await point('#open-home'));await menuAtRest();await send('touchEnd');
      await p.keyboard.press('Escape');
    }
    assert.equal(await time(),at);assert.deepEqual(issues,[]);
    await p.close();console.log('PASS',touch?'tap, press, slide, rotate':'ease, blur, reduced motion, keyboard, contextual map actions');
  }
}finally{await b.close()}
