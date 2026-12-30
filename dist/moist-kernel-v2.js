// ABI v3 keeps v2 transport and adds prognostic precipitation state.
// Optional compiled numerical hot loop. Browser/compile failure falls back to
// the reference JS solver, not a blank sky. Public algorithm stays in source.
import {makeTeam} from './cloud-team.js';
import {plumeRows,exchangeRows} from './cloud-overturning.js';
let module;
const stateKeys=['vapor','water','temperature','cold','u','v','land','seaCooling','soilHeat','soilWater',
  'inflowAscent','coreSupport','lift','sink','dryMix','dryVapor','convection'];
const environmentKeys=['upperU','upperV','sst','thermalHumidity','activityLift','front','activitySector',
  'ambientLift','temperature','surfaceSaturation','targetVapor'];
const doubles=new Set([20,21,23,24,26]);
const rainKeys=['falling','fallingNext','landedRate','fallout'];

export async function loadCloudKernel(bytes) {
  if(bytes instanceof WebAssembly.Module){module=bytes;return}
  if(!bytes) {
    const response=await fetch(new URL('./cloud-kernel.wasm?v=rain-3',import.meta.url),{signal:AbortSignal.timeout(5000)});
    if(!response.ok)throw new Error(`Cloud kernel HTTP ${response.status}`);
    bytes=await response.arrayBuffer();
  }
  module=await WebAssembly.compile(bytes);
}

export function makeCloudKernel(n,h,nested=false) {
  if(!module)return null;
  try { return allocateCloudKernel(n,h,null,nested); }
  catch { return null; } // Memory-constrained devices retain the JS path.
}

// Shared memory is an optional local-server acceleration. No headless,
// non-isolated, low-core or main-thread caller needs the extra module.
export async function parallelKernel(n,h) {
  const count=Math.min(3,Math.floor((globalThis.navigator?.hardwareConcurrency||1)/2)-1);
  if(!module || count<1 || !globalThis.crossOriginIsolated ||
      typeof SharedArrayBuffer==='undefined'||typeof Worker==='undefined'||typeof document!=='undefined')return;
  try{
    const rsp=await fetch(new URL('./cloud-parallel.wasm?v=rain-3',import.meta.url),{signal:AbortSignal.timeout(1800)});
    if(!rsp.ok)return;
    const binary=await WebAssembly.compile(await rsp.arrayBuffer());
    const memory=new WebAssembly.Memory({initial:2,maximum:4096,shared:true});
    const options={binary,memory,count};
    const kernel=allocateCloudKernel(n,h,options);
    options.team=await makeTeam(binary,memory,options.base,count,module);
    options.prepare();
    return kernel;
  }catch(error){console.warn('Using serial cloud kernel:',String(error))}
}

