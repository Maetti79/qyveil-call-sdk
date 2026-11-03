#!/usr/bin/env bash
# Full app compilation for an iPhone destination. Never signs or submits.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
APP="$ROOT/artifacts/cryptlink"
OUTPUT="${QYVEIL_BUILD_OUTPUT:-${RUNNER_TEMP:-/tmp}/qyveil-unsigned}"
mkdir -p "$OUTPUT"
cd "$ROOT"
node artifacts/cryptlink/scripts/check-live-call-build.mjs
python3 artifacts/cryptlink/crypto/olm-qualification/tools/verify-native-package.py
cd "$APP"
CI=1 pnpm exec expo prebuild --platform ios --no-install
# Expo 57 requires iOS 16.4. Missing properties use Expo's default, not 16.0.
# Keep any explicit newer app target instead of lowering it.
python3 - <<'PY'
import json
from pathlib import Path
p = Path("ios/Podfile.properties.json")
value = json.loads(p.read_text())
if tuple(int(x) for x in value.get("ios.deploymentTarget", "0").split(".")) < (16, 4):
    value["ios.deploymentTarget"] = "16.4"
p.write_text(json.dumps(value, indent=2) + "\n")
PY
(cd ios && pod install)
workspace="$(find "$APP/ios" -maxdepth 1 -name '*.xcworkspace' -print -quit)"
test -n "$workspace"
scheme="$(python3 - "$workspace" <<'PY'
import json, subprocess, sys
value = json.loads(subprocess.check_output(["xcodebuild", "-list", "-json", "-workspace", sys.argv[1]]))
names = value["workspace"]["schemes"]
if "Qyveil" not in names:
    raise SystemExit("Expected Qyveil app scheme missing; do not build an arbitrary dependency")
print("Qyveil")
PY
)"
set -o pipefail
xcodebuild -workspace "$workspace" -scheme "$scheme" -configuration Release \
  -destination 'generic/platform=iOS' -derivedDataPath "$OUTPUT/DerivedData" \
  -resultBundlePath "$OUTPUT/Qyveil.xcresult" \
  CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO CODE_SIGN_IDENTITY="" \
  build 2>&1 | tee "$OUTPUT/xcodebuild.log"
test -d "$OUTPUT/DerivedData/Build/Products/Release-iphoneos/Qyveil.app"
ditto -c -k --keepParent "$OUTPUT/DerivedData/Build/Products/Release-iphoneos/Qyveil.app" \
  "$OUTPUT/Qyveil-unsigned.app.zip"
cp "$APP/modules/qyveil-ratchet-probe/ios/build-evidence.json" "$OUTPUT/rust-build-evidence.json"
cp "$APP/modules/qyveil-call-candidate/ios/Vendor/qualification.json" "$OUTPUT/call-sdk-qualification.json"
printf '%s\n' 'Unsigned compilation only: not installable on iPhone; no device/call approval.' > "$OUTPUT/SCOPE.txt"
