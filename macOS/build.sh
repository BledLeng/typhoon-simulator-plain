#!/bin/zsh
set -euo pipefail
cd "${0:A:h}"
export MACOSX_DEPLOYMENT_TARGET=14.0
work=$(mktemp -d)
app="$work/Circling.app"
registry=/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister
cleanup() {
  # Launching the self-test can register a disposable app with Spotlight.
  if [[ -x "$registry" && -d "$app" && "$tested" == yes ]]; then
    "$registry" -u "$app" >/dev/null 2>&1 || true
  fi
  rm -rf "$work"
}
tested=no
trap cleanup EXIT
res="$app/Contents/Resources"
mkdir -p "$app/Contents/MacOS" "$res/Web" "$work/Circling.iconset"
for arch in arm64 x86_64; do
  xcrun swiftc -parse-as-library -O -target "${arch}-apple-macosx${MACOSX_DEPLOYMENT_TARGET}" \
    Circling.swift BundleServer.swift SaveStore.swift -o "$work/Circling-$arch"
done
xcrun lipo -create "$work/Circling-arm64" "$work/Circling-x86_64" -output "$app/Contents/MacOS/Circling"
cp Info.plist "$app/Contents/"
cp -R ../dist/*(.) ../dist/data "$res/Web/"
for size in 16 32 128 256 512; do
  sips -z $size $size ../dist/icon-512.png --out "$work/Circling.iconset/icon_${size}x${size}.png" >/dev/null
  sips -z $((size*2)) $((size*2)) ../dist/icon-512.png --out "$work/Circling.iconset/icon_${size}x${size}@2x.png" >/dev/null
done
iconutil -c icns "$work/Circling.iconset" -o "$res/Circling.icns"
codesign --force --sign - "$app"
codesign --verify --strict "$app"
if [[ "${1:-}" == "--test" ]]; then
  tested=yes
  CIRCLING_PLUGIN_FIXTURES="$PWD/../plugins" "$app/Contents/MacOS/Circling" --self-test
fi
archive=Circling-macOS-Universal.zip
ditto -c -k --norsrc --keepParent "$app" "$work/$archive"
unzip -tq "$work/$archive"
# Stage a separate bundle while an older app is open; its asset server
# keeps reading the original resource directory until the app exits.
out="${CIRCLING_BUILD_DIR:-build}"
mkdir -p "$out"
if [[ -d "$out/Circling.app" ]]; then
  mv "$out/Circling.app" "$work/previous.app"
fi
ditto "$app" "$out/Circling.app"
codesign --verify --strict "$out/Circling.app"
mv "$work/$archive" "$out/$archive"
