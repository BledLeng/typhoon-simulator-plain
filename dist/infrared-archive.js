import {displayTable,infraredIndex} from './cloud-products.js?v=cold-towers-52';
import {enhancementTexture} from './satellite-scales.js?v=ott-magenta-48';
import {ThermalView} from './thermal-view.js';

// Same pixel centres as the complete Mercator observation. Leave a bilinear
// guard on all sides, including across ±180°. No storm-centred resimulation.
export function observeIR(observer,field,center,span,queue,profiles){
  const {width:w,height:h}=observer;
  const sx=w/(2*Math.PI),sy=h/(field.bottom-field.top);
  const cx=center.x*sx+w/2,cy=(center.y-field.top)*sy;
  const half=span*1.6/1.85/2; // largest legal .tmod extent
  const guard=observer.gl?8:2; // allow parcel advection and off-screen shadow casters
  const x=Math.floor(cx-half*sx)-guard,y=Math.max(0,Math.floor(cy-.75*half*sy)-guard);
  const width=Math.ceil(cx+half*sx)+guard-x,height=Math.min(h,Math.ceil(cy+.75*half*sy)+guard)-y;
  const samples=new Uint16Array(width*height);
  const tile={samples,width,height,sx,sy,cx:cx-x,cy:cy-y,encoding:observer.gl?'tb':'radiance'};
  if(profiles?.scene)tile.scene={...profiles.scene,origin:[x/sx-Math.PI,field.top+y/sy]};
  if(profiles?.length){
    tile.profiles=[];
    for(const p of profiles){
      const u=p.x+Math.round((cx-p.x)/w)*w-x,v=p.y-y;
      if(u < -64/p.dx||u>width+64/p.dx||v < -64/p.dy||v>height+64/p.dy)continue;
      tile.profiles.push({...p,x:u,y:v});
    }
  }
  if(!observer.gl){
    const v=observer.view;
    for(let j=0,k=0;j<height;j++){
      const trop=17-6*Math.abs(Math.sin(v.lat[y+j]*Math.PI/180));
      for(let i=0;i<width;i++)samples[k++]=infraredIndex(v,(y+j)*w+((x+i)%w+w)%w,trop);
    }
    return tile;
  }
  // Read only the storm's footprint, once for all IR products. The map has
  // already transferred its bitmap; its temporal textures remain read-only.
  const g=observer.gl,pass=observer.displayPass(),bottom=h-y-height;
  const light=tile.light=new Uint8Array(samples.length*2);
  g.uniform1i(pass.product,6);
  const buffer=queue?g.createBuffer():null;
  if(buffer){
    g.bindBuffer(g.PIXEL_PACK_BUFFER,buffer);
    g.bufferData(g.PIXEL_PACK_BUFFER,samples.length*4,g.STREAM_READ);
    queue.push(()=>{
      g.bindBuffer(g.PIXEL_PACK_BUFFER,buffer);
      try{
        const bytes=new Uint8Array(samples.length*4);
        g.getBufferSubData(g.PIXEL_PACK_BUFFER,0,bytes);
        unpack(bytes,width,height,samples,light,width,0);
      }finally{
        g.bindBuffer(g.PIXEL_PACK_BUFFER,null);
        g.deleteBuffer(buffer);
      }
    });
  }
  g.enable(g.SCISSOR_TEST);
  try{
    for(let start=0;start<width;){
      const left=((x+start)%w+w)%w,n=Math.min(w-left,width-start);
      g.scissor(left,bottom,n,height);
      observer.draw();
      if(buffer){
        g.pixelStorei(g.PACK_ROW_LENGTH,width);
        g.readPixels(left,bottom,n,height,g.RGBA,g.UNSIGNED_BYTE,start*4);
      }else{
        const bytes=new Uint8Array(n*height*4);
        g.readPixels(left,bottom,n,height,g.RGBA,g.UNSIGNED_BYTE,bytes);
        unpack(bytes,n,height,samples,light,width,start);
      }
      start+=n;
    }
  }finally{
    if(buffer){g.pixelStorei(g.PACK_ROW_LENGTH,0);g.bindBuffer(g.PIXEL_PACK_BUFFER,null)}
    g.disable(g.SCISSOR_TEST);
  }
  return tile;
}

function unpack(bytes,n,height,samples,light,width,start){
  for(let j=height-1,k=0;j>=0;j--){
    for(let i=0,i0=j*width+start;i<n;i++,k+=4){
      samples[i0+i]=bytes[k]*256+bytes[k+1];
      light[2*(i0+i)]=bytes[k+2];light[2*(i0+i)+1]=bytes[k+3];
    }
  }
}

const palettes=new Map();
export function temperatureTable(layer){
  if(palettes.has(layer))return palettes.get(layer);
  // Reproduce the observer's LINEAR 1024-texel palette, including steep
  // class boundaries. Do not interpolate after changing temperature units.
  const rgba=enhancementTexture(layer),table=new Uint8ClampedArray(65536*4);
  for(let i=0;i<65536;i++){
    const p=i*1023/65535,j=Math.min(1022,Math.floor(p)),t=p-j;
    for(let k=0;k<4;k++)table[4*i+k]=rgba[4*j+k]*(1-t)+rgba[4*j+k+4]*t;
  }
  palettes.set(layer,table);
  return table;
}

export function infraredPixels(tile,layer){
  const colors=tile.encoding==='tb'?temperatureTable(layer):displayTable(layer);
  const lut=new Uint32Array(colors.buffer),out=new Uint32Array(tile.samples.length);
  for(let i=0;i<out.length;i++)out[i]=lut[tile.samples[i]];
  return new Uint8ClampedArray(out.buffer);
}

// Cache only the two bracketing exposures. Pan each with its own fractional
// centre before fading between them, just as the live opaque IR map does.
export class InfraredPlates{
  images=new Map();
  dispose(){this.view?.dispose();this.view=null;this.images.clear()}
  draw(ctx,{a,b,t},layer,span){
    if(!this.noGPU&&(a??b).encoding==='tb'&&(b??a).encoding==='tb'){
      try{
        const view=this.view??=new ThermalView();
        const rect=tile=>{
          const w=span*tile.sx,h=.75*span*tile.sy;
          return [tile.cx-w/2,tile.cy-h/2,w,h];
        };
        view.draw(ctx,layer,a??b,b??a,t,rect,1800,1350);
        return;
      }catch(e){
        console.warn('Thermal plate fallback:',String(e));this.dispose();this.noGPU=true;
      }
    }
    if(this.layer!==layer){this.images.clear();this.layer=layer}
    const paint=tile=>{
      let image=this.images.get(tile);
      if(!image){
        image=document.createElement('canvas');
        image.width=tile.width;image.height=tile.height;
        image.getContext('2d').putImageData(new ImageData(infraredPixels(tile,layer),tile.width,tile.height),0,0);
        if(this.images.size>=2)this.images.delete(this.images.keys().next().value);
        this.images.set(tile,image);
      }
      const w=span*tile.sx,h=.75*span*tile.sy;
      ctx.drawImage(image,tile.cx-w/2,tile.cy-h/2,w,h,0,0,1800,1350);
    };
    if(t<1)paint(a);
    if(t>0){ctx.globalAlpha=t;paint(b);ctx.globalAlpha=1}
  }
}
