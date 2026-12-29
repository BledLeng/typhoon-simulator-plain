import {levels} from './warm-core.js';
import {modelCalendar} from './calendar.js';
import {normalizeLongitude} from './map-math.js';

const ramp=[[11,0,29],[40,9,137],[7,22,252],[0,164,255],[0,249,249],
 [0,246,135],[0,239,14],[184,255,0],[255,221,0],[255,113,0],[254,36,0]];
function spectrum(x){
  const a=Math.max(0,Math.min(9.999,x*10)),p=Math.floor(a);
  return ramp[p].map((v,i)=>Math.round(v+(ramp[p+1][i]-v)*(a-p)));
}
const pos=(v,a)=>Math.abs(v).toFixed(1)+'°'+(v<0?a[0]:a[1]);
const lon=x=>pos(normalizeLongitude(x),'WE'),lat=y=>pos(y,'SN');
const two=x=>String(x).padStart(2,'0');
export function observationDate(f){
  const minutes=Math.round(f.hour*60),d=modelCalendar(f.seasonDay??240,minutes/1440);
  const time=two(Math.floor(minutes/60)%24)+':'+two(minutes%60);
  return {time,date:f.seasonDay==null?'D'+(1+Math.floor(minutes/1440)):two(d.month)+'/'+two(d.day)};
}
export const stormTitle=f=>[f.storm.trackCode||'#'+f.storm.id,f.storm.stormName].filter(Boolean).join(' ');
function text(c,x,y,v,size=11,align='left',color='#172332',bold=false){
  c.fillStyle=color;c.textAlign=align;c.textBaseline='middle';
  c.font=(bold?'600 ':'')+size+'px Helvetica,Arial,sans-serif';c.fillText(v,x,y);
}
function line(c,x,y,w,h){
  c.beginPath();c.moveTo(x,y);c.lineTo(x+w,y+h);c.stroke();
}

// Color and contour the same bilinear field. Contour vertices are computed
// on the observed grid rather than tracing the final rendered pixels.
function contour(ctx,box,field,n,m,interval,low,high,slice=false){
  const {x,y,w,h}=box;
  const values=new Float32Array((n+1)*(m+1));
  for(let j=0;j<=m;j++)for(let i=0;i<=n;i++)values[j*(n+1)+i]=field(i/n,j/m);
  const step=slice?interval:interval/6,colors=[];
  for(let v=low;v<=high+step;v+=step)colors.push(spectrum((v-low)/(high-low)));
  const temp=document.createElement('canvas');
  temp.width=w;temp.height=h;
  const c=temp.getContext('2d'),img=c.createImageData(w,h),pixels=img.data,mask=[0,0,0];
  for(let iy=0,k=0;iy<h;iy++){
    const r=(iy+.5)*m/h,j=r|0,b=r-j;
    for(let ix=0;ix<w;ix++,k+=4){
      const u=(ix+.5)*n/w,i=u|0,a=u-i,index=j*(n+1)+i;
      const v=((1-a)*values[index]+a*values[index+1])*(1-b)+((1-a)*values[index+n+1]+a*values[index+n+2])*b;
      const rgb=Number.isFinite(v)?colors[Math.max(0,Math.min(colors.length-1,Math.floor((v-low)/step)))]:mask;
      pixels[k]=rgb[0];pixels[k+1]=rgb[1];pixels[k+2]=rgb[2];pixels[k+3]=255;
    }
  }
  c.putImageData(img,0,0);ctx.drawImage(temp,x,y);temp.width=temp.height=1;
  const dx=w/n,dy=h/m,labels=new Map();
  ctx.save();ctx.beginPath();ctx.rect(x,y,w,h);ctx.clip();
  ctx.strokeStyle=slice?'#1b0e0eb0':'#0b21198c';ctx.lineWidth=slice?.66:.53;ctx.beginPath();
  for(let j=0;j<m;j++)for(let i=0;i<n;i++){
    const k=j*(n+1)+i;
    const a=values[k],b=values[k+1],d=values[k+n+1],e=values[k+n+2];
    if(!Number.isFinite(a+b+d+e))continue;
    const hi=Math.max(a,b,d,e);
    for(let v=Math.ceil(Math.min(a,b,d,e)/interval)*interval;v<hi;v+=interval){
      const pts=[];
      if((a>v)!==(b>v))pts.push([(v-a)/(b-a),0]);
      if((b>v)!==(e>v))pts.push([1,(v-b)/(e-b)]);
      if((d>v)!==(e>v))pts.push([(v-d)/(e-d),1]);
      if((a>v)!==(d>v))pts.push([0,(v-a)/(d-a)]);
      if(pts.length===4&&((a+b+d+e)/4>v)===(a>v))pts.unshift(pts.pop());
      for(let z=0;z<pts.length;z+=2){
        const [u,t]=pts[z],[q,r]=pts[z+1];
        const sx=x+(i+u)*dx,sy=y+(j+t)*dy;
        const vx=(q-u)*dx,vy=(r-t)*dy;
        ctx.moveTo(sx,sy);ctx.lineTo(sx+vx,sy+vy);
        if(v%1||i<3||i>n-4||j<3||j>m-4)continue;
        const score=Math.hypot(vx,vy)-Math.abs(j/m-(.23+.074*(Math.abs(v)%7)))*11;
        if(score>(labels.get(v)?.score??0)){
          const angle=Math.atan2(vy,vx);
          labels.set(v,{score,x:sx+vx/2,y:sy+vy/2,angle:Math.abs(angle)>Math.PI/2?angle+Math.PI:angle});
        }
      }
    }
  }
  ctx.stroke();
  const used=[];
  for(const [v,t] of labels){
    if(used.some(a=>Math.hypot(a.x-t.x,a.y-t.y)<31))continue;
    used.push(t);ctx.save();ctx.translate(t.x,t.y);ctx.rotate(t.angle);
    text(ctx,0,-4,v.toFixed(slice?1:0),slice?10:9,'center','#132721bf');ctx.restore();
  }
  ctx.restore();ctx.lineWidth=.66;ctx.strokeStyle='#36414b';ctx.strokeRect(x,y,w,h);
}

