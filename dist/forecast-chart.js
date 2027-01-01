import {project,unproject,normalizeLongitude,clamp} from './map-math.js';
import {LEADS,STEP,passageSamples} from './forecast.js';
import {say} from './i18n.js';
import {observationDate,stormTitle} from './sounder-chart.js';

const tau=2*Math.PI,rad=Math.PI/180;
const degrees=(v,s)=>Math.abs(v).toFixed(0)+'°'+(v===0?'':v>0?s[1]:s[0]);
const kt=n=>Math.round(n*3.6/1.852);
export const colors=['#68baff','#54e0d9','#8dd870','#ffe073','#ff9857','#f3555b','#ba4f9e'];
export const bins=[2,10,20,40,60,80,95];
// A member keeps its colour as the lead changes. Interleave adjacent
// numbers so a paired perturbation is easy to distinguish on the chart.
export const memberColor=id=>'hsl('+Math.round((id*137.508+194)%360)+' 83% 72%)';
function path(c,points,ink,w,dash=[]){
  if(points.length<2)return;
  c.lineWidth=w;c.strokeStyle=ink;c.setLineDash(dash);c.beginPath();
  for(const p of points)c.lineTo(p.x,p.y);
  c.stroke();c.setLineDash([]);
}
function dot(c,p,r,fill,stroke,w=1){
  c.beginPath();c.arc(p.x,p.y,r,0,tau);
  if(fill){c.fillStyle=fill;c.fill()}
  if(stroke){c.lineWidth=w;c.strokeStyle=stroke;c.stroke()}
}
const shift=(x,near)=>x+tau*Math.round((near-x)/tau);
function geo(f,near){
  const p=project(f.lon,f.lat);
  return {...f,x:shift(p.x,near),y:p.y,r:(f.radius||0)/(6371*Math.cos(f.lat*rad))};
}
function setUp(route){
  const near=route.path[0].lon*rad;
  const mapped=points=>points.map(p=>geo(p,near));
  return {path:mapped(route.path),control:mapped(route.control?.points||[]),
    members:route.members.map(m=>mapped(m.points)),past:mapped(route.track.map(([lon,lat])=>({lon,lat}))),near};
}
function fit(routes,w,h){
  const {members,path,control,past}=routes;
  let x1=Infinity,x2=-Infinity,y1=Infinity,y2=-Infinity;
  for(const p of [...members.flat(),...path,...control,...past]){
    x1=Math.min(x1,p.x-p.r);x2=Math.max(x2,p.x+p.r);
    y1=Math.min(y1,p.y-p.r);y2=Math.max(y2,p.y+p.r);
  }
  const cx=(x1+x2)/2,cy=(y1+y2)/2;
  const pad=170/6371/Math.cos(path[0].lat*rad);
  const scale=Math.min((w-64)/Math.max(.18,x2-x1+2*pad),(h-104)/Math.max(.14,y2-y1+2*pad));
  const left=cx-w/(2*scale),top=cy-(h/2+8)/scale;
  const xy=p=>({...p,x:(p.x-left)*scale,y:(p.y-top)*scale,r:p.r*scale});
  return {left,top,scale,w,h,xy};
}

function background(c,frame,paths){
  const {left,top,scale,w,h}=frame;
  const gradient=c.createLinearGradient(0,0,0,h);
  gradient.addColorStop(0,'#173858');gradient.addColorStop(1,'#103353');
  c.fillStyle=gradient;c.fillRect(0,0,w,h);
  c.save();c.scale(scale,scale);c.translate(-left,-top);
  for(let i=Math.floor((left+Math.PI)/tau);i<=Math.floor((left+w/scale+Math.PI)/tau);i++){
    c.save();c.translate(i*tau,0);
    c.lineWidth=1/scale;c.fillStyle='#43635f';c.fill(paths[0],'evenodd');
    c.strokeStyle='#8cb1a6';c.stroke(paths[1]);c.restore();
  }
  c.restore();
  const dl=[1,2,5,10,15,30,60].find(d=>d*rad*scale>69)||90;
  c.font='500 10px system-ui';c.fillStyle='#c0d6e0bd';
  c.textAlign='center';
  for(let lon=Math.ceil(left/rad/dl)*dl;lon*rad<left+w/scale;lon+=dl){
    const x=(lon*rad-left)*scale;
    path(c,[{x,y:0},{x,y:h}],'#e0f2ff28',.75,[3,4]);
    if(x>30&&x<w-30)c.fillText(degrees(normalizeLongitude(lon),'WE'),x,h-9);
  }
  for(let lat=-80;lat<=80;lat+=dl){
    const y=(project(0,lat).y-top)*scale;
    if(y<0||y>h)continue;
    path(c,[{x:0,y},{x:w,y}],'#e0f2ff28',.75,[3,4]);
    c.textAlign='left';if(y>46&&y<h-23)c.fillText(degrees(lat,'SN'),8,y-5);
  }
}

