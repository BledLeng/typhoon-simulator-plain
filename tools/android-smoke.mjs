// Offline smoke test against the APK's packaged assets. This deliberately
// emulates only the Java host callbacks, not the Android system file picker.
import {createRequire} from 'node:module';
import {execFileSync} from 'node:child_process';
import assert from 'node:assert/strict';
const {chromium}=createRequire(import.meta.url)('playwright');
const apk=process.argv[2]||'android/dist/Circling-1.0.23.apk';
const origin='https://appassets.androidplatform.net';
const files=new Set(execFileSync('unzip',['-Z1',apk],{encoding:'utf8'}).split('\n'));
// The standalone engine needs its native code and memory-mappable Chromium data.
assert.ok(files.has('lib/arm64-v8a/libopenwebview.so'),'missing standalone Chromium');
assert.ok(![...files].some(path=>/\/libWPE/i.test(path)),'unexpected WebKit library');
for(const name of ['thunder.wav','cities.js','places.generated.js','mod-view.js','forecast-worker.js','forecast-members.js',
  'control-tracking.js','relief-history.js','game-menu.js','warm-core.js','slant-render.js'])
  assert.ok(files.has('assets/'+name),'missing gameplay asset: '+name);
assert.ok(![...files].some(f=>f.endsWith('.tmod')),'optional plugins were bundled');
const stored=new Set(execFileSync('unzip',['-lv',apk],{encoding:'utf8',maxBuffer:8*1024*1024})
  .split('\n').filter(line=>/^\s*\d+\s+Stored\s/.test(line)).map(line=>line.trim().split(/\s+/).at(-1)));
