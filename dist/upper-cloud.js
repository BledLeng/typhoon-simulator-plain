import {cloudDepth} from './cloud-overturning.js';

// Fractional vertical reach of a recently detrained plume inside an existing
// condensed column. This is a transported height diagnostic, NOT extra mass:
// a dry column still has zero opacity and cannot heat the vortex. Keep the
// previous top as air turns around the eye, instead of resetting it to the
// instantaneous local updraft whenever one thunderstorm replaces another.
const unit=x=>Math.min(1,Math.max(0,x));
export function advanceOutflowTop(f,s,rm,dt){
  if(!(dt>0))return;
  const old=f.outflowTop??=new Float32Array(f.n);
  const next=f.nextOutflowTop??=new Float32Array(f.n);
  const {width:w,envFields:e,kmx,kmy}=f;
  next.fill(0);
  const p=f.point(s.lon,s.lat),u=Number.isFinite(s.u)?s.u:f.sample(e.u,p.x,p.y);
  const v=Number.isFinite(s.v)?s.v:f.sample(e.v,p.x,p.y);
  const rise=-Math.expm1(-dt/.32);
  const trop=17-5*Math.sin(s.lat*Math.PI/180)**2;
  // Resolve only the inner outflow. Coarse ice owns the far field.
  const limit=Math.min(720,Math.max(260,rm*7));
  f.forStorm(s,limit,(i,dx,dy,r)=>{
    const row=(i/w)|0,water=f.water[i];
    if(water<.02)return;
    const c=f.convection[i],a=c/(c+.045),q=r/rm;
    const wet=unit((e.humidity[i]-52)/38)*(1-unit((e.shear[i]-5)/23));
    const thick=unit((water-.4)/2.1);
    const deep=unit((a-.57)/.29)*thick;
    // Integrate a curved departure point in the translating storm frame.
    // A straight tangent over half an hour can cross several eye diameters.
    // The upper branch spreads radially; its rotation slows outwards.
    const rate=(dx*(f.v[i]-v)-dy*(f.u[i]-u))/Math.max(1,r*r);
    const spin=dt*rate*(.72/(1+.085*q*q)-.055);
    const spread=Math.min(.32,dt*(.05+.17*deep)*unit(q-.7));
    const cs=Math.cos(spin)*(1-spread),sn=Math.sin(spin)*(1-spread);
    const bx=p.x+(dx*cs+dy*sn-dt*(u+1.6*e.upperU[i]))/kmx[row];
    const by=p.y-(dy*cs-dx*sn-dt*(v+1.6*e.upperV[i]))/kmy[row];
    const prior=f.sample(old,bx,by);
    // Diffuse plumes sink and evaporate sooner in dry ventilated sectors;
    // opaque columns under repeated ascent can approach the cold point.
    // Condensation rate alone cannot distinguish a freshly buoyant plume
    // from a cooling, precipitating column. Solve the same ascent as on
    // the parent mesh; the humid core entrains less dry environmental air.
    let lift=a;
    const moist=unit((water-.46)/1.04)*unit((a-.36)/.30)*wet;
    if(moist>0){
      const t=f.temperature[i],rh=f.vapor[i]/(3.8*Math.exp(.059*t));
      const surface=f.land[i]?f.soilHeat[i]:e.sst[i]-f.seaCooling[i];
      const fuel=f.land[i]?f.soilWater[i]:1;
      const trigger=unit(a+Math.max(0,f.lift[i]));
      const dilution=unit((94-e.humidity[i])/51)*(1-.66*moist*unit(rh));
      const excess=Math.min(3,.43*(surface-t)*fuel)+.72*trigger-f.cold[i];
      const height=cloudDepth(t,rh,excess,dilution,e.shear[i],water,trigger,trop);
      // On the normalized column scale ~.85 is the tropopause of a
      // dense plume. Overshoots require a separately resolved high rate.
      const top=.86*height/trop;
      lift+=Math.max(0,top-a)*Math.sqrt(moist);
    }
    const settling=(.041+.19*(1-wet)+.14*(1-thick))*(1-.72*moist)
      +.24*(1-unit((a-.22)/.49));
    const carried=prior*Math.exp(-dt*settling);
    next[i]=(carried+rise*Math.max(0,lift-carried))*unit((limit-r)*4/limit);
  });
  f.outflowTop=next;f.nextOutflowTop=old;
}

// Same storm-relative jet for transported ice and unresolved cirrus.
export function outflowJet(s){
  const speed=Math.min(86,1.40*s.wind)*s.organization*(1-(s.transition||0));
  // A compact core can export ice beyond its surface circulation during
  // the sublimation time. Avoid a stagnant ring at the circulation edge.
  return {span:Math.min(2050,1.38*s.radius+5.2*speed),speed};
}

// Diagnostic ice exported by precipitating columns. The fine grids already
// return their liquid to the parent. A nest's transported ice replaces the
// parent estimate only at observation time; never sum the two sources.
// No storm ID, map extent, zoom, wind-circle radius or frame clock in the state.
export class UpperCloud {
  constructor(n) {
    this.ice = new Float32Array(n);
    this.next = new Float32Array(n);
    this.east = new Float32Array(n);
    this.north = new Float32Array(n);
  }

