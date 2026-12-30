import {readExposures} from './cloud-steps.js';
import {StormLight} from './thunder.js';
import {say,t,stormText} from './i18n.js';
import {CloudArchive} from './cloud-archive.js';
import {CloudDetails} from './cloud-detail.js?v=cold-towers-52';
import {pressureRange} from './pressure-field.js';
import {visibleChannels} from './cloud-sampling.js';
import {SatelliteView} from './satellite-view.js';
import {adoptParcels} from './cloud-parcels.js';
import {precipitationField} from './precipitation.js';
import {precipitationPixels} from './precipitation-renderer.js';
import {packFields,resumeFields} from './field-checkpoint.js';
import { MoistAtmosphere, FIELD_BOUNDS } from './cloud-field.js?v=cold-towers-52';
import {winterTerrain} from './cold-surge.js';
import {surfaceSnapshot,winterProbe} from './snow.js';
import {windField,windPixels} from './wind-field.js';
import {drawWindNests} from './wind-view.js';
import { mapLabel } from './map-cartography.js';
import { systemLabel, isHighLatitudeSystem, visibleSystem, toKnots, destination } from './simulation.js?v=eye-42';
import { circulationState, polarBoundary } from './circulation.js';
import { drawWrappedContour } from './wind-contour.js';
import { CloudPresentation } from './cloud-presentation.js?v=global-39';
import { CLOUD_STEP_HOURS, cloudSolutionKey, cloudDispatchInterval, cloudStepCost } from './cloud-clock.js';
import { stormRingGeometry } from './wind-rings.js?v=eye-42';
import { isInfrared } from './satellite-scales.js?v=eyewall-45';
import { trackLabel } from './storm-identifiers.js';
import { CpuWorldObserver } from './world-cloud-reference.js?v=cold-towers-52';
import {solarPosition,TerminatorLine} from './day-night.js?v=global-39';