for(const name of ['icudtl.dat','resources.pak','chrome_100_percent.pak','snapshot_blob_64.bin','v8_context_snapshot_64.bin']){
  const asset='assets/owv_'+name;
  assert.ok(stored.has(asset),'missing or compressed: '+asset);
}
const browser=await chromium.launch({channel:'chrome'});
try{
  const context=await browser.newContext({isMobile:true,hasTouch:true,deviceScaleFactor:2,viewport:{width:390,height:844}});
  await context.route('**/*',route=>{
    const url=new URL(route.request().url());
    const file='assets'+url.pathname;
    if(url.origin!==origin||!files.has(file))return route.abort();
    const type={js:'text/javascript',html:'text/html',css:'text/css',wasm:'application/wasm',
      svg:'image/svg+xml',png:'image/png',webp:'image/webp',wav:'audio/wav',tmod:'application/json',geojson:'application/json',json:'application/json'}[file.split('.').at(-1)];
    return route.fulfill({contentType:type||'application/octet-stream',
      headers:{'Cross-Origin-Opener-Policy':'same-origin','Cross-Origin-Embedder-Policy':'require-corp'},
      body:execFileSync('unzip',['-p',apk,file],{maxBuffer:12*1024*1024})});
  });
  const p=await context.newPage(),errors=[];
  p.setDefaultTimeout(12500);
  p.on('pageerror',e=>errors.push(e.message));
  p.on('console',msg=>{if(msg.type()==='error')errors.push(msg.text())});
  await p.addInitScript(()=>{
    let name,size,bytes;
    window.pulses=[];
    window.CirclingAndroid={
      feedback(hold){window.pulses.push(hold)},
      begin(n,s){name=n;size=s;bytes=0;return true},
      append(chunk){bytes+=atob(chunk).length;return chunk.length<=131072},
      finish(){window.exported={name,size,bytes};return bytes===size},abort(){}
    };
  });
  const settle=()=>p.waitForTimeout(415);
  const back=async()=>{assert.equal(await p.evaluate(()=>window.circlingBack()),true);await settle()};
  const shot=async name=>{await settle();if(process.env.EXAMPLES)await p.screenshot({path:process.env.EXAMPLES+'/'+name+'.png'})};
  const size=async(w,h,l=0,t=28,r=0,b=17)=>{
    await p.setViewportSize({width:w,height:h});
    await p.evaluate(i=>window.circlingInsets(...i),[l*2,t*2,r*2,b*2]);
    await settle();
  };
  await (await import('./install-test-plugins.cjs')).default(p);
  await p.goto(origin+'/index.html?lang=zh');
  await p.waitForFunction(()=>!!window.circlingBack&&document.querySelector('#map').dataset.ready);
  await size(390,844);await shot('home');
  // Checking the final frame misses autofocus scrolling while the sheet enters.
  const settingsStayPut=async trigger=>{
    await p.evaluate(selector=>{
      const node=document.querySelector(selector), top=node.getBoundingClientRect().top;
      window.settingsDrift=0;
      const sample=()=>{
        window.settingsDrift=Math.max(window.settingsDrift,Math.abs(scrollY),
          Math.abs(node.getBoundingClientRect().top-top));
        window.settingsFrame=requestAnimationFrame(sample);
      };
      sample();
    },trigger);
    await p.tap(trigger);
    await p.waitForSelector('#preferences[open] .dismiss:focus');
    await settle();
    await back();
    assert.ok(await p.isHidden('#preferences'));
    assert.equal(await p.evaluate(()=>{
      cancelAnimationFrame(window.settingsFrame);
      return window.settingsDrift;
    }),0,trigger+' moved the viewport while presenting settings');
  };
  await settingsStayPut('#start-preferences');
  assert.equal((await p.innerText('#buy-coffee')).trim(),'请我喝杯咖啡');
  await p.tap('#buy-coffee');await shot('coffee');
  assert.equal(await p.innerText('#studio-title'),'请我喝杯咖啡');
  const supportLink=p.locator('#studio .coffee-out');
  assert.equal(await supportLink.getAttribute('href'),'https://ifdian.net/a/bledleng');
  assert.equal(await supportLink.getAttribute('target'),'_self');
  assert.equal(await p.locator('.coffee-options').count(),0);
  assert.equal(await p.isVisible('#studio-share'),false);
  assert.match(await p.$eval('#studio',e=>getComputedStyle(e).backgroundColor),/^rgba\(/);
  await back();
  assert.ok(await p.isVisible('#home[open]'));
  await p.tap('#manage-mods');await p.tap('.mod-row button:first-of-type');
  await p.waitForFunction(()=>window.exported);
  const exportResult=await p.evaluate(()=>window.exported);
  assert.ok(exportResult.name.endsWith('.tmod')&&exportResult.bytes===exportResult.size);
  await back();
  await p.tap('#play-game');
  await p.waitForFunction(()=>Number(document.querySelector('#map').dataset.simulationHours)>.55);
  await p.tap('#pause');
  await p.waitForSelector('#pause[aria-label="继续模拟"]');
  await settle();
  const hours=()=>p.getAttribute('#map','data-simulation-hours');
  const frozen=await hours();
  const camera=()=>p.getAttribute('#map','data-view');
  await shot('map');
  await settingsStayPut('#open-settings');
  const tap=()=>p.touchscreen.tap(163,418);
  const before=await camera();
  await tap();await tap();await settle();
  assert.notEqual(await camera(),before);
  const clean=async()=>assert.equal(await p.locator('#spawn-menu').isVisible(),false);
  await clean();
  const cdp=await context.newCDPSession(p);
  const touch=(type,...points)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints:points.map(([x,y],id)=>({x,y,id}))});

  const afterDouble=await camera();
  await touch('touchStart',[100,412],[198,412]);
  await touch('touchMove',[64,402],[238,430]);
  await touch('touchEnd');await settle();await clean();
  assert.notEqual(await camera(),afterDouble);
  const afterPinch=await camera();
  await touch('touchStart',[166,411]);await touch('touchMove',[118,384]);await touch('touchEnd');
  await settle();await clean();assert.notEqual(await camera(),afterPinch);
  await tap();await p.waitForTimeout(550);await clean();
  await touch('touchStart',[163,418]);await p.waitForSelector('#spawn-menu');
  await touch('touchEnd');await shot('create');
  await back();
