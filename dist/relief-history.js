// A replay key is not a plate. Keep the actual visible exposure, the
// moving cloud columns and the 64² eye profile; omit radiometry and the
// other storms' soundings. Keep all UV origins in the original projection.
function bin(data,w,h,c,factor){
  const width=Math.ceil(w/factor),height=Math.ceil(h/factor);
  const dst=new Uint8Array(width*height*c);
  for(let y=0,k=0;y<height;y++)for(let x=0;x<width;x++){
    const first=(y*factor*w+x*factor)*c;
    for(let b=0;b<c;b++){
      let v=0;
      for(let j=0;j<factor;j++)for(let i=0;i<factor;i++)
        v+=data[first+b+(Math.min(j,h-1-y*factor)*w+Math.min(i,w-1-x*factor))*c];
      dst[k++]=Math.round(v/(factor*factor));
    }
  }
  return dst;
}
export function replayKey(f){
  const {sky,mesh,ir,...out}=f;
  const n=Math.sqrt(sky.length/8);
  out.sky=n>=72?bin(sky,n,n,8,2):sky;
  const m=mesh&&Math.sqrt(mesh.data.length/4);
  if(mesh)out.mesh=m>=160?{...mesh,data:bin(mesh.data,m,m,4,2)}:mesh;
  const profile=ir?.aux?.meshes?.find(m=>m.id===f.storm.id)??ir?.profiles?.find(m=>m.id===f.storm.id);
  // The save encoder writes typed arrays by value. Don't put a second
  // copy of the same eye profile at the top level of a GPU replay key.
  if(profile?.inner&&!(ir.light&&ir.aux?.meshes?.includes(profile))){
    out.inner=profile.inner;out.rmw=profile.rm;
  }
  if(ir?.light&&ir.aux){
    const {width:w,height:h,aux}=ir;
    const factor=Math.max(1,Math.ceil(Math.max(w,h)/176));
    const [lon,lat,x,y]=aux.origin,[sx,sy,u,v]=aux.sample;
    const light=factor===1?ir.light:bin(ir.light,w,h,2,factor);
    // Keep the coarse field unfiltered and bin each 160x160 nest in
    // isolation. Mixing the final row of one field with the next is visible.
    const {pixels,width,height,meshes}=aux;
    const cut=width*height*4;
    const head=pixels.slice(0,cut);
    const tiles=meshes.map((m,i)=>{
      const tile=new Uint8Array(160*160*4);
      for(let j=0;j<160;j++){
        const start=cut+(j*width+i*160)*4;
        tile.set(pixels.subarray(start,start+640),j*640);
      }
      return bin(tile,160,160,4,2);
    });
    out.ir={width:Math.ceil(w/factor),height:Math.ceil(h/factor),light,
      aux:{...aux,pixels:head,tiles,origin:[lon,lat,x/factor,y/factor],sample:[sx/factor,sy/factor,u,v]}};
  }
  out.compact=true;
  return out;
}

// Restore at most a pair at a time; never expand an entire season in RAM.
export function expandReplay(key){
  if(!key.compact)return key;
  const {ir,sky,mesh}=key;
  const out={...key};
  if(sky.length===36*36*8)out.sky=expand(sky,36,8);
  if(mesh?.data.length===80*80*4)out.mesh={...mesh,data:expand(mesh.data,80,4)};
  if(ir?.aux?.tiles){
    const {tiles,width,height,rows,...rest}=ir.aux;
    const eye=rest.meshes?.find(m=>m.id===key.storm.id);
    if(eye?.inner){out.inner=eye.inner;out.rmw=eye.rm}
    const pixels=new Uint8Array(width*rows*4);
    pixels.set(rest.pixels);
    tiles.forEach((tile,i)=>expand(tile,80,4,pixels,width,(height*width+i*160)*4));
    out.ir={...ir,aux:{...rest,width,height,rows,pixels}};
  }
  return out;
}
function expand(data,n,c,out=new Uint8Array(n*n*4*c),stride=n*2,offset=0){
  for(let y=0;y<2*n;y++){
    const y0=Math.max(0,(y-1)>>1),y1=Math.min(n-1,(y+1)>>1);
    const v=y%2?.25:.75;
    for(let x=0,k=offset+y*stride*c;x<2*n;x++){
      const x0=Math.max(0,(x-1)>>1),x1=Math.min(n-1,(x+1)>>1);
      const u=x%2?.25:.75;
      const a=(y0*n+x0)*c,b=(y0*n+x1)*c,d=(y1-y0)*n*c;
      for(let i=0;i<c;i++)out[k++]=Math.round((1-v)*((1-u)*data[a+i]+u*data[b+i])+v*((1-u)*data[a+d+i]+u*data[b+d+i]));
    }
  }
  return out;
}

export function replayFrames(entry){
  return entry?.inserts?.length?[...entry.frames,...entry.inserts].sort((a,b)=>a.hour-b.hour):entry?.frames.slice()||[];
}
