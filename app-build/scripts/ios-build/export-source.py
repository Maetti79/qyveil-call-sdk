"""Export only reviewed mobile build inputs, never the workspace or its history."""
import argparse
import hashlib
import json
from pathlib import Path
import shutil
import subprocess

ROOT = Path(__file__).resolve().parents[2]
PREFIXES = (
    "artifacts/cryptlink/", "lib/api-client-react/", "lib/transport-protocol/",
    "patches/", "scripts/ios-build/",
)
ROOT_FILES = {"package.json", "pnpm-lock.yaml", "pnpm-workspace.yaml", ".npmrc", "tsconfig.base.json"}
DENIED_PARTS = {"node_modules", "target", "Vendor", ".expo", ".cache", ".replit-artifact", "__pycache__"}
APP_RUNTIME_FILES = {
    "artifacts/cryptlink/crypto/mls-qualification/transport/qr-runtime.ts",
}


def allowed(name):
    p = Path(name)
    if not (name in ROOT_FILES or name.startswith(PREFIXES)):
        return False
    if any(part in DENIED_PARTS for part in p.parts):
        return False
    # Web-only compiled WASM and generated Rust notices are not iOS sources.
    # The Apple packager recreates notices from the locked dependency graph.
    if name.startswith((
        "artifacts/cryptlink/public/ratchet-wasm/",
        "artifacts/cryptlink/modules/qyveil-ratchet-probe/ios/rust-licenses/",
    )) or name == "artifacts/cryptlink/modules/qyveil-ratchet-probe/ios/THIRD_PARTY_NOTICES.txt":
        return False
    if name.startswith("artifacts/cryptlink/crypto/") and name not in APP_RUNTIME_FILES and not name.startswith((
        "artifacts/cryptlink/crypto/olm-qualification/",
        "artifacts/cryptlink/crypto/call-qualification/",
    )):
        return False
    if name.startswith("artifacts/cryptlink/ios/") or name.startswith("artifacts/cryptlink/android/"):
        return False
    if p.name.startswith(".env") or p.suffix in {".p8", ".p12", ".pem", ".key", ".mobileprovision", ".a", ".dylib", ".so", ".pyc"}:
        return False
    return True


def export(destination):
    destination = destination.resolve()
    generated = (ROOT / "generated-artifacts").resolve()
    if not destination.is_relative_to(generated) or destination.exists():
        raise ValueError("Choose a new output directory under generated-artifacts")
    names = subprocess.check_output(
        ["git", "ls-files", "--cached", "--others", "--exclude-standard", "-z"], cwd=ROOT
    ).decode().split("\0")
    entries = []
    for name in sorted(set(filter(None, names))):
        if not allowed(name):
            continue
        source = ROOT / name
        if source.is_symlink() or not source.is_file():
            raise ValueError("Missing or symlinked build input: " + name)
        data = source.read_bytes()
        if len(data) > 2 * 1024 * 1024:
            raise ValueError("Large build input must be supplied separately: " + name)
        if any(marker in data for marker in (
            b"-----BEGIN PRIVATE KEY-----\n", b"-----BEGIN OPENSSH PRIVATE KEY-----\n",
            b"-----BEGIN RSA PRIVATE KEY-----\n", b"-----BEGIN EC PRIVATE KEY-----\n",
        )):
            raise ValueError("Private key material in selected input: " + name)
        target = destination / name
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(source, target)
        entries.append({"path": name, "sha256": hashlib.sha256(data).hexdigest()})
    # Replit's workspace prunes Darwin optional packages. The Mac build must
    # resolve those packages; do not change the live Replit workspace settings.
    workspace = destination / "pnpm-workspace.yaml"
    lines = workspace.read_text().splitlines()
    lines = [line for line in lines if not ("darwin-" in line and line.rstrip().endswith("'-'"))]
    workspace.write_text("\n".join(lines) + "\n")
    package = destination / "package.json"
    value = json.loads(package.read_text())
    value["packageManager"] = "pnpm@10.26.1"
    value.pop("dependencies", None)  # The Replit connector is not an app dependency.
    package.write_text(json.dumps(value, indent=2) + "\n")
    (destination / "source-export.json").write_text(json.dumps({
        "schema": 1, "purpose": "Unsigned iOS compilation only; no signing or submission",
        "transformations": ["Permit Darwin optional packages", "Omit Replit connector dependency",
                            "Pin pnpm; regenerate and review exported dependency lock"],
        "workspaceInputs": entries,
    }, indent=2) + "\n")
    print(f"Exported {len(entries)} source inputs into {destination}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("destination", type=Path)
    export(parser.parse_args().destination)
