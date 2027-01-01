import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
const {chromium}=createRequire(import.meta.url)('playwright');
const browser=await chromium.launch({channel:'chrome'});
const url=process.argv[2]||'http://127.0.0.1:8786/';
try{
  const p=await browser.newPage({viewport:{width:1350,height:840},hasTouch:true});
  const errors=[];
  p.on('pageerror',e=>errors.push(String(e)));
  p.on('console',e=>{if(e.type()==='error'||e.text().includes('fallback:'))errors.push(e.text())});
  p.setDefaultTimeout(10000);
  const click=s=>p.locator(s).click();
  const still=async name=>{
    await p.waitForTimeout(470);
    const gaps=await p.evaluate(()=>{
      const missing=[];
      for(const el of document.body.querySelectorAll('*')){
        if(el.closest('details:not([open])')||!el.offsetWidth||!el.offsetHeight)continue;
        const s=getComputedStyle(el);
        if(!parseFloat(s.borderTopLeftRadius))continue;
        const path=s.clipPath.startsWith('path(');
        // A shaped border alone leaves a rectangular backdrop in Chromium.
        if(!path&&(s.backdropFilter!=='none'||!s.getPropertyValue('border-shape').includes('path(')))
          missing.push(el.id||el.className||el.tagName);
      }
      for(const slot of document.querySelectorAll('.range-slot,.ticks')){
        if(slot.offsetWidth&&!getComputedStyle(slot,'::before').clipPath.startsWith('path('))
          missing.push(slot.className+'::before');
        if(slot.offsetWidth&&slot.closest('.setting')){
          const track=getComputedStyle(slot,'::before'),width=slot.querySelector('input').offsetWidth;
          if(width<1||Math.abs(parseFloat(track.width)-width)>1||track.backgroundImage==='none')
            missing.push('environment rail: '+track.width+' / '+width);
        }
      }
      return missing;
    });
    assert.deepEqual(gaps,[],name+': missing UIKit contour: '+gaps.join(', '));
    if(process.env.EXAMPLES)await p.screenshot({path:process.env.EXAMPLES+'/'+name+'.png'});
  };
  const drag=async(s,dx,dy)=>{
    const box=await p.locator(s).boundingBox(),x=box.x+box.width*.46,y=box.y+box.height*.48;
    await p.mouse.move(x,y);await p.mouse.down();
    await p.mouse.move(x+dx,y+dy,{steps:12});
    await p.mouse.up();
  };
  await (await import('./install-test-plugins.cjs')).default(p);
  await p.goto(url+'?lang=zh&case=pacific');
  await p.waitForFunction(()=>Number(document.querySelector('#map').dataset.simulationHours)>.65);
  await click('#pause');await still('map-zh');
  const paused=await p.getAttribute('#map','data-simulation-hours');
  const shift=await p.evaluate(()=>{
    const x=i=>{const b=document.querySelectorAll('#products button')[i].getBoundingClientRect();return b.x+b.width/2};
    return x(2)-x(0);
  });
  await drag('#products button:first-child',shift,0);
  await p.waitForSelector('[data-product="ir-rbtop"][aria-pressed=true]');
  await click('#layer-toggle');await still('more');
  await p.keyboard.press('Escape');
  await p.waitForTimeout(240);
  const start=await p.locator('#layer-toggle').boundingBox();
  await p.mouse.move(start.x+start.width/2,start.y+start.height/2);
  await p.mouse.down();
  await p.waitForTimeout(530);
  const option=p.locator('[data-layer="convection"]');
  await option.scrollIntoViewIfNeeded();
  const end=await option.boundingBox();
  await p.mouse.move(end.x+end.width/2,end.y+end.height/2,{steps:10});
  await p.mouse.up();
  await p.waitForSelector('[data-product="convection"][aria-pressed=true]');
  assert.ok(await p.locator('#layer-menu[hidden]').count());
  await click('#environment-edit-toggle');
  await click('[aria-controls="adjust-seaTemperature"]');await still('desktop-rail');
  await click('[aria-controls="adjust-seaTemperature"]');await click('#tab-2');
  await still('settings');
  await click('#editor-close');
  await click('#find');await p.fill('#query','01W');
  for(const key of ['ArrowDown','ArrowUp','Enter'])await p.keyboard.press(key);
  await p.waitForSelector('#storm-mods button').catch(async error=>{
    console.error('Storm inspector',errors,await p.evaluate(()=>({
      search:document.querySelector('#search').open,query:document.querySelector('#query').value,
      result:document.querySelector('#matches').textContent.slice(0,100),
      active:document.activeElement.id,system:document.querySelector('#map').dataset.selectedStorm,
      panel:document.querySelector('#environment-panel').hidden
    })));
    throw error;
  });await still('inspect');
  assert.equal(await p.locator('#system-metrics b').count(),3);
  await click('#expand-storm');
  await click('#wind-group summary');
  await p.waitForFunction(()=>document.querySelector('#wind-radii').textContent.includes('13.9'));
  assert.equal(await p.locator('#wind-quadrants td').count(),12);
  await still('wind-quadrants');
  await click('#wind-group summary');
  await click('#atmosphere-group summary');
  await p.waitForSelector('#environment-detail dd');
  await click('#atmosphere-group summary');
  await click('#storm-mods button');await click('#studio.plugin-picker [data-engine="satellite"]');await p.waitForSelector('#obs-rate');
  await click('.choices button:first-child');await still('desktop-plate');
  for(const [width,height] of [[390,844],[320,640],[760,390]]){
    await p.setViewportSize({width,height});await still('sheet-'+width);
    assert.ok(await p.isHidden('#save-loop'));
    await click('#studio-share');await click('.format:last-child');
    await click('#save-title');await still('share-'+width);
    const rect=await p.evaluate(()=>{
      const d=document.querySelector('#studio'),b=d.getBoundingClientRect();
      const y=document.querySelector('#save-loop').getBoundingClientRect().bottom;
      return [scrollY,b.top,b.bottom,d.scrollWidth-d.clientWidth,y];
    });
    console.log('Layout',width,rect);
    assert.ok(rect[0]===0&&rect[1]>=0&&rect[2]<=height+1&&rect[3]<2);
    assert.ok(rect[4]>0&&rect[4]<=height);
    await p.keyboard.press('Escape');
    assert.ok(await p.isVisible('#studio'));
  }
  await p.setViewportSize({width:390,height:844});await p.waitForTimeout(370);
  await click('#edit-advisory');await p.fill('#obs-wind','129.3');
  const original=await p.inputValue('#obs-time');
  const content=()=>p.locator('.plate-preview canvas').evaluate(c=>c.toDataURL());
  const png=await content();
  await click('.plate-preview');
  await p.waitForSelector('#plate-viewer[open] canvas');
  await still('viewer');
  assert.match(await p.textContent('#plate-viewer.show-caption .photo-caption'),/129\.3 kt/);
  const mag=()=>p.locator('#plate-viewer canvas').evaluate(c=>new DOMMatrix(c.style.transform).a);
  await p.mouse.dblclick(195,407);
  assert.ok(await mag()>2);
  assert.equal(await p.locator('#plate-viewer.show-caption').count(),0);
  await p.waitForTimeout(280);
  await drag('#plate-viewer canvas',34,36);
  await p.keyboard.press('0');
  assert.equal(await mag(),1);
  const client=await p.context().newCDPSession(p);
  const pinch=(type,dx,dy=0)=>client.send('Input.dispatchTouchEvent',{type,touchPoints:
    dx?[{id:2,x:195-dx,y:407+dy},{id:7,x:195+dx,y:407+dy}]:[]});
  await pinch('touchStart',48);
  for(let i=1;i<=6;i++)await pinch('touchMove',48+12*i,3*i);
  await pinch('touchEnd');
  await p.waitForFunction(()=>new DOMMatrix(document.querySelector('#plate-viewer canvas').style.transform).a>2.1);
  assert.ok(await mag()<2.7);
  await p.keyboard.press('0');
  await client.detach();
  // Interrupt double tap before the animation reaches its destination.
  await p.mouse.dblclick(195,410);
  await p.waitForTimeout(54);
  await p.mouse.down();
  const captured=await mag();
  assert.ok(captured>=1&&captured<=1800/390+.01);
  await p.mouse.up();
  await p.keyboard.press('Escape');
  await p.waitForSelector('#plate-viewer',{state:'detached'});
  assert.equal(await p.inputValue('#obs-wind'),'129.3');
  assert.equal(await p.inputValue('#obs-time'),original);
  assert.equal(await content(),png);
  assert.equal(await p.getAttribute('#map','data-simulation-hours'),paused);
  await click('#auto-values');
  await drag('#studio header',0,12);
  assert.ok(await p.locator('#studio[open]').count());
  await p.waitForTimeout(360);await drag('#studio header',0,156);
  await p.waitForSelector('#studio[open]',{state:'detached'});
  await click('#expand-storm');await still('mobile-inspect');
  assert.ok((await p.locator('#environment-panel').boundingBox()).y<100);
  await click('#close-panel');
  assert.ok(await p.locator('#environment-panel[hidden]').count());
  await p.emulateMedia({reducedMotion:'reduce',colorScheme:'dark'});
  assert.ok(await p.isVisible('#environment-edit-toggle'));
  await click('#environment-edit-toggle');await still('mobile-settings');
  const tabTop=async()=>Math.round((await p.locator('#tab-0').boundingBox()).y);
  const fixed=await tabTop();
  await click('#tab-0');
  await click('[aria-controls="adjust-humidity"]');await still('mobile-rail');
  const list=p.locator('.environment-scroll');
  const before=await list.evaluate(el=>{el.scrollTop=111;return el.scrollTop});
  await click('#tab-1');assert.equal(await tabTop(),fixed);
  await click('#tab-0');assert.equal(await tabTop(),fixed);
  assert.equal(await list.evaluate(el=>el.scrollTop),before);
  assert.equal(await p.locator('#environment-editor').evaluate(e=>e.getAnimations({subtree:true}).length),0);
  assert.equal(await p.locator('#environment-editor').evaluate(el=>el.getAnimations().length),0);
  assert.equal(await p.getAttribute('#map','data-simulation-hours'),paused);
  assert.deepEqual(errors,[]);
  console.log('PASS motion, slide selection, keyboard search, sheets and paused state');
}finally{await browser.close()}