await p.tap('#environment-edit-toggle');await p.tap('#tab-2');await shot('settings');
  await size(360,520);await p.tap('#tab-0');await settle();
  const scroll=p.locator('.environment-scroll');
  const rect=await scroll.boundingBox();
  const sliders=()=>scroll.evaluate(el=>Array.from(el.querySelectorAll('input'),i=>i.value));
  const beforeScroll=await sliders();
  const edge=rect.x+rect.width-18;
  // Keep the physical touch surface in sync after resizing this mobile target.
  await cdp.send('Emulation.setDeviceMetricsOverride',{width:360,height:520,
    deviceScaleFactor:2,mobile:true,screenWidth:360,screenHeight:520});
  await settle();
  await touch('touchStart',[edge,rect.y+rect.height-34]);
  for(let i=1;i<=5;i++)await touch('touchMove',[edge,rect.y+rect.height-34-26*i]);
  await touch('touchEnd');await settle();
  assert.ok(await scroll.evaluate(el=>el.scrollTop>0),'pan from right gutter did not scroll');
  assert.deepEqual(await sliders(),beforeScroll,'scrolling in the gutter changed a slider');
  await back();
  await cdp.send('Emulation.clearDeviceMetricsOverride');
  await size(320,640);await shot('compact');
  await size(852,393,44,24,0,12);await shot('landscape');
  await p.tap('#layer-toggle');await shot('layers');await back();
  assert.ok(await p.evaluate(()=>window.pulses.includes(true)&&window.pulses.includes(false)));
  for(const [w,h,left,top,bottom,ime] of [[852,393,44,24,12,181],[390,844,0,28,17,358]]){
    await size(w,h,left,top,0,bottom);
    const screen=()=>p.locator('#map').boundingBox();
    const before=await screen();
    await p.tap('#find');await settle();
    const input=()=>p.locator('#query').boundingBox();
    const position=await input();
    const setIME=height=>p.evaluate(insets=>window.circlingInsets(...insets),
      [left,top,0,bottom,height].map(n=>n*2));
    await setIME(ime);await p.fill('#query','a');await shot('ime-'+w);
    assert.deepEqual(await input(),position);
    assert.deepEqual(await screen(),before);
    const search=await p.locator('#search').boundingBox();
    assert.ok(search.y+search.height<=h-ime+1 && search.y>=top);
    assert.equal(await p.evaluate(()=>window.scrollY),0);
    await back();assert.ok(await p.isVisible('#search'));
    await setIME(0);await back();
    assert.deepEqual(await screen(),before);
    await p.tap('#environment-edit-toggle');await settle();
    await p.tap('#tab-2');await p.tap('#pick-event');await settle();
    assert.ok(await p.isVisible('#event-picker'));
    await p.tap('#pick-center');await settle();
    await p.tap('#event-lat');await setIME(ime);await p.fill('#event-lat','-52.5');
    await shot('weather-ime-'+w);await settle();
    const coord=await p.locator('#event-lat').boundingBox();
    assert.ok(coord.y>=top&&coord.y+coord.height<h-ime+1,JSON.stringify(coord));
    assert.deepEqual(await screen(),before);
    await back();await setIME(0);await settle();
    await p.fill('#event-lon','-71.5');
    await p.tap('#start-event');await settle();
    assert.match(await p.innerText('#active-events'),/52\.5°S\s*71\.5°W/);
    await p.tap('#clear-events');await back();
    assert.deepEqual(await screen(),before);
  }
  assert.equal(await hours(),frozen);
  await back();
  await p.waitForSelector('#home[open]');
  assert.equal(await p.evaluate(()=>window.circlingBack()),false);
  await p.goto(origin+'/index.html?lang=zh&case=pacific');
  await p.waitForFunction(()=>Number(document.querySelector('#map').dataset.simulationHours)>.6);
  await p.tap('#pause');await settle();
  await p.tap('#layer-toggle');await p.tap('[data-layer="shear"]');
  await p.waitForFunction(()=>document.querySelector('#map').dataset.renderedLayer==='shear');
  await touch('touchStart',[156,380]);await settle();await p.waitForSelector('#rain-probe');
  assert.match(await p.innerText('#rain-probe'),/m\/s/);
  await touch('touchEnd');await clean();
  await p.tap('#time-reveal');await settle();
  const axis=await p.locator('#day-time').boundingBox();
  await touch('touchStart',[axis.x+14,axis.y+12]);
  await touch('touchMove',[axis.x+axis.width*.6,axis.y+12]);await touch('touchEnd');
  await p.tap('#clear-stop');
  await p.tap('#find');await p.fill('#query','01W');await p.tap('#matches button');
  for(const name of ['warm-core','forecast','incline']){
    await p.tap('#storm-mods button');await p.tap('#studio.plugin-picker [data-engine="'+name+'"]');
    if(name==='forecast'){
      await p.waitForSelector('#forecast-map[data-product=track][data-members="50"]');
      assert.equal(await p.locator('.member-list button').count(),50);
      await p.tap('.member-list button[data-member="2"]');
      await p.tap('[data-mode=members]');await p.waitForSelector('#forecast-map[data-product=members]');
      assert.equal(await p.getAttribute('#forecast-map','data-member'),'2');
      await settle();
      const roster=p.locator('.member-list'),box=await roster.boundingBox();
      const plot=await p.locator('#forecast-map').boundingBox();
      const x=box.x+box.width/2,y=box.y+box.height*.85;
      await touch('touchStart',[x,y]);
      for(let k=1;k<=5;k++)await touch('touchMove',[x,y-k*box.height*.12]);
      await touch('touchEnd');await settle();
      assert.ok(await roster.evaluate(el=>el.scrollTop>0));
      assert.deepEqual(await p.locator('#forecast-map').boundingBox(),plot);
      assert.equal(await p.getAttribute('#forecast-map','data-member'),'2');
      await p.tap('.member-heading button');
      assert.equal(await p.getAttribute('#forecast-map','data-member'),null);
    }else if(name==='warm-core'){
      await p.waitForSelector('.scan-stage canvas[data-product=atms]');
      await p.tap('.reading .choices button:nth-child(2)');
      await p.waitForSelector('.scan-stage canvas[data-product=amsu]');
    }else{
      await p.waitForSelector('.scan-stage canvas[data-render=gpu]');
      const roll=p.getByRole('button',{name:'远雷',exact:true});
      await roll.tap();
      await p.waitForFunction(()=>[...document.querySelectorAll('#studio button')].some(b=>b.textContent==='远雷' && b.ariaPressed==='true'));
      await roll.tap();
      await p.tap('.slant-expand');await p.waitForSelector('#studio.slant-large');
    }
    await p.tap('#studio-close');await settle();
  }
  await p.tap('#storm-mods button');await p.tap('#studio.plugin-picker [data-engine="satellite"]');
  await p.waitForSelector('.plate-preview canvas');
  assert.equal(await p.isVisible('#save-image'),false);
  await p.tap('#studio-share');await p.tap('#save-title');await p.waitForSelector('#save-image');await shot('save-menu');
  await back();assert.equal(await p.isVisible('#save-image'),false);
  assert.equal(await p.isVisible('#obs-time'),true);
  await p.tap('#studio-share');await p.tap('#save-title');await p.tap('#save-image');
  await p.waitForFunction(()=>window.exported?.name.endsWith('.png'));
  await back();await back();
  assert.deepEqual(errors,[]);
  console.log('PASS packaged offline simulator, plugin bridge, double tap, pinch, drag, spawn, back, keyboard, rotation, pause');
} finally { await browser.close(); }
