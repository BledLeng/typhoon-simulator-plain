import { CloudCompositor } from './cloud-compositor.js?v=global-39';
import { SatelliteView } from './satellite-view.js';
import { ThermalView } from './thermal-view.js';
import { temperatureTable } from './infrared-archive.js';

function surface(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}

// Used only if the main thread loses WebGL after receiving packed bytes.
function fallbackImage(source,layer){
  const c=surface(source.width,source.height),ctx=c.getContext('2d');
  ctx.drawImage(source,0,0);
  const img=ctx.getImageData(0,0,c.width,c.height),p=img.data;
  const lut=new Uint32Array(temperatureTable(layer).buffer),out=new Uint32Array(p.buffer);
  for(let i=0,k=0;i<out.length;i++,k+=4)out[i]=lut[p[k]*256+p[k+1]];
  ctx.putImageData(img,0,0);return c;
}

// Both inputs have the same dimensions. Interpolate premultiplied colors;
// source-over would thin the cloud halfway through a transition.
function mix(out, a, b, t) {
  const ctx = out.getContext('2d');
  ctx.globalCompositeOperation = 'copy'; ctx.globalAlpha = 1 - t;
  ctx.drawImage(a, 0, 0);
  ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = t;
  ctx.drawImage(b, 0, 0);
  ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1;
}

