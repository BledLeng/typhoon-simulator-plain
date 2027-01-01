import {closeGameMenu} from './game-menu.js';
// The Android host uses the same entry point, solver, storage and renderer.
// Keep this bridge optional; regular browsers and the Mac host use downloads.
export const android=globalThis.CirclingAndroid;

export function connectDevice(getGame,openHome,cancel){
  const root=document.documentElement;
  // Dismiss a single topmost surface. A synthetic key event cannot trigger
  // WebKit's native dialog cancellation; route through its real cancel path.
  function dismissTop(){
    const options=document.querySelector('#home-options:popover-open');
    if(options){options.hidePopover();return true}
    if(getGame()?.studio?.closeShare())return true;
    const dialog=document.querySelector('#plate-viewer[open]') ||
      document.querySelector('#preferences[open],#bulletin[open],#studio[open],#search[open],#ranking-panel[open]');
    if(!dialog)return false;
    if(dialog.dispatchEvent(new Event('cancel',{cancelable:true})))dialog.close();
    return true;
  }
  function keyboard(px){
    const height=Math.max(0,Math.round(px));
    root.style.setProperty('--inset-ime',height+'px');
    root.toggleAttribute('data-ime',height>0);
    if(height&&document.activeElement?.matches('#environment-editor input,#studio input')){
      requestAnimationFrame(()=>document.activeElement?.scrollIntoView({block:'nearest',behavior:'instant'}));
    }
  }
  if(!android){
    window.addEventListener('circling-escape',()=>{
      if(closeGameMenu()||dismissTop())return;
      const home=document.querySelector('#home[open]');
      if(home){home.dispatchEvent(new Event('cancel',{cancelable:true}));return}
      cancel();
      getGame()?.escapeMap();
    });
    // Browser keyboards generally resize only the visual viewport.
    const viewport=window.visualViewport;
    if(viewport && matchMedia('(pointer:coarse)').matches){
      const measure=()=>keyboard(viewport.scale===1 ? innerHeight-viewport.height-viewport.offsetTop : 0);
      viewport.addEventListener('resize',measure);
      measure();
    }
    return;
  }
  root.dataset.platform='android';
  document.querySelector('#home-options a').target='_self';
  document.addEventListener('click',event=>{
    if(event.isTrusted && event.target.closest('button:enabled,select:enabled'))
      android.feedback?.(false);
  },true);
  window.circlingInsets=(left,top,right,bottom,ime=0)=>{
    for(const [side,pixels] of Object.entries({left,top,right,bottom}))
      root.style.setProperty('--inset-'+side,pixels/devicePixelRatio+'px');
    keyboard(ime/devicePixelRatio);
  };
  window.circlingBack=()=>{
    if(closeGameMenu())return true;
    cancel();
    if(root.hasAttribute('data-ime')&&document.activeElement?.matches('input,textarea')){
      document.activeElement.blur();return true;
    }
    if(dismissTop())return true;
    const game=getGame();
    if(document.querySelector('#home').open||!game)return false;
    if(game.editor.events.picking)game.editor.events.finish();
    else if(game.layerMenu.isOpen)game.layerMenu.close();
    else if(game.menu.isOpen)game.menu.close();
    else if(game.editor.isOpen)game.editor.show(false);
    else if(!game.panel.hidden)game.showPanel(false);
    else if(game.sim.selectedId!==null)game.release();
    else if(!game.atlas.collapse())openHome();
    return true;
  };
}

// Stream bounded slices; don't marshal a whole APNG through a data URL.
export async function exportDocument(blob,name){
  if(!android.begin(name,blob.size))throw Error('Export busy');
  try{
    for(let pos=0;pos<blob.size;pos+=98304){
      const bytes=new Uint8Array(await blob.slice(pos,pos+98304).arrayBuffer());
      let text='';
      for(let i=0;i<bytes.length;i+=8192)text+=String.fromCharCode(...bytes.subarray(i,i+8192));
      if(!android.append(btoa(text)))throw Error('Write failed');
    }
    if(!android.finish())throw Error('Incomplete export');
  }catch(error){android.abort();throw error}
}
