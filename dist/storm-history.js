import {pointOf} from './motion.js';
import {project} from './map-math.js';
import {say,t} from './i18n.js';
import {listSaves,readSave} from './save-store.js';

const kt=wind=>Math.round(wind*3.6/1.852);
const label=s=>[s.trackCode||s.lastInvestCode,s.stormName].filter(Boolean).join(' ')||'#'+s.id;
const norm=word=>word.toLowerCase().replace(/[\s·-]/g,'');
const stamp=h=>say('第 '+(Math.floor(h/24)+1)+' 天','Day '+(Math.floor(h/24)+1));
export function indexStorms(state) {
  const rows=[];
  for(const s of [...state.completed,...state.systems]){
    if(s.endHour==null&&!s.wasTropical&&!['disturbance','subtropical'].includes(s.kind))continue;
    rows.push({id:s.id,title:label(s),invest:s.lastInvestCode,wind:kt(s.peakWind??s.wind),
      start:s.tropicalStartHour??s.startHour??Math.max(0,state.hours-s.age),end:s.endHour??state.hours,reason:s.reason});
  }
  return rows.reverse();
}
export function pathOf(storm){
  if(storm.endHour!=null)return storm.track||[];
  return [...(storm.earlyTrack||[]),...storm.trail,[storm.lon,storm.lat,storm.wind,storm.lastTrail,storm.pressure]];
}
export function unwrapped(path) {
  let last;
  return path.map(([lon,lat,wind])=>{
    const p=project(lon,lat);
    if(last!==undefined)p.x+=2*Math.PI*Math.round((last-p.x)/(2*Math.PI));
    last=p.x;return {...p,wind};
  });
}

// Catalogs contain neither tracks nor observations. A selected archive is
// read without replacing the live simulation or touching its random streams.
export function historySearch(weather,dialog,query,list,results){
  let scope='all',saved=[],loading=false,failed=false,epoch=0;
  const tabs=dialog.querySelector('nav');
  const source=dialog.querySelector('#search-source');
  function reveal(open){
    tabs.hidden=!open;
    source.setAttribute('aria-expanded',String(open));
  }
  source.onclick=()=>reveal(tabs.hidden);
  function refresh(){
    for(const el of tabs.querySelectorAll('button[data-scope]')){
      el.textContent=el.dataset.scope==='all'?say('全部','All'):
        el.dataset.scope==='run'?say('本局历史','This run'):say('存档','Saves');
      el.setAttribute('aria-pressed',String(el.dataset.scope===scope));
      if(el.dataset.scope===scope)source.querySelector('span').textContent=el.textContent;
    }
    results();
  }
  async function load(){
    const seq=++epoch;
    saved=[];loading=true;failed=false;refresh();
    try{
      const slots=await listSaves();
      const legacy=[];
      for(const slot of slots){
        if(seq!==epoch||!dialog.open)return;
        if(slot.storms)saved.push({slot,rows:slot.storms});else legacy.push(slot);
      }
      if(!legacy.length)return;
      refresh();
      // Read legacy checkpoints one at a time, never hold multiple worlds.
      for(const slot of legacy){
        if(seq!==epoch||!dialog.open)return;
        try{
          const world=await readSave(slot);
          if(seq!==epoch||!dialog.open)return;
          saved.push({slot,rows:indexStorms(world.simulation.state)});
        }catch{if(seq===epoch)failed=true}
      }
    }catch{if(seq===epoch)failed=true}
    finally{if(seq===epoch&&dialog.open){loading=false;refresh()}}
  }
  tabs.onclick=e=>{
    if(!e.target.dataset.scope)return;
    scope=e.target.dataset.scope;reveal(false);refresh();query.focus({preventScroll:true});
  };
  dialog.addEventListener('close',()=>{if(!dialog.open){epoch++;saved=[]}});
  return {
    open(){scope='all';reveal(false);load()},
    get all(){return scope==='all'},
    append(key){
      const add=(row,slot)=>{
        const {title,id,start,end,wind,reason}=row;
        const source=slot?slot.name:say('本局','This run');
        const text=source+' · '+stamp(start)+' – '+stamp(end)+' · '+(reason?t(reason):say('存档时活动','Active at save'));
        if(!norm([title,row.invest,text,wind+' kt'].join(' ')).includes(norm(key)))return;
        const el=document.createElement('button'),name=document.createElement('span'),sub=document.createElement('small');
        el.dataset.result=`past:${slot?.id||'run'}:${id}`;
        el.className='history-result';name.textContent=title;sub.textContent=text;
        name.append(sub);el.append(name,wind+' kt');
        el.onclick=()=>{const origin=pointOf(el);dialog.close();weather.studio.openTrack(id,slot,origin)};
        list.append(el);
      };
      if(scope!=='saves')for(const row of indexStorms({completed:weather.sim.completed,systems:[]}))add(row);
      if(scope!=='run'){
        for(const {slot,rows} of saved)for(const row of rows)add(row,slot);
        if(loading||failed){
          const note=document.createElement('p');
          note.textContent=loading?say('读取存档索引…','Reading save index…'):say('部分存档无法读取','Some saves could not be read');
          list.append(note);
        }
      }
      if(!list.children.length&&!key&&scope!=='all')
        list.textContent=scope==='run'?say('本局还没有结束的气旋','No completed cyclones yet'):say('存档中没有气旋','No saved cyclones');
    }
  };
}