export class CloudPresentation {
  constructor() {
    this.fromView = new CloudCompositor(); this.toView = new CloudCompositor();
    this.serial = 0; this.frameId = 0; this.alpha = 1; this.lastPaint = -Infinity;
  }
  // Keep one early arrival so irregular half-hour solves cannot restart an
  // unfinished blend. Never queue an edit, a pause or a different product.
  accept(frame, now, paused=false, rate=1) {
    const hour=frame.fieldHours??frame.hours;
    const step=!paused && frame.layer!=='snow' &&
      frame.layer===this.layer && hour>this.receivedHour && hour-this.receivedHour<.501 &&
      now-this.receivedAt<1400 && rate===this.rate;
    this.receivedHour=hour;
    const interval=now-this.receivedAt;
    this.receivedAt=now;this.rate=rate;
    if(!step){
      this.queued?.bitmap?.close?.();this.queued=null;
      this.period=0;
      this.install(frame,now,0);
      this.paint(now,true);return;
    }
    // Lock cadence to the solver, not the duration of the last individual
    // job. A small phase reserve absorbs scheduling and environment updates.
    const nominal=500/Math.max(1,rate);
    const prior=this.period||Math.max(nominal,Math.min(interval,nominal*3));
    this.period=Math.max(nominal,prior+.16*(Math.min(interval,prior*2)-prior));
    if(this.queued)this.advance(this.nextStart);
    const slack=Math.min(52,this.period*.48);
    const end=this.started+this.duration;
    this.nextStart=Math.max(now,Math.min(now+slack*1.45,end));
    this.nextDuration=this.period+.38*(slack-(this.nextStart-now));
    this.queued=frame;this.active=true;
  }
  advance(now){
    if(this.queued && now>=this.nextStart){
      this.install(this.queued,this.nextStart,this.nextDuration);this.queued=null;
    }
  }
  finish(now){
    if(!this.active)return false;
    if(this.queued)this.advance(this.nextStart);
    this.duration=0;return this.paint(now,true);
  }
  install(frame,now,duration) {
    // Workers only publish whole-world frames. Keep the transferred bitmap
    // as the source instead of decoding it onto another full-world canvas.
    let image = frame.bitmap;
    if (!image) {
      image = surface(frame.width,frame.height);
      image.getContext('2d').putImageData(new ImageData(
        new Uint8ClampedArray(frame.buffer),frame.width,frame.height),0,0);
    }
    const a = this.previous, b = this.current;
    const transition = b && !!frame.detector===this.detector && frame.layer!=='snow' && frame.layer === this.layer &&
      image.width === b.width && image.height === b.height;
    this.fromStorms=transition?this.storms:null;
    this.storms=frame.storms;
    this.fromHour=transition?this.hour:frame.fieldHours;
    this.hour=frame.fieldHours;
    this.detector=!!frame.detector;
    if(this.detector)(this.thermalData??=new WeakMap()).set(image,frame.profiles);
    this.prior=transition&&this.channels?this.channels:frame.channels;
    this.channels=frame.channels;
    let from = image, fromId = this.frameId+1;
    if (transition) {
      if (this.alpha >= 1 || a === b || this.detector || (this.channels&&this.detail)) {
        from = b; fromId = this.frameId; [this.fromView,this.toView] = [this.toView,this.fromView];
      } else if (this.alpha <= 0) {
        from = a; fromId = this.fromId;
      } else {
        // Interrupted transitions must also remain continuous if the camera moves.
        // Bake an endpoint in world space just once, not at every display tick.
        from = this.spare;
        if (!from || from === a || from.width !== b.width || from.height !== b.height)
          from = surface(b.width,b.height);
        mix(from,a,b,this.alpha); fromId = -this.frameId;
      }
    }
    this.exposures=transition&&from===b&&this.hour-this.fromHour===.5?frame.exposures:null;
    this.spare = a && !a.close && a !== from && a.width === image.width && a.height === image.height ? a : null;
    if (a !== from) a?.close?.();
    if (b !== a && b !== from) b?.close?.();
    this.frameId++; this.fromId = fromId;
    this.previous = from; this.current = image; this.layer = frame.layer;
    this.duration = transition ? duration : 0;
    this.started = now;
  }
  paint(now, force = false) {
    // Called once by the map's animation frame. A slower model clock changes
    // displacement per refresh, never the number of refreshes shown.
    if (!this.current || (!force && (!this.active || now<=this.lastPaint))) return false;
    if (!force && this.minFrameMs && now-this.lastPaint<this.minFrameMs &&
        now<this.started+this.duration && (!this.queued || now<this.nextStart)) return false;
    if(this.queued)this.advance(now);
    this.lastPaint = now;
    this.alpha = this.duration ? Math.min(1, Math.max(0,(now-this.started)/this.duration)) : 1;
    this.active = this.alpha < 1||!!this.queued; this.serial++; return true;
  }
  draw(ctx, bounds, width, height) {
    const dpr = Math.min(this.displayDpr??2,Math.max(1,ctx.canvas.width/width));
    if(this.detector&&bounds.length&&!this.noThermal){
      try{
        const thermal=this.thermal??=new ThermalView(true);
        const {a,b}=bounds[0],sx=this.current.width/(b.x-a.x),sy=this.current.height/(b.y-a.y);
        const rect=()=>[-a.x*sx,-a.y*sy,width*sx,height*sy];
        thermal.draw(ctx,this.layer,this.previous,this.current,this.alpha,rect,width,height,dpr,this.thermalData,this.exposures);
        return;
      }catch(e){
        console.warn('Thermal map fallback:',String(e));this.thermal?.dispose();this.thermal=null;this.noThermal=true;
      }
    }
    if(this.channels&&bounds.length&&!this.disabled){
      try{
        this.detail??=new SatelliteView(this.channels.seed);
        this.detail.draw(ctx,this,bounds[0],width,height,dpr);
        return;
      }catch(e){
        console.warn('Satellite detail unavailable',String(e));
        this.detail?.dispose();this.detail=null;this.disabled=true;
      }
    }
    const view = (compositor,image,id) => {
      if(this.detector){
        const cache=this.decoded??=new WeakMap();
        if(!cache.has(image))cache.set(image,fallbackImage(image,this.layer));
        image=cache.get(image);
      }
      return compositor.resolveWorlds(bounds.map(box => [{...box,image}]),width,height,dpr,id);
    };
    const t = this.alpha;
    if (t <= 0 || t >= 1 || this.previous === this.current) {
      const image = t <= 0 ? view(this.fromView,this.previous,this.fromId) : view(this.toView,this.current,this.frameId);
      ctx.drawImage(image,0,0,width,height);
      return;
    }
    const a = view(this.fromView,this.previous,this.fromId), b = view(this.toView,this.current,this.frameId);
    if (!this.output || this.output.width !== b.width || this.output.height !== b.height)
      this.output = surface(b.width,b.height);
    mix(this.output,a,b,t); ctx.drawImage(this.output,0,0,width,height);
  }
}
