// The advisory desk never writes to model intensity, position or structure.
// Store the scale at issue time: a storm can change basins between bulletins.
import {classification,cycloneBasin,regionalGrade,REGIONAL_SCALES,SUBTROPICAL_GRADES} from './cyclone-grades.js';
import {namingBasin,namePools} from './storm-names.js';

export const isTropical=s=>s?.kind==='disturbance'||s?.kind==='subtropical';
export const canReview=s=>isTropical(s)&&s.wind>=7&&!s.merged;
export const currentBulletin=s=>s?.manualReview&&isTropical(s)?s.bulletins?.at(-1):undefined;
export const modelGrade=s=>s.kind==='subtropical'?regionalGrade(s).name:
  classification(s.wind,s.lon,s.lat,s.organization);
export function gradesFor(s){
  const basin=cycloneBasin(s.lon,s.lat);
  const grades=s.kind==='subtropical'?SUBTROPICAL_GRADES:REGIONAL_SCALES[basin].grades;
  const rows=[...grades].reverse();
  if(!rows.some(g=>g.name.includes('扰动'))){
    rows.unshift({name:basin==='mediterranean'?'地中海扰动':'热带扰动',minKnots:0,color:'#eaf9ff'});
  }
  return rows;
}
export const poolFor=s=>namingBasin(s.lon,s.lat);

export function availableNames(sim,s){
  const used=new Set(sim.systems.filter(other=>other!==s).map(o=>o.stormName));
  // Preserve an existing name when crossing into a new basin.
  return [...new Set([s.stormName,...namePools[poolFor(s)]])].filter(n=>n&&!used.has(n));
}

export function identify(sim,s,formal){
  s.manualReview=sim.agencyMode;
  sim.identifiers.update(s,sim.systems,sim.hours,sim.agencyMode ? !!formal : undefined);
  if(!sim.agencyMode&&!s.stormName&&s.wind*3600/1852+1e-10>=34){
    s.namingBasin=poolFor(s);
    s.stormName=sim.names.draw(s.namingBasin,new Set(sim.systems.map(other=>other.stormName)));
  }
}

export function setAgency(sim,enabled){
  if(sim.agencyMode===enabled)return;
  sim.agencyMode=enabled;
  for(const s of sim.systems)if(isTropical(s))identify(sim,s);
  sim.advisoryRevision++;
}

export function publish(sim,id,decision){
  const s=sim.systems.find(system=>system.id===id);
  if(!sim.agencyMode||!canReview(s))throw Error('Inactive advisory');
  const grade=gradesFor(s).find(g=>g.name===decision.grade);
  const name=decision.name||'';
  if(!grade)throw Error('Invalid grade');
  if(name&&!availableNames(sim,s).includes(name))throw Error('Name unavailable');
  const basin=poolFor(s);
  if(name!==s.stormName){
    s.stormName=name||undefined;
    s.namingBasin=name?basin:undefined;
    const deck=sim.names.decks.get(basin), i=deck?.indexOf(name);
    if(i>=0)deck.splice(i,1);
  }
  identify(sim,s,!grade.name.includes('扰动'));
  const bulletin=Object.freeze({
    hour:sim.hours,grade:grade.name,color:grade.color,minKnots:grade.minKnots,
    basin,name,trackCode:s.trackCode,wind:s.wind,pressure:s.pressure,
    lon:s.lon,lat:s.lat,recommendation:modelGrade(s)
  });
  (s.bulletins??=[]).push(bulletin);
  sim.advisoryRevision++;
  return bulletin;
}
