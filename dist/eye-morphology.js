// Banding is organisation of the inner rainband, not optical clearing of the eye.
// A diagnostic only: neither the solver nor the observer draws a spiral from it.
const ramp = (a, b, x) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// First azimuthal moments of the latent heat at successive radii. In grid
// coordinates y grows southward, so a trailing arm turns clockwise outwards
// in the Northern Hemisphere. A straight shear displacement is not a band.
export function wrappingAscent(moments, latitude) {
  const spin = latitude < 0 ? -1 : 1;
  let lastX = 0, lastY = 0, lastWeight = 0, evidence = 0;
  for (let k = 0; k < moments.length; k += 3) {
    const mass = moments[k], x = moments[k + 1], y = moments[k + 2];
    const length = Math.hypot(x, y);
    const weight = ramp(1, 5, mass) * ramp(.13, .45, length / Math.max(mass, 1e-6));
    if (weight && lastWeight) {
      const turn = spin * (lastX * y - lastY * x) / length;
      evidence += Math.min(lastWeight, weight) * ramp(.13, .59, turn);
    }
    lastWeight = weight;
    if (weight) { lastX = x / length; lastY = y / length; }
  }
  return ramp(1, 2.7, evidence);
}

export function evolveBanding(s, support, convection, shear, humidity, dt) {
  const old = s.eyeBand || 0;
  if (!old && (s.kind !== 'disturbance' || s.wind <= 28)) return;
  // A covered, nearly axisymmetric core can instead clear from the centre.
  // Do not send every favourable vortex through the banding-eye pathway.
  const bandSupport = (s.fieldBand ?? 0) * (1 - ramp(.52, .86, s.fieldClosure ?? 1))
    * (1 - ramp(.04, .38, s.eyewallCycle?.strength || 0));
  const target = s.kind !== 'disturbance' || s.absorbedBy ? 0 :
    ramp(28, 44, s.wind) * ramp(.35, .75, s.organization) * ramp(.16, .50, s.warmCore)
    * ramp(.22, .55, support) * ramp(.32, .70, convection) * ramp(56, 79, humidity)
    * (1 - ramp(10, 22, shear)) * (1 - ramp(.18, .65, s.dryIntrusion || 0))
    * (1 - ramp(.25, .78, s.eye)) * (1 - (s.transition || 0)) * bandSupport;
  s.eyeBand = old + (target - old) * -Math.expm1(-dt / (target > old ? 6 : 4));
  if (s.eyeBand < .001 && !target) s.eyeBand = 0;
}

export function eyeStructure(s) {
  if (s.kind !== 'disturbance') return null;
  const phase = s.eyewallCycle?.phase;
  if (phase === 'merging') return 'fusion';
  if (phase === 'contracting' || phase === 'forming') return 'double';
  if (s.eyeBand >= .35) return 'banding';
  return null;
}

const labels = {
  zh: { banding: '云卷眼', double: '双眼墙发展中', fusion: '眼墙融合置换中' },
  en: { banding: 'Banding eye', double: 'Secondary eyewall developing', fusion: 'Eyewall merger in progress' },
};

export function eyeStructureDetails(s, lang = 'zh') {
  const lines = [], kind = eyeStructure(s);
  if (kind) lines.push(labels[lang][kind]);
  if (s.eyewallMergers) lines.push((lang === 'en' ? 'Completed eyewall mergers: ' : '已完成眼墙融合：') + s.eyewallMergers);
  return lines.length ? '\n' + lines.join(' · ') : '';
}
