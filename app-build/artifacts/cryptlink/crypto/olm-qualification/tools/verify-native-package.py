"""Check packaged iOS messaging libraries against their recorded source inputs.

This is a packaging consistency check, not Apple linking or device evidence.
"""
import hashlib
import json
from pathlib import Path


def verify(crate, module):
    record = json.loads((module / "build-evidence.json").read_text())
    inputs = [crate / "Cargo.toml", crate / "Cargo.lock", *sorted((crate / "src").glob("*.rs"))]
    expected = {str(p.relative_to(crate)): hashlib.sha256(p.read_bytes()).hexdigest() for p in inputs}
    if record.get("source_sha256") != expected:
        raise ValueError("Packaged iOS messaging core is stale: rebuild from the current Rust sources")
    for variant in ("ios-arm64", "ios-arm64-simulator"):
        name = f"{variant}/libqyveil_olm_qualification.a"
        data = (module / "QyveilOlm.xcframework" / name).read_bytes()
        if hashlib.sha256(data).hexdigest() != record["files"].get(name):
            raise ValueError(f"Packaged library hash mismatch: {variant}")
        # Verify the actual archive too: a new manifest around an older archive
        # must not claim support for the non-consuming one-time capability probe.
        if b"FileStatus" not in data or b"pending_file_version" not in data:
            raise ValueError(f"Packaged library lacks the one-time capability probe: {variant}")
        if b"ProcessControl" not in data or b"control_processing_version" not in data:
            raise ValueError(f"Packaged library lacks control-only processing: {variant}")
        if b"ReserveRenewal" not in data or b"renewal_reservation_version" not in data:
            raise ValueError(f"Packaged library lacks renewal reservations: {variant}")


if __name__ == "__main__":
    crate = Path(__file__).resolve().parents[1]
    module = crate.parents[1] / "modules/qyveil-ratchet-probe/ios"
    verify(crate, module)
    print("PASS: both iOS messaging archives match current Rust sources and contain file/control capabilities.")
    print("Not verified: Apple linking, signing or iPhone behavior.")
