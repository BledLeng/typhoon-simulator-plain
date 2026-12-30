import { random, clamp, smooth, sampleEnvironment, radiusOfMaximumWind } from './simulation.js?v=eye-42';
import { wrappingAscent } from './eye-morphology.js?v=eye-42';
import {outerWall, radialProfile} from './wind-profile.js';
import { project, unproject } from './map-math.js';
import { WORLD, longitudeDelta, isMediterranean } from './geography.js';
import { terrainWindFactor, terrainCirculationRadius } from './terrain-interaction.js';
import { surfaceVaporSupply } from './surface-flux.js';
import { flaq_marineTarget, flaq_shallowTarget, flaq_condensation, flaq_reevaporation, flaq_rainbandExchange } from './marine.generated.js';
import {flaq_liftedTarget, flaq_precipitationLoss, flaq_rainColumn, flaq_virgaLoss,
  flaq_surfaceAmount, flaq_soilBalance, flaq_snowShare} from './marine.generated.js';
import { cloudProductPixels, isCloudProduct } from './cloud-products.js?v=cold-towers-52';
import { longitudeNoiseAxis, addNoiseRow } from './noise-grid.js';
import { pressureRange, pressureSurface } from './pressure-field.js';
import { makeCloudKernel } from './moist-kernel-v2.js';
import {bandReturn,overturn} from './cloud-overturning.js';
import {exposeStep} from './cloud-steps.js';
import { UpperCloud } from './upper-cloud.js';
import { precipitationField } from './precipitation.js';
import {heightAt,outbreaks} from './cold-surge.js';
import {scales} from './weather-scales.js';
import {concentration,skinTemperature,updateOceanIce} from './sea-ice.js';
import {wallSubsidence} from './eye-low-cloud.js';
import {advanceSnow,initSnow,landAir,winterPixels} from './snow.js';
import { precipitationPixels } from './precipitation-renderer.js';

export const FIELD_BOUNDS = WORLD;
const DEG = Math.PI / 180;
const saturation = t => 3.8 * Math.exp(.059 * t);
// Each water bin spans less than one alpha level. Compare with the exact next
// half-integer boundary to reproduce round(255 * (1 - exp(-2.6 * water))).
const alphaBins = Uint8Array.from({length:4097}, (_, i) => Math.round(255 * -Math.expm1(-2.6 * i / 1024)));
const alphaBoundary = Float64Array.from({length:256}, (_, a) => a === 255 ? Infinity : -Math.log1p(-(a + .5) / 255) / 2.6);
const littleEndian = new Uint8Array(Uint32Array.of(1).buffer)[0] === 1;
const lightRGB = Uint32Array.from({length:256}, (_, l) => l | Math.min(255, l + 3) << 8 | Math.min(255, l + 6) << 16);
export function cloudOpacity(water) {
  if (water >= 4) return 255;
  const alpha = alphaBins[Math.max(0, water * 1024) | 0];
  return alpha + (water >= alphaBoundary[alpha]);
}

// Correction in km to the tangent departure and its reverse. Integrate
// rotation and fractional inflow in the translating frame, not the
// environmental wind. A pure turn must keep a parcel at the same radius.
export function addArc(arcs,i,x,y,angle,inward) {
  const co=Math.cos(angle),sn=Math.sin(angle),back=Math.exp(clamp(inward,-.65,.65));
  const a=co*back-1-inward,b=sn*back-angle;
  const c=co/back-1+inward,d=sn/back-angle;
  const k=4*i;
  arcs[k]+=x*a+y*b;arcs[k+1]+=y*a-x*b;
  arcs[k+2]+=x*c-y*d;arcs[k+3]+=y*c+x*d;
}

