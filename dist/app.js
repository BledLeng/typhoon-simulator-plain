import * as studio from './studio.js';
import {workspace} from './workspace.js';
import {prefs} from './preferences.js';
import {bezier} from './interaction.js';
import {bindControlTracking} from './control-tracking.js';
const flyEase=bezier(.32,.06,.16,1);
import {android,connectDevice} from './device.js';
import {coastTarget,dragVelocity} from './map-math.js';
import {initLanguage,t,say} from './i18n.js';
import {visibleCities} from './cities.js';
import {samplePrecipitation,rateText} from './precipitation.js';
import {WindTrails} from './wind-view.js';
import {sampleWind,windBearing} from './wind-field.js';
import { REGION, clamp, project, unproject, fitRegion, worldAt, zoomAt, constrainView, traceLandRing } from './map-math.js';
import { WeatherSandbox } from './weather.js?v=cold-towers-52';
import { Terrain } from './terrain.js';
import { TerrainRaster } from './terrain-raster.js?v=rainbands-50';
import { INFRARED_MAP, SATELLITE_MAP, EXPORT_COAST } from './map-cartography.js';
import { reliefAtlas } from './relief.js';
const WATER_MAP = {sea:'#102f50',land:'#365547',relief:true,oceanTint:'#092846ce'};
const RAIN_MAP = {sea:'#213353',land:'#4b755b',relief:true,oceanTint:'#243151bf'};
const RAIN_COAST = {coast:'rgba(7,23,33,.8)'};
const ATLAS_COAST = {coast:'rgba(174,230,222,.55)'};
import { LandIndex } from './land-index.js';

const canvas = document.querySelector('#map');
bindControlTracking(document);
const windTrails=new WindTrails(document.querySelector('#wind-trails'));
const context = canvas.getContext('2d', { alpha: false });
const status = document.querySelector('#status');
const retry = document.querySelector('#retry');
const zoomIn = document.querySelector('#zoom-in');
const zoomOut = document.querySelector('#zoom-out');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const touchDisplay = matchMedia('(pointer:coarse)');
const mobileDisplay = () => !!android || touchDisplay.matches;
// Cartography is an independent raster. Keep labels and coasts dense while
// avoiding full 3–4× terrain copies on small screens. DOM/UI DPR is unchanged.
const mapDensity = () => Math.min(devicePixelRatio || 1, mobileDisplay() ? 2.25 : Infinity);
const pointers = new Map();
const labels = [
  ['中国', 112, 35, 'land'], ['日本', 139, 38, 'land'], ['朝鲜半岛', 128, 40, 'land'],
  ['中国台湾', 122.5, 24, 'small'], ['菲律宾', 124, 12, 'land'], ['越南', 106, 18, 'small'],
  ['南海', 113.8, 15.5, 'sea'], ['东海', 125, 29, 'sea'],
  ['西 北 太 平 洋', 150, 25, 'ocean'],
  ['北美洲', -105, 42, 'land'], ['南美洲', -63, -16, 'land'], ['欧洲', 18, 51, 'land'],
  ['非洲', 20, 3, 'land'], ['澳大利亚', 134, -25, 'land'], ['南极洲', 0, -75, 'land'],
  ['格陵兰岛', -43, 71, 'land'],
  ['北 大 西 洋', -40, 25, 'ocean'], ['南 大 西 洋', -20, -30, 'ocean'],
  ['印 度 洋', 75, -15, 'ocean'], ['南 太 平 洋', -135, -25, 'ocean'], ['地中海', 18, 36, 'small'],
];
let width = 1, height = 1, ratio = 1;
// Keep the same longitude under the centre of the *usable* map. The
// underlying canvas remains full bleed, also while dragging the splitter.
let inset = 0;
const mapMidX = () => width / 2 + inset;
let camera = fitRegion(900, 700);
let homeScale = camera.scale;
let landPath = null;
let coastPath = null;
let loaded = false;
let frame = 0;
let animation = null;
let lastScale, zoomTimer;
let gesture = null;
let velocity=null;
let weather = null;
let mapHandoff;
let tapCandidate = null;
let pendingTap=null, holdTimer=0;
let dismissPointer=null;
function clearTouch(){
  clearTimeout(holdTimer);
  pendingTap=null;
}
document.addEventListener('pointerdown',e=>{
  // Record this before the document-level outside-click handler closes it.
  dismissPointer=e.target===canvas&&e.pointerType==='touch'&&
    (weather?.menu.isOpen||weather?.layerMenu.isOpen)?e.pointerId:null;
  if(e.target!==canvas)clearTouch();
},true);
const terrain = new TerrainRaster();
const mapCoasts = new TerrainRaster(true);
let paintedKey = '';

