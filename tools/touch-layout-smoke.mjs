// Exercise safe-area changes independently of resizing, not just static screenshots.
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
const {chromium}=createRequire(import.meta.url)('playwright');
const browser=await chromium.launch({channel:'chrome'});
const url=(process.argv[2]||'http://127.0.0.1:8786/')+'?lang=en&case=pacific';
try{
  const p=await browser.newPage({viewport:{width:390,height:844},hasTouch:true,isMobile:true,
    deviceScaleFactor:2,serviceWorkers:'block',reducedMotion:'reduce'});
  await p.addInitScript(()=>window.CirclingAndroid={feedback(){}});
  p.setDefaultTimeout(6500);
  const errors=[];
  p.on('pageerror',e=>errors.push(e.message));
  await p.goto(url);await p.waitForSelector('#map[data-ready]');await p.tap('#pause');
  const settle=()=>p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
  const size=async([width,height,left=0,top=28,right=0,bottom=16])=>{
    await p.setViewportSize({width,height});
    await p.evaluate(a=>window.circlingInsets(...a),[left,top,right,bottom].map(v=>2*v));
    await settle();
  };
  const sizes=[[320,640],[360,720],[375,667],[390,844],[390,844,0,46,0,24],
    [430,932],[512,768],[540,320,42,10,0,10],[568,320,0,16,37,8],[640,360,32,12,16,6],
    [667,375,36,18,0,10],[740,360,0,24,34,10],[760,390,48,18,0,12],[761,390,0,18,48,12],
    [844,390,44,22,0,12],[915,412,0,24,40,14],[768,1024],[1024,768],[1194,834],[1366,1024]];
  for(const dims of sizes){
    await size(dims);
    const issues=await p.evaluate(async()=>{
      const $=s=>document.querySelector(s),box=s=>$(s).getBoundingClientRect(),bad=[];
      const controls=['#open-home','#find','#products','#overlay-tools','#zoom-tools','.simulation-clock'];
      const inset=s=>parseFloat(document.documentElement.style.getPropertyValue('--inset-'+s));
      const portrait=innerWidth<=760&&(innerHeight>=591||innerWidth<540);
      const gap=(a,b)=>Math.max(a.left-b.right,b.left-a.right,a.top-b.bottom,b.top-a.bottom);
      const same=(x,y)=>Math.abs(x-y)<.51;
      function check(){
        const nav=box('#open-home'),find=box('#find'),bond=box('.toolbar-bond');
        if(!same(nav.left,bond.left)||!same(nav.top,bond.top)||!same(find.right,bond.right))bad.push('detached navigation');
        const bar=box('#products'),right=box('#overlay-tools');
        if(!same(bar.height,nav.height)||!same(bar.height,right.height)||!same(bar.top,right.top))bad.push('mismatched pills');
        for(const s of ['#open-home','#find','#pause','#time-rate','#products','#overlay-tools','#zoom-tools']){
          const el=$(s),d=el.style.clipPath||el.style.getPropertyValue('border-shape');
          if(!d.includes(' C '))bad.push([s,'missing G2']);
        }
        for(const s of ['#open-home','#find','#pause','#time-rate']){
          const pill=box(s);
          if(pill.width<pill.height+8)bad.push([s,'not a pill',pill.width,pill.height]);
        }
        if(nav.width-nav.height>9||find.width>96||box('#pause').width>53)bad.push('overlong pill');
        const dial=box('#pause');
        for(const path of document.querySelectorAll('#pause path[data-inset]')){
          const r=path.getBoundingClientRect();
          if(!path.getAttribute('d')?.includes(' C ')||
            !same(r.left+r.right,dial.left+dial.right)||!same(r.top+r.bottom,dial.top+dial.bottom))
            bad.push(['off-center or non-G2 playback',path.getAttribute('class')]);
        }
        const selected=box('#products .segment-fill');
        if(selected.width&&selected.width<selected.height+6)bad.push(['round selection',selected]);
        if(portrait&&bar.bottom>box('.simulation-clock').top-7)bad.push('shelf collision');
        if(!portrait&&!same(nav.y,bar.y))bad.push('detached header');
        for(const [n,s] of controls.entries()){
          const r=box(s);
          if(r.x<inset('left')||r.right>innerWidth-inset('right')||r.y<inset('top')||r.bottom>innerHeight-inset('bottom'))bad.push([s,'inset',r]);
          for(const other of controls.slice(n+1)){
            const d=gap(r,box(other));
            if(s==='#open-home'&&other==='#find'? !same(d,2):d<3)bad.push([s,other,'gap',d]);
          }
        }
        for(const btn of document.querySelectorAll('#open-home,#find,#products button,.map-tools button,#pause,#time-reveal,#time-rate')){
          const r=btn.getBoundingClientRect();
          if(!r.width)continue;
          const name=btn.id||btn.dataset.product;
          if(r.width<43.99||r.height<43.99)bad.push([name,'small',r.width,r.height]);
          if(!btn.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)))bad.push([name,'covered']);
          if(!btn.getAttribute('aria-label')&&!btn.innerText)bad.push([name,'label']);
        }
      }
      check();$('#time-reveal').click();
      // Hit-test the first painted frame, after ResizeObserver updates G2 outlines.
      await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
      check();$('#time-reveal').click();
      return bad;
    });
    if(issues.length)errors.push([dims,...issues]);
  }
  const b=selector=>p.locator(selector).boundingBox();
  const center=async selector=>{const r=await b(selector);return [r.x+r.width/2,r.y+r.height/2]};
  const cdp=await p.context().newCDPSession(p);
  const touch=(type,x,y)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints:x==null?[]:[{x,y,id:1}]});
  const move=(x,y)=>touch('touchMove',x,y);
  const current=()=>p.getAttribute('.map-shell','data-cloud-layer');
  await size([390,844]);
  const menu=p.locator('#layer-menu');
  const layers=await b('#products');
  await touch('touchStart',...await center('#layer-toggle'));
  await menu.waitFor({state:'visible'});
  const popup=await b('#layer-menu');
  assert.ok(Math.abs(layers.x-popup.x)<1&&Math.abs(layers.y-popup.y-popup.height-8)<1);
  const rain='#layer-menu [data-layer=precipitation]';
  await move(...await center(rain));
  assert.equal(await p.locator(rain).evaluate(el=>el.classList.contains('tracking')),true);
  await touch('touchEnd');
  assert.equal(await current(),'precipitation');
  assert.equal(await menu.isVisible(),false);
  await p.tap('#layer-toggle');
  const gutter=popup.x+popup.width-14,start=popup.y+popup.height-45;
  const scroll=()=>menu.evaluate(el=>el.scrollTop);
  const initial=await scroll();
  await touch('touchStart',gutter,start);
  for(let i=1;i<=6;i++)await move(gutter,start-27*i);
  await touch('touchEnd');await settle();
  assert.ok(await scroll()>initial+20,'menu gutter must scroll the list');
  assert.equal(await current(),'precipitation');
  await p.keyboard.press('Escape');
  await size([667,375,36,18,0,10]);
  await p.tap('#products [data-product=cloud]');
  assert.equal(await current(),'cloud');
  await p.tap('#layer-toggle');
  const top=await b('#products'),down=await b('#layer-menu');
  assert.ok(Math.abs(down.y-top.y-top.height-8)<1);
  await p.tap('#layer-menu [data-layer=sst]');
  assert.equal(await current(),'sst');
  assert.equal(await menu.isVisible(),false);
  await p.tap('#time-reveal');await settle();await p.tap('#time-rate');
  assert.equal(await p.getAttribute('#time-rate','aria-expanded'),'true');
  await p.keyboard.press('Escape');
  console.log('PASS upward slide-selection, scroll gutter, landscape picker, expanded rate control');
  assert.deepEqual(errors,[]);
  console.log('PASS touch map: alignment, safe areas, 44px targets, hit tests and expanded timeline at',sizes.length,'sizes');
}finally{await browser.close()}
