// Read-only fixed-coordinate microbenchmark. It never advances a run.
import assert from 'node:assert/strict';
import {performance} from 'node:perf_hooks';
import {outbreaks,coldAt} from '../dist/cold-surge.js';
import {environment} from '../dist/simulation.js';
const env={...environment(117),seasonDay:15};
const field=outbreaks(env,432);
const brute=field.slice();
const n=144,m=72;
function sample(events){
  let sum=0;
  for(let y=0;y<m;y++){
    const lat=(y+.5)*180/m-90;
    for(let x=0;x<n;x++){
      const q=coldAt(events,(x+.5)*360/n-180,lat,432);
      sum+=q.drop+.1*q.edge+.7*q.u+.3*q.v;
    }
  }
  return sum;
}
for(let i=0;i<5;i++)assert.equal(sample(field),sample(brute));
const times=[[],[]];
for(let i=0;i<36;i++){
  for(const j of (i%2?[0,1]:[1,0])){
    const before=performance.now();
    const sum=sample(j?field:brute);
    times[j].push(performance.now()-before);
    assert.ok(Number.isFinite(sum));
  }
}
const [from,to]=times.map(t=>t.sort((a,b)=>a-b)[18]);
console.log(JSON.stringify({grid:[n,m],waves:field.length,bruteMedianMs:from,indexMedianMs:to,percentSaved:100*(1-to/from),checksum:sample(field)}));