// Reduced-order moist layer, not 3-D NWP. Prognostic quantities are g/kg and °C;
// flow is km/h. Condensate itself supplies rendered alpha (no rotating sprites).
export class MoistAtmosphere {
  constructor(seed, width = 640, height = 448, land = null, bounds = FIELD_BOUNDS, kernel = null) {
    this.width = width; this.height = height; this.seed = seed; this.time = 0;
    this.bounds = bounds;
    this.periodic = bounds.east - bounds.west >= 359.99;
    this.n = width * height; this.land = land || new Uint8Array(this.n);
    this.top = project(0, bounds.north).y;
    this.bottom = project(0, bounds.south).y;
    this.dx = (bounds.east - bounds.west) * DEG / width;
    this.dy = (this.bottom - this.top) / height;
    this.lon = Float32Array.from({ length: width }, (_, x) => bounds.west + (x + .5) * this.dx / DEG);
    this.lat = Float32Array.from({ length: height }, (_, y) => unproject(0, this.top + (y + .5) * this.dy).latitude);
    this.kmx = Float32Array.from(this.lat, lat => 6371 * Math.cos(lat * DEG) * this.dx);
    this.kmy = Float32Array.from(this.lat, lat => 6371 * Math.cos(lat * DEG) * this.dy);
    // Resolution must not choose a different initial sky. Keep the original
    // 512 × 384 seed pattern anchored to geographic coordinates at every LOD.
    const globalTop = project(0, 76).y, globalBottom = project(0, -50).y;
    this.seedY = Float64Array.from(this.lat, lat => (project(0, lat).y - globalTop) / (globalBottom - globalTop) * 384 - .5);
    for (const name of ['vapor', 'water', 'temperature', 'cold', 'u', 'v', 'lift', 'sink', 'dryMix', 'dryVapor', 'coreSupport', 'inflowAscent']) this[name] = new Float32Array(this.n);
    this.next = Array.from({ length: 4 }, () => new Float32Array(this.n));
    this.envFields = {}; this.envTime = -Infinity; this.injected = new Set(); this.initialized = false;
    this.forcingNoise = this.noiseFactory();
    this.seaCooling = new Float32Array(this.n);
    this.soilWater = new Float32Array(this.n); this.soilHeat = new Float32Array(this.n);
    this.convection = new Float32Array(this.n);
    // Advect the suspended water equivalent (mm), not a moving cloud mask.
    this.falling = new Float32Array(this.n);
    this.fallingNext = new Float32Array(this.n);
    this.landedRate = new Float32Array(this.n); // mm/h reaching the surface
    this.fallout = new Float32Array(this.n);    // cloud sink (g/kg/h)
    this.hasPrecipitation = false;
    // The nested kernel reads four arc offsets per cell. A parent-only
    // heap cannot be used here, even when its grid dimensions match.
    this.kernel = (this.periodic || kernel?.arcs ? kernel : null)
      || makeCloudKernel(this.n, this.height, !this.periodic);
    this.arcs = this.periodic ? null : this.kernel?.arcs ?? new Float32Array(4*this.n);
    if (this.periodic) this.upperCloud = new UpperCloud(this.n);
  }
  noiseFactory() {
    const rng = random(this.seed), values = Float32Array.from({ length: 4096 }, rng);
    this.noiseValues = values;
    return (x, y) => {
      const ix = Math.floor(x), iy = Math.floor(y);
      let a = x - ix, b = y - iy; a *= a * (3 - 2 * a); b *= b * (3 - 2 * b);
      const x0 = ix & 63, x1 = (ix + 1) & 63, y0 = (iy & 63) * 64, y1 = ((iy + 1) & 63) * 64;
      return (values[y0 + x0] * (1 - a) + values[y0 + x1] * a) * (1 - b)
        + (values[y1 + x0] * (1 - a) + values[y1 + x1] * a) * b;
    };
  }
  relocate(bounds) {
    // Move the numerical mesh, not a cloud texture. CloudDetails remaps its
    // prognostic state from the old geographical coordinates immediately after.
    this.bounds = bounds;
    this.top = project(0, bounds.north).y; this.bottom = project(0, bounds.south).y;
    this.dx = (bounds.east - bounds.west) * DEG / this.width;
    this.dy = (this.bottom - this.top) / this.height;
    for (let x = 0; x < this.width; x++) this.lon[x] = bounds.west + (x + .5) * this.dx / DEG;
    for (let y = 0; y < this.height; y++) {
      this.lat[y] = unproject(0, this.top + (y + .5) * this.dy).latitude;
      this.kmx[y] = 6371 * Math.cos(this.lat[y] * DEG) * this.dx;
      this.kmy[y] = 6371 * Math.cos(this.lat[y] * DEG) * this.dy;
    }
    this.envTime = -Infinity; this.lightTime = -Infinity;
    this.sampleMaps = null; this.seamSource = null;
  }
  refreshEnvironment(env, hours) {
    // Active, short-lived events need more than two updates per pulse.
    const cadence=env.events?.some(e=>hours>=e.start)?1:3;
    if (hours-this.envTime<cadence && this.initialized && this.envRevision===env.revision)return;
    const seasonDay=env.seasonDay??240,offset=env.airOffset??0;
    // A deliberate change of start date reinitialises seasonal cover.
    // Normal midnight/month rollovers, restoring and the three-hour
    // weather refresh never reset the accumulated snow/ice reservoirs.
    const known=this.initialized && this.climateBase && this.envFields.temperature;
    const reseason=known && this.seasonDay!==seasonDay;
    const rebase=known && (reseason||this.climateBase.air!==offset||this.climateBase.sea!==env.seaTemperature);
    const prior=rebase?this.envFields.temperature.slice():null;
    this.seasonDay=seasonDay;
    this.climateBase={air:offset,sea:env.seaTemperature};
    this.envTime = hours;
    this.envRevision = env.revision;
    const waves=outbreaks(env,hours,this.terrain);
    const day=(env.seasonDay??240)+hours/24;
    const names = ['sst', 'humidity', 'shear', 'u', 'v', 'temperature', 'high', 'trough', 'itcz', 'cold', 'ohc', 'depth26', 'pressure', 'shearX', 'shearY', 'front', 'outbreak', 'mixedTemp', 'iceNormal', 'referenceHeight', 'solar'];
    names.push('airMass','layerVapor');
    for (const name of names) this.envFields[name] ||= new Float32Array(this.n);
    for (const name of ['upperU', 'upperV', 'targetVapor', 'shearCos', 'shearSin', 'convectiveActivity']) this.envFields[name] ||= new Float32Array(this.n);
    // These coefficients are functions of the ambient field only. Keep double
    // precision so caching does not change the thermodynamic equations.
    for (const name of ['thermalHumidity', 'ambientLift', 'activityLift', 'shearContrast', 'activitySector', 'surfaceSaturation']) this.envFields[name] ||= new Float64Array(this.n);
    const stride = 8, gw = Math.ceil(this.width / stride) + 1, gh = Math.ceil(this.height / stride) + 1;
    if(this.environmentLattice?.[0].length!==gw*gh)
      this.environmentLattice=names.map(()=>new Float64Array(this.kernel?.team ? new SharedArrayBuffer(gw*gh*8) : gw*gh));
    const lattice=this.environmentLattice;
    for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
      const column = this.periodic ? (x * stride) % this.width : Math.min(x * stride, this.width - 1);
      const sample = sampleEnvironment(env, this.lon[column], this.lat[Math.min(y * stride, this.height - 1)], hours,waves);
      // Compare the air masses at a common elevation, before the surface
      // diurnal cycle and local terrain. Neighbour reads remain immutable
      // even if each latitude strip is handled by a different worker.
      sample.airMass=sample.temperature+.0057*sample.referenceHeight-.65*sample.solar;
      sample.layerVapor=saturation(sample.temperature)*sample.humidity/100;
      for (let channel = 0; channel < names.length; channel++) lattice[channel][y * gw + x] = sample[names[channel]];
    }
    const grid={w:this.width,h:this.height,gw,gh,stride,names,lattice};
    if(!this.kernel?.team)interpolateLattice(grid,this.envFields,0,names.length);
    if(this.kernel?.team){
      // u and v are completely interpolated before this barrier: a plume at
      // a strip boundary needs the north/south neighbour to compute inflow.
      if(!this.kernel.environment(this,hours,day,environmentRows,grid,interpolateLattice)){
        this.envFields={};this.envTime=-Infinity;
        return this.refreshEnvironment(env,hours);
      }
    }else environmentRows(this,hours,day,0,this.height);
    if(prior){
      // Preserve the local weather anomaly and relative humidity instead
      // of carrying a hot, humid summer air mass into a January start.
      const ambient=this.envFields.temperature;
      for(let i=0;i<this.n;i++){
        const difference=ambient[i]-prior[i];
        this.temperature[i]+=difference;
        this.soilHeat[i]+=difference;
        this.vapor[i]*=Math.exp(.059*difference);
      }
      this.lightTime=-Infinity;
    }
    if(reseason && this.periodic){
      this.seaIce=null;this.snowpack=null;this.coverStamp=undefined;
    }
    initSnow(this);
    updateOceanIce(this,hours);
    if (this.initialized) return;
    const e = this.envFields, seedRow = new Float64Array(this.width);
    const seedAxes = [38, 12, 3].map(scale => longitudeNoiseAxis(this.lon, 512 / 280 / scale, (-40 * 512 / 280 - .5) / scale));
    for (let y = 0; y < this.height; y++) {
      addNoiseRow(this.noiseValues, seedAxes[0], this.seedY[y] / 28, .56, seedRow, true);
      addNoiseRow(this.noiseValues, seedAxes[1], this.seedY[y] / 11, .27, seedRow, false);
      addNoiseRow(this.noiseValues, seedAxes[2], this.seedY[y] / 3, .17, seedRow, false);
      for (let x = 0; x < this.width; x++) {
      const i = y * this.width + x;
      const n = seedRow[x];
      this.temperature[i] = e.temperature[i] + (n - .5) * 5;
      const rh = clamp(e.humidity[i] / 100 + (n - .45) * .9, .2, 1.18);
      this.vapor[i] = saturation(this.temperature[i]) * Math.min(1, rh);
      this.water[i] = Math.max(0, rh - .86) * 3.5;
      this.soilWater[i] = this.land[i] ? clamp((e.humidity[i] - 40) / 100, .05, .6) : 0;
      this.soilHeat[i] = e.temperature[i];
      }
    }
    this.initialized = true;
  }
  point(lon, lat) {
    const center = (this.bounds.west + this.bounds.east) * .5;
    const local = center + longitudeDelta(lon, center);
    return { x: (local - this.bounds.west) * DEG / this.dx - .5, y: (project(0, lat).y - this.top) / this.dy - .5 };
  }
  setOcean(ocean) {
    if (!ocean?.cells.length && !this.hasColdWake) return;
    this.hasColdWake = !!ocean?.cells.length; this.seaCooling.fill(0);
    if (!this.hasColdWake) return;
    const size = ocean.width * ocean.height;
    if (this.oceanGrid?.length !== size || this.oceanRows?.length !== ocean.height) {
      this.oceanGrid = new Float32Array(size);
      this.oceanRows = new Uint8Array(ocean.height);
    }
    const grid = this.oceanGrid, activeRows = this.oceanRows;
    grid.fill(0); activeRows.fill(0);
    for (const [i, cooling] of ocean.cells) {
      grid[i] = cooling; activeRows[Math.floor(i/ocean.width)] = 1;
    }
    // Longitude indices and weights are shared by every row; latitude bounds
    // are shared by every column. Never repeat wrap/modulo for four neighbours
    // at every cell, especially on a global cold-wake update.
    const columns = Array.from(this.lon, lon => {
      const xx = (lon - ocean.west) / ocean.step - .5, ix = Math.floor(xx);
      return [((ix % ocean.width) + ocean.width) % ocean.width,
        (((ix + 1) % ocean.width) + ocean.width) % ocean.width, xx - ix];
    });
    for (let y = 0; y < this.height; y++) {
      const yy = (this.lat[y] - ocean.south) / ocean.step - .5, iy = Math.floor(yy), b = yy - iy;
      const row0 = iy >= 0 && iy < ocean.height ? iy * ocean.width : -1;
      const row1 = iy + 1 >= 0 && iy + 1 < ocean.height ? (iy + 1) * ocean.width : -1;
      if (!activeRows[iy] && !activeRows[iy+1]) continue;
      for (let x = 0; x < this.width; x++) {
        const [left, right, a] = columns[x];
        this.seaCooling[y * this.width + x] = ((row0 < 0 ? 0 : grid[row0 + left]) * (1 - a)
          + (row0 < 0 ? 0 : grid[row0 + right]) * a) * (1 - b)
          + ((row1 < 0 ? 0 : grid[row1 + left]) * (1 - a) + (row1 < 0 ? 0 : grid[row1 + right]) * a) * b;
      }
    }
  }
  sample(array, x, y) {
    if (this.periodic) {
      const w = this.width;
      if (x < 0 || x >= w) x -= Math.floor(x / w) * w;
      y = clamp(y, 0, this.height - 1.001);
      const ix = Math.floor(x), iy = Math.floor(y), a = x - ix, b = y - iy, j = ix === w - 1 ? 0 : ix + 1;
      return (array[iy * w + ix] * (1 - a) + array[iy * w + j] * a) * (1 - b)
        + (array[(iy + 1) * w + ix] * (1 - a) + array[(iy + 1) * w + j] * a) * b;
    }
    x = clamp(x, 0, this.width - 1.001); y = clamp(y, 0, this.height - 1.001);
    const ix = Math.floor(x), iy = Math.floor(y), a = x - ix, b = y - iy, i = iy * this.width + ix;
    return (array[i] * (1 - a) + array[i + 1] * a) * (1 - b)
      + (array[i + this.width] * (1 - a) + array[i + this.width + 1] * a) * b;
  }
  forStorm(s, radius, visit, touched = null) {
    const p = this.point(s.lon, s.lat), iy = clamp(Math.round(p.y), 0, this.height - 1);
    const rx = radius / this.kmx[iy], ry = radius / this.kmy[iy];
    const firstX = this.periodic ? Math.max(Math.floor(p.x-rx),Math.ceil(p.x-this.width/2)) : Math.max(1,Math.floor(p.x-rx));
    const lastX = this.periodic ? Math.min(Math.ceil(p.x+rx),firstX+this.width-1) : Math.min(this.width-2,Math.ceil(p.x+rx));
    const radiusSquared = radius * radius, w = this.width;
    for (let y = Math.max(1, Math.floor(p.y - ry)); y <= Math.min(this.height - 2, Math.ceil(p.y + ry)); y++) {
      const dy = (p.y - y) * this.kmy[y], dySquared = dy * dy, kmx = this.kmx[y], row = y * w;
      if (dySquared > radiusSquared) continue;
      if (touched && lastX >= firstX) {
        const crosses = this.periodic && (firstX < 1 || lastX >= w-1);
        touched.lo[y] = Math.min(touched.lo[y], crosses ? 0 : firstX);
        touched.hi[y] = Math.max(touched.hi[y], crosses ? w-1 : lastX);
      }
      for (let x = firstX; x <= lastX; x++) {
        const dx = (x - p.x) * kmx, squared = dx * dx + dySquared;
        if (squared > radiusSquared) continue;
        const column = x >= 0 && x < w ? x : ((x % w) + w) % w;
        visit(row + column, dx, dy, Math.sqrt(squared));
      }
    }
  }
  inject(systems) {
    if (this.injected.size > 512) this.injected = new Set(systems.filter(s => this.injected.has(s.id)).map(s => s.id));
    for (const s of systems) {
      if (this.injected.has(s.id)) continue;
      this.injected.add(s.id);
      if (!s.injected) continue;
      this.injectionRevision = (this.injectionRevision || 0) + 1;
      // A manually seeded cloud is a moist complex, not a round storm stamp.
      // Different thermals share a broad vapour envelope; thereafter the
      // ordinary moist solver alone condenses, transports and rains them out.
      const cells=[];
      if(s.kind==='cloud'){
        const rng=random((s.seed ?? (this.seed^Math.imul(s.id,2654435761)))>>>0);
        const phase=rng()*2*Math.PI, cs=Math.cos(phase), sn=Math.sin(phase);
        for(let k=0;k<6;k++){
          const a=(rng()-.5)*1.65,b=(rng()-.5)*.68, width=.22+rng()*.28;
          cells.push([(a*cs-b*sn)*s.radius,(a*sn+b*cs)*s.radius,1/(s.radius*width)**2]);
        }
      }
      this.forStorm(s, s.radius * 2, (i, dx, dy, r) => {
        const amount = Math.exp(-r * r / (s.radius * s.radius * .6));
        let thermal=amount;
        if(cells.length){
          thermal=0;
          for(const [cx,cy,inv] of cells)thermal+=Math.exp(-((dx-cx)**2+(dy-cy)**2)*inv);
          thermal*=.66;
        }
        this.vapor[i] += 1.4*amount + .8*thermal; this.water[i] += thermal*.7; this.temperature[i] -= thermal;
      });
    }
  }
  flow(systems, reuseGeometry = false, dt=0) {
    const e = this.envFields;
    this.hasTransportWind = true;
    if (!this.periodic && reuseGeometry && this.flowGeometry?.environment === this.envTime && this.flowGeometry.dt===dt) {
      const g = this.flowGeometry;
      this.u.set(g.u); this.v.set(g.v); this.dryMix.set(g.dryMix); this.dryVapor.set(g.dryVapor);
      this.lift.set(g.displacement); this.sink.set(g.sink);
      for (let i = 0; i < this.n; i++) {
        if (g.moistLift[i] === 0 && g.moistSink[i] === 0) continue;
        const rh = clamp(this.vapor[i] / saturation(this.temperature[i]), 0, 1.05);
        this.lift[i] += g.moistLift[i] * smooth(.62, 1, rh) / (1 + this.cold[i] * .7);
        this.sink[i] = g.sink[i] + g.moistSink[i] * smooth(.72, 1, rh);
      }
      this.coldPoolFlow();
      return;
    }
    // A nested mesh takes four short transport steps for every parent step.
    // Vortex geometry is unchanged across them; moisture and cold pools are NOT.
    const geometry = this.periodic ? null : (this.flowGeometry ||= {
      ...Object.fromEntries(['u', 'v', 'dryMix', 'dryVapor', 'sink', 'moistLift', 'moistSink', 'displacement'].map(key => [key, new Float64Array(this.n)])),
    });
    if (geometry) {
      geometry.displacement.fill(0);geometry.sink.fill(0); geometry.moistLift.fill(0); geometry.moistSink.fill(0);
      geometry.dt=dt;this.arcs.fill(0);
    }
    this.u.set(e.u); this.v.set(e.v); this.lift.fill(0); this.sink.fill(0);
    this.dryMix.fill(0); this.dryVapor.fill(0);
    this.coreSupport.fill(0);
    this.inflowAscent.fill(0);
    const touched = this.periodic ? (this.flowRows ||= {
      lo:new Int32Array(this.height), hi:new Int32Array(this.height)
    }) : null;
    if (touched) { touched.lo.fill(this.width); touched.hi.fill(-1); }
    let hasCyclone = false;
    for (const s of systems) {
      if (s.kind === 'cloud' || s.wind < 3) continue;
      const anti = s.kind === 'anticyclone', extra = s.kind === 'extratropical';
      hasCyclone ||= !anti;
      const transition = s.transition ?? (extra ? 1 : 0);
      const hybrid = s.subtropicality ?? Number(s.kind === 'subtropical');
      const tropicalCore = radiusOfMaximumWind(s);
      const rmw = anti ? s.radius * .4 : tropicalCore + (s.radius * .4 - tropicalCore) * transition;
      const cycle = s.eyewallCycle, outer = cycle?.strength || 0, inner = cycle?.inner ?? 1;
      const sign = (s.lat < 0 ? -1 : 1) * (anti ? -1 : 1);
      const dryCos = Math.cos(s.dryAirAngle || 0), drySin = Math.sin(s.dryAirAngle || 0);
      const backgroundVentilation = 1 - smooth(.05,.45,s.dryIntrusion || 0);
      // Updraughts precede spin-up. Do not switch on a second, wind-driven
      // cloud source as soon as the track crosses a category boundary.
      const heating=s.fieldHeating??s.columnHeating;
      const engine=Number.isFinite(heating)
        ? smooth(.055,.74,.36*heating+.64*(s.sustainedHeating??heating))
        : smooth(.06,.9,s.convection??s.organization);
      const mature=engine*smooth(.31,.82,s.organization)*(1-transition);
      const overturning = smooth(.4,.8,mature);
      const feederStrength = anti || extra ? 0
        : (.22+.78*engine) * smooth(.21, .78, s.organization) * (1-transition) * (1-hybrid)
          * (1 - smooth(.24, .76, s.dryIntrusion || 0));
      const coherence = engine * smooth(.48, .9, s.organization)
        * (.23+.77*smooth(.22,.82,s.warmCore??s.organization))
        * (1 - .7 * (s.dryIntrusion || 0)) * (1 - transition)
        * (.35 + .65 * smooth(.25, .85, s.coreSymmetry ?? 0)) * (1 - .8 * hybrid);
      // Advect the vortex's moist envelope with its actual translation. The
      // old flow moved air only with the ambient steering while the marker
      // followed beta/Fujiwara/manual steering: the low could leave its own
      // moisture behind and repeatedly enter an empty mesh as a round blob.
      const center = this.point(s.lon, s.lat);
      const centerRow=clamp(Math.round(center.y),0,this.height-1);
      const driftU = Number.isFinite(s.u) ? s.u - this.sample(e.u, center.x, center.y) : 0;
      const driftV = Number.isFinite(s.v) ? s.v - this.sample(e.v, center.x, center.y) : 0;
      // Before the eyewall closes, deep bursts can occur inside the RMW.
      // Do not prescribe a hollow annulus merely because a radius exists.
      // A closed convecting wall drives a compensating interior downdraft
      // BEFORE the eye becomes cloud-free. Using optical visibility as the
      // only source of descent trapped intense storms beneath their overcast.
      const shear=this.sample(e.shear,center.x,center.y);
      const wallDescent=wallSubsidence(s,shear);
      // Displacement accumulated over a core turnover, relative to the
      // radius of max wind. Strong, well-coupled vortices realign faster.
      const slip=3.25*shear/Math.max(12,s.wind*(.65+.35*s.organization));
      const tilt=(1-transition)*(1-.55*hybrid)*smooth(3,14,shear)*slip/Math.sqrt(1+slip*slip);
      // A tilt can displace a nascent updraft, but a weak low has no
      // overturning circulation to drive compensating dry descent.
      const ventPower=smooth(10,20,s.wind)*smooth(.25,.56,s.organization);
      const axisX=this.sample(e.shearCos,center.x,center.y),axisY=this.sample(e.shearSin,center.x,center.y);
      const axisScale=1/Math.max(.12,Math.hypot(axisX,axisY));
      const coreDescent = (Number.isFinite(s.fieldHeating)
        ? wallDescent : Math.max(s.eye || 0,wallDescent)) * (1-transition);
      const wallClosure = smooth(.08,.65,coreDescent);
      // Warm-core recirculation: compare the rate of turning to the time
      // needed to replenish buoyancy over the ocean. Weak, tilted and
      // replacing cores cannot feed coherent ascent across the dry sector.
      const recharge = s.kind === 'disturbance' && !s.absorbedBy
        ? coherence * smooth(.45,.84,s.warmCore || 0) * smooth(.42,.76,s.sustainedHeating ?? 0)
          * (1 - .92*outer) * (1 - smooth(.12,.52,s.dryIntrusion || 0))
        : 0;
      // First moment of the current wall updraughts. Compensating
      // descent begins on the less convective side of the obscured core.
      // The offset vanishes with azimuthally uniform heating.
      let coreConvection=0,mx=0,my=0;
      if (mature>.05||coreDescent>0) {
        const px=rmw/this.kmx[centerRow],py=rmw/this.kmy[centerRow];
        for(let j=0;j<16;j++){
          const x=Math.cos(j*Math.PI/8),y=Math.sin(j*Math.PI/8);
          const heat=this.sample(this.convection,center.x+px*x,center.y-py*y);
          coreConvection+=heat;
          mx+=heat*x;my+=heat*y;
        }
        const offset=rmw*(.64-.41*wallClosure)/(coreConvection+.32);
        mx*=offset;my*=offset;
        coreConvection/=16;
      }
      // Mass return follows the current source, not peak winds. A weakening
      // updraft must stop draining the low-level feeder flow.
      const exportRate = mature * smooth(.001,.085,coreConvection);
      const moatContrast = outer ? smooth(.12, .85, (cycle.radius - rmw) / rmw) : 0;
      this.forStorm(s, Math.min(s.customRadius ? 6500 : 1500, s.radius * 2.5), (i, dx, dy, r) => {
        // The centre has no tangential direction, but must still subside.
        r = Math.max(.01,r);
        const damaged = !anti && s.terrainAsymmetry > .0001;
        const bearing = damaged ? Math.atan2(dx, dy) : 0;
        const reach = damaged ? terrainCirculationRadius(s, bearing) : s.radius;
        const taper = Math.exp(-r * r / (reach * reach * 2));
        const secondary = outerWall(r, cycle);
        const terrainFactor = damaged ? terrainWindFactor(s, bearing, r) : 1;
        const tangential = s.wind * 3.6 * radialProfile(r, rmw, inner, outer * secondary, taper, terrainFactor);
        // Mature eyewall convergence must not continue unchanged into the eye:
        // that used to lift/condense the centre faster than subsidence cleared it.
        const eyeDistance = coreDescent>0 && r<rmw*3
          ? Math.sqrt((dx+mx)**2+(dy+my)**2) : r;
        const eyeInterior = !anti ? coreDescent * (1 - smooth(rmw * .35, rmw, eyeDistance)) : 0;
        const inflow = tangential * .13 * s.organization * (1 - eyeInterior) * (anti ? -1 : 1);
        this.u[i] += (-sign * dy * tangential - dx * inflow) / r + driftU * taper;
        this.v[i] += (sign * dx * tangential - dy * inflow) / r + driftV * taper;
        if(geometry && tangential*dt>.02*r){
          addArc(this.arcs,i,dx,dy,sign*tangential*dt/r,inflow*dt/r);
        }
        // Convergent boundary-layer flow lifts moist air across a resolved
        // eyewall and rain envelope; no painted spiral or fixed cloud sprite.
        if (anti) {
          const sinking = .16 * s.organization * taper;
          this.sink[i] += sinking;
          if (geometry) geometry.sink[i] += sinking;
          return;
        }
        // Established, moist warm-core circulation can sustain an eyewall.
        // Preserve that regime without granting the same annular convection
        // to every moderate/dry vortex. This is a tendency coefficient, not
        // cloud water or a rendered mask; RH still gates the actual ascent.
        this.coreSupport[i] = Math.max(this.coreSupport[i], coherence * terrainFactor
          * (.36+.64*smooth(.23,.99,r/rmw))
          * (1 - smooth(rmw * 1.5, rmw * 3, r)));
        if (!extra && s.dryIntrusion > .001) {
          const sector = Math.max(0, (dx * dryCos + dy * drySin) / r) ** 2;
          const mixing = .4 * s.dryIntrusion * sector * smooth(rmw, rmw * 2, r) * Math.exp(-r / s.radius);
          this.dryMix[i] += mixing;
          this.dryVapor[i] += mixing * saturation(e.temperature[i]) * clamp(s.dryAirHumidity / 100, .2, .8);
        }
        const directional = (dx * e.shearCos[i] + dy * e.shearSin[i]) / r;
        const shearEffect=smooth(1,8,e.shear[i]);
        // Environmental shear can ventilate the upshear rainbands even when
        // no discrete inner-core dry-intrusion event is active. Exchange air
        // on a crossing timescale (km/h / km), not a circular cloud mask.
        if (!extra && directional < 0 && backgroundVentilation > 0) {
          const exchange = flaq_rainbandExchange(backgroundVentilation,directional,e.shear[i],reach,taper,eyeInterior,r,rmw);
          this.dryMix[i] += exchange;
          this.dryVapor[i] += exchange * e.targetVapor[i];
        }
        const asymmetry = Math.max(0, directional) * (s.baroclinicity || .2);
        const frontal = (1 + (asymmetry - 1) * transition)
          * (1 - .55 * hybrid + .55 * hybrid * Math.max(0, .4 + .6 * directional));
        // Follow the vortex-relative shear across the core, not a local
        // reversal from an adjacent environmental cell. New updrafts start
        // on the anticyclonic flank, then turn cyclonically as they deepen.
        const along=(dx*axisX+dy*axisY)*axisScale/r;
        const across=sign*(dy*axisX-dx*axisY)*axisScale/r;
        const innerWeight=1-smooth(1.4,5.5,r/rmw);
        const displaced=tilt*(.52+.48*innerWeight);
        const convergence=.93*along-.37*across;
        const exposure=displaced*smooth(-.2,.93,-along+.18*across);
        const shearContrast=e.shearContrast[i]*(1-.78*innerWeight);
        const moistureSector = clamp(this.vapor[i] / saturation(this.temperature[i]), 0, 1.05);
        const coldSuppression = 1 / (1 + this.cold[i] * .7);
        const localCore=rmw*(1+.78*tilt*(.88*along+.32*across));
        // Outside the eyewall, maritime boundary-layer inflow can condense
        // new feeder clouds out of clear air. Let ambient disturbances, shear
        // and surface cooling choose the active sectors. No dependence on
        // the displayed wind radii or existing cloud opacity.
        let feeder = 0, interband = 0, resupply=0;
        if (feederStrength > 0 && !this.land[i] && r > 1.4 * rmw && r < 1.65 * reach) {
          const warmWater = smooth(24.5, 29, e.sst[i] - this.seaCooling[i]);
          const ventilation = 1 - smooth(7, 23, e.shear[i])*(1-.57*smooth(.12,.89,convergence));
          const boundaryInflow = smooth(1.1, 6.5, inflow);
          const envelope = smooth(1.4 * rmw, 2.8 * rmw, r) * (1 - smooth(.94 * reach, 1.65 * reach, r));
          // Trace the inflow back through the upstream boundary layer. A
          // thermally favourable sea alone cannot feed every azimuth equally.
          const distance=Math.min(215,.82*r);
          const a=sign*distance/r,ca=Math.cos(a),sa=Math.sin(a);
          const ax=(ca*dx+sa*dy)*1.23,ay=(ca*dy-sa*dx)*1.23;
          const px=center.x+ax/this.kmx[centerRow],py=center.y-ay/this.kmy[centerRow];
          // A recently rained-out plume may be almost saturated and still
          // have negative buoyancy. Sample the transported air, including
          // evaporation-cooled downdrafts, not the background RH lattice.
          const rh=this.sample(this.vapor,px,py)/saturation(this.sample(this.temperature,px,py));
          const supply=smooth(.57,.93,.78*rh+.0022*this.sample(e.humidity,px,py));
          // Warm inflow can recover enthalpy from the sea while travelling
          // toward the core. Sample its origin rather than forcing a ring
          // of negative buoyancy everywhere under the upper return branch.
          const heat=smooth(-.3,3.5,e.sst[i]-this.seaCooling[i]-this.temperature[i]);
          resupply=warmWater*smooth(.46,.81,rh)*smooth(8,45,tangential)
            *(.38+.62*heat)*ventilation;
          const pool=this.sample(this.cold,px,py);
          const gust=smooth(.04,.68,pool-this.cold[i]);
          // Wind-enhanced surface flux can rebuild a cool parcel's energy
          // during its transit over warm water. A cold wake limits recovery.
          const recovery=warmWater*smooth(27,103,tangential)*smooth(.3,2.8,e.sst[i]-this.seaCooling[i]-this.temperature[i]);
          // Surface flux is not instantaneous recovery of the entire
          // column. A precipitating parcel carries the low-entropy wake
          // of the last band into the next sector. Follow the upstream
          // cold pool and let an active updraught resist dilution.
          const wetLoad=this.cold[i]+.23*this.water[i];
          // An organized warm core has a continuous, fast inflow of
          // enthalpy. Its overturning already accounts for inner descent.
          const isolated=1-.80*coherence*(1-smooth(2.25,5.8,r/rmw));
          const loading=smooth(.42,2.38,.68*wetLoad+.32*pool)*(1-.53*recovery)*isolated;
          const stratiform=.061/(.061+this.convection[i]);
          const stable=loading*stratiform;
          // New ascent favours the leading edge of an outflow boundary.
          // Its wake descends until the ocean restores the buoyancy.
          const activity=.5*e.activitySector[i]+.5*this.sample(e.activitySector,px,py);
          // Where the inflow overtakes the translating centre the wind
          // at the surface does more work. Keep boundary-layer triggering
          // patchy: stable wakes do not keep firing because they are wet.
          const airU=e.u[i]+driftU*taper,airV=e.v[i]+driftV*taper;
          const projection=sign*(dx*airV-dy*airU)/r;
          const relative=projection/Math.sqrt(135+airU*airU+airV*airV);
          const front=this.sample(e.activitySector,px,py)-e.activitySector[i];
          const flux=relative+.67*front+.6*(activity-.5);
          const recoveryZone=smooth(2.1,5,r/rmw);
          const flare=smooth(-.1,.84,flux+.26*shearEffect*directional+.35*gust);
          const supplyEdge=this.sample(this.water,px,py)-this.water[i];
          const boundary=supplyEdge/(.18+Math.abs(supplyEdge));
          resupply*=(1-.46*loading)*(.48+.52*flare);
          const convergenceLine=.21*flux+.11*boundary+.31*gust+.083*shearEffect*directional;
          const cells=smooth(.37,.88,.50*activity+.29*supply+(.025*shearEffect+.15*tilt)*directional
            +.119*resupply+recoveryZone*convergenceLine-.32*loading-.22*stable+.061*recovery);
          const inflowFlux=feederStrength*warmWater*boundaryInflow*envelope;
          feeder=inflowFlux*ventilation*cells*(.32+.68*smooth(.57,.91,rh))*(.62+.43*flare);
          // Rain-cooled outflow requires a rain source. Previously clear,
          // subsaturated sectors had the strongest permanent downdraft.
          interband=inflowFlux*((1-cells)*(.058*loading+.025*gust+.038*pool/(.6+pool))
            +.057*stable)*isolated;
        }
        // An organized inner wall is an outcome reserved for mature moist
        // cores. A dry, moderate storm must not be forced into a uniform torus.
        const coreWidth = rmw * (.85 - .35 * coherence);
        const ascentCenter = localCore * (.55 + .45 * wallClosure);
        const coreLift = s.organization * terrainFactor * terrainFactor * ((.22 + .2 * coherence) * inner * Math.exp(-(((r - ascentCenter) / coreWidth) ** 2))
          + .44 * outer * secondary
          + .82 * feeder
          + .12 * (1 - eyeInterior) * Math.exp(-r / Math.max(80, s.radius * .8)));
        const activation=e.activitySector[i]+(1-e.activitySector[i])
          *(.52*this.coreSupport[i]+.34*feeder);
        let moistLift=frontal*(1+shearContrast*directional)*activation*coreLift
          *(1+displaced*(.68*convergence-.26))*(1-.76*exposure);
        // Convection must replenish the ventilated side, while the low
        // level wind continues turning underneath a displaced canopy.
        if(exposure>.001){
          const vent=ventPower*exposure*taper*smooth(.24,.95,r/rmw)*(.068+.16*innerWeight);
          this.sink[i]+=vent;
          if(geometry)geometry.sink[i]+=vent;
          this.coreSupport[i]*=1-.86*exposure;
        }
        // Vertical motion forced by the tilted vortex can lift a
        // subsaturated parcel to its condensation level. Applying the
        // saturated latent-heating gate to this term prevents any return
        // of deep convection once dry air reaches the centre.
        if(tilt>.002&&convergence>0&&!this.land[i]){
          const forced=tilt*smooth(.04,.95,convergence)*smooth(.13,1.26,r/rmw)
            *(1-smooth(2.6,6.2,r/rmw))*taper*terrainFactor*s.organization
            *smooth(18,35,s.wind)*smooth(22,28,e.sst[i]-this.seaCooling[i]);
          const displacement=.28*forced*smooth(.43,.91,moistureSector)/(1+.6*this.cold[i]);
          this.lift[i]+=displacement;
          if(geometry)geometry.displacement[i]+=displacement;
        }
        if(recharge>0 && !this.land[i] && tangential>42 && e.shear[i]<15){
          const surface=e.sst[i]-this.seaCooling[i];
          const fuel=smooth(25,29,surface)*smooth(.1,2.2,surface-this.temperature[i]);
          const trapped=smooth(.18,.72,tangential/r)*smooth(42,96,tangential);
          const wall=1-smooth(1.48,4.3,r/rmw);
          const columns=smooth(.014,.14,this.convection[i]+.024*e.activitySector[i]);
          const coupled=wall+(1-wall)*(.035+.65*columns+.23*feeder);
          const moist=smooth(.6,.92,moistureSector)*(1-smooth(5,15,e.shear[i]));
          const renewal=recharge*trapped*moist*fuel*terrainFactor*(1-eyeInterior)*coupled;
          this.coreSupport[i]=Math.max(this.coreSupport[i],renewal);
          // Compete with established plumes for buoyancy. No extra water
          // is inserted; the moist step still has to reach saturation.
          const spent=smooth(1.05,2.4,this.water[i])*smooth(.04,.22,this.convection[i]);
          moistLift+=renewal*smooth(.65,2,r/rmw)*(1-spent)*Math.max(0,.56-.76*moistLift);
        }
        this.lift[i] += moistLift*smooth(.62,1,moistureSector)*coldSuppression;
        // An interrupted sector cannot keep the undamaged eye's prescribed
        // clearing/downward return circulation. Condensate still evolves in
        // step(); no mountain mask is ever applied to rendered cloud alpha.
        const eyeSink = coreDescent * terrainFactor * (1.4 + .8 * wallDescent)
          * Math.exp(-((eyeDistance / (rmw * (.46 + .22 * wallDescent))) ** 2));
        this.sink[i] += eyeSink;
        // Compensating descent outside organized convection. Weak lows do not
        // punch a hole in the sky. Wet/convergent sectors retain feeder bands;
        // drying is a tendency in q/c/T, never an opacity/texture mask.
        const outerReturn = smooth(rmw * 2, Math.max(rmw * 3, s.radius * .65), r)
          * Math.exp(-((r / (s.radius * 1.7)) ** 2));
        const wetSector = smooth(.72, 1, moistureSector);
        // Shear-tilted convection has a compensating upshear downdraft.
        // Apply the moisture-dependent tendency in both full and reused
        // geometries. Neither radius of a displayed ring is an input.
        const upshear = shearEffect * Math.max(0,-directional);
        const deficit = 1 - .8 * smooth(75,94,e.humidity[i]);
        const ventilationSink = 1.9 * overturning * smooth(.24,.53,r/reach)
          * smooth(1,1.45,r/rmw) * deficit * taper * upshear;
        // Compensating subsidence follows the overturning mass flux, not
        // peak wind alone. A ventilated, weakly convecting core cannot keep
        // flushing the whole marine boundary layer to 60% RH indefinitely.
        // A warm sea replenishes the inflowing boundary layer while the
        // free troposphere above subsides. Do not apply the full upper-level
        // drying rate to the mixed layer as well as explicit dryMix.
        const refill=this.land[i]?0:smooth(23,29,e.sst[i]-this.seaCooling[i])
          *smooth(10,54,tangential)*(1-smooth(8,22,e.shear[i]))*(1-eyeInterior);
        const returnFlow = exportRate * terrainFactor * (outerReturn
          * (1 - .45 * shearEffect*Math.max(0,directional)) * (1 - .83*feeder)
            * (1-.67*resupply)*(.41+.59*smooth(.02,.87,this.cold[i]+.22*this.water[i])) + ventilationSink)
          * (1-refill*(.41+.27*e.activitySector[i]+.17*feeder));
        this.sink[i] += returnFlow * (.12 - .085 * wetSector)+interband;
        if (geometry) {
          geometry.moistLift[i] += moistLift;
          geometry.sink[i] += eyeSink + returnFlow * .12+interband;
          geometry.moistSink[i] -= returnFlow * .085;
        }
        if (outer) {
          const moat = (rmw + cycle.radius) * .5, width = Math.max(8, (cycle.radius - rmw) * .25);
          const moatSink = outer * moatContrast * .35 * Math.exp(-(((r - moat) / width) ** 2));
          this.sink[i] += moatSink;
          if (geometry) geometry.sink[i] += moatSink;
        }
      }, touched);
    }
    if (hasCyclone) this.resolveInflowAscent(touched);
    if (geometry) {
      for (const key of ['u', 'v', 'dryMix', 'dryVapor']) geometry[key].set(this[key]);
      geometry.environment = this.envTime;
    }
    this.coldPoolFlow();
  }
  resolveInflowAscent(touched) {
    // Isolate prescribed vortex convergence BEFORE cold-pool outflow. Ambient
    // fronts, monsoon convergence and ordinary cloud renewal retain their
    // existing physics. This geometry is reused with the velocity cache.
    const w = this.width, e = this.envFields;
    for (let y = 0; y < this.height; y++) {
      const up=Math.max(0,y-1), down=Math.min(this.height-1,y+1);
      // Only vortex-modified winds differ from ambient. Include the stencil
      // halo; a wrapped interval conservatively covers the full row.
      const lo=touched? Math.max(0,Math.min(touched.lo[y]-1,touched.lo[up],touched.lo[down])):0;
      const hi=touched? Math.min(w-1,Math.max(touched.hi[y]+1,touched.hi[up],touched.hi[down])):w-1;
      for (let x = lo; x <= hi; x++) {
      const i = y * w + x;
      const left = x ? i - 1 : (this.periodic ? i + w - 1 : i);
      const right = x < w - 1 ? i + 1 : (this.periodic ? i - w + 1 : i);
      const above = up*w+x, below = down*w+x;
      const divergence = ((this.u[right] - e.u[right]) - (this.u[left] - e.u[left])) / (2 * this.kmx[y])
        - ((this.v[below] - e.v[below]) - (this.v[above] - e.v[above])) / (2 * this.kmy[y]);
      this.inflowAscent[i] = Math.max(0, -divergence * 2);
      }
    }
  }
  coldPoolFlow() {
    const w = this.width;
    const cold = this.coldPressure();
    // The cold pool is prognostic and must be recomputed on EVERY substep.
    for (let y = 1; y < this.height - 1; y++) for (let x = this.periodic ? 0 : 1; x < (this.periodic ? w : w - 1); x++) {
      const i = y * w + x;
      const left = x ? i - 1 : i + w - 1, right = x + 1 < w ? i + 1 : i - w + 1;
      this.u[i] -= 240 * (cold[right] - cold[left]) / (2 * this.kmx[y]);
      this.v[i] += 240 * (cold[i + w] - cold[i - w]) / (2 * this.kmy[y]);
    }
  }
  // The pressure head of a spreading cold pool integrates buoyancy over
  // kilometres. Differentiating single 4 km cells created an alternating
  // grid-scale convergence feedback, particularly in non-rotating convection.
  coldPressure() {
    const w=this.width,h=this.height,mid=h>>1;
    const rx=Math.min(w-1,Math.round(14/this.kmx[mid])),ry=Math.min(h-1,Math.round(14/this.kmy[mid]));
    if(!rx&&!ry)return this.cold;
    const src=this.cold, tmp=this.coldRow ||= new Float32Array(this.n), out=this.coldArea ||= new Float32Array(this.n);
    const ix=this.periodic ? i=>(i+w)%w : i=>Math.min(w-1,Math.max(0,i));
    for(let y=0;y<h;y++){
      const row=y*w;let sum=0;
      for(let x=-rx;x<=rx;x++)sum+=src[row+ix(x)];
      for(let x=0;x<w;x++){
        tmp[row+x]=sum/(2*rx+1);
        sum+=src[row+ix(x+rx+1)]-src[row+ix(x-rx)];
      }
    }
    for(let x=0;x<w;x++){
      let sum=0;
      for(let y=-ry;y<=ry;y++)sum+=tmp[Math.max(0,y)*w+x];
      for(let y=0;y<h;y++){
        out[y*w+x]=sum/(2*ry+1);
        sum+=tmp[Math.min(h-1,y+ry+1)*w+x]-tmp[Math.max(0,y-ry)*w+x];
      }
    }
    return out;
  }
  advectCloud(dt) {
    // Limited semi-Lagrangian MacCormack (Selle et al., 2008). Correct only
    // transport, NOT irreversible condensation/rain/evaporation. This retains
    // resolved filaments as they turn instead of blurring them into a ring.
    // The donor-cell extrema limiter prevents invented water or dark halos.
    const w = this.width, h = this.height, e = this.envFields;
    this.cloudTransport ||= Array.from({ length: 4 }, () => new Float32Array(this.n));
    const [predicted, corrected, minimum, maximum] = this.cloudTransport;
    const {u, v, water, kmx, kmy} = this, {upperU, upperV} = e;
    const periodic = this.periodic;
    const longitude = periodic
      ? x => x >= 0 && x < w ? x : x - Math.floor(x / w) * w
      : x => clamp(x, 0, w - 1.001);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const bx = longitude(x - ((u[i]+upperU[i])*dt-(this.arcs?this.arcs[4*i]:0))/kmx[y]);
      const by = clamp(y + ((v[i]+upperV[i])*dt-(this.arcs?this.arcs[4*i+1]:0))/kmy[y], 0, h - 1.001);
      const ix = Math.floor(bx), iy = Math.floor(by), a = bx - ix, b = by - iy, j = iy * w + ix;
      const jr = ix === w - 1 ? iy * w : j + 1;
      const q00 = water[j], q10 = water[jr], q01 = water[j + w], q11 = water[jr + w];
      predicted[i] = (q00 * (1 - a) + q10 * a) * (1 - b) + (q01 * (1 - a) + q11 * a) * b;
      minimum[i] = Math.min(q00, q10, q01, q11); maximum[i] = Math.max(q00, q10, q01, q11);
    }
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const bx = longitude(x + ((u[i]+upperU[i])*dt+(this.arcs?this.arcs[4*i+2]:0))/kmx[y]);
      const by = clamp(y - ((v[i]+upperV[i])*dt+(this.arcs?this.arcs[4*i+3]:0))/kmy[y], 0, h - 1.001);
      const ix = Math.floor(bx), iy = Math.floor(by), a = bx - ix, b = by - iy, j = iy * w + ix;
      const jr = ix === w - 1 ? iy * w : j + 1;
      const reverse = (predicted[j] * (1-a) + predicted[jr] * a) * (1-b)
        + (predicted[j+w] * (1-a) + predicted[jr+w] * a) * b;
      corrected[i] = clamp(predicted[i] + .5 * (water[i] - reverse), minimum[i], maximum[i]);
    }
    return corrected;
  }
  step(dt, systems, reuseGeometry = false) {
    // A moving nest advances in smaller steps. Its reported rate and
    // detrainment must include every substep of this parent interval.
    if(!this.periodic){
      if(!reuseGeometry)this.rainElapsed=0;
      if(this.rainElapsed){
        (this.previousRate??=new Float32Array(this.n)).set(this.landedRate);
        (this.previousLoss??=new Float32Array(this.n)).set(this.fallout);
      }
      this.rainElapsed+=dt;
      this.rainWeight=dt/this.rainElapsed;
    }
    this.flow(systems, reuseGeometry, dt);
    if(this.periodic)overturn(this,dt);
    else bandReturn(this,dt);
    const transported = !this.kernel && this.secondOrderTransport !== false ? this.advectCloud(dt) : null;
    const [q1, c1, t1, p1] = this.next, e = this.envFields, w = this.width;
    const convection = this.convection, convectionNext = this.convectionNext ||= new Float32Array(this.n);
    if (this.kernel) {
      this.kernel.step(this, dt, transported);
      this.finishStep(); return;
    }
    const convectionResponse = 1 - Math.exp(-dt / 1.5);
    const relaxT = 1 - Math.exp(-dt / 24), relaxQ = 1 - Math.exp(-dt / 18);
    const condenseRate = 1 - Math.exp(-dt * 3), coldRate = 1 - Math.exp(-dt / 8);
    const {falling,fallingNext,landedRate,fallout}=this;
    // Keep the hot numerical loop on typed arrays. No field lookups through
    // changing parent/nest object layouts for every scalar/cell/substep.
    const { vapor, water, temperature, cold: coldField, u, v, land, seaCooling,
      soilHeat, soilWater, inflowAscent, coreSupport, lift, sink, dryMix, dryVapor } = this;
    const { upperU, upperV, sst, thermalHumidity, activityLift, front, activitySector,
      ambientLift, temperature: ambientTemperature, surfaceSaturation, targetVapor } = e;
    const h = this.height, periodic = this.periodic;
    for (let y = 0; y < this.height; y++) {
      const kmx = this.kmx[y], kmy = this.kmy[y];
      const mixX = Math.min(.12, 18 * dt / (kmx * kmx));
      const mixY = Math.min(.12, 18 * dt / (kmy * kmy));
      const aboveRow = Math.max(0, y - 1) * w, belowRow = Math.min(h - 1, y + 1) * w;
      for (let x = 0; x < w; x++) {
      const i = y * w + x, left = x ? i - 1 : (periodic ? i + w - 1 : i), right = x < w - 1 ? i + 1 : (periodic ? i - w + 1 : i);
      const above = aboveRow + x, below = belowRow + x;
      const rawX = x - (u[i]*dt-(this.arcs?this.arcs[4*i]:0))/kmx;
      const bx = periodic ? (rawX < 0 || rawX >= w ? rawX - Math.floor(rawX / w) * w : rawX) : clamp(rawX, 0, w - 1.001);
      const by = clamp(y + (v[i]*dt-(this.arcs?this.arcs[4*i+1]:0))/kmy, 0, h - 1.001);
      const ix = Math.floor(bx), iy = Math.floor(by), a = bx - ix, b = by - iy, j = iy * w + ix;
      const aa = (1 - a) * (1 - b), ab = a * (1 - b), ba = (1 - a) * b, bb = a * b;
      const jr = ix === w - 1 ? iy * w : j + 1;
      let q = vapor[j] * aa + vapor[jr] * ab + vapor[j + w] * ba + vapor[jr + w] * bb;
      let t = temperature[j] * aa + temperature[jr] * ab + temperature[j + w] * ba + temperature[jr + w] * bb;
      let cold = coldField[j] * aa + coldField[jr] * ab + coldField[j + w] * ba + coldField[jr + w] * bb;
      let c;
      if (transported) c = transported[i];
      else {
        // The parent has a periodic x domain. Inline this second transport
        // footprint rather than calling the polymorphic parent/nest sampler
        // 327,680 times per step. Preserve the original interpolation order.
        let cx = bx - upperU[i] * dt / kmx;
        if (periodic) { if (cx < 0 || cx >= w) cx -= Math.floor(cx / w) * w; }
        else cx = clamp(cx, 0, w - 1.001);
        const cy = clamp(by + upperV[i] * dt / kmy, 0, h - 1.001);
        const x0 = Math.floor(cx), y0 = Math.floor(cy), ax = cx - x0, ay = cy - y0;
        const j0 = y0 * w + x0, j1 = x0 === w - 1 ? y0 * w : j0 + 1;
        c = (water[j0] * (1 - ax) + water[j1] * ax) * (1 - ay)
          + (water[j0 + w] * (1 - ax) + water[j1 + w] * ax) * ay;
      }
      // Small physical mixing, expressed in km²/h instead of a per-grid blur.
      // It damps the fine mesh's numerical filaments, not its resolved eye.
      c = c * (1 - 2 * mixX - 2 * mixY) + mixX * (water[left] + water[right]) + mixY * (water[above] + water[below]);
      const divergence = (u[right] - u[left]) / (2 * kmx) - (v[below] - v[above]) / (2 * kmy);
      const ocean = 1 - land[i];
      const surfaceTemperature = ocean ? sst[i] - seaCooling[i] : soilHeat[i];
      const wetSurface = ocean ? 1 : smooth(.06, .68, soilWater[i]);
      // Parameterized unresolved moist thermals: lift is driven by surface-air
      // buoyancy and humidity, not by a prescribed rendered cloud amount.
      const relativeHumidity = q / saturation(t);
      const thermalLift = wetSurface * smooth(19, 29, surfaceTemperature)
        * smooth(.5, 3, surfaceTemperature - t) * smooth(.55, .95, relativeHumidity)
        * thermalHumidity[i] * activityLift[i];
      // Cold-ocean / midlatitude cloud sources cannot depend on the tropical
      // SST gate. Frontal ascent and moist-layer radiative cooling continue
      // after the seeded initial clouds rain out. Both act on thermodynamics.
      const frontalLift = front[i] * smooth(.6, .95, relativeHumidity) * .1;
      const radiativeCooling = smooth(.65, 1, relativeHumidity) * (.035 + .045 * smooth(0, .6, c));
      // Horizontal convergence is not automatically deep cloudy ascent. The
      // prescribed radial inflow used to bypass the moisture/instability/cold
      // pool gates applied to the core above, saturating a smooth white ring
      // even when that core's convection was inhibited. Use the transported
      // thermodynamic state for BOTH routes; leave resolved descent intact.
      let resolvedLift = -divergence * 2;
      if (inflowAscent[i] > 0) {
        const supportedCore = coreSupport[i];
        const convectiveResponse = smooth(.62, 1, relativeHumidity)
          * (supportedCore + (1 - supportedCore) * activitySector[i])
          / (1 + cold * .7 * (1 - supportedCore * .8));
        resolvedLift -= inflowAscent[i] * (1 - convectiveResponse);
      }
      const uplift = clamp(resolvedLift + lift[i] + thermalLift + frontalLift
        + ambientLift[i], -.3, 1);
      t += (ambientTemperature[i] - t) * relaxT - (uplift * 3.6 + radiativeCooling) * dt + sink[i] * dt * .8;
      const sat = saturation(t);
      // Moisture supply responds to wind, saturation deficit and surface water;
      // latent flux can continue after the initial seeded clouds have rained out.
      const surfaceSat = ocean && !seaCooling[i] ? surfaceSaturation[i] : saturation(surfaceTemperature);
      const speed = Math.sqrt(u[i] * u[i] + v[i] * v[i]);
      const evaporation = surfaceVaporSupply(surfaceSat, q, speed, wetSurface, ocean) * dt;
      const imported = (targetVapor[i] - q) * relaxQ;
      // A strong resolved convective sink must not be immediately refilled by
      // the unresolved humidity relaxation; surface evaporation remains live.
      q += imported * (imported > 0 ? 1 - clamp(lift[i] * 2 + sink[i] * 5, 0, .85) : 1) + evaporation;
      if (dryMix[i] > 0) {
        const drySource = dryVapor[i] / dryMix[i];
        q += (Math.min(q, drySource) - q) * (1 - Math.exp(-dryMix[i] * dt));
      }
      // Exchange with drier descending air, not a visual alpha cutout. Merely
      // evaporating cloud into the same saturated layer re-condensed it at once.
      if (sink[i] > 0) q += (Math.min(q, sat * .6) - q) * (1 - Math.exp(-sink[i] * dt * 2));
      // Moist subcolumns can reach saturation before the marine grid mean.
      // Repartition *existing* water; keep the deep-convection diagnostic separate.
      const resolved = Math.max(0, q - sat);
      let target = ocean ? flaq_marineTarget(q,c,sat,activitySector[i],sink[i]) : 0;
      if ((!ocean || front[i]>.08) && (uplift>0 || front[i]>.02))
        target=Math.max(target,flaq_liftedTarget(q,c,sat,uplift,front[i],sink[i]));
      if (ocean && speed > 9 && surfaceTemperature > 19 && target < .21) {
        target = Math.max(target, flaq_shallowTarget(q,c,sat,speed,surfaceTemperature-t,activitySector[i],uplift,sink[i]));
      }
      const condensed = flaq_condensation(q,resolved,c,target,condenseRate);
      // A transported, finite-response diagnostic, not the last substep's
      // condensation spike. The same footprint as moist air avoids trails
      // fixed to map cells; this memory never feeds back into cloud physics.
      const advectedConvection = convection[j] * aa + convection[jr] * ab + convection[j + w] * ba + convection[jr + w] * bb;
      const convectionTarget = Math.max(0, uplift) * resolved * condenseRate / dt;
      convectionNext[i] = advectedConvection + (convectionTarget - advectedConvection) * convectionResponse;
      q -= condensed; c += condensed; t += condensed * 1.8;
      const evaporated = flaq_reevaporation(c,q,sat,target,sink[i],dt);
      c -= evaporated; q += evaporated; t -= evaporated * 1.8;
      const airborne=falling[j]*aa+falling[jr]*ab+falling[j+w]*ba+falling[jr+w]*bb;
      let landed=0,loss=0,virga=0;
      if(c>.039 || airborne>0){
        const below=condensed===evaporated?sat:saturation(t);
        const ice=flaq_snowShare(t,q,below),conv=convectionNext[i];
        loss=flaq_precipitationLoss(c,airborne,uplift,front[i],conv,ice,dt);
        c-=loss;
        const produced=loss*flaq_rainColumn(conv,front[i],uplift);
        const available=airborne+produced;
        // A 1 tonne/m² sub-cloud layer exchanges 1 g/kg per mm evaporated.
        virga=flaq_virgaLoss(available,below-q,dt);
        q+=virga;t-=virga*1.8;
        const remaining=available-virga;
        landed=remaining<1e-8?remaining:flaq_surfaceAmount(remaining,produced,ice,dt);
        fallingNext[i]=remaining-landed;
      }else fallingNext[i]=0;
      landedRate[i]=landed/dt;fallout[i]=loss/dt;
      if (!ocean) {
        // Only the parent keeps a snowpack; it infiltrates after partition.
        const liquid=periodic||!landed?0:landed*(1-flaq_snowShare(t,q,saturation(t)));
        soilWater[i]=flaq_soilBalance(soilWater[i],liquid,evaporation,dt);
        soilHeat[i] += (ambientTemperature[i] - soilHeat[i]) * relaxT - evaporation * .12;
      }
      cold += loss * .8 + evaporated * .5 + virga - cold * coldRate;
      q1[i] = clamp(q, 0, 40); c1[i] = clamp(c, 0, 8); t1[i] = t; p1[i] = clamp(cold, 0, 8);
      }
    }
    this.finishStep();
  }
  finishStep() {
    const previous = [this.vapor, this.water, this.temperature, this.cold];
    [this.vapor, this.water, this.temperature, this.cold] = this.next;
    this.next = previous;
    [this.convection, this.convectionNext] = [this.convectionNext, this.convection];
    [this.falling,this.fallingNext]=[this.fallingNext,this.falling];
    this.hasPrecipitation=true;
    if(!this.periodic && this.rainWeight<1){
      const w=this.rainWeight;
      for(let i=0;i<this.n;i++){
        this.landedRate[i]=this.previousRate[i]*(1-w)+this.landedRate[i]*w;
        this.fallout[i]=this.previousLoss[i]*(1-w)+this.fallout[i]*w;
      }
    }
  }
  advance(hours, env, systems, maxStep = .5) {
    this.systems = systems; this.stateRevision = (this.stateRevision || 0) + 1;
    this.refreshEnvironment(env, this.time); this.inject(systems);
    const steps = Math.ceil(Math.max(0, hours) / maxStep);
    for (let n = 0; n < steps; n++) {
      const dt = hours / steps;
      this.refreshEnvironment(env, this.time);
      this.step(dt, systems, n > 0);
      if(this.exposures)exposeStep(this,n,steps);
      advanceSnow(this,dt);
      this.upperCloud?.advance(this, systems, dt);
      this.time += dt;
    }
  }
  diagnostics(systems) {
    return systems.map(s => {
      const p = this.point(s.lon, s.lat); let c = 0, rh = 0, landEnergy = 0, heat = 0;
      const row = clamp(Math.round(p.y), 0, this.height - 1), radius = radiusOfMaximumWind(s);
      const rx = Math.max(1, radius / this.kmx[row]), ry = Math.max(1, radius / this.kmy[row]);
      // Sample the convective ring, not just a dry eye at the centre.
      for (const [dx, dy] of [[rx, 0], [-rx, 0], [0, ry], [0, -ry], [rx * .7, ry * .7], [-rx * .7, -ry * .7]]) {
        const x = p.x + dx, y = p.y + dy;
        const w=this.sample(this.water,x,y),a=this.sample(this.convection,x,y);
        c+=w;
        heat+=a/(a+.045)*(-Math.expm1(-2.8*w));
        rh += this.sample(this.vapor, x, y) / saturation(this.sample(this.temperature, x, y)) * 100;
        landEnergy += smooth(.4, .85, this.sample(this.soilWater, x, y)) * smooth(23, 30, this.sample(this.soilHeat, x, y));
      }
      const dynamics = this.dynamicsAt(p.x, p.y);
      const result = { id: s.id, convection: c / 6, humidity: clamp(rh / 6, 0, 100), landEnergy: landEnergy / 6,
        columnHeating: heat/6, ...this.coreStructure(s), ...dynamics };
      if (s.kind === 'cloud' && this.hasTransportWind) this.sampleCloudWind(p, result);
      return result;
    });
  }
  // Same signed km/h field used to advect condensate, including shear aloft.
  // Feedback carries a velocity, not a force to add to the background again.
  sampleCloudWind({x, y}, result) {
    result.cloudU = this.sample(this.u, x, y) + this.sample(this.envFields.upperU, x, y);
    result.cloudV = this.sample(this.v, x, y) + this.sample(this.envFields.upperV, x, y);
  }
  coreStructure(s) {
    const p = this.point(s.lon, s.lat), row = clamp(Math.round(p.y), 0, this.height - 1);
    const radius = radiusOfMaximumWind(s), rx = radius / this.kmx[row], ry = radius / this.kmy[row];
    // A coarse global cell cannot distinguish the eye from its wall.
    if (s.kind !== 'disturbance' || Math.min(rx, ry) < 2) return {};
    let sum = 0, squared = 0, cover = 0, heating = 0, total = 0;
    const sectors = this.wallSectors ??= new Float32Array(32);
    const moments = this.wallMoments ??= new Float64Array(5 * 3);
    moments.fill(0);
    for (let j = 0; j < sectors.length; j++) {
      const angle = j * Math.PI / 16, x = Math.cos(angle), y = Math.sin(angle);
      const dx=rx*x,dy=ry*y;
      // Score collocated condensate AND latent heat. Allow a sloping wall
      // or an outer wall during replacement; isolated towers alone cannot
      // support the entire circumference. No eye opening or palette required.
      let ring=0,active=0,best=0,depth=0,previous=0,paired=0;
      for (let k=0;k<5;k++) {
        const r=.85+k*.35, px=p.x+r*dx, py=p.y+r*dy;
        const w=this.sample(this.water,px,py);
        const c=this.sample(this.convection,px,py);
        const a=c/(c+.045), opacity=1-Math.exp(-2.8*w);
        // Transported anvil height is not a source of latent heat. A
        // neighbouring tower shading a gap cannot spin up this sector.
        const deep=opacity*smooth(.38,1.85,w)*smooth(.55,.812,a)*smooth(.23,.69,a);
        moments[3*k]+=deep;
        moments[3*k+1]+=deep*x;
        moments[3*k+2]+=deep*y;
        paired=Math.max(paired,Math.min(deep,previous));
        previous=deep;
        if(k<3){ring+=w/3;active+=a*opacity/3;}
        best=Math.max(best,deep);
        depth+=deep/5;
      }
      heating+=active;
      // A narrow coil can cross every spoke. A broad source also has
      // adjacent convective columns, even if the wall is not concentric.
      sectors[j]=.12*best+.33*paired+.55*depth;
      total+=sectors[j];
      sum += ring; squared += ring * ring;
      cover += this.sample(this.water, p.x + rx * .3 * x, p.y + ry * .3 * y);
    }
    // The weakest continuous quadrant distinguishes a ventilated core
    // from equally many small gaps between active cells, also across north.
    let window=0, weakest=1;
    for(let j=0;j<sectors.length+7;j++){
      window+=sectors[j&31];
      if(j>=8)window-=sectors[(j-8)&31];
      if(j>=7)weakest=Math.min(weakest,window/8);
    }
    const mean = sum / 32, deviation = Math.sqrt(Math.max(0, squared / 32 - mean * mean));
    return { coreSymmetry: smooth(.05, .4, mean) * clamp(1 - deviation / (mean + .05), 0, 1),
      coreCloud: cover / 32, coreHeating:heating/32,
      coreClosure:clamp(.6*weakest+.4*total/32,0,1),
      coreBand:wrappingAscent(moments, s.lat), coreResolved: true };
  }
  dynamicsAt(x, y) {
    const row = clamp(Math.round(y), 0, this.height - 1), dx = 2 * this.kmx[row], dy = 2 * this.kmy[row];
    const duDx = (this.sample(this.u, x + 1, y) - this.sample(this.u, x - 1, y)) / dx;
    const dvDy = (this.sample(this.v, x, y - 1) - this.sample(this.v, x, y + 1)) / dy;
    const dvDx = (this.sample(this.v, x + 1, y) - this.sample(this.v, x - 1, y)) / dx;
    const duDy = (this.sample(this.u, x, y - 1) - this.sample(this.u, x, y + 1)) / dy;
    return { vorticity: (dvDx - duDy) / 3600, convergence: -(duDx + dvDy) / 3600 };
  }
  inspect(point) {
    if (!point) return null;
    const p = this.point(point.lon, point.lat), result = { lon: point.lon, lat: point.lat };
    for (const key of ['sst', 'ohc', 'shear', 'pressure']) result[key] = this.sample(this.envFields[key], p.x, p.y);
    result.cooling = this.sample(this.seaCooling, p.x, p.y);
    result.sst -= result.cooling;
    result.ohc = Math.max(0, result.ohc - .409 * result.cooling * this.sample(this.envFields.depth26, p.x, p.y) * .5);
    result.temperature = this.sample(this.temperature, p.x, p.y);
    if(this.snowpack) {
      result.snowpack=this.sample(this.snowpack,p.x,p.y);
      result.ice=this.sample(this.iceSheet,p.x,p.y)>127;
      result.seaIce=100*concentration(this.sample(this.seaIce,p.x,p.y));
    }
    result.humidity = clamp(this.sample(this.vapor, p.x, p.y) / saturation(result.temperature) * 100, 0, 100);
    result.water = this.sample(this.water, p.x, p.y);
    if(this.hasPrecipitation)result.landedRate=this.sample(this.landedRate,p.x,p.y);
    return result;
  }
  candidates(systems) {
    // Every cloudy cell is eligible; a local maximum is tracked only if no existing
    // circulation candidate covers its neighbourhood. Not a fixed list of sprites.
    const maxima = [], found = [];
    for (let y = 2; y < this.height - 2; y++) {
      // No basin whitelist: cold water, weak Coriolis and shear still constrain genesis.
      if (Math.abs(this.lat[y]) < 2 || Math.abs(this.lat[y]) > 80) continue;
      for (let x = 2; x < this.width - 2; x++) {
        const i = y * this.width + x, water = this.water[i];
        if (this.land[i] || water < .15 || water <= this.water[i - 1] || water <= this.water[i + 1]
          || water <= this.water[i - this.width] || water <= this.water[i + this.width]) continue;
        const lon = this.lon[x], lat = this.lat[y], cos = Math.cos(lat * DEG);
        const dynamics = this.dynamicsAt(x, y);
        const med = isMediterranean(lon, lat) && this.envFields.sst[i] > 18 && this.envFields.shear[i] < 24;
        if (Math.sign(lat) * dynamics.vorticity < 2e-6 || dynamics.convergence < 1e-7 || (!med && this.envFields.sst[i] < 26)) continue;
        maxima.push({ lon, lat, convection: water, fieldVorticity: dynamics.vorticity, fieldConvergence: dynamics.convergence, cos });
      }
    }
    maxima.sort((a, b) => b.convection - a.convection);
    for (const candidate of maxima) {
      const near = s => Math.hypot(longitudeDelta(s.lon, candidate.lon) * 111.2 * candidate.cos, (s.lat - candidate.lat) * 111.2) < (s.kind === 'disturbance' ? Math.max(550, s.radius * 1.6) : 450);
      if (!systems.some(near) && !found.some(near)) found.push(candidate);
    }
    return found;
  }
  // Copy only the displayed field, before colour clipping, to tenths of a unit.
  // The pointer then samples the presented solve without querying the worker.
  scalarProbe(layer) {
    if(!['sst','ohc','cooling','temperature','humidity','pressure','shear'].includes(layer))return null;
    return {width:this.width,height:this.height,top:this.top,span:this.bottom-this.top,
      data:new Int16Array(this.n)};
  }
  pixels(layer = 'cloud', blend = 1, previous = this.next[1], probe = null) {
    if(layer==='snow'||layer==='outbreak'||layer==='sea-ice')return winterPixels(this,layer);
    if(layer==='precipitation')return precipitationPixels(this,precipitationField(this));
    if (layer !== 'cloud' && isCloudProduct(layer)) return cloudProductPixels(this, layer);
    const pixels = new Uint8ClampedArray(this.n * 4);
    // Lighting follows solver revisions, not the 24 Hz presentation clock.
    // Interpolate cached end states rather than differentiating every pixel twice per frame.
    if (layer === 'cloud') {
      if (this.lightTime !== this.time || this.lightInjection !== this.injectionRevision || this.lightPreviousSource !== previous) {
        this.currentLightDirty = this.previousLightDirty = true;
      }
      this.lightTime = this.time; this.lightInjection = this.injectionRevision; this.lightPreviousSource = previous;
      this.lightCurrent ||= new Uint8Array(this.n); this.lightPrevious ||= new Uint8Array(this.n);
      const shade = (water, output) => {
        const w = this.width;
        for (let y = 0; y < this.height; y++) {
          const row = y * w, aboveRow = Math.max(0, y - 1) * w, belowRow = Math.min(this.height - 1, y + 1) * w;
          const kmx = Math.max(6, this.kmx[y]), kmy = Math.max(6, this.kmy[y]);
          for (let x = 0; x < w; x++) {
            const i = row + x;
            const left = water[x ? i - 1 : (this.periodic ? i + w - 1 : i)];
            const right = water[x + 1 < w ? i + 1 : (this.periodic ? i - w + 1 : i)];
            const above = water[aboveRow + x], below = water[belowRow + x];
            const nx = clamp((left - right) * 60 / kmx, -.65, .65);
            const ny = clamp((above - below) * 60 / kmy, -.65, .65);
            const diffuse = Math.max(0, (-nx * .45 - ny * .55 + .7) / Math.sqrt(1 + nx * nx + ny * ny));
            output[i] = clamp(222 + 34 * diffuse, 222, 254);
          }
        }
      };
      if (this.currentLightDirty) { shade(this.water, this.lightCurrent); this.currentLightDirty = false; }
      if (blend !== 1 && this.previousLightDirty) { shade(previous, this.lightPrevious); this.previousLightDirty = false; }
      if (blend === 1 && littleEndian) {
        const rgba = new Uint32Array(pixels.buffer), light = this.lightCurrent, water = this.water;
        for (let i = 0; i < rgba.length; i++) rgba[i] = lightRGB[light[i]] | cloudOpacity(water[i]) << 24;
        return pixels;
      }
    }
    const limits = { ohc: [0, 140], humidity: [25, 100], shear: [0, 40], cooling: [0, 6] };
    const scale=scales[layer];
    const pressure = layer === 'pressure' ? pressureSurface(this) : null;
    const [minimum, maximum] = pressure ? pressureRange(this.systems) : limits[layer] || [0,1];
    for (let i = 0; i < this.n; i++) {
      const k = i * 4;
      if (layer === 'cloud') {
        const c = blend === 1 ? this.water[i] : previous[i] * (1 - blend) + this.water[i] * blend;
        const light = blend === 1 ? this.lightCurrent[i] : this.lightPrevious[i] * (1 - blend) + this.lightCurrent[i] * blend;
        pixels[k] = light; pixels[k + 1] = Math.min(255, light + 3); pixels[k + 2] = Math.min(255, light + 6);
        pixels[k + 3] = cloudOpacity(c);
      } else {
        const value = pressure ? pressure[i] : layer === 'temperature' ? this.temperature[i] : layer === 'humidity'
          ? this.vapor[i] / saturation(this.temperature[i]) * 100 : layer === 'cooling' ? this.seaCooling[i]
          : layer === 'sst' ? skinTemperature(this,i)
          : layer === 'ohc' ? Math.max(0, this.envFields.ohc[i] - .409 * this.seaCooling[i] * this.envFields.depth26[i] * .5) : this.envFields[layer][i];
        if(probe)probe.data[i]=Math.round(value*10);
        if(scale?.palette){
          if(layer==='sst'&&this.land[i])continue;
          const c=scale.palette[clamp(Math.round((value-scale.min)*10),0,scale.palette.length-1)];
          pixels[k]=c[0];pixels[k+1]=c[1];pixels[k+2]=c[2];pixels[k+3]=211;
          continue;
        }
        const a = clamp((value - minimum) / (maximum - minimum), 0, 1);
        pixels[k] = 40 + a * 210; pixels[k + 1] = 80 + Math.sin(a * Math.PI) * 140;
        pixels[k + 2] = 235 - a * 200; pixels[k + 3] = 165;
      }
    }
    return pixels;
  }
}

