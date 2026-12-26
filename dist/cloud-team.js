// Only the numerical worker waits here. The main thread keeps accepting
// input, painting the previous exposure and interpolating display frames.
export async function makeTeam(module,memory,heap,count,serial) {
  const workers=[];
  const fence=new Int32Array(new SharedArrayBuffer(count*4));
  const stop=()=>{for(const w of workers)w.terminate();workers.length=0};
  let timer;
  try{
    const ready=[];
    for(let lane=0;lane<count;lane++){
      const worker=new Worker(new URL('./cloud-stripe.js',import.meta.url),{type:'module'});
      workers.push(worker);
      ready.push(new Promise((resolve,reject)=>{
        worker.onmessage=()=>resolve();
        worker.onerror=e=>{e.preventDefault();reject(Error('Cloud helper unavailable'))};
      }));
      worker.postMessage({init:true,module,memory,fence,lane,serial,stack:heap+65536*(lane+1)});
    }
    await Promise.race([Promise.all(ready),new Promise((_,reject)=>{
      timer=setTimeout(()=>reject(Error('Cloud helper timed out')),1200);
    })]);
    return {
      lanes:count+1,stop,
      submit(lane,job){
        Atomics.store(fence,lane,0);
        workers[lane].postMessage({phase:'nest',job});
        return ()=>{
          if(!Atomics.load(fence,lane))Atomics.wait(fence,lane,0,1500);
          const ok=Atomics.load(fence,lane)===1;
          // A late worker must not signal completion for the next tick.
          if(!ok)stop();
          return ok;
        };
      },
      run(phase,args,h,local){
        // Horizontal row strips share all halos, never split a cell.
        const row=i=>Math.floor(i*h/(count+1));
        for(let i=0;i<count;i++){
          Atomics.store(fence,i,0);
          workers[i].postMessage({phase,args,first:row(i),end:row(i+1)});
        }
        local(...args,row(count),h);
        for(let i=0;i<count;i++){
          if(!Atomics.load(fence,i))Atomics.wait(fence,i,0,1500);
          if(Atomics.load(fence,i)!==1)throw Error('Cloud stripe interrupted');
        }
      }
    };
  }catch(error){stop();throw error}
  finally{clearTimeout(timer)}
}
