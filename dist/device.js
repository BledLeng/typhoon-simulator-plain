// The Android host uses the same entry point, solver, storage and renderer.
// Keep this bridge optional; regular browsers and the Mac host use downloads.
export const android=globalThis.CirclingAndroid;

export function connectDevice(getGame,openHome,cancel){
  if(!android)return;
  const root=document.documentElement;
  root.dataset.platform='android';
  window.circlingInsets=(left,top,right,bottom)=>{
    for(const [side,pixels] of Object.entries({left,top,right,bottom}))
      root.style.setProperty('--inset-'+side,pixels/devicePixelRatio+'px');
  };
  window.circlingBack=()=>{
    cancel();
    const game=getGame();
    if(game?.studio?.closeShare())return true;
    const dialog=document.querySelector('#plate-viewer[open]') ||
      document.querySelector('#studio[open],#search[open],#ranking-panel[open]');
    if(dialog){
      if(dialog.dispatchEvent(new Event('cancel',{cancelable:true})))dialog.close();
      return true;
    }
    if(document.querySelector('#home').open||!game)return false;
    if(game.layerMenu.isOpen)game.layerMenu.close();
    else if(game.menu.isOpen)game.menu.close();
    else if(game.editor.isOpen)game.editor.show(false);
    else if(!game.panel.hidden)game.showPanel(false);
    else if(game.sim.selectedId!==null)game.release();
    else openHome();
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
