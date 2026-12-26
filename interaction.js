import {android} from './device.js';

// Like CSS cubic-bezier: elapsed time is x, not the curve parameter.
// Used by projection and camera flights only, never drag or inertial scroll.
export function bezier(x1,y1,x2,y2){
  const at=(s,a,b)=>s*(3*(1-s)*((1-s)*a+s*b)+s*s);
  return time=>{
    if(time<=0||time>=1)return time<=0?0:1;
    let lo=0,hi=1;
    for(let i=0;i<17;i++){
      const s=(lo+hi)/2;
      if(at(s,x1,x2)<time)lo=s;else hi=s;
    }
    return at((lo+hi)/2,y1,y2);
  };
}

// Attach the secondary commands to the heading, rather than duplicating
// a main action in the document. The native button remains tabbable.
export function headingActions(heading,panel){
  const button=document.createElement('button');
  button.type='button';
  button.className='heading-disclosure';
  button.setAttribute('aria-controls',panel.id);
  button.append(...heading.childNodes);
  button.insertAdjacentHTML('beforeend','<svg aria-hidden="true" viewBox="0 0 16 16"><path d="m4 6 4 4 4-4"/></svg>');
  heading.append(button);
  const reveal=open=>{
    panel.hidden=!open;
    button.setAttribute('aria-expanded',String(open));
  };
  button.onclick=()=>reveal(panel.hidden);
  reveal(false);
  return reveal;
}

// In the option sheets, picking a row only changes the draft. The title
// swaps the readout for its command in the same space, keeping the panel
// anchored even when it opens next to a viewport edge.
export function optionSheet(root,selector,change){
  const title=root.querySelector('.option-title');
  const summary=root.querySelector('.option-summary');
  const items=[...root.querySelectorAll(selector)];
  const commands=[...root.querySelectorAll('.option-command')];
  let choice;
  function expand(open){
    title.setAttribute('aria-expanded',String(open));
    summary.hidden=open;
    commands.forEach((button,i)=>button.hidden=!open||(commands.length>1&&i!==items.indexOf(choice)));
  }
  function select(item){
    choice=item;
    for(const row of items)row.setAttribute('aria-pressed',String(row===item));
    expand(false);
    change(item);
  }
  title.onclick=()=>expand(title.getAttribute('aria-expanded')!=='true');
  for(const item of items)item.onclick=()=>select(item);
  select(items.find(el=>!el.disabled)??items[0]);
  return {
    reset(){
      if(choice.disabled)select(items.find(el=>!el.disabled)??items[0]);
      else select(choice);
    }
  };
}

