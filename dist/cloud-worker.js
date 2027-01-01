import {readExposures} from './cloud-steps.js';
import { CloudArchive } from './cloud-archive.js';
import {visibleChannels,thermalColumns} from './cloud-sampling.js';
import {parcelAtlas} from './cloud-parcels.js';
import { precipitationField } from './precipitation.js';
import {surfaceSnapshot,winterProbe} from './snow.js';
import {windField,windPixels} from './wind-field.js';
import { precipitationImage, precipitationPixels } from './precipitation-renderer.js';
import {packFields,resumeFields} from './field-checkpoint.js';
import { MoistAtmosphere } from './cloud-field.js?v=cold-towers-52';
import { CloudDetails } from './cloud-detail.js?v=cold-towers-52';
import { CLOUD_STEP_HOURS as STEP_HOURS } from './cloud-clock.js';
import { isCloudProduct } from './cloud-products.js?v=cold-towers-52';
import { pressureRange } from './pressure-field.js';
import { loadCloudKernel, parallelKernel } from './moist-kernel-v2.js';
import { WorldCloudObserver } from './world-cloud-observer.js?v=cold-towers-52';
import { CpuWorldObserver } from './world-cloud-reference.js?v=cold-towers-52';
import { queueWorkerMessages } from './worker-queue.js?v=global-39';
let field, details, observer, lastCandidates = -Infinity;
let archive,parcels;
async function receive({ data }) {
  if (data.type === 'init') {
    const setup=parallelKernel(data.width*data.height,data.height);
    // Prepare the reusable spectrum off the UI thread while WASM loads.
    parcels=parcelAtlas(data.seed);
    const kernel=await setup;
    field = new MoistAtmosphere(data.seed,data.width,data.height,new Uint8Array(data.land),undefined,kernel);
    field.terrain = data.terrain;
    if(data.checkpoint){
      ({details,archive}=resumeFields(field,data.checkpoint,data.env,data.collect));
      lastCandidates=data.checkpoint.lastCandidates;
    }else details = new CloudDetails(field);
    observer = WorldCloudObserver.create(field) || new CpuWorldObserver(field);
    return;
  }
  try {
    if (!field) throw new Error('Atmosphere was not initialized');
    if(data.type==='globe'){
      // Read the already solved columns, even if the map shows IR or rain.
      // No field step, observer update or change to the published product.
      try{
        const result=observer.image ? observer.image('cloud') :
          new ImageData(new Uint8ClampedArray(observer.pixels('cloud')),observer.width,observer.height);
        const channels=visibleChannels(field,details,field.systems||[],observer.windData,observer.light);
        data.port.postMessage({result:{image:result,channels}},[channels.pixels.buffer,...(observer.image?[result]:[])]);
      }catch(error){data.port.postMessage({error:String(error)})}
      finally{data.port.close()}
      return;
    }
    if(data.type==='checkpoint'){
      try{data.port.postMessage({result:packFields(field,details,archive,lastCandidates)})}
      catch(error){data.port.postMessage({error:String(error)})}
      finally{data.port.close()}
      return;
    }
    if(data.type==='archive'){
      archive?.finish();
      archive=data.enabled ? new CloudArchive() : null;
      return;
    }
    if(data.type==='plates'){
      try {
        const frames=data.past ? archive?.past(data.storm.id,data.compact)||[] :
          (archive||new CloudArchive()).read(field,details,data.storm,data.hour,observer,data.compact);
        data.port.postMessage({result:frames});
      } catch (error){ data.port.postMessage({error:String(error)}); }
      data.port.close();
      return;
    }
    if (data.type === 'inspect') {
      self.postMessage({ inspectionOnly: true, inspection: field.inspect(data.probe) });
      return;
    }
    const started = performance.now();
    field.setOcean(data.ocean);
    // The solver clock is independent of monitor refresh. Repeated tiny
    // bilinear transports were both expensive and numerically diffusive.
    const steps = Math.floor((Math.max(0, data.hours - field.time) + 1e-8) / STEP_HOURS);
    field.advance(steps * STEP_HOURS, data.env, data.systems);
    // Presentation interpolates completed numerical states on its
    // own clock, so a costly solver step cannot freeze the displayed clouds.
    const blend = 1;
    details.exposeSteps=steps===1&&(data.layer==='cloud'||data.layer==='day-night'||data.layer.startsWith('ir-'));
    details.update(data.systems, data.env, data.view, data.selectedId);
    // Nests feed atmosphere and core diagnostics only. Satellite products
    // publish one complete globe; never send or overlay a per-storm picture.
    // The prior swath owns its PBO. Let its asynchronous read overlap the
    // entire CPU solve, but finish before the first draw of this exposure.
    archive?.finish();
    let bitmap,observed,detector=false;
    const rain=data.layer==='precipitation'?precipitationField(field,details.patches):null;
    if(observer)try{
      observer.update(field,data.systems,details.patches,data.layer==='cloud'||data.layer==='day-night');
      if(rain){
        if(observer.gl)bitmap=precipitationImage(observer,rain);
        else observed=precipitationPixels(observer.view,rain);
      }else if(isCloudProduct(data.layer)){
        if(observer.image){
          detector=data.layer.startsWith('ir-');
          bitmap=observer.image(detector?'detector':data.layer);
        }else observed=observer.pixels(data.layer);
      }
    }catch(error){
      if(!observer.image)throw error;
      detector=false;
      console.warn('Global observation CPU fallback:',String(error));observer=new CpuWorldObserver(field);observer.update(field,data.systems,details.patches);
      if(rain)observed=precipitationPixels(observer.view,rain);
      else if(isCloudProduct(data.layer))observed=observer.pixels(data.layer);
    }
    const profiles=detector?thermalColumns(field,details,data.systems,observer.width,observer.height):undefined;
    const channels=data.layer==='cloud'||data.layer==='day-night'?visibleChannels(field,details,data.systems,observer.windData,observer.light):null;
    archive?.record(field,details,data.systems,data.hours,observer,profiles,channels);
    const wind=data.layer==='wind'?windField(field,details.patches,data.systems,!steps):null;
    const scalar=field.scalarProbe(data.layer);
    const pixels=wind?windPixels(wind):bitmap?null:(observed||field.pixels(data.layer,blend,undefined,scalar));
    const candidates = field.time - lastCandidates >= 6 ? field.candidates(data.systems) : [];
    if (field.time - lastCandidates >= 6) lastCandidates = field.time;
    const transfers=[bitmap||pixels.buffer];
    const exposures=readExposures(details,data.systems,profiles??channels?.meshes,transfers);
    if(parcels)transfers.push(parcels.buffer);
    if(channels)transfers.push(channels.pixels.buffer);
    const surface=surfaceSnapshot(field);
    const winter=winterProbe(field,data.layer);
    if(scalar)transfers.push(scalar.data.buffer);
    if(winter)transfers.push(winter.data.buffer);
    if(wind)transfers.push(wind.uv.buffer,...wind.nests.map(n=>n.uv.buffer));
    if(surface)transfers.push(surface.cover.buffer);
    if(rain)transfers.push(rain.bytes.buffer,...rain.nests.map(n=>n.bytes.buffer));
    const spectrum=parcels;parcels=null;
    self.postMessage({ spectrum,rain,surface,winter,wind,scalar, width: bitmap?.width ?? (observed?observer.width:field.width), height: bitmap?.height ?? (observed?observer.height:field.height),
      ...(bitmap ? {bitmap} : {buffer:pixels.buffer}),detector,profiles,observation:observer.image?'global-gpu':'global-cpu',
      hours: data.hours, fieldHours: field.time, seasonDay:field.seasonDay, patches:[], channels, exposures, workMs: performance.now() - started,
      kernel: field.kernel ? 'wasm-f64' : 'js-reference',lanes:field.kernel?.lanes||1,
      pressureRange: data.layer === 'pressure' ? pressureRange(data.systems) : null,
      diagnostics: details.diagnostics(data.systems), candidates,
      inspection: field.inspect(data.probe), layer: data.layer }, transfers);
  } catch (error) { self.postMessage({ error: String(error) }); }
}

// Install the message handler synchronously. A module worker may receive its
// transferred land mask while WASM is compiling; top-level await here used to
// leave `onmessage` unset and silently lose init + the first cloud solve.
const kernelReady = typeof location !== 'undefined' && /^https?:$/.test(location.protocol)
  ? loadCloudKernel().catch(error => {
    console.warn('Cloud kernel unavailable; using reference solver:', String(error));
  })
  : Promise.resolve();
self.onmessage = queueWorkerMessages(kernelReady, receive,
  error => self.postMessage({ error: String(error) }));
