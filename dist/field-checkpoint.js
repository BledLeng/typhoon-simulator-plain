import {MAX_NESTS} from './cloud-steps.js';
import {MoistAtmosphere} from './cloud-field.js?v=cold-towers-52';
import {CloudDetails} from './cloud-detail.js?v=cold-towers-52';
import {CloudArchive} from './cloud-archive.js';

// Keep prognostic variables at solver precision. Recompute the environment
// lattice at its original update time; never serialize scratch or GPU buffers.
const precipitation=['falling','landedRate','fallout'];
const columns=['vapor','water','temperature','cold','convection','soilWater','soilHeat','u','v',...precipitation];
const extra=['eyeWater','eyeVapor','land','displayPrevious','outflowTop','anvilIce'];
const props=['time','envTime','injected','injectionRevision','hasTransportWind','hasPrecipitation',
  'hostId','centerLon','centerLat','hostRadius','createdAt','feedbackTime',
  'lastSupported','retireStarted','detailWeight','viewLon','viewLat'];
function pack(f){
  if(!f.initialized)throw Error('Atmosphere not ready');
  const keys=f.periodic?columns:columns.concat(extra);
  const out={bounds:f.bounds};
  // Snapshot only the used ranges. A subarray can otherwise reference an
  // entire WASM heap, or keep changing after save when it uses shared RAM.
  for(const k of [...keys,...props])out[k]=ArrayBuffer.isView(f[k])?f[k].slice():f[k];
  if(f.injected)out.injected=new Set(f.injected);
  if(f.inner){
    const {cell,water,low,top}=f.inner;
    out.inner={cell,water:water.slice(),low:low.slice(),top:top.slice()};
  }
  if(f.upperCloud)out.ice=f.upperCloud.ice.slice();
  if(f.tower)out.tower=f.tower.slice();
  if(f.periodic){
    out.snowpack=f.snowpack?.slice();
    out.seaIce=f.seaIce?.slice();
  }
  return out;
}
export function packFields(field,details,archive,lastCandidates){
  archive?.finish();archive?.trim();
  return {global:pack(field),patches:details?[...details.patches.values()].map(pack):[],
    history:archive?.entries,lastCandidates};
}
function apply(f,s,env){
  if(!Number.isFinite(s.time)||!Number.isFinite(s.envTime)||!(s.injected instanceof Set))throw Error('Invalid cloud state');
  f.hasPrecipitation=false;
  for(const k of f.periodic?columns:columns.concat(extra)){
    if(precipitation.includes(k)){
      if(s[k]===undefined && s.hasPrecipitation===undefined){f[k].fill(0);continue}
      if(!(s[k] instanceof Float32Array)||s[k].length!==f.n||s[k].some(x=>!Number.isFinite(x)||x<0))
        throw Error('Invalid precipitation: '+k);
    }
    // Older saves predate the transported height. Let it spin up normally.
    if((k==='outflowTop'||k==='anvilIce')&&s[k]===undefined){f[k]=new Float32Array(f.n);continue;}
    if(!(s[k] instanceof (k==='land'?Uint8Array:Float32Array))||s[k].length!==f.n)throw Error('Invalid column: '+k);
    f[k]=s[k];
  }
  if(f.upperCloud){
    if(!(s.ice instanceof Float32Array)||s.ice.length!==f.n)throw Error('Invalid ice');
    f.upperCloud.ice=s.ice;
    if(s.tower!==undefined){
      if(!(s.tower instanceof Float32Array)||s.tower.length!==f.n)throw Error('Invalid cloud heights');
      f.tower=s.tower;
    }
  }
  if(!f.periodic&&s.inner){
    const {cell,water,low,top}=s.inner;
    if(!Number.isFinite(cell)||cell<=0||[water,low,top].some(a=>
      !(a instanceof Float32Array)||a.length!==4096||a.some(x=>!Number.isFinite(x)||x<0)))
      throw Error('Invalid inner columns');
    f.inner={cell,water,low,top};
  }
  if(f.periodic && s.seaIce!==undefined){
    if(!(s.seaIce instanceof Float32Array)||s.seaIce.length!==f.n||
      s.seaIce.some((h,i)=>!Number.isFinite(h)||h<0||(f.land[i]&&h!==0)))throw Error('Invalid sea ice');
    f.seaIce=s.seaIce;
    f.iceTime=s.envTime;
  }
  f.initialized=true;
  f.refreshEnvironment(env,s.envTime);
  if(f.periodic && s.snowpack!==undefined){
    if(!(s.snowpack instanceof Float32Array)||s.snowpack.length!==f.n)throw Error('Invalid surface snow');
    f.snowpack=s.snowpack;
  }
  for(const k of props)if(s[k]!==undefined)f[k]=s[k];
  for(const [i,key] of columns.slice(0,4).entries())f.next[i].set(f[key]);
}
export function resumeFields(field,saved,env,collect){
  apply(field,saved.global,env);
  const details=new CloudDetails(field);
  if(saved.patches.length>MAX_NESTS)throw Error('Invalid nested grid count');
  for(const state of saved.patches){
    const patch=new MoistAtmosphere(field.seed,160,160,null,state.bounds);
    patch.terrain=field.terrain;
    apply(patch,state,env);
    details.patches.set(patch.hostId,patch);
  }
  const archive=collect?new CloudArchive():null;
  if(archive&&saved.history instanceof Map)archive.entries=saved.history;
  return {details,archive};
}
