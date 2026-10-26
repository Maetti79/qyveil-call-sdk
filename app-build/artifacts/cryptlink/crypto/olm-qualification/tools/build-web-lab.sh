#!/usr/bin/env bash
# Local development build: same iPhone dispatcher, domain fixed per browser peer.
set -euo pipefail
cd "$(dirname "$0")/.."
export GLIBC_TUNABLES="${GLIBC_TUNABLES:+$GLIBC_TUNABLES:}glibc.rtld.optional_static_tls=1048576"
std="$(rustup run 1.99.1 rustc --print target-libdir --target wasm32-unknown-unknown)"
# Qualified target libraries may be provisioned outside rustup's manifest.
# Never overwrite a usable target just because rustup doesn't list it.
if ! compgen -G "$std/libstd-*.rlib" >/dev/null; then
  rustup target add --toolchain 1.99.1 wasm32-unknown-unknown
fi
RUSTFLAGS='--cfg getrandom_backend="wasm_js"' cargo +1.99.1 build \
  --locked --release --lib --features web --target wasm32-unknown-unknown
BINDGEN="$(command -v wasm-bindgen || printf '%s/bin/wasm-bindgen' "${CARGO_HOME:-$HOME/.cargo}")"
"$BINDGEN" --target web --out-name qyveil_lab \
  --out-dir ../../public/ratchet-wasm \
  target/wasm32-unknown-unknown/release/qyveil_olm_qualification.wasm