function plan(c,f,a,k,x){
  const s=f.storm,{date,time}=observationDate(f);
  const channel=a.sensor.first+k;
  const desc=k===3?'55.50':'54.94';
  const y=93,w=375,h=394;
  const high=Math.max(Math.ceil(a.absolute[k]),Math.round(a.env[k])+8),low=high-16;
  text(c,x,30,stormTitle(f)+'    '+date+'    '+time+' UTC',13,'left','#121b26',true);
  text(c,x,50,a.sensor.name+'  Channel '+channel+'  ('+desc+' GHz)   Brightness Temperature (°C)',12);
  text(c,x,68,'SIMULATED PASS     FOV '+a.g.fov+'    '+a.g.pitch.toFixed(1)+' km',11);
  const field=(u,v)=>a.tb(k,(u-.5)*2*a.half,(v-.5)*2*a.half,true);
  const edge=(t,b)=>y+h*(.5+(a.g.offsetY+b*a.g.rows*a.g.pitch)/(2*a.half)-(t-.5)*a.g.slope);
  c.fillStyle='#000';c.fillRect(x,y,w,h);
  c.save();c.beginPath();c.rect(x,y,w,h);c.clip();c.beginPath();
  c.moveTo(x,edge(0,-1));c.lineTo(x+w,edge(1,-1));c.lineTo(x+w,edge(1,1));c.lineTo(x,edge(0,1));
  c.closePath();c.clip();
  const n=Math.ceil(3*a.half/a.g.pitch);
  contour(c,{x,y,w,h},field,n,n,1,low,high);
  c.restore();c.strokeStyle='#b0cbce5e';c.lineWidth=.52;
  for(let i=1;i<8;i++){
    const v=i/8;
    line(c,x+v*w,y,0,h);line(c,x,y+v*h,w,0);
    const longitude=lon(s.lon+(v-.5)*2*a.half/a.g.km);
    for(let dy of [-7,h+10])text(c,x+v*w,y+dy,longitude,9.8,'center');
    for(let dx of [-10,w+8]){
      c.save();c.translate(x+dx,y+h*v);c.rotate(-Math.PI/2);
      text(c,0,0,lat(s.lat-(v-.5)*2*a.half/111.195),10,'center');c.restore();
    }
  }
  const sx=x+w/2,sy=y+h/2;
  c.lineWidth=3.8;c.strokeStyle='white';line(c,sx-4,sy-4,8,8);line(c,sx+4,sy-4,-8,8);
  c.lineWidth=1.3;c.strokeStyle='#08090d';line(c,sx-4,sy-4,8,8);line(c,sx+4,sy-4,-8,8);
  const bar=x+w+24;
  for(let j=0;j<h;j++){
    c.fillStyle='rgb('+spectrum(1-j/h).join(',')+')';c.fillRect(bar,y+j,11,1.1);
  }
  for(let j=0;j<=16;j++){
    const cy=y+h*j/16;
    line(c,bar+12,cy,4,0);
    text(c,bar+19,cy,(high-j).toFixed(1),10.5,'left','#303e8b');
  }
  text(c,x,y+h+29,'Storm position ×     Max Tb: '+a.absolute[k].toFixed(1)+' °C',11);
  text(c,x+w,y+h+29,'Contour Interval = 1°C',11,'right');
}

