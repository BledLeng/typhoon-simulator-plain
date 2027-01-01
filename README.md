# Circling

**[Downloads](#downloads) · [Run locally](#run-and-build) · [Make a plugin](#make-a-plugin) · [简体中文](README.zh-CN.md)**

A typhoon moves west across the Philippine Sea. Where did it take the most heat from the ocean? Pause the clock, switch from **Satellite** to **Cold wake**, and look behind the eye.

[![01W over the Philippine Sea in Circling, with its track, wind radii and intensity bar](docs/views/en-track.jpg)](docs/views/en-track.jpg)

Circling runs a global cyclone simulation on your device. Start with a random world or create a disturbance and steer it yourself. **All storms and satellite images here are simulated. This is not a forecast or live weather feed.**

**[Circling 1.0.23](https://github.com/BledLeng/typhoon-simulator-plain/releases/tag/v1.0.23)** · [50 forecast tracks, offline city search and new plugin tools](docs/1.0.23.md#english)

Will the cyclone recurve or cross the coast? Install **Forecast analysis**, pin a track and resume the simulation. You can compare the outlook with the path the storm actually takes in your run.

## Downloads

| Platform | Get it | What to expect |
| --- | --- | --- |
| Web | [Offline kit](https://github.com/BledLeng/typhoon-simulator-plain/releases/latest/download/Circling-Web.zip) | Extract the ZIP and [run locally](#run-and-build) with Python 3.8+. Launchers for macOS and Windows are included. |
| macOS 14+ | [Universal ZIP](https://github.com/BledLeng/typhoon-simulator-plain/releases/latest/download/Circling-macOS-Universal.zip) | Apple silicon and Intel. Unzip and open Circling.app. Local SwiftUI/WebKit host, ad hoc signed, not notarized. If blocked, use the offline kit or build from source. |
| Android 11+ | [ARM64 APK](https://github.com/BledLeng/typhoon-simulator-plain/releases/latest/download/Circling-Android-arm64.apk) | Test build, locally signed. Bundled Chromium runs offline, independent of Android System WebView. Engine updates ship with the APK. |

[Release notes and checksums](https://github.com/BledLeng/typhoon-simulator-plain/releases/latest) · [Source license](LICENSE) · [Data credits](dist/data/README.md)

## Optional plugins

A fresh installation has no plugins. Download the `.tmod` files you want, choose **Add plugin** on the globe screen, then select the files. The observation button opens a single viewer directly or shows a menu if several are enabled.

| Download | Try it on a storm |
| --- | --- |
| [Forecast analysis](https://github.com/BledLeng/typhoon-simulator-plain/releases/latest/download/official-forecast.tmod) | Compare 50 tracks up to 120 hours ahead, pin a member or sample passage probability. |
| [Satellite Studio](https://github.com/BledLeng/typhoon-simulator-plain/releases/latest/download/official-satellite.tmod) | Replay cloud water, OTT, RBTOP or convection. Use **Share** to export a frame or animation. |
| [Warm core analysis](https://github.com/BledLeng/typhoon-simulator-plain/releases/latest/download/official-warm-core.tmod) | Compare synthetic ATMS and AMSU-A scans at the same time. |
| [2.5D view](https://github.com/BledLeng/typhoon-simulator-plain/releases/latest/download/official-incline.tmod) | Orbit around the modeled clouds as they evolve. |

[![The 50-member ensemble for 01W, with individual wind histories and pressure estimates](docs/views/en-forecast.jpg)](docs/views/en-forecast.jpg)

**Passage** counts members whose simulated center comes within 120 km of a point by the selected time. It does not estimate the probability of damaging winds.

## You decide when to issue an advisory

Open **Settings → Split view** to keep the storm list and layers beside the map. Drag the divider to resize it. The layout remembers your choice across launches; on narrow screens the list becomes a horizontal strip.

[![The storm list and the layer selector in split view](docs/views/en-split.jpg)](docs/views/en-split.jpg)

Turn on **Weather agency** and optionally **Pause on detection**. Select a system, choose **Grade**, then issue an advisory. The first grade with a threshold of at least 34 kt assigns the next available name for that basin. Previewing a grade does not use up a name. Choose **Review** to update the grade. Advisories stay with your save and do not change the simulated wind or pressure.

[![A storm being regraded in Weather agency mode](docs/views/en-agency.jpg)](docs/views/en-agency.jpg)

## Look inside a storm

With the plugins installed, select a storm and open **Observations → Warm core analysis**. Switch between ATMS and AMSU-A at the same time step. A larger footprint can average the eye together with the surrounding eyewall. **Quality** measures how well the simulated scan resolves the core, not how strong the cyclone is.

Open **2.5D view** to play the storm's recorded frames. Orbit and zoom while playback continues. The relief comes from modeled cloud columns, not a measured three-dimensional volume. [How to read the plots](docs/1.0.18.md).

In the rankings, **ACE** tracks accumulated cyclone energy. Tropical and subtropical systems contribute at 00, 06, 12 and 18 model hours if their one-minute winds reach 34 kt. The basin at each sample gets the credit; giving a storm a new grade does not alter its wind. Older saves start counting when resumed.

## One storm, four questions

These four views show `01W` at **19:00 on day one**. The simulation used seed 117 to fix initial conditions, not the track. Compare the cloud bands with the rain and the patch of cooler water left behind.

| What wraps around the eye? | Where are the cold cloud tops? |
| :--- | :--- |
| [![Cloud water without map labels](docs/views/en-bands.jpg)](docs/views/en-bands.jpg) | [![OTT enhanced simulated infrared](docs/views/en-ir-ott.jpg)](docs/views/en-ir-ott.jpg) |
| **Cloud water.** Press H or tap the eye to see the bands without labels or wind rings. | **Infrared · OTT.** The colors map simulated brightness temperature, not surface wind speed. |
| [![Precipitation at the same time](docs/views/en-precipitation.jpg)](docs/views/en-precipitation.jpg) | [![Ocean cooling in the storm's wake](docs/views/en-cooling.jpg)](docs/views/en-cooling.jpg) |
| **Precipitation.** Hover, or hold and drag on touchscreens, to sample water-equivalent mm/h. | **Cold wake.** Look southeast of the center for the cooling left along the track. |

**Try a second run.** Save before intervening, then steer the storm across its own wake. Restore the save and let it travel freely. Compare the two pressure and wind histories at the same model time.

## Running a world

[![Circling globe, saves and plugin controls](docs/views/en-home.jpg)](docs/views/en-home.jpg)

- **Enter the map.** Select the globe. Change the language or open credits from Settings. Return with the back arrow; the globe shows clouds from your current world.
- **Create.** In Satellite, click open water with a mouse or press and hold on a touchscreen. Pick a disturbance, set the radius, then expand **Creation options** and confirm. Choose a random initial circulation radius (70–800 km), or set one from 70 to 2,600 km. Pinch, double-tap or use the mouse wheel to zoom.
- **Watch or steer.** Selecting a storm only opens its bar. Expand the name for details. Choose the steering action or press **Shift** to change heading; **Esc** releases it. The environment still controls speed.
- **Time.** Select the time to pause or resume. Select the date to reveal the slider and schedule a stop. It does not rewind the simulation. Select × to cancel. The speed menu sets a target between 1 and 24 simulated hours per second; the measured rate is shown separately.
- **Save and revisit.** Return to **Home → Saves**, open the **Saves** heading and choose **Save as a new run**. Loading restores a paused world. Search by name or ID across the current run and saved worlds to inspect a track without resuming it. Search covers game history, not a historical storm database.
- **Storage.** Browser saves belong to the current site and port. The Mac and Android apps keep separate local profiles. The standalone Chromium Android build does not migrate saves from WPE or System WebView. Clearing site or app data can erase saves.

## Make a plugin

A `.tmod` is UTF-8 JSON. Version 1 configures a viewer. Version 2 adds [dashboards with formulas and CSV export](examples/intensity-lab.tmod) and [map overlays](examples/pacific-watch.tmod). Plugins do not run scripts or fetch data. See the [format guide](PLUGINS.md) or try this two-channel infrared preset.

[Download wide-ir.tmod](https://github.com/BledLeng/typhoon-simulator-plain/raw/refs/tags/v1.0.23/examples/wide-ir.tmod) · [View the file](examples/wide-ir.tmod) · [Official manifest](plugins/official-satellite.tmod)

```json
{
  "format": "circling.tmod",
  "version": 1,
  "id": "example.wide-ir",
  "name": "广角双红外",
  "nameEn": "Wide infrared",
  "engine": "satellite",
  "products": ["ir-ott", "ir-rbtop"],
  "fps": 6,
  "extent": 1.25
}
```

1. Download the file or save this block as `wide-ir.tmod`, not `wide-ir.tmod.txt`. Use a plain text editor. Change the ID before making your own copy.
2. Choose **Home → Add plugin** and select the file. Choose the globe, then a storm. Open **Observations** and choose **Wide infrared** if a menu appears.
3. Toggle **IR · OTT** and **IR · RB**. Scrub the lifetime slider or play at **6 fps**. Open **Share**, choose PNG or APNG, then expand **Save options** and confirm. APNG requires multiple frames.

[![Wide infrared running on 01W with the RB palette and 6 fps selected](docs/views/en-plugin.jpg)](docs/views/en-plugin.jpg)

| Key | Accepted values |
| --- | --- |
| `format`, `version`, `engine` | Use `"circling.tmod"`, `1` and `"satellite"` for this example. Unknown keys are rejected. |
| `id` | 3–63 characters. Start with a lowercase ASCII letter, then use lowercase letters, digits, dots or hyphens. `circling.` is reserved. |
| `name`, `nameEn` | Nonempty display names up to 50 characters. English falls back to `name` if `nameEn` is omitted. |
| `products` | One or more unique entries: `cloud`, `ir-ott`, `ir-rbtop`, `convection`. Array order sets button order. The current layer is selected if available; otherwise the first entry is used. |
| `fps` | Initial playback rate: `1, 2, 4, 6, 8, 12, 15, 24, 30`. This does not speed up the simulation. |
| `extent` | Number from `0.7` to `1.6`. `1` is the standard view. A larger number covers more area. |

For a [warm core preset](examples/warm-core.tmod), use `"engine": "warm-core"` and one or both of `"atms"` and `"amsu"` in `products`. Omit `fps` and `extent`. [2.5D view](plugins/official-incline.tmod) uses `"engine": "incline"` with `["relief"]`.

Limit: **64 KiB per file**, **32 plugins** in total. Reimport v2 plugins with the same ID and a higher `revision` to upgrade. For v1, remove the old copy first. You can disable or export plugins under **Manage plugins**. [Validation rules](dist/mods.js).

## What the images measure

The model uses a 365-day calendar and interpolates monthly temperature and wind normals by location and season. Inflow, terrain, ocean mixing and wind shear influence each storm. The circulation advances in steps of at most five model minutes. A worker advances the cloud field at half-hour intervals and the renderer interpolates between states. In winter, look for the difference between falling snow in **Precipitation** and accumulated snow and permanent ice in **Snow cover & ice**.

The satellite viewer pauses the world and works from recorded fields. It aligns storm centers and interpolates samples before coloring the frames. Editing **Advisory values** changes the exported caption only. After dissipation, the full retained sequence is cached for up to 10 real minutes, subject to a 96 MiB shared budget. Older tracks may have fewer frames or none.

The ocean, clouds and synthetic infrared are approximations. There is no live assimilation or three-dimensional atmospheric analysis. See [model inputs](dist/data/README.md), [inflow](dist/inflow.js), [ocean](dist/ocean.js), [cloud archive](dist/cloud-archive.js) and [satellite rendering](dist/plates.js).

## Run and build

Extract the web kit or clone this repository. With Python 3.8+, double-click `Start-macOS.command` or `Start-Windows.cmd`, or run:

```sh
python3 tools/serve.py --port 8786
```

The launcher opens a loopback address and serves only `dist/`. Keep the terminal open. For a static host, publish the contents of `dist/` with WebAssembly MIME support. The bundled WASM is ready to use.

- **Mac:** `zsh macOS/build.sh --test` with the Xcode toolchain. Output: `macOS/build/Circling.app`.
- **Android:** [JDK, Gradle and SDK setup](android/README.md), then `bash android/build.sh`.
- **Verify:** `node --test tests/*.test.mjs` with modern Node.js. With Chrome, Playwright and the server running, `node tools/readme-captures.mjs` regenerates this walkthrough and checks the sample plugin's PNG export.

Circling is available under [GNU AGPL v3 only](LICENSE). Third-party [data](dist/credits.html) and [Android components](android/notices/) retain their respective licenses.
