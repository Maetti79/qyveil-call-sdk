#!/usr/bin/env bash
set -euo pipefail
if ! command -v emcc >/dev/null 2>&1; then
  echo "Rebuild with: nix-shell -p emscripten --run 'bash artifacts/cryptlink/scripts/build-audio-codec.sh' (from repository root)" >&2
  exit 1
fi
cd "$(dirname "$0")/.."
SRC=modules/qyveil-ratchet-probe/ios/audio
mkdir -p public/audio-codec
cp "$SRC/LICENSE" public/audio-codec/CYRINX-LICENSE.txt
cp "$SRC/LICENSE" "$SRC/CYRINX-LICENSE.txt"
cp "$SRC/NOTICE" public/audio-codec/NOTICE.txt
cp "$SRC/kissfft/BSD-3-Clause.txt" public/audio-codec/KISS-FFT-LICENSE.txt
# Nix's preinstalled sysroot is complete but immutable. Seed a writable cache
# rather than re-installing read-only headers over one another.
if [ ! -f .cache/emscripten/sysroot_install.stamp ]; then
  mkdir -p .cache/emscripten
  chmod -R u+w .cache/emscripten
  cp -R -L "$(em-config CACHE)/." .cache/emscripten/
  chmod -R u+w .cache/emscripten
fi
emcc --cache "$PWD/.cache/emscripten" "$SRC/qyveil_audio.c" "$SRC/cyrinx_bulk.c" "$SRC/cyrinx_fft.c" \
  "$SRC/kissfft/kiss_fft.c" "$SRC/kissfft/kiss_fftr.c" \
  -I"$SRC/include" -I"$SRC/kissfft" -Dkiss_fft_scalar=double -O2 \
  -s MODULARIZE=1 -s EXPORT_ES6=1 -s SINGLE_FILE=1 \
  -s ENVIRONMENT=web,worker,node -s ALLOW_MEMORY_GROWTH=1 -s MAXIMUM_MEMORY=67108864 \
  -s EXPORTED_FUNCTIONS='["_qaudio_capacity","_qaudio_samples","_qaudio_encode","_qaudio_decode","_qaudio_profile_capacity","_qaudio_profile_samples","_qaudio_profile_low","_qaudio_profile_high","_qaudio_profile_encode","_qaudio_profile_decode","_malloc","_free"]' \
  -s EXPORTED_RUNTIME_METHODS='["HEAPU8","HEAPF32"]' \
  -o public/audio-codec/codec.mjs
