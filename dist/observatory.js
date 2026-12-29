import {say} from './i18n.js';
import {segments} from './interaction.js';
import {bindViewer} from './plate-viewer.js';
import {sensors,warmAnalysis} from './warm-core.js';
import {drawSounder,observationDate,stormTitle} from './sounder-chart.js';

const el=(tag,cls='',text='')=>Object.assign(document.createElement(tag),{className:cls,textContent:text});
const fmt=f=>(f.storm.wind*3.6/1.852).toFixed(1)+' kt · '+f.storm.pressure.toFixed(1)+' hPa';
function scanView({mod,signal,controls,stage,canvas}){
  const picker=el('div','choices');
  picker.setAttribute('role','group');picker.ariaLabel=say('探测仪','Sounder');
  const rows=el('dl','sounder-values');
  const labels=['Quality',say('最暖异常','Peak anomaly'),say('峰值层','Peak level'),say('足迹宽度','Footprint'),say('中心偏距','Center miss')];
  const cells=labels.map(v=>{
    const d=el('dd');rows.append(el('dt','',v),d);return d;
  });
  const explain=el('small','qc-note'),view=el('button','inspect-scan');
  view.type='button';stage.append(view);
  bindViewer(view,canvas,()=>{},signal);
  view.ariaLabel=say('放大查看暖心图','Enlarge warm-core sounding');
  controls.append(picker,rows,explain);
  let sensor=mod.products[0],f,chart,token=0;
  function draw(){
    if(!f||signal.aborted)return;
    cancelAnimationFrame(token);token=0;
    chart=warmAnalysis(f,sensor);
    drawSounder(canvas,f,chart);
    const values=[chart.quality+'/100 · '+chart.label,(chart.signal>=0?'+':'')+chart.signal.toFixed(2)+' K',
      chart.peak+' hPa',chart.g.pitch.toFixed(1)+' km',chart.miss.toFixed(1)+' km'];
    cells.forEach((d,i)=>d.textContent=values[i]);
    const notes=[];
    if(chart.limited)notes.push(say('缺少完整内核记录，可信度受限。','Missing inner-core records limit confidence.'));
    if(chart.underresolved)notes.push(say('眼径小于扫描足迹。','Eye smaller than the beam.'));
    if(chart.signal<.5)notes.push(say('暖心信号不明显。','No distinct warm core.'));
    if(chart.opacity>.62)notes.push(say('深对流散射较强。','Deep convection affects this scan.'));
    explain.textContent=notes.join(' ')||say('质量反映扫描覆盖及信号强弱，并非气旋等级。','Quality reflects beam coverage and signal, not intensity.');
    canvas.dataset.product=sensor;
    canvas.dataset.quality=chart.quality;
    canvas.ariaLabel=sensors[sensor].name+' · '+stormTitle(f)+' · '+values.join(', ');
  }
  for(const name of mod.products){
    const b=el('button','',sensors[name].name);
    b.type='button';b.ariaPressed=String(name===sensor);
    b.onclick=()=>{
      if(sensor===name)return;
      sensor=name;
      for(const child of picker.querySelectorAll('button'))child.ariaPressed=String(child===b);
      draw();
    };
    picker.append(b);
  }
  if(mod.products.length>1)segments(picker,'[aria-pressed=true]',signal);
  signal.addEventListener('abort',()=>cancelAnimationFrame(token),{once:true});
  return {select(frame){
    f=frame;
    if(!chart)draw();
    else if(!token)token=requestAnimationFrame(draw);
  },name:()=>sensor,flush:()=>{if(token)draw()}};
}

export async function observe({mod,frames,index,body,signal,share,actions,sliders,title,save,msg,onShare,paths}){
  if(!frames.length){msg(say('没有保存可用观测。','No observations available.'));return}
  const warm=mod.engine==='warm-core';
  const grid=el('div','plate-grid observing'),controls=el('div','reading');
  const stage=el('div','scan-stage'),canvas=el('canvas');
  const info=el('div','scan-meta'),name=el('strong'),model=el('span');
  info.append(name,model);controls.append(info);
  grid.append(stage,controls);body.append(grid);
  const opts={mod,signal,controls,stage,canvas,paths};
  const tilt=warm?null:await import('./incline.js');
  if(signal.aborted)return;
  const renderer=warm?scanView(opts):tilt.inclinedView(opts);
  const slot=el('div','scan-timer');
  const slider=el('input'),stamp=el('output');
  Object.assign(slider,{type:'range',min:0,max:frames.length-1,step:1,value:index,id:'scan-index'});
  slider.ariaLabel=say('观测时间','Observation time');
  stamp.setAttribute('for',slider.id);
  slot.append(stamp);
  if(frames.length>1)slot.append(slider);
  controls.append(slot);
  const sync=sliders(controls,signal);
  let frame;
  function select(){
    frame=frames[slider.valueAsNumber]??frames[0];
    const t=observationDate(frame);
    name.textContent=stormTitle(frame);
    model.textContent=fmt(frame);
    stamp.textContent=t.date+'  '+t.time+' UTC';
    slider.setAttribute('aria-valuetext',stamp.textContent);
    sync();renderer.select(frame);
  }
  slider.addEventListener('input',select,{signal});select();
  const saveImage=el('button','option-command',say('保存图片','Save image'));
  const label=el('div','option-summary');
  saveImage.id='scan-save';saveImage.type='button';
  actions.append(label,saveImage);share.hidden=false;
  onShare(()=>{
    const surface=renderer.canvas??canvas;
    label.textContent=surface.width+' × '+surface.height+' · PNG';
    actions.scrollTop=0;
  });
  saveImage.onclick=()=>{
    renderer.flush();
    const id=String(frame.storm.trackCode||frame.storm.id).replace(/[^a-z0-9-]/gi,'');
    const file='Circling-'+id+'-'+renderer.name()+'-'+Math.round(frame.hour*60)+'.png';
    (renderer.canvas??canvas).toBlob(blob=>{
      if(signal.aborted)return;
      if(blob)save(blob,file);
      else msg(say('导出失败。','Export failed.'));
    });
  };
  msg(warm?say('模拟微波探测 · 风压来自模型，非卫星实测。','Simulated microwave sounding. Wind and pressure are model values.')
    :say('根据观测云层重建，非三维实测。','Relief from simulated cloud columns, not a 3D measurement.'));
}
