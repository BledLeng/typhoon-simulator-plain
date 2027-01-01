import {say} from './i18n.js';

// Move the actual observation into the viewer. No second render, second GL
// context, screenshot, or discrepancy between the zoomed view and the PNG.
export function bindViewer(trigger,canvas,stop,signal,readCaption){
  trigger.append(canvas);
  trigger.setAttribute('aria-label',say('放大查看云图','View full image'));
  trigger.setAttribute('aria-haspopup','dialog');
  trigger.onclick=()=>{
    stop();
    const modal=document.createElement('dialog');
    modal.id='plate-viewer';
    modal.setAttribute('aria-label',trigger.getAttribute('aria-label'));
    modal.innerHTML='<div class="photo-controls"><button type="button" autofocus><svg viewBox="0 0 24 24"><path d="m6 6 12 12M18 6 6 18"/></svg></button>'+
      '<button type="button"><svg viewBox="0 0 24 24"><circle cx="10" cy="10" r="7"/><path d="m15 15 6 6M7 10h6M10 7v6"/></svg></button></div>';
    const [close,scale]=modal.querySelectorAll('button');
    const caption=readCaption?.();
    if(caption){
      const line=document.createElement('div');
      line.className='photo-caption';
      line.innerHTML='<div><strong></strong><small></small></div><div><strong></strong><small></small></div>';
      const [name,product,values,type]=line.querySelectorAll('strong,small');
      name.textContent=caption.title;
      product.textContent=caption.subtitle;
      values.textContent=caption.wind+' kt';
      type.textContent=caption.pressure+' mb'+(caption.manual?say(' · 手填',' · Manual'):'');
      modal.append(line);
      modal.setAttribute('aria-label',[name,product,values,type].map(el=>el.textContent).join(', '));
    }
    close.ariaLabel=say('返回出图','Back to export');
    const motion=!matchMedia('(prefers-reduced-motion:reduce)').matches;
    let x=0,y=0,z=1,w,h,sw,sh,points=new Map(),closing=false,released=false,tap,last,flight;
    const clamp=(n,r)=>Math.min(r,Math.max(-r,n));
    const pose=()=>`translate3d(${x}px,${y}px,0) scale(${z})`;
    function render(ease=false){
      const from=canvas.style.transform;
      x=clamp(x,Math.max(0,(w*z-sw)/2));
      y=clamp(y,Math.max(0,(h*z-sh)/2));
      canvas.style.transform=pose();
      modal.classList.toggle('show-caption',z===1&&sh-h>230);
      scale.ariaLabel=z>1?say('适合屏幕','Fit image'):say('放大','Zoom in');
      scale.classList.toggle('expanded',z>1);
      if(ease&&motion)animate(from,pose(),240,z===1);
    }
    function fit(){
      if(closing)return;
      flight?.cancel();points.clear();tap=last=null;
      sw=modal.clientWidth;sh=modal.clientHeight;
      const ratio=Math.min(sw/canvas.width,sh/canvas.height);
      w=canvas.width*ratio;h=canvas.height*ratio;
      modal.style.setProperty('--photo-height',h+'px');
      canvas.style.width=w+'px';canvas.style.height=h+'px';
      render();
    }
    function thumbnail(){
      const b=trigger.getBoundingClientRect(),s=Math.min(b.width/w,b.height/h);
      return `translate3d(${b.x+(b.width-sw)/2}px,${b.y+(b.height-sh)/2}px,0) scale(${s})`;
    }
    function animate(a,b,duration,returning=false){
      flight?.cancel();
      const easing=returning?'cubic-bezier(.33,.05,.39,1)':'cubic-bezier(.18,.84,.23,1)';
      return flight=canvas.animate([{transform:a},{transform:b}],{duration,easing});
    }
    function interrupt(){
      if(!flight?.pending&&flight?.playState!=='running')return;
      // Catch the moving photo where it actually is, not at the old
      // destination. An entrance smaller than the viewport fits at 1×.
      const m=new DOMMatrix(getComputedStyle(canvas).transform);
      flight.cancel();
      x=m.e;y=m.f;z=Math.max(1,m.a);render();
    }
    function release(){
      if(released)return;
      released=closing=true;
      flight?.cancel();
      window.removeEventListener('resize',fit);
      signal.removeEventListener('abort',release);
      canvas.removeAttribute('style');
      trigger.append(canvas);trigger.style.height='';
      modal.close();modal.remove();
    }
    function leave(){
      if(closing)return;
      closing=true;
      if(!motion){release();return}
      const back=animate(getComputedStyle(canvas).transform,thumbnail(),235,true);
      modal.animate([{opacity:1},{opacity:0}],{duration:235,easing:'ease-in'});
      back.onfinish=release;
    }
    function zoom(value,cx=0,cy=0,dx=0,dy=0,ease=false){
      const next=Math.min(7,Math.max(1,value));
      x=cx+(x-cx)*next/z+dx;y=cy+(y-cy)*next/z+dy;
      z=next;render(ease);
    }
    const toggle=(a=0,b=0)=>zoom(z>1?1:Math.max(2,canvas.width/w),a,b,0,0,true);
    close.onclick=leave;scale.onclick=()=>{if(!closing){interrupt();toggle()}};
    modal.oncancel=e=>{e.preventDefault();leave()};
    modal.addEventListener('image-command',({detail})=>{
      if(closing)return;
      interrupt();
      if(detail==='zoom-in')zoom(z*1.5,0,0,0,0,true);
      else if(detail==='zoom-out')zoom(z/1.5,0,0,0,0,true);
      else if(detail==='reset')zoom(1,0,0,0,0,true);
    });
    modal.onkeydown=e=>{
      if(closing||!['+','=','-','0','ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(e.key))return;
      interrupt();
      if(e.key==='+'||e.key==='=')zoom(z*1.5);
      else if(e.key==='-')zoom(z/1.5);
      else if(e.key==='0')zoom(1);
      else if(e.key.startsWith('Arrow')){
        x+=(Number(e.key==='ArrowLeft')-Number(e.key==='ArrowRight'))*60;
        y+=(Number(e.key==='ArrowUp')-Number(e.key==='ArrowDown'))*60;
        render();
      }
      e.preventDefault();
    };
    modal.addEventListener('wheel',e=>{
      e.preventDefault();
      if(closing)return;
      interrupt();zoom(z*Math.exp(-e.deltaY*(e.ctrlKey?.01:.002)),e.clientX-sw/2,e.clientY-sh/2);
    },{passive:false});
    function grip(){
      const [a,b]=points.values();
      return !b?a:{x:(a.x+b.x)/2,y:(a.y+b.y)/2,r:Math.max(1,Math.hypot(a.x-b.x,a.y-b.y))};
    }
    const point=e=>({x:e.clientX-sw/2,y:e.clientY-sh/2,t:e.timeStamp});
    modal.onpointerdown=e=>{
      if(closing||e.target.closest('button')||e.button!==0||points.size>=2)return;
      modal.setPointerCapture(e.pointerId);
      points.set(e.pointerId,point(e));tap=points.size===1?point(e):null;
      if(points.size>1)last=null;
      interrupt();
    };
    modal.onpointermove=e=>{
      if(!points.has(e.pointerId)||closing)return;
      const a=grip();points.set(e.pointerId,point(e));const b=grip();
      if(tap&&Math.hypot(b.x-tap.x,b.y-tap.y)>7)tap=last=null;
      zoom(b.r?z*b.r/a.r:z,a.x,a.y,b.x-a.x,b.y-a.y);
    };
    modal.onpointerup=modal.onpointercancel=modal.onlostpointercapture=e=>{
      if(!points.delete(e.pointerId)||closing)return;
      const p=point(e);
      if(e.type==='pointerup'&&tap&&p.t-tap.t<360){
        if(last&&p.t-last.t<310&&Math.hypot(last.x-p.x,last.y-p.y)<24){
          toggle(p.x,p.y);last=null;
        }else last=p;
      }
      tap=null;
    };
    trigger.style.height=trigger.getBoundingClientRect().height+'px';
    document.body.append(modal);modal.prepend(canvas);modal.showModal();
    fit();
    if(motion)animate(thumbnail(),pose(),320);
    window.addEventListener('resize',fit);
    signal.addEventListener('abort',release,{once:true});
  };
}