function requestDraw() {
  if (!frame && !document.hidden) frame = requestAnimationFrame(draw);
}

function connectMap(){
  const handoff=mapHandoff;
  mapHandoff=null;
  handoff?.();
}

function screenPoint(longitude, latitude, wrap = true) {
  const point = project(longitude, latitude);
  if (wrap) point.x += Math.round((camera.x - point.x) / (Math.PI * 2)) * Math.PI * 2;
  return { x: width / 2 + (point.x - camera.x) * camera.scale, y: height / 2 + (point.y - camera.y) * camera.scale };
}

function constrainCamera() {
  camera = constrainView(camera, homeScale, height);
}

// Rasterize only the small outlined glyph runs. Keying by geographic label
// keeps the cache bounded across language/DPR switches and camera motion.
const labelInk = new Map();
let cityFocus=null,cityLayout,cityKey='';
function labelSprite(text, kind, name=t(text)) {
  const old=labelInk.get(text);
  if(old && old.name===name && old.ratio===ratio)return old;
  const water=kind==='sea'||kind==='ocean';
  const size=kind==='ocean'?14:kind==='small'||kind==='city'?11:12;
  const font=(water?'italic 500 ':'600 ')+size+'px system-ui';
  const image=document.createElement('canvas'),g=image.getContext('2d');
  g.font=font;
  const half=g.measureText(name).width/2+7;
  image.width=Math.ceil(half*2*ratio);image.height=Math.ceil((size+14)*ratio);
  g.setTransform(ratio,0,0,ratio,image.width/2,image.height/2);
  g.font=font;g.textAlign='center';g.textBaseline='middle';g.lineJoin='round';g.lineWidth=3;
  g.strokeStyle='rgba(6,22,34,.54)';g.strokeText(name,0,0);
  g.fillStyle=water?'#acd0e3':'#f3fafb';g.fillText(name,0,0);
  const sprite={name,ratio,image,half};
  if(labelInk.size>=240)labelInk.delete(labelInk.keys().next().value);
  labelInk.set(text,sprite);
  return sprite;
}

function layoutLabels(){
  const placed=[];
  const fits=(x,y,half)=>x>=half+4&&x<width-half-4&&y>64&&y<height-76&&
    !placed.some(p=>Math.abs(p.x-x)<p.half+half+3&&Math.abs(p.y-y)<21);
  const placeCity=(city,focus=false)=>{
    const [zh,en,lon,lat]=city;
    const {x:px,y:py}=screenPoint(lon,lat);
    if(px<3||px>width-3||py<58||py>height-57)return;
    const {image,half}=labelSprite(city,'city',say(zh,en));
    for(const [x,y] of [[px,py-13],[px,py+13],[px+half+2,py],[px-half-2,py]]){
      if(!fits(x,y,half)||!fits(px,py,5))continue;
      placed.push({x,y,image,half,px,py,focus});
      break;
    }
  };
  if(cityFocus)placeCity(cityFocus,true);
  const scale=camera.scale*Math.PI/180;
  const nw=unproject(camera.x-width/2/camera.scale,camera.y-height/2/camera.scale);
  const se=unproject(camera.x+width/2/camera.scale,camera.y+height/2/camera.scale);
  const nearby=visibleCities(nw.longitude,se.longitude,nw.latitude,se.latitude,scale);
  for(const c of nearby)if(c!==cityFocus&&c[4]===10)placeCity(c);
  for(const [text,longitude,latitude,kind] of labels){
    const {x,y}=screenPoint(longitude,latitude);
    if(x<32||x>width-32||y<84||y>height-90)continue;
    const {image,half}=labelSprite(text,kind);
    if(fits(x,y,half))placed.push({x,y,image,half});
  }
  const cap=Math.min(100,Math.max(12,Math.floor(width*height/17700)));
  for(const c of nearby){
    if(placed.length>=cap)break;
    if(c!==cityFocus&&c[4]>10)placeCity(c);
  }
  return placed;
}
function drawLabels() {
  const key=[camera.x,camera.y,camera.scale,width,height,ratio,say('zh','en')].join(':');
  if(cityKey!==key){cityLayout=layoutLabels();cityKey=key}
  context.save();
  context.resetTransform();
  context.strokeStyle='rgba(255,255,255,.96)';context.lineWidth=1.15*ratio;
  for(const {x,y,image,px,py,focus} of cityLayout){
    if(px!==undefined){
      context.beginPath();
      context.arc(px*ratio,py*ratio,(focus?3.6:2.15)*ratio,0,Math.PI*2);
      context.fillStyle=focus?'#007aff':'#143451';
      context.fill();context.stroke();
    }
    context.drawImage(image,Math.round(x*ratio-image.width/2),Math.round(y*ratio-image.height/2));
  }
  context.restore();
}