// A fitted Mercator view uses the same coastlines as the live map. Draw the
// land once per visible world so a date-line crossing stays a short arc.
export function trackMap(canvas,route,frames,[land,coast],onPick){
  const points=unwrapped(route),w=1320,h=644;
  canvas.width=w;canvas.height=h;
  if(!points.length){canvas.hidden=true;return ()=>{}}
  const xs=points.map(p=>p.x),ys=points.map(p=>p.y);
  const west=Math.min(...xs),east=Math.max(...xs),north=Math.min(...ys),south=Math.max(...ys);
  const cx=(west+east)/2,cy=(north+south)/2;
  const scale=Math.min((w-260)/Math.max(.12,east-west),(h-204)/Math.max(.095,south-north));
  const toXY=p=>[w/2+(p.x-cx)*scale,h/2+(p.y-cy)*scale];
  const base=document.createElement('canvas');base.width=w;base.height=h;
  const c=base.getContext('2d');
  const sea=c.createLinearGradient(0,0,0,h);
  sea.addColorStop(0,'#153c60');sea.addColorStop(1,'#081e35');
  c.fillStyle=sea;c.fillRect(0,0,w,h);
  const tau=2*Math.PI,half=w/(2*scale);
  for(let k=Math.floor((cx-half+Math.PI)/tau);k<=Math.floor((cx+half+Math.PI)/tau);k++){
    c.save();c.translate(w/2+(k*tau-cx)*scale,h/2-cy*scale);c.scale(scale,scale);
    c.fillStyle='#477670';c.fill(land,'evenodd');
    c.strokeStyle='#99beb0';c.lineWidth=1.6/scale;c.stroke(coast);c.restore();
  }
  c.strokeStyle='#e0f2ff18';c.lineWidth=1.4;
  for(let i=1;i<8;i++){
    c.beginPath();c.moveTo(i*w/8,0);c.lineTo(i*w/8,h);
    c.moveTo(0,i*h/4);c.lineTo(w,i*h/4);c.stroke();
  }
  c.lineCap='round';c.lineJoin='round';c.lineWidth=8;
  const ink=wind=>kt(wind)>=130?'#ff74b3':kt(wind)>=95?'#ff835e':kt(wind)>=64?'#ffca58':'#60ddff';
  for(let i=1;i<points.length;i++){
    c.strokeStyle=ink(points[i].wind);c.beginPath();
    c.moveTo(...toXY(points[i-1]));c.lineTo(...toXY(points[i]));c.stroke();
  }
  c.font='600 23px system-ui';c.textAlign='center';
  for(const [p,title,dy] of [[points[0],say('起点','Start'),42],[points.at(-1),say('末点','End'),-23]]){
    const [x,y]=toXY(p);
    c.fillStyle='#fff';c.beginPath();c.arc(x,y,9,0,tau);c.fill();
    c.lineWidth=6;c.strokeStyle='#071927bc';c.strokeText(title,x,y+dy);c.fillText(title,x,y+dy);
  }
  const ctx=canvas.getContext('2d');
  const loc=frames.map(({storm:s})=>{
    const p=project(s.lon,s.lat);
    p.x+=tau*Math.round((cx-p.x)/tau);
    return toXY(p);
  });
  canvas.onclick=e=>{
    if(!loc.length)return;
    const rect=canvas.getBoundingClientRect(),x=(e.clientX-rect.left)*w/rect.width,y=(e.clientY-rect.top)*h/rect.height;
    const d=loc.map(([i,j])=>(i-x)**2+(j-y)**2);
    onPick(d.indexOf(Math.min(...d)));
  };
  return i=>{
    ctx.drawImage(base,0,0);
    if(!loc[i])return;
    const [x,y]=loc[i];
    ctx.fillStyle='#fff3';ctx.beginPath();ctx.arc(x,y,31,0,tau);ctx.fill();
    ctx.beginPath();ctx.arc(x,y,16,0,tau);ctx.lineWidth=6;ctx.strokeStyle='white';
    ctx.fillStyle=ink(frames[i].storm.wind);ctx.fill();ctx.stroke();
  };
}
