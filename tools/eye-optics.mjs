// Exercise the same two passes as the map, without opening a game or a save.
// An empty sky isolates angular scattering, then a uniform marine water path
// checks that subgrid structure evolves with simulated time, not draw calls.
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
const {chromium}=createRequire(import.meta.url)('playwright');
const browser=await chromium.launch({channel:'chrome'});
try{
  const page=await browser.newPage({serviceWorkers:'block'});
  await page.goto(new URL('credits.html',process.argv[2]||'http://127.0.0.1:8786/').href);
  const rows=await page.evaluate(async()=>{
    const {SatelliteView}=await import('./satellite-view.js');
    const {project}=await import('./map-math.js');
    const north=project(0,85).y,side=501,mid=250,seed=215;
    const v=new SatelliteView(seed),rows=[];
    const ctx=new OffscreenCanvas(side,side).getContext('2d',{willReadFrequently:true});
    for(const lat of [-17,17]){
      const km=6371*Math.cos(lat*Math.PI/180),pt=project(151,lat);
      const m={...pt,km,rm:93,wind:Math.sign(lat)*485,eye:.83,weight:1,id:1,
        px:80,py:240,dx:6/km,dy:6/km,jet:[0,0,810,40]};
      for(const wet of [false,true]){
        const pixels=new Uint8ClampedArray(320*320*4);
        if(wet)for(let i=320*160*4+1;i<pixels.length;i+=4)pixels[i]=132;
        const pic=new OffscreenCanvas(320,160);
        pic.getContext('2d').clearRect(0,0,320,160);
        const c={height:160,width:320,seed,hour:20,season:240,meshes:[m],pixels};
        const render=(span,hour)=>{
          c.hour=hour;
          const k=side*km/span,x=side/2+(-Math.PI-m.x)*k,y=side/2+(north-m.y)*k;
          const box={a:{x,y},b:{x:x+2*Math.PI*k,y:y-2*north*k}};
          ctx.fillStyle='#12334a';ctx.fillRect(0,0,side,side);
          v.draw(ctx,{previous:pic,current:pic,prior:c,channels:c,alpha:1,layer:'cloud'},box,side,side,1);
          if(v.g.getError()!==v.g.NO_ERROR)throw Error('WebGL error');
          const data=ctx.getImageData(mid-32,mid-32,65,65).data;
          return data.filter((_,i)=>i%4===1);
        };
        for(const span of [70,230,980,3300]){
          const a=render(span,20),still=render(span,20),moved=render(span,20.1);
          const i=32*66,ring=[a[i-65],a[i-1],a[i],a[i+1],a[i+65]];
          rows.push({lat,wet,span,center:a[i],after:moved[i],range:Math.max(...ring)-Math.min(...ring),
            stable:a.every((x,k)=>x===still[k]),
            motion:a.reduce((sum,x,k)=>sum+Math.abs(moved[k]-x),0)/a.length});
        }
      }
    }
    v.dispose();
    return rows;
  });
  console.table(rows);
  for(const r of rows){
    assert.ok(r.stable,'paused clouds changed between draws');
    assert.ok(r.center>55,'test did not exercise the optical pass');
    if(!r.wet)assert.ok(r.range<14,'a clear eye has a centre singularity: '+JSON.stringify(r));
    if(r.wet&&r.span===70){
      assert.ok(r.motion>2,'low clouds failed to move');
      assert.ok(Math.abs(r.center-r.after)>2,'the central texel is pinned');
    }
  }
}finally{await browser.close()}
