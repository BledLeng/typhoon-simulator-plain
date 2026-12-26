# Circling · Tropical Cyclone Simulator

**[Play online](https://bledleng.github.io/typhoon-simulator-plain/)** · [Web and Mac](#web-and-mac) · [简体中文](README.zh-CN.md)

Start a new world or [jump into the western Pacific](https://bledleng.github.io/typhoon-simulator-plain/?lang=en&case=pacific). Find **01W**, select the storm and open **Satellite Studio** to compare its cloud bands and infrared signature. Circling simulates weather locally. These are **simulated images, not observations or forecasts**.

### Web and Mac

[Download the web build](https://github.com/BledLeng/typhoon-simulator-plain/releases/latest/download/Circling-Web.zip) · [Download the universal Mac app](https://github.com/BledLeng/typhoon-simulator-plain/releases/latest/download/Circling-macOS-Universal.zip)

- **Web:** Play directly in a browser. Once the offline cache finishes installing, you can reload without a network connection. A reload starts a new run.
- **Mac:** Unzip the download and move `Circling.app` to Applications. Requires macOS 14+ on Apple silicon or Intel. The SwiftUI app runs the same bundled simulator in WebKit, without Python or a separate server to start. The build is ad-hoc signed, **not notarized**. If macOS blocks it, use the web edition or build locally with Xcode: `zsh macOS/build.sh --test`. The app is in `macOS/build/`.
- **Controls:** Use ⌘K to search, ⌘P to pause, ⌘L to select a layer and ⌘0 for the world view on Mac. Press **H** on either platform to hide map labels, tracks and rings for a clean capture.

### Precipitation

Select **Precipitation** in the toolbar or layer menu. Hover for the local water-equivalent rate (mm/h). Light blues mark light rain, violet through yellow indicate increasing rates, cyan indicates snow, and grey-white marks clouds. The layer estimates precipitation from the model's liquid-water loss, with an effective air column based on convection. Temperature determines the rain/snow mix. This is not a radar feed. New random runs use 60–74% background humidity; local humidity varies and saved environments are preserved.

The clock shows the model date and season at the center of the map. Each year has 365 days. March–May is spring in the north and autumn in the south. Adjust **Start date** in the environment editor without changing elapsed simulation time.

**Cold air outbreaks** shows modeled cooling, not absolute temperature. Outbreaks form intermittently in the cold season and move toward the equator. A terrain-dependent travel cost delays and attenuates them behind ridges, with easier passage through gaps. See **Precipitation** for falling snow or **Snow cover & ice** for snow water equivalent (mm, not snow depth). Search for Greenland or Antarctica to see the approximate perennial ice sheets. Permanent ice is not counted as snowfall. Seasonal snow melts and is included in saves.

### Save a simulation

Choose **Home → Saves → Save this run**. Name the save or use the simulation time. Each save gets a new slot. **Load** restores the storms, atmosphere, ocean, camera, simulation rate and recorded satellite history, then waits for you to resume. Loading over a running world and deleting a save both require confirmation.

Web saves are stored in the browser for that site, including the port. Clearing site data removes them. The Mac app keeps its own local saves in Application Support. Neither version uploads saves.

### Find a past storm

Open **Search → This run** for ended cyclones or **Saves** for storms in local saves. Search by name, ID or save name. Select a storm, then pick a point on its track or move the time slider. **Generate satellite image** opens Satellite Studio at that observation. This reads the archive without loading the saved world. The header shows the lifetime peak wind and minimum pressure; the readings under the track belong to the selected observation.

These are simulated storms, not real historical analyses. With the satellite plugin enabled, completed storms retain up to eight sampled observations, prioritizing the strongest retained one. The 48 MiB history budget is separate from active storms. Older records can become track-only. Legacy saves cannot recover observations or paths that were never retained.

[![Saved storm track and observation picker](docs/screenshots/track.jpg)](docs/screenshots/track.jpg)

### Satellite Studio

Opening the studio pauses the simulation. Pick a frame from the storm's recorded history, compare **cloud water, OTT, RBTOP or convection**, then save a PNG or export an animated PNG at your choice of frame rate. The wind and pressure fields label the export; editing them does not change the storm. Closing the studio restores the previous pause state.

The preview and APNG share a fixed scale and an evenly spaced timeline of up to 320 frames. OTT and RBTOP use the same simulated brightness temperatures and palettes as the live map. Older saves without these readings reconstruct their historical frames from stored weather fields. Playback stops at the final frame.

New GPU recordings retain the scene lighting, cloud height and fine storm grids used by the map. A clip with missing optical samples stays on the legacy renderer throughout, avoiding a change of appearance mid-loop. Select the preview to inspect the original 1800 × 1450 frame. Pinch, double-click or use + / − to zoom, drag to pan, press 0 to fit and Esc to return. On macOS, the Simulation menu follows the open viewer; ⇧⌘S opens the system save panel from the studio.

[![Satellite Studio with an OTT infrared frame and playback controls](docs/screenshots/satellite-studio.jpg)](docs/screenshots/satellite-studio.jpg)

Manage, export or remove plugins on the start screen. To reinstall the bundled plugin, use **Add plugin** and select [official-satellite.tmod](dist/official-satellite.tmod) from the Web ZIP. Version 1 plugins are configuration files, not executable scripts.

### Screenshots

[![Global day/night satellite view. The gold line marks the terminator.](docs/screenshots/day-night.png)](docs/screenshots/day-night.png)

| Cloud water and wind radii | RBTOP enhanced infrared |
| :--: | :--: |
| [![Simulated western Pacific cyclone](docs/screenshots/cyclone.png)](docs/screenshots/cyclone.png) | [![Simulated brightness temperatures at the same time and location](docs/screenshots/infrared.png)](docs/screenshots/infrared.png) |

The close-ups show the **same storm at the same simulation time and camera position**. Infrared colours encode simulated brightness temperature, not wind speed. Click any image for its full resolution.

**One storm over 28 simulated hours.** The camera stays fixed. Watch the centre move relative to the islands and the outer cloud bands change shape. The example starts with an already-organised vortex in the western Pacific; it does not show how quickly a weak disturbance would intensify.

[![Fixed-camera time lapse of a simulated western Pacific storm](docs/screenshots/storm-evolution.gif)](docs/screenshots/storm-evolution.gif)

[Open the demonstration gallery →](docs/gallery.md#english) Compare convection, pressure and the ocean wake at one instant; then try the storm inspector and trigger a wind shear pulse yourself.

### Run the web edition locally

Clone the repository or **extract the whole ZIP**. Install Python 3.8+ if needed.

| Platform | Launch |
| --- | --- |
| macOS | Double-click [Start-macOS.command](Start-macOS.command), or run `sh Start-macOS.command` in the repository folder. |
| Windows | Double-click [Start-Windows.cmd](Start-Windows.cmd). |
| Terminal | Run `python3 tools/serve.py` (on Windows, `py -3 tools/serve.py`). |

The launcher opens your default browser at [localhost:8786](http://127.0.0.1:8786/). If that port is in use it picks a free one and prints the address. It only listens on loopback. Press **Ctrl+C** to stop; pass `--no-browser` to skip opening a tab. For static hosting, serve the contents of `dist/` over HTTP(S), not `file://`.

### Language and controls

English is the default on first launch. Click **中文** to switch to Simplified Chinese or **English** to switch back; the app remembers your choice. Switching preserves the current simulation, clock and map view. Use `?lang=en` or `?lang=zh` to open a specific language.

- **Left-drag** to pan; click empty space to create a system. Scroll or pinch to zoom.
- **Click a storm** to inspect it. Press **Shift** to guide its direction; **Esc** releases it. The environment sets its speed.
- **Map layers** includes cloud water, convection, infrared and environmental fields. In **Day / night**, the gold terminator follows simulated UTC and the night side uses thermal infrared.
- **Environment** adjusts humidity, shear, ridge movement, season and weather events.

### Model and data

Storm IDs are basin-specific (e.g. 99W, 01W); the Mediterranean suffix M is a simulator extension. Tropical and subtropical systems receive regional names at 34 kt; these are original lists, not the official WMO naming lists. Random initial circulation radii span 70–800 km; manual radii span 70–2,600 km.

The model interpolates 1991–2020 NOAA ERSSTv5 and NCEP/NCAR monthly normals on a 5° grid. Background shear is the magnitude of the **difference of the monthly mean wind vectors** at 200 and 850 hPa, not the monthly mean instantaneous shear. Local coastlines, terrain and storm evolution are simplified.

### How a storm becomes a satellite image

**Eyes are not just open or closed.** In a moist, organising vortex a feeder band can wrap into a *banding eye* before there is a clean, round opening. Open the storm inspector to see the current structure. In mature storms the outer eyewall can take over as the inner one decays, merge with a surviving inner wall, or fade without either outcome. Merger is counted separately from classic replacement; none of these outcomes is guaranteed at a particular wind speed. These are parameterised processes, informed by [satellite eye-pattern examples](https://www.jma.go.jp/jma/jma-eng/jma-center/rsmc-hp-pub-eg/techrev/text13-1.pdf) and [observed secondary-eyewall outcomes](https://journals.ametsoc.org/view/journals/wefo/39/1/WAF-D-23-0047.1.xml).

1. **Carry moisture, not a cloud sprite.** The global atmosphere is a 640 × 512 Mercator mesh spanning 85°S to 85°N and wrapping at the date line. It carries water vapour, condensed water, temperature and a rain-cooled air field. Wind transports the existing cloud water; a correction limited to the donor cells’ range preserves edges without inventing negative water. Surface evaporation supplies vapour, condensation makes cloud and rain removes water. Up to three 160 × 160 meshes resolve active regions in more detail. They take boundary conditions from the global field and retain overlapping state as they move. [Global solver](dist/cloud-field.js) · [Nested meshes](dist/cloud-detail.js)
2. **Let the environment steer and intensify the vortex.** A weak disturbance follows the shallow flow; wind strength, warm-core structure and organisation set the weight of the deeper flow. Warm water alone does not guarantee rapid intensification: shear, humidity, ocean heat content and prior organisation affect the response time. Two same-hemisphere vortices within range can gradually turn each other. Their coupling builds over a model timescale of eight hours; close, sustained interaction can lead to absorption, while different steering currents can carry them apart. These are parameterisations, not a solved three-dimensional wind field. [Steering](dist/steering.js) · [Intensity](dist/intensity.js) · [Vortex interaction](dist/simulation.js)
3. **Keep track of what the storm leaves behind.** Wind-driven mixing cools ocean cells along the track. The wake stays on the map when the storm moves away; without further mixing, its temperature deficit falls to about 37% after 240 simulated hours. Mountains have a directional effect: the model keeps a terrain-disruption field with 16 angular sectors and 12 radial bands, so one side of a circulation can weaken more than the other. The dashed outer circulation is a size estimate, not a fourth wind-speed threshold. [Ocean](dist/ocean.js) · [Terrain](dist/terrain-interaction.js) · [Wind radii](dist/wind-rings.js)
4. **Observe the same state in different ways.** Cloud water shows condensate; convection highlights recent condensation activity, not all visible cloud. For infrared, the simulator estimates cloud-top temperature and emissivity, mixes surface and cloud radiance at 10.3 μm, then maps the result to brightness temperature. Thin clouds therefore let some surface warmth through. BW, BD and RBTOP change the colour scale, not the storm. The pressure layer instead combines background pressure with modelled lows and highs; it is not inferred from cloud colour. [Satellite products](dist/cloud-products.js) · [Colour scales](dist/satellite-scales.js) · [Pressure field](dist/pressure-field.js)

**Timing and limits.** Storm motion uses a 2½-minute tick; fractional steps align older saves with the model clock. The local server supplies cross-origin isolation. A compatible browser can use a team of up to four lanes for the atmosphere, non-overlapping storm grids and satellite sampling. Without shared memory, it computes the same equations in one worker. The cloud worker exchanges half-hour solutions; the display can present completed frames at 30 Hz for normal playback and up to 60 Hz for faster playback. Selecting 24 h/s requests 48 cloud updates per real second. If the device cannot sustain that, the clock slows rather than letting the wind track outrun the cloud field. The worker can use a WebAssembly moisture kernel or its JavaScript reference; cloud rendering separately has WebGL2 and CPU paths. Zooming in does not add measured data: the eye, terrain wake and infrared temperatures are model estimates, not observations. [Clock](dist/cloud-clock.js) · [Worker](dist/cloud-worker.js) · [Cloud presentation](dist/cloud-presentation.js)

**Thin clouds inside the eye.** A separate, shallow marine layer transports water vapour and condensate beneath the eye inversion. Exchange with the sea, condensation, evaporation and drizzle let irregular patches form, move and dissipate; dry eyes are not forced to fill. It shares the moving numerical mesh, not a screen-space stamp. Visible imagery composites it beneath the high cloud; infrared mixes its relatively warm radiance with the sea and the overlying cloud. Nighttime differences do not mean that half the satellite scan is missing. This is a reduced-order parameterisation, not a resolved three-dimensional boundary layer. [Implementation](dist/eye-low-cloud.js) · [NOAA eye-cloud observations](https://repository.library.noaa.gov/view/noaa/66302/noaa_66302_DS1.pdf)

Cloud-water shading now uses cloud-height estimates to cast short, soft shadows. The day/night view follows solar direction; ordinary cloud water retains a fixed presentation light. IR-OTT is also available alongside BW, BD and RBTOP. These products all observe the same simulated cloud field; changing layers never advances the physical clock.

### Development and license

- The readable application sources are in `dist/`. Run `node --test tests/*.test.mjs` with Node.js 22+; no test dependencies required.
- Regenerate the regional satellite shader with `node tools/build-plates.mjs`. With Chrome and Playwright installed and the local server running, run `node tools/atlas-smoke.cjs` and `node tools/studio-smoke.mjs` for offline, interaction and export checks.
- The public demo serves only `dist/` from the root of the `gh-pages` branch. To publish a tested update from `main`, a maintainer can run `git subtree push --prefix=dist origin gh-pages`.
- Rebuild the WebAssembly kernel with `sh tools/build-cloud-kernel.sh` using wasm32-capable Clang and wasm-ld (`CLANG` / `WASM_LD` may override their paths). This uses `native-web/cloud_kernel.c` and the included headers; the original equations and corresponding C/JS implementations are in `physics/` and `dist/`.
- To rebuild data: see [coastline processing](dist/data/README.md), [climate inputs](tools/build-climate.py), and the terrain scripts in `tools/` (optional dependency `sharp`).
- Original program: [GNU AGPL v3 only](LICENSE) (`AGPL-3.0-only`). Third-party data retain their upstream terms. See [data credits](dist/credits.html) and [terrain attribution](dist/data/terrain-attribution.md).
