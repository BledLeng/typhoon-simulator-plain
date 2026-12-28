import {say} from './i18n.js';
import {indexStorms} from './storm-history.js';
import {headingActions} from './interaction.js';
import {putSave,readSave,listSaves,deleteSave} from './save-store.js';

const element=(tag,text,cls)=>{
  const el=document.createElement(tag);
  if(text)el.textContent=text;
  if(cls)el.className=cls;
  return el;
};
const stamp=h=>say('第 '+(1+Math.floor(h/24))+' 天','Day '+(1+Math.floor(h/24)))+
  ' · '+[Math.floor(h)%24,Math.floor(h*60)%60].map(n=>String(n).padStart(2,'0')).join(':');

export function showSaves({game,started,view,sheet,body,msg,loaded}){
  const close=sheet.querySelector('#studio-close');
  const list=element('div',null,'slot-list');
  const action=(label,click,cls)=>{
    const b=element('button',label,cls);b.type='button';b.onclick=click;return b;
  };
  const lock=async(label,fn)=>{
    if(body.inert)return;
    sheet.setAttribute('aria-busy','true');
    body.inert=close.disabled=true;
    msg(label);
    try{await fn()}
    catch(e){
      console.error(e);
      msg(e.name==='QuotaExceededError'?say('存储空间不足。','Not enough storage.'):
        say('无法完成操作，请检查存储空间与存档版本。','Could not finish. Check storage and save version.'));
    }finally{
      body.inert=close.disabled=false;
      sheet.removeAttribute('aria-busy');
    }
  };
  async function refresh(){
    const slots=await listSaves();
    list.replaceChildren();
    if(!slots.length){
      const empty=element('div',null,'empty');
      const symbol=document.querySelector('#manage-saves svg').cloneNode(true);
      symbol.setAttribute('aria-hidden','true');
      empty.append(symbol,element('strong',say('还没有存档','No saved simulations')),
        element('span',say('进入地图后，返回这里保存进度。','Enter the map, then return here to save your progress.')));
      list.append(empty);
    }
    for(const slot of slots){
      const row=element('div',null,'mod-row');
      const desc=element('div');
      const details=[stamp(slot.hours),new Date(slot.date).toLocaleString(),(slot.bytes/1048576).toFixed(1)+' MB'];
      desc.append(element('strong',slot.name),element('small',details.join(' · ')));
      const load=()=>lock(say('正在恢复云场…','Restoring atmosphere…'),async()=>{
        const saved=await readSave(slot);
        await game.restore(saved);
        view.apply(saved.view);
        loaded();
      });
      const del=action(say('删除','Delete'),()=>confirm(true),'remove');
      const reset=()=>row.replaceChildren(desc,action(say('读取','Load'),()=>started?confirm(false):load(),'open-save'),del);
      function confirm(removing){
        const label=removing?say('确认删除','Delete save'):say('替换当前模拟？','Replace this run?');
        const cancel=action(say('取消','Cancel'),reset);
        const remove=()=>lock(say('正在删除…','Deleting…'),async()=>{
          await deleteSave(slot);await refresh();msg('');
        });
        row.replaceChildren(desc,cancel,action(label,removing?remove:load,removing?'remove':'load-save'));
        cancel.focus();
      }
      reset();list.append(row);
    }
  }
  if(started){
    const form=element('form',null,'save-form');
    const name=element('input');
    name.maxLength=48;name.id='save-name';name.autocomplete='off';
    name.placeholder=stamp(game.sim.hours);
    name.setAttribute('aria-label',say('存档名称','Save name'));
    const save=element('button',say('存为新存档','Save as a new run'),'primary');
    save.id='save-run';
    const label=element('label',say('存档名称','Save name'));
    label.htmlFor=name.id;
    const reveal=headingActions(sheet.querySelector('#studio-title'),save);
    form.onsubmit=e=>{
      e.preventDefault();
      if(save.hidden){reveal(true);save.focus();return}
      lock(say('正在保存云场…','Saving atmosphere…'),async()=>{
        const saved=await game.checkpoint();
        saved.view=view.read();
        const meta={id:crypto.randomUUID(),name:name.value.trim()||name.placeholder,
          hours:game.sim.hours,date:Date.now()};
        const index=indexStorms(saved.simulation.state);
        // The native host limits slot headers to 4 KiB. Larger catalogs
        // use the same sequential read path as older checkpoints.
        if(new Blob([JSON.stringify(index)]).size<3400)meta.storms=index;
        await putSave(meta,saved);name.value='';reveal(false);
        await refresh();msg(say('已保存','Saved'));
      });
    };
    form.append(label,name,save);
    body.append(form);
  }
  body.append(list,element('small',say('存档仅保存在本机。读取后模拟会暂停。','Saved locally on this device. Loaded runs start paused.')));
  const controls=[...body.querySelectorAll('input,button')];
  controls.forEach(c=>c.disabled=true);
  lock('',refresh).finally(()=>controls.forEach(c=>c.disabled=false));
}
