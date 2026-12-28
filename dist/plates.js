import {WorldCloudObserver} from './plate-observer.generated.js';
import {SIDE} from './cloud-archive.js';
import {InfraredPlates} from './infrared-archive.js';
import {SatelliteView} from './satellite-view.js';
import {WATER_MAP,INFRARED_MAP,SATELLITE_MAP} from './map-cartography.js';
import {OTT_MIN_C,scaleRGBA} from './satellite-scales.js?v=ott-magenta-48';
import {project,normalizeLongitude} from './map-math.js';
import {visibleOpacity} from './cloud-shadow.js?v=cloud-material-49';
import {cloudTopTemperature} from './cloud-thermodynamics.js';
import {modes} from './mods.js';
import {toKnots} from './simulation.js';

const rad=Math.PI/180;
const size=SIDE*SIDE;
const one=n=>Number(n.toFixed(1));
export const suggested=f=>({wind:one(toKnots(f.storm.wind)),pressure:one(f.storm.pressure)});
const pair=(x,y)=>[x,y].map((n,i)=>Math.abs(n).toFixed(1)+(i?n<0?'W':'E':n<0?'S':'N')).join('  ');
const centerLon=(lon,origin)=>origin+normalizeLongitude(lon-origin);

function unpack(frame){
  const {sky,mesh}=frame;
  const fieldData=new Float32Array(size*4),windData=new Float32Array(size*4);
  for(let i=0,j=0;i<sky.length;i+=8,j+=4){
    fieldData[j]=(sky[i]/64)**2;fieldData[j+1]=(sky[i+1]/64)**2;
    fieldData[j+2]=sky[i+2]/2-70;fieldData[j+3]=sky[i+3]/2-70;
    windData[j]=sky[i+4]-128;windData[j+1]=sky[i+5]-128;
    windData[j+2]=sky[i+6]/160;windData[j+3]=frame.iceChannel?(sky[i+7]/96)**2:0;
  }
  const nests=new Map();
  if(mesh){
    const n=mesh.data.length/4,water=new Float32Array(n),eyeWater=new Float32Array(n);
    const convection=new Float32Array(n),temperature=new Float32Array(n);
    for(let i=0,j=0;i<n;i++,j+=4){
      water[i]=(mesh.data[j]/64)**2;eyeWater[i]=(mesh.data[j+1]/120)**2;
      convection[i]=(mesh.data[j+2]/64)**2;temperature[i]=mesh.data[j+3]/2-70;
    }
    nests.set(frame.storm.id,{...mesh,n,width:160,height:160,water,eyeWater,convection,temperature});
  }
  return {fieldData,windData,nests};
}
// Business-style map. Geographic framing and time always belong to the
// selected observation, independent of the two optional advisory labels.
export class Plates {
  infrared=new InfraredPlates();
  constructor(frames,extent,land,coast){
    Object.assign(this,{frames,extent,land,coast});
    this.usePrevious=frames.length>1&&frames[1].hour-frames[0].hour<=1+1e-6;
    this.canvas=document.createElement('canvas');
    this.canvas.width=1800;this.canvas.height=1450;
    // Keep one instrument grid over a loop to avoid frame-to-frame sharpness
    // changes. The geographic labels and coastlines stay at full print size.
    const {span,storm,viewSpan=span}=frames[0];
    const sceneKm=viewSpan*extent/1.85*6371*Math.cos(storm.lat*rad);
    // Slightly finer instrument sampling (+12.5%), not a sharpen filter.
    const width=4*Math.round(Math.min(864,Math.max(432,sceneKm/(4.8/1.125)))/4);
    this.sampleWidth=width;
    // Do not switch instruments halfway through old or mixed save files.
    this.hasOptics=frames.every(f=>f.ir&&[f.ir.a,f.ir.b].every(t=>t?.light&&t.aux));
  }
  initRegional(){
    const width=this.sampleWidth;
    this.inited=true;
    const gpu=typeof OffscreenCanvas!=='undefined'?new OffscreenCanvas(width,width*3/4):null;
    const gl=gpu?.getContext('webgl2',{antialias:false,depth:false,stencil:false,alpha:true});
    if(gl?.getExtension('EXT_color_buffer_float'))this.gl=gl;
  }
  destroy(){this.gl?.getExtension('WEBGL_lose_context')?.loseContext();this.frames=[];this.infrared.dispose();this.visible?.dispose()}
  drawOptical(ctx,frame,left,top,span){
    if(!this.hasOptics)return false;
    try{
      this.visible??=new SatelliteView(frame.seed,true);
      // Light and shadow use a finer grid than the original scan. Otherwise
      // a small eye and its penumbra share a single sample when printed.
      this.visible.drawPlate(ctx,frame.ir,left,top,span,Math.max(900,this.sampleWidth));
      return true;
    }catch(e){
      console.warn('Visible plate fallback:',String(e));
      this.visible?.dispose();this.visible=null;this.hasOptics=false;
      return false;
    }
  }
  cloud(index,layer,box){
    if(!this.inited)this.initRegional();
    const {span,lon,lat,top,bottom,left}=box;
    const {seed}=this.frames[index],gl=this.gl;
    const view={width:SIDE,height:SIDE,n:size,dx:span/SIDE,seed,periodic:false,top,bottom,
      bounds:{west:left/rad,east:(left+span)/rad},sourceUv:[left/(2*Math.PI)+.5,top/(2*Math.PI)+.5,span/(2*Math.PI),.75*span/(2*Math.PI)],
      point(x,y){return {x:(centerLon(x,lon)*rad-left)/span*SIDE-.5,y:(project(0,y).y-top)/(bottom-top)*SIDE-.5}}};
    if(gl&&!gl.isContextLost()){
      try{
        const sky=this.sky??=new WorldCloudObserver(gl.canvas,gl,view);
        if(this.index!==index){
          sky.time=null;sky.longitudeSpan=span/rad;sky.worldKm=span*6371;
          for(const {p,u} of sky.programs){
            gl.useProgram(p);
            gl.uniform1f(u.worldTop,top);gl.uniform1f(u.worldSpan,bottom-top);
            gl.uniform2f(u.metric,sky.worldKm,(bottom-top)*6371);
          }
          // The timeline is uniformly spaced, so a thinned archive never
          // toggles this warm start for individual frames.
          const last=this.frames[index],prev=this.frames[index-1];
          const warm=prev&&this.usePrevious?prev:last;
          for(const frame of [warm,last]){
            const {fieldData,windData,nests}=unpack(frame),s=frame.storm;
            const mid=project(centerLon(s.lon,lon),s.lat);
            view.sourceUv=[.5+(left-mid.x)/frame.span,.5+(top-mid.y)/frame.span,span/frame.span,(bottom-top)/frame.span];
            Object.assign(view,{fieldData,windData,time:sky.time===null?last.hour-.5:last.hour});
            sky.update(view,[s],nests);
          }
          this.index=index;
        }
        return sky.image(layer);
      }catch(e){console.warn('Plate GPU unavailable; using column renderer',e);gl.getExtension('WEBGL_lose_context')?.loseContext();this.gl=null}
    }
    return renderColumns(this.frames[index],layer,box,this.sampleWidth);
  }
  draw(index,layer,manual,target=this.canvas){
    const frame=this.frames[index],s=frame.storm,{wind,pressure}=manual??suggested(frame);
    const c=target.getContext('2d'),mid=project(s.lon,s.lat);
    // The editable estimate is a label, not a new satellite observation.
    // Keep the pixels and the optical history intact while the user types.
    const label=()=>{
      c.save();c.fillStyle='#090d11';c.fillRect(1015,0,785,50);
      c.font='bold 23px Menlo,monospace';c.fillStyle='#f3f7ff';c.textAlign='right';
      c.fillText(pair(s.lat,normalizeLongitude(s.lon))+'    '+wind+' KT  /  '+pressure+' MB'+(manual?'  [MANUAL]':''),1780,33,755);
      c.restore();
    };
    if(target===this.canvas&&this.displayIndex===index&&this.displayLayer===layer){
      label();return target;
    }
    const span=(frame.viewSpan??frame.span)*this.extent/1.85,left=mid.x-span/2,top=mid.y-.375*span,bottom=mid.y+.375*span;
    const scale=1800/span,infrared=layer.startsWith('ir-');
    c.fillStyle='#090d11';c.fillRect(0,0,1800,1450);
    c.save();c.beginPath();c.rect(0,50,1800,1350);c.clip();
    c.translate(0,50);
    const palette=infrared?INFRARED_MAP:layer==='cloud'?SATELLITE_MAP:WATER_MAP;
    c.fillStyle=palette.sea;c.fillRect(0,0,1800,1350);
    const geography=(stroke)=>{
      c.save();c.scale(scale,scale);c.translate(-left,-top);
      const world=2*Math.PI;
      for(let i=Math.floor((left+Math.PI)/world);i<=Math.floor((left+span+Math.PI)/world);i++){
        c.save();c.translate(i*world,0);
        if(stroke){
          c.strokeStyle='#10182098';c.lineWidth=3/scale;c.stroke(this.coast);
          c.strokeStyle='#f6dc60';c.lineWidth=1.55/scale;c.stroke(this.coast);
        }else{c.fillStyle=palette.land;c.fill(this.land,'evenodd')}
        c.restore();
      }
      c.restore();
    };
    geography(false);
    c.imageSmoothingEnabled=true;
    if(infrared&&frame.ir)this.infrared.draw(c,frame.ir,layer,span);
    else if(layer!=='cloud'||!this.drawOptical(c,frame,left,top,span)){
      // Convection and legacy saves can be rendered from recorded columns.
      const bitmap=this.cloud(index,layer,{span,lon:s.lon,lat:s.lat,top,bottom,left});
      c.drawImage(bitmap,0,0,1800,1350);bitmap.close?.();
    }
    geography(true);
    const step=[1,2,5,10,15,30,45].find(k=>k>=span/rad/10);
    c.lineWidth=1.35;c.strokeStyle='rgba(210,237,255,.40)';c.setLineDash([6,9]);
    c.font='bold 21px Menlo, monospace';c.fillStyle='#f5f7ff';
    c.shadowColor='#000';c.shadowBlur=5;
    for(let x=Math.ceil(left/rad/step)*step;x*rad<left+span;x+=step){
      const px=(x*rad-left)*scale,l=normalizeLongitude(x);
      c.beginPath();c.moveTo(px,0);c.lineTo(px,1350);c.stroke();
      if(px>50&&px<1750)c.fillText(Math.abs(l)+(l<0?'W':'E'),px+4,26);
    }
    for(let y=-Math.floor(85/step)*step;y<=85;y+=step){
      const py=(project(0,y).y-top)*scale;
      if(py<10||py>1340)continue;
      c.beginPath();c.moveTo(0,py);c.lineTo(1800,py);c.stroke();
      c.fillText(Math.abs(y)+(y<0?'S':'N'),8,py-6);
    }
    c.restore();
    c.font='bold 23px Menlo,monospace';c.fillStyle='#f3f7ff';
    const tag=[s.trackCode,s.stormName].filter(Boolean).join(' ').toUpperCase()||'INVEST';
    c.fillText('SIM  '+tag+'    '+modes[layer][2],20,33,990);
    label();
    c.textAlign='left';c.font='21px Menlo,monospace';
    c.fillText('CIRCLING  /  SIMULATION     T+'+one(s.age)+' H     R '+Math.round(frame.radius)+' KM',20,1433,720);
    if(layer!=='cloud'){
      const x=875,cold=layer==='ir-ott'?OTT_MIN_C:-90;
      for(let i=0;i<460;i++){
        const f=i/459;
        const rgb=scaleRGBA(layer,infrared?40+(cold-40)*f:f);
        c.fillStyle='rgb('+rgb.slice(0,3).join(',')+')';c.fillRect(x+i,1417,1,16);
      }
      c.fillStyle='#fff';c.fillText(infrared?'+40':'0',x-54,1433);c.fillText(infrared?'−'+(-cold)+'°C':'1',x+474,1433);
    }
    const km=span*6371*Math.cos(s.lat*rad),bar=km>4200?500:200;
    const w=1800*bar/km;
    c.fillStyle='#fff';c.textAlign='right';c.fillText(bar+' km',1768-w,1433);
    c.fillRect(1780-w,1426,w,2);c.fillRect(1780-w,1418,2,11);c.fillRect(1778,1418,2,11);
    c.textAlign='left';
    if(target===this.canvas){this.displayIndex=index;this.displayLayer=layer}
    return target;
  }
}