function allocateCloudKernel(n,h,options,nested=false) {
  const {exports}=new WebAssembly.Instance(options?.binary||module,{env:{memory:options?.memory,exp:Math.exp},math:{exp:Math.exp}});
  if(exports.rain_abi?.()!==3)throw Error('Incompatible precipitation kernel');
  const storage=options?.memory||exports.memory;
  const base=Number(exports.__heap_base.value);
  if(options){options.base=base;options.prepare=exports.prepare}
  // Slots 36 and 37 are parallel soil scratch; 38 is reserved for
  // curved parcel departures on a moving nest. No world-sized copy.
  const size=39+rainKeys.length;
  const heap=base+(options?.count||0)*65536,pointers=new Uint32Array(size),lengths=[];
  let end=heap+size*4;
  for(let i=0;i<size;i++) {
    end=Math.ceil(end/8)*8;pointers[i]=end;
    const length=i===29||i===30?h:i===38?(nested?4*n:0):!options&&(i===36||i===37)?0:n;
    lengths.push(length);
    end+=length*(doubles.has(i)?8:4);
  }
  const pages=Math.ceil(end/65536)-storage.buffer.byteLength/65536;
  if(pages>0)storage.grow(pages);
  const addresses = new Uint32Array(storage.buffer,heap,size);
  addresses.set(pointers);
  const arrays=Array.from(pointers,(offset,i)=>new (doubles.has(i)?Float64Array:Float32Array)(storage.buffer,offset,lengths[i]));
  function bind(field,transported) {
    const sources=[...stateKeys.map(key=>field[key]),...environmentKeys.map(key=>field.envFields[key]),
      transported,field.kmx,field.kmy,...field.next,field.convectionNext,null,null,null,...rainKeys.map(k=>field[k])];
    const memory=storage.buffer;
    const used=new Set(sources.filter(source=>source?.buffer===memory).map(source=>source.byteOffset));
    for(let i=36;i<=38;i++)if(lengths[i])used.add(pointers[i]);
    if(!transported){addresses[28]=arrays[28].byteOffset;used.add(addresses[28]);}
    for(let i=0;i<sources.length;i++) {
      const source=sources[i];if(!source)continue;
      if(source.buffer===memory){addresses[i]=source.byteOffset;continue;}
      // Adopt typed state once. Ping-pong swaps only change the address table;
      // moving/regridded nests can introduce a new array, so select an unused
      // same-type slot instead of overwriting a live swapped field.
      const compatible=slot=>!used.has(slot.byteOffset)&&slot.length===lengths[i]
        && slot.BYTES_PER_ELEMENT===(doubles.has(i)?8:4);
      const target=compatible(arrays[i])?arrays[i]:arrays.find(compatible);
      if(!target)throw new Error('Cloud kernel state alias');
      target.set(source);addresses[i]=target.byteOffset;used.add(target.byteOffset);
      if(i<17&&i!==6)field[stateKeys[i]]=target;
      else if(i>=17&&i<28)field.envFields[environmentKeys[i-17]]=target;
      else if(i===29)field.kmx=target;
      else if(i===30)field.kmy=target;
      else if(i>=31&&i<35)field.next[i-31]=target;
      else if(i===35)field.convectionNext=target;
      else if(i>=39)field[rainKeys[i-39]]=target;
    }
  }
  function fallback(field,error,duringStep=false){
    console.warn('Switching to serial atmosphere:',String(error));
    options.team.stop();
    // Workers only wrote scratch, never current state. Abandon those
    // buffers before replay even if a terminated worker was descheduled.
    field.next=Array.from({length:4},()=>new Float32Array(n));
    field.convectionNext=new Float32Array(n);
    field.fallingNext=new Float32Array(n);
    // At the sensor barrier these are already committed, visible rates;
    // discard them only when an interrupted solver stripe will be replayed.
    if(duringStep){
      field.landedRate=new Float32Array(n);
      field.fallout=new Float32Array(n);
    }
    field.towerNext=new Float32Array(n);
    field.plumes=new Float32Array(n);
    return field.kernel=allocateCloudKernel(n,h);
  }
  function share(owner,k){
    const current=owner[k];
    if(current?.buffer instanceof SharedArrayBuffer)return current;
    const view=new Float32Array(new SharedArrayBuffer(4*n));
    if(current)view.set(current);
    return owner[k]=view;
  }
  return {
    arcs:nested?arrays[38]:null,
    get lanes(){return options?.team.lanes||1},
    get team(){return options?.team},
    sensor(f,b,m,light,calculate){
      // Restores and initial exposures can precede the first parallel
      // step. Do not postMessage full private arrays to every helper.
      if(!options||!(f.water.buffer instanceof SharedArrayBuffer)||!f.upperCloud)return false;
      try{
        const {upperU,upperV,sst,convectiveActivity}=f.envFields;
        const {width,temperature,water,vapor,convection,seaCooling,soilHeat,tower,cold,sink,u,v}=f;
        const data={width,kmx:f.kmx,kmy:f.kmy,temperature,water,vapor,convection,seaCooling,soilHeat,tower,cold,sink,u,v,
          envFields:{upperU,upperV,sst,convectiveActivity}};
        const scan=options.scan??={
          field:new Float32Array(new SharedArrayBuffer(b.byteLength)),
          wind:new Float32Array(new SharedArrayBuffer(m.byteLength)),
          ice:new Float32Array(new SharedArrayBuffer(n*4)),
          land:new Uint8Array(new SharedArrayBuffer(n))
        };
        if(scan.mask!==f.land){scan.land.set(f.land);scan.mask=f.land}
        scan.ice.set(f.upperCloud.ice);
        data.land=scan.land;data.upperCloud={ice:scan.ice};
        if(light)scan.light??=new Uint8ClampedArray(new SharedArrayBuffer(n*4));
        options.team.run('sensor',[data,scan.field,scan.wind,light?scan.light:null],h,calculate);
        b.set(scan.field);m.set(scan.wind);
        if(light)light.set(scan.light);
        return true;
      }catch(error){fallback(f,error);return false}
    },
    environment(f,hours,day,calculate,grid,interpolate){
      try{
        const {width,height,lon,lat,kmx,kmy,land,periodic,terrain,noiseValues,envFields}=f;
        for(const [name,a] of Object.entries(envFields)){
          if(a.buffer instanceof SharedArrayBuffer)continue;
          const target=new a.constructor(new SharedArrayBuffer(a.byteLength));
          target.set(a);envFields[name]=target;
        }
        // Split the 21 climate channels without changing a single row's
        // interpolation order. Reuse static mask and relief across passes.
        options.team.run('lattice',[grid,envFields],grid.names.length,interpolate);
        const immutable=(name,view)=>{
          if(!view||view.buffer instanceof SharedArrayBuffer)return view;
          if(options[name]?.source!==view){
            const data=new view.constructor(new SharedArrayBuffer(view.byteLength));
            data.set(view);options[name]={source:view,data};
          }
          return options[name].data;
        };
        const rows={width,height,lon,lat,kmx,kmy,periodic,noiseValues,envFields,
          land:immutable('gridMask',land),terrain:immutable('relief',terrain)};
        options.team.run('environment',[rows,hours,day],h,calculate);
        return true;
      }catch(error){fallback(f,error);return false}
    },
    plumes(f,dt){
      if(!options)return false;
      try{
        f.convectionNext??=new Float32Array(n);
        bind(f,null);
        const e=f.envFields;
        const stripe={width:f.width,height:h,kmx:f.kmx,kmy:f.kmy,lat:f.lat,land:arrays[6],
          envFields:{sst:e.sst,upperU:e.upperU,upperV:e.upperV,front:e.front,
            convectiveActivity:share(e,'convectiveActivity'),shear:share(e,'shear'),humidity:share(e,'humidity')},
          plumes:share(f,'plumes'),tower:share(f,'tower'),towerNext:share(f,'towerNext')};
        for(const key of stateKeys)if(key!=='land')stripe[key]=f[key];
        options.team.run('plumes',[stripe,dt],h,plumeRows);
        // Scratch never aliases state. A worker may disappear at either
        // barrier without committing half an increase in lift or descent.
        stripe.riseOut=stripe.exchange=share(options,'exchange');
        stripe.fallOut=share(options,'fall');
        options.team.run('exchange',[stripe],h,exchangeRows);
        f.lift.set(stripe.riseOut);f.sink.set(stripe.fallOut);
        return true;
      }catch(error){fallback(f,error);return false}
    },
    step(field,dt,transported){
    bind(field,transported);
    const mode=transported ? 1 : field.secondOrderTransport===false ? 0 : 2;
    if(options&&mode===2){
      try{
        const {width:w}=field;
        options.team.run('predict',[w,h,1,dt,heap],h,exports.predict);
        options.team.run('step',[w,h,1,3,dt,heap],h,exports.step);
        field.soilHeat.set(arrays[36]);
        field.soilWater.set(arrays[37]);
      }catch(error){fallback(field,error,true).step(field,dt,transported)}
      return;
    }
    exports.step(field.width,field.height,Number(field.periodic),mode,dt,heap);
  }};
}