// Only the static sounding is read across stripes. The humidity, shear
// projections and saturation coefficients have a single writer per cell.
// Scratch belongs to this JS thread. Each job writes complete, disjoint
// channels. All wind rows must be available before computing convergence.
let rowScratch=new Float64Array(0);
export function interpolateLattice({w,h,gw,gh,stride,names,lattice},fields,first,end){
  // Horizontal lattice interpolation repeats identically for eight output
  // rows. Calculate it once in Float64, then interpolate vertically. This
  // preserves the exact arithmetic/rounding and all original grid samples.
  const rows = rowScratch.length<gh*w ? (rowScratch=new Float64Array(gh*w)) : rowScratch;
  for (let channel = first; channel < end; channel++) {
    const source = lattice[channel], output = fields[names[channel]];
    for (let y = 0; y < gh; y++) for (let x = 0; x < w; x++) {
      const gx = Math.floor(x / stride), a = x / stride - gx, k = y * gw + gx;
      rows[y * w + x] = source[k] * (1 - a) + source[k + 1] * a;
    }
    for (let y = 0; y < h; y++) {
      const gy = Math.floor(y / stride), b = y / stride - gy, row = gy * w;
      for (let x = 0; x < w; x++) {
        output[y * w + x] = rows[row + x] * (1 - b) + rows[row + w + x] * b;
      }
    }
  }
}

