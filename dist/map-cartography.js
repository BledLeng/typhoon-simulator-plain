// Map ink shared by the two web editions; from the regional export plate.
export const WATER_MAP = Object.freeze({ sea: '#4c707f', land: '#555d58' });
// A darker ocean for visible reflectance only. Preserve the bathymetric
// relief on the live map; studio plates use the corresponding open sea.
export const SATELLITE_MAP=Object.freeze({sea:'#20293e',land:'#365547',relief:true,oceanTint:'#20243ada'});
export const INFRARED_MAP = Object.freeze({ sea: '#243038', land: '#555d58' });
export const EXPORT_COAST = Object.freeze({ coast: '#e2c85a', underCoast: '#11191c' });
export const GRID_INK = 'rgba(192, 219, 229, .35)';
export const COORDINATE_INK = '#a4bbc4';

const labelFont=(size,weight)=>`${weight} ${size}px system-ui, "PingFang SC", sans-serif`;

// Split only when the actual localized name and grade won't fit beside
// the eye. Keep the two pieces together on wide maps.
export function stormCaption(ctx, title, wind, p, width) {
  const left = p.x > width*.5 && width-p.x < 264;
  const align=left?'right':'left',x=p.x+(left?-18:18);
  let lines=[title];
  const available=left?x-9:width-x-9;
  if(available<330){
    ctx.save();
    ctx.font=labelFont(12,650);
    if(ctx.measureText(title).width>available){
      const at=title.lastIndexOf(' · ');
      if(at>0)lines=[title.slice(0,at),title.slice(at+3)];
    }
    ctx.restore();
  }
  const top=p.y-(lines.length===2?16:7);
  lines.forEach((line,i)=>mapLabel(ctx,line,x,top+16*i,12,{color:'#fff',align,weight:650}));
  mapLabel(ctx,wind,x,top+16*lines.length,11,{color:'#d7fffa',align});
}
export function mapLabel(ctx, text, x, y, size, { align = 'left', color = '#f8e3a2', weight = 600 } = {}) {
  ctx.save();
  ctx.textAlign = align; ctx.textBaseline = 'middle';
  ctx.font = labelFont(size,weight);
  ctx.strokeStyle = 'rgba(6,21,32,.7)'; ctx.lineWidth = 3; ctx.lineJoin = 'round';
  ctx.strokeText(text, x, y);
  ctx.fillStyle = color; ctx.fillText(text, x, y);
  ctx.restore();
}
