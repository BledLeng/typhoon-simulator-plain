import {validateProgram,validText,ensure} from './mod-program.js';
export const MAX_FILE=65536,MAX_INSTALLED=32;
const encoder=new TextEncoder();
export const modes = {
  cloud: ['云水','Cloud water','CLOUD WATER'],
  'ir-ott': ['红外 OTT','IR · OTT','ENHANCED INFRARED / OTT'],
  'ir-rbtop': ['红外 RB','IR · RB','ENHANCED INFRARED / RBTOP'],
  convection: ['对流','Convection','CONVECTION']
};
export const rates = [1,2,4,6,8,12,15,24,30];
const storeKey='circling:mods:1';
const products={'warm-core':['amsu','atms'],satellite:Object.keys(modes),forecast:['track','members','passage'],incline:['relief']};
const allowed=['format','version','id','name','nameEn','engine','products','fps','extent'];
export function parseMod(text){
  if(typeof text!=='string'||text.length>MAX_FILE||encoder.encode(text).length>MAX_FILE)throw Error('size');
  const data=JSON.parse(text);
  if(data?.version===2){
    const props=['format','id','version','engine','name','nameEn','author','description','descriptionEn','revision',
      ...(data.engine==='dashboard'?['metrics','alerts']:['features'])];
    ensure(data.format==='circling.tmod'&&Object.keys(data).every(k=>props.includes(k))&&
      typeof data.id==='string'&&/^[a-z][a-z0-9.-]{2,62}$/.test(data.id)&&!data.id.startsWith('circling.')&&
      validText(data.name,50)&&(!('nameEn' in data)||validText(data.nameEn,50))&&
      (!('author' in data)||validText(data.author))&&(!('description' in data)||validText(data.description,180))&&
      (!('descriptionEn' in data)||validText(data.descriptionEn,180))&&
      (!('revision' in data)||Number.isSafeInteger(data.revision)&&data.revision>=1));
    return validateProgram(data);
  }
  if(!data || data.format!=='circling.tmod'||data.version!==1||typeof data.engine!=='string'||!Object.hasOwn(products,data.engine)||
    typeof data.id!=='string'||!/^[a-z][a-z0-9.-]{2,62}$/.test(data.id)||
    Object.keys(data).some(k=>!allowed.includes(k))||
    ![data.name,data.nameEn??data.name].every(s=>typeof s==='string'&&s.trim()&&s.length<=50&&!/[\u0000-\u001f\u202a-\u202e\u2066-\u2069]/.test(s))||
    !Array.isArray(data.products)||!data.products.length||
    !data.products.every(p=>typeof p==='string'&&products[data.engine].includes(p))||
    new Set(data.products).size!==data.products.length||
    (data.engine!=='satellite'?('fps' in data||'extent' in data):
      !rates.includes(data.fps)||!Number.isFinite(data.extent)||data.extent<.7||data.extent>1.6))
    throw Error('format');
  return Object.fromEntries(allowed.filter(k=>Object.hasOwn(data,k)).map(k=>[k,data[k]]));
}
// Identity only. Official manifests are external .tmod files, not assets.
// Unrecognised files cannot claim this namespace or get a verified badge.
const releases={
  'circling.incline':'35eded163d561933f8ba8c94ab364f77d6789ef843a64e49dcb4b783b0cdb53f',
  'circling.satellite':'34bae183fdc377ea95ab5c2ba5ba00fa92e0bf5e70fd0e66cce40d09e73a5d7b',
  'circling.warm-core':'329c0bdeb8e0a19d7a800aa526bfe7024087be8777726a0d90bf9c4382560b28',
  'circling.forecast':'9d95c9b6f80d560d580598db98bf2c50088a72dfed534f26fea859f3d5b81c55'
};
export async function verified(mod){
  if(!mod.id.startsWith('circling.'))return false;
  if(!Object.hasOwn(releases,mod.id))throw Error('reserved');
  const hash=await crypto.subtle.digest('SHA-256',encoder.encode(JSON.stringify(mod)));
  if(Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('')!==releases[mod.id])throw Error('reserved');
  return true;
}
export class Mods {
  constructor(){
    this.items=new Map();
    this.disabled=new Set();
    this.catalog=new Set();
  }
  async load(){
    let saved;
    try{saved=JSON.parse(localStorage.getItem(storeKey))}catch{return this}
    const list=Array.isArray(saved)?saved:saved?.items;
    if(!Array.isArray(list))return this;
    for(const data of list.slice(0,MAX_INSTALLED)){
      try{await this.add(data,false)}catch{}
    }
    for(const id of Array.isArray(saved.disabled)?saved.disabled:[])if(this.items.has(id))this.disabled.add(id);
    return this;
  }
  save(){
    try{
      const json=JSON.stringify({schema:4,items:[...this.items.values()],disabled:[...this.disabled]});
      localStorage.setItem(storeKey,json);
      globalThis.webkit?.messageHandlers?.circling?.postMessage({mods:json});
      return true;
    }catch{return false}
  }
  async add(data,save=true){
    const mod=parseMod(JSON.stringify(data));
    const official=await verified(mod);
    const current=this.items.get(mod.id);
    if(current&&!(current.version===2&&mod.version===2&&(mod.revision??1)>(current.revision??1)))throw Error('exists');
    if(!current&&this.items.size>=MAX_INSTALLED)throw Error('limit');
    if(official)this.catalog.add(mod.id);
    this.items.set(mod.id,mod);
    return !save||this.save();
  }
  toggle(id){
    if(!this.items.has(id))throw Error('missing');
    if(!this.disabled.delete(id))this.disabled.add(id);
    return this.save();
  }
  remove(id){
    this.items.delete(id);this.disabled.delete(id);this.catalog.delete(id);return this.save();
  }
  active(){
    return [...this.items.values()].filter(m=>!this.disabled.has(m.id));
  }
}
