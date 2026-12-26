// Diagnostic ice exported by precipitating columns. The fine grids already
// return their condensate to the parent: transport anvils only once globally.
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
      const span = Math.min(1800, s.radius * 1.8);
      const p = f.point(s.lon, s.lat);
      const driftX = Number.isFinite(s.u) ? s.u - f.sample(e.u,p.x,p.y) : 0;
      const driftY = Number.isFinite(s.v) ? s.v - f.sample(e.v,p.x,p.y) : 0;
      const sign = s.lat < 0 ? -1 : 1;
      const speed = Math.min(82, 1.45 * s.wind) * s.organization * (1 - (s.transition || 0));
      // Peripheral outflow turns anticyclonically. Ventilation and the
      // azimuthal distribution of updrafts determine which exits carry ice.
      f.forStorm(s, span, (i, dx, dy, r) => {
        const t = r / span, gain = (1 - t * t) ** 2;
        const jet = speed * gain * (.38 + .62 * e.activitySector[i])
          / Math.max(45, r);
        east[i] += gain * driftX + jet * (dx + sign * dy * t);
        north[i] += gain * driftY + jet * (dy - sign * dx * t);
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
        const source = Math.max(0, water[i] - .3) * removed * deep * frozen * (.27+.19*deep);
        const exposed = .04/(.04+ice[i]);
        // Ice aggregation accelerates fallout in dense anvils. Dilute
        // cirrus survives longer, except where dry air is entrained.
        const fallout=.053+.21*ice[i]/(.32+ice[i]);
        const loss = fallout + .005 * Math.max(0, 88 - e.humidity[i])*(1+shear*exposed) + .4 * f.sink[i];
        const amount = (ice[i] + source) / (1 + dt * loss);
        if (amount < .0001) continue;
        // Forward scatter conserves the exported amount per grid area,
        // diluting a plume as it fans out rather than stretching an opaque disc.
        const bx = x + sx * (e.u[i] + 2.7 * e.upperU[i] + east[i]);
        const by = Math.max(0, Math.min(h - 1.001, y - sy * (e.v[i] + 2.7 * e.upperV[i] + north[i])));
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
