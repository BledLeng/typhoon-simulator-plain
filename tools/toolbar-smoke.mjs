// Only Back and Search share a surface. Results are a separate popup even after reparenting.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const {chromium}=createRequire(import.meta.url)('playwright');
const url=(process.argv[2]||'http://127.0.0.1:8786/')+'?case=pacific&lang=en';
const browser=await chromium.launch({channel:'chrome'});
try{
  for(const touch of [false,true]){
    const viewport=touch?{width:390,height:844}:{width:960,height:740};
    const page=await browser.newPage({viewport,serviceWorkers:'block',hasTouch:touch,isMobile:touch});
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.setDefaultTimeout(8000);
    await page.goto(url);
    await page.waitForSelector('#map[data-ready]');
    await page.click('#pause');
    const settle=()=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
    const resize=async width=>{await page.setViewportSize({...viewport,width});await settle()};
    await settle();
    const joined=()=>page.locator('[data-joined]').evaluateAll(nodes=>nodes.map(el=>el.id).sort());
    assert.deepEqual(await joined(),['find','open-home']);
    assert.equal(await page.locator('.toolbar-bond').count(),1);
    const bonds=await page.evaluate(()=>{
      const $=s=>document.querySelector(s);
      const a=$('#open-home').getBoundingClientRect(),b=$('#find').getBoundingClientRect();
      const x=(a.right+b.left)/2,y=a.y+a.height/2;
      const layer=$('.map-shell>.toolbar-bond'),r=layer.getBoundingClientRect();
      const shape=new Path2D(JSON.parse(layer.style.clipPath.slice(5,-1)));
      const c=document.createElement('canvas').getContext('2d');
      const inside=(x,y)=>c.isPointInPath(shape,x-r.left,y-r.top);
      return [inside(a.right-1,y),inside(x,y),inside(b.left+1,y),inside(x,a.y+1),
        document.elementFromPoint(x,y).id,$('#find').hasAttribute('data-joined')];
    });
    assert.deepEqual(bonds,[true,true,true,false,'map',true]);
    if(!touch){
      for(const width of [1140,960,761]){
        const rects=()=>page.evaluate(()=>['#open-home','#find','#products','#zoom-tools','#overlay-tools']
          .flatMap(s=>{const r=document.querySelector(s).getBoundingClientRect();return [r.x,r.y,r.width,r.height]}));
        await resize(width);const a=await rects();
        assert.deepEqual(await joined(),['find','open-home']);
        await resize(width-1);const b=await rects();
        assert.ok(a.every((v,i)=>Math.abs(v-b[i])<2),JSON.stringify({width,a,b}));
      }
      await resize(viewport.width);
    }
    const checkPopup=async()=>{
      await page.locator('#search').evaluate(el=>el.getAnimations().forEach(a=>a.finish()));
      const source=await page.locator('#find').boundingBox(),panel=await page.locator('#search').boundingBox();
      assert.ok(Math.abs(panel.y-source.y-source.height-8)<1,JSON.stringify({source,panel}));
      assert.ok(panel.x>=0&&panel.x+panel.width<=page.viewportSize().width);
      if(touch)assert.ok(Math.abs(panel.x*2+panel.width-viewport.width)<1);
      else assert.ok(Math.abs(source.x-panel.x)<=2);
      assert.equal(await page.locator('#find').evaluate(el=>getComputedStyle(el).opacity),'1');
      assert.equal(await page.evaluate(()=>document.activeElement.id),'query');
    };
    const reveal=async()=>{
      if(touch)await page.tap('#find');else await page.click('#find');
      await checkPopup();
    };
    const dismiss=async()=>{
      await page.keyboard.press('Escape');
      await page.waitForSelector('#search',{state:'hidden'});
      assert.equal(await page.locator('#find').evaluate(el=>getComputedStyle(el).opacity),'1');
    };
    await reveal();
    await dismiss();
    if(!touch){
      await page.click('#open-settings');await page.click('#pref-split');await page.click('#preferences .dismiss');
      await page.waitForSelector('#navigator #find');
      await page.locator('#navigator').evaluate(el=>el.getAnimations().forEach(a=>a.finish()));
      await reveal();
      for(const width of [899,1024]){
        await resize(width);
        await page.evaluate(()=>document.querySelector('#navigator').getAnimations().forEach(a=>a.finish()));
        await checkPopup();
        assert.deepEqual(await joined(),width<900?['find','open-home']:[]);
      }
      await dismiss();
    }
    await page.emulateMedia({reducedMotion:'reduce',contrast:'more'});
    await settle();
    await page.click('#find');
    assert.equal(await page.locator('#search').evaluate(el=>el.getAnimations().length),0);
    await dismiss();
    assert.equal(await page.locator('.toolbar-bond').count(),0);
    assert.deepEqual(errors,[]);
    await page.close();
    console.log('PASS',touch?'touch':'mouse','navigation-only bond, map gap, search popup, focus, resize, reduced motion');
  }
}finally{await browser.close()}
