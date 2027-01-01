// Ordinary buttons use native taps, cancellation and keyboard activation.
// Only switches need a continuous drag preview before committing a value.
export function bindControlTracking(doc){
  const active=new Map(),blocked=new WeakSet();
  const selector='input[role=switch]';
  doc.addEventListener('pointerdown',e=>{
    const el=e.target;
    if(!el.matches?.(selector)||el.disabled||e.button!==0||!e.isPrimary||e.defaultPrevented)return;
    blocked.delete(el);
    active.set(e.pointerId,{el,r:el.getBoundingClientRect(),x:e.clientX,checked:el.checked,
      travel:Math.max(1,parseFloat(getComputedStyle(el).getPropertyValue('--switch-travel'))||el.offsetWidth-el.offsetHeight)});
    if(e.isTrusted)el.setPointerCapture(e.pointerId);
  });
  doc.addEventListener('pointermove',e=>{
    const g=active.get(e.pointerId);
    if(!g)return;
    const {el,x,travel}=g,dx=e.clientX-x;
    if(g.pos===undefined&&Math.abs(dx)<4)return;
    g.pos=Math.max(0,Math.min(travel,(g.checked?travel:0)+dx));
    el.style.setProperty('--switch-offset',g.pos+'px');
    el.style.setProperty('--switch-fill',(100*g.pos/travel)+'%');
    el.setAttribute('data-sliding','');
  },{passive:true});
  function finish(id,up){
    const g=active.get(id);
    if(!g)return;
    active.delete(id);
    const {el,r,pos,travel}=g;
    if(!up||pos!==undefined||up.clientX<r.left||up.clientX>r.right||up.clientY<r.top||up.clientY>r.bottom)
      blocked.add(el);
    el.removeAttribute('data-sliding');
    el.style.removeProperty('--switch-offset');
    el.style.removeProperty('--switch-fill');
    if(up&&pos!==undefined&&up.clientY>=r.top-14&&up.clientY<=r.bottom+14&&
       el.checked!==(pos>=travel/2)&&el.isConnected)el.click();
  }
  for(const type of ['pointerup','pointercancel','lostpointercapture']){
    doc.addEventListener(type,e=>finish(e.pointerId,e.type==='pointerup'?e:null),true);
  }
  const cancel=()=>{for(const id of active.keys())finish(id,null)};
  window.addEventListener('blur',cancel);
  doc.addEventListener('visibilitychange',()=>{if(doc.hidden)cancel()});
  doc.addEventListener('click',e=>{
    if(!e.detail||!blocked.delete(e.target))return;
    e.preventDefault();e.stopImmediatePropagation();
  },true);
}
