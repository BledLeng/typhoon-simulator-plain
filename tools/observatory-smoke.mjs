import choose from './choose.cjs';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const {chromium}=createRequire(import.meta.url)('playwright');
const b=await chromium.launch({channel:'chrome'});
const url=process.argv[2]||'http://127.0.0.1:8786/';
async function check(width,height,mobile){
  const p=await b.newPage({viewport:{width,height},isMobile:mobile,hasTouch:mobile});
  if(process.env.CPU)await p.addInitScript(()=>{
    const original=HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext=function(name,...args){
      if(this.closest('.observing')&&name.startsWith('webgl'))return null;
      return original.call(this,name,...args);
    }
  });
  const errors=[];
  p.setDefaultTimeout(12000);
  p.on('pageerror',e=>errors.push(e.message));
  p.on('console',m=>{if(m.type()==='error')errors.push(m.text())});
  const shot=async name=>{
    if(process.env.OUT)await p.screenshot({path:process.env.OUT+'/'+name+'-'+width+'.png'});
  };
  const hours=()=>p.locator('#map').getAttribute('data-simulation-hours');
  const button=sel=>mobile?p.tap(sel):p.click(sel);
  const open=async engine=>{
    await button('#storm-mods button');
    await button('#studio.plugin-picker [data-engine="'+engine+'"]');
    await p.waitForSelector('.scan-stage canvas');
    await p.waitForTimeout(460);
    await shot(engine);
    assert.ok(await p.locator('#studio').evaluate(e=>e.scrollWidth<=e.clientWidth+1));
  };
  const save=async name=>{
    assert.ok(await p.isHidden('#scan-save'));
    await button('#studio-share');
    const wait=p.waitForEvent('download');
    await button('#scan-save');
    const d=await wait;
    const png=await readFile(await d.path());
    assert.ok(d.suggestedFilename().includes(name));
    assert.ok(png.length>30000);
    if(name==='amsu')assert.deepEqual([png.readUInt32BE(16),png.readUInt32BE(20)],[2160,2664]);
  };
  try{
    await (await import('./install-test-plugins.cjs')).default(p);
    await p.goto(url+'?lang=zh&case=pacific');
    await p.waitForFunction(()=>Number(document.querySelector('#map').dataset.simulationHours)>2.3);
    await button('#find');await p.locator('#matches button').filter({hasText:'01W'}).first().click();
    await open('warm-core');
    const frozen=await hours();
    const canvas=p.locator('.scan-stage canvas');
    const result=async()=>canvas.evaluate(c=>[c.dataset.product,+c.dataset.quality]);
    const [s,q]=await result();
    assert.equal(s,'atms');assert.ok(q>0&&q<=100);
    await button('.reading .choices button:nth-child(2)');
    assert.equal((await result())[0],'amsu');
    if(await p.isVisible('#scan-index'))await p.locator('#scan-index').press('Home');
    await save('amsu');assert.equal(await hours(),frozen);
    await button('#studio-close');
    await open('incline');
    const frozen2=await hours();
    assert.equal(await canvas.getAttribute('data-render'),process.env.CPU?'cpu':'gpu');
    const exposure=()=>+document.querySelector('.scan-stage canvas').dataset.hour;
    const latest=await p.evaluate(exposure);
    assert.ok(Number(await p.getAttribute('#scan-index','max'))>1);
    await choose(p,'#scan-rate','2');
    await button('#scan-play');
    await p.waitForFunction(h=>+document.querySelector('.scan-stage canvas').dataset.hour<h,latest);
    const first=await p.evaluate(exposure);
    await p.waitForFunction(h=>+document.querySelector('.scan-stage canvas').dataset.hour>h,first);
    await button('#scan-play');
    const held=await p.evaluate(exposure);
    await p.waitForTimeout(220);
    assert.equal(await p.evaluate(exposure),held);
    assert.equal(await hours(),frozen2);
    await p.locator('#scan-index').press('Home');
    await p.waitForFunction(()=>+document.querySelector('#scan-index').value===0);
    const box=await canvas.boundingBox();
    const x=box.x+box.width/2,y=box.y+box.height/2;
    const before=await p.locator('.observing').evaluate(e=>e.parentNode.scrollTop);
    if(mobile){
      const cdp=await p.context().newCDPSession(p);
      const send=(type,...ps)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints:ps.map(([x,y],id)=>({x,y,id}))});
      await send('touchStart',[x-55,y]);
      await send('touchMove',[x+18,y-34]);await send('touchEnd');
      await send('touchStart',[x-20,y],[x+20,y]);
      await send('touchMove',[x-58,y],[x+58,y]);await send('touchEnd');
    }else{
      await p.mouse.move(x-50,y);await p.mouse.down();
      await p.mouse.move(x+30,y-40,{steps:5});await p.mouse.up();await p.mouse.wheel(0,-320);
    }
    await p.waitForTimeout(550);
    const pose=await p.locator('.slant-ranges input').evaluateAll(es=>es.map(e=>e.valueAsNumber));
    console.log(width,'Quality',q,'pose',pose);
    assert.ok(pose[0]>-11&&pose[1]<38&&pose[2]>1.5);
    assert.equal(await p.locator('.observing').evaluate(e=>e.parentNode.scrollTop),before);
    await button('.slant-expand');await p.waitForTimeout(390);await shot('expanded');
    if(mobile)assert.ok((await canvas.boundingBox()).height>box.height*1.6);
    assert.ok(await p.isVisible('#scan-play'));
    await choose(p,'#scan-rate','4');
    await button('#scan-play');
    await p.waitForFunction(()=>document.querySelector('#scan-index').value===document.querySelector('#scan-index').max);
    await p.waitForFunction(()=>document.querySelector('#scan-index').value==='0');
    await p.locator('#scan-index').press('End');
    assert.equal(await p.getAttribute('#scan-play','aria-pressed'),'false');
    await p.waitForFunction(h=>+document.querySelector('.scan-stage canvas').dataset.hour===h,latest);
    await button('.slant-expand');
    await button('.slant-tools button:nth-child(2)');
    await p.waitForTimeout(450);
    assert.equal(await p.inputValue('#slant-tilt'),'0');
    await button('.slant-tools button:first-child');
    await p.waitForTimeout(650);
    assert.ok(+await p.inputValue('#slant-heading')>0);
    await button('.slant-tools button:first-child');
    await save('2.5');
    assert.equal(await hours(),frozen2);
    await button('#studio-close');
    assert.deepEqual(errors,[]);
    console.log('PASS',width);
  }catch(e){await shot('error');console.log(errors);throw e}
  finally{await p.close()}
}
try{await check(1440,900,false);await check(390,844,true)}finally{await b.close()}
