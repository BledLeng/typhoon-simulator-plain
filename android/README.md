# Circling for Android

Android 11+ / arm64-v8a. Circling 1.0.23 embeds Chromium 144.0.7559.250
via [OpenWebView 0.1.59](https://central.sonatype.com/artifact/io.github.openwebview/openwebview/0.1.59).
The map and credits use the bundled engine, with no System WebView fallback.
The engine is updated with the APK, not through the system provider.

The simulation, WebAssembly and workers come from the local dist/ tree.
LocalWeb serves them from APK assets at a private HTTPS origin via request
interception. There is no HTTP server or INTERNET permission. The engine
uses its own profile (`circling_chromium`); this version neither migrates nor
deletes the old System WebView and WPE profiles. Saves from those profiles
are not automatically visible. A high refresh request is a preference,
not a guaranteed frame rate.

- Tap the globe to enter the map. Tap a storm to inspect it, or tap empty
  space to dismiss a panel. On satellite imagery, touch and hold empty
  space, choose a system and radius, then expand Creation options to confirm.
  Tap the time to pause or resume, or the date to schedule a pause.
  Map tools are on the right. The swirl on Home opens language and credits.
  The globe shows the current cloud field even when returning from infrared.
  The keyboard overlays the map and limits the search results, not the viewport.
  Drag to pan, pinch or double-tap to zoom. Hold on rain/snow layers
  to sample the current field and slide the probe.
- Drag the sheet title down to dismiss, or press Back. Back from the map
  opens Home. Paused simulations remain paused through rotation.
- Saves and plugin preferences live in app-private web storage. Import
  `.tmod` using the Android picker. Exports use Create Document; the
  bridge streams PNG/APNG and plugin data in bounded chunks.
- Application ID: `com.bledleng.circling.atlas`. Independent of the
  legacy `com.banana.typhoon` package.

## Build and verify

From the project root, use Node, JDK 17, Gradle 9.8.2, Android Gradle Plugin
9.3.2, SDK platform 37 and Android build tools (36.0.0 for signing).
The build downloads the pinned AAR from Maven Central and verifies its
SHA-256. Set `CIRCLING_CHROMIUM_AAR` to a local copy of openwebview-0.1.59.aar
and pass `--offline` to build with pre-cached Gradle dependencies.

```sh
bash android/build.sh
node tools/android-smoke.mjs android/dist/Circling-1.0.23.apk
```

Set `JAVA_HOME`, `ANDROID_HOME`, and optionally `BUILD_TOOLS` or `GRADLE`
when using other paths. The local build uses the
Android debug keystore; it isn't a store-signed release. The smoke test
requires Playwright, Chrome and unzip. It loads files directly from
the APK and simulates the Java export callback and insets. Check the
actual file picker, device Back and graphics driver on Android separately.
