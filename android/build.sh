#!/bin/bash
# Android ARM64. Pinned Chromium provider, not the OS WebView.
set -euo pipefail
cd "$(dirname "$0")"
tools="${BANANA_ANDROID_TOOLS:-$HOME/.cache/banana-android-toolchain}"
sdk="${ANDROID_HOME:-$HOME/Library/Android/sdk}"
bt="${BUILD_TOOLS:-$sdk/build-tools/36.0.0}"
export ANDROID_HOME="$sdk"
export JAVA_HOME="${JAVA_HOME:-$tools/jdk-17.0.20.1+1/Contents/Home}"
export PATH="$JAVA_HOME/bin:$PATH"
key="${CIRCLING_DEBUG_KEY:-$HOME/.android/debug.keystore}"
if [[ ! -e "$key" ]]; then
  mkdir -p "$(dirname "$key")"
  keytool -genkeypair -keystore "$key" -alias androiddebugkey -storepass android -keypass android -dname "CN=Android Debug" -keyalg RSA -validity 10000
fi
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
aar="${CIRCLING_CHROMIUM_AAR:-$HOME/.cache/circling/openwebview-0.1.59.aar}"
digest=27ff4e250d5b36a59b1474199b3f39065990ebdf31a755e7fdcaf80ed1bdf7fa
if [[ ! -f "$aar" ]]; then
  mkdir -p "$(dirname "$aar")"
  curl -fsSL --retry 2 https://repo.maven.apache.org/maven2/io/github/openwebview/openwebview/0.1.59/openwebview-0.1.59.aar -o "$work/core.aar"
  [[ "$(shasum -a 256 "$work/core.aar" | cut -d' ' -f1)" == "$digest" ]]
  mv "$work/core.aar" "$aar"
fi
[[ "$(shasum -a 256 "$aar" | cut -d' ' -f1)" == "$digest" ]] || { echo 'Chromium checksum failed' >&2; exit 1; }
local_gradle=("$HOME"/.gradle/wrapper/dists/gradle-9.8.2-bin/*/gradle-9.8.2/bin/gradle)
gradle="${GRADLE:-${local_gradle[0]}}"
if [[ ! -x "$gradle" ]]; then gradle=gradle; fi
"$gradle" --console plain -PchromiumAar="$aar" assembleRelease -x lintVitalRelease "$@"
release=build/outputs/apk/release
unsigned=("$release"/*-unsigned.apk)
"$bt/zipalign" -c 4 "${unsigned[0]}"
mkdir -p dist
apk=dist/Circling-1.0.17.apk
"$bt/apksigner" sign --ks "$key" --ks-key-alias androiddebugkey --ks-pass pass:android --key-pass pass:android --out "$apk" "${unsigned[0]}"
"$bt/apksigner" verify --verbose "$apk"
"$bt/zipalign" -c 4 "$apk"
ls -lh "$apk"
