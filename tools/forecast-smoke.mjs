import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdir,readFile} from 'node:fs/promises';
const {chromium}=createRequire(import.meta.url)('playwright');
const b=await chromium.launch({channel:'chrome'});
const url=(process.argv[2]||'http://127.0.0.1:8786/')+'?lang=zh&case=pacific';
const out=process.env.OUT;
if(out)await mkdir(out,{recursive:true});
try{
  const p=await b.newPage({viewport:{width:1320,height:820},serviceWorkers:'block'});
  const errors=[];
  p.setDefaultTimeout(16000);
  p.on('pageerror',e=>errors.push(String(e)));
  const shot=async name=>{
    if(!out)return;
    await p.waitForTimeout(350);
    await p.screenshot({path:out+'/'+name+'.png'});
  };
  let jobs=0,alive=0;
  p.on('worker',w=>{
    if(w.url().endsWith('forecast-worker.js')){
      jobs++;alive++;w.on('close',()=>alive--);
    }
  });
  await (await import('./install-test-plugins.cjs')).default(p);
  await p.goto(url);await p.waitForSelector('#map[data-ready=true]');
  await p.click('#pause');
  const time=()=>p.getAttribute('#map','data-simulation-hours');
  const init=await time();
  await p.click('#find');await p.locator('#matches button').filter({hasText:'01W'}).first().click();
  const open=async()=>{
    await p.click('#storm-mods button');await p.click('#studio [data-engine=forecast]');
  };
  const wait=async product=>p.waitForSelector('#forecast-map[data-product="'+product+'"][data-members="50"]');
  await open();await p.waitForSelector('.forecast-pending');await p.click('#studio-close');
  await p.waitForSelector('#studio[open]',{state:'detached'});
  const start=Date.now();
  await open();await wait('track');
  const elapsed=Date.now()-start;
  assert.equal(await time(),init);
  const chart=p.locator('#forecast-map');
  assert.equal(await chart.getAttribute('data-lead'),'120');
  assert.ok(Number(await chart.getAttribute('data-control'))>=1);
  assert.equal(await p.locator('.forecast-values dd').count(),4);
  const results=await p.locator('.forecast-values dd').allTextContents();
  assert.equal(await p.isVisible('#forecast-save'),false);
  const roster=p.locator('.member-list button');
  const row=n=>p.locator('.member-list [data-member="'+n+'"]');
  const split=async()=>{
    const plot=await chart.boundingBox(),panel=await p.locator('.member-panel').boundingBox();
    assert.ok(plot.x+plot.width<panel.x&&panel.y<plot.y+plot.height&&panel.y+panel.height>plot.y);
    assert.equal(await roster.count(),50);
  };
  await split();
  const beforeChart=await chart.boundingBox();
  await row(3).hover();await p.waitForSelector('#forecast-map[data-member="3"]');
  await p.mouse.move(0,0);await p.waitForSelector('#forecast-map:not([data-member])');
  await row(1).focus();await p.keyboard.press('End');await p.keyboard.press('Enter');
  assert.equal(await chart.getAttribute('data-member'),'50');
  assert.ok(await p.locator('.member-list').evaluate(el=>el.scrollTop>0));
  assert.deepEqual(await chart.boundingBox(),beforeChart);
  await row(50).press('Home');await p.keyboard.press('Enter');
  assert.equal(await chart.getAttribute('data-member'),'1');
  await p.click('.member-heading button');
  await p.mouse.move(0,0);
  await shot('track');
  await p.click('[data-mode=members]');await wait('members');await shot('members');
  await split();
  await row(4).click();
  await row(7).hover();await p.waitForTimeout(60);
  assert.equal(await chart.getAttribute('data-member'),'4');
  await p.locator('#forecast-hour').press('ArrowLeft');
  await p.waitForSelector('#forecast-map[data-lead="114"][data-member="4"]');
  assert.match(await p.innerText('.forecast-tip'),/^#04 .*\d+ kt.*\d+ hPa/);
  await p.locator('#forecast-hour').press('End');
  await p.waitForSelector('#forecast-map[data-lead="120"][data-member="4"]');
  await row(4).click();
  assert.equal(await chart.getAttribute('data-member'),null);
  await row(4).click();
  await p.mouse.move(0,0);await shot('member-04');
  await p.click('#studio-share');
  const [download]=await Promise.all([p.waitForEvent('download'),p.click('#forecast-save')]);
  assert.match(download.suggestedFilename(),/members-120h\.png$/);
  const png=await readFile(await download.path());
  assert.equal(png.readUInt32BE(16),2540);assert.equal(png.readUInt32BE(20),1480);
  if(out)await download.saveAs(out+'/ensemble.png');
  if(await p.isVisible('#forecast-save'))await p.click('#studio-share');
  await p.click('.member-heading button');
  const details=await chart.evaluate(el=>{
    // Locate a visible trail using the chart's coordinates (independent of the seed).
    const r=el.getBoundingClientRect();
    for(let i=2;i<=8;i++)for(let j=2;j<=8;j++){
      el.dispatchEvent(new MouseEvent('click',{clientX:r.left+r.width*i/10,clientY:r.top+r.height*j/10}));
      if(el.dataset.member)return document.querySelector('.forecast-tip').textContent;
    }
  });
  assert.match(details||'',/^#\d+.*\d+ kt.*\d+ hPa/);
  const selected=await chart.getAttribute('data-member');
  await p.click('[data-mode=passage]');await wait('passage');
  await split();
  assert.equal(await chart.getAttribute('data-member'),selected);
  assert.equal(await row(selected).getAttribute('aria-pressed'),'true');
  await p.click('.member-heading button');
  await chart.click();assert.match(await p.innerText('.forecast-tip'),/%/);
  await p.click('.forecast-trend button:nth-child(2)');assert.match(await p.innerText('.forecast-band'),/hPa/);
  await shot('passage');
  await p.locator('#forecast-hour').press('Home');
  await p.waitForSelector('#forecast-map[data-lead="0"]');
  assert.equal(await p.innerText('.forecast-values dd:nth-of-type(2)'),'0 km');
  await p.locator('#forecast-hour').press('ArrowRight');
  await p.waitForSelector('#forecast-map[data-lead="6"]');
  await p.locator('#forecast-hour').press('End');
  await p.waitForSelector('#forecast-map[data-lead="120"]');
  await p.click('#studio-share');
  const [file]=await Promise.all([p.waitForEvent('download'),p.click('#forecast-save')]);
  assert.match(file.suggestedFilename(),/passage-120h\.png$/);
  assert.equal(await file.failure(),null);
  if(await p.isVisible('#forecast-save'))await p.click('#studio-share');
  for(const [width,height] of [[320,640],[390,844],[780,375],[1024,768],[1320,820]]){
    await p.setViewportSize({width,height});await p.waitForTimeout(300);
    const issues=await p.evaluate(()=>[...document.querySelectorAll('#studio,.forecast-grid,.forecast-figure,.forecast-data,.forecast-values,.forecast-tabs,.forecast-tabs button,#forecast-pin,.studio-body')].filter(el=>el.scrollWidth>el.clientWidth+1).map(el=>[el.id||el.className,el.scrollWidth,el.clientWidth]));
    assert.deepEqual(issues,[],width+'px '+JSON.stringify(issues));
    await split();
    if(width===390){
      await row(8).click();await p.mouse.move(0,0);await shot('phone');
      assert.equal(await chart.getAttribute('data-member'),'8');
    }
  }
  await p.click('[data-mode=track]');await wait('track');
  await p.click('#forecast-pin');await p.waitForSelector('#studio[open]',{state:'detached'});
  await p.waitForSelector('#clear-forecast');await shot('map');
  assert.match(await p.innerText('#clear-forecast'),/#08/);
  for(const [width,height] of [[390,844],[320,640],[768,1024],[844,390],[1320,820]]){
    await p.setViewportSize({width,height});await p.waitForTimeout(355);
    const blocked=await p.evaluate(()=>{
      const q=sel=>document.querySelector(sel).getBoundingClientRect(),z=q('#clear-forecast');
      return ['#environment-panel','#zoom-tools','#overlay-tools','#satellite-scale','.simulation-clock','#products'].filter(sel=>{
        const a=q(sel);
        return a.width&&a.left<z.right&&a.right>z.left&&a.top<z.bottom&&a.bottom>z.top;
      });
    });
    assert.deepEqual(blocked,[],width+'px '+blocked);
  }
  await p.click('#clear-forecast');assert.equal(await p.isVisible('#clear-forecast'),false);
  const before=jobs;
  await open();await wait('track');
  assert.equal(jobs,before);
  await p.click('#studio-close');await p.waitForSelector('#studio[open]',{state:'detached'});
  assert.equal(await time(),init);assert.equal(alive,0);
  assert.deepEqual(errors,[]);
  console.log('PASS forecast, cancellation, member probe, probability, lead slider, pressure, PNG, layouts, pin, cache, paused run',{elapsed,jobs,results,details});
}finally{await b.close()}
