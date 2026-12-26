// Local-only saves. Metadata is indexed separately so opening the list
// never hydrates a planet's worth of floating-point grids.
const bridge=globalThis.webkit?.messageHandlers?.saves;
function database(){
  return new Promise((resolve,reject)=>{
    const req=indexedDB.open('circling-saves',1);
    req.onupgradeneeded=()=>{
      req.result.createObjectStore('slots');
      req.result.createObjectStore('worlds');
    };
    req.onsuccess=()=>resolve(req.result);
    req.onerror=()=>reject(req.error);
  });
}
async function transact(write,perform){
  const db=await database();
  try{
    return await new Promise((resolve,reject)=>{
      const tx=db.transaction(['slots','worlds'],write?'readwrite':'readonly');
      tx.onabort=()=>reject(tx.error);
      let request;
      try{request=perform(tx.objectStore('slots'),tx.objectStore('worlds'))}
      catch(error){tx.abort();reject(error);return}
      tx.oncomplete=()=>resolve(request?.result);
    });
  }finally{db.close()}
}

// Binary columns avoid allocating millions of boxed numbers. Gzip also
// verifies a checksum when reading the saved bundle.
const types={Uint8Array,Uint8ClampedArray,Uint16Array,Float32Array,Float64Array,Int32Array,Uint32Array};
export async function encode(world){
  const arrays=[];
  let offset=0;
  const json=JSON.stringify(world,(_,v)=>{
    if(v instanceof Map)return {$map:[...v]};
    if(v instanceof Set)return {$set:[...v]};
    if(typeof v==='number'&&!Number.isFinite(v))return {$num:String(v)};
    if(!ArrayBuffer.isView(v))return v;
    const type=v.constructor.name;
    if(!Object.hasOwn(types,type))throw Error('Invalid column type');
    const descriptor={$array:type,offset,length:v.byteLength};
    offset+=v.byteLength;arrays.push(v);
    return descriptor;
  });
  const header=new TextEncoder().encode(json);
  const size=new DataView(new ArrayBuffer(4));size.setUint32(0,header.length);
  const data=new Blob([size,header,...arrays]);
  return new Response(data.stream().pipeThrough(new CompressionStream('gzip'))).blob();
}
export async function decode(blob){
  const buffer=await new Response(blob.stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  const length=new DataView(buffer).getUint32(0),base=4+length;
  return JSON.parse(new TextDecoder().decode(new Uint8Array(buffer,4,length)),(_,v)=>{
    if(!v||typeof v!=='object')return v;
    if(v.$map)return new Map(v.$map);
    if(v.$set)return new Set(v.$set);
    if(v.$num)return Number(v.$num);
    if(!v.$array)return v;
    const start=base+v.offset,end=start+v.length;
    if(!Object.hasOwn(types,v.$array)||start<base||end>buffer.byteLength)throw Error('Invalid column');
    return new types[v.$array](buffer.slice(start,end));
  });
}

// The Mac host uses an ephemeral loopback port, so its slots live in
// Application Support. Keep WebKit messages small even for a long lifetime.
const chunk=768*1024;
const send=(op,id,extra={})=>bridge.postMessage({op,id,...extra});
export async function listSaves(){
  const slots=bridge?JSON.parse(await send('list','')):await transact(false,s=>s.getAll());
  return slots.sort((a,b)=>b.date-a.date);
}
export async function putSave(meta,world){
  const blob=await encode(world);
  const info={...meta,bytes:blob.size};
  if(!bridge)return transact(true,(s,w)=>{w.add(blob,info.id);s.add(info,info.id)});
  const id=info.id;
  await send('begin',id);
  try{
    for(let i=0;i<blob.size;i+=chunk){
      const part=await new Promise((resolve,reject)=>{
        const reader=new FileReader();
        reader.onload=()=>resolve(reader.result.split(',')[1]);
        reader.onerror=()=>reject(reader.error);
        reader.readAsDataURL(blob.slice(i,i+chunk));
      });
      await send('append',id,{part});
    }
    await send('commit',id,{info:JSON.stringify(info)});
  }catch(error){await send('cancel',id);throw error}
}
export async function readSave(slot){
  if(!bridge)return decode(await transact(false,(_,w)=>w.get(slot.id)));
  const parts=[];
  for(let i=0;i<slot.bytes;i+=chunk){
    const text=atob(await send('read',slot.id,{offset:i}));
    const data=new Uint8Array(text.length);
    for(let k=0;k<data.length;k++)data[k]=text.charCodeAt(k);
    parts.push(data);
  }
  return decode(new Blob(parts));
}
export function deleteSave({id}){
  return bridge?send('remove',id):transact(true,(s,w)=>{w.delete(id);s.delete(id)});
}
