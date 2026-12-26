export const CLOUD_STEP_HOURS = .5;
// Twelve 150-second circulation integrations per pressure/moisture solve.
// A 60 Hz, a 120 Hz and a stalled display must not take different storm steps.
export const TICKS_PER_HOUR=24;
// Numerical steps and the display run on different clocks. A 24h/s
// request needs 48 half-hour solves/s, not a 24Hz numerical dispatch limit.
// Single-flight back-pressure still bounds work; leave 8% scheduling headroom
// rather than forcing every completed step to idle for twice its compute time.
export const cloudDispatchInterval = (workMs, rate = 1) =>
  Math.max(CLOUD_STEP_HOURS * 1000 / Math.max(1, rate), Math.max(0, workMs || 0) * 1.08);

// Shader warm-up and re-observing a paused field are not solver steps.
// React to sustained load without carrying one stall through a whole storm.
export function cloudStepCost(mean, elapsed, previousHour, nextHour) {
  if (!(nextHour > previousHour) || !Number.isFinite(elapsed) || elapsed <= 0) return mean || 0;
  if (!mean) return elapsed;
  return mean + (Math.min(elapsed, mean * 3) - mean) / 8;
}

export class SimulationClock {
  constructor(fixed = false) { this.fixed=fixed; this.debt = 0; this.measuredHours = 0; this.measuredSeconds = 0; this.actualRate = 0; }
  advance(seconds, rate, running, hours, completedHours) {
    if (!running) { this.debt = 0; this.measuredHours = 0; this.measuredSeconds = 0; this.actualRate = 0; return 0; }
    // Keep blocked time, but never queue minutes of catch-up after a stall.
    // One in-flight tick + one queued tick bounds both latency and memory.
    this.debt = Math.min(CLOUD_STEP_HOURS * 2, this.debt + Math.max(0, seconds) * rate);
    const available = Math.max(0, Math.max(0, completedHours) + CLOUD_STEP_HOURS - hours);
    const ticks=Math.floor((Math.min(this.debt,available)+1e-9)*TICKS_PER_HOUR);
    // Legacy saves can be a fraction of a tick off the pressure lattice.
    const advance=!this.fixed ? Math.min(this.debt,available)
      : available<1/TICKS_PER_HOUR-1e-9&&this.debt>=available
      ? available : ticks/TICKS_PER_HOUR;
    this.debt = Math.max(0,this.debt-advance);
    this.measuredHours += advance; this.measuredSeconds += Math.max(0, seconds);
    if (this.measuredSeconds >= 1) {
      this.actualRate = this.measuredHours / this.measuredSeconds;
      this.measuredHours = 0; this.measuredSeconds = 0;
    }
    return advance;
  }
}

// A completed atmosphere changes on solver ticks, not every display frame.
// Insertions/removals, layer switches and environment edits still publish at once.
export function cloudSolutionKey(sim, layer) {
  const tick = Math.floor((Math.max(0, sim.hours) + 1e-8) / CLOUD_STEP_HOURS);
  return `${tick}:${sim.systems.map(s => s.id).join(',')}:${sim.env.revision}:${layer}`;
}
