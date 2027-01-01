import {integrateMember,summarizeForecast,MEMBERS} from './forecast.js';
import {Terrain} from './terrain.js';
import {LandIndex} from './land-index.js';

// This worker belongs only to the open analysis. Closing it cancels the
// remaining integrations immediately; it never writes to the active weather.
self.onmessage=async({data:input})=>{
  try{
    const [terrain,data]=await Promise.all([
      Terrain.load(),fetch(new URL('./data/ne_50m_land.geojson',import.meta.url)).then(r=>r.json())
    ]);
    const land=new LandIndex(data);
    const geo={isLand:(x,y)=>land.contains(x,y),elevation:(x,y)=>terrain.elevation(x,y)};
    const runs=[];
    for(let id=0;id<=MEMBERS;id++){
      runs.push(integrateMember(input,id,geo));
      if(id===0||id%2===0)self.postMessage({progress:id});
    }
    self.postMessage({result:summarizeForecast(runs)});
  }catch(error){self.postMessage({error:String(error)})}
};
