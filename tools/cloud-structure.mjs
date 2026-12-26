// Fixed-seed full resolution water, no UI, same time and projection.
import {createRequire} from 'node:module';
const {chromium}=createRequire(import.meta.url)('playwright');
const browser=await chromium.launch({channel:'chrome'});
try{
  const p=await browser.newPage({viewport:{width:1080,height:560}});
  await p.goto(new URL('credits.html',process.argv[2]||'http://127.0.0.1:8786/').href);
  const result=await p.evaluate(async({seed,hours})=>{
    const {environment}=await import('./simulation.js');
    const {MoistAtmosphere}=await import('./cloud-field.js');
    const {WorldCloudObserver}=await import('./world-cloud-observer.js');
    const {loadCloudKernel}=await import('./cloud-kernel.js');
    const {project,traceLandRing}=await import('./map-math.js');
    await loadCloudKernel();
    const geo=await (await fetch('data/ne_50m_land.geojson')).json(),land=new Path2D(),coast=new Path2D();
    for(const {geometry:g} of geo.features||[{geometry:geo}]){
      for(const poly of g.type==='Polygon'?[g.coordinates]:g.coordinates)
        for(const ring of poly)traceLandRing(land,coast,ring);
    }
    const f=new MoistAtmosphere(seed,640,512),env=environment(seed);
    const mask=new OffscreenCanvas(f.width,f.height).getContext('2d');
    mask.setTransform(1/f.dx,0,0,1/f.dy,320,-f.top/f.dy);mask.fill(land,'evenodd');
    const data=mask.getImageData(0,0,f.width,f.height).data;
    for(let i=0;i<f.n;i++)f.land[i]=+(data[i*4+3]>127);
    const obs=WorldCloudObserver.create(f);
    const start=performance.now();
    for(let n=0;n<=hours*2;n++){
      f.advance(n?.5:0,env,[]);obs.update(f,[]);
    }
    const img=obs.image('cloud'),w=obs.width,h=obs.height;
    const c=new OffscreenCanvas(w,h).getContext('2d');
    c.drawImage(img,0,0);
    const a=c.getImageData(0,0,w,h).data;
    const elapsed=performance.now()-start;
    let count=0,clear=0,thin=0,thick=0,sum=0,edge=0,long=0;
    for(let y=0;y<h;y++){
      if(Math.abs(f.lat[y>>2])>45)continue;
      let run=0;
      for(let x=0;x<w;x++){
        const i=(y*w+x)*4+3,v=a[i];count++;sum+=v;
        if(v<18)clear++;else if(v<95)thin++;else if(v>200)thick++;
        if(x&&(v>=95)!==(a[i-4]>=95))edge++;
        run=v>=95?run+1:0;
        if(run===32)long+=32;else if(run>32)long++;
      }
    }
    const canvas=document.createElement('canvas');canvas.width=1080;canvas.height=560;
    document.body.replaceChildren(canvas);document.body.style.margin=0;
    const ctx=canvas.getContext('2d'),mid=project(148,15),s=640;
    ctx.fillStyle='#4186aa';ctx.fillRect(0,0,1080,560);
    ctx.translate(540-mid.x*s,280-mid.y*s);ctx.scale(s,s);
    for(let i=0;i<2;i++){
      ctx.fillStyle='#6a8869';ctx.fill(land,'evenodd');
      ctx.drawImage(img,-Math.PI,f.top,2*Math.PI,f.bottom-f.top);
      ctx.translate(2*Math.PI,0);
    }
    const pct=x=>+(100*x/count).toFixed(2);
    return {seed,hours,elapsed:Math.round(elapsed),mean:pct(sum/255),clear:pct(clear),thin:pct(thin),thick:pct(thick),edge:pct(edge),long:pct(long)};
  },{seed:+(process.env.SEED||117),hours:+(process.env.HOURS||24)});
  console.log(result);
  if(process.env.OUT)await p.locator('canvas').screenshot({path:process.env.OUT});
}finally{await browser.close()}
