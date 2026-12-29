// Dedicated child of the atmosphere worker. Each job owns a disjoint set
// of output rows. All donor samples use the complete previous global field.
import {plumeRows,exchangeRows} from './cloud-overturning.js';
import {loadCloudKernel} from './moist-kernel-v2.js';
import {MoistAtmosphere,environmentRows,interpolateLattice} from './cloud-field.js?v=cold-towers-52';
import {advanceEyeLowCloud} from './eye-low-cloud.js';
import {solveNest} from './nest-job.js';
import {scanRows} from './cloud-sampling.js';
let fence, kernel, lane;
let nest;
self.onmessage=({data})=>{
  if(data.init){
    const {memory,module}=data;
    loadCloudKernel(data.serial);
    lane=data.lane;
    fence=data.fence;
    const {exports}=new WebAssembly.Instance(module,{env:{memory,exp:Math.exp},math:{exp:Math.exp}});
    kernel=exports;
    // Current -O3 leaf loops have no stack accesses. Reserve a private stack
    // for toolchains that emit one and export the mutable stack global.
    if(kernel.__stack_pointer)kernel.__stack_pointer.value=data.stack;
    self.postMessage(true);
    return;
  }
  const {phase,args,first,end}=data;
  try{
    if(phase==='nest'){
      const {width,height,seed,bounds}=data.job;
      if(!nest||nest.seed!==seed||nest.width!==width||nest.height!==height)
        nest=new MoistAtmosphere(seed,width,height,null,bounds);
      solveNest(nest,data.job,advanceEyeLowCloud);
    }else if(phase==='plumes')plumeRows(args[0],args[1],first,end);
    else if(phase==='exchange')exchangeRows(args[0],first,end);
    else if(phase==='lattice')interpolateLattice(...args,first,end);
    else if(phase==='environment')environmentRows(...args,first,end);
    else if(phase==='sensor')scanRows(...args,first,end);
    else kernel[phase](...args,first,end);
    Atomics.store(fence,lane,1);
  }catch{
    Atomics.store(fence,lane,-1);
  }
  Atomics.notify(fence,lane);
};
