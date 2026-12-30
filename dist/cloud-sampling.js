import {MAX_NESTS} from './cloud-steps.js';
import {radiusOfMaximumWind} from './simulation.js?v=eye-42';
import {project} from './map-math.js';
import {outflowJet} from './upper-cloud.js';
import {observeInner} from './inner-columns.js';

// Preserve the native instrument's samples, plus a small set of resolved
// inner columns. Both the live view and the recorder use this observation;
// no wind-speed-to-colour conversion or per-product rerun.
export function thermalColumns(f,details,systems,w,h){
  const profiles=[];
  profiles.scene={origin:[-Math.PI,f.top],step:[2*Math.PI/w,(f.bottom-f.top)/h],
    seed:f.seed,hour:f.time};
  for(const [id,n] of details.patches){
    const s=systems.find(x=>x.id===id);
    if(!s||profiles.length===MAX_NESTS||n.width<64||n.height<64)continue;
    const maturity=Math.min(1,Math.max(0,(f.time-n.createdAt)/3));
    const weight=maturity*(n.detailWeight??1)*(s.organization||0);
    if(!(weight>0))continue;
    const p=f.point(s.lon,s.lat),q=n.point(s.lon,s.lat);
    const x0=Math.max(0,Math.min(n.width-64,Math.round(q.x)-32));
    const y0=Math.max(0,Math.min(n.height-64,Math.round(q.y)-32));
    const data=new Uint8ClampedArray(64*64*4);
    const ice=n.anvilIce?new Uint8ClampedArray(64*64):undefined;
    for(let y=0,j=0;y<64;y++)for(let i=(y+y0)*n.width+x0,x=0;x<64;x++,i++,j+=4){
      data[j]=Math.sqrt(n.water[i])*79;
      data[j+1]=Math.sqrt(n.eyeWater?.[i]||0)*450;
      data[j+2]=255*Math.max(n.outflowTop?.[i]||0,n.convection[i]/(.045+n.convection[i]));
      data[j+3]=2*n.temperature[i]+140;
      if(ice)ice[j>>2]=170*Math.sqrt(n.anvilIce[i]);
    }
    const center=Math.max(0,Math.min(n.n-1,Math.round(q.y)*n.width+Math.round(q.x)));
    const sea=n.land[center]?n.soilHeat[center]:n.envFields.sst[center]-n.seaCooling[center];
    profiles.push({id,data,ice,inner:observeInner(n),x:(p.x+.5)*w/f.width,y:(p.y+.5)*h/f.height,
      dx:f.dx*f.width/w/n.dx,dy:f.dy*f.height/h/n.dy,px:q.x-x0+.5,py:q.y-y0+.5,
      scale:n.dx*6371*Math.cos(s.lat*Math.PI/180)/radiusOfMaximumWind(s),
      rm:radiusOfMaximumWind(s),wind:Math.sign(s.lat)*s.wind*3.6,
      trop:17-6*Math.abs(Math.sin(s.lat*Math.PI/180)),sea,eye:s.eye,weight,
      iceDepth:f.upperCloud?2.8*Math.max(0,f.sample(f.upperCloud.ice,p.x,p.y)):0});
  }
  return profiles;
}

// Camera independent compact observing channels, not composited storm images.
// Top: advection, marine boundary layer, cloud height (km). Bottom: up to
// four moving meshes, retaining the original water, low cloud and updrafts.
// Fields, wind and the visible sensor are independent at every cell. A
// worker produces a complete row range using the same Float32 humidity
// sample as the display. The shared strip never leaves the solver thread.
export function scanRows(f,b,m,light,first,end){
  const {envFields:e,width}=f,ice=f.upperCloud?.ice;
  for(let i=first*width,k=i*4,last=end*width;i<last;i++,k+=4){
    b[k]=f.water[i]+(ice?ice[i]:0);b[k+1]=f.convection[i];b[k+2]=f.temperature[i];
    b[k+3]=f.land[i]?f.soilHeat[i]:e.sst[i]-f.seaCooling[i];
    m[k]=f.u[i]+e.upperU[i];m[k+1]=f.v[i]+e.upperV[i];
    m[k+2]=f.vapor[i]/(3.8*Math.exp(.059*f.temperature[i]));m[k+3]=ice?.[i]||0;
  }
  if(light)lightRows(f,m,light,first,end);
}

function lightRows(f,windData,pixels,first,end){
  const {width,envFields:e}=f,ice=f.upperCloud?.ice;
  for(let i=first*width,k=i*4,last=end*width;i<last;i++,k+=4){
    pixels[k]=128+f.u[i]+e.upperU[i];pixels[k+1]=128-f.v[i]-e.upperV[i];pixels[k+2]=0;
    // A lifting parcel can form shallow cloud before the grid mean saturates.
    // Constrain by the seawater flux, vapour deficit and downdraft ventilation.
    if(!f.land[i]&&f.vapor[i]>0){
      const rh=windData?windData[k+2]:f.vapor[i]/(3.8*Math.exp(.059*f.temperature[i]));
      const thermal=Math.min(1,Math.max(0,(e.sst[i]-f.seaCooling[i]-f.temperature[i]+.2)/2.6));
      const moist=Math.max(0,Math.min(1,(rh-.64)/.27));
      // Diagnose shallow cloud streets from the resolved boundary-layer
      // convergence, before velocities are quantized into 8-bit channels.
      // All stripes read the same donor velocities including adjacent rows.
      const x=i%width,y=(i/width)|0;
      const left=x?i-1:i+width-1,right=x===width-1?i-width+1:i+1;
      const up=i<width?i:i-width,down=i+width<f.u.length?i+width:i;
      const conv=.5*((f.u[left]-f.u[right])/f.kmx[y]+(f.v[down]-f.v[up])/f.kmy[y]);
      const focus=1+.38*conv/(.018+Math.abs(conv));
      pixels[k+2]=255*moist*thermal*focus*(.38+.62*e.convectiveActivity[i])/(1+f.cold[i]+8*f.sink[i]);
    }
    const lifted=f.tower?.[i]||0;
    const active=f.convection[i]/(.045+f.convection[i]);
    const anvil=ice?.[i]||0;
    const mass=f.water[i];
    const liquid=1.1+2.8*mass/(mass+.65)+.5*lifted+6.4*active;
    // A tenuous high layer is still high. Its optical depth, not an
    // artificially lowered altitude, controls the transmitted sunlight.
    const veil=anvil/(anvil+.016);
    pixels[k+3]=12.75*Math.min(19.5,liquid+Math.max(0,13-liquid)*veil);
  }
}

