#!/usr/bin/env python3
"""Derive a pinned symbol-free build cache from the fully verified original."""
import argparse
import hashlib
import io
import json
from pathlib import Path
import plistlib
import tempfile
import zipfile

from import_candidate import HERE, VENDOR, require, verify_bundle

PROFILE = HERE / "build-package-lock.json"
SYMBOL_ROOTS = tuple(f"LiveKitWebRTC.xcframework/{s}/dSYMs/"
                     for s in ("ios-arm64", "ios-arm64-simulator"))
PLIST = "LiveKitWebRTC.xcframework/Info.plist"


def encoded(value):
    return (json.dumps(value, sort_keys=True, indent=2) + "\n").encode()


def derive(bundle):
    framework, evidence, original_bytes = verify_bundle(bundle)
    original = json.loads(original_bytes)
    removed = {name: digest for name, digest in original.items()
               if name.startswith(SYMBOL_ROOTS)}
    require(len(removed) == 6, "Unexpected debug-symbol inventory; review this SDK explicitly")
    with zipfile.ZipFile(io.BytesIO(framework)) as archive:
        info = plistlib.loads(archive.read(PLIST))
        for lib in info["AvailableLibraries"]:
            require(lib.pop("DebugSymbolsPath", None) == "dSYMs",
                    "Unexpected debug-symbol reference")
        plist_bytes = plistlib.dumps(info, sort_keys=True)
        inventory = {name: digest for name, digest in original.items() if name not in removed}
        inventory[PLIST] = hashlib.sha256(plist_bytes).hexdigest()
        removed_size = sum(archive.getinfo(name).file_size for name in removed)
    compact_bytes = encoded(inventory)
    source_pin = json.loads((HERE / "candidate-lock.json").read_text())
    profile = {
        "schema": 1, "profile": "no-debug-symbols",
        "qualifiedBundleSHA256": source_pin["bundleSHA256"],
        "qualifiedInventorySHA256": source_pin["fileInventorySHA256"],
        "buildInventorySHA256": hashlib.sha256(compact_bytes).hexdigest(),
        "removedFiles": removed, "removedBytes": removed_size,
        "modifiedFile": PLIST,
        "originalPlistSHA256": original[PLIST],
        "buildPlistSHA256": inventory[PLIST],
        "executableBytesChanged": False, "releaseReady": False,
    }
    return framework, evidence, original_bytes, compact_bytes, plist_bytes, profile


def install(bundle, replace_existing=False):
    framework, evidence, original, compact, plist_bytes, profile = derive(bundle)
    require(json.loads(PROFILE.read_bytes()) == profile, "Build profile differs from committed lock")
    backup = HERE.parents[3] / "generated-artifacts/call-sdk/qualified-full-vendor"
    if VENDOR.exists():
        require(replace_existing, "Vendor exists; use --replace-existing explicitly")
        require(not backup.exists(), "Full Vendor backup already exists; refusing to overwrite")
        # Before moving the old cache, verify every original file and reject
        # untracked files. A partial or altered cache is not a valid backup.
        verify_files(VENDOR, json.loads(original), {
            "candidate-lock.json", "file-sha256.json",
        })
        require((VENDOR / "file-sha256.json").read_bytes() == original,
                "Existing cache is not the original qualified profile")
        require(json.loads((VENDOR / "candidate-lock.json").read_bytes()) ==
                json.loads((HERE / "candidate-lock.json").read_bytes()), "Existing candidate pin changed")
    VENDOR.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix=".compact-candidate-", dir=VENDOR.parent) as temp:
        stage = Path(temp) / "Vendor"
        stage.mkdir()
        with zipfile.ZipFile(io.BytesIO(framework)) as archive:
            for item in archive.infolist():
                if item.is_dir() or item.filename.startswith(SYMBOL_ROOTS):
                    continue
                output = stage / item.filename
                output.parent.mkdir(parents=True, exist_ok=True)
                output.write_bytes(plist_bytes if item.filename == PLIST else archive.read(item))
        for name, content in evidence.items():
            (stage / name).write_bytes(content)
        (stage / "candidate-lock.json").write_bytes((HERE / "candidate-lock.json").read_bytes())
        (stage / "qualified-file-sha256.json").write_bytes(original)
        (stage / "file-sha256.json").write_bytes(compact)
        (stage / "build-package-lock.json").write_bytes(PROFILE.read_bytes())
        verify_files(stage, json.loads(compact), {
            "candidate-lock.json", "file-sha256.json",
            "qualified-file-sha256.json", "build-package-lock.json",
        })
        if VENDOR.exists():
            backup.parent.mkdir(parents=True, exist_ok=True)
            VENDOR.rename(backup)
        try:
            stage.rename(VENDOR)
        except BaseException:
            if backup.exists() and not VENDOR.exists():
                backup.rename(VENDOR)
            raise
    return profile


def verify_files(directory, inventory, metadata):
    actual = set()
    for item in directory.rglob("*"):
        require(not item.is_symlink(), "SDK symlinks are forbidden")
        if item.is_file():
            actual.add(item.relative_to(directory).as_posix())
    require(actual == set(inventory) | metadata, "SDK cache has missing or extra files")
    for name, expected in inventory.items():
        require(hashlib.sha256((directory / name).read_bytes()).hexdigest() == expected,
                "SDK file changed: " + name)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("bundle", type=Path)
    parser.add_argument("--print-lock", action="store_true")
    parser.add_argument("--install", action="store_true")
    parser.add_argument("--replace-existing", action="store_true")
    args = parser.parse_args()
    require(args.install != args.print_lock, "Choose --install or --print-lock")
    require(not args.replace_existing or args.install, "--replace-existing requires --install")
    if args.print_lock:
        print(encoded(derive(args.bundle)[-1]).decode(), end="")
    else:
        result = install(args.bundle, args.replace_existing)
        print(json.dumps({"profile": result["profile"], "removedBytes": result["removedBytes"],
                          "executableBytesChanged": False, "releaseReady": False}))
