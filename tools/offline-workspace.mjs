// Launch the actual extracted distribution, cache it and cut network access.
// An isolated browser profile and ephemeral port protect the user's game.
import {createRequire} from 'node:module';
import {spawn,execFileSync} from 'node:child_process';
import {mkdtemp,rm} from 'node:fs/promises';
import {once} from 'node:events';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import assert from 'node:assert/strict';
const {chromium}=createRequire(import.meta.url)('playwright');
const tmp=await mkdtemp(join(tmpdir(),'circling-web-'));
let server,b;
try{
  execFileSync('unzip',['-q',process.argv[2],'-d',tmp]);
  server=spawn('python3',['-u','tools/serve.py','--port','0','--no-browser'],{cwd:tmp,stdio:['ignore','pipe','ignore']});
  const [line]=await once(server.stdout,'data');
  const url=line.toString().split('\n')[0];
  assert.match(url,/^http:\/\/127\.0\.0\.1:\d+\/$/);
  b=await chromium.launch({channel:'chrome'});
  const c=await b.newContext({viewport:{width:1320,height:820}}),p=await c.newPage();
  const errors=[];p.on('pageerror',e=>errors.push(String(e)));p.setDefaultTimeout(17000);
  await (await import('./install-test-plugins.cjs')).default(p);
  await p.goto(url+'?case=pacific&lang=zh');
  await p.waitForFunction(()=>document.querySelector('#map')?.dataset.ready==='true');
  await p.waitForFunction(()=>navigator.serviceWorker.controller?.state==='activated');
  const state=await p.evaluate(async()=>{
    const cacheName=(await caches.keys()).find(k=>k.startsWith('circling-atlas-'));
    if(!cacheName)throw Error('No offline cache installed');
    const cache=await caches.open(cacheName);
    const paths=(await cache.keys()).map(r=>new URL(r.url).pathname);
    return {total:paths.length,isolated:crossOriginIsolated,missing:['/thunder.wav','/cities.js','/places.generated.js','/mod-view.js','/forecast-worker.js','/forecast-members.js','/control-tracking.js','/game-menu.js','/relief-history.js',
      '/slant-render.js','/cloud-parallel.wasm','/cloud-stripe.js','/data/elevation.i16'].filter(k=>!paths.includes(k))};
  });
  assert.deepEqual(state.missing,[],JSON.stringify(state));assert.ok(state.isolated);
  await c.setOffline(true);await p.reload({waitUntil:'domcontentloaded'});
  await p.waitForFunction(()=>Number(document.querySelector('#map').dataset.simulationHours)>1);
  await p.click('#find');await p.locator('#matches button').filter({hasText:'01W'}).first().click();
  for(const name of ['warm-core','forecast','incline']){
    await p.click('#storm-mods button');await p.click('#studio.plugin-picker [data-engine="'+name+'"]');
    await p.waitForSelector(name==='forecast'?'#forecast-map[data-product=track][data-members="50"]':name==='warm-core'?'.scan-stage canvas[data-product=atms]':'.scan-stage canvas[data-render]');
    if(name==='incline'){
      const sound=await p.evaluate(async()=>{
        const bytes=await (await fetch('thunder.wav')).arrayBuffer();
        const pcm=await new OfflineAudioContext(1,48000,48000).decodeAudioData(bytes);
        return pcm.duration;
      });
      assert.ok(sound>.2);
    }
    await p.click('#studio-close');
  }
  assert.deepEqual(errors,[]);
  console.log('PASS extracted ZIP, offline reload, advancing atmosphere, ATMS, 50-member forecast, 2.5D and audio decoding',state);
}finally{
  await b?.close();
  if(server&&server.exitCode===null)server.kill();
  await rm(tmp,{recursive:true,force:true});
}
