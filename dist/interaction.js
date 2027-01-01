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
    if(!bar.classList.contains('segmented'))bar.classList.add('segmented');
  }
  const refresh=()=>{if(!drag)position()};
  let viewport=innerWidth;
  const ro=new ResizeObserver(()=>{
    if(viewport!==innerWidth){
      viewport=innerWidth;
      bar.classList.add('relayout');
      drag=null;bar.removeAttribute('data-sliding');refresh();
      // Commit resized bounds without animating across a new layout.
      requestAnimationFrame(()=>bar.classList.remove('relayout'));
    }else refresh();
  });
  ro.observe(bar);for(const b of items)ro.observe(b);
  const mo=new MutationObserver(records=>{if(records.some(r=>r.target!==bar))refresh()});
  mo.observe(bar,{subtree:true,attributes:true,attributeFilter:['aria-pressed','aria-selected','class']});
  signal?.addEventListener('abort',()=>{ro.disconnect();mo.disconnect();fill.remove()},{once:true});
  // Measure once per gesture. The pill moves continuously, even across
  // gaps, but the expensive product change happens only on release.
  let ignoreClick=false;
  bar.addEventListener('click',e=>{
    if(!e.detail||!ignoreClick)return;
    ignoreClick=false;e.preventDefault();e.stopImmediatePropagation();
  },{signal,capture:true});
  bar.addEventListener('pointerdown',e=>{
    ignoreClick=false;
    if(!e.isPrimary||e.button!==0||bar.closest('#navigator'))return;
    const direct=e.target.closest('button');
    if(direct?.matches('[data-no-slider],:disabled'))return;
    const box=bar.getBoundingClientRect(),scale=box.width/bar.offsetWidth;
    if(!(scale>0))return;
    const pressX=(e.clientX-box.left)/scale+bar.scrollLeft;
    const pressY=(e.clientY-box.top)/(box.height/bar.offsetHeight);
    const b=direct||items.find(item=>!item.matches('[data-no-slider],:disabled')&&item.offsetWidth&&
      pressY>=item.offsetTop-4&&pressY<item.offsetTop+item.offsetHeight+4&&
      pressX>=item.offsetLeft-4&&pressX<=item.offsetLeft+item.offsetWidth+4);
    if(!b)return;
    const row=items.filter(item=>!item.hasAttribute('data-no-slider')&&item.offsetWidth&&item.offsetTop===b.offsetTop)
      .map(item=>({item,x:item.offsetLeft,w:item.offsetWidth,center:item.offsetLeft+item.offsetWidth/2}));
    if(row.length<2)return;
    bar.style.setProperty('--slide-start',row[0].x+'px');
    bar.style.setProperty('--slide-end',row.at(-1).x+row.at(-1).w+'px');
    drag={gap:!direct,id:e.pointerId,start:e.clientX,y:e.clientY,choice:b,row,box,scale,
      first:b.offsetLeft+b.offsetWidth/2,top:b.offsetTop,height:b.offsetHeight};
    // Preview immediately on contact, but do not change products until release.
    // A vertical scroll, capture loss or cancelled press restores selection.
    position(b);
  },{signal});
  function track(e){
    const g=drag,{row,box,scale}=g;
    const x=(e.clientX-box.left)/scale+bar.scrollLeft;
    const y=(e.clientY-box.top)/scale;
    const last=row.at(-1);
    const inside=y>=g.top&&y<=g.top+g.height&&x>=row[0].x&&x<=last.x+last.w;
    const hit=inside&&row.find((b,i)=>i===row.length-1||x<(b.x+b.w+row[i+1].x)/2);
    const choice=hit&&!hit.item.disabled?hit.item:null;
    if(choice&&choice!==g.choice&&e.isTrusted&&e.pointerType==='touch')android?.feedback?.(false);
    g.choice=choice;
    const cx=Math.max(row[0].center,Math.min(last.center,g.first+(e.clientX-g.start)/scale));
    const w=(hit||row.find(b=>b.item===selected())||row[0]).w;
    bar.style.setProperty('--slide-anchor',cx+'px');
    bar.style.setProperty('--sw',w+'px');
    bar.style.setProperty('--sx',Math.min(last.x+last.w-w,Math.max(row[0].x,cx-w/2))+'px');
    bar.style.setProperty('--sy',g.top+'px');
    bar.style.setProperty('--sh',g.height+'px');
  }
  bar.addEventListener('pointermove',e=>{
    if(e.pointerId!==drag?.id)return;
    if(!drag.sliding){
      const dx=Math.abs(e.clientX-drag.start),dy=Math.abs(e.clientY-drag.y);
      if(Math.max(dx,dy)<4)return;
      if(dy>dx){drag=null;ignoreClick=true;refresh();return}
      drag.sliding=ignoreClick=true;
      bar.setAttribute('data-sliding','');
      bar.setPointerCapture(e.pointerId);
    }
    track(e);
  },{signal});
  const end=e=>{
    if(e.pointerId!==drag?.id||(e.type==='lostpointercapture'&&e.target!==bar))return;
    const commit=(drag.sliding||drag.gap)&&e.type==='pointerup';
    if(commit&&drag.sliding)track(e);
    const choice=drag.choice;drag=null;
    bar.removeAttribute('data-sliding');
    if(commit&&choice&&choice!==selected())choice.click();
    refresh();
  };
  for(const type of ['pointerup','pointercancel','lostpointercapture'])bar.addEventListener(type,end,{signal});
  bar.addEventListener('pointerleave',e=>{
    if(drag?.id===e.pointerId&&!drag.sliding){drag=null;refresh()}
  },{signal});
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
    // A drag may begin mid-entry or during a cancelled drag's return.
    // Resolve calc()/percent translation from the actual painted position.
    const top=panel.getBoundingClientRect().top;
    panel.classList.add('pulling');
    const start=top-panel.getBoundingClientRect().top;
    grab={id:e.pointerId,y:e.clientY,dy:0,v:0,at:e.timeStamp,start};
    panel.style.translate='0 '+start+'px';
    handle.setPointerCapture(e.pointerId);
  });
  handle.addEventListener('pointermove',e=>{
    if(e.pointerId!==grab?.id)return;
    const dy=e.clientY-grab.y,dt=e.timeStamp-grab.at;
    if(dt>0)grab.v=.45*grab.v+.55*(dy-grab.dy)/dt;
    grab.dy=dy;grab.at=e.timeStamp;
    const offset=grab.start+dy;
    panel.style.translate='0 '+(offset>0?offset:-12*Math.tanh(-offset/48))+'px';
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