function section(c,f,a){
  const {date,time}=observationDate(f),s=f.storm;
  const x=92,y=616,w=930,h=592;
  text(c,x,563,stormTitle(f)+'     '+date+'   '+time+' UTC     '+a.sensor.name,14,'left','#131c2b',true);
  text(c,x,586,'Brightness temperature anomaly (storm center − environment)',14);
  text(c,627,563,'Vertical red line: simulated cyclone center',14);
  text(c,627,586,'Latitude of cross section: '+lat(s.lat),14);
  const field=(u,v)=>a.section((u-.5)*2*a.half,100*Math.pow(10,v));
  const top=Math.max(8,Math.ceil(a.signal));
  contour(c,{x,y,w,h},field,Math.ceil(2*a.half/a.g.pitch),28,.5,-.67*top,top,true);
  c.strokeStyle='#bd0000';c.lineWidth=1;
  line(c,x+w/2,y,0,h);
  c.save();c.translate(26,y+h/2);c.rotate(-Math.PI/2);
  text(c,0,0,'Pressure (hPa)',14,'center');c.restore();
  c.strokeStyle='#273740';c.lineWidth=.65;
  for(let p=100;p<=1000;p+=100){
    const py=y+h*Math.log10(p/100);
    text(c,x-8,py,p,13,'right');line(c,x,py,13,0);line(c,x+w,py,-13,0);
  }
  for(let i=0;i<=32;i++){
    const t=i/32,xx=x+t*w,l=i%8?6:13;
    line(c,xx,y,0,l);line(c,xx,y+h,0,-l);
    if(!(i%8))text(c,xx,y+h+13,lon(s.lon+(t-.5)*2*a.half/a.g.km),12,'center');
  }
  text(c,x+w/2,y+h+35,'Longitude',13,'center');
  text(c,x,y+h+40,'Max anomalies (K)',12,'left','#b13b10',true);
  for(let k=0;k<4;k++)text(c,x,y+h+57+14*k,
    'CH '+(a.sensor.first+k)+'    '+a.max[k].toFixed(2)+'     '+levels[k]+' hPa',12,'left','#ac380c');
  text(c,x+w,y+h+40,'Contour Interval = 0.5 K',13,'right');
  text(c,x+w,y+h+62,'Circling   /   SIMULATED SOUNDING',13,'right','#27333c',true);
  text(c,x+w,y+h+91,'Quality   '+a.quality+'/100   ·   '+a.label,14,'right');
  text(c,x+230,y+h+91,'Model:  '+(s.wind*3.6/1.852).toFixed(1)+' kt     '+s.pressure.toFixed(1)+' hPa',14);
}
export function drawSounder(canvas,frame,analysis){
  const scale=2;
  if(canvas.width!==1080*scale||canvas.height!==1332*scale){
    canvas.width=1080*scale;canvas.height=1332*scale;
  }
  const c=canvas.getContext('2d',{alpha:false});
  c.setTransform(scale,0,0,scale,0,0);
  c.fillStyle='white';c.fillRect(0,0,1080,1332);
  plan(c,frame,analysis,3,59);
  plan(c,frame,analysis,2,587);
  section(c,frame,analysis);
}
