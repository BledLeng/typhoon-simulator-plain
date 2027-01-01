// Only this distribution's immutable paths are eligible. Check the live
// server first so edits on the local development port are visible on reload.
const cacheName = 'circling-atlas-64';
const paths = new Set([
  "forecast.js","forecast-worker.js","forecast-analysis.js","forecast-chart.js","forecast-members.js","forecast.css",
  "game-menu.js", "game-menu.css", "relief-history.js",
  "ace.js", "ace-view.js", "basin-labels.js",
  "preferences.js", "workspace.js", "workspace.css", "agency.js", "desk.js",
  "app.js", "device.js", "touch.css", "instruments.css",
  "corners.js", "uikit-g2.js",
  "surface-normals.generated.js", "polar-ice.generated.js", "sea-ice.js", "weather-scales.js",
  "wind-field.js", "wind-view.js", "event-composer.js", "events.css",
  "interaction.js","control-tracking.js","interaction.css","motion.js","motion.css","plate-viewer.js",
  "observatory.js", "column-reader.js", "warm-core.js", "sounder-chart.js",
  "incline.js", "slant-render.js", "thunder.js", "thunder.wav",
  "studio.js", "coffee.js", "studio.css", "orbit.js", "orbit.webp", "earth.webp",
  "observation-time.js", "infrared-archive.js", "thermal-view.js",
  "field-checkpoint.js", "saves.js", "save-store.js",
  "cloud-archive.js", "mods.js", "mod-program.js", "mod-view.js", "mod-view.css", "plates.js", "loop-png.js", "plate-observer.generated.js",
  "app.webmanifest",
  "atlas.js", "cities.js", "places.generated.js",
  "storm-history.js",
  "basin-climate.js",
  "calendar.js",
  "cold-surge.js", "snow.js",
  "circulation.js",
  "cloud-clock.js",
  "cloud-compositor.js",
  "cloud-detail.js",
  "cloud-field.js","cloud-steps.js","cloud-motion.js",
  "cloud-overturning.js",
  "cloud-sampling.js", "cloud-parcels.js", "marine-cells.js", "satellite-view.js", "bitmap-alpha.js",
  "cloud-kernel.js",
  "cloud-kernel.wasm",
  "cloud-parallel.wasm", "cloud-team.js", "cloud-stripe.js", "nest-job.js",
  "cloud-presentation.js",
  "cloud-products.js",
  "cloud-renderer.js",
  "cloud-shadow.js",
  "cloud-thermodynamics.js",
  "cloud-worker.js",
  "credits.html",
  "cyclone-grades.js",
  "cyclone-phase.js",
  "data/elevation.i16",
  "data/elevation.json",
  "data/ne_50m_land.geojson",
  "data/taiwan-elevation.i16",
  "data/taiwan-elevation.json",
  "data/terrain-attribution.md",
  "day-night.js",
  "environment-config.js",
  "environment-editor.js",
  "eye-low-cloud.js","inner-columns.js",
  "eye-morphology.js",
  "eye.generated.js",
  "geography.js",
  "i18n.js",
  "icon-192.png", "favicon.svg",
  "icon-512.png",
  "index.html",
  "inflow.js",
  "intensity.js",
  "land-index.js",
  "map-cartography.js",
  "map-math.js",
  "map-texture.js",
  "marine.generated.js",
  "mark.svg",
  "messages-en.js",
  "moist-kernel-v2.js",
  "moisture-envelope.js",
  "monthly-normals.generated.js",
  "noise-grid.js",
  "ocean.js",
  "ott-chart.js",
  "popup-menu.js",
  "pressure-field.js",
  "precipitation.js",
  "precipitation-renderer.js",
  "pressure.generated.js",
  "pressure.js",
  "relief.js",
  "satellite-scales.js",
  "simulation.js",
  "steering.js",
  "storm-identifiers.js",
  "storm-names.js",
  "styles.css",
  "surface-flux.js",
  "terrain-interaction.js",
  "terrain-raster.js",
  "terrain.js",
  "upper-cloud.js",
  "weather-options.js",
  "weather.js",
  "wind-contour.js",
  "wind-profile.js",
  "wind-rings.js",
  "worker-queue.js",
  "world-cloud-observer.js",
  "world-cloud-reference.js"
].map(path => new URL(path,self.registration.scope).href));
const home = new URL('index.html',self.registration.scope).href;
self.addEventListener('install',e=>{
  e.waitUntil(caches.open(cacheName).then(cache=>cache.addAll([...paths])));
});
self.addEventListener('activate', e=>e.waitUntil((async()=>{
  const revision=Number(cacheName.split('-').at(-1));
  await Promise.all((await caches.keys()).filter(key=>{
    const match=/^circling-atlas-(\d+)$/.exec(key);
    return key==='circling-atlas-21b' || (match && Number(match[1])<revision);
  }).map(key=>caches.delete(key)));
  await self.clients.claim();
})()));
self.addEventListener('fetch',e=>{
  const url = new URL(e.request.url);
  url.search = ''; url.hash = '';
  const key = url.href===self.registration.scope ? home : url.href;
  if (e.request.method!=='GET' || !paths.has(key)) return;
  e.respondWith((async()=>{
    try {
      return await fetch(e.request);
    } catch (error) {
      const fallback = await (await caches.open(cacheName)).match(key);
      if (!fallback) throw error;
      return fallback;
    }
  })());
});
