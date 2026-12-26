import {terrainWindFactor, terrainCirculationRadius} from './terrain-interaction.js';

// The mesh and the inspector use the same surface wind (radii in km).
export const outerWall = (r, cycle) => cycle?.strength > 0 && cycle.radius > 0
  ? Math.exp(-(((r - cycle.radius) / (cycle.radius * .32)) ** 2)) : 0;
export function radialProfile(r, rmw, inner, outerAmplitude, taper, terrain) {
  const primary = Math.min(r / rmw, (rmw / Math.max(.001, r)) ** .65);
  return Math.max(primary * (.65 + .35 * inner), .9 * outerAmplitude) * taper * terrain;
}

export function envelope(storm, rmw) {
  const s = storm, cycle = s.eyewallCycle;
  const thresholds = [13.9, 24.5, 32.7], rings = [[], [], []];
  for (const bearing of [45, 135, 225, 315]) {
    const angle = bearing * Math.PI / 180;
    const reach = Math.max(1, terrainCirculationRadius(s, angle, s.radius || 320));
    // Signed motion enhancement is on opposite sides in opposite hemispheres.
    const crossing = ((s.windFieldU || 0) * Math.cos(angle) - (s.windFieldV || 0) * Math.sin(angle)) / 12;
    const peak = s.wind + Math.max(-2.5, Math.min(2.5, crossing)) * (s.lat < 0 ? -1 : 1);
    const speed = r => peak * radialProfile(r, rmw, cycle?.inner ?? 1,
      (cycle?.strength || 0) * outerWall(r, cycle), Math.exp(-.5 * (r/reach)**2), terrainWindFactor(s,angle,r));
    // Search from outside in. A single monotonic search can miss the second
    // maximum during replacement or jump to the wrong side of a mountain.
    let high = Math.max(3 * reach, 2 * rmw, (cycle?.radius || 0) * 2);
    const samples = [rmw, high];
    if (cycle?.strength && cycle.radius > rmw) samples.push(cycle.radius);
    if (s.terrainAsymmetry > .0001 || cycle?.strength) {
      for (let r = rmw * 1.09; r < high; r *= 1.09) samples.push(r);
    }
    samples.sort((a,b) => b - a);
    const speeds = samples.map(speed);
    for (let i=0; i<3; i++) {
      const threshold = thresholds[i], j = speeds.findIndex(v => v >= threshold);
      if (j < 0) { rings[i].push(0); continue; }
      let low = samples[j];
      high = samples[j-1] ?? low;
      for (let n=0; n<16 && high-low > .1; n++) {
        const mid = (low + high) / 2;
        if (speed(mid) >= threshold) low = mid;
        else high = mid;
      }
      rings[i].push(low);
    }
  }
  return rings;
}
