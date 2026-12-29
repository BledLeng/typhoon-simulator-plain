// User-facing environmental controls. Model coefficients remain educational,
// not a calibrated forecast. Persist perturbations, never a countdown.
import {outbreaks,coldState} from './cold-surge.js';
export const ENV_CONTROLS = [
  { key: 'backgroundPressure', label: '背景气压', min: 1000, max: 1025, step: 1, unit: 'hPa', group: '基础' },
  { key: 'seaTemperature', label: '热带海温', min: 15, max: 38, step: .5, unit: '°C', group: '基础' },
  { key: 'airOffset', label: '全球气温异常', min: -45, max: 25, step: .5, unit: '°C', group: '基础' },
  { key: 'humidity', label: '环境湿度', min: 30, max: 98, step: 2, unit: '%', group: '基础' },
  { key: 'shear', label: '背景风切变', min: 0, max: 40, step: 1, unit: 'm/s', group: '基础' },
  { key: 'mixedLayer', label: '暖水层深度', min: 15, max: 160, step: 5, unit: 'm', group: '基础' },
  { key: 'genesisMultiplier', label: '气旋生成概率倍率', min: .25, max: 4, step: .25, unit: '×', group: '基础' },
  { key: 'seasonDay', label: '起始日期', min: 1, max: 365, step: 1, unit: '日', group: '基础' },
  { key: 'upperCold', label: '高空冷涡强度', min: 0, max: 3, step: .1, unit: '×', group: '环流' },
  { key: 'monsoon', label: '季风槽强度', min: 0, max: 20, step: 1, unit: 'km/h', group: '环流' },
  { key: 'ridgePressure', label: '副高背景气压', min: 1010, max: 1035, step: 1, unit: 'hPa', group: '环流' },
  { key: 'ridgeLongitude', label: '副高背景经度', min: 115, max: 180, step: 1, unit: '°E', group: '环流' },
  { key: 'ridgeLatitude', label: '副高背景纬度', min: 20, max: 42, step: 1, unit: '°N', group: '环流' },
  { key: 'ridgeMobility', label: '副高自动变化', min: 0, max: 2, step: .1, unit: '×', group: '环流' },
  { key: 'polarStrength', label: '极地涡旋强度', min: 0, max: 2, step: .1, unit: '×', group: '环流' },
  { key: 'polarDisplacement', label: '极涡偏移幅度', min: 0, max: 2, step: .1, unit: '×', group: '环流' },
  { key: 'enso', label: 'ENSO 指数', min: -2, max: 2, step: .25, unit: '°C', group: '环流' },
];
export const ENV_EVENTS = Object.freeze({ cold: '冷空气侵入', shear: '强切变脉冲', moist: '水汽输送增强', monsoon: '季风活跃期' });
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const smooth = v => { const t = clamp(v, 0, 1); return t * t * (3 - 2 * t); };
export function setEnvironmentValue(env, key, value) {
  const spec = ENV_CONTROLS.find(s => s.key === key);
  if (!spec || !Number.isFinite(Number(value))) return false;
  env[key] = clamp(Math.round(Number(value) / spec.step) * spec.step, spec.min, spec.max);
  env.revision = (env.revision || 0) + 1;
  return true;
}
// Analytic dispersal in model time. Shear mixes down, moisture rains out
// and the convergence anomaly relaxes as its supply of moist air weakens.
// Replaying a save, skipping ahead and pausing therefore agree.
const lastStates=new WeakMap();
function perturbation(env,e,hours){
  const age=hours-e.start,prior=lastStates.get(e);
  if(prior?.hours===hours&&prior.revision===env.revision&&prior.env===env)return prior;
  const radius=e.radius||1200,scale=Math.sqrt(radius/1200);
  const rise=clamp(scale*5,2,8);
  const shear=Math.max(0,env.shear??7), moisture=clamp(((env.humidity??72)-30)/68,0,1);
  const supply=moisture*clamp(((env.seaTemperature??29)-19)/12,0,1);
  const relaxation=e.type==='shear'?.040+shear*.0006:e.type==='moist'?.028+.019*moisture:.034-.017*supply;
  const loss=(relaxation+.0005*shear)/(scale*Math.sqrt(.6+.4*e.intensity));
  const t=Math.max(0,age-rise),spread=1+.006*t/scale;
  const strength=e.intensity*Math.exp(-loss*t*t/(t+rise))/spread;
  const active=age>=0&&strength>=.003;
  const state={env,hours,revision:env.revision,active,remaining:active?strength*smooth(age/rise):0,
    radius:radius*Math.sqrt(spread)};
  lastStates.set(e,state);
  return state;
}
export function eventState(env,event,hours,terrain){
  if(event.type!=='cold')return perturbation(env,event,hours);
  const wave=outbreaks(env,hours,terrain).find(e=>e.manual&&e.start===event.start&&e.lon===event.lon&&e.lat===event.lat
    &&e.drop===(event.drop??12*(event.intensity??1))&&e.width===(event.radius??1200)/111.2);
  return wave?coldState(wave,hours):{active:false,remaining:0};
}
export function dissipateEvents(env,hours,terrain){
  if(!env.events?.length)return;
  const live=env.events.filter(e=>hours<e.start||eventState(env,e,hours,terrain).active);
  if(live.length===env.events.length)return;
  env.events=live;
  env.revision=(env.revision||0)+1;
}
export function startEnvironmentEvent(env, type, hours, options = {},terrain) {
  if (!Object.hasOwn(ENV_EVENTS,type)) return false;
  const { intensity = 1, lon, lat, radius = 1200, drop = intensity*12 } = options;
  if (![hours, intensity, lon, lat, radius, drop].every(Number.isFinite) || Math.abs(lat)>85) return false;
  env.events??=[];
  dissipateEvents(env,hours,terrain);
  if (env.events.length >= 6) return false;
  env.events.push({ type, start:hours, intensity:clamp(intensity,.25,3),
    lon:((lon+180)%360+360)%360-180, lat, radius:clamp(radius,250,2600),
    ...(type==='cold'?{drop:clamp(drop,1,50)}:{}) });
  env.revision = (env.revision || 0) + 1;
  return true;
}
export function environmentEventEffects(env, lon, lat, hours) {
  const result = { cold: 0, shear: 0, moist: 0, monsoon: 0, u:0, v:0 };
  for (const event of env.events || []) {
    if(event.type==='cold'||!Object.hasOwn(ENV_EVENTS,event.type))continue;
    const {active,radius,remaining}=perturbation(env,event,hours);
    if(!active)continue;
    const delta = ((lon - event.lon + 540) % 360 + 360) % 360 - 180;
    const dx=delta*Math.cos((lat+event.lat)*Math.PI/360)*111.2/radius;
    const dy=(lat-event.lat)*111.2/radius;
    const influence=remaining*Math.exp(-dx*dx-dy*dy);
    result[event.type]+=influence;
    if(event.type==='monsoon'){
      // A forced convergence zone is local to the selected basin, even
      // away from the climatological Pacific trough. Winds are km/h.
      const sign=event.lat<0?-1:1;
      result.u+=influence*(9-14*sign*dy-5*dx);
      result.v+=influence*(8*sign*dx-7*dy);
    }
  }
  return result;
}
