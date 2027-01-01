import {forecastInput,MEMBERS,HORIZON,STEP} from './forecast.js';
import {bins,colors,chart,trace,overlay} from './forecast-chart.js';
import {memberList,drawRoster} from './forecast-members.js';
import {observationDate,stormTitle} from './sounder-chart.js';
import {say} from './i18n.js';
import {formatCoordinate} from './map-math.js';
import {segments,sliders} from './interaction.js';

let cached;
const names=()=>({
  track:say('预报路径','Track'),members:say('集合路径','Tracks'),passage:say('经过概率','Passage')
});
const el=(tag,cls='',text='')=>Object.assign(document.createElement(tag),{className:cls,textContent:text});
const action=(label,fn)=>Object.assign(el('button','',label),{type:'button',onclick:fn});
const stamp=(f,h=0)=>{
  const {date,time}=observationDate({...f,hour:f.hour+h});
  return date+'  '+time+' UTC';
};
const kt=n=>Math.round(n*3.6/1.852);
function compute(sim,s,signal,progress){
  const key=[s.id,s.trackCode,s.stormName,sim.hours,sim.env.revision,sim.rng.state(),
    ...sim.systems.flatMap(v=>[v.id,v.wind,v.pressure,v.lon,v.lat,v.u,v.v])].join(':');
  if(cached?.key===key&&cached.storm===s)return Promise.resolve(cached.result);
  const input=forecastInput(sim,s.id);
  return new Promise((resolve,reject)=>{
    const worker=new Worker(new URL('./forecast-worker.js',import.meta.url),{type:'module'});
    function end(){
      worker.terminate();signal.removeEventListener('abort',cancel);
    }
    const cancel=()=>{end();reject(new DOMException('Closed','AbortError'))};
    signal.addEventListener('abort',cancel,{once:true});
    worker.onerror=e=>{end();reject(Error(e.message||'Forecast worker'))};
    worker.onmessage=({data})=>{
      if(data.error){end();reject(Error(data.error));return}
      if(data.progress!=null){progress(data.progress);return}
      const result={...data.result,hour:input.hour,seasonDay:input.env.seasonDay,track:input.track,
        storm:{id:s.id,trackCode:s.trackCode,stormName:s.stormName}};
      cached={key,storm:s,result};
      end();resolve(result);
    };
    worker.postMessage(input);
  });
}

function legend(box,mode){
  box.replaceChildren();
  const item=(label,cls,color)=>{
    const entry=el('span','key '+cls,label);
    if(color)entry.style.setProperty('--ink',color);
    box.append(entry);
  };
  if(mode==='passage'){
    for(let i=0;i<bins.length;i++)item(bins[i]+'%', 'bin',colors[i]);
    return;
  }
  item(say('已走路径','Past'),'past');
  if(mode==='members'){
    item(say('50 个成员','50 members'),'runs');
    item(say('控制','Control'),'control');
  }else item(say('约 ⅔ 成员','≈ ⅔ of members'),'cone');
  item(say('集合平均','Mean'),'mean');
}