// Union of forecast discs and their common outer tangents. A single
// compound fill avoids brighter overlap rings near a slow or stalled storm.
function cone(c,points){
  const p=new Path2D();
  for(let i=0;i<points.length;i++){
    const b=points[i],a=points[i-1];
    p.moveTo(b.x+b.r,b.y);p.arc(b.x,b.y,b.r,0,tau);
    if(!a)continue;
    const d=Math.hypot(b.x-a.x,b.y-a.y);
    if(d<=Math.abs(a.r-b.r))continue;
    const angle=Math.atan2(b.y-a.y,b.x-a.x),tangent=Math.acos((a.r-b.r)/d);
    const point=(q,t)=>[q.x+q.r*Math.cos(t),q.y+q.r*Math.sin(t)];
    p.moveTo(...point(a,angle-tangent));p.lineTo(...point(b,angle-tangent));
    p.lineTo(...point(b,angle+tangent));p.lineTo(...point(a,angle+tangent));p.closePath();
  }
  c.fillStyle='#e1f1ff50';c.fill(p);
}

// Accumulate centre-passage probability on a Mercator grid. Per-member
// row masks prevent a looping track from being counted more than once.
function probability(c,frame,route,hour){
  const {left,top,w,h,scale}=frame,cols=Math.ceil(w*.75),rows=Math.ceil(h*.75);
  const dx=w/cols/scale,dy=h/rows/scale,near=left+w/scale/2;
  const votes=new Uint8Array(cols*rows),seen=new Uint8Array(votes.length);
  const radius=120/6371,limit=Math.cos(radius);
  const phi=Array.from({length:rows},(_,y)=>unproject(0,top+(y+.5)*dy).latitude*rad);
  for(const m of route.members){
    for(const fix of passageSamples(m,hour)){
      const x=(shift(fix.lon*rad,near)-left)/dx-.5,lat=fix.lat*rad;
      const y1=Math.max(0,Math.floor((project(0,fix.lat+radius/rad).y-top)/dy));
      const y2=Math.min(rows-1,Math.floor((project(0,fix.lat-radius/rad).y-top)/dy));
      for(let y=y1;y<=y2;y++){
        const q=(limit-Math.sin(phi[y])*Math.sin(lat))/(Math.cos(phi[y])*Math.cos(lat));
        if(q>1)continue;
        const width=Math.acos(Math.max(-1,q))/dx;
        const end=Math.min(cols-1,Math.floor(x+width));
        for(let i=Math.max(0,Math.ceil(x-width));i<=end;i++){
          const k=y*cols+i;
          if(seen[k]!==m.member){seen[k]=m.member;votes[k]++}
        }
      }
    }
  }
  const bitmap=document.createElement('canvas');bitmap.width=cols;bitmap.height=rows;
  const g=bitmap.getContext('2d'),image=g.createImageData(cols,rows);
  const rgb=colors.map(t=>t.slice(1).match(/../g).map(s=>parseInt(s,16)));
  for(let i=0;i<votes.length;i++){
    if(!votes[i])continue;
    const value=votes[i]*100/route.members.length;
    let j=0;while(j+1<bins.length&&value>=bins[j+1])j++;
    image.data.set(rgb[j],4*i);image.data[4*i+3]=j===0?106:195;
  }
  g.putImageData(image,0,0);
  c.drawImage(bitmap,0,0,w,h);
  return (x,y)=>100*votes[clamp(Math.floor(y*rows/h),0,rows-1)*cols+clamp(Math.floor(x*cols/w),0,cols-1)]/route.members.length;
}

// Use distance to the segment, not just the 6-hour fixes. Selecting an
// individual scenario does not alter the mean or the probability map.
function closestMember(tracks,frame,x,y,hour,tolerance){
  let best=tolerance*tolerance,selected=null;
  for(const track of tracks.members){
    for(let i=1;i<track.length&&track[i].h<=hour;i++){
      const a=frame.xy(track[i-1]),b=frame.xy(track[i]);
      const dx=b.x-a.x,dy=b.y-a.y;
      const t=clamp(((x-a.x)*dx+(y-a.y)*dy)/(dx*dx+dy*dy||1),0,1);
      const d=(a.x+t*dx-x)**2+(a.y+t*dy-y)**2;
      if(d>=best)continue;
      best=d;selected={track,fix:t<.5?a:b};
    }
  }
  return selected;
}

