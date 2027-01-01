import {anchor,place} from './motion.js';
// Anchored to a button or a map point. CSS handles overflow on short screens.
export class PopupMenu {
  constructor(element, selector, choose, onClose, navigation = selector) {
    this.element = element;
    this.selector = selector;
    this.onClose = onClose;
    element.addEventListener('click', event => {
      const item = event.target.closest(selector);
      if (!item) return;
      this.close();
      choose(item);
    });
    element.addEventListener('keydown', event => {
      if (event.target.matches('input') || !['ArrowDown','ArrowUp','Home','End'].includes(event.key)) return;
      const items = [...element.querySelectorAll(navigation)].filter(el=>!el.hidden&&!el.disabled);
      if(!items.length)return;
      const i = items.indexOf(document.activeElement);
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length-1
        : (i + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
      event.preventDefault(); items[next].focus();
    });
  }
  get isOpen() { return !this.element.hidden; }
  // A click opens the menu as usual. A press held on its trigger can flow
  // directly into a single selection; scrolling an open menu stays native.
  bindTrigger(button,toggle,activate=toggle){
    let hold,swallow=false;
    const mark=item=>{
      this.highlight?.classList.remove('tracking');
      this.highlight=item;
      item?.classList.add('tracking');
    };
    const reveal=()=>{
      if(!hold||hold.opened)return;
      hold.opened=true;
      if(!this.isOpen)toggle();
    };
    button.addEventListener('click',e=>{
      if(e.detail&&swallow){swallow=false;return}
      activate();
    });
    button.addEventListener('pointerdown',e=>{
      if(e.button!==0||!e.isPrimary)return;
      swallow=false;
      hold={id:e.pointerId,x:e.clientX,y:e.clientY,timer:setTimeout(reveal,235)};
      button.setPointerCapture(e.pointerId);
    });
    const hit=e=>{
      const option=document.elementFromPoint(e.clientX,e.clientY)?.closest(this.selector);
      return option&&!option.disabled&&this.element.contains(option)?option:null;
    };
    button.addEventListener('pointermove',e=>{
      if(e.pointerId!==hold?.id)return;
      if(Math.hypot(e.clientX-hold.x,e.clientY-hold.y)<7&&!hold.dragged)return;
      hold.dragged=true;reveal();mark(this.isOpen?hit(e):null);
    });
    const release=e=>{
      if(e.pointerId!==hold?.id)return;
      clearTimeout(hold.timer);
      const {opened,dragged}=hold;
      hold=null;mark(null);
      if(!opened)return;
      swallow=true;
      if(!this.isOpen)return;
      const choice=dragged&&e.type==='pointerup'?hit(e):null;
      if(choice)choice.click();
      else if(dragged||e.type!=='pointerup')this.close();
    };
    for(const type of ['pointerup','lostpointercapture','pointercancel'])button.addEventListener(type,release);
  }
  open(x, y, trigger, above = y) {
    const el = this.element, gap = 8;
    this.trigger = trigger;
    el.hidden = false;
    const style=getComputedStyle(document.documentElement);
    const inset=side=>Math.max(gap,parseFloat(style.getPropertyValue('--inset-'+side))||0);
    const bottom=innerHeight-inset('bottom');
    const rect=trigger?.getBoundingClientRect();
    const rail=trigger?.id==='layer-toggle'&&trigger.closest('#navigator');
    // Align the menu to the outer pill, not the inset touch target. On
    // phones the pill is at the lower left; on wide maps it ends the top bar.
    const bar=trigger?.closest('.map-shell > #products')?.getBoundingClientRect();
    if(bar){
      above=bar.top;
      y=bar.bottom;
    }
    const anchored=rect&&trigger.id!=='map';
    const below=bottom-y-gap,upper=above-inset('top')-gap;
    // A long list scrolls on the available side of its trigger. Never
    // cover the button, or derive the origin from the animated rectangle.
    if(anchored)el.style.maxHeight=Math.min(560,rail?bottom-inset('top'):Math.max(upper,below))+'px';
    const width=el.offsetWidth,height=el.offsetHeight;
    const left=rail?rail.getBoundingClientRect().right+gap:bar
      ? ((rect.left+rect.right)/2<innerWidth/2?bar.left:bar.right-width) : x;
    const desired=rail?rect.top+(rect.height-height)/2:height>below&&upper>below?above-height-gap:y+gap;
    el.style.left=Math.max(inset('left'),Math.min(left,innerWidth-width-inset('right')))+'px';
    el.style.top=Math.max(inset('top'),Math.min(desired,bottom-height))+'px';
    anchor(el,anchored?trigger:{x,y});
    const focus = el.querySelector('.option-title,[aria-checked="true"],[aria-selected="true"],input') || el.querySelector('button');
    focus?.focus({preventScroll:true});
    if(focus)el.scrollTop=focus.offsetTop-(el.clientHeight-focus.offsetHeight)/2;
  }
  close() {
    if (!this.isOpen) return;
    const restore = this.element.contains(document.activeElement);
    place(this.element);
    this.highlight?.classList.remove('tracking');this.highlight=null;
    this.element.hidden = true;
    this.onClose?.();
    if (restore) this.trigger?.focus({preventScroll:true});
  }
}
