import {exposeStep,exposureSize} from './cloud-steps.js';
// Each independent nest has a private double-buffered input/output mailbox.
// The parent remains authoritative until the worker completes all substeps.
const state=['vapor','water','cold','temperature','soilHeat','soilWater','convection','eyeVapor','eyeWater','u','v','falling'];
const source=['land','seaCooling',...state];
// Only the last substep's resolved lift drives the upper plume. It is
// diagnosed afresh by the solver, so it travels back, never on input.
const output=[...state,'lift','landedRate','fallout'];
function copy(dst,key,array){
  dst[key]??=new array.constructor(new SharedArrayBuffer(array.byteLength));
  dst[key].set(array);
}
export function startNest(team,lane,patch,systems,elapsed) {
  const {width,height,bounds,seed,envTime,time}=patch;
  const box=patch.mailbox??={env:{},input:{},result:{}};
  for(const key of source)copy(box.input,key,patch[key]);
  if(box.stamp!==envTime||box.bounds!==bounds||box.revision!==patch.envRevision){
    for(const [key,array] of Object.entries(patch.envFields))copy(box.env,key,array);
    box.stamp=envTime;box.bounds=bounds;box.revision=patch.envRevision;
  }
  for(const key of output)box.result[key]??=new Float32Array(new SharedArrayBuffer(patch.n*4));
  const exposures=patch.exposures
    ? box.trace??=new Uint8ClampedArray(new SharedArrayBuffer(exposureSize)):null;
  const done=team.submit(lane,{width,height,bounds,seed,envTime,time,elapsed,systems,exposures,
    env:box.env,input:box.input,result:box.result});
  return ()=>{
    if(!done()){delete patch.mailbox;return false}
    for(const key of output)patch[key].set(box.result[key]);
    if(exposures)patch.exposures.set(exposures);
    patch.time+=elapsed;
    patch.hasTransportWind=true;
    patch.hasPrecipitation=true;
    patch.stateRevision++;
    return true;
  };
}

export function solveNest(f,job,advanceEyeLowCloud){
  const {bounds,env,input,result,time,envTime,systems,elapsed}=job;
  f.relocate(bounds);
  f.envTime=envTime;f.time=time;
  for(const key of source){f[key]??=new Float32Array(f.n);f[key].set(input[key])}
  // Refresh the read-only views each time. WASM may adopt some channels
  // into its own heap while solving; it never writes into the mailbox.
  f.envFields={...env};
  const steps=Math.ceil(elapsed/.125),dt=elapsed/steps;
  f.exposures=job.exposures;
  for(let n=0;n<steps;n++){
    f.step(dt,systems,n>0);
    if(f.exposures)exposeStep(f,n,steps);
    f.time+=dt;
  }
  f.exposures=null;
  advanceEyeLowCloud(f,systems,elapsed);
  for(const key of output)result[key].set(f[key]);
}
