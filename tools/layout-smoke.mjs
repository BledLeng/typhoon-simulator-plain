// Geometry checks use the running UI; these pages never open a real profile.
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
const {chromium}=createRequire(import.meta.url)('playwright');
const browser=await chromium.launch({channel:'chrome'});
const base=process.argv[2]||'http://127.0.0.1:8786/';
const errors=[];
const sizes=[
  [[680,510],[680,675],[768,680],[959,760],[960,670],[1139,800],[1140,800],[1260,800],[1512,982],[1920,1080]],
  [[320,640],[360,800],[375,667],[393,852],[430,932],[568,320],[844,390],[915,412],[768,1024],[1024,768],[1194,834]]
];
async function check(touch){
  const p=await browser.newPage({hasTouch:touch,reducedMotion:'reduce',serviceWorkers:'block'});
  p.on('pageerror',err=>errors.push(err.message));
  p.setDefaultTimeout(10000);
  const resize=async ([width,height])=>{
    await p.setViewportSize({width,height});
    await p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r()))));
  };
  async function inspect(home,split=false){
    const issues=await p.evaluate(home=>{
      const errors=[];
      const controls=home?['#home-settings','#start-preferences','#buy-coffee','#manage-saves','#manage-mods','#add-mod','#play-game']:
        ['#open-home','#find','#products','#overlay-tools','#zoom-tools','.simulation-clock','#satellite-scale'];
      const rect=s=>document.querySelector(s).getBoundingClientRect();
      const rail=rect('#navigator');
      if(!home&&rail.width>0) {
        if(rail.x!==0||rail.y!==0||rail.height!==innerHeight||rail.width<252||rail.width>380)
          errors.push('side rail detached');
        const t=rect('.simulation-clock');
        if(Math.abs(t.left+t.right-innerWidth-rail.right)>1)errors.push('transport off-centre');
        if(getComputedStyle(document.querySelector('#products')).visibility!=='visible')
          errors.push('layers vanished');
        for(const s of ['.simulation-clock','#satellite-scale','#environment-panel','#overlay-tools','#zoom-tools']){
          const r=rect(s);
          if(r.width&&r.left<rail.right)errors.push(s+' behind sidebar');
        }
      }
      const inside=(r)=>r.top>=-.5&&r.left>=-.5&&r.right<=innerWidth+.5&&r.bottom<=innerHeight+.5;
      const visible=controls.filter(s=>rect(s).width>0);
      for(const [i,s] of visible.entries()){
        const a=rect(s);
        if(!inside(a))errors.push(s+' outside window');
        for(const next of visible.slice(i+1)){
          const b=rect(next);
          if(Math.min(a.right,b.right)>Math.max(a.left,b.left)+1 &&
             Math.min(a.bottom,b.bottom)>Math.max(a.top,b.top)+1)errors.push(s+' overlaps '+next);
        }
      }
      if(home){
        const a=rect('#play-game');
        if(a.width!==a.height||document.elementFromPoint(a.x+a.width/2,a.y+a.height/2).id!=='play-game')
          errors.push('unreachable globe');
      }else{
        for(const q of ['#products button span','#sim-calendar','#sim-time']){
          for(const el of document.querySelectorAll(q)){
            if(el.clientWidth&&el.scrollWidth>el.clientWidth+1)errors.push('clipped '+el.innerText);
          }
        }
      }
      return errors.map(e=>[innerWidth,innerHeight,document.documentElement.lang,home?'home':'map',e]);
    },home);
    for(const row of issues)errors.push(split?[...row,'split']:row);
  }
  for(const home of [true,false]){
    await p.goto(base+(home?'?lang=en':'?lang=en&case=pacific'));
    await p.waitForSelector('#map[data-ready]',{state:'attached'});
    if(!home)await p.click('#pause');
    for(const dims of sizes[+touch]){
      await resize(dims);
      for(let i=0;i<2;i++){
        await inspect(home);
        if(!home){
          await p.evaluate(()=>{document.querySelector('[data-layer="precipitation"]').click();document.querySelector('#time-reveal').click()});
          await inspect(false);
          await p.evaluate(()=>{document.querySelector('[data-layer="cloud"]').click();document.querySelector('#time-reveal').click()});
        }
        await p.evaluate(()=>document.querySelector('#language-toggle').click());
      }
    }
  }
  await resize([1300,820]);
  await p.click('#open-settings');await p.click('#pref-split');await p.click('#preferences .dismiss');
  await p.waitForSelector('#navigator .watch-row');
  await p.click('#navigator .watch-row');
  for(const size of [[900,520],[940,600],[960,680],[1024,768],[1150,700],[1440,900],[1512,982]]){
    await resize(size);
    for(const key of ['End','Home']){
      await p.locator('#divider').press(key);
      assert.equal(await p.locator('#navigator').evaluate(el=>el.offsetWidth),key==='End'?380:252);
      await inspect(false,true);
      await p.evaluate(()=>{document.querySelector('[data-layer="precipitation"]').click();document.querySelector('#time-reveal').click()});
      await inspect(false,true);
      await p.evaluate(()=>{document.querySelector('[data-layer="cloud"]').click();document.querySelector('#time-reveal').click()});
    }
  }
  await p.close();
}
try{
  for(const touch of [false,true])await check(touch);
  assert.deepEqual(errors,[],JSON.stringify(errors));
  console.log('PASS 21 sizes × 2 languages: globe, map, extended timeline, precipitation; split limits on 7 sizes, touch and mouse');
}finally{await browser.close()}
