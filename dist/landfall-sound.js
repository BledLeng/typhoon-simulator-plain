// A brief impact with a filtered surf tail. Render once per landfall,
// outside the physics loop, without a media download or an idle audio graph.
export function impactSamples(rate, wind) {
  const strength = Math.min(1, Math.max(0, wind / 70)); // m/s
  const out = new Float32Array(Math.ceil(rate * (.55 + .22 * strength)));
  let seed = 731, fast = 0, slow = 0;
  const low = 1 - Math.exp(-2 * Math.PI * 280 / rate);
  const high = 1 - Math.exp(-2 * Math.PI * (1150 + 600 * strength) / rate);
  const tau = 2 * Math.PI;
  for (let i = 0; i < out.length; i++) {
    const t = i / rate;
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    const noise = seed / 2147483648 - 1;
    fast += high * (noise - fast);
    slow += low * (noise - slow);
    const strike = 1 - Math.exp(-t * 520);
    const body = Math.sin(tau * ((202 - 58 * strength) * t + 5.1 * (1 - Math.exp(-32 * t))));
    const rim = Math.sin(tau * 838 * t) + .42 * Math.sin(tau * 1335 * t);
    const surf = (fast - slow) * (1 - Math.exp(-24 * t)) * Math.exp(-6 * t);
    const fade = Math.min(1, (out.length - i) / (.04 * rate));
    out[i] = fade * (.7 + .3 * strength) * (strike * (.32 * body * Math.exp(-13 * t)
      + .115 * rim * Math.exp(-22 * t)) + .48 * surf);
  }
  return out;
}

export function bindLandfallSound(button) {
  const key = 'circling.landfallSound';
  const bridge = window.webkit?.messageHandlers?.circling;
  let enabled = true, context, playing, last = -Infinity;
  try {
    enabled = (bridge ? new URLSearchParams(location.search).get('sound') : localStorage.getItem(key)) !== 'off';
  } catch { /* Private windows may block storage. */ }
  const Audio = window.AudioContext || window.webkitAudioContext;
  if (!Audio) { button.hidden = true; return () => {}; }
  const sync = () => button.setAttribute('aria-pressed', String(enabled));
  const unlock = () => {
    if (!enabled || document.hidden) return;
    try {
      context ??= new Audio({ latencyHint: 'interactive' });
      if (context.state !== 'running') context.resume().catch(() => {});
    } catch { /* An unavailable audio device must not block the simulation. */ }
  };
  // No autoplay and no backlog: only future crossings after a user gesture.
  for (const type of ['pointerdown', 'keydown', 'touchend']) {
    window.addEventListener(type, unlock, {capture:true, passive:true});
  }
  button.onclick = () => {
    enabled = !enabled;
    sync();
    if (enabled) unlock();
    else {
      playing?.stop();
      context?.suspend().catch(() => {});
    }
    const value = enabled ? 'on' : 'off';
    if (bridge) bridge.postMessage({landfallSound:value});
    else try { localStorage.setItem(key, value); } catch {}
  };
  sync();
  return hit => {
    if (!enabled || document.hidden || context?.state !== 'running' || context.currentTime - last < .8) return;
    try {
      const samples = impactSamples(context.sampleRate, hit.wind);
      const buffer = context.createBuffer(1, samples.length, context.sampleRate);
      buffer.copyToChannel(samples, 0);
      const node = context.createBufferSource();
      node.buffer = buffer;
      node.connect(context.destination);
      node.onended = () => { node.disconnect(); if (playing === node) playing = null; };
      node.start();
      playing = node;
      last = context.currentTime;
    } catch { /* Audio is optional. The map and event log still update. */ }
  };
}