export async function analyze({mod,game,s,signal,body,paths,save,msg,share,actions,onShare,pin}){
  const pending=el('div','forecast-pending'),label=el('strong','',stormTitle({storm:s}));
  const bar=el('progress'),status=el('span');
  bar.max=MEMBERS;bar.value=0;bar.ariaLabel=say('集合预报进度','Ensemble progress');
  pending.append(label,bar,status);body.append(pending);
  const progress=n=>{
    bar.value=n;status.textContent=say('模拟推演','Simulating')+'   '+n+' / '+MEMBERS;
  };
  progress(0);
  msg(say('已暂停 · 独立推演，不改变本局。','Paused · Independent of your run.'));
  let route;
  try{route=await compute(game.sim,s,signal,progress)}
  catch(e){
    if(signal.aborted)return;
    console.error('Forecast',e);
    pending.remove();msg(say('无法完成预测，请关闭后重试。','Forecast unavailable. Close and retry.'));return;
  }
  if(signal.aborted)return;
  pending.remove();
  const products=names(),menu=el('div','choices forecast-tabs'),grid=el('div','forecast-grid');
  const figure=el('div','forecast-figure'),map=el('canvas'),key=el('div','forecast-key');
  const region=el('div','forecast-region'),tip=el('span','forecast-tip');
  const info=el('div','forecast-data'),valid=el('div','forecast-valid');
  let mode=mod.products[0],pressure=false,scheduled=0,lead=HORIZON;
  map.id='forecast-map';map.setAttribute('role','img');tip.hidden=true;
  map.dataset.members=route.members.length;map.dataset.control=route.control.points.length;
  tip.setAttribute('role','status');
  region.append(map,tip);
  const title=el('strong','',stormTitle(route)),issued=el('span','',say('起报 ','Issued ')+stamp(route));
  const intro=el('div','forecast-origin');intro.append(title,issued);
  menu.setAttribute('role','group');menu.ariaLabel=say('预测产品','Forecast products');
  figure.append(menu,region,key);
  grid.append(figure,info);body.append(intro,grid);
  const timer=el('div','forecast-time'),range=el('input');
  Object.assign(range,{type:'range',id:'forecast-hour',min:0,max:HORIZON,step:STEP,value:HORIZON});
  range.ariaLabel=say('预报时效','Forecast lead time');
  const leadLabel=el('strong'),date=el('span');
  valid.append(leadLabel,date);
  const step=dir=>action(dir<0?'‹':'›',()=>{
    range.value=Number(range.value)+dir*STEP;range.dispatchEvent(new Event('input',{bubbles:true}));
  });
  const back=step(-1),next=step(1);
  back.ariaLabel=say('上一个时次','Previous time');next.ariaLabel=say('下一个时次','Next time');
  timer.append(back,range,next);
  const table=el('dl','forecast-values');
  const row=label=>{
    const cell=el('dd');
    table.append(el('dt','',label),cell);return cell;
  };
  const center=row(say('平均中心','Mean centre')),spread=row(say('分散半径','Spread radius'));
  const remaining=row(say('在追成员','Tracked')),coast=row(say('截至此时登陆','Made landfall'));
  const trend=el('div','forecast-trend'),graph=el('canvas'),band=el('small','forecast-band');
  const metric=p=>action(p?say('中心气压','Pressure'):say('最大风速','Wind'),()=>{pressure=p;updateMetrics()});
  const wind=metric(false),pres=metric(true);trend.append(wind,pres);
  graph.id='forecast-graph';graph.setAttribute('role','img');
  let chosen=null,hover=null;
  const project=action('',()=>{
    const id=chosen?.member;
    pin(route,overlay(route,id),id);
  });
  project.id='forecast-pin';project.className='primary';
  const metrics=el('div','forecast-metrics');
  metrics.append(trend,graph,band);
  info.append(valid,timer,project,table,metrics);
  function updateMetrics(){
    const point=route.path[lead/STEP];
    wind.ariaPressed=String(!pressure);pres.ariaPressed=String(pressure);
    for(const [b,v] of [[wind,point?kt(point.wind)+' kt':'—'],[pres,point?Math.round(point.pressure)+' hPa':'—']]){
      let n=b.querySelector('strong');
      if(!n){n=el('strong');b.append(n)}
      n.textContent=v;
    }
    const limits=point?(pressure?Math.round(point.pressureLow)+'–'+Math.round(point.pressureHigh)+' hPa':
      kt(point.low)+'–'+kt(point.high)+' kt'):'—';
    band.textContent=say('集合平均','Mean')+'  ·  P10 – P90   ·   '+limits;
    trace(graph,route,lead,pressure);
    graph.ariaLabel=(pressure?pres:wind).textContent+' · '+band.textContent;
  }
  const sync=sliders(timer,signal);
  const mobile=matchMedia('(max-width:760px)');
  const code=id=>'#'+String(id).padStart(2,'0');
  function select(member,hour,scroll=false){
    hover=null;chosen=member?{member,hour}:null;
    roster.update(lead,member,scroll);pinLabel();
    cancelAnimationFrame(scheduled);draw();
  }
  function preview(member){
    if(chosen||member===(hover?.member??null))return;
    hover=member?{member}:null;
    if(!scheduled)scheduled=requestAnimationFrame(draw);
  }
  const roster=memberList(route,select,preview);
  function pinLabel(){
    project.textContent=chosen?say('显示成员 ','Map ')+code(chosen.member):say('显示预报路径','Map forecast');
  }
  function layout(){
    const members=mod.products.includes('members');
    grid.classList.toggle('ensemble',members);
    if(members){
      if(mobile.matches){figure.append(roster.panel);grid.append(info);timer.after(project)}
      else{figure.append(info);grid.append(roster.panel);region.append(project)}
    }
    pinLabel();
  }
  let paint;
  function resizeChart(){
    const adaptive=grid.classList.contains('ensemble')&&!mobile.matches;
    const box=adaptive?{w:region.clientWidth,h:region.clientHeight}:undefined;
    if(box&&(!box.w||!box.h))return;
    paint=chart(map,route,paths,mobile.matches,box);
  }
  const observe=new ResizeObserver(()=>{
    if(signal.aborted||mobile.matches||!grid.classList.contains('ensemble'))return;
    if(region.clientWidth*2===map.width&&region.clientHeight*2===map.height)return;
    resizeChart();cancelAnimationFrame(scheduled);draw();
  });
  function draw(){
    scheduled=0;
    if(signal.aborted||!paint)return;
    tip.hidden=true;
    const pick=hover||chosen;
    paint.render(mode,lead,pick);
    map.ariaLabel=title.textContent+' · '+products[mode]+' · +'+lead+'h';
    if(pick){
      const run=route.members[pick.member-1],h=Math.min(lead,pick.hour??lead);
      const p=run.points[h/STEP]??run.points.at(-1);
      tip.textContent=code(pick.member)+'  ·  +'+p.h+' h  ·  '+kt(p.wind)+' kt  ·  '+Math.round(p.pressure)+' hPa'+
        (p.h<h?say(' · 已结束',' · Ended'):'');
      tip.hidden=false;
      map.ariaLabel+=' · '+tip.textContent;
    }
  }
  function update(immediate=false){
    lead=range.valueAsNumber;
    if(chosen)chosen.hour=undefined;
    const point=route.path[lead/STEP];
    leadLabel.textContent='+'+lead+' h';date.textContent=stamp(route,lead);
    range.setAttribute('aria-valuetext',leadLabel.textContent+' · '+date.textContent);
    back.disabled=!lead;next.disabled=lead===HORIZON;
    center.textContent=point?formatCoordinate(point.lon,point.lat):say('均已停止追踪','No tracks');
    spread.textContent=point?Math.round(point.radius)+' km':'—';
    remaining.textContent=(point?.count||0)+' / '+MEMBERS;
    coast.textContent=route.members.filter(m=>m.landfall?.h<=lead).length+' / '+MEMBERS;
    sync();
    roster.update(lead,chosen?.member??null);
    updateMetrics();
    // The first image and a change of product are discrete: commit them
    // with the labels, even if WebKit suspended rAF in an occluded window.
    if(immediate===true||document.hidden){
      cancelAnimationFrame(scheduled);draw();
    }else if(!scheduled)scheduled=requestAnimationFrame(draw);
  }
  for(const name of mod.products){
    const button=action(products[name],()=>{
      mode=name;
      for(const b of menu.querySelectorAll('button'))b.ariaPressed=String(b===button);
      refresh();
    });
    button.ariaPressed=String(name===mode);button.dataset.mode=name;menu.append(button);
  }
  if(mod.products.length>1)segments(menu,'[aria-pressed=true]',signal);
  function refresh(){
    hover=null;pinLabel();
    legend(key,mode);
    const details=mode==='track'?say('白色范围为各时次约 ⅔ 成员中心的包络，不是风圈。','Shading encloses about ⅔ of tracked centres at each lead, not the wind field.'):
      mode==='members'?say('点路径或右侧编号锁定成员，点「全部」恢复。','Select a track or a number. Choose All to reset.'):
      say('截至所选时刻，中心经过 120 km 内的成员比例。点击地图查看。','Share of members passing within 120 km by the selected time. Tap to inspect.');
    msg(say('游戏模拟 · 非气象预报。','Simulation, not a weather forecast. ')+details);
    update(true);
  }
  range.addEventListener('input',update,{signal});
  graph.onclick=e=>{
    const r=graph.getBoundingClientRect();
    range.value=(e.clientX-r.left)/r.width*HORIZON;update();
  };
  map.onclick=e=>{
    const r=map.getBoundingClientRect();
    const read=paint.probe((e.clientX-r.left)/r.width,(e.clientY-r.top)/r.height);
    if(mode==='members')return select(read.member??null,read.fix?.h,true);
    tip.textContent=formatCoordinate(read.longitude,read.latitude)+(read.chance==null?'':'   ·   '+Math.round(read.chance)+'%');
    tip.hidden=false;
  };
  mobile.addEventListener('change',()=>{layout();resizeChart();update(true)},{signal});
  signal.addEventListener('abort',()=>{observe.disconnect();cancelAnimationFrame(scheduled)},{once:true});
  layout();resizeChart();refresh();observe.observe(region);
  const button=action(say('保存预测图','Save forecast chart'),()=>{
    // Render a clean chart, never a transient hover or the phone's cropped viewport.
    const plot=document.createElement('canvas'),out=document.createElement('canvas');
    const members=mode==='members';
    chart(plot,route,paths,false,{ratio:members?3:2}).render(mode,lead,chosen);
    out.width=plot.width+(members?458:0);out.height=plot.height+124;
    const c=out.getContext('2d');
    c.drawImage(plot,0,0);c.fillStyle='#0a253f';c.fillRect(0,plot.height,out.width,124);
    c.fillStyle='white';c.font='600 24px system-ui';
    const run=chosen&&route.members[chosen.member-1].points[lead/STEP];
    const member=chosen?'   '+code(chosen.member)+'   '+(run?kt(run.wind)+' kt   '+Math.round(run.pressure)+' hPa':say('已结束','Ended')):'';
    c.fillText([products[mode]+member,say('集合平均','Mean'),remaining.textContent,wind.querySelector('strong').textContent,
      pres.querySelector('strong').textContent].join('   ·   '),24,plot.height+36);
    c.font='500 21px system-ui';
    c.fillText('Circling   ·   '+say('游戏模拟 · 非气象预报','Simulation · Not a weather forecast'),24,plot.height+102);
    let x=24;
    for(const item of key.children){
      c.fillStyle=getComputedStyle(item).getPropertyValue('--ink').trim()||'#fff';
      c.fillRect(x,plot.height+55,18,12);c.fillStyle='white';
      c.fillText(item.textContent,x+26,plot.height+69);
      x+=46+c.measureText(item.textContent).width;
    }
    if(members)drawRoster(c,route,lead,chosen?.member,plot.width);
    out.toBlob(blob=>{if(blob&&!signal.aborted)save(blob,'Circling-'+s.id+'-'+mode+'-'+lead+'h.png')});
  });
  button.className='option-command';button.id='forecast-save';
  actions.append(button);share.hidden=false;onShare(()=>{actions.scrollTop=0});
}
