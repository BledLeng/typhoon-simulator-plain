// Cache static coastline geometry with a guard band. Panning/following moves
// the same native-resolution raster; zoom, resize or new geometry rebuild it.
// Grid labels are deliberately NOT cached here: they stay viewport-anchored.
export class TerrainRaster {
  constructor(outlineOnly = false) {
    this.outlineOnly = outlineOnly;
    this.canvas = document.createElement('canvas');
    this.context = this.canvas.getContext('2d', { alpha: outlineOnly });
    this.builds = 0;
  }
  draw(target, camera, width, height, ratio, land, coast, palette,snow=null,zooming=false) {
    const pad = 128, anchor = this.anchor;
    // During a zoom the visible window is a crop in the last raster's
    // coordinates. Rebuild only when that crop crosses the guard band.
    let k = anchor ? anchor.scale / camera.scale : 1;
    let dx = anchor ? (anchor.x - camera.x) * anchor.scale : Infinity;
    let dy = anchor ? (anchor.y - camera.y) * anchor.scale : Infinity;
    const key = `${width}:${height}:${ratio}:${palette.sea}:${palette.land}:${palette.coast}:${palette.underCoast}`;
    if (this.key !== key || this.land !== land || this.coast !== coast || (!zooming && k!==1) ||
        k<.72 || Math.abs(dx)+(k-1)*width/2>pad || Math.abs(dy)+(k-1)*height/2>pad) {
      const w = width + pad * 2, h = height + pad * 2, ctx = this.context;
      const pixelsW = Math.ceil(w * ratio), pixelsH = Math.ceil(h * ratio);
      if (this.canvas.width !== pixelsW || this.canvas.height !== pixelsH) {
        this.canvas.width = pixelsW; this.canvas.height = pixelsH;
      }
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      if (this.outlineOnly) ctx.clearRect(0, 0, w, h);
      else { ctx.fillStyle = palette.sea; ctx.fillRect(0, 0, w, h); }
      if (land) {
        ctx.save(); ctx.translate(w / 2 - camera.x * camera.scale, h / 2 - camera.y * camera.scale);
        ctx.scale(camera.scale, camera.scale);
        const circumference = Math.PI * 2;
        const first = Math.floor((camera.x - w / 2 / camera.scale + Math.PI) / circumference);
        const last = Math.floor((camera.x + w / 2 / camera.scale + Math.PI) / circumference);
        ctx.fillStyle = palette.land; ctx.strokeStyle = palette.coast;
        ctx.lineWidth = .7 / camera.scale; ctx.lineJoin = 'round';
        for (let world = first; world <= last; world++) {
          ctx.save(); ctx.translate(world * circumference, 0);
          if (!this.outlineOnly && palette.relief && this.relief) {
            const side = circumference;
            ctx.drawImage(this.relief.ocean, -Math.PI, -Math.PI, side+.5/camera.scale, side);
            if(palette.oceanTint){
              ctx.fillStyle=palette.oceanTint;
              ctx.fillRect(-Math.PI,-Math.PI,side,side);
            }
            ctx.save();
            ctx.clip(land,'evenodd');
            ctx.drawImage(this.relief.land, -Math.PI, -Math.PI, side+.5/camera.scale, side);
            ctx.restore();
          } else if (!this.outlineOnly) ctx.fill(land, 'evenodd');
          if (coast) {
            if (palette.underCoast) {
              ctx.strokeStyle = palette.underCoast; ctx.lineWidth = 1.35 / camera.scale; ctx.stroke(coast);
              ctx.strokeStyle = palette.coast; ctx.lineWidth = .75 / camera.scale;
            }
            ctx.stroke(coast);
          }
          ctx.restore();
        }
        ctx.restore();
      }
      this.key = key; this.land = land; this.coast = coast;
      this.anchor = { ...camera }; this.builds++; dx = dy = 0;k=1;
    }
    // Explicit source crop avoids a full oversized-canvas transfer and ensures
    // all viewport pixels are covered at the guard-band boundary.
    const sx=(pad-dx+(1-k)*width/2)*ratio,sy=(pad-dy+(1-k)*height/2)*ratio;
    target.drawImage(this.canvas,sx,sy,width*ratio*k,height*ratio*k,0,0,width,height);
    if(!snow)return;
    // Snow stops at the vector coast. Keep the underlying terrain cache
    // intact when only the snow mass changes.
    const cover = this.cover ||= document.createElement('canvas');
    if(this.coverAnchor!==this.anchor || this.snow!==snow || this.version!==snow.version){
      if(cover.width!==this.canvas.width||cover.height!==this.canvas.height){
        cover.width=this.canvas.width;cover.height=this.canvas.height;
      }
      const c=cover.getContext('2d'), scale=this.anchor.scale;
      c.resetTransform();c.clearRect(0,0,cover.width,cover.height);
      c.setTransform(scale*ratio,0,0,scale*ratio,
        ratio*(pad+width/2-this.anchor.x*scale),ratio*(pad+height/2-this.anchor.y*scale));
      const half=(width/2+pad)/scale,world=2*Math.PI;
      const edge=Math.asinh(Math.tan(85*Math.PI/180));
      const first=Math.floor((this.anchor.x-half+Math.PI)/world);
      const last=Math.floor((this.anchor.x+half+Math.PI)/world);
      for(let i=first;i<=last;i++){
        c.save();c.translate(i*world,0);
        if(snow.ocean){
          c.drawImage(snow.ocean,-Math.PI,-edge,world,2*edge);
          c.globalCompositeOperation='destination-out';
          c.fill(land,'evenodd');
          c.globalCompositeOperation='source-over';
        }
        c.clip(land,'evenodd');
        c.drawImage(snow,-Math.PI,-edge,world,2*edge);c.restore();
      }
      this.coverAnchor=this.anchor;this.snow=snow;this.version=snow.version;
    }
    target.drawImage(cover,sx,sy,width*ratio*k,height*ratio*k,0,0,width,height);
  }
}