// The map overlay and the exported map use exactly the same fixes and widths.
function ink(c,tracks,convert,mode,hour,mobile,frame=null,selection=null){
  const toXY=p=>p.filter(f=>f.h<=hour).map(convert);
  const mean=toXY(tracks.path),control=toXY(tracks.control);
  if(mode==='track')cone(c,mean);
  if(mode==='members'){
    c.save();
    c.globalAlpha=selection ? .18 : .7;
    for(const [i,member] of tracks.members.entries()){
      const points=toXY(member);
      const color=memberColor(i+1);
      path(c,points,color,mobile?1:1.35);
      if(points.length>1)dot(c,points.at(-1),2,color);
    }
    c.restore();
  }
  const past=tracks.past.map(convert);
  const start=mean[0];
  if(!start)return;
  path(c,[...past,start],'#08152499',4.5);
  path(c,[...past,start],'#ffd27b',2.4);
  if(mode==='members')path(c,control,'#ffac70',2.2);
  path(c,mean,'#0b254bde',4);
  path(c,mean,typeof mode==='number'?memberColor(mode):'#fff',2,[5,4]);
  if(selection){
    const pts=toXY(tracks.members[selection.member-1]);
    const fix=pts.find(p=>p.h===selection.hour)??pts.at(-1);
    const color=memberColor(selection.member);
    path(c,pts,'#061c34',5.8);path(c,pts,color,3.4);
    dot(c,start,4.8,'#ff625b','#fff',1.5);
    for(const p of pts)if(p.h&&p.h%12===0)dot(c,p,2.4,'#fff','#061c34');
    if(fix)dot(c,fix,5.5,color,'#fff',2);
    return;
  }
  const labels=[];
  const inset=mobile?5:7;
  const top=frame?29:0;
  const maxX=frame?.w??innerWidth,maxY=frame?.h??innerHeight;
  const nodes=mean.filter(p=>LEADS.includes(p.h)||p===mean.at(-1));
  for(const p of nodes){
    if(p===start)continue;
    dot(c,p,p===mean.at(-1)?5:3.6,'white','#163753',1.25);
  }
  dot(c,start,9,'#ff645a42','#fff',1.3);
  dot(c,start,4.8,'#ff625b','#74252e');
  c.textAlign='left';c.lineWidth=3.5;
  c.font='600 '+(mobile?11:12)+'px system-ui';
  for(const p of nodes.reverse()){
    if(!p.h||p.h%24&&p!==mean.at(-1))continue;
    const text='+'+p.h+'h'+(mobile||!frame?'':'  '+kt(p.wind)+' kt');
    const width=c.measureText(text).width;
    for(const [ox,oy] of [[10,-10],[-width-10,20],[10,20],[-width-10,-10],[-width/2,36],[-width/2,-24]]){
      const x=p.x+ox,y=p.y+oy;
      if(x<inset||y<top+12||x+width>maxX-inset||y>maxY-22)continue;
      if(labels.some(q=>x<q.end+6&&x+width+6>q.x&&Math.abs(q.y-y)<17))continue;
      if(nodes.some(q=>x<q.x+6&&x+width>q.x-6&&y-15<q.y&&q.y<y+8))continue;
      c.strokeStyle='#0e2438db';c.strokeText(text,x,y);
      c.fillStyle='#fff';c.fillText(text,x,y);labels.push({x,end:x+width,y});break;
    }
  }
}
export function overlay(route,id=null){
  const tracks=setUp(route);
  if(id)tracks.path=tracks.members[id-1];
  return (c,camera,width,height)=>{
    c.save();c.lineCap='round';c.lineJoin='round';
    const cx=shift(tracks.near,camera.x),offset=cx-tracks.near;
    const margin=(width/2+120)/camera.scale;
    const min=Math.ceil((camera.x-margin-Math.max(...tracks.path.map(p=>p.x+p.r))-offset)/tau);
    const max=Math.floor((camera.x+margin-Math.min(...tracks.path.map(p=>p.x-p.r))-offset)/tau);
    for(let i=min;i<=max;i++){
      const origin=offset+i*tau;
      const convert=p=>({...p,x:width*.5+(p.x+origin-camera.x)*camera.scale,
        y:height*.5+(p.y-camera.y)*camera.scale,r:p.r*camera.scale});
      ink(c,tracks,convert,id||'track',120,width<600);
    }
    c.restore();
  };
}

