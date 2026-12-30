// Live-only samples from the 7.5, 15 and 22.5 minute solutions. Never
// persist these transient bytes with the model, a save or the observation
// archive. A change of camera cannot change the number of numerical steps.
const side=160, stride=side*side*2;
// The 640-wide auxiliary texture has room for four independent 160² grids.
export const MAX_NESTS=4;
export const exposureSize=stride*3;

export function prepareExposures(f,enabled,elapsed) {
  f.exposures=enabled&&elapsed===.5&&f.width===side&&f.height===side
    ? f.exposures??new Uint8ClampedArray(exposureSize) : null;
}

export function exposeStep(f,n,count) {
  const bytes=f.exposures;
  if(!bytes||count!==4||n>=3)return;
  const {water,convection}=f;
  for(let i=0,k=n*stride;i<water.length;i++,k+=2){
    bytes[k]=79*Math.sqrt(water[i]);
    bytes[k+1]=255*convection[i]/(.045+convection[i]);
  }
}

export function readExposures(details,systems,sources,transfer) {
  let result;
  if(!sources)return;
  for(const {id} of sources){
    const f=details.patches.get(id),pixels=f?.exposures;
    if(!pixels||pixels.length!==exposureSize)continue;
    const s=systems.find(x=>x.id===id);
    if(!s)continue;
    const {x,y}=f.point(s.lon,s.lat);
    const km=6371*Math.cos(s.lat*Math.PI/180);
    (result??=[]).push({id,pixels,x:x+.5,y:y+.5,dx:1/(km*f.dx),dy:1/(km*f.dy)});
    transfer?.push(pixels.buffer);
    f.exposures=null;
  }
  return result;
}
