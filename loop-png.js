// Mux individually-compressed, full-frame PNGs. The selected cadence is
// embedded as an exact rational delay; encoding speed never changes playback.
const table=Uint32Array.from({length:256},(_,n)=>{
  for(let i=0;i<8;i++)n=(n>>>1)^((n&1)?0xedb88320:0);
  return n;
});
function chunk(type,payload){
  const bytes=new Uint8Array(payload.length+12),dv=new DataView(bytes.buffer);
  dv.setUint32(0,payload.length);bytes.set(new TextEncoder().encode(type),4);bytes.set(payload,8);
  let crc=0xffffffff;
  for(let i=4;i<bytes.length-4;i++)crc=table[(crc^bytes[i])&255]^(crc>>>8);
  dv.setUint32(bytes.length-4,crc^0xffffffff);return bytes;
}
const word=n=>{const d=new DataView(new ArrayBuffer(4));d.setUint32(0,n);return new Uint8Array(d.buffer)};
export const png=canvas=>new Promise((ok,fail)=>canvas.toBlob(blob=>blob?ok(blob):fail(Error('PNG')),'image/png'));
export async function loopPNG(count,fps,render,signal){
  const c=document.createElement('canvas');c.width=900;c.height=725;
  const ctx=c.getContext('2d'),parts=[];
  let seq=0;
  for(let i=0;i<count;i++){
    signal.throwIfAborted();
    ctx.drawImage(render(i),0,0,c.width,c.height);
    const bytes=new Uint8Array(await (await png(c)).arrayBuffer());
    const dv=new DataView(bytes.buffer);
    // Storm lifetime is not cyclic: hold the final frame just like the preview.
    if(i===0)parts.push(bytes.slice(0,33),chunk('acTL',new Uint8Array([...word(count),...word(1)])));
    const control=new DataView(new ArrayBuffer(26));
    control.setUint32(0,seq++);control.setUint32(4,c.width);control.setUint32(8,c.height);
    control.setUint16(20,1);control.setUint16(22,fps);
    parts.push(chunk('fcTL',new Uint8Array(control.buffer)));
    for(let p=33;p<bytes.length;){
      const n=dv.getUint32(p);
      if(dv.getUint32(p+4)===0x49444154){
        if(i===0)parts.push(bytes.slice(p,p+12+n));
        else{
          const fd=new Uint8Array(4+n);
          fd.set(word(seq++));fd.set(bytes.subarray(p+8,p+8+n),4);parts.push(chunk('fdAT',fd));
        }
      }
      p+=n+12;
    }
  }
  signal.throwIfAborted();
  parts.push(chunk('IEND',new Uint8Array()));
  return new Blob(parts,{type:'image/png'});
}
