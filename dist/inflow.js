import { thermalWindCapacity } from './intensity.js';

// 8-point inflow quadrature in storm-relative coordinates. This estimates
// ventilation from midlevel RH, not a sounding-derived entropy deficit.
export function sampleInflow(sim, storm, center, ring, rmw) {
  const moment = {u:0,v:0,deepU:0,deepV:0,humidity:0,shear:0,sst:0,ohc:0};
  let water = 0, total = 0, dry = 0;
  const radius = Math.max(2 * rmw, Math.min(330, storm.radius * .52));
  for (let i = 0; i < 8; i++) {
    const p = ring(storm.lon, storm.lat, i*45, radius);
    const a = sim.environmentAt(p.lon,p.lat);
    const weight = 1 - .65 * Math.cos(i*Math.PI/4 - (Math.PI/2 - (center.shearAngle ?? 0)));
    moment.u += a.u/8; moment.v += a.v/8;
    moment.deepU += (a.deepU ?? a.u)/8; moment.deepV += (a.deepV ?? a.v)/8;
    moment.humidity += a.humidity * weight;
    moment.shear += a.shear * a.shear * weight;
    dry += weight * ((100-a.humidity)/100)**2;
    total += weight;
    if (sim.isLand(p.lon,p.lat)) continue;
    moment.sst += a.sst * weight;
    moment.ohc += a.ohc * weight;
    water += weight;
  }
  moment.humidity /= total;
  moment.shear = Math.sqrt(moment.shear/total);
  moment.deficit = Math.sqrt(dry/total);
  moment.water = water/total;
  moment.sst = water ? moment.sst/water : center.sst;
  moment.ohc = water ? moment.ohc/water : 0;
  return moment;
}

export function coupleInflow(s, e, a, dt) {
  const mix = .38 * a.water;
  const sea = e.sst + mix * (a.sst - e.sst);
  const outflowTemperature = e.outflowTemperature ?? (200 + 12 * Math.min(1,Math.max(0,(Math.abs(s.lat)-25)/40))
    - .6 * (e.upperCold ?? 0) - 3 * s.warmCore);
  const air = e.surfaceAirTemperature ?? Math.min(sea+1, (e.temperature ?? sea-1.5) - .5 - .45 * (e.cooling ?? 0));
  const capacity = thermalWindCapacity({...e, sst:sea, surfaceAirTemperature:air, outflowTemperature},s.lat);
  const shear = Math.hypot(e.shear, a.shear) * Math.SQRT1_2;
  const load = shear * a.deficit / Math.max(10, capacity);
  // Pressure/heat response has memory. Dry air ventilates the inflow faster
  // than the surface can restore its humidity once the shear subsides.
  const initial = s.ventilation ?? load;
  s.ventilation = initial + (load-initial) * -Math.expm1(-dt/(load>initial ? 2.5 : 7));
  s.inflowHumidity = a.humidity;
  s.ventilatedCapacity = capacity / Math.sqrt(1 + (s.ventilation/.14)**2);
  e.deepU ??= e.u; e.deepV ??= e.v;
  for (const key of ['u','v','deepU','deepV']) e[key] += .55*(a[key]-e[key]);
  e.ohc += mix*(a.ohc-e.ohc);
  e.humidity += .35*(a.humidity-e.humidity);
  e.shear = shear;
  return capacity;
}
