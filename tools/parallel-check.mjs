// Compare the complete solver state after every step, not just the image.
// Run from the loopback server with COOP/COEP; no access to existing saves.
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
const {chromium}=createRequire(import.meta.url)('playwright');
const browser=await chromium.launch({channel:'chrome'});
const target=new URL('credits.html',process.argv[2]||'http://127.0.0.1:8786/').href;
async function scenario(root,phase){
  try{
    const get=name=>import(root+name+'.js');
    const {loadCloudKernel,parallelKernel}=await get('moist-kernel-v2');
    const {MoistAtmosphere}=await get('cloud-field');
    const {CloudDetails}=await get('cloud-detail');
    const {environment}=await get('simulation');
    const {packFields}=await get('field-checkpoint');
    const {scanRows}=await get('cloud-sampling');
    await loadCloudKernel();
    const w=317,h=211,seed=117;
    const field=()=>new MoistAtmosphere(seed,w,h,Uint8Array.from({length:w*h},(_,i)=>+(i%7===0)));
    const a=field(),b=field(),env=environment(seed);
    const da=new CloudDetails(a),db=new CloudDetails(b);
    da.exposeSteps=db.exposeSteps=true;
    const storm={id:1,kind:'disturbance',lon:179.9,lat:17,wind:62,radius:660,organization:.91,eye:.75,
      dryIntrusion:.3,dryAirHumidity:52,dryAirAngle:.15,u:-5,v:2};
    const Native=Worker;
    let fault=false;
    // Simulate loss of one helper after ten steps. Must replay from the
    // previous immutable state, even if siblings already wrote outputs.
    self.Worker=class extends Native{
      postMessage(data,...args){
        if(fault&&data.phase===phase){fault=false;throw Error('injected helper failure: '+phase)}
        return super.postMessage(data,...args);
      }
    };
    b.kernel=await parallelKernel(w*h,h);
    if(!b.kernel)throw Error('parallel kernel not active');
    const lanes=b.kernel.lanes;
    let values=0,saved,initial;
    for(let n=0;n<18;n++){
      if(n===10){
        fault=true;
        if(phase==='environment'||phase==='lattice')env.revision++;
      }
      if(n===6){env.humidity=62;env.revision++}
      storm.lon-=.3;
      // Three local nests only ~16° apart, including a seam crossing.
      // Other phases cover adjacent, face-touching mesh halos and remote basins.
      const near=phase==='lattice'||phase==='nest';
      const storms=[storm,
        {...storm,id:2,lon:near?-164-n*.18:85-n*.18,lat:near?16:-12},
        {...storm,id:3,lon:near?-150-n*.20:-72,lat:14}];
      if(phase==='lattice'&&n===4){
        env.events=[{type:'cold',lon:179,lat:45,start:1,drop:24,radius:2100}];env.revision++;
      }
      for(const d of [da,db]){d.parent.advance(.5,env,storms);d.update(storms,env)}
      if(phase==='sensor'){
        const length=w*h*4,make=()=>[new Float32Array(length),new Float32Array(length),new Uint8ClampedArray(length)];
        const x=make(),y=make();
        scanRows(a,...x,0,h);
        const ok=b.kernel.sensor(b,...y,scanRows);
        if(ok!==(n<10))throw Error('unexpected scan state at step '+n);
        if(!ok)scanRows(b,...y,0,h);
        for(const [j,array] of x.entries()){
          if(!array.every((v,i)=>v===y[j][i]))throw Error('sensor mismatch '+n+' / '+j);
          values+=array.length;
        }
      }
      if(n===4&&!Array.from(db.patches.values()).some(p=>p.mailbox))throw Error('nest not parallel');
      for(const [id,mesh] of da.patches){
        for(const key of ['water','temperature','convection','u','v','eyeWater','eyeVapor','soilHeat','soilWater','vapor','cold',
          'lift','anvilIce','outflowTop','inner.water','inner.low','inner.top','exposures','falling','landedRate','fallout']){
          const read=m=>key.startsWith('inner.')?m.inner?.[key.slice(6)]:m[key];
          const one=read(mesh),two=read(db.patches.get(id));
          if(!one&&!two)continue;
          if(!one||!two)throw Error('Missing '+key);
          for(let i=0;i<one.length;i++){
            if(one[i]!==two[i])throw Error(JSON.stringify({n,id,key,i,a:one[i],b:two[i]}));
          }
          values+=one.length;
        }
      }
      if(n===3){
        saved=packFields(b,null,null,0).global;initial=saved.water.slice();
        if(saved.water.buffer instanceof SharedArrayBuffer)throw Error('live buffer in snapshot');
      }
      // Nested patches have independent scratch. One rejected job should
      // replay that patch and leave the rest of the team usable.
      if(n===10&&fault)throw Error('failed to inject '+phase);
      if((n<10||phase==='nest')!==(b.kernel.lanes>1))throw Error('unexpected lane count at step '+n);
      for(const name of ['water','vapor','cold','temperature','tower','convection','u','v','soilWater','soilHeat','ice','snowpack','falling','landedRate','fallout']){
        const A=name==='ice'?a.upperCloud.ice:a[name],B=name==='ice'?b.upperCloud.ice:b[name];
        for(let i=0;i<A.length;i++){
          if(!Number.isFinite(B[i])||B[i]!==A[i])throw Error(JSON.stringify({n,name,i,ref:A[i],actual:B[i]}));
        }
        values+=A.length;
      }
    }
    if(saved.water.some((v,i)=>v!==initial[i]))throw Error('snapshot mutated');
    postMessage({phase,values,lanes});
  }catch(e){postMessage({error:String(e),stack:e.stack})}
}
try{
  const page=await browser.newPage({serviceWorkers:'block'});
  await page.goto(target);
  for(const phase of (process.env.PHASES||'step,predict,plumes,exchange,lattice,environment,nest,sensor').split(',')){
    const result=await page.evaluate(([code,phase])=>new Promise((resolve,reject)=>{
      const args=[new URL('.',location.href).href,phase].map(s=>JSON.stringify(s)).join(',');
      const url=URL.createObjectURL(new Blob(['('+code+')('+args+')'],{type:'text/javascript'}));
      const worker=new Worker(url,{type:'module'});
      const done=()=>{clearTimeout(timer);worker.terminate();URL.revokeObjectURL(url)};
      const timer=setTimeout(()=>{done();reject(Error('worker deadline'))},20000);
      worker.onmessage=e=>{done();resolve(e.data)};
      worker.onerror=e=>{done();reject(Error(e.message))};
    }),[String(scenario),phase]);
    assert.ok(result.lanes>1,JSON.stringify(result));
    console.log('PASS partition boundaries, dateline, frozen save and failed helper recovery',result);
  }
}finally{await browser.close()}
