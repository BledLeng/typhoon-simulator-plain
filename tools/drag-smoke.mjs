// Real mouse and touch pointer sequences. No client-side event injection.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const {chromium}=createRequire(import.meta.url)('playwright');
const url=(process.argv[2]||'http://127.0.0.1:8786/')+'?case=pacific&lang=zh';
const browser=await chromium.launch({channel:'chrome'});
try{
  for(const touch of [false,true]){
    const viewport=touch?{width:390,height:844}:{width:1360,height:826};
    const p=await browser.newPage({viewport,serviceWorkers:'block',hasTouch:touch,isMobile:touch});
    const errors=[];
    p.on('pageerror',e=>errors.push(e.message));
    p.setDefaultTimeout(9000);
    const c=await p.context().newCDPSession(p);
    const send=(type,x,y)=>c.send('Input.dispatchTouchEvent',{type,touchPoints:x==null?[]:[{x,y,id:1}]});
    const down=async(x,y)=>{
      if(touch)return send('touchStart',x,y);
      await p.mouse.move(x,y);await p.mouse.down();
    };
    const move=(x,y)=>touch?send('touchMove',x,y):p.mouse.move(x,y);
    const up=()=>touch?send('touchEnd'):p.mouse.up();
    const tap=sel=>touch?p.tap(sel):p.click(sel);
    const center=async sel=>{
      const el=p.locator(sel);
      await el.scrollIntoViewIfNeeded();
      const r=await el.boundingBox();return [r.x+r.width/2,r.y+r.height/2];
    };
    await p.goto(url);await p.waitForSelector('#map[data-ready=true]');await tap('#pause');
    await p.waitForTimeout(350);
    const button='#info-toggle',initial=await p.getAttribute(button,'aria-pressed');
    const geometry=()=>p.evaluate(()=>[...document.querySelectorAll('#overlay-tools button,#products,.simulation-clock,#info-toggle svg')]
      .map(el=>{const b=el.getBoundingClientRect();return [b.x,b.y,b.width,b.height]}));
    const start=await geometry();
    const [x,y]=await center(button);
    await down(x,y);await move(x-12,y);
    await p.waitForTimeout(80);
    assert.deepEqual(await geometry(),start,'ordinary buttons stay in place while pressed');
    await move(x-70,y);await up();
    assert.equal(await p.locator(button+'[data-recoil]').count(),0);
    await p.waitForTimeout(120);
    assert.equal(await p.getAttribute(button,'aria-pressed'),initial);
    await tap(button);
    await p.waitForTimeout(330);
    assert.notEqual(await p.getAttribute(button,'aria-pressed'),initial);
    assert.deepEqual(await geometry(),start);
    await tap(button);
    await tap('#open-settings');await p.waitForTimeout(325);
    assert.equal(await p.locator('#preferences').evaluate(el=>!!el.dataset.dock),!touch);
    const control='#pref-hold';
    const [sx,sy]=await center(control);
    const checked=await p.isChecked(control),dir=checked?-1:1;
    await p.locator(control).evaluate(el=>{
      el.dataset.changes=0;el.addEventListener('change',()=>el.dataset.changes++);
    });
    await down(sx-dir*10,sy);await move(sx+dir*2,sy);
    await p.waitForSelector(control+'[data-sliding]');
    const dx=await p.locator(control).evaluate(el=>new DOMMatrixReadOnly(getComputedStyle(el,'::before').transform).e);
    assert.ok(dx>3&&dx<17,dx);
    assert.equal(await p.isChecked(control),checked);
    await move(sx+dir*10,sy);await up();await p.waitForTimeout(50);
    assert.equal(await p.isChecked(control),!checked);
    assert.equal(await p.getAttribute(control,'data-changes'),'1');
    await down(sx+dir*10,sy);await move(sx-dir*10,sy);
    if(touch)await send('touchCancel');
    else{await move(sx,sy+70);await up()}
    assert.equal(await p.getAttribute(control,'data-changes'),'1');
    await tap(control);assert.equal(await p.isChecked(control),checked);
    assert.equal(await p.getAttribute(control,'data-changes'),'2');
    await p.locator(control).press('Space');
    assert.equal(await p.getAttribute(control,'data-changes'),'3');
    await tap('#preferences .dismiss');await p.waitForSelector('#preferences',{state:'hidden'});
    await tap('#environment-edit-toggle');await p.waitForTimeout(335);
    const [a,t]=await center('#tab-0'),[b]=await center('#tab-1');
    await down(a,t);await move((a+b)/2,t);
    await p.waitForSelector('#environment-editor [data-sliding]');
    const [mid]=await center('#environment-editor .segment-fill');
    assert.ok(Math.abs(mid-(a+b)/2)<2,JSON.stringify({mid,a,b}));
    assert.equal(await p.getAttribute('#tab-0','aria-selected'),'true');
    await move(b,t);await up();await p.waitForTimeout(80);
    assert.equal(await p.getAttribute('#tab-1','aria-selected'),'true');
    await p.locator('#tab-1').press('ArrowLeft');
    assert.equal(await p.getAttribute('#tab-0','aria-selected'),'true');
    await tap('[aria-controls="adjust-seaTemperature"]');
    const input=p.locator('#env-seaTemperature');
    await input.scrollIntoViewIfNeeded();await p.waitForTimeout(270);
    const r=await input.boundingBox();
    await down(r.x+r.width*.3,r.y+r.height/2);await move(r.x+r.width*.8,r.y+r.height/2);await up();
    const fill=await input.evaluate(el=>parseFloat(el.parentElement.style.getPropertyValue('--fill')));
    assert.ok(fill>68&&fill<98,JSON.stringify({fill,touch,r,hit:await p.evaluate(({x,y})=>document.elementFromPoint(x,y)?.outerHTML.slice(0,130),{x:r.x+r.width*.8,y:r.y+r.height/2})}));
    assert.deepEqual(errors,[]);
    console.log('PASS',touch?'touch':'mouse','stationary press, cancel, stable eye controls, switch, drag seek, tabs, range, keyboard');
    await p.close();
  }
}finally{await browser.close()}
