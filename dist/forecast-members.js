import {memberColor} from './forecast-chart.js';
import {HORIZON,STEP} from './forecast.js';
import {say} from './i18n.js';

const code=id=>'#'+String(id).padStart(2,'0');
const kt=p=>Math.round(p.wind*3.6/1.852);
const label=(tag,cls,text='')=>Object.assign(document.createElement(tag),{className:cls,textContent:text});
const peak=route=>Math.max(20,...route.members.flatMap(m=>m.points.map(kt)));
const plain=(title,fn)=>Object.assign(label('button','',title),{type:'button',onclick:fn});

// The right-hand list is also a keyboard/touch alternative to hitting one
// of fifty overlapping polylines. Never interpolate a fix after track loss.
export function memberList(route,select,preview){
  const panel=label('section','member-panel'),head=label('div','member-heading');
  const all=plain(say('全部','All'),()=>select(null));
  const list=label('div','member-list');
  panel.ariaLabel=say('集合预报成员','Ensemble members');
  all.ariaLabel=say('显示全部 50 个成员','Show all 50 members');
  head.append(all,label('span','',say('风速走势','Trend')),label('span','','kt'),label('span','','hPa'));
  const title=label('div','member-title');
  const count=label('span','');
  title.append(label('strong','',say('集合成员','Members')),count);
  panel.append(title,head,list);
  const max=peak(route);
  let lastHour=-1,selected=null;
  const rows=route.members.map(m=>{
    const id=m.member,b=plain('',()=>select(id===selected?null:id));
    b.dataset.member=id;b.ariaPressed='false';
    b.style.setProperty('--run',memberColor(id));
    const name=label('span','member-name',code(id));
    const wind=label('strong',''),pressure=label('span','');
    const spark=document.createElementNS('http://www.w3.org/2000/svg','svg');
    spark.setAttribute('viewBox','0 0 90 23');spark.setAttribute('aria-hidden','true');
    const line=document.createElementNS(spark.namespaceURI,'polyline');
    line.setAttribute('points',m.points.map(p=>[1+88*p.h/HORIZON,22-20*kt(p)/max].join(',')).join(' '));
    const marker=document.createElementNS(spark.namespaceURI,'circle');
    marker.setAttribute('r','2.3');
    spark.append(line,marker);
    b.append(name,spark,wind,pressure);list.append(b);
    return {m,b,wind,pressure,marker};
  });
  list.addEventListener('keydown',e=>{
    const i=Number(e.target.dataset.member)-1;
    const next={ArrowUp:i-1,ArrowDown:i+1,Home:0,End:rows.length-1}[e.key];
    if(next==null)return;
    e.stopPropagation();e.preventDefault();
    rows[Math.max(0,Math.min(next,rows.length-1))].b.focus();
  });
  list.addEventListener('pointerover',e=>{
    const b=e.target.closest('button');
    if(b&&e.pointerType==='mouse'&&!e.buttons&&!b.contains(e.relatedTarget))preview(+b.dataset.member);
  });
  list.addEventListener('pointerleave',()=>preview(null));
  list.addEventListener('focusin',e=>{
    if(e.target.matches(':focus-visible'))preview(+e.target.dataset.member);
  });
  list.addEventListener('focusout',()=>preview(null));
  function update(lead,id,scroll=false){
    if(lead!==lastHour){
      lastHour=lead;
      count.textContent='+'+lead+' h   ·   '+(route.path[lead/STEP]?.count??0)+' / '+route.members.length;
      for(const {m,b,wind,pressure,marker} of rows){
        const p=m.points[lead/STEP];
        marker.setAttribute('visibility',p?'visible':'hidden');
        if(p){
          marker.setAttribute('cx',1+88*p.h/HORIZON);
          marker.setAttribute('cy',22-20*kt(p)/max);
        }
        wind.textContent=p?kt(p):'—';
        pressure.textContent=p?Math.round(p.pressure):'—';
        b.ariaLabel=code(m.member)+' · '+(p?wind.textContent+' kt · '+pressure.textContent+' hPa':say('追踪结束','Track ended'));
      }
    }
    if(selected!==id){
      if(selected)rows[selected-1].b.ariaPressed='false';
      if(id)rows[id-1].b.ariaPressed='true';
      selected=id;
    }
    all.ariaPressed=String(!id);
    if(scroll&&id){
      const b=rows[id-1].b;
      if(b.offsetTop<list.scrollTop||b.offsetTop+b.offsetHeight>list.scrollTop+list.clientHeight)
        list.scrollTop=b.offsetTop-(list.clientHeight-b.offsetHeight)/2;
    }
  }
  return {panel,update};
}

// A saved ensemble chart includes every run, independent of scroll position.
export function drawRoster(c,route,lead,selected,left){
  const max=peak(route),h=c.canvas.height,w=c.canvas.width-left;
  const step=(h-84)/route.members.length;
  c.save();c.translate(left,0);
  c.fillStyle='#0a223c';c.fillRect(0,0,w,h);
  c.textAlign='left';c.fillStyle='white';c.font='650 24px system-ui';
  c.fillText(say('集合成员','Members'),19,35);
  c.textAlign='right';c.font='500 22px system-ui';c.fillText('+'+lead+' h',w-20,35);
  c.fillStyle='#aec6da';c.font='500 18px system-ui';
  c.fillText('#',56,65);c.fillText('kt',w-118,65);c.fillText('hPa',w-20,65);
  c.textAlign='center';c.fillText(say('风速走势','Wind trend'),(w-90)/2,65);
  const x=p=>100+(w-290)*p.h/HORIZON;
  c.textBaseline='middle';c.font='550 19px system-ui';c.lineJoin='round';
  for(const [i,m] of route.members.entries()){
    const y=74+(i+.5)*step,p=m.points[lead/STEP],active=m.member===selected;
    if(active||i%2===0){
      c.fillStyle=active?'#066bcc':'#fff1';c.fillRect(0,y-step/2,w,step);
    }
    const color=memberColor(m.member);
    c.fillStyle=color;c.beginPath();c.arc(24,y,6,0,Math.PI*2);c.fill();
    c.fillStyle='#fff';c.textAlign='left';c.fillText(code(m.member),40,y);
    c.textAlign='right';c.fillText(p?kt(p):'—',w-118,y);c.fillText(p?Math.round(p.pressure):'—',w-20,y);
    const level=f=>y+step*(.37-.74*kt(f)/max);
    c.lineWidth=1.7;c.strokeStyle=active?'white':color;c.beginPath();
    for(const f of m.points)c.lineTo(x(f),level(f));
    c.stroke();
    if(p){c.beginPath();c.arc(x(p),level(p),2.8,0,Math.PI*2);c.fill()}
  }
  c.restore();
}