// Use the display clock for gestures, not for extra atmospheric solves. Only
// the live weather raster has a budget; a stopped frame uses full detail.
let lastLive=0,pressure=0,lean=false,settle=0;
function liveField(time){
  const p=weather.clouds.presentation,dt=time-lastLive;
  const running=weather.running, moving=!!(animation||zoomTimer||pointers.size);
  const phone=mobileDisplay();
  if(dt>0&&dt<160&&running){
    pressure=Math.max(0,Math.min(24,pressure+(dt>23?3:dt<18?-1:0)));
    if(!lean&&pressure>=21){lean=true;settle=time+2600}
    if(lean&&time>settle&&pressure<3)lean=false;
  }
  lastLive=running?time:0;
  const density=phone&&running?Math.min(lean?1.22:1.55,
    Math.sqrt((lean?660000:1050000)/(width*height))):2;
  const next=Math.max(1,density);
  if(p.displayDpr!==next){p.displayDpr=next;paintedKey=''}
  // Do not skip a fixed weather tick, a new field, a pause or a camera gesture.
  p.minFrameMs=phone&&running&&lean&&!moving?1000/60-.8:0;
}

function draw(time) {
  frame = 0;
  if(animation){
    const {tau,from,to,started}=animation;
    const progress=reducedMotion.matches?1:clamp((time-started)/(tau?5*tau:345),0,1);
    const eased=tau?(1-Math.exp(-5*progress))/(1-Math.exp(-5)):flyEase(progress);
    for(const key of ['x','y'])camera[key]=from[key]+(to[key]-from[key])*eased;
    camera.scale=from.scale*(to.scale/from.scale)**eased;
    constrainCamera();
    if(progress===1)animation=null;
  }
  if (weather) {
    const nw = unproject(camera.x - width / 2 / camera.scale, camera.y - height / 2 / camera.scale);
    const se = unproject(camera.x + width / 2 / camera.scale, camera.y + height / 2 / camera.scale);
    weather.clouds.view = { west: nw.longitude, east: se.longitude, north: nw.latitude, south: se.latitude };
  }
  if(weather)liveField(time);
  weather?.update(time);
  if(weather){studio.refreshGlobe();weather.editor.events.move()}
  windTrails.draw(time,prefs.particles&&weather?.clouds.layer==='wind'?weather.clouds.wind:null,camera,width,height,
    !!weather?.running&&!document.hidden&&!reducedMotion.matches&&!studio.blocked());
  if(probePointer)showLayerProbe();
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  const currentTerrainKey = [width, height, ratio, camera.x, camera.y, camera.scale, loaded].join(':');
  const weatherKey = weather ? `${weather.clouds.frameCount}:${weather.sim.selectedId}:${weather.sim.heading}:${weather.clouds.showWindRings}:${weather.clouds.hideInfo}` : '';
  // The picker is drawn on the map even when the simulation is
  // paused. Enter/leave and changes of the footprint are paint changes.
  const events=weather?.editor.events;
  const picking=events?.picking;
  const footprint=picking ? events.type+':'+events.$('#event-radius').value :
    events?.editor.isOpen&&!events.page.hidden?'events':'';
  const currentPaintKey = `${studio.forecastRevision}:${currentTerrainKey}:${weatherKey}:${weather?.sim.env.revision}:${weather?.sim.advisoryRevision}:${footprint}`;
  if (paintedKey === currentPaintKey) {
    if (animation || weather?.running || weather?.clouds.presentation.active) requestDraw();
    return;
  }
  paintedKey = currentPaintKey;
  const renderStarted = performance.now();
  if(canvas.dataset.view!==currentTerrainKey)canvas.dataset.view=currentTerrainKey;
  const layer = weather?.clouds.lastLayer ?? weather?.clouds.layer;
  const palette = layer==='precipitation'?RAIN_MAP
    : layer?.startsWith('ir-') || layer === 'infrared' ? INFRARED_MAP
    : layer==='cloud'||layer==='day-night' ? SATELLITE_MAP : WATER_MAP;
  const snow = layer==='snow' ? weather?.clouds.presentation.current
    : ['cloud','day-night','precipitation'].includes(layer) ? weather?.clouds.snowCanvas : null;
  if(lastScale!==undefined&&lastScale!==camera.scale){
    clearTimeout(zoomTimer);
    zoomTimer=setTimeout(()=>{
      zoomTimer=null;
      if(terrain.anchor?.scale!==camera.scale){paintedKey='';requestDraw()}
    },110);
  }
  lastScale=camera.scale;
  terrain.draw(context, camera, width, height, ratio, landPath, null, palette,snow,!!zoomTimer);
  if (weather) weather.draw(context, camera.scale, width, height, drawCartography);
  else drawCartography();
  const atMinimum = camera.scale <= homeScale * 1.001, atMaximum = camera.scale >= homeScale * 47.999;
  if (zoomOut.disabled !== atMinimum) zoomOut.disabled = atMinimum;
  if (zoomIn.disabled !== atMaximum) zoomIn.disabled = atMaximum;
  canvas.dataset.mapRenderMs = String(performance.now() - renderStarted);
  canvas.dataset.terrainBuilds = String(terrain.builds);
  // The projection needs a painted map. A hidden window has no projection
  // or display clock, but its native commands must still be able to finish.
  if(mapHandoff)connectMap();
  if (animation || weather?.running || weather?.clouds.presentation.active) requestDraw();
}

