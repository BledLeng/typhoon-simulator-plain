import {sampleWind, windPixels} from './wind-field.js';

// Only paint small feathered high-resolution patches where a moving mesh
// actually exists. No repeated per-pixel sampling of the viewport.
export function drawWindNests(ctx,map,worlds){
  if(!map?.nests.length)return;
  for(const nest of map.nests){
    if(!nest.raster){
      const c=nest.raster=document.createElement('canvas');
      c.width=nest.width;c.height=nest.height;
      c.getContext('2d').putImageData(new ImageData(windPixels(nest),c.width,c.height),0,0);
    }
    const [cx,cy,sx,sy]=nest.box;
    for(const {a,b} of worlds){
      const w=b.x-a.x,h=b.y-a.y,u=cx-Math.floor(cx);
      const x=a.x+(u-sx*.5)*w,y=a.y+(cy-sy*.5)*h;
      ctx.drawImage(nest.raster,x,y,w*sx,h*sy);
      if(u+sx*.5>1)ctx.drawImage(nest.raster,x-w,y,w*sx,h*sy);
      if(u-sx*.5<0)ctx.drawImage(nest.raster,x+w,y,w*sx,h*sy);
    }
  }
}

// Particles live in an independent transparent layer. Their rate is visual,
// not an input to the simulation clock. A paused map uses still streaks.
export class WindTrails {
  constructor(canvas){
    this.canvas=canvas;
    this.g=canvas.getContext('2d');
    this.last=0;
    this.uv=[0,0];
    this.seed=193;
  }
  random(){
    this.seed=(Math.imul(this.seed,1664525)+1013904223)>>>0;
    return this.seed/4294967296;
  }
  reset(p,w,h){
    p.x=this.random()*w;p.y=this.random()*h;
    p.age=this.random()*1.2;p.life=1.45+this.random()*1.3;
  }
  draw(now,map,camera,w,h,running){
    const c=this.canvas,g=this.g;
    if(!map||!w||!h){
      if(!c.hidden){c.hidden=true;c.width=c.height=1;this.key='';this.field=null;this.dots=null}
      return;
    }
    const key=[w,h,camera.x,camera.y,camera.scale,devicePixelRatio].join('/');
    const changed=key!==this.key;
    const coarse=matchMedia('(pointer:coarse)').matches;
    const d=Math.min(devicePixelRatio,coarse?1.5:2,Math.sqrt(2400000/(w*h)));
    if(!changed&&running&&now-this.last<(coarse?31:19))return;
    if(!changed&&!running&&this.field===map&&!this.moving)return;
    c.hidden=false;
    const count=Math.min(coarse?800:2400,Math.ceil(w*h/(coarse?640:760)));
    if(c.width!==Math.ceil(w*d)||c.height!==Math.ceil(h*d)){
      c.width=Math.ceil(w*d);c.height=Math.ceil(h*d);
      g.setTransform(d,0,0,d,0,0);
      this.dots=Array.from({length:count},()=>({}));
    }
    const fresh=changed||!running||!this.moving||now-this.last>220;
    const dt=fresh ? .053 : Math.min(.065,(now-this.last)*.001);
    if(fresh){
      g.clearRect(0,0,w,h);
      for(const p of this.dots)this.reset(p,w,h);
    }else{
      g.globalCompositeOperation='destination-out';
      g.fillStyle='rgba(0,0,0,'+(1-Math.exp(-dt*7))+')';
      g.fillRect(0,0,w,h);
    }
    g.globalCompositeOperation='source-over';
    g.lineCap='round';g.lineWidth=coarse?1.14:1.05;
    const rad=1/camera.scale,step=rad/(2*Math.PI),dy=rad/map.span;
    const u0=.5+(camera.x-w*.5*rad)/(2*Math.PI),v0=(camera.y-h*.5*rad-map.top)/map.span;
    for(let k=0;k<3;k++){
      g.strokeStyle='rgba(255,255,255,'+(.32+.18*k)+')';
      g.beginPath();
      for(let i=k;i<this.dots.length;i+=3){
        const p=this.dots[i];
        if(p.x<0||p.x>w||p.y<0||p.y>h||p.age>=p.life)this.reset(p,w,h);
        const u=u0+p.x*step,v=v0+p.y*dy;
        const speed=sampleWind(map,u,v,this.uv);
        const mag=Math.sqrt(speed[0]*speed[0]+speed[1]*speed[1]);
        if(mag<.55||v<0||v>1){p.age=p.life;continue}
        // Equirectangular distances stretch towards high latitudes on the
        // conformal Mercator. Compress just the display speed in high winds.
        const stretch=Math.min(1.8,Math.cosh(v*map.span+map.top));
        const scale=(fresh ? .122 : dt)*17*stretch/Math.sqrt(mag+3);
        const mid=sampleWind(map,u+step*speed[0]*scale*.5,v-dy*speed[1]*scale*.5,this.uv);
        g.moveTo(p.x,p.y);
        p.x+=mid[0]*scale;p.y-=mid[1]*scale;p.age+=dt;
        g.lineTo(p.x,p.y);
      }
      g.stroke();
    }
    this.moving=running;this.key=key;this.field=map;this.last=now;
  }
}
