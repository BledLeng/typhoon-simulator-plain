#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
flaq=${FLAQC:-../FlaqSDK/flaqc.py}
python3 "$flaq" physics/marine.flaq --target js -o dist/marine.generated.js
python3 "$flaq" physics/marine.flaq --target header -o physics/marine.generated.h
temp=$(mktemp -d)
trap 'rm -rf "$temp"' EXIT
link() {
  if [ -n "${LLD:-}" ]; then "$LLD" -flavor wasm "$@"; else "${WASM_LD:-wasm-ld}" "$@"; fi
}
compile() {
  "${CLANG:-clang}" --target=wasm32 -O3 -ffp-contract=off -nostdlib "$@" -c native-web/cloud_kernel.c -o "$temp/cloud.o"
}
# Old lld exports its owned memory by default. New versions accept --export-memory.
export_memory=
if link --help | grep -q -- '--export-memory '; then export_memory=--export-memory; fi
compile
link --no-entry --export=rain_abi --export=step --export=__heap_base $export_memory \
  --allow-undefined --initial-memory=131072 --max-memory=268435456 "$temp/cloud.o" -o "$temp/cloud-kernel.wasm"
compile -matomics -mbulk-memory
link --no-entry --export=rain_abi --export=step --export=predict --export=prepare --export=__stack_pointer --export=__heap_base \
  --import-memory --shared-memory --allow-undefined --initial-memory=131072 --max-memory=268435456 \
  "$temp/cloud.o" -o "$temp/cloud-parallel.wasm"
mv "$temp/cloud-kernel.wasm" dist/cloud-kernel.wasm
mv "$temp/cloud-parallel.wasm" dist/cloud-parallel.wasm
