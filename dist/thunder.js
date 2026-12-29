import {prefs} from './preferences.js';
import {solarPosition} from './day-night.js?v=global-39';

const tau=2*Math.PI;
export const quiet=[0,0,15,0];
export const reduced=()=>globalThis.matchMedia?.('(prefers-reduced-motion:reduce)').matches===true;
export function flashEnergy(t){
  // One short intracloud bloom, never a full-screen white flash or strobe.
  if(t<0||t>.68)return 0;
  const onset=Math.min(1,t/.074);
  return onset*onset*(3-2*onset)*Math.exp(-Math.max(0,t-.074)*7.8);
}
export function cell(frame,seed){
  const {storm,mesh}=frame;
  if(!mesh||storm.kind==='extratropical'||(storm.convection??.5)<.13)return null;
  const n=Math.sqrt(mesh.data.length/4),km=6371*Math.cos(storm.lat*Math.PI/180);
  const dx=(mesh.bounds.east-mesh.bounds.west)*Math.PI/180/n,dy=(mesh.bottom-mesh.top)/n;
  const cx=(((storm.lon-mesh.bounds.west+540)%360)-180)*Math.PI/180/dx;
  const cy=(-Math.asinh(Math.tan(storm.lat*Math.PI/180))-mesh.top)/dy;
  const rm=frame.rmw??storm.coreRadius??50;
  let candidate=null,best=0;
  for(let y=seed%3;y<n;y+=3)for(let x=(seed>>>1)%3;x<n;x+=3){
    const i=(y*n+x)*4;
    if(mesh.data[i]<32||mesh.data[i+2]<18)continue;
    const px=(x+.5-cx)*dx*km,py=(y+.5-cy)*dy*km,r=Math.hypot(px,py);
    if(r<rm*.72||r>Math.min(420,frame.radius))continue;
    const score=mesh.data[i+2]*(1+.41*Math.cos(x*7.6+y*4.3+seed));
    if(score>best){
      candidate=[px,py,Math.max(15,Math.min(49,r*.17+16)),.31];
      best=score;
    }
  }
  return candidate;
}

let ctx,buffer,downloading;
export async function enableRoll(){
  // AudioContext is unlocked only in the user's opt-in button gesture.
  if(!globalThis.AudioContext)return false;
  try{
    ctx??=new AudioContext();
    await ctx.resume();
    if(!buffer){
      downloading??=fetch(new URL('./thunder.wav',import.meta.url)).then(r=>r.arrayBuffer()).then(b=>ctx.decodeAudioData(b));
      buffer=await downloading;
    }
    return true;
  }catch{downloading=null;return false}
}
export function distantRoll(){
  if(!buffer||ctx?.state!=='running')return;
  const player=ctx.createBufferSource(),gain=ctx.createGain();
  player.buffer=buffer;
  player.playbackRate.value=.94+Math.random()*.12;
  gain.gain.value=.32;
  player.connect(gain);gain.connect(ctx.destination);player.start(ctx.currentTime+1.45);
  return ()=>{player.stop();gain.disconnect()};
}

// Sample the active packed storm meshes at most once every few seconds.
// Time and entropy here never change the game RNG or the archived clouds.
export class StormLight{
  next=0;
  draw(ctx,renderer,sim,screen,scale,w,h){
    if(renderer.paused||!prefs.lightning||!['cloud','day-night'].includes(renderer.lastLayer)){
      this.active=null;return;
    }
    const now=performance.now(),sky=renderer.presentation.channels;
    if(!sky?.meshes?.length)return;
    if(now>=this.next){
      this.next=now+6900+Math.random()*14800;
      if(!reduced())this.active=this.seek(sky,sim,screen,scale,w,h,now);
    }
    const f=this.active;
    if(!f)return;
    const light=flashEnergy((now-f.start)/1000);
    if(now>f.start+680){this.active=null;return}
    const {x,y}=screen(f.lon,f.lat);
    const r=Math.min(f.radius*scale,.12*Math.min(w,h));
    if(r<3||light<=0)return;
    ctx.save();ctx.globalCompositeOperation='screen';
    const grad=ctx.createRadialGradient(x,y,0,x,y,r);
    const strength=f.energy*light;
    grad.addColorStop(0,'rgba(205,215,255,'+strength+')');
    grad.addColorStop(.39,'rgba(174,194,255,'+(.45*strength)+')');
    grad.addColorStop(1,'rgba(155,176,244,0)');
    ctx.fillStyle=grad;ctx.fillRect(x-r,y-r,2*r,2*r);
    ctx.restore();
  }
  seek(sky,sim,screen,scale,w,h,now){
    const candidates=[];
    for(let i=0;i<sky.meshes.length;i++){
      const m=sky.meshes[i],s=sim.systems.find(s=>s.id===m.id);
      if(m.weight<.25||!s||s.convection<.25||s.sustainedHeating!=null&&s.sustainedHeating<.22)continue;
      for(let j=1;j<160;j+=4)for(let k=1;k<160;k+=4){
        const x=i*160+k,y=sky.height+j,index=4*(y*sky.width+x);
        if(sky.pixels[index+2]<186||sky.pixels[index]<48)continue;
        const dx=(x+.5-m.px)*m.dx,dy=(y+.5-m.py)*m.dy,r=Math.hypot(dx,dy)*m.km;
        if(r<.75*m.rm||r>Math.min(420,s.radius))continue;
        const lon=(m.x+dx)*360/tau,lat=Math.atan(Math.sinh(-m.y-dy))*360/tau;
        const p=screen(lon,lat);
        if(p.x<0||p.y<0||p.x>w||p.y>h)continue;
        candidates.push({lon,lat,radius:Math.min(77,35+.14*r)/m.km,start:now});
      }
    }
    if(!candidates.length)return;
    const f=candidates[Math.floor(Math.random()*candidates.length)];
    const sol=solarPosition(sky.hour,sky.season),phi=f.lat*tau/360;
    const z=Math.sin(phi)*sol.sinDecl+Math.cos(phi)*sol.cosDecl*Math.cos(f.lon*tau/360-sol.lon);
    f.energy=z<0?.51:.29;
    return f;
  }
}
