// Map ink shared by the two web editions; from the regional export plate.
export const WATER_MAP = Object.freeze({ sea: '#4c707f', land: '#555d58' });
// A darker ocean for visible reflectance only. Preserve the bathymetric
// relief on the live map; studio plates use the corresponding open sea.
export const SATELLITE_MAP=Object.freeze({sea:'#20293e',land:'#365547',relief:true,oceanTint:'#20243ada'});
export const INFRARED_MAP = Object.freeze({ sea: '#243038', land: '#555d58' });
export const EXPORT_COAST = Object.freeze({ coast: '#e2c85a', underCoast: '#11191c' });
export const GRID_INK = 'rgba(192, 219, 229, .35)';
export const COORDINATE_INK = '#a4bbc4';

export function mapLabel(ctx, text, x, y, size, { align = 'left', color = '#f8e3a2', weight = 600 } = {}) {
  ctx.save();
  ctx.textAlign = align; ctx.textBaseline = 'middle';
  ctx.font = `${weight} ${size}px system-ui, "PingFang SC", sans-serif`;
  ctx.strokeStyle = 'rgba(6,21,32,.7)'; ctx.lineWidth = 3; ctx.lineJoin = 'round';
  ctx.strokeText(text, x, y);
  ctx.fillStyle = color; ctx.fillText(text, x, y);
  ctx.restore();
}
