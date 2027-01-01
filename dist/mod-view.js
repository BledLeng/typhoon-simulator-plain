import {computeDashboard,evaluate,fields} from './mod-program.js';
import {project} from './map-math.js';
import {say} from './i18n.js';

// Only vector paths and labels are retained. No extra viewport-sized canvas.
export function mapArt(mods){
  if(!mods.length)return null;
  const tau=2*Math.PI;
  const features=mods.flatMap(m=>m.features.map(f=>{
    let previous;
    const points=f.points.map(([x,y])=>{
      const p=project(x,y);
      if(previous!==undefined)p.x+=Math.round((previous-p.x)/tau)*tau;
      previous=p.x;
      return p;
    });
    return {...f,points};
  }));
  let key='',shapes=[];
  return (c,camera,w,h)=>{
    const now=[camera.x,camera.y,camera.scale,w,h].join(':');
    if(key!==now){
      key=now;shapes=[];
      for(const f of features){
        const p=f.points[0],turn=Math.round((camera.x-p.x)/tau)*tau;
        const path=new Path2D();
        let x,y,left=Infinity,right=-Infinity,top=Infinity,bottom=-Infinity;
        for(const point of f.points){
          const a=w/2+(point.x+turn-camera.x)*camera.scale,b=h/2+(point.y-camera.y)*camera.scale;
          if(x===undefined){x=a;y=b;path.moveTo(x,y)}else path.lineTo(a,b);
          left=Math.min(left,a);right=Math.max(right,a);top=Math.min(top,b);bottom=Math.max(bottom,b);
        }
        if(right<-20||left>w+20||bottom<-20||top>h+20)continue;
        if(f.type==='polygon')path.closePath();
        if(f.type==='point'){path.moveTo(x+4,y);path.arc(x,y,4,0,tau)}
        shapes.push({path,x,y,f});
      }
    }
    if(!shapes.length)return;
    c.save();c.setTransform(c.canvas.width/w,0,0,c.canvas.height/h,0,0);
    c.lineJoin=c.lineCap='round';c.font='600 12px system-ui';c.textAlign='center';
    for(const {f,x,y,path} of shapes){
      c.globalAlpha=f.opacity??.95;c.strokeStyle=c.fillStyle=f.color;c.lineWidth=f.width??2;
      if(f.type==='polygon'){c.globalAlpha*=.2;c.fill(path);c.globalAlpha=f.opacity??.95}
      if(f.type==='point'){c.fill(path);c.strokeStyle='#fff'}
      c.stroke(path);
      if(f.label){
        const label=say(f.label,f.labelEn||f.label);
        c.strokeStyle='#071934';c.fillStyle='white';c.lineWidth=3;
        c.strokeText(label,x,y-10);c.fillText(label,x,y-10);
      }
    }
    c.restore();
  };
}
function element(tag,text,cls){
  const el=document.createElement(tag);
  if(text!=null)el.textContent=text;
  if(cls)el.className=cls;
  return el;
}
function spark(rows,metric){
  const values=rows.map(r=>r[metric.key]).filter(Number.isFinite);
  if(values.length<2)return;
  const min=Math.min(...values),span=Math.max(...values)-min||1;
  const ns='http://www.w3.org/2000/svg';
  const svg=document.createElementNS(ns,'svg'),trace=document.createElementNS(ns,'path');
  svg.setAttribute('viewBox','0 0 300 50');svg.setAttribute('preserveAspectRatio','none');
  svg.setAttribute('aria-hidden','true');
  const duration=rows.at(-1).hour-rows[0].hour||1;
  const pos=h=>((h-rows[0].hour)*300/duration).toFixed(2);
  let move=true,path='';
  for(const r of rows){
    if(!Number.isFinite(r[metric.key])){move=true;continue}
    path+=(move?'M':'L')+pos(r.hour)+' '+(46-42*(r[metric.key]-min)/span).toFixed(1);move=false;
  }
  trace.setAttribute('d',path);trace.setAttribute('stroke',metric.color||'#126fe4');
  const marker=document.createElementNS(ns,'path');
  marker.setAttribute('d','M0 0V50');marker.setAttribute('stroke','currentColor');
  svg.append(trace,marker);
  return {svg,set:r=>marker.setAttribute('transform','translate('+pos(r.hour)+' 0)')};
}
export function showDashboard({mod,path,s,body,save,msg,sliders,signal}){
  const rows=computeDashboard(mod,path);
  if(!rows.length){msg(say('暂无有效观测。','No valid observations yet.'));return}
  const title=[s.trackCode,s.stormName].filter(Boolean).join(' ')||'#'+s.id;
  const grid=element('div',null,'metric-grid'),notes=element('div',null,'metric-alerts');
  const stamp=element('output'),range=element('input');
  const toolbar=element('div',null,'metric-toolbar');
  const csv=element('button',say('导出 CSV','Export CSV'));
  csv.type='button';
  csv.onclick=()=>{
    const cols=[...fields,...mod.metrics.map(m=>m.key)];
    const table=rows.map(r=>cols.map(k=>Number.isFinite(r[k])?String(+r[k].toFixed(5)):'').join(','));
    save(new Blob([[cols.join(','),...table].join('\r\n')],{type:'text/csv'}),mod.id+'.csv');
  };
  Object.assign(range,{type:'range',min:'0',max:String(rows.length-1),value:String(rows.length-1),step:'1',disabled:rows.length===1});
  range.setAttribute('aria-label',say('观测时次','Observation'));
  toolbar.append(element('strong',title),stamp,csv);
  if(mod.description)body.append(element('p',say(mod.description,mod.descriptionEn||mod.description)));
  body.append(toolbar,range,grid,notes);
  const widgets=mod.metrics.map(m=>{
    const card=element('article'),value=element('strong');
    card.append(element('span',say(m.label,m.labelEn||m.label)),value,element('small',m.unit||''));
    const plot=m.chart!==false&&spark(rows,m);
    if(plot)card.append(plot.svg);
    grid.append(card);
    return r=>{
      value.textContent=Number.isFinite(r[m.key])?r[m.key].toFixed(m.decimals??1):'—';
      plot?.set(r);
    };
  });
  range.oninput=()=>{
    const r=rows[+range.value];stamp.textContent='T+'+r.age.toFixed(1)+' h';
    for(const set of widgets)set(r);
    notes.replaceChildren();
    for(const a of mod.alerts||[])if(evaluate(a.when,r)){
      const note=element('p',say(a.text,a.textEn||a.text));
      note.style.borderColor=a.color||'#046dda';notes.append(note);
    }
  };
  sliders(body,signal);range.oninput();msg('');
}
