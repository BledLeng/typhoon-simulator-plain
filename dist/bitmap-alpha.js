// Transferred ImageBitmaps can ignore UNPACK_PREMULTIPLY_ALPHA_WEBGL.
// Measure a known translucent texel once, not a frame of the simulation.
export function straightBitmapUpload(g){
  if(typeof OffscreenCanvas==='undefined')return false;
  const c=new OffscreenCanvas(1,1),ctx=c.getContext('2d');
  if(!ctx||!c.transferToImageBitmap)return false;
  ctx.fillStyle='rgba(255,255,255,.25)';ctx.fillRect(0,0,1,1);
  const bitmap=c.transferToImageBitmap(),tex=g.createTexture(),fb=g.createFramebuffer();
  try{
    g.bindTexture(g.TEXTURE_2D,tex);
    g.pixelStorei(g.UNPACK_PREMULTIPLY_ALPHA_WEBGL,true);
    g.texImage2D(g.TEXTURE_2D,0,g.RGBA,g.RGBA,g.UNSIGNED_BYTE,bitmap);
    g.bindFramebuffer(g.FRAMEBUFFER,fb);
    g.framebufferTexture2D(g.FRAMEBUFFER,g.COLOR_ATTACHMENT0,g.TEXTURE_2D,tex,0);
    const pixel=new Uint8Array(4);
    g.readPixels(0,0,1,1,g.RGBA,g.UNSIGNED_BYTE,pixel);
    return pixel[0]>pixel[3]+1;
  }finally{
    g.bindFramebuffer(g.FRAMEBUFFER,null);g.deleteFramebuffer(fb);
    g.deleteTexture(tex);bitmap.close();
  }
}
