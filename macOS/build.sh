#!/bin/zsh
set -euo pipefail
cd "${0:A:h}"
export MACOSX_DEPLOYMENT_TARGET=14.0
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
app="$work/Circling.app"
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
  "$app/Contents/MacOS/Circling" --self-test
fi
archive=Circling-macOS-Universal.zip
ditto -c -k --norsrc --keepParent "$app" "$work/$archive"
unzip -tq "$work/$archive"
mkdir -p build
if [[ -d build/Circling.app ]]; then
  mv build/Circling.app "$work/previous.app"
fi
ditto "$app" build/Circling.app
codesign --verify --strict build/Circling.app
mv "$work/$archive" "build/$archive"
