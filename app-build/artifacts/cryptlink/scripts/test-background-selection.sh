#!/usr/bin/env bash
# Host policy test only. No UIKit, Apple SDK, WebRTC, signing or device claims.
set -euo pipefail
cd "$(dirname "$0")/.."
swift="${SWIFT_BIN:-swift}"
if ! command -v "$swift" >/dev/null 2>&1; then
  echo "A host Swift interpreter is required; set SWIFT_BIN to its executable." >&2
  exit 1
fi
cat modules/qyveil-ratchet-probe/ios/TransportReceiveSelection.swift \
  scripts/native/receive-selection/main.swift | "$swift" -