// Warm advection above a colder surface forces sloping ascent. A moist
// upstream donor can feed a front even in northerly surface flow. This is
// a bulk approximation, not a full vertical sounding or a rain amount.
export function slopingLift(e,i,west,east,north,south,kmx,kmy){
  const u=e.u[i]+1.8*e.shearX[i],v=e.v[i]+1.8*e.shearY[i];
  const a=u>0?west:east,b=v>0?south:north;
  const x=Math.abs(u)/kmx,y=Math.abs(v)/kmy;
  const theta=e.airMass,q=e.layerVapor;
  const warming=x*(theta[a]-theta[i])+y*(theta[b]-theta[i]);
  if(warming<=0)return 0;
  const wetAdvection=x*(q[a]-q[i])+y*(q[b]-q[i]);
  const contrast=smooth(.01,.18,warming);
  const transport=contrast*smooth(0,.25,wetAdvection);
  // Weight the upwind moisture in the existing large-scale relaxation;
  // never deposit it directly as cloud, rainfall or surface water.
  const incoming=transport*Math.min(3,1/(x+y))*Math.max(0,wetAdvection);
  e.targetVapor[i]+=incoming;
  const available=smooth(48,88,e.humidity[i]+Math.min(18,incoming*6));
  return Math.min(.25,warming/(4.5+2*e.high[i]))*available*(.45+.55*transport);
}

