#!/usr/bin/env bash
# Linux/Replit preparation only. No external build, upload or publication.
set -euo pipefail
cd "$(dirname "$0")/.."
export GLIBC_TUNABLES="${GLIBC_TUNABLES:+$GLIBC_TUNABLES:}glibc.rtld.optional_static_tls=1048576"
for target in aarch64-apple-ios aarch64-apple-ios-sim; do
  std="$(rustup run 1.99.1 rustc --print target-libdir --target "$target")"
  if ! compgen -G "$std/libstd-*.rlib" >/dev/null; then
    rustup target add --toolchain 1.99.1 "$target"
  fi
  # All supported arm64 iPhones and Apple Silicon simulators implement ARMv8 AES.
  # Compile RustCrypto AES/GHASH with the ARM crypto instructions, not a soft fallback.
  RUSTFLAGS="${RUSTFLAGS:-} -C target-feature=+aes" rustup run 1.99.1 cargo rustc --locked --lib --release --features native \
    --target "$target" --crate-type staticlib
done
rustup run 1.99.1 cargo build --locked --features native --release
rustup run 1.99.1 cargo run --locked --features bindings-tools --bin generate-bindings -- \
  generate --library target/release/libqyveil_olm_qualification.so \
  --language swift --out-dir target/swift --no-format
python3 tools/package-replit-ios.py