function drawCartography() {
  const product = weather?.clouds.lastLayer || 'cloud';
  const coast = product==='precipitation'?RAIN_COAST:product.startsWith('ir-') || product === 'infrared' ? EXPORT_COAST : ATLAS_COAST;
  if (loaded) mapCoasts.draw(context, camera, width, height, ratio, landPath, coastPath, coast,null,!!zoomTimer);
  studio.drawForecast(context,camera,width,height);
  if (weather?.clouds.hideInfo) return;
  if (loaded) drawLabels();
}

function animateTo(target) {
  cancelGesture();
  target = constrainView(target, homeScale, height);
  if (reducedMotion.matches) { camera = target; animation = null; }
  else animation = { from: { ...camera }, to: target, started: performance.now() };
  requestDraw();
}

function changeZoom(factor, x = width / 2, y = height / 2, animate = false) {
  const base=animate&&animation?.zoom?animation.to.scale:camera.scale;
  const nextScale = clamp(base * factor, homeScale, homeScale * 48);
  const next = zoomAt(camera, width, height, nextScale, x, y);
  if (animate) {animateTo(next);if(animation)animation.zoom=true}
  else { cancelGesture(); animation = null; camera = next; constrainCamera(); requestDraw(); }
}

function resize() {
  const box = canvas.getBoundingClientRect();
  const firstLayout = width === 1;
  const nextInset = workspace.centerOffset();
  // Both the window and the ResizeObserver can deliver the same size.
  // Setting either canvas dimension clears it, even while paused.
  if (!firstLayout && width === box.width && height === box.height && ratio === mapDensity()) {
    if (nextInset === inset) return;
    camera.x += (inset - nextInset) / camera.scale;
    inset = nextInset;
    animation = null;
    weather?.layerMenu?.close();
    requestDraw();
    return;
  }
  paintedKey = '';
  const focus = camera.x + inset / camera.scale;
  inset = nextInset;
  const relativeZoom = camera.scale / homeScale;
  width = Math.max(1, box.width); height = Math.max(1, box.height);
  ratio = mapDensity();
  canvas.width = Math.round(width * ratio); canvas.height = Math.round(height * ratio);
  const fit = fitRegion(width, height);
  homeScale = Math.max(fit.scale, height / (project(0, -85).y - project(0, 85).y));
  if (firstLayout) camera = { ...project(131,21), scale: Math.max((width - 2 * inset)/1.42,height/1.02) };
  else if (relativeZoom < 1.01) camera = {...fit,scale:homeScale};
  else camera = {...camera,x:focus,scale:homeScale * relativeZoom};
  camera.x -= inset / camera.scale;
  animation = null; cancelGesture();
  weather?.menu?.close();
  weather?.layerMenu?.close();
  constrainCamera(); requestDraw();
}

function point(event) {
  const rect = canvas.getBoundingClientRect();
  return { x: event.clientX - rect.left, y: event.clientY - rect.top };
}

function beginGesture() {
  const [a, b] = [...pointers.values()];
  if (!a) { gesture = null; return; }
  const center = b ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } : a;
  gesture = { anchor: worldAt(camera, width, height, center.x, center.y), scale: camera.scale, distance: b ? Math.hypot(a.x - b.x, a.y - b.y) : 0 };
}

function cancelGesture() {
  clearTouch();
  clearLayerProbe();
  velocity=null;
  // An explicit camera command owns the view until a new pointerdown. Clear
  // state before releasing captures because that dispatches lostpointercapture.
  const capturedPointers = [...pointers.keys()];
  pointers.clear(); gesture = null;
  tapCandidate = null;
  canvas.classList.remove('dragging');
  for (const pointerId of capturedPointers) {
    if (canvas.hasPointerCapture(pointerId)) canvas.releasePointerCapture(pointerId);
  }
}

const scalarLabels={
  sst:['海表与冰面温度','Sea & ice temperature','°C'],ohc:['海洋热含量','Ocean heat content','kJ/cm²'],
  cooling:['冷尾迹降温','Wake cooling','°C'],temperature:['气温','Air temperature','°C'],
  humidity:['相对湿度','Relative humidity','%'],shear:['垂直风切变','Wind shear','m/s'],
  pressure:['气压','Pressure','hPa']
};
function probeMap(){
  const clouds=weather?.clouds;
  return clouds?.wind??clouds?.rain??clouds?.winter??clouds?.scalar;
}
const layerProbe=document.querySelector('#rain-probe');
let probePointer=null,probeWidth=0,probeViewport=0,probeTransform='';
new ResizeObserver(([entry])=>{
  const actual=entry?.borderBoxSize?.[0]?.inlineSize;
  if(actual)probeWidth=actual;
}).observe(layerProbe);
function clearLayerProbe(){
  probePointer=null;layerProbe.hidden=true;
}
function probeText(map,layer,p){
  const u=.5+p.x/(2*Math.PI),v=(p.y-map.top)/map.span;
  if(layer==='wind'){
    const [east,north]=sampleWind(map,u,v),speed=Math.hypot(east,north);
    const bearing=windBearing(east,north),dir=Math.round(bearing/45)%8;
    const compass=say(['北','东北','东','东南','南','西南','西','西北'][dir]+'风',
      ['N','NE','E','SE','S','SW','W','NW'][dir]+' wind');
    return (speed<.5?say('静风','Calm'):compass+' · '+bearing+'°')+'\n'+speed.toFixed(1)+' km/h';
  }
  if(scalarLabels[layer]){
    const [zh,en,unit]=scalarLabels[layer];
    if(['sst','ohc','cooling'].includes(layer)){
      const at=unproject(p.x,p.y);
      if(weather.sim.isLand(at.longitude,at.latitude))return say('陆地','Land');
    }
    const {width:w,height:h,data}=map;
    const x=(u-Math.floor(u))*w-.5,y=clamp(v*h-.5,0,h-1);
    const i=Math.floor(x),j=Math.floor(y),dx=x-i,dy=y-j;
    const a=(i+w)%w,b=(i+1)%w;
    const row=k=>data[k*w+a]*(1-dx)+data[k*w+b]*dx;
    const value=(row(j)*(1-dy)+row(Math.min(j+1,h-1))*dy)/10;
    return say(zh,en)+'\n'+value.toFixed(1)+' '+unit;
  }
  if(layer!=='precipitation'){
    const x=Math.floor((u-Math.floor(u))*map.width),y=clamp(Math.floor(v*map.height),0,map.height-1);
    const packed=map.data[y*map.width+x],value=(packed&32767)/10;
    if(layer==='sea-ice')return (packed&32768)?say('陆地','Land'):say('海冰密集度','Sea ice')+'\n'+value.toFixed(1)+'%';
    if(layer==='outbreak')return (value>=10?say('寒潮降温','Cold wave'):say('冷空气降温','Cold air cooling'))+'\n'+value.toFixed(1)+' °C';
    const point=unproject(p.x,p.y);
    if(!weather.sim.isLand(point.longitude,point.latitude))return say('海面','Ocean');
    return (packed&32768?say('冰盖 · 积雪水当量','Ice · Snow water equiv.'):say('积雪水当量','Snow water equivalent'))+'\n'+value.toFixed(1)+' mm';
  }
  const [rate,snow]=samplePrecipitation(map,u,v);
  const kind=snow>.65?say('雪','Snow'):snow>.35?say('雨夹雪','Sleet'):say('雨','Rain');
  const intensity=rate<2.5?say('小','Light '):rate<10?say('中','Moderate '):say('大','Heavy ');
  const label=!rate?say('无降水','No precipitation'):rate<.05?say('微量降水','Trace precipitation'):intensity+kind;
  return label+'\n'+rateText(rate)+' mm/h';
}
function showLayerProbe(){
  const clouds=weather?.clouds,map=probeMap();
  if(!map||clouds.layer!==clouds.lastLayer||clouds.hideInfo||weather?.editor.events.picking||studio.blocked()||weather.sim.selectedId!==null){
    clearLayerProbe();return;
  }
  const {x,y}=probePointer;
  const text=probeText(map,clouds.layer,worldAt(camera,width,height,x,y));
  if(layerProbe.textContent!==text){layerProbe.textContent=text;probeWidth=0}
  if(layerProbe.hidden){layerProbe.hidden=false;probeWidth=0}
  const flip=y<80;
  layerProbe.toggleAttribute('data-up',flip);
  if(!probeWidth||probeViewport!==width){
    probeViewport=width;
    probeWidth=layerProbe.offsetWidth;
  }
  const margin=Math.min(width/2,probeWidth/2+5);
  const at='translate('+clamp(x,margin,width-margin)+'px,'+(flip?y+12:y-12)+'px) translate(-50%,'+(flip?'0':'-100%')+')';
  if(probeTransform!==at){probeTransform=at;layerProbe.style.transform=at}
}
canvas.addEventListener('pointerleave',clearLayerProbe);
canvas.addEventListener('pointerdown', event => {
  clearLayerProbe();
  if (event.button !== 0 || (event.pointerType === 'mouse' && event.ctrlKey)) return;
  const position = point(event);
  const touch=event.pointerType==='touch';
  const second=touch&&pendingTap&&event.timeStamp-pendingTap.at<295&&
    Math.hypot(position.x-pendingTap.x,position.y-pendingTap.y)<32;
  clearTouch();
  if (!pointers.size) {
    velocity={x:0,y:0,at:event.timeStamp,touch:event.pointerType!=='mouse'};
    tapCandidate = { id: event.pointerId, ...position, slop: event.pointerType === 'mouse' ? 5 : 8 };
    if(touch){
      tapCandidate.second=second;
      tapCandidate.dismiss=dismissPointer===event.pointerId;
      if(!second&&!tapCandidate.dismiss&&!weather?.editor.events.picking)holdTimer=setTimeout(()=>{
        if(tapCandidate?.id!==event.pointerId || pointers.size!==1 || studio.blocked())return;
        tapCandidate.held=true;
        android?.feedback?.(true);
        if(probeMap()&&weather.sim.selectedId===null){
          probePointer=position;showLayerProbe();
        }else weather?.tap(position);
      },420);
    }
  } else {
    velocity=null;
    tapCandidate = null;
    weather?.pan();
    canvas.classList.add('dragging');
  }
  animation = null;
  pointers.set(event.pointerId, position);
  canvas.setPointerCapture(event.pointerId);
  beginGesture();
});
canvas.addEventListener('pointermove', event => {
  const position = point(event);
  if (!pointers.size) weather?.move(position);
  if(!pointers.size&&event.pointerType!=='touch'&&probeMap()){
    probePointer=position;showLayerProbe();
  }
  if (!pointers.has(event.pointerId)) return;
  if (tapCandidate?.id === event.pointerId) {
    if(tapCandidate.held){
      if(probePointer){probePointer=position;showLayerProbe()}
      return;
    }
    if (Math.hypot(position.x - tapCandidate.x, position.y - tapCandidate.y) <= tapCandidate.slop) return;
    clearTouch();
    tapCandidate = null;
    weather?.pan();
    canvas.classList.add('dragging');
    beginGesture(); // Anchor the drag to the current view, even when following a storm.
  }
  if(velocity)dragVelocity(velocity,pointers.get(event.pointerId),position,event.timeStamp);
  pointers.set(event.pointerId, position);
  const [a, b] = [...pointers.values()];
  const center = b ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } : a;
  if (b && gesture.distance > 0) camera.scale = clamp(gesture.scale * Math.hypot(a.x - b.x, a.y - b.y) / gesture.distance, homeScale, homeScale * 48);
  camera.x = gesture.anchor.x - (center.x - width / 2) / camera.scale;
  camera.y = gesture.anchor.y - (center.y - height / 2) / camera.scale;
  constrainCamera(); requestDraw();
});
function endGesture(event) {
  if (!pointers.delete(event.pointerId)) return;
  clearTimeout(holdTimer);
  const tap = tapCandidate;
  tapCandidate = null;
  if (!pointers.size) canvas.classList.remove('dragging');
  beginGesture();
  if (event.type === 'pointerup' && tap?.id === event.pointerId) {
    const p = point(event);
    if (!tap.held && !tap.dismiss && Math.hypot(p.x - tap.x, p.y - tap.y) <= tap.slop) {
      if(event.pointerType!=='touch'||weather?.editor.events.picking)weather?.tap(p);
      else if(tap.second)changeZoom(2,p.x,p.y,true);
      else weather?.tap(p,position=>{
        // Only a hold may create on touch. A second tap zooms, and
        // an isolated tap leaves no delayed action behind.
        if(!weather.atlas.collapse(false))pendingTap={...position,at:event.timeStamp};
      });
    }
  }else if(event.type==='pointerup'&&!pointers.size&&velocity&&!reducedMotion.matches){
    const coast=coastTarget(velocity,event.timeStamp,camera,Math.min(width,height));
    if(coast){
      animation={...coast,from:{...camera},started:performance.now()};
      requestDraw();
    }
  }
  if(tap?.held)clearLayerProbe();
  velocity=null;
}
for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) canvas.addEventListener(name, endGesture);
canvas.addEventListener('wheel', event => {
  event.preventDefault();
  const position = point(event);
  const pixels = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? height : 1);
  changeZoom(Math.exp(-clamp(pixels, -160, 160) * .002), position.x, position.y);
}, { passive: false });
canvas.addEventListener('contextmenu', event => event.preventDefault());
canvas.addEventListener('keydown', event => {
  const deltas = { ArrowLeft: [-60, 0], ArrowRight: [60, 0], ArrowUp: [0, -60], ArrowDown: [0, 60] };
  if (event.key in deltas) {
    event.preventDefault(); cancelGesture(); animation = null;
    weather?.pan();
    camera.x += deltas[event.key][0] / camera.scale;
    camera.y += deltas[event.key][1] / camera.scale;
    constrainCamera(); requestDraw();
  } else if (event.key === '+' || event.key === '=') { event.preventDefault(); changeZoom(1.5, mapMidX(), height / 2, true); }
  else if (event.key === '-') { event.preventDefault(); changeZoom(1 / 1.5, mapMidX(), height / 2, true); }
  else if (event.key === 'Home') { event.preventDefault(); resetView(); }
  else if (event.key === 'Enter') { event.preventDefault(); weather?.tap({ x: mapMidX(), y: height / 2 }); }
});
function resetView() {
  weather?.pan();
  const fit=fitRegion(width,height,REGION);
  fit.x-=inset/Math.max(fit.scale,homeScale);
  animateTo(fit);
}
zoomIn.addEventListener('click', () => changeZoom(1.5, mapMidX(), height / 2, true));
zoomOut.addEventListener('click', () => changeZoom(1 / 1.5, mapMidX(), height / 2, true));
document.querySelector('#reset').addEventListener('click', resetView);

async function loadLand() {
  retry.hidden = true; status.hidden = false; status.textContent = t('正在加载海岸线…');
  try {
    const response = await fetch('./data/ne_50m_land.geojson');
    if (!response.ok) throw new Error(`Map data: HTTP ${response.status}`);
    const data = await response.json();
    const path = new Path2D();
    const coast = new Path2D();
    const features = data.type === 'FeatureCollection' ? data.features : [{ geometry: data }];
    for (const { geometry } of features) {
      const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.type === 'MultiPolygon' ? geometry.coordinates : [];
      for (const polygon of polygons) for (const ring of polygon) {
        traceLandRing(path, coast, ring);
      }
    }
    const elevation = await Terrain.load();
    terrain.relief = reliefAtlas(elevation);
    const landIndex = new LandIndex(data);
    landPath = path; coastPath = coast; loaded = true; status.hidden = true;
    if (!weather) weather = new WeatherSandbox({
      canvas, studio, workspace, screenPoint, invalidate: requestDraw, labels,
      fly(lon,lat,span,city) {
        cityFocus=city||null;cityKey='';paintedKey='';
        const p = project(lon,lat);
        p.x += Math.round((camera.x-p.x)/(Math.PI*2))*Math.PI*2;
        const offset=workspace.centerOffset();
        const scale=Math.min(width-2*offset,height)*180/(span*Math.PI);
        animateTo({...p,x:p.x-offset/scale,scale});
      },
      elevation: (lon, lat) => elevation.elevation(lon, lat),
      locate: p => { const w = worldAt(camera, width, height, p.x, p.y); return unproject(w.x, w.y); },
      isLand: (lon, lat) => landIndex.contains(lon, lat),
      makeLandMask: (w, h, bounds) => {
        const raster = document.createElement('canvas'); raster.width = w; raster.height = h;
        const ctx = raster.getContext('2d', { willReadFrequently: true });
        const a = project(bounds.west, bounds.north), b = project(bounds.east, bounds.south);
        ctx.setTransform(w / (b.x - a.x), 0, 0, h / (b.y - a.y), -a.x * w / (b.x - a.x), -a.y * h / (b.y - a.y));
        ctx.fillStyle = '#fff'; ctx.fill(landPath, 'evenodd');
        ctx.translate(Math.PI * 2, 0); ctx.fill(landPath, 'evenodd');
        const rgba = ctx.getImageData(0, 0, w, h).data;
        return Uint8Array.from({ length: w * h }, (_, i) => rgba[i * 4 + 3] > 127 ? 1 : 0);
      },
      follow: (lon, lat, dt) => {
        animation = null;
        const p = project(lon, lat), amount = 1 - Math.exp(-dt / .22);
        p.x-=workspace.centerOffset()/camera.scale;
        p.x += Math.round((camera.x - p.x) / (Math.PI * 2)) * Math.PI * 2;
        camera.x += (p.x - camera.x) * amount; camera.y += (p.y - camera.y) * amount;
        constrainCamera();
      }
    });
    mapHandoff=studio.attachStudio(weather,landPath,coastPath,{
      camera:()=>camera,
      read:()=>({x:camera.x,y:camera.y,zoom:camera.scale/homeScale}),
      apply(view){
        animation=null;cancelGesture();
        camera={x:view.x,y:view.y,scale:homeScale*view.zoom};
        constrainCamera();paintedKey='';
        requestDraw();
      }
    });
    canvas.dataset.ready = 'true';
    if(document.hidden)connectMap();
    else requestDraw();
    if (!android && 'serviceWorker' in navigator && !window.webkit?.messageHandlers?.circling)
      navigator.serviceWorker.register('./sw.js').catch(error => console.warn('Offline setup:',error));
  } catch (error) {
    console.error(error);
    status.textContent = t('地图加载失败，请重试');
    retry.hidden = false;
    document.querySelector('#launch-retry').hidden=false;
  }
}
initLanguage(() => {
  paintedKey = '';
  if (!loaded) status.textContent = t(retry.hidden ? '正在加载海岸线…' : '地图加载失败，请重试');
  weather?.refreshLanguage();
  workspace.localize();
  requestDraw();
});
retry.addEventListener('click', loadLand);
connectDevice(()=>weather,studio.openHome,cancelGesture);
const viewportObserver = new ResizeObserver(resize);
viewportObserver.observe(canvas);
viewportObserver.observe(document.getElementById('navigator'));
window.addEventListener('resize', resize);
resize();
loadLand();
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { cancelAnimationFrame(frame); frame = 0; animation=null;cancelGesture();connectMap(); }
  else requestDraw();
});
