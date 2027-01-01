// WebKit removes a modal and its backdrop immediately on close. Likewise
// a split view reparents its live buttons when hidden. Keep the real surface
// just for its own transitions (not child animations), cancellable on reopen.
const leaving=new WeakMap();

// Capture the invoker before a menu is removed, a sheet becomes inert, or
// a mobile control strip moves. Map taps are already in viewport coordinates.
const invokers=new WeakMap();
export function invokeFrom(control,item){
  const point=pointOf(item);
  if(!point)return control.click();
  invokers.set(control,point);
  try{control.click()}finally{invokers.delete(control)}
}
export function pointOf(source){
  if(!source)return null;
  if(invokers.has(source))return invokers.get(source);
  if(!source.getBoundingClientRect)return Number.isFinite(source.x+source.y)?{x:source.x,y:source.y}:null;
  const r=source.getBoundingClientRect();
  if(!r.width||!r.height)return null;
  return {x:r.left+r.width/2,y:r.top+r.height/2};
}
const anchors=new WeakMap();
export const trackedId=el=>anchors.get(el)?.id;
// Desktop sheets grow toward the usable side of the invoking control.
// Their near edge stays put while asynchronous rows or a filter arrive.
function dock(el,p){
  if(el.localName!=='dialog')return;
  const root=document.documentElement;
  if(!p||!(root.dataset.platform==='mac'||matchMedia('(min-width:761px) and (min-height:591px), (min-width:761px) and (pointer:fine)').matches)){
    delete el.dataset.dock;return;
  }
  const ctrl=p.parentControl??p.control;
  const box=ctrl?.closest('#overlay-tools,.home-actions')??ctrl;
  const r=box?.getBoundingClientRect();
  const hasBox=r?.width&&r?.height&&r.height<100;
  const width=el.offsetWidth;
  const beside=r?.height>=100&&r.left>=width+24&&box.id==='overlay-tools';
  const above=(hasBox?(r.top+r.bottom)/2:p.y)>innerHeight/2;
  const left=(hasBox?(r.left+r.right)/2:p.x)<innerWidth/2;
  const x=hasBox?(left?r.left:r.right):p.x;
  const y=hasBox?(above?r.top:r.bottom):p.y+(above?-20:20);
  const offset=above?innerHeight-y:y;
  const minSpace=el.matches('#studio.forecast')?810:el.matches('#studio:is(.plates,.observatory,.track)')?690:0;
  const edge=Math.max(0,Math.round(offset+8));
  const side=beside?'beside':above?'above':'below';
  if(el.dataset.dock!==side)el.dataset.dock=side;
  el.style.setProperty('--dock-width',width+'px');
  el.style.setProperty('--dock-x',Math.round(beside?r.left-8-width:left?x:x-width)+'px');
  const safe=above?'var(--bottom)':'var(--top)';
  const opposite=above?'var(--top)':'var(--bottom)';
  el.style.setProperty('--dock-edge',beside?'var(--top)':minSpace?
    'clamp('+safe+','+edge+'px,100dvh - '+opposite+' - '+minSpace+'px)':edge+'px');
}
// Keep the unscaled origin in viewport coordinates. An observation can
// move on every painted frame; following it must not force a DOM layout.
export function moveAnchor(el,point){
  const a=anchors.get(el);
  if(!a||!point||!Number.isFinite(point.x+point.y))return;
  if(point.x===a.x&&point.y===a.y)return;
  a.x=point.x;a.y=point.y;
  el.style.transformOrigin=(a.x-a.left)+'px '+(a.y-a.top)+'px';
}
export function place(el){
  const p=anchors.get(el);
  if(!p)return;
  const source=p.control&&pointOf(p.control);
  if(source){p.x=source.x;p.y=source.y}
  dock(el,p);
  // getBoundingClientRect already includes the animated scale. Remove
  // the previous pivot's contribution (even at scale zero, no inverse).
  // CSS centring, safe areas and a sheet's independent translate remain.
  const r=el.getBoundingClientRect(),s=getComputedStyle(el);
  const scale=s.transform==='none'?1:new DOMMatrixReadOnly(s.transform).a;
  const [ox,oy]=s.transformOrigin.split(' ').map(parseFloat);
  p.left=r.left-(1-scale)*ox;p.top=r.top-(1-scale)*oy;
  el.style.transformOrigin=(p.x-p.left)+'px '+(p.y-p.top)+'px';
}
let sizes;
function observe(el){
  if(!sizes){
    sizes=new ResizeObserver(resize);
    window.addEventListener('resize',()=>{
      for(const surface of document.querySelectorAll('dialog[open],#environment-panel:not([hidden]),#environment-editor:not([hidden])'))place(surface);
    });
  }
  sizes.observe(el);
}
function resize(entries){
  for(const {target:el} of entries){
    if(!el.isConnected||!el.getClientRects().length){sizes.unobserve(el);anchors.delete(el);continue}
    place(el);
  }
}
export function anchor(surface,source,id,parentControl){
  const p=pointOf(source);
  if(!p){
    anchors.delete(surface);sizes?.unobserve(surface);dock(surface,null);
    surface.style.removeProperty('transform-origin');return;
  }
  if(source?.getBoundingClientRect&&!invokers.has(source))p.control=source;
  p.id=id;
  p.parentControl=parentControl;
  anchors.set(surface,p);place(surface);observe(surface);
}
export function anchorPopover(surface,button){
  surface.addEventListener('beforetoggle',e=>{
    if(e.newState!=='open'){place(surface);return}
    const p=pointOf(button);
    // Native toggle steps can run their microtask checkpoint before
    // :popover-open matches. Seed the point now; layout resolves it.
    if(p){anchors.set(surface,{...p,control:button});observe(surface)}
    queueMicrotask(()=>{if(surface.matches(':popover-open'))anchor(surface,button)});
  });
}
export function keep(surface){
  leaving.delete(surface);
  surface.removeAttribute('data-leaving');
}
export function retire(surface,finish){
  if(leaving.has(surface))return;
  if(!surface.getAnimations||surface.ownerDocument.hidden)return finish();
  place(surface);
  surface.setAttribute('data-leaving','');
  const pending=surface.getAnimations().filter(a=>a.transitionProperty);
  const done=()=>{
    if(leaving.get(surface)!==done)return;
    keep(surface);
    finish();
  };
  leaving.set(surface,done);
  if(!pending.length)done();
  else Promise.allSettled(pending.map(a=>a.finished)).then(done);
}
export function present(dialog,source){
  const p=pointOf(source),reversing=leaving.has(dialog);
  const replacing=dialog.open&&!reversing&&dialog.id==='studio';
  keep(dialog);
  dialog.addEventListener('cancel',onCancel);
  if(replacing)dialog.setAttribute('data-seed','');
  if(!dialog.open)dialog.showModal();
  // A picker row may disappear. Expand from it, but lay out the full
  // instrument beside the launcher, not below the last row's old y.
  const parent=replacing&&anchors.get(dialog);
  if(!reversing)anchor(dialog,source?.getBoundingClientRect&&!invokers.has(source)&&source.getClientRects().length?source:p,
    undefined,parent?.parentControl??parent?.control);
  if(replacing)dialog.removeAttribute('data-seed');
}
function onCancel(event){
  if(event.defaultPrevented)return;
  event.preventDefault();
  dismiss(event.currentTarget);
}
export function dismiss(dialog){
  if(!dialog?.open)return;
  retire(dialog,()=>dialog.close());
}
