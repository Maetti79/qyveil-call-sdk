#!/usr/bin/env python3
"""Reproduce synthetic release-review evidence; never reads application stores.

Run from any directory. Logs and source fingerprints go under ignored
generated-artifacts/, not into native packages or distribution notices.
Passing limitation probes demonstrates blockers, not security approval.
"""
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[5]
CRATE = ROOT / "artifacts/cryptlink/crypto/olm-qualification"
OUTPUT = ROOT / "generated-artifacts/pq-release-review"
OUTPUT.mkdir(parents=True, exist_ok=True)
env = os.environ.copy()
env["GLIBC_TUNABLES"] = (
    env.get("GLIBC_TUNABLES", "") + ":glibc.rtld.optional_static_tls=1048576"
).lstrip(":")

commands = [
    ("compiler", ["rustc", "+1.99.1", "--version"]),
    ("rust-tests", ["cargo", "+1.99.1", "test", "--locked", "--manifest-path",
                    str(CRATE.relative_to(ROOT) / "Cargo.toml"), "--features", "native", "--lib"]),
    ("native-source-checks", ["node", "artifacts/cryptlink/scripts/test-native-audit-fixes.mjs"]),
    ("cargo-metadata", ["cargo", "+1.99.1", "metadata", "--locked", "--manifest-path",
                       str(CRATE.relative_to(ROOT) / "Cargo.toml"), "--features", "native",
                       "--format-version", "1"]),
    ("cargo-features", ["cargo", "+1.99.1", "tree", "--locked", "--manifest-path",
                       str(CRATE.relative_to(ROOT) / "Cargo.toml"), "--features", "native",
                       "-e", "features"]),
]
paths = sorted(set(
    list((CRATE / "src").glob("*.rs"))
    + [CRATE / "Cargo.toml", CRATE / "Cargo.lock", Path(__file__).resolve()]
    + list((ROOT / "artifacts/cryptlink/modules/qyveil-ratchet-probe/ios").glob("*.swift"))
    + [
        ROOT / "artifacts/cryptlink/lib/browser-ratchet.ts",
        ROOT / "artifacts/cryptlink/lib/qr-pairing.ts",
        ROOT / "artifacts/cryptlink/public/ratchet-wasm/worker.js",
        ROOT / "artifacts/cryptlink/public/ratchet-wasm/storage.js",
        ROOT / "artifacts/cryptlink/scripts/test-native-audit-fixes.mjs",
        ROOT / "artifacts/cryptlink/modules/qyveil-ratchet-probe/ios/build-evidence.json",
        CRATE / "tools/build-web-lab.sh",
        CRATE / "tools/build-replit-ios.sh",
        CRATE / "tools/package-replit-ios.py",
    ]
))


def hashes():
    return {str(p.relative_to(ROOT)): hashlib.sha256(p.read_bytes()).hexdigest() for p in paths}


before = hashes()
results = []
for name, command in commands:
    try:
        run = subprocess.run(command, cwd=ROOT, env=env, capture_output=True, timeout=300)
        stdout, stderr, code = run.stdout, run.stderr, run.returncode
    except subprocess.TimeoutExpired as exc:
        stdout, stderr, code = exc.stdout or b"", (exc.stderr or b"") + b"\nTIMEOUT\n", 124
    except OSError as exc:
        stdout, stderr, code = b"", str(exc).encode(), 127
    # Keep metadata parseable, with stderr separate for every command.
    suffix = ".json" if name == "cargo-metadata" else ".log"
    log = OUTPUT / (name + suffix)
    log.write_bytes(stdout)
    (OUTPUT / (name + ".stderr.log")).write_bytes(stderr)
    results.append({"name": name, "command": command, "exit_code": code,
                    "stdout_sha256": hashlib.sha256(stdout).hexdigest(),
                    "stderr_sha256": hashlib.sha256(stderr).hexdigest()})
    print(f"{name}: exit {code}")

selected = []
metadata = OUTPUT / "cargo-metadata.json"
if next(r for r in results if r["name"] == "cargo-metadata")["exit_code"] == 0:
    graph = json.loads(metadata.read_text())
    important = {"openmls", "openmls_traits", "openmls_basic_credential",
                 "openmls_rust_crypto", "openmls_memory_storage", "hpke-rs",
                 "hpke-rs-rust-crypto", "ml-dsa", "ml-kem", "x-wing",
                 "getrandom", "rand", "rand_core", "uniffi_core"}
    for package in graph["packages"]:
        if package["name"] in important:
            selected.append({key: package[key] for key in ("name", "version", "license")})

summary = {
    "scope": "Internal code review and synthetic host/source probes; not external audit or certification",
    "limitation_tests": "Passing rollback, missing-state, local-confirmation and epoch/compromise probes reproduce limitations",
    "source_sha256": before,
    "sources_unchanged_during_run": before == hashes(),
    "commands": results,
    "selected_resolved_packages": selected,
    "not_verified": [
        "Independent audit, algorithm proof, certification or legal approval",
        "Apple linking/signing, physical iPhone PIN/Keychain/lifecycle behavior",
        "RNG fault injection, whole-path erasure, rollback resistance or PCS",
        "New WASM build, browser UI journey or draft-suite cross-implementation interoperability",
    ],
}
(OUTPUT / "summary.json").write_text(json.dumps(summary, indent=2) + "\n")
print("Evidence: generated-artifacts/pq-release-review/summary.json")
sys.exit(0 if all(r["exit_code"] == 0 for r in results)
         and summary["sources_unchanged_during_run"] else 1)