export function environmentRows(f,hours,day,first,end){
  const axes = [[.28, -.025], [.28 * 3.1, -.025 * 3.1], [1.9, -.11], [.63, -.037], [2.8,-.085]]
    .map(([frequency, drift]) => longitudeNoiseAxis(f.lon, frequency, hours * drift));
  const [anomalies, activities, cells] = f.forcingRows ||= Array.from({length:3},()=>new Float64Array(f.width));
  for (let y = first; y < end; y++) {
    const ny = f.lat[y] * .32;
    const dxMetres=111200*Math.max(.15,Math.cos(f.lat[y]*Math.PI/180));
    addNoiseRow(f.noiseValues, axes[0], ny, .65, anomalies, true);
    addNoiseRow(f.noiseValues, axes[1], ny * 3.1, .35, anomalies, false);
    addNoiseRow(f.noiseValues, axes[2], f.lat[y] * 1.9, .55, activities, true);
    addNoiseRow(f.noiseValues, axes[3], f.lat[y] * .63, .45, activities, false);
    // Moisture variability at two mesoscale lengths; only force wavelengths
    // the numerical grid resolves. Thin fronts can break into moist cells
    // without sprinkling static noise on every cloud or on a clear sky.
    const resolved=1-smooth(12,42,Math.max(f.kmx[y],f.kmy[y]));
    if(resolved>0)addNoiseRow(f.noiseValues,axes[4],f.lat[y]*2.4+hours*.03,1,cells,true);
    for (let x = 0; x < f.width; x++) {
    const i = y * f.width + x;
    // Seeded mesoscale forcing, applied to thermodynamic state, not display noise.
    // Advancing the smooth forcing in physical coordinates supplies unresolved
    // humidity/instability variability without resetting existing condensate.
    const anomaly = anomalies[x]+((activities[x]-.5)*.22+(cells[x]-.5)*.30)*resolved;
    const e = f.envFields;
    // A trough is a wind feature, not an instruction to saturate a strip.
    // Keep its dry breaks. Diagnose the moist, converging sectors from the
    // background flow before applying subgrid thermals (not from a sprite).
    const trough = e.trough[i];
    const belt = !f.land[i] && trough > .15 ? smooth(.15,.90,trough) : 0;
    const marine = belt*belt*smooth(23,28,e.sst[i]);
    let feed = 0;
    if (marine > 0) {
      const left = x ? i-1 : f.periodic ? i+f.width-1 : i;
      const right = x+1<f.width ? i+1 : f.periodic ? i-f.width+1 : i;
      const north = y ? i-f.width : i, south = y+1<f.height ? i+f.width : i;
      // u/v: km/h. Solver rows run southward; positive v points north.
      const convergence = (e.u[left]-e.u[right])/(2*f.kmx[y])
        + (e.v[south]-e.v[north])/(2*f.kmy[y]);
      const supply = smooth(62,87,e.humidity[i]);
      // Subgrid moisture anomalies favour clusters, not every longitude
      // on the trough axis. They cannot initiate a plume without supply.
      feed = Math.min(1,supply*(.32+.68*smooth(-.001,.008,convergence))
        *(.52+.85*smooth(.31,.68,anomaly)));
    }
    const dryBreak = marine*(1-feed);
    e.humidity[i] = clamp(e.humidity[i] - 16*dryBreak + 4*marine*feed
      + (anomaly-.45)*65*(1-.42*dryBreak), 20, 103);
    f.envFields.temperature[i] += (anomaly - .5) * 3;
    if(f.land[i]) e.temperature[i]=landAir(e.temperature[i],e.sst[i],f.lat[y],day,
      heightAt(f.terrain,f.lon[x],f.lat[y]),e.referenceHeight[i],e.solar[i]);
    // Subgrid instability modulates physical uplift, never image alpha. Its
    // geographical scale is shared by parent/nests; advection then organizes
    // the resulting condensate into bands. No prescribed rotating spiral.
    f.envFields.convectiveActivity[i] = activities[x];
    // Interpolate vectors, not radians: +179° and −179° both point west.
    const mag = Math.sqrt(e.shearX[i]**2 + e.shearY[i]**2);
    e.shearCos[i] = mag > .001 ? e.shearX[i]/mag : 1;
    e.shearSin[i] = mag > .001 ? e.shearY[i]/mag : 0;
    f.envFields.upperU[i] = f.envFields.shearCos[i] * f.envFields.shear[i] * 1.2;
    f.envFields.upperV[i] = f.envFields.shearSin[i] * f.envFields.shear[i] * 1.2;
    f.envFields.targetVapor[i] = saturation(f.envFields.temperature[i]) * f.envFields.humidity[i] / 100;
    f.envFields.thermalHumidity[i] = smooth(65, 98, f.envFields.humidity[i]);
    // Shallow convergence can moisten a clear column. Most additional lift
    // in a fed sector is conditional on local RH and surface buoyancy in
    // step(); a warm dry grid cell cannot jump straight to deep convection.
    // The ITCZ and trough can overlap. Do not double-count broad ascent
    // inside a poorly supplied break; compensating subsidence warms it.
    e.ambientLift[i] = (trough*(1-marine*(.90-.65*feed)) + e.itcz[i]*(1-.55*dryBreak))*.07
      - e.high[i]*.06 - .035*dryBreak;
    if(f.land[i]||e.front[i]>.04){
      const west=x?i-1:f.periodic?i+f.width-1:i;
      const east=x+1<f.width?i+1:f.periodic?i-f.width+1:i;
      const north=y?i-f.width:i,south=y+1<f.height?i+f.width:i;
      e.ambientLift[i]+=slopingLift(e,i,west,east,north,south,f.kmx[y],f.kmy[y]);
    }
    if(f.land[i]&&f.terrain?.length){
      // A common one-degree footprint on both grids avoids inventing
      // cliffs where the moving nest crosses the 0.5° elevation samples.
      const lon=f.lon[x],lat=f.lat[y];
      const sx=(heightAt(f.terrain,lon+.5,lat)-heightAt(f.terrain,lon-.5,lat))/dxMetres;
      const sy=(heightAt(f.terrain,lon,lat+.5)-heightAt(f.terrain,lon,lat-.5))/111200;
      e.ambientLift[i]+=clamp(.65*(e.u[i]*sx+e.v[i]*sy),-.09,.2);
    }
    e.activityLift[i] = .035 + .17*e.convectiveActivity[i] + .22*marine*feed;
    f.envFields.shearContrast[i] = .55 * smooth(3, 22, f.envFields.shear[i]);
    f.envFields.activitySector[i] = .18 + .82 * smooth(.25, .75, f.envFields.convectiveActivity[i]);
    f.envFields.surfaceSaturation[i] = saturation(f.envFields.sst[i]);
    }
  }
}
