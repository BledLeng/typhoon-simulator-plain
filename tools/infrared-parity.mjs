// Compare the studio's native detector samples with actual world pixels, not
// just two calls to the same palette. Use a separate browser and no live game.
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
const {chromium}=createRequire(import.meta.url)('playwright');
const browser=await chromium.launch({channel:'chrome'});
try{
  const page=await browser.newPage();
  await page.goto(new URL('credits.html',process.argv[2]||'http://127.0.0.1:8786/').href);
  const results=await page.evaluate(async()=>{
    const {Simulation}=await import('./simulation.js');
    const {MoistAtmosphere}=await import('./cloud-field.js');
    const {CloudDetails}=await import('./cloud-detail.js');
    const {CloudArchive}=await import('./cloud-archive.js');
    const {project}=await import('./map-math.js');
    const {CpuWorldObserver}=await import('./world-cloud-reference.js');
    const {WorldCloudObserver}=await import('./world-cloud-observer.js');
    const {infraredPixels}=await import('./infrared-archive.js');
    const {ThermalView}=await import('./thermal-view.js');
    const {thermalColumns,visibleChannels}=await import('./cloud-sampling.js');
    const {SatelliteView}=await import('./satellite-view.js');
    const {encode,decode}=await import('./save-store.js');
    const {observationTimeline}=await import('./observation-time.js');
    const rows=[];
    const sim=new Simulation(117),f=new MoistAtmosphere(117,320,256),d=new CloudDetails(f);
    const storm=sim.add('disturbance',179.4,17,{wind:59,radius:740,organization:.9});
    sim.add('disturbance',-173,19,{wind:31,radius:450,organization:.7});
    const gpu=WorldCloudObserver.create(f);
    if(!gpu)throw Error('WebGL2 float targets required');
    const observers=[gpu,new CpuWorldObserver(f)];
    const archives=observers.map(()=>new CloudArchive());
    for(let n=0;n<5;n++){
      sim.advance(.5);f.setOcean(sim.ocean.snapshot(sim.hours));
      storm.eye=.82;
      f.advance(.5,sim.env,sim.systems);d.update(sim.systems,sim.env);
      for(const [index,obs] of observers.entries()){
        obs.update(f,sim.systems,d.patches);
        const archive=archives[index];
        obs.image?.('cloud').close();
        archive.record(f,d,sim.systems,sim.hours,obs);
        if(n!==4)continue;
        const frames=await decode(await encode(archive.read(f,d,storm,sim.hours,obs)));
        const recorded=archive.entries.get(storm.id).frames.at(-1).ir;
        if(!recorded.samples.every((x,i)=>x===frames.at(-1).ir.samples[i]))throw Error('Asynchronous archive mismatch');
        const timeline=observationTimeline(frames);
        if(timeline.some(x=>!x.ir))throw Error('Missing saved IR sample');
        const tile=timeline.at(-1).ir.b,center=project(storm.lon,storm.lat);
        const x=Math.round((.5+center.x/(2*Math.PI))*obs.width-tile.cx);
        const y=Math.round((center.y-f.top)/(f.bottom-f.top)*obs.height-tile.cy);
        if(x>=0&&x+tile.width<=obs.width)throw Error('Test must cross the seam');
        if(obs.gl){
          const detector=obs.image('detector'),live=new ThermalView(true),studio=new ThermalView();
          const profiles=thermalColumns(f,d,sim.systems,obs.width,obs.height);
          if(!tile.profiles?.length||profiles.length!==tile.profiles.length)throw Error('Missing inner columns');
          const input=new WeakMap([[detector,profiles]]);
          const width=640,height=384,ctx=new OffscreenCanvas(width,height).getContext('2d',{willReadFrequently:true});
          const frame=()=>ctx.getImageData(0,0,width,height).data;
          const removed={...tile,profiles:undefined};
          const extent=[tile.cx-24,tile.cy-14,48,28];
          for(const layer of ['ir-ott','ir-rbtop','ir-bw']){
            const box=()=>[x+extent[0],y+extent[1],48,28];
            live.draw(ctx,layer,detector,detector,1,box,width,height,1,input);
            const map=frame();
            studio.draw(ctx,layer,tile,tile,1,()=>extent,width,height);
            const plate=frame();
            let diff=0,large=0;
            for(let i=0;i<map.length;i++){
              const d=Math.abs(map[i]-plate[i]);diff+=d;if(d>10)large++;
            }
            if(diff/map.length>.13||large>map.length*.00065)
              throw Error('Projected '+layer+' mismatch '+diff/map.length+' '+large);
            // A legacy save without the new columns can share a timeline
            // with newer observations; the endpoint must be reproducible.
            for(const t of [0,.25,.5,.75,1])studio.draw(ctx,layer,removed,tile,t,()=>extent,width,height);
            if(!frame().every((v,i)=>v===plate[i]))throw Error('Mixed archive endpoint changed');
            rows.push({engine:'projected',layer,pixels:map.length/4,large,mean:diff/map.length,max:null});
          }
          live.dispose();studio.dispose();detector.close();
          if(!recorded.light.every((v,i)=>v===tile.light[i]))throw Error('Async visible archive mismatch');
          const water=obs.image('cloud'),air=visibleChannels(f,d,sim.systems,obs.windData);
          const sky=new SatelliteView(f.seed),local=new SatelliteView(f.seed,true);
          const k=width*tile.sx/50;
          const left=center.x-width/2/k,top=center.y-height/2/k;
          const box={a:{x:(-Math.PI-left)*k,y:(f.top-top)*k},b:{x:(Math.PI-left)*k,y:(f.bottom-top)*k}};
          const render=(view,picture,channels)=>{
            ctx.fillStyle='#12334a';ctx.fillRect(0,0,width,height);
            view.draw(ctx,{previous:picture,current:picture,prior:channels,channels,alpha:1,layer:'cloud'},box,width,height,1);
            return frame();
          };
          const reference=render(sky,water,air),product=render(local,tile,tile.aux);
          let diff=0,large=0,peak=0;
          for(let i=0;i<reference.length;i++){
            const e=Math.abs(reference[i]-product[i]);diff+=e;
            if(e>6)large++;
            peak=Math.max(peak,e);
          }
          rows.push({engine:'optical',layer:'cloud',pixels:product.length/4,large,mean:diff/product.length,max:peak});
          water.close();sky.dispose();local.dispose();
        }
        for(const layer of ['ir-ott','ir-rbtop']){
          let raw;
          if(obs.gl){
            const c=new OffscreenCanvas(obs.width,obs.height).getContext('2d');
            const bitmap=obs.image(layer);c.drawImage(bitmap,0,0);bitmap.close();
            raw=c.getImageData(0,0,obs.width,obs.height).data;
          }else raw=obs.pixels(layer);
          const pixels=infraredPixels(tile,layer);
          let max=0,sum=0;
          for(let j=0,k=0;j<tile.height;j++)for(let i=0;i<tile.width;i++){
            const offset=4*((y+j)*obs.width+((x+i+obs.width)%obs.width));
            for(let c=0;c<4;c++){
              const diff=Math.abs(raw[offset+c]-pixels[k++]);
              max=Math.max(max,diff);sum+=diff;
            }
          }
          rows.push({engine:obs.gl?'gpu':'cpu',layer,pixels:pixels.length/4,max,mean:sum/pixels.length});
        }
      }
    }
    return rows;
  });
  console.table(results);
  for(const r of results){
    if(r.engine==='optical'){
      assert.ok(r.mean<1&&r.large<r.pixels*.005);
      continue;
    }
    assert.ok(r.max<=(r.engine==='gpu'?3:0));
    assert.ok(r.mean<.1);
  }
}finally{await browser.close()}
