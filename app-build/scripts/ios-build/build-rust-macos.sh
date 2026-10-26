#!/usr/bin/env bash
# Native Apple build from pinned source. No signing or uploads.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT/artifacts/cryptlink/crypto/olm-qualification"
test "$(uname -s)" = Darwin
export IPHONEOS_DEPLOYMENT_TARGET=16.4
rustup toolchain install 1.99.1 --profile minimal
rustup target add --toolchain 1.99.1 aarch64-apple-ios aarch64-apple-ios-sim
for target in aarch64-apple-ios aarch64-apple-ios-sim; do
  RUSTFLAGS="-C target-feature=+aes" rustup run 1.99.1 cargo rustc \
    --locked --lib --release --features native --target "$target" --crate-type staticlib
done
rustup run 1.99.1 cargo build --locked --lib --features native --release
rustup run 1.99.1 cargo run --locked --features bindings-tools --bin generate-bindings -- \
  generate --library target/release/libqyveil_olm_qualification.dylib \
  --language swift --out-dir target/swift --no-format
python3 tools/package-replit-ios.py --apple-host