export class CloudRenderer {
  thunder=new StormLight();
  constructor(invalidate, simulation, makeLandMask, checkpoint, collect) {
    this.invalidate = invalidate; this.simulation = simulation; this.layer = 'cloud';
    this.pending = false; this.lastRequest = -Infinity; this.lastHours = -1; this.lastLayer = null;
    this.showWindRings = true; this.frameCount = 0;
    this.patches = [];
    this.presentation = new CloudPresentation();
    this.terminator=new TerminatorLine();
    this.collecting=collect;
    this.replayRates=new Map();
    const width = 640, height = 512;
    const land = makeLandMask(width, height, FIELD_BOUNDS);
    // The worker owns and detaches land.buffer. Retain one byte per cell
    // to separate snow and pack ice before clipping the vector coastline.
    this.surfaceLand=land.slice();
    const local=()=>{
      this.worker?.terminate();this.worker=null;
      this.pending=false;this.revision=null;
      const mask=land.byteLength?land:makeLandMask(width,height,FIELD_BOUNDS);
      const f=this.fallback=new MoistAtmosphere(simulation.seed,width,height,mask);
      f.terrain=winterTerrain(simulation.elevation);
      this.lastCandidates=checkpoint?.lastCandidates??-Infinity;
      if(checkpoint){
        const saved=resumeFields(f,checkpoint,simulation.env,this.collecting);
        this.archive=saved.archive;this.details=saved.details;
      }else{
        this.details=new CloudDetails(f);
        if(this.collecting)this.archive=new CloudArchive();
      }
      this.cpuSky=new CpuWorldObserver(f);
    };
    try {
      this.worker = new Worker(new URL('./cloud-worker.js?v=cold-towers-52', import.meta.url), { type: 'module' });
      this.worker.onmessage = ({ data }) => this.accept(data);
      // Worker creation can also fail asynchronously under a restrictive
      // content policy. Never restart an already-running world from scratch.
      this.worker.onerror=event=>{
        event.preventDefault();
        try{local();this.invalidate()}catch(e){this.fail(e)}
      };
      this.worker.postMessage({ type: 'init', seed: simulation.seed, width, height, land: land.buffer,
        terrain:winterTerrain(simulation.elevation),checkpoint,env:simulation.env,collect }, [land.buffer]);
    }catch{local()}
  }
  enableArchive(enabled){
    if(this.collecting===enabled)return;
    this.collecting=enabled;
    if(!enabled)this.replayRates.clear();
    if(this.worker)this.worker.postMessage({type:'archive',enabled});
    else this.archive=enabled?new CloudArchive():null;
  }
  async observations(storm,past=false,compact=false){
    if(past)return this.worker?this.request({type:'plates',past:true,storm:{id:storm.id}}):this.archive?.past(storm.id)||[];
    await this.flush();
    const hour=this.simulation.hours;
    if(!this.worker)return (this.archive||new CloudArchive()).read(this.fallback,this.details,storm,hour,this.cpuSky,compact);
    const {trail,bulletins,...current}=storm;
    return this.request({type:'plates',hour,storm:current,compact});
  }
  async flush(){
    // The map is paused. Drain the previous solve and publish any pending
    // insertion/environment change before reading back its matching columns.
    const deadline=performance.now()+15000;
    this.paused=true;
    do{
      if(this.error||performance.now()>deadline)throw Error('Atmosphere unavailable');
      if(!this.pending)this.update(performance.now());
      if(this.pending)await new Promise(resolve=>setTimeout(resolve,16));
    }while(this.pending||this.revision!==cloudSolutionKey(this.simulation,this.layer));
  }
  // Only the non-optical path allocates a separate image. The normal
  // satellite bitmap is borrowed, never transferred or closed by the globe.
  async withGlobeFrame(upload){
    const p=this.presentation,sky=this.cpuSky,borrow=p.layer==='cloud'&&p.current;
    const {image,channels}=borrow ? {image:p.current,channels:p.channels} :
      this.worker ? await this.request({type:'globe'}) : {
        image:new ImageData(new Uint8ClampedArray(sky.pixels('cloud')),sky.width,sky.height),
        channels:visibleChannels(this.fallback,this.details,this.simulation.systems)};
    // Bake one paused, georeferenced exposure using the same optical pass
    // as the map. The shader then samples it on the curved surface; a
    // transition or resize never re-runs the cloud solver or light pass.
    const stage=document.createElement('canvas');
    const size=matchMedia('(pointer:coarse)').matches?1280:1920;
    stage.width=size;stage.height=Math.round(size*.99672);
    const g=stage.getContext('2d'),h=stage.height;
    try{
      if(this.snowCanvas){
        g.drawImage(this.snowCanvas.ocean,0,0,size,h);
        g.drawImage(this.snowCanvas,0,0,size,h);
      }
      let lit=false;
      if(channels&&!p.disabled)try{
        p.detail??=new SatelliteView(channels.seed);
        p.detail.draw(g,{previous:image,current:image,prior:channels,channels,alpha:1,layer:'cloud'},
          {a:{x:0,y:0},b:{x:size,y:h}},size,h,1);
        lit=true;
      }catch(e){console.warn('Globe optical fallback:',String(e))}
      if(!lit){
        let layer=image;
        if(image instanceof ImageData){
          layer=document.createElement('canvas');layer.width=image.width;layer.height=image.height;
          layer.getContext('2d').putImageData(image,0,0);
        }
        g.drawImage(layer,0,0,size,h);
      }
      stage.dataset.optics=lit?'satellite':'optical';
      upload(stage);
    }finally{
      if(!borrow)image.close?.();
      stage.width=stage.height=1;
    }
  }
  async checkpoint(){
    await this.flush();
    if(!this.worker)return structuredClone(packFields(this.fallback,this.details,this.archive,this.lastCandidates));
    return this.request({type:'checkpoint'});
  }
  request(payload){
    return new Promise((resolve,reject)=>{
      const {port1,port2}=new MessageChannel();
      const timer=setTimeout(()=>{port1.close();reject(Error('timeout'))},10000);
      port1.onmessage=({data})=>{
        clearTimeout(timer);port1.close();
        if(data.result)resolve(data.result);else reject(Error(data.error));
      };
      this.worker.postMessage({...payload,port:port2},[port2]);
    });
  }
  dispose(){
    this.presentation.detail?.dispose();
    this.presentation.thermal?.dispose();
    this.worker?.terminate();
    for(const image of new Set([this.presentation.previous,this.presentation.current,this.presentation.queued?.bitmap]))image?.close?.();
  }
  fail(message) {
    this.pending = false; this.error = String(message); this.worker?.terminate(); this.worker = null;
    console.error('Numerical atmosphere stopped:', message); this.invalidate();
  }
  accept(data) {
    this.pending = false;
    if(data.spectrum){adoptParcels(this.simulation.seed,data.spectrum);delete data.spectrum;}
    if(this.worker&&this.lastHours<0)this.worker.onerror=event=>this.fail(event.message);
    if (data.error) { this.fail(data.error); return; }
    if (data.inspectionOnly) { this.inspection = data.inspection; this.invalidate(); return; }
    if(data.layer==='day-night'){
      const hours=data.fieldHours??data.hours,season=data.seasonDay??this.simulation.env.seasonDay;
      this.sunFrom=this.lastLayer==='day-night'&&season===this.sunSeason?this.displayedSunHours():hours;
      this.sunTo=hours;this.sunSeason=season;
    }
    const serial=this.presentation.serial;
    data.storms=this.requestedStorms;
    this.presentation.accept(data, performance.now(),this.paused,this.requestedRate);
    this.patches=data.channels?.meshes??[];
    if(data.surface){
      const {width,height,cover}=data.surface;
      if(!this.snowCanvas){
        const canvas=this.snowCanvas=document.createElement('canvas');
        canvas.width=width;canvas.height=height;
        this.snowImage=canvas.getContext('2d').createImageData(width,height);
        new Uint32Array(this.snowImage.data.buffer).fill(0x00ffeddb);
        const ocean=canvas.ocean=document.createElement('canvas');
        ocean.width=width;ocean.height=height;
        this.iceImage=ocean.getContext('2d').createImageData(width,height);
        new Uint32Array(this.iceImage.data.buffer).fill(0x00f5dabe);
      }
      const rgba=this.snowImage.data, sea=this.iceImage.data;
      for(let i=0;i<cover.length;i++)(this.surfaceLand[i]?rgba:sea)[4*i+3]=cover[i]*.86;
      this.snowCanvas.ocean.getContext('2d').putImageData(this.iceImage,0,0);
      this.snowCanvas.getContext('2d').putImageData(this.snowImage,0,0);
      this.snowCanvas.version=this.frameCount;
    }
    this.rain=data.rain;
    this.wind=data.wind;
    this.winter=data.winter;
    this.scalar=data.scalar;
    this.lastHours = data.hours; this.lastLayer = data.layer;
    if(serial!==this.presentation.serial)this.frameCount++;
    this.workerFrames = (this.workerFrames || 0) + 1;
    this.workMs = data.workMs || 0;
    this.workMeanMs = cloudStepCost(this.workMeanMs, this.workMs, this.fieldHours, data.fieldHours ?? data.hours);
    this.fieldHours = data.fieldHours ?? data.hours;
    this.kernel = data.kernel || 'js-reference';
    this.lanes = data.lanes || 1;
    this.pressureRange = data.pressureRange || null;
    this.inspection = data.inspection;
    const byId = new Map(data.diagnostics.map(d => [d.id, d]));
    for (const s of this.simulation.systems) {
      const d = byId.get(s.id);
      if (d) {
        if (s.kind === 'cloud' && Number.isFinite(d.cloudU) && Number.isFinite(d.cloudV)) {
          s.cloudU = d.cloudU; s.cloudV = d.cloudV;
        }
        s.convection = d.convection; s.fieldHumidity = d.humidity;
        s.columnHeating=d.columnHeating;
        s.fieldVorticity = d.vorticity; s.fieldConvergence = d.convergence;
        s.landEnergy = d.landEnergy;
        s.fieldCoreSymmetry = d.coreResolved ? d.coreSymmetry : null;
        s.fieldCoreCloud = d.coreResolved ? d.coreCloud : null;
        s.fieldHeating = d.coreResolved ? d.coreHeating : null;
        s.fieldClosure = d.coreResolved ? d.coreClosure : null;
        s.fieldBand = d.coreResolved ? d.coreBand : null;
      }
    }
    const current=!!data.candidates?.length&&this.revision===cloudSolutionKey(this.simulation,this.layer);
    for (const candidate of data.candidates || []) {
      if (this.simulation.systems.length >= 128) break; // reserve user-created slots
      this.simulation.add('cloud', candidate.lon, candidate.lat, { ...candidate, injected: false });
    }
    // A diagnostic marker describes existing condensate, not an insertion.
    // It must not force a second full solve at exactly the same time.
    if(current){
      this.revision=cloudSolutionKey(this.simulation,this.layer);
      this.requestedCount=this.simulation.systems.length;
    }
    this.invalidate();
    if(this.worker)this.onPublish?.();
  }
  update(now,dispatchOnly=false) {
    // Only advance the visual clock on display ticks, not on a worker callback.
    if (!dispatchOnly && (this.paused ? this.presentation.finish?.(now) : this.presentation.paint(now))) {
      this.frameCount++; this.invalidate();
    }
    const interval = cloudDispatchInterval(this.workMeanMs, this.requestedRate);
    if (this.error || this.pending) return;
    const sim = this.simulation;
    const revision = cloudSolutionKey(sim, this.layer);
    if (revision === this.revision) {
      // Pointer sampling must also work while paused, but must not regenerate
      // and transfer megabytes of unchanged cloud pixels on every mouse move.
      const probeKey = this.probe ? `${this.probe.lon}:${this.probe.lat}` : '';
      if (probeKey && probeKey !== this.probeKey && now - (this.lastInspection ?? -Infinity) >= 100) {
        this.probeKey = probeKey; this.lastInspection = now;
        if (this.worker) { this.pending = true; this.worker.postMessage({ type: 'inspect', probe: this.probe }); }
        else this.inspection = this.fallback.inspect(this.probe);
      }
      return;
    }
    // A paused map has no future animation tick to service a throttled menu
    // selection. Let layer/season edits publish immediately, still single-flight.
    const edited=this.requestedLayer!==this.layer||this.requestedEnvironment!==sim.env.revision;
    const inserted = this.requestedCount !== sim.systems.length;
    // A complete tick already earned by SimulationClock must not wait again
    // for a slow past solve. pending above still limits the queue to one.
    const due=sim.hours+1e-8>=this.fieldHours+CLOUD_STEP_HOURS;
    if (!due && !inserted && !edited && now - this.lastRequest < interval && !this.paused) return;
    this.requestedCount = sim.systems.length;
    this.requestedLayer=this.layer;this.requestedEnvironment=sim.env.revision;
    this.revision = revision;
    // Keep the fractional deadline: e.g. 48 numerical ticks/s on a 60Hz
    // display must not round down to one tick every TWO display frames.
    this.lastRequest = Number.isFinite(this.lastRequest) ? now - ((now - this.lastRequest) % interval) : now;
    this.pending = true;
    this.probeKey = this.probe ? `${this.probe.lon}:${this.probe.lat}` : '';
    const data = { hours: sim.hours, env: sim.env, layer: this.layer, probe: this.probe, view: this.view, selectedId: sim.selectedId, ocean: sim.ocean.snapshot(sim.hours),
      systems: sim.systems.map(({ trail, bulletins, ...s }) => s) };
    // Wind envelopes are updated in place. Keep the actual observation,
    // not a reference to the radii of the next integration step.
    this.requestedStorms=new Map(data.systems.filter(s=>s.kind!=='cloud').map(s=>[
      s.id,{...s,windEnvelope:s.windEnvelope?.map(ring=>ring.slice())}
    ]));
    if (this.worker) this.worker.postMessage(data);
    else {
      try {
        const f=this.fallback,details=this.details;
        f.setOcean(data.ocean);
        const steps=Math.floor((Math.max(0,sim.hours-f.time)+1e-8)/CLOUD_STEP_HOURS);
        f.advance(steps*CLOUD_STEP_HOURS,sim.env,data.systems);
        details.exposeSteps=steps===1&&(this.layer==='cloud'||this.layer==='day-night');
        details.update(data.systems,sim.env,data.view,data.selectedId);
        this.cpuSky.update(f,data.systems,details.patches);
        this.archive?.record(f,details,data.systems,data.hours,this.cpuSky);
        const cloud=['cloud','day-night','convection'].includes(this.layer)||isInfrared(this.layer);
        const rain=this.layer==='precipitation'?precipitationField(f,details.patches):null;
        const sky=cloud||rain?this.cpuSky:f;
        const scalar=f.scalarProbe(this.layer);
        const wind=this.layer==='wind'?windField(f,details.patches,data.systems,!steps):null;
        const pixels=wind?windPixels(wind):rain?precipitationPixels(sky.view,rain):sky.pixels(this.layer,1,undefined,scalar);
        const channels=this.layer==='cloud'||this.layer==='day-night'?visibleChannels(f,details,data.systems):null;
        const candidates=f.time-this.lastCandidates>=6?f.candidates(data.systems):[];
        if(f.time-this.lastCandidates>=6)this.lastCandidates=f.time;
        const exposures=readExposures(details,data.systems,channels?.meshes);
        this.accept({channels,exposures,rain,wind,scalar,candidates,surface:surfaceSnapshot(f),winter:winterProbe(f,this.layer),
          width:sky.width,height:sky.height,buffer:pixels.buffer,hours:data.hours,fieldHours:f.time,seasonDay:f.seasonDay,
          pressureRange:this.layer==='pressure'?pressureRange(data.systems):null,
          diagnostics:details.diagnostics(data.systems),inspection:f.inspect(this.probe),layer:this.layer});
      } catch (error) { this.fail(error); }
    }
  }
  displayedSunHours(){
    const p=this.presentation;
    if(Number.isFinite(p.fromHour)&&Number.isFinite(p.hour))
      return p.fromHour+(p.hour-p.fromHour)*p.alpha;
    return this.sunFrom+(this.sunTo-this.sunFrom)*this.presentation.alpha;
  }
  // Overlay coordinates, hit targets and numbers must belong to the same
  // observation as the sky. Never write interpolated values into the solver.
  displayed(s){
    if(!s||s.kind==='cloud')return s;
    const p=this.presentation,b=p.storms?.get(s.id);
    if(!b)return s;
    // Pausing finishes the visible exposure, not a pending worker job.
    // Don't advance the label to the solver's next half-hour ahead of it.
    const a=p.fromStorms?.get(s.id)??b,t=p.alpha;
    const windEnvelope=this.showWindRings&&t<1&&a.windEnvelope&&b.windEnvelope
      ? a.windEnvelope.map((ring,i)=>ring.map((v,j)=>v+t*(b.windEnvelope[i][j]-v)))
      : b.windEnvelope??s.windEnvelope;
    const lon=a.lon+t*((b.lon-a.lon+540)%360-180);
    return {...s,windEnvelope,lon:lon>180?lon-360:lon< -180?lon+360:lon,
      lat:a.lat+t*(b.lat-a.lat),wind:a.wind+t*(b.wind-a.wind),
      pressure:a.pressure+t*(b.pressure-a.pressure),speed:a.speed+t*(b.speed-a.speed)};
  }
  draw(context, simulation, project, scale, width, height, drawCartography) {
    if (this.frameCount) {
      const origin = project(-180, 0, false).x, worldWidth = Math.PI * 2 * scale;
      const first = Math.floor(-origin / worldWidth), last = Math.floor((width - origin) / worldWidth);
      const worlds = [];
      for (let world = first; world <= last; world++) {
        const a = project(-180 + world * 360, 85, false), b = project(180 + world * 360, -85, false);
        worlds.push({ a, b });
      }
      if(this.lastLayer!=='snow')this.presentation.draw(context, worlds, width, height);
      if(this.lastLayer==='wind')drawWindNests(context,this.wind,worlds);
    }
    drawCartography?.();
    this.thunder.draw(context,this,simulation,project,scale,width,height);
    if (this.hideInfo) return;
    if (this.frameCount && this.lastLayer === 'day-night')
      this.terminator.draw(context, solarPosition(this.displayedSunHours(), this.sunSeason), project, scale, width);
    const visible = simulation.systems.filter(visibleSystem).map(s=>this.displayed(s));
    if (this.showWindRings) {
      context.save(); context.strokeStyle = 'rgba(84, 70, 137, .5)'; context.lineWidth = 1.2; context.setLineDash([5, 7]);
      for (const pole of circulationState(simulation.env, simulation.hours).poles) {
        if (pole.strength < .1) continue;
        context.beginPath(); let previous = null;
        for (let lon = -180; lon <= 180; lon += 3) {
          const p = project(lon, polarBoundary(pole, lon));
          if (!previous || Math.abs(p.x - previous.x) > width / 2) context.moveTo(p.x, p.y); else context.lineTo(p.x, p.y);
          previous = p;
        }
        context.stroke();
        const label = project(0, pole.sign * (pole.latitude + 5));
        context.font = '12px -apple-system, sans-serif'; context.textAlign = 'center'; context.fillStyle = '#605682';
        context.fillText(say(`${pole.sign > 0 ? '北' : '南'}极涡 · 高空示意`, `${pole.sign > 0 ? 'North' : 'South'} polar vortex · upper air`), label.x, label.y);
      }
      context.restore();
    }
    for (const hit of simulation.landfalls) {
      if (simulation.hours - hit.hour > 120) continue;
      const p = project(hit.lon, hit.lat);
      context.save(); context.translate(p.x, p.y); context.rotate(Math.PI / 4);
      context.fillStyle = '#d84942'; context.strokeStyle = '#fff'; context.lineWidth = 1.5;
      context.beginPath(); context.rect(-6, -6, 12, 12); context.fill(); context.stroke(); context.restore();
      context.fillStyle = '#fff'; context.font = 'bold 10px sans-serif'; context.textAlign = 'center'; context.fillText('!', p.x, p.y + 3);
      context.fillStyle = '#8b2929'; context.font = '11px sans-serif'; context.fillText(`${t(trackLabel(hit))} ${say("登陆","landfall")}`, p.x, p.y + 21);
    }
    for (const s of visible) {
      if (isHighLatitudeSystem(s)) {
        if (!this.showWindRings) continue;
        const contour = [];
        for (let angle = 0; angle <= 360; angle += 6) {
          contour.push(destination(s.lon, s.lat, angle, s.radius));
        }
        context.strokeStyle = '#207847'; context.lineWidth = 1.5;
        drawWrappedContour(context, s, contour, project, scale, width, false); continue;
      }
      context.beginPath();
      let lastX = NaN;
      for (const position of s.trail) {
        const p = project(position[0], position[1]);
        if (Math.abs(lastX - p.x) < Math.PI * scale) context.lineTo(p.x, p.y); else context.moveTo(p.x, p.y);
        lastX = p.x;
      }
      context.strokeStyle = s.id === simulation.selectedId ? 'rgba(255,218,119,.9)' : 'rgba(255,255,255,.48)';
      context.lineWidth = 1.4; context.setLineDash([3, 4]); context.stroke(); context.setLineDash([]);
      if (this.showWindRings && s.kind !== 'anticyclone') this.drawRings(context, s, project, scale, width);
    }
    for (const s of visible) {
      if (isHighLatitudeSystem(s)) continue;
      const p = project(s.lon, s.lat), selected = s.id === simulation.selectedId;
      if (p.x < -100 || p.x > width + 100 || p.y < -30 || p.y > height + 30) continue;
      // Keep the eye unobstructed; hit testing still uses the circulation centre.
      const label = t(trackLabel(s)) + ' · ' + stormText(systemLabel(s));
      const wind = Math.round(toKnots(s.wind))+' kt'+(s.absorbedBy ? say(' · 正被吞并',' · merging') : s.fuji>.1 ? say(' · 双涡作用',' · binary interaction') : '');
      const left = p.x > width*.5 && width-p.x < 264;
      const align = left ? 'right' : 'left';
      const x = p.x+(left ? -18 : 18);
      mapLabel(context,label,x,p.y-7,12,{color:'#fff',align,weight:650});
      mapLabel(context,wind,x,p.y+10,11,{color:'#d7fffa',align});
      if (selected && simulation.heading !== null) {
        context.beginPath(); context.moveTo(p.x + Math.cos(simulation.heading) * 28, p.y - Math.sin(simulation.heading) * 28);
        context.lineTo(p.x + Math.cos(simulation.heading) * 54, p.y - Math.sin(simulation.heading) * 54);
        context.strokeStyle = '#fff1a9'; context.lineWidth = 2; context.stroke();
      }
    }
  }
  drawRings(ctx, storm, project, scale, width) {
    // Cache geodesic vertices while only cloud interpolation/camera changes.
    // All rings are plain outlines: no optical mask, texture readback or glass.
    for (const ring of stormRingGeometry(storm)) {
      ctx.strokeStyle = ring.color; ctx.lineWidth = 1.2;
      ctx.setLineDash(ring.dashed ? [5,5] : []);
      drawWrappedContour(ctx, storm, ring.points, project, scale, width, false);
    }
    ctx.setLineDash([]);
  }
}
