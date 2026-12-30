import {toKnots} from './cyclone-grades.js';
import {namingBasin} from './storm-names.js';

// Accumulated cyclone energy (10^4 kt²). Observe the model at synoptic
// hours, not at publication time or whenever an agency issues an advisory.
// Keep only storm/basin sums. A departing storm must not lower the total.
const eps=1e-7;
const eligible=s=>s.kind==='disturbance'||s.kind==='subtropical';
export function createAce(since=0){
  return {since,through:6*Math.floor((since+eps)/6),total:0,records:new Map()};
}

export function creditAce(ledger,s,hour){
  if(!eligible(s)||s.merged)return;
  const kt=toKnots(s.wind);
  if(!Number.isFinite(kt)||kt+1e-10<34)return;
  let row=ledger.records.get(s.id);
  if(row && row.last>=hour)return;
  if(!row){
    row={id:s.id,total:0,basins:{},samples:0};
    ledger.records.set(s.id,row);
  }
  const basin=namingBasin(s.lon,s.lat),amount=kt*kt/10000;
  row.trackCode=s.trackCode;row.stormName=s.stormName;
  row.last=hour;row.samples++;
  row.total+=amount;
  row.basins[basin]=(row.basins[basin]||0)+amount;
  ledger.total+=amount;
}

// The 150 s simulation clock lands exactly on UTC boundaries. An older
// save or a fractional step can straddle one: interpolate the observation
// only, never subdivide the physics or change the trajectory.
export function beforeAce(ledger,systems,now,dt){
  const hour=ledger.through+6;
  if(now+dt+eps<hour)return;
  if(Math.abs(now+dt-hour)<=eps)return {hour};
  const previous=new Map();
  for(const s of systems)if(eligible(s))previous.set(s.id,{wind:s.wind,lat:s.lat,lon:s.lon,kind:s.kind});
  return {hour,previous,t:Math.max(0,(hour-now)/dt)};
}

export function finishAce(ledger,systems,{hour,previous,t}){
  for(const s of systems){
    if(!previous){creditAce(ledger,s,hour);continue;}
    const a=previous.get(s.id);
    if(!a)continue;
    const d=s.lon-a.lon;
    creditAce(ledger,{...s,kind:a.kind,wind:a.wind+(s.wind-a.wind)*t,
      lat:a.lat+(s.lat-a.lat)*t,lon:a.lon+(d-360*Math.round(d/360))*t},hour);
  }
  ledger.through=hour;
}

export function aceTable(ledger,basin=''){
  const rows=[];
  let total=0;
  for(const r of ledger.records.values()){
    const value=basin?r.basins[basin]:r.total;
    if(!value)continue;
    total+=value;
    rows.push({record:r,value});
  }
  rows.sort((a,b)=>b.value-a.value||a.record.id-b.record.id);
  return {rows,total};
}
