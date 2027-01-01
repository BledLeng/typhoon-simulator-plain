import {PopupMenu} from './popup-menu.js';
import {keep,retire,invokeFrom} from './motion.js';
import {say} from './i18n.js';

let current=null;
const choices=new WeakMap();
export const menuOpen=()=>!!current;
export function closeGameMenu(){
  if(!current)return false;
  current.close();return true;
}
const icon=d=>'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="'+d+'"/></svg>';
const check=icon('m4 12 5 5L20 6');

// Use the same press-drag-release and keyboard navigation as the layer
// picker. The top layer escapes G2 clipping; keep it in its owning modal
// so that the document's inert background never includes the list.
class Menu extends PopupMenu{
  constructor(button,role,choose){
    const panel=document.createElement('div');
    panel.className='game-menu surface';
    panel.setAttribute('role',role);
    panel.popover='manual';panel.hidden=true;
    panel.id=button.id+'-menu';
    super(panel,'.game-item',item=>choose(item.dataset.value,item));
    this.anchor=button;
    button.setAttribute('aria-haspopup',role);
    button.setAttribute('aria-expanded','false');
    panel.addEventListener('keydown',e=>{
      // Type-ahead (including an unmatched H) belongs to the popup,
      // never to an action on the game underneath it.
      e.stopPropagation();
      if(e.key.length!==1||e.ctrlKey||e.metaKey||e.altKey||e.key===' ')return;
      const now=performance.now();
      this.prefix=(now-this.typed<650?this.prefix:'')+e.key.toLowerCase();
      this.typed=now;
      const item=[...panel.querySelectorAll('.game-item')].find(b=>b.textContent.trim().toLowerCase().startsWith(this.prefix));
      if(item){e.preventDefault();item.focus()}
    });
  }
  get isOpen(){return current===this}
  build(rows){
    const panel=this.element;
    panel.replaceChildren();
    for(const [value,text,mark,shortcut,group] of rows){
      const b=document.createElement('button');
      b.type='button';b.tabIndex=-1;b.className='game-item';b.dataset.value=String(value);
      if(group)b.classList.add('section-start');
      if(panel.getAttribute('role')==='listbox'){
        const selected=this.anchor.value===String(value);
        b.setAttribute('role','option');b.setAttribute('aria-selected',String(selected));
        b.innerHTML=check;
      }else{
        b.setAttribute('role','menuitem');
        if(typeof mark==='string')b.innerHTML=mark;
        else if(mark)b.append(mark.cloneNode(true));
      }
      const label=document.createElement('span');label.textContent=text;b.append(label);
      if(shortcut){
        const key=document.createElement('kbd');key.textContent=shortcut;b.append(key);
      }
      panel.append(b);
    }
  }
  show(rows,label,point){
    if(this.isOpen)return this.close();
    closeGameMenu();
    const trigger=this.anchor,el=this.element;
    const modal=trigger.closest('dialog[open]');
    keep(el);el.inert=false;this.prefix='';
    el.ariaLabel=label;this.build(rows);
    (modal||document.body).append(el);
    current=this;
    trigger.setAttribute('aria-expanded','true');trigger.setAttribute('aria-controls',el.id);
    el.hidden=false;el.showPopover();
    const r=trigger.getBoundingClientRect();
    if(point)super.open(point.x,point.y,document.getElementById('map'));
    else super.open(r.left,r.bottom,trigger,r.top);
    const controller=this.controller=new AbortController();
    const options={capture:true,signal:controller.signal};
    const close=()=>this.close();
    window.addEventListener('keydown',e=>{
      if(e.key==='Escape'||e.key==='Tab'){
        if(e.key==='Escape')e.preventDefault();
        e.stopImmediatePropagation();this.close();
      }else if(el.contains(e.target)&&e.key==='Shift')e.stopPropagation();
    },options);
    window.addEventListener('pointerdown',e=>{
      if(el.contains(e.target)||trigger.contains(e.target))return;
      close();
      if(e.target.id==='map'&&e.button===0){e.preventDefault();e.stopImmediatePropagation()}
    },options);
    window.addEventListener('focusin',e=>{
      if(!el.contains(e.target)&&!trigger.contains(e.target))close();
    },options);
    window.addEventListener('resize',close,options);
    window.addEventListener('blur',close,{signal:controller.signal});
    window.addEventListener('scroll',e=>{
      if(e.target===window||el.contains(e.target))return;
      // A scroll that brought the button into view can be delivered after
      // the click. Dismiss only if the anchor has actually moved since open.
      const now=trigger.getBoundingClientRect();
      if(point||Math.abs(now.left-r.left)>.5||Math.abs(now.bottom-r.bottom)>.5)close();
    },options);
    modal?.addEventListener('close',close,options);
  }
  close(){
    if(!this.isOpen)return;
    current=null;this.controller.abort();
    const el=this.element,b=this.anchor;
    b.setAttribute('aria-expanded','false');b.removeAttribute('aria-controls');
    this.highlight?.classList.remove('tracking');this.highlight=null;
    if(el.contains(document.activeElement))this.trigger.focus({preventScroll:true});
    el.inert=true;
    retire(el,()=>{if(el.matches(':popover-open'))el.hidePopover();el.hidden=true;el.remove()});
  }
}
export function setChoice(button,value){
  const menu=choices.get(button);
  const row=menu.rows.find(r=>String(r[0])===String(value))||menu.rows[0];
  button.value=String(row[0]);
  button.textContent=row[1];
}
export function setChoices(button,rows,value=button.value){
  let menu=choices.get(button);
  if(!menu){
    button.type='button';button.classList.add('choice-trigger');
    menu=new Menu(button,'listbox',key=>{
      if(button.value===key)return;
      setChoice(button,key);
      for(const event of ['input','change'])button.dispatchEvent(new Event(event,{bubbles:true}));
    });
    choices.set(button,menu);
    const open=()=>menu.show(menu.rows,button.ariaLabel||button.labels?.[0]?.innerText||button.textContent);
    menu.bindTrigger(button,open);
    button.addEventListener('keydown',e=>{
      if(!['ArrowUp','ArrowDown'].includes(e.key))return;
      e.preventDefault();if(!menu.isOpen)open();
    });
  }
  menu.close();menu.rows=rows;
  setChoice(button,value);
}