export function chart(canvas,route,paths,compact,{w=compact?404:694,h=compact?364:452,ratio=2}={}){
  const tracks=setUp(route),frame=fit(tracks,w,h);
  const base=document.createElement('canvas');
  canvas.width=base.width=w*ratio;canvas.height=base.height=h*ratio;
  const b=base.getContext('2d');
  b.scale(ratio,ratio);background(b,frame,paths);
  const origin=observationDate(route),title=stormTitle(route);
  const c=canvas.getContext('2d');
  c.scale(ratio,ratio);c.lineJoin='round';c.lineCap='round';
  let probe,modeShown,lead,passage,passageHour;
  return {
    probe(x,y){
      const location=unproject(frame.left+x*w/frame.scale,frame.top+y*h/frame.scale);
      if(modeShown==='members'){
        const hit=closestMember(tracks,frame,x*w,y*h,lead,compact?16:10);
        if(hit){
          const {track,fix}=hit;
          const member=route.members[tracks.members.indexOf(track)].member;
          return {member,fix};
        }
      }
      return {...location,chance:modeShown==='passage'?probe(x*w,y*h):undefined};
    },
    render(mode,hour,selection=null){
      modeShown=mode;lead=hour;delete canvas.dataset.member;
      if(selection)canvas.dataset.member=selection.member;
      c.drawImage(base,0,0,w,h);
      // Re-use the vote field when comparing members at the same lead.
      // A pointer sweep over the list must not run 50 track integrations.
      if(mode==='passage'){
        if(passageHour!==hour){
          passage=document.createElement('canvas');
          passage.width=canvas.width;passage.height=canvas.height;
          const g=passage.getContext('2d');g.scale(ratio,ratio);
          probe=probability(g,frame,route,hour);passageHour=hour;
        }
        c.drawImage(passage,0,0,w,h);
      }
      ink(c,tracks,frame.xy,mode,hour,compact,frame,selection);
      const tint=c.createLinearGradient(0,0,0,53);
      tint.addColorStop(0,'#06213fc9');tint.addColorStop(1,'#07213d00');
      c.fillStyle=tint;c.fillRect(0,0,w,53);
      c.textAlign='left';c.fillStyle='white';c.font='650 13px system-ui';
      c.fillText(title,14,21,w*.45);c.textAlign='right';c.font='550 11px system-ui';
      c.fillText(origin.date+'  '+origin.time+' UTC    +'+hour+'h',w-13,21);
      canvas.dataset.lead=hour;canvas.dataset.product=mode;
    }
  };
}

// Wind/pressure fan, on a fixed 5-day scale even if tracking ends early.
export function trace(canvas,route,hour,pressure){
  const W=338,H=119,pad=6,x=t=>pad+(W-pad*2)*t/120;
  canvas.width=W*2;canvas.height=H*2;
  const c=canvas.getContext('2d');
  c.scale(2,2);c.lineCap='round';c.lineJoin='round';
  const value=f=>pressure?f.pressure:kt(f.wind);
  const parts=route.path.map(p=>({h:p.h,avg:value(p),low:pressure?p.pressureLow:kt(p.low),
    high:pressure?p.pressureHigh:kt(p.high)}));
  const lo=Math.floor(Math.min(...parts.map(p=>p.low))/10)*10;
  const hi=Math.max(lo+10,Math.ceil(Math.max(...parts.map(p=>p.high))/10)*10);
  const y=v=>12+(hi-v)*77/(hi-lo);
  c.fillStyle='#536176';c.font='500 11px system-ui';c.textAlign='center';
  for(let t=0;t<=120;t+=24){
    path(c,[{x:x(t),y:8},{x:x(t),y:93}],'#50658b26',1,[2,3]);
    c.fillText(t?'+'+t:'0h',clamp(x(t),13,W-17),111);
  }
  const line=(a,key)=>a.map(p=>({x:x(p.h),y:y(p[key])}));
  c.beginPath();
  for(const p of [...line(parts,'high'),...line(parts.slice().reverse(),'low')])c.lineTo(p.x,p.y);
  c.fillStyle='#1375ea2b';c.fill();
  path(c,line(parts,'avg'),'#0564d3',2.4);
  const at=parts[hour/STEP];
  path(c,[{x:x(hour),y:6},{x:x(hour),y:94}],'#16396997',1.5);
  if(at)dot(c,{x:x(hour),y:y(at.avg)},4.25,'#fff','#0564d3',2.25);
  c.textAlign='left';c.strokeStyle='#ffffffcc';c.fillStyle='#4d6078';c.lineWidth=3;
  for(const n of [lo,hi]){
    c.strokeText(String(n),10,y(n)+3);c.fillText(String(n),10,y(n)+3);
  }
}
