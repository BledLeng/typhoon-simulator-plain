import {project} from './map-math.js';
import {radiusOfMaximumWind} from './simulation.js?v=eye-42';

// Samples a stored column in storm-relative km. X east, Y south. Do not
// stretch a moving fine nest to the size of the coarser Mercator tile.
const rad=Math.PI/180;
const blend=(a,b,f)=>a+(b-a)*f;
const unit=x=>Math.max(0,Math.min(1,x));
const sq=x=>x*x;
function pixels(data,n,stride){
  let p,q,a,b;
  return {
    move(x,y){
      x=Math.max(0,Math.min(n-1.00001,x));y=Math.max(0,Math.min(n-1.00001,y));
      p=((x|0)+n*(y|0))*stride;q=p+n*stride;a=x-(x|0);b=y-(y|0);
    },
    get(k){
      return blend(blend(data[p+k],data[p+k+stride],a),blend(data[q+k],data[q+k+stride],a),b);
    }
  };
}
export function columnReader(frame){
  const {storm:s,sky,mesh}=frame;
  const km=6371*Math.cos(s.lat*rad),side=Math.sqrt(sky.length/8),world=pixels(sky,side,8);
  const match=p=>p.id===s.id;
  const profile=frame.ir?.profiles?.find(match)??frame.ir?.aux?.meshes?.find(match);
  const sub=frame.inner??profile?.inner;
  const inner=sub&&pixels(sub,64,4),rm=frame.rmw??profile?.rm??radiusOfMaximumWind(s);
  const n=mesh?Math.sqrt(mesh.data.length/4):0;
  const cells=mesh&&pixels(mesh.data,n,4);
  let x0,y0,dx,dy;
  if(mesh){
    dx=n/((mesh.bounds.east-mesh.bounds.west)*rad);dy=n/(mesh.bottom-mesh.top);
    x0=(((s.lon-mesh.bounds.west+540)%360)-180)*rad*dx;
    y0=(project(0,s.lat).y-mesh.top)*dy;
  }
  return function read(x,y,o={}){
    const u=x/km,v=y/km;
    world.move((.5+u/frame.span)*side-.5,(.5+v/frame.span)*side-.5);
    let water=sq(world.get(0)/64),conv=sq(world.get(1)/64),low=0,temp=(world.get(2)-140)/2;
    const ice=frame.iceChannel?sq(world.get(7)/96):0;
    if(cells){
      const xx=x0+dx*u,yy=y0+dy*v,f=unit(6*Math.min(xx,yy,n-xx,n-yy)/n)*(mesh.weight??1);
      if(f>0){
        cells.move(xx-.5,yy-.5);
        water=blend(water,sq(cells.get(0)/64),f);
        low=f*sq(cells.get(1)/120);
        conv=blend(conv,sq(cells.get(2)/64),f);
        temp=blend(temp,(cells.get(3)-140)*.5,f);
      }
    }
    let loft=conv/(.045+conv);
    if(inner){
      const xx=x*24/rm,yy=y*24/rm;
      const f=unit((31-Math.sqrt(xx*xx+yy*yy))/7);
      if(f>0){
        inner.move(31.5+xx,31.5+yy);
        water=blend(water,sq(inner.get(0)/79),f);
        low=blend(low,sq(inner.get(1)/450),f);
        loft=blend(loft,inner.get(2)/255,f);
      }
    }
    o.water=water;o.low=low;o.ice=ice;o.conv=conv;o.loft=loft;
    o.air=temp;o.sea=(world.get(3)-140)*.5;o.rh=world.get(6)/160;
    o.u=world.get(4)-128;o.v=world.get(5)-128;
    return o;
  };
}