export function visibleChannels(f,details,systems,windData,light){
  const {width,height}=f,meshes=[];
  const pixels=new Uint8ClampedArray(width*(height+160)*4);
  if(light)pixels.set(light);
  else lightRows(f,windData,pixels,0,height);
  for(const [id,nest] of details.patches){
    const storm=systems.find(s=>s.id===id);
    if(!storm||meshes.length>=MAX_NESTS||(meshes.length+1)*160>width||nest.width!==160||nest.height!==160)continue;
    const {lon,lat,wind,eye,organization}=storm;
    const p=project(lon,lat),q=nest.point(lon,lat);
    const maturity=Math.min(1,Math.max(0,(f.time-nest.createdAt)/3));
    const weight=maturity*(nest.detailWeight??1);
    const offset=meshes.length*160;
    const {span,speed}=outflowJet(storm);
    const shearX=nest.sample(nest.envFields.upperU,q.x,q.y);
    const shearY=nest.sample(nest.envFields.upperV,q.x,q.y);
    meshes.push({x:p.x,y:p.y,km:6371*Math.cos(lat*Math.PI/180),rm:radiusOfMaximumWind(storm),
      jet:[2.7*shearX,-2.7*shearY,span,speed],inner:observeInner(nest),
      wind:Math.sign(lat)*wind*3.6,eye:eye||0,weight:weight*organization,id,
      px:offset+q.x+.5,py:height+q.y+.5,dx:nest.dx,dy:nest.dy});
    for(let y=0,i=0;y<160;y++){
      for(let x=0,k=4*((height+y)*width+offset);x<160;x++,i++,k+=4){
        pixels[k]=Math.sqrt(nest.water[i])*79;
        pixels[k+1]=Math.sqrt(nest.eyeWater?.[i]||0)*450;
        pixels[k+2]=255*Math.max(nest.outflowTop?.[i]||0,nest.convection[i]/(.045+nest.convection[i]));
        pixels[k+3]=Math.sqrt(nest.anvilIce?.[i]||0)*170;
      }
    }
  }
  return {pixels,width,height,meshes,hour:f.time,seed:f.seed,season:f.seasonDay};
}

// A .tmod plate needs the same parcel velocities, shallow condensate and
// height field as the live view, but not a copy of the entire globe. Keep
// integer cell centres and move only the atlas offsets, never resample a mesh.
export function cropChannels(f,source,tile,center){
  const {width:w,height:h}=source,turn=2*Math.PI;
  const sx=(center.x+Math.PI)/f.dx,sy=(center.y-f.top)/f.dy;
  const x0=Math.floor(sx-tile.cx/(tile.sx*f.dx))-2;
  const y0=Math.max(0,Math.floor(sy-tile.cy/(tile.sy*f.dy))-2);
  const x1=Math.ceil(sx+(tile.width-tile.cx)/(tile.sx*f.dx))+2;
  const y1=Math.min(h,Math.ceil(sy+(tile.height-tile.cy)/(tile.sy*f.dy))+2);
  const sources=[];
  for(const [i,m] of source.meshes.entries()){
    const x=m.x+turn*Math.round((center.x-m.x)/turn);
    if((Math.abs(x-center.x)-tile.width/(2*tile.sx))*m.km>920||
       (Math.abs(m.y-center.y)-tile.height/(2*tile.sy))*m.km>920)continue;
    sources.push(i);
  }
  const width=Math.max(x1-x0,sources.length*160),height=y1-y0;
  const rows=height+(sources.length?160:0);
  const pixels=new Uint8Array(width*rows*4);
  const copy=(x,y,n,k)=>pixels.set(source.pixels.subarray(4*(y*w+x),4*(y*w+x+n)),4*k);
  for(let y=0;y<height;y++){
    for(let x=0;x<x1-x0;){
      const start=((x+x0)%w+w)%w,take=Math.min(w-start,x1-x0-x);
      copy(start,y+y0,take,y*width+x);
      x+=take;
    }
  }
  const meshes=sources.map((i,j)=>{
    for(let y=0;y<160;y++)copy(160*i,h+y,160,(height+y)*width+160*j);
    const m=source.meshes[i];
    return {...m,px:m.px+(j-i)*160,py:m.py+height-h};
  });
  return {pixels,width,height,rows,meshes,hour:source.hour,season:source.season,
    origin:[center.x,center.y,tile.cx,tile.cy],sample:[tile.sx,tile.sy,sx-x0,sy-y0],
    step:[1/f.dx,1/f.dy]};
}
