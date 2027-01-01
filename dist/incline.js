import {SlantView,SoftwareSlant} from './slant-render.js';
import {cell,quiet,reduced,flashEnergy,enableRoll,distantRoll} from './thunder.js';
import {prefs,savePrefs} from './preferences.js';
import {say} from './i18n.js';

const rad=Math.PI/180,clamp=(x,a,b)=>Math.max(a,Math.min(x,b));
const el=(tag,cls='',text='')=>Object.assign(document.createElement(tag),{className:cls,textContent:text});
const angle=x=>x-360*Math.floor((x+180)/360);
const directions=()=>say('左右拖动旋转，上下拖动倾斜，双指或滚轮缩放。','Drag to rotate or tilt. Pinch or scroll to zoom.');

// Playback and camera share one display callback. Neither advances the
// simulation, mutates its random state nor starts a second render loop.
export function inclinedView({canvas,controls,stage,paths,signal}){
  const container=stage.closest('dialog'),tools=el('div','slant-tools'),options=el('div','slant-options');
  const ranges=el('div','slant-ranges'),hint=el('small','slant-hint',directions());
  let frame,layer,base,textureSpan,loaded,job,timer,activeScene,roll,rumble=false;
  let software=false,transient=quiet,flash,serial=0;
  let t0=0,angle0=0,auto=false,lastTime=0,advance=null;
  const small=matchMedia('(max-width:740px)');
  const pose={heading:-12,tilt:38,zoom:1},dest={...pose};
  const inputs={};
  const initial={...pose};
  const pointers=new Map();
  const listen=(node,name,fn,opts={})=>node.addEventListener(name,fn,{signal,...opts});
  function request(){
    if(!job&&!signal.aborted&&!document.hidden)job=requestAnimationFrame(tick);
  }
  function stopOrbit(){
    auto=false;orbit.ariaPressed='false';
  }
  function move(heading,tilt,zoom){
    stopOrbit();dest.heading=heading;dest.tilt=clamp(tilt,0,56);dest.zoom=clamp(zoom,1,8);
    request();
  }
  function button(target,label,run,state){
    const b=el('button','',label);b.type='button';
    if(state!==undefined)b.ariaPressed=String(state);
    listen(b,'click',run);target.append(b);return b;
  }
  function range(key,label,lo,hi,step){
    const row=el('label'),cap=el('span','',label),input=el('input'),out=el('output');
    Object.assign(input,{type:'range',min:lo,max:hi,step,value:pose[key],id:'slant-'+key});
    input.ariaLabel=label;out.setAttribute('for',input.id);
    listen(input,'input',()=>{
      const value=input.valueAsNumber;
      stopOrbit();
      dest[key]=key==='heading'?dest.heading+angle(value-dest.heading):value;
      if(reduced())pose[key]=dest[key];request();
    });
    row.append(cap,out,input);ranges.append(row);inputs[key]={input,out};
  }
  range('heading',say('方位','Heading'),-180,180,1);
  range('tilt',say('倾角','Tilt'),0,56,1);
  range('zoom',say('缩放','Zoom'),1,8,.05);
  const orbit=button(tools,say('环绕','Orbit'),()=>{
    auto=!auto;orbit.ariaPressed=String(auto);t0=performance.now();angle0=dest.heading;request();
  },false);
  button(tools,say('俯视','Overhead'),()=>move(0,0,dest.zoom));
  button(tools,say('复位','Reset'),()=>move(dest.heading+angle(initial.heading-dest.heading),initial.tilt,1));
  const lightning=button(options,say('云内闪电','Lightning'),()=>{
    const enabled=!prefs.lightning;
    savePrefs({lightning:enabled});lightning.ariaPressed=String(enabled);
    clearBolt();
    if(enabled)arm(400);
    else{rumble=false;thunder.ariaPressed='false'}
    request();
  },prefs.lightning);
  const thunder=button(options,say('远雷','Thunder'),async()=>{
    if(rumble){
      rumble=false;roll?.();roll=null;
    }else{
      const ready=await enableRoll();
      if(signal.aborted)return;
      if(!ready){hint.textContent=say('此设备无法播放远雷音效。','Thunder audio is unavailable.');return}
      rumble=true;
      if(!prefs.lightning){savePrefs({lightning:true});lightning.ariaPressed='true'}
      arm(440);
    }
    thunder.ariaPressed=String(rumble);
  },false);
  function clearBolt(){
    clearTimeout(timer);roll?.();roll=null;flash=null;transient=quiet;
  }
  function arm(delay){
    clearTimeout(timer);
    if(!frame||!prefs.lightning||signal.aborted||document.hidden||reduced())return;
    timer=setTimeout(()=>{
      const strike=cell(frame,++serial);
      if(!strike||document.hidden||signal.aborted)return;
      const [x,y]=strike;
      if(Math.hypot(x,y)<.37*base/pose.zoom){
        flash={strike,start:performance.now()};
        if(rumble)roll=distantRoll();
        request();
      }
      arm(8500+Math.random()*12500);
    },delay);
  }
  controls.append(tools,ranges,options,hint);
  stage.append(canvas);
  const expand=button(stage,say('展开','Expand'),()=>{
    const large=container.classList.toggle('slant-large');
    expand.textContent=large?say('收起','Collapse'):say('展开','Expand');
    expand.ariaExpanded=String(large);
    request();
  });
  expand.className='slant-expand';expand.ariaExpanded='false';
  let anchor;
  function rebase(){
    const [a,b]=pointers.values();
    if(a)anchor={...dest,...a,d:b?Math.max(2,Math.hypot(a.x-b.x,a.y-b.y)):0};
  }
  function bind(c){
    c.tabIndex=0;c.ariaLabel=directions();
    listen(c,'pointerdown',e=>{
      if(e.button!==0||pointers.size>1)return;
      c.setPointerCapture(e.pointerId);stopOrbit();
      pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});rebase();
    });
    listen(c,'pointermove',e=>{
      if(!pointers.has(e.pointerId))return;
      pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});
      const [a,b]=pointers.values();
      if(b)move(anchor.heading,anchor.tilt,anchor.zoom*Math.hypot(a.x-b.x,a.y-b.y)/anchor.d);
      else move(anchor.heading+(a.x-anchor.x)*158/c.clientWidth,anchor.tilt+(a.y-anchor.y)*74/c.clientHeight,anchor.zoom);
    });
    for(const name of ['pointerup','pointercancel','lostpointercapture'])
      listen(c,name,e=>{pointers.delete(e.pointerId);rebase()});
    listen(c,'wheel',e=>{
      e.preventDefault();
      move(dest.heading,dest.tilt,dest.zoom*Math.exp(-e.deltaY*(e.deltaMode?.08:.0028)));
    },{passive:false});
    listen(c,'dblclick',()=>move(dest.heading+angle(initial.heading-dest.heading),initial.tilt,1));
    listen(c,'keydown',e=>{
      const {heading:h,tilt:t,zoom:z}=dest;
      const keys={ArrowRight:[h+8,t,z],ArrowLeft:[h-8,t,z],ArrowUp:[h,t-4,z],ArrowDown:[h,t+4,z],
        '+':[h,t,z*1.25],'=':[h,t,z*1.25],'-':[h,t,z/1.25],Home:[0,0,1]};
      if(Object.hasOwn(keys,e.key)){e.preventDefault();move(...keys[e.key])}
    });
  }
  bind(canvas);

  function fallback(){
    layer?.dispose();
    // A context cannot change from WebGL to Canvas2D on the same element.
    const prior=canvas;
    canvas=el('canvas');prior.replaceWith(canvas);bind(canvas);
    layer=new SoftwareSlant(canvas,paths);software=true;loaded=null;
  }
  function updateInputs(){
    for(const [key,{input,out}] of Object.entries(inputs)){
      const value=key==='heading'?angle(dest[key]):dest[key];
      const text=key==='zoom'?value.toFixed(2)+'×':Math.round(value)+'°';
      if(text===out.textContent)continue;
      out.textContent=text;
      if(Math.abs(input.valueAsNumber-value)>.001)input.value=value;
      input.setAttribute('aria-valuetext',text);
      input.parentElement.style.setProperty('--fill',(100*(value-input.min)/(input.max-input.min))+'%');
    }
  }
  function draw(){
    const narrow=small.matches,large=container.classList.contains('slant-large');
    const portrait=large&&narrow&&innerHeight>innerWidth;
    // Keep native pixels on pause/export. During playback the lighting
    // pass needs only the displayed size, not a 2K offscreen plate.
    const moving=!!advance;
    const w=software?(portrait?600:large?1120:narrow?672:864):moving?(portrait?720:large?1408:narrow?768:1024):portrait?960:large?1920:narrow?960:1344;
    const h=Math.round(w*(portrait?clamp((innerHeight*.87-112)/Math.max(1,innerWidth-30),.72,1.8):.625));
    // Cover the far corners at maximum tilt and any heading. Reuse the
    // current texture until a zoom actually crosses a resolution band.
    const aspect=h/w,border=2*Math.hypot(.5,aspect*.5/Math.cos(56*rad))/(1-.29*Math.min(1,aspect)*Math.sin(56*rad));
    const full=frame.span*6371*Math.cos(frame.storm.lat*rad)*.625;
    const span=Math.min(base,(full-48)/border)/pose.zoom;
    const need=border*span+48;
    const target=Math.min(full,need*1.065);
    const size=(portrait?h:large?1:0)+(moving?10000:0);
    if(loaded!==frame||textureSpan+.01<need||textureSpan>target*1.58||activeScene!==size){
      textureSpan=target;
      layer.prepare(frame,target,moving?(large?1088:narrow?704:896):(large?1504:narrow?960:1344));
      loaded=frame;activeScene=size;
    }
    layer.draw({heading:pose.heading*rad,tilt:pose.tilt*rad,span},w,h,transient);
    canvas.dataset.render=software?'cpu':'gpu';
    canvas.dataset.hour=frame.hour;
  }
  function render(){
    if(!layer){
      try{layer=new SlantView(canvas,paths,frame.seed)}
      catch{fallback()}
    }
    try{draw()}
    catch(error){
      if(software)throw error;
      fallback();draw();
    }
  }

  function tick(now){
    job=0;
    if(signal.aborted||document.hidden||!frame)return;
    const prior=frame;
    advance?.(now,software);
    if(auto)dest.heading=angle0+(now-t0)*.0048;
    const dt=Math.max(1,Math.min(52,now-lastTime||16));
    lastTime=now;
    let unsettled=false;
    const catchUp=reduced()?1:1-Math.exp(-dt/(pointers.size?38:79));
    for(const key in dest){
      pose[key]+=(dest[key]-pose[key])*catchUp;
      if(Math.abs(dest[key]-pose[key])>(key==='zoom'?.001:.02))unsettled=true;
      else pose[key]=dest[key];
    }
    if(flash){
      const t=(now-flash.start)/1000;
      if(t>.68){flash=null;transient=quiet}
      else{
        transient=flash.strike.slice();
        transient[3]*=flashEnergy(t);
      }
    }
    updateInputs();
    if(!advance||prior!==frame||unsettled||auto||flash||!loaded)render();
    if(unsettled||auto||flash||advance)request();
  }
  listen(document,'visibilitychange',()=>{
    clearBolt();cancelAnimationFrame(job);job=0;
    if(document.hidden){stopOrbit();return}
    arm(4400);request();
  });
  listen(window,'resize',request);
  listen(small,'change',()=>{loaded=null;request()});
  signal.addEventListener('abort',()=>{
    clearBolt();cancelAnimationFrame(job);job=0;pointers.clear();layer?.dispose();
    container.classList.remove('slant-large');
  },{once:true});
  return {
    animate(callback){advance=callback;request()},
    select(next){
      frame=next;
      if(!advance)clearBolt();
      const s=frame.storm,available=frame.span*6371*Math.cos(s.lat*rad);
      base=Math.min(available*.30,Math.max(610,Math.min(1910,frame.radius*1.92)));
      serial=(Math.abs((s.id||1)*31+Math.round(frame.hour*2))%997);
      if(!loaded){
        updateInputs();render();
      }else if(!advance)request();
      if(!advance)arm(3700+Math.random()*6500);
    },
    name:()=>'2.5d',
    get canvas(){return canvas},
    flush(){render()}
  };
}