// Controls keep their native buttons and keyboard focus. Only the background
// lozenge travels: hit bounds and text never move with the animation.
export function segments(bar,selector,signal){
  const items=[...bar.querySelectorAll('button')];
  // Give the moving surface a measurable box throughout width transitions.
  const fill=document.createElement('span');
  fill.className='segment-fill';
  fill.setAttribute('aria-hidden','true');
  bar.append(fill);
  const selected=()=>items.find(b=>b.matches(selector));
  let drag=null;
  function position(b=selected()){
    if(!b?.offsetWidth){bar.classList.remove('segmented');return}
    const s=bar.style;
    s.setProperty('--sx',b.offsetLeft+'px');s.setProperty('--sy',b.offsetTop+'px');
    s.setProperty('--sw',b.offsetWidth+'px');s.setProperty('--sh',b.offsetHeight+'px');
    bar.classList.add('segmented');
  }
  const refresh=()=>{if(!drag)position()};
  let viewport=innerWidth;
  const ro=new ResizeObserver(()=>{
    if(viewport!==innerWidth){
      viewport=innerWidth;
      bar.classList.add('relayout');
      drag=null;refresh();
      // Commit resized bounds without animating across a new layout.
      requestAnimationFrame(()=>bar.classList.remove('relayout'));
    }else refresh();
  });
  ro.observe(bar);for(const b of items)ro.observe(b);
  const mo=new MutationObserver(records=>{if(records.some(r=>r.target!==bar))refresh()});
  mo.observe(bar,{subtree:true,attributes:true,attributeFilter:['aria-pressed','aria-selected','class']});
  signal?.addEventListener('abort',()=>{ro.disconnect();mo.disconnect();fill.remove()},{once:true});
  // Horizontal slide commits once, on release. Moving off the control
  // cancels. Vertical movement stays available to the parent scroller.
  bar.addEventListener('pointerdown',e=>{
    const b=e.target.closest('button');
    if(!e.isPrimary||e.button!==0||!b||b.disabled||b.id==='layer-toggle')return;
    drag={id:e.pointerId,start:e.clientX,y:e.clientY,choice:b};
  },{signal});
  bar.addEventListener('pointermove',e=>{
    if(e.pointerId!==drag?.id)return;
    if(!drag.sliding){
      if(Math.abs(e.clientX-drag.start)<5)return;
      if(Math.abs(e.clientY-drag.y)>Math.abs(e.clientX-drag.start)){drag=null;return}
      drag.sliding=true;
      bar.setPointerCapture(e.pointerId);
    }
    const item=document.elementFromPoint(e.clientX,e.clientY)?.closest('button');
    const choice=items.includes(item)&&!item.disabled&&item.id!=='layer-toggle'?item:null;
    if(drag.choice===choice)return;
    if(choice&&e.isTrusted&&e.pointerType==='touch')android?.feedback?.(false);
    drag.choice=choice;
    position(choice??selected());
  },{signal});
  const end=e=>{
    if(e.pointerId!==drag?.id)return;
    const {choice,sliding}=drag;drag=null;
    if(sliding&&e.type==='pointerup'&&choice)choice.click();
    refresh();
  };
  for(const type of ['pointerup','pointercancel','lostpointercapture'])bar.addEventListener(type,end,{signal});
  // A mouse can leave without capture before clearing the drag threshold.
  bar.addEventListener('pointerleave',()=>{if(!drag?.sliding)drag=null},{signal});
  refresh();
}

export function sliders(root,signal){
  const update=el=>{
    if(!el.matches?.('input[type=range]'))return;
    // WebKit nests the thumb inside its track. Paint only the track
    // independently so a 6px clip cannot cut off the native thumb.
    let slot=el.parentElement;
    if(!slot.classList.contains('range-slot')){
      slot=document.createElement('span');
      slot.className='range-slot';
      el.before(slot);
      slot.append(el);
    }
    const lo=Number(el.min)||0,span=Number(el.max||100)-lo;
    const t=span>0?(el.valueAsNumber-lo)/span:0;
    slot.style.setProperty('--fill',Math.min(100,Math.max(0,t*100))+'%');
  };
  const sync=()=>root.querySelectorAll('input[type=range]').forEach(update);
  root.addEventListener('input',e=>update(e.target),{signal});
  sync();return sync;
}

// Grab only the title, never the scrollable list, slider, or Close button.
export function dragSheet(panel,handle,dismiss){
  const mobile=matchMedia('(max-width: 760px)');
  let grab;
  handle.addEventListener('pointerdown',e=>{
    if(!mobile.matches||!e.isPrimary||e.button!==0||panel.hasAttribute('aria-busy')||
      e.target.closest('button,input,select,a'))return;
    grab={id:e.pointerId,y:e.clientY,dy:0,v:0,at:e.timeStamp};
    handle.setPointerCapture(e.pointerId);
    panel.classList.add('pulling');
  });
  handle.addEventListener('pointermove',e=>{
    if(e.pointerId!==grab?.id)return;
    const dy=e.clientY-grab.y,dt=e.timeStamp-grab.at;
    if(dt>0)grab.v=.45*grab.v+.55*(dy-grab.dy)/dt;
    grab.dy=dy;grab.at=e.timeStamp;
    panel.style.translate='0 '+(dy>0?dy:-12*Math.tanh(-dy/48))+'px';
  });
  const end=e=>{
    if(e.pointerId!==grab?.id)return;
    const {dy,v,at}=grab;grab=null;
    const speed=e.timeStamp-at<90?v:0;
    panel.classList.remove('pulling');
    panel.style.removeProperty('translate');
    if(e.type==='pointerup'&&dy>22&&dy+Math.min(150,speed*120)>Math.min(124,panel.offsetHeight*.26)
      &&!panel.hasAttribute('aria-busy'))dismiss();
  };
  for(const type of ['pointerup','pointercancel','lostpointercapture'])handle.addEventListener(type,end);
}