  advance(f, systems, dt) {
    const { ice, next, east, north } = this;
    const { width:w, height:h, envFields:e, convection, water, kmx, kmy } = f;
    next.fill(0);
    east.fill(0);
    north.fill(0);
    for (const s of systems) {
      if (s.kind === 'cloud' || s.kind === 'anticyclone' || s.wind < 7) continue;
      const {span,speed}=outflowJet(s);
      const p = f.point(s.lon, s.lat);
      const driftX = Number.isFinite(s.u) ? s.u - f.sample(e.u,p.x,p.y) : 0;
      const driftY = Number.isFinite(s.v) ? s.v - f.sample(e.v,p.x,p.y) : 0;
      const sign = s.lat < 0 ? -1 : 1;
      // Peripheral outflow turns anticyclonically. Ventilation and the
      // azimuthal distribution of updrafts determine which exits carry ice.
      f.forStorm(s, span, (i, dx, dy, r) => {
        const t = r / span, gain = (1 - t * t) ** 2;
        // Air rising near the wall retains cyclonic momentum. Farther
        // out it turns anticyclonically. The background flow ducts ice
        // into the less obstructed exits, not all azimuths at once.
        const norm=1/Math.max(48,r);
        const through=(dx*e.upperU[i]+dy*e.upperV[i])*norm;
        const exportability=through/(9+Math.abs(through));
        const jet=speed*gain*(.60+.40*e.activitySector[i]+.26*exportability)*norm;
        const bend=sign*(1.36*t-.59/(1+r*r/10500));
        east[i] += gain*driftX + jet*(dx + dy*bend);
        north[i] += gain*driftY + jet*(dy - dx*bend);
      });
    }

    // After subtracting rain the excess c-.3 is the original excess times
    // exp(-dt/4). Diagnose the removed flux, not a second cloud source from
    // wind speed. Keep a temporary elevated fraction out of the moist solver.
    const removed = Math.expm1(dt / 4);
    for (let y = 0, i = 0; y < h; y++) {
      const sx = dt / kmx[y], sy = dt / kmy[y];
      for (let x = 0; x < w; x++, i++) {
        if (ice[i] < .0001 && water[i] <= .3) continue;
        const deep = convection[i] / (convection[i] + .04);
        // Strong plumes detrain into slower-sublimating anvils. Dilute edges
        // exposed to a dry sheared layer erode first, not the entire deck.
        const shear = Math.min(1,e.shear[i]/24);
        // Only cloud reaching the mixed-phase layer can detrain ice.
        const freezing=Math.max(0,f.temperature[i]/6.6);
        // An initial/recovered sounding may have condensate before the
        // first prognostic ascent step. Infer its depth only for that case.
        const depth=f.tower?f.tower[i]:1.2+3*water[i]/(water[i]+.6)+12*deep;
        const frozen=Math.min(1,Math.max(0,(depth-freezing)/5));
        // High-topped columns continue shedding ice after an updraught
        // fades. This fraction is bounded by the diagnosed rain loss;
        // no condensate is added to an initially clear air parcel.
        const previousTop=f.outflowTop?.[i]??0;
        const active=Math.max(deep,.70*previousTop);
        const loft=unit((Math.max(depth,previousTop*16)-8)/7);
        const source = Math.max(0,water[i]-.3)*removed*active*Math.max(frozen,loft)
          *(.27+.19*active+.27*loft);
        const exposed = .04/(.04+ice[i]);
        // Ice aggregation accelerates fallout in dense anvils. Dilute
        // cirrus survives longer, except where dry air is entrained.
        const fallout=.045+.175*ice[i]/(.39+ice[i]);
        // A nested eye's subsidence is not an ice sink in the upper
        // outflow. Its radial divergence already exports ice from the eye.
        const protection=unit(.65*loft*active+.42*(1-exposed));
        const loss=fallout+.0046*Math.max(0,88-e.humidity[i])*(1+shear*exposed)*(1-protection)
          +(f.periodic ? .28*f.sink[i]:0);
        const amount = (ice[i] + source) / (1 + dt * loss);
        if (amount < .0001) continue;
        // Forward scatter conserves the exported amount per grid area,
        // diluting a plume as it fans out rather than stretching an opaque disc.
        const bx = x + sx * (e.u[i] + 2.7 * e.upperU[i] + east[i]);
        const sy0=y - sy * (e.v[i] + 2.7 * e.upperV[i] + north[i]);
        // Open lateral boundaries on the nest, with a parent-supplied
        // inflow halo; an exiting plume must never wrap to the other side.
        if(f.periodic===false&&(bx<0||bx>=w-1||sy0<0||sy0>=h-1))continue;
        const by = Math.max(0, Math.min(h - 1.001,sy0));
        const x0 = Math.floor(bx), y0 = Math.floor(by), a = bx - x0, b = by - y0;
        const col = (x0 % w + w) % w, left = y0 * w + col, right = col === w-1 ? left+1-w : left+1;
        const mass = amount * kmx[y] * kmy[y];
        const top = mass * (1-b) / (kmx[y0] * kmy[y0]);
        const bottom = mass * b / (kmx[y0+1] * kmy[y0+1]);
        next[left] += top * (1-a); next[right] += top * a;
        next[left+w] += bottom * (1-a); next[right+w] += bottom * a;
      }
    }
    this.ice = next;
    this.next = ice;
  }
}
