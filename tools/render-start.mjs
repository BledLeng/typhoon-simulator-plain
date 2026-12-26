// Build the Mercator texture and a transparent first frame from the same
// coastline + DEM as the atlas. No network, film stills or runtime bake.
import {readFile,writeFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
const {chromium}=createRequire(import.meta.url)('playwright');
const root=new URL('../dist/',import.meta.url);
const browser=await chromium.launch({channel:'chrome'});
try{
  const page=await browser.newPage();
  await page.route('http://globe.test/**',async route=>{
    const path=new URL(route.request().url()).pathname.slice(1);
    if(!path)return route.fulfill({contentType:'text/html',body:'<!doctype html>'});
    return route.fulfill({contentType:path.endsWith('.js')?'text/javascript':'application/octet-stream',
      body:await readFile(new URL(path,root))});
  });
  await page.goto('http://globe.test/');
  const files=await page.evaluate(async()=>{
    const [{Terrain},{reliefAtlas},{traceLandRing},{projector,viewpoint}]=await Promise.all(
      ['terrain','relief','map-math','orbit'].map(name=>import('./'+name+'.js')));
    const dem=await Terrain.load(),relief=reliefAtlas(dem);
    const path=new Path2D(),geo=await(await fetch('./data/ne_50m_land.geojson')).json();
    for(const {geometry:g} of geo.features)for(const poly of g.type==='Polygon'?[g.coordinates]:g.coordinates)
      for(const ring of poly)traceLandRing(path,new Path2D(),ring);
    const tau=2*Math.PI,n=3072,make=w=>Object.assign(document.createElement('canvas'),{width:w,height:w});
    const globe=make(n),ctx=globe.getContext('2d',{willReadFrequently:true});
    ctx.drawImage(relief.ocean,0,0,n,n);
    ctx.save();ctx.translate(n/2,n/2);ctx.scale(n/tau,n/tau);
    ctx.clip(path,'evenodd');ctx.resetTransform();ctx.drawImage(relief.land,0,0,n,n);ctx.restore();
    const image=ctx.getImageData(0,0,n,n),rgb=image.data;
    // Bake terrain only. Clouds are the paused solver's optical frame.
    const offset=[14,36,54],landTint=[.90,.89,.85];
    for(let k=0;k<rgb.length;k+=4){
      const sea=rgb[k+2]>rgb[k+1];
      for(let c=0;c<3;c++)
        rgb[k+c]=sea?Math.max(4,(rgb[k+c]-offset[c])*1.23):rgb[k+c]*landTint[c];
    }
    ctx.putImageData(image,0,0);
    const atlas=globe.toDataURL('image/webp',.94);
    const img=new Image();img.src=atlas;await img.decode();
    const sprite=make(1632);
    const render=projector(sprite,img,true);
    render(816,816,640,viewpoint.x,viewpoint.y,viewpoint.roll,0);
    return {'earth.webp':atlas,'orbit.webp':sprite.toDataURL('image/webp',.96)};
  });
  for(const [name,src] of Object.entries(files)){
    if(!src.startsWith('data:image/webp;base64,'))throw Error('WebP encoder missing');
    const bytes=Buffer.from(src.split(',')[1],'base64');
    await writeFile(new URL(name,root),bytes);console.log(name,bytes.length);
  }
}finally{await browser.close()}
