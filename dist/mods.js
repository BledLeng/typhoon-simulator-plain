// Version 1 is declarative: files can configure a host capability, never run code.
export const modes = {
  cloud: ['云水','Cloud water','CLOUD WATER'],
  'ir-ott': ['红外 OTT','IR · OTT','ENHANCED INFRARED / OTT'],
  'ir-rbtop': ['红外 RB','IR · RB','ENHANCED INFRARED / RBTOP'],
  convection: ['对流','Convection','CONVECTION']
};
export const rates = [1,2,4,6,8,12,15,24,30];
const storeKey='circling:mods:1';
const allowed=['format','version','id','name','nameEn','engine','products','fps','extent'];
export function parseMod(text){
  if(text.length>16384)throw Error('size');
  const data=JSON.parse(text);
  if(!data || data.format!=='circling.tmod'||data.version!==1||!['satellite','warm-core'].includes(data.engine)||
    typeof data.id!=='string'||!/^[a-z][a-z0-9.-]{2,62}$/.test(data.id)||
    Object.keys(data).some(k=>!allowed.includes(k))||
    ![data.name,data.nameEn??data.name].every(s=>typeof s==='string'&&s.trim()&&s.length<=50&&!/[\u0000-\u001f\u202a-\u202e\u2066-\u2069]/.test(s))||
    !Array.isArray(data.products)||!data.products.length||
    !data.products.every(p=>typeof p==='string'&&(data.engine==='warm-core'?['atms','amsu'].includes(p):Object.hasOwn(modes,p)))||
    new Set(data.products).size!==data.products.length||
    (data.engine==='warm-core'?('fps' in data||'extent' in data):
      !rates.includes(data.fps)||!Number.isFinite(data.extent)||data.extent<.7||data.extent>1.6))
    throw Error('format');
  return Object.fromEntries(allowed.filter(k=>Object.hasOwn(data,k)).map(k=>[k,data[k]]));
}
export class Mods {
  constructor(official,...others){
    this.official=official;
    this.catalog=new Map([official,...others].map(m=>[m.id,m]));
    this.items=new Map(this.catalog);
    try{
      const saved=JSON.parse(localStorage.getItem(storeKey));
      const old=Array.isArray(saved),list=old?saved:saved?.items;
      if(!Array.isArray(list))return;
      this.items.clear();
      for(const data of list.slice(0,12)){
        try{this.add(parseMod(JSON.stringify(data)),false)}catch{}
      }
      // Only a legacy library predates warm-core. Respect explicit removals
      // on both localStorage and the native host across subsequent restarts.
      if(old)for(const mod of others)if(this.items.size<12)this.items.set(mod.id,mod);
    }catch{}
  }
  save(){
    try{
      const json=JSON.stringify({schema:2,items:[...this.items.values()]});
      localStorage.setItem(storeKey,json);
      globalThis.webkit?.messageHandlers?.circling?.postMessage({mods:json});
      return true;
    }
    catch{return false}
  }
  add(mod,save=true){
    if(mod.id.startsWith('circling.')){
      const official=this.catalog.get(mod.id);
      if(!official||JSON.stringify(mod)!==JSON.stringify(official))throw Error('reserved');
      mod=official;
    }
    if(this.items.has(mod.id))throw Error('exists');
    if(this.items.size>=12)throw Error('limit');
    this.items.set(mod.id,mod);
    return !save||this.save();
  }
  remove(id){this.items.delete(id);return this.save()}
}
