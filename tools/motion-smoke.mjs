// Seek the actual CSS transitions; checks must not depend on test machine FPS.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const {chromium}=createRequire(import.meta.url)('playwright');
const browser=await chromium.launch({channel:'chrome'});
try{
  const p=await browser.newPage({viewport:{width:980,height:710},serviceWorkers:'block'});
  const errors=[];
  p.on('pageerror',e=>errors.push(e.message));
  await p.goto((process.argv[2]||'http://127.0.0.1:8786/')+'?lang=zh&case=pacific');
  await p.waitForSelector('#map[data-ready]');
  await p.click('#pause');
  const sample=async()=>p.evaluate(async()=>{
    const $=s=>document.querySelector(s);
    const clock=$('.simulation-clock'),track=$('#schedule'),rates=$('.rates');
    const measure=()=>[clock.offsetWidth,clock.offsetHeight,rates.offsetTop];
    const samples=[measure()];
    for(let n=0;n<2;n++){
      $('#time-reveal').click();
      const motion=[...track.getAnimations(),...clock.getAnimations()];
      for(const a of motion){
        a.pause();a.currentTime=a.effect.getTiming().duration*.26;
      }
      samples.push(measure());
      for(const a of motion)a.finish();
      await Promise.allSettled(motion.map(a=>a.finished));
      samples.push(measure());
    }
    return samples;
  });
  for(const [width,height,axis] of [[980,710,1],[390,844,1],[740,390,0]]){
    await p.setViewportSize({width,height});
    await p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r()))));
    await p.evaluate(()=>document.querySelector('.simulation-clock').getAnimations().forEach(a=>a.finish()));
    const samples=await sample();
    const [low,incoming,high,outgoing,rest]=samples.map(s=>s[axis]);
    assert.ok(low<incoming&&incoming<high&&high>outgoing&&outgoing>rest,JSON.stringify(samples));
    assert.deepEqual(samples.at(-1),samples[0]);
    for(const s of samples){
      assert.equal(s[1-axis],samples[0][1-axis]);
      assert.equal(s[2],samples[0][2]);
    }
  }
  await p.setViewportSize({width:1360,height:831});
  await p.click('#open-settings');
  const check=await p.evaluate(async()=>{
    const dialog=document.querySelector('#preferences');
    for(const a of dialog.getAnimations())a.finish();
    dialog.querySelector('.dismiss').click();
    const animations=dialog.getAnimations();
    for(const a of animations){a.pause();a.currentTime=a.effect.getTiming().duration*.5}
    const mid=+getComputedStyle(dialog).opacity;
    const alive=dialog.open&&dialog.offsetHeight>0;
    for(const a of animations)a.finish();
    await Promise.allSettled(animations.map(a=>a.finished));
    return {mid,alive};
  });
  assert.ok(check.mid>0&&check.mid<1&&check.alive,JSON.stringify(check));
  await p.waitForSelector('#preferences',{state:'hidden'});
  // Compare the rendered origin to its actual invoker. Check a repeated
  // opening after a resize and the point to which the sheet closes.
  for(const width of [1360,390]){
    await p.setViewportSize({width,height:835});
    await p.waitForTimeout(320);
    const result=await p.evaluate(async()=>{
      const q=s=>document.querySelector(s),point=el=>{
        const r=el.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2,w:r.width,h:r.height};
      };
      const run=async(trigger,query,exit)=>{
        const b=q(trigger),ref=point(b);
        b.click();
        await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
        const surface=q(query),dist=r=>Math.hypot(r.x-ref.x,r.y-ref.y);
        const seek=ms=>{
          for(const a of surface.getAnimations()){
            a.pause();a.currentTime=Math.min(ms,a.effect.getTiming().duration-.01);
          }
          return point(surface);
        };
        const settle=async()=>{
          const motion=surface.getAnimations();
          for(const a of motion)a.finish();
          await Promise.allSettled(motion.map(a=>a.finished));
        };
        const blur=()=>parseFloat(getComputedStyle(surface).filter.match(/[0-9.]+/)?.[0]||0);
        const curve=()=>surface.getAnimations().find(a=>a.transitionProperty==='transform')?.effect.getTiming().easing;
        const start=seek(0),opening=seek(72),blurIn=blur(),enter=curve();
        await settle();const full=point(surface);
        q(exit).click();
        seek(60);
        const blurOut=blur(),leave=curve(),dock=surface.dataset.dock;
        const end=seek(Infinity);
        await settle();
        return {trigger,from:dist(start),to:dist(end),w:start.w,h:start.h,progress:opening.w/full.w,
          blurIn,blurOut,enter,leave,dock,full};
      };
      return [await run('#open-settings','#preferences','#preferences .dismiss'),
        await run('#ranking-toggle','#ranking-panel','#ranking-close'),
        await run('#time-rate','#time-rate-menu','#time-rate-menu [aria-selected=true]')];
    });
    for(const r of result){
      assert.ok(r.from<.5&&r.to<.5&&r.w===0&&r.h===0&&r.progress>0&&r.progress<1,JSON.stringify(r));
      assert.ok(r.blurIn>0&&r.blurOut>0&&r.enter&&r.leave&&r.enter!==r.leave,JSON.stringify(r));
      if(r.trigger!=='#time-rate'){
        assert.equal(!!r.dock,width>760,JSON.stringify(r));
        if(width>760)assert.ok(r.full.x>width/2+100,JSON.stringify(r));
      }
    }
  }
  // A catalogue row is the opening control. Once the camera has arrived,
  // pan the running view: the closing point must not be the old result row
  // or the map coordinate captured at the time of the click.
  await p.setViewportSize({width:1260,height:810});
  await p.click('#find');await p.locator('#matches button').filter({hasText:'01W'}).first().click();
  await p.waitForTimeout(860);
  const pivot=await p.evaluate(async()=>{
    const panel=document.querySelector('#environment-panel'),canvas=document.querySelector('#map');
    const measure=()=>{
      const s=getComputedStyle(panel),r=panel.getBoundingClientRect();
      const [ox,oy]=s.transformOrigin.split(' ').map(parseFloat);
      const scale=s.transform==='none'?1:new DOMMatrixReadOnly(s.transform).a;
      const [, , ,cx,cy,zoom]=canvas.dataset.view.split(':').map(Number);
      return {x:r.x+ox*scale,y:r.y+oy*scale,cx,cy,zoom,w:r.width};
    };
    const initial=measure();
    for(const key of ['ArrowRight','ArrowRight','ArrowUp'])
      canvas.dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true}));
    await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
    const moved=measure();
    document.querySelector('#close-panel').click();
    for(const a of panel.getAnimations()){
      a.pause();a.currentTime=a.effect.getTiming().duration-.01;
    }
    const end=measure();
    for(const a of panel.getAnimations())a.finish();
    return {initial,moved,end};
  });
  const {initial,moved,end}=pivot;
  const dx=(initial.cx-moved.cx)*initial.zoom,dy=(initial.cy-moved.cy)*initial.zoom;
  assert.ok(Math.abs(dx)>90&&Math.abs(dy)>40,JSON.stringify(pivot));
  assert.ok(Math.hypot(initial.x+dx-moved.x,initial.y+dy-moved.y)<.75,JSON.stringify(pivot));
  assert.ok(end.w<.5&&Math.hypot(end.x-moved.x,end.y-moved.y)<.75,JSON.stringify(pivot));
  await p.emulateMedia({reducedMotion:'reduce'});
  const instant=await p.evaluate(()=>{
    const $=s=>document.querySelector(s);
    $('#open-settings').click();
    $('#preferences .dismiss').click();
    $('#time-reveal').click();
    return [$('#preferences').open,$('#schedule').getAnimations().length,
      $('#pause').ariaPressed,$('#day-time').offsetHeight>0];
  });
  assert.deepEqual(instant,[false,0,'true',true]);
  assert.deepEqual(errors,[]);
  console.log('PASS clock geometry, blur in/out, distinct curves, docks, live storm pivot, reduced motion, paused state');
}finally{await browser.close()}