// WebGL-disabled webviews: sample the very same retained thermodynamic columns.
function renderColumns(frame,layer,{span,lon,lat,top,left},width){
  const canvas=document.createElement('canvas');canvas.width=width;canvas.height=width*3/4;
  const ctx=canvas.getContext('2d'),image=ctx.createImageData(canvas.width,canvas.height);
  const {fieldData,windData,nests}=unpack(frame),nest=nests.get(frame.storm.id),center=project(lon,lat);
  const read=(arr,n,x,y,channels=1,d=0)=>{
    x=Math.max(0,Math.min(n-1.001,x*n-.5));y=Math.max(0,Math.min(n-1.001,y*n-.5));
    const u=Math.floor(x),v=Math.floor(y),k=(v*n+u)*channels+d,j=k+n*channels;
    const a=x-u,b=y-v;
    return ((1-a)*arr[k]+a*arr[k+channels])*(1-b)+((1-a)*arr[j]+a*arr[j+channels])*b;
  };
  for(let y=0,k=0;y<canvas.height;y++)for(let x=0;x<canvas.width;x++,k+=4){
    const px=left+(x+.5)*span/canvas.width,py=top+(y+.5)*span/canvas.width;
    const u=.5+(px-center.x)/frame.span,v=.5+(py-center.y)/frame.span;
    const base=d=>read(fieldData,SIDE,u,v,4,d);
    let w=base(0),a=base(1),t=base(2);
    if(nest){
      const nx=(px/rad-centerLon(nest.bounds.west,lon))/(nest.bounds.east-nest.bounds.west);
      const ny=(py-nest.top)/(nest.bottom-nest.top);
      const f=(nest.weight??1)*Math.max(0,Math.min(1,Math.min(nx,ny,1-nx,1-ny)*6));
      w+=f*(read(nest.water,160,nx,ny)+read(nest.eyeWater,160,nx,ny)-w);
      a+=f*(read(nest.convection,160,nx,ny)-a);t+=f*(read(nest.temperature,160,nx,ny)-t);
    }
    const activity=a/(a+.045),e=1-Math.exp(-2.8*w);
    if(layer==='cloud')image.data.set([236,244,250,255*visibleOpacity(w,read(windData,SIDE,u,v,4,3))],k);
    else if(layer==='convection')image.data.set([...scaleRGBA(layer,e*activity).slice(0,3),e*255],k);
    else {
      const surface=base(3),cold=cloudTopTemperature(w,activity,17-6*Math.abs(Math.tanh(py)),t,surface);
      image.data.set(scaleRGBA(layer,surface+(cold-surface)*e),k);
    }
  }
  ctx.putImageData(image,0,0);return canvas;
}