export function bindMapMenu(map,button,home,getGame){
  const get=id=>document.getElementById(id);
  const menu=new Menu(button,'menu',(id,item)=>invokeFrom(get(id),item));
  function show(point){
    const game=getGame();
    if(!game||document.querySelector('dialog[open]'))return;
    game.layerMenu.close();game.menu.close();
    const paused=game.paused;
    const commands=[
      ['pause',paused?say('继续模拟','Resume'):say('暂停模拟','Pause'),'P'],
      ['find',say('搜索','Search'),'K',true],
      ['layer-toggle',say('图层','Layers'),'L'],
      ['environment-edit-toggle',say('环境设置','Environment'),'E'],
      ['ranking-toggle',say('气旋排行榜','Leaderboard'),''],
      ['info-toggle',game.clouds.hideInfo?say('显示地图信息','Show map info'):say('隐藏地图信息','Hide map info'),'⇧R'],
      ['zoom-in',say('放大','Zoom in'),'+',true],['zoom-out',say('缩小','Zoom out'),'−'],
      ['reset',say('全球全览','World view'),'0'],
      ['open-settings',say('设置','Settings'),',',true],
      ['open-home',say('返回首页','Home'),'']
    ];
    const mac=/Mac/.test(navigator.platform);
    menu.show(commands.filter(([id])=>!get(id).disabled).map(([id,title,key,group])=>[
      id,title,id==='pause'?icon(paused?'M7 4v16l13-8z':'M8 5v14m8-14v14'):get(id).querySelector('svg'),
      key&&mac?'⌘'+key:'',group]),say('地图操作','Map actions'),point);
  }
  menu.bindTrigger(button,()=>show(),home);
  map.addEventListener('contextmenu',e=>{
    e.preventDefault();
    if(e.pointerType!=='touch'&&(e.button===2||e.ctrlKey||e.detail===0&&!matchMedia('(pointer:coarse)').matches))
      show({x:e.clientX||innerWidth/2,y:e.clientY||innerHeight/2});
  });
  map.addEventListener('keydown',e=>{
    if(e.key==='ContextMenu'||(e.shiftKey&&e.key==='F10')){
      e.preventDefault();show({x:innerWidth/2,y:innerHeight/2});
    }
  });
  document.addEventListener('contextmenu',e=>{
    if(!e.target.closest('input,textarea,[contenteditable=true]')&&getSelection()?.isCollapsed!==false)e.preventDefault();
  });
}
