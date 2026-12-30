// Portable, uniform-grid observer for browsers without half-float render
// targets. No dependence on DOM, camera, selected storm or fine-mesh windows.
import {MoistAtmosphere} from './cloud-field.js?v=cold-towers-52';
import {radiusOfMaximumWind, smooth} from './simulation.js?v=eye-42';
import {unproject} from './map-math.js';
import {longitudeNoiseAxis,addNoiseRow} from './noise-grid.js';
import {visiblePixels} from './cloud-shadow.js?v=cloud-material-49';
import {dayNightPixels} from './cloud-products.js?v=cold-towers-52';
const clip=(x,a,b)=>Math.max(a,Math.min(b,x));
const mix=(v,i,j,k,l,a,b,c,d)=>a*v[i]+b*v[j]+c*v[k]+d*v[l];

export class CpuWorldObserver{
 constructor(f,factor=2){
   this.lightCache={};
   const w=this.width=f.width*factor,h=this.height=f.height*factor,n=w*h;this.factor=factor;
   const view=this.view=Object.create(MoistAtmosphere.prototype);
   Object.assign(view,{n,width:w,height:h,periodic:true,time:0,envFields:{sst:new Float32Array(n)},land:new Uint8Array(n),
     seaCooling:new Float32Array(n),temperature:new Float32Array(n),water:new Float32Array(n),convection:new Float32Array(n),eyeWater:new Float32Array(n)});
   view.lat=Float32Array.from({length:h},(_,y)=>unproject(0,f.top+(y+.5)/h*(f.bottom-f.top)).latitude);
   view.kmx=Float32Array.from(view.lat,lat=>40030*Math.cos(lat*Math.PI/180)/w);
   view.kmy=Float32Array.from(view.lat,lat=>(f.bottom-f.top)*6371*Math.cos(lat*Math.PI/180)/h);
   this.previous=new Float32Array(n);this.previousActivity=new Float32Array(n);
   view.anvilIce=new Float32Array(n);
   this.windX=new Float32Array(f.n);this.windY=new Float32Array(f.n);this.surface=new Float32Array(f.n);
   this.lastBase=new Float32Array(f.n);
   this.column=new Float32Array(f.n);
   this.humidity=new Float32Array(f.n);
   this.forcing=Array.from({length:4},()=>new Float32Array(n));
   this.x0=new Int32Array(w);this.x1=new Int32Array(w);this.frac=new Float32Array(w);
   for(let x=0;x<w;x++){const p=(x+.5)/factor-.5,j=Math.floor(p);this.x0[x]=(j+f.width)%f.width;
     this.x1[x]=(j+1)%f.width;this.frac[x]=p-j;}
   this.lons=Float64Array.from({length:w},(_,x)=>-180+360*(x+.5)/w);
   view.lon=this.lons;
   // Background subcolumns are sampled upstream along the local cloud wind.
   this.grain=new Float32Array(n);
   const cells=new Float64Array(w), axes=[256,768].map((k,i)=>longitudeNoiseAxis(this.lons,k/360,i?47:0));
   for(let y=0;y<h;y++){
     const baseY=(y+.5)/h;
     addNoiseRow(f.noiseValues,axes[0],baseY*256,.62,cells,true);
     addNoiseRow(f.noiseValues,axes[1],baseY*768+23,.38,cells,false);
     this.grain.set(cells,y*w);
   }
 }
 sources(f,systems,meshes){
   const v=this.view,w=this.width,h=this.height;
   const [u,north,rise,dry]=this.forcing;
   for(const a of this.forcing)a.fill(0);
   v.eyeWater.fill(0);
   for(const s of systems){
     if(s.kind==='cloud'||s.kind==='anticyclone'||s.wind<7)continue;
     const nest=meshes?.get(s.id);
     const rm=radiusOfMaximumWind(s),R=Math.max(2.5*rm,Math.min(s.radius*1.45,nest?950:5*rm)),p=f.point(s.lon,s.lat);
     const cx=(p.x+.5)*this.factor-.5,cy=(p.y+.5)*this.factor-.5;
     const row=clip(Math.round(cy),0,h-1),kx=v.kmx[row],ky=v.kmy[row],rx=Math.min(w/2,R/kx);
     const c=s.eyewallCycle, inner=c?.inner??1, outer=c?.strength||0, radius=c?.radius||0;
     const spin=Math.sign(s.lat)||1;
     const opened=smooth(.03,.56,s.eye||0);
     for(let y=Math.max(0,Math.floor(cy-R/ky));y<=Math.min(h-1,Math.ceil(cy+R/ky));y++)for(let x=Math.ceil(cx-rx);x<=Math.floor(cx+rx);x++){
       const i=y*w+((x%w+w)%w),dx=(x-cx)*kx,dy=(cy-y)*ky,r=Math.hypot(dx,dy);
       if(r>=R)continue;
       const tx=dx/Math.max(.01,r),ty=dy/Math.max(.01,r);
       const px=(x+.5)/this.factor-.5,py=(y+.5)/this.factor-.5;
       const rh=f.sample(f.vapor,px,py)/(3.8*Math.exp(.059*f.sample(f.temperature,px,py)));
       const primary=Math.exp(-(((r-rm)/(1.35*rm))**2));
       const secondary=outer>0 && radius>0 ? outer*Math.exp(-(((r-radius)/(.32*radius))**2)) : 0;
       const peak=Math.min(r/rm,(rm/Math.max(r,rm))**.65)*(.65+.35*inner);
       const Vel=s.wind*3.6*Math.max(peak,.9*secondary)*(1-smooth(.55*R,R,r));
       const correction=1-smooth(.6*rm,Math.max(2*rm,120),r);
       if(correction>0){
         const ax=2*p.x-px,ay=2*p.y-py;
         const du=f.sample(this.windX,px,py)-f.sample(this.windX,ax,ay);
         const dv=f.sample(this.windY,px,py)-f.sample(this.windY,ax,ay);
         const gain=clip(Vel-.5*spin*(tx*dv-ty*du),0,Vel)*correction;
         u[i]-=gain*ty*spin;north[i]+=gain*tx*spin;
       }
       const ascent=primary*inner;
       const water=f.sample(this.column,px,py), active=f.sample(f.convection,px,py);
       const support=smooth(.015,.32,water)*(.34+.66*active/(active+.045));
       const plume=active/(active+.16);
       const q2=(r/rm)**2;
       const filled=s.wind*3.6*(.36*Math.exp(-.42*q2)+.40*Math.exp(-3.2*q2))*Math.sqrt(plume)*inner;
       const lift=filled*(1-opened)+Vel*(ascent*opened+secondary);
       let extra=.0032*lift*(s.organization||0)*support*smooth(.55,1,rh)*smooth(17,29,f.sample(this.surface,px,py));
       if(nest){
         const n=nest.point(this.lons[((x%w+w)%w)],v.lat[y]);
         const edge=Math.max(Math.abs((n.x+.5)/nest.width-.5),Math.abs((n.y+.5)/nest.height-.5))*2;
         if(edge<1){
           const overlap=1-smooth(.65,1,edge);
           const sx=38/nest.kmx[0],sy=38/nest.kmy[0];
           const mean=.25*(nest.sample(nest.water,n.x+sx,n.y)+nest.sample(nest.water,n.x-sx,n.y)
              +nest.sample(nest.water,n.x,n.y+sy)+nest.sample(nest.water,n.x,n.y-sy));
           extra+=.09*active/(active+.045)*Math.max(0,nest.sample(nest.water,n.x,n.y)-mean)*overlap*(1-smooth(.55*R,R,r));
           if(nest.eyeWater)v.eyeWater[i]+=Math.max(0,nest.sample(nest.eyeWater,n.x,n.y))*overlap;
         }
       }
       const available=.29*Math.max(0,active);
       rise[i]+=extra*available/(available+extra+.00001);
       if(!nest)dry[i]+=(s.eye||0)*1.15*Math.exp(-((r/Math.max(5,rm*.80))**2));
     }
   }
 }
 update(f,systems,meshes){
   this.view.seasonDay=f.seasonDay;
   const time=f.time,init=this.time==null,dt=init?0:time-this.time;
   if(!init&&dt<=0&&this.injection===f.injectionRevision&&this.env===f.envRevision)return;
   const v=this.view,w=v.width,h=v.height,pw=f.width,e=f.envFields;
   const ice=f.upperCloud?.ice;
   for(let i=0;i<f.n;i++) this.column[i]=f.water[i]+(ice?ice[i]:0);
   const [du,dv,lift,sink]=this.forcing,wx=this.windX,wy=this.windY,surface=this.surface;
   for(let i=0;i<f.n;i++){
     wx[i]=f.u[i]+e.upperU[i];wy[i]=f.v[i]+e.upperV[i];surface[i]=f.land[i]?f.soilHeat[i]:e.sst[i]-f.seaCooling[i];
     this.humidity[i]=f.vapor[i]/(3.8*Math.exp(.059*f.temperature[i]));
   }
   this.sources(f,systems,meshes);
   const water=this.previous,activity=this.previousActivity,old=v.water,prior=v.convection;
   const convResponse=-Math.expm1(-dt/1.5);
   const age=time%2, parcel=smooth(0,2,age);
   const normalizer=1/Math.hypot(parcel,1-parcel);
   for(let y=0,i=0;y<h;y++){
     const py=clip((y+.5)/this.factor-.5,0,f.height-1.001),iy=Math.floor(py),fy=py-iy;
     const row=iy*pw;
     for(let x=0;x<w;x++,i++){
       const j=row+this.x0[x],k=row+this.x1[x],l=j+pw,z=k+pw,fx=this.frac[x];
       const a=(1-fx)*(1-fy),b=fx*(1-fy),c=(1-fx)*fy,d=fx*fy;
       const q=mix(this.column,j,k,l,z,a,b,c,d),ac=mix(f.convection,j,k,l,z,a,b,c,d);
       const rh=mix(this.humidity,j,k,l,z,a,b,c,d),upper=ice?mix(ice,j,k,l,z,a,b,c,d):0;
       v.anvilIce[i]=upper;
       v.temperature[i]=mix(f.temperature,j,k,l,z,a,b,c,d);
       v.envFields.sst[i]=mix(surface,j,k,l,z,a,b,c,d);
       const mx=mix(wx,j,k,l,z,a,b,c,d)/v.kmx[y], my=mix(wy,j,k,l,z,a,b,c,d)/v.kmy[y];
       const ux=mx+du[i]/v.kmx[y],vy=my+dv[i]/v.kmy[y];
       const limit=1/Math.sqrt(1+((mx*v.kmx[y])**2+(my*v.kmy[y])**2)/324);
       const oldGrain=v.sample(this.grain,x-(age+2)*mx*limit,y+(age+2)*my*limit);
       const n=oldGrain+(v.sample(this.grain,x-age*mx*limit,y+age*my*limit)-oldGrain)*parcel-.5;
       const cells=ac/(Math.max(ac,0)+.045),warm=Math.max(0,q-upper);
       const broken=(1-smooth(.55,1.42,warm))*(.51+.38*smooth(.1,2.6,v.envFields.sst[i]-v.temperature[i]));
       const fraction=.32+.26*smooth(.65,1,rh)+.17*smooth(.08,.97,warm)+.1*cells;
       const wet=Math.max(0,smooth(-.24,.24,n*normalizer)+fraction-1)/fraction;
       const local=wet*(1.64+.54*wet)/fraction;
       const target=upper*(1+.64*n)+warm*((1-broken)*Math.max(0,1+(1.25+1.3*cells)*n)+broken*local);
       const sourceResponse=-Math.expm1(-dt*(.357+.49*broken));
       if(init){water[i]=target;activity[i]=ac;continue;}
       const bx=x-ux*dt,by=clip(y+vy*dt,0,h-1.001);
       const xx=Math.floor(bx),yy=Math.floor(by),left=((xx%w)+w)%w, jj=yy*w+left,rr=yy*w+(left+1)%w;
       const ax=bx-xx,ay=by-yy,aa=(1-ax)*(1-ay),bb=ax*(1-ay),cc=(1-ax)*ay,dd=ax*ay;
       const adv=mix(old,jj,rr,jj+w,rr+w,aa,bb,cc,dd),cv=mix(prior,jj,rr,jj+w,rr+w,aa,bb,cc,dd);
       const cond=lift[i]*Math.max(.25,1+.85*n);
       const injected=dt===0?q-mix(this.lastBase,j,k,l,z,a,b,c,d):0;
       water[i]=clip((adv+(target-adv)*sourceResponse+cond*dt+injected)*Math.exp(-sink[i]*dt),0,8);
       // Same unresolved condensate source as the GPU observer, in rate units.
       activity[i]=clip(cv+(Math.max(0,ac*(1+1.6*n)+cond)-cv)*convResponse,0,6);
     }
   }
   v.water=water;this.previous=old;v.convection=activity;this.previousActivity=prior;
   v.time=time;v.lightTime=-Infinity;this.lightCache.water=null;this.lastBase.set(this.column);
   this.time=time;this.injection=f.injectionRevision;this.env=f.envRevision;
 }
 pixels(layer){
   if(layer==='cloud')return visiblePixels(this.view,false,this.lightCache);
   if(layer==='day-night')return dayNightPixels(this.view,visiblePixels(this.view,true,this.lightCache));
   return this.view.pixels(layer,1,this.view.water);
 }
}
