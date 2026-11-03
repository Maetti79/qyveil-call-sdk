"""Assemble Apple's static-library XCFramework layout without invoking Xcode."""
from pathlib import Path
import argparse
import hashlib
import json
import plistlib
import shutil
import struct
import subprocess

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--apple-host", action="store_true",
                    help="Record native Apple compilation without claiming final app linking")
arguments = parser.parse_args()

root = Path(__file__).resolve().parents[1]
module = root.parents[1] / "modules" / "qyveil-ratchet-probe" / "ios"
framework = module / "QyveilOlm.xcframework"
libname = "libqyveil_olm_qualification.a"
header = "qyveil_olm_qualificationFFI.h"
modulemap = "qyveil_olm_qualificationFFI.modulemap"

def copy_generated_text(source, destination):
    destination.write_text("\n".join(line.rstrip() for line in source.read_text().splitlines()) + "\n")

def check_archive(path, expected_platform):
    data = path.read_bytes()
    assert data[:8] == b"!<arch>\n", "Not an ar archive"
    position, objects, platforms = 8, 0, set()
    while position < len(data):
        meta = data[position:position+60]
        assert len(meta) == 60 and meta[-2:] == b"`\n", "Broken ar header"
        size = int(meta[48:58])
        name = meta[:16].decode().strip()
        body = data[position+60:position+60+size]
        if name.startswith("#1/"):
            body = body[int(name[3:]):]
        if body[:4] == b"\xcf\xfa\xed\xfe":
            assert struct.unpack_from("<I",body,4)[0] == 0x0100000C, "Not ARM64"
            assert struct.unpack_from("<I",body,12)[0] == 1, "Not a Mach-O object"
            commands = struct.unpack_from("<I",body,16)[0]
            offset = 32
            for _ in range(commands):
                command, length = struct.unpack_from("<II",body,offset)
                assert length >= 8 and offset+length <= len(body)
                if command == 0x32:
                    platforms.add(struct.unpack_from("<I",body,offset+8)[0])
                elif command == 0x25:
                    # Older device objects use LC_VERSION_MIN_IPHONEOS.
                    # ARM64 simulator objects must instead declare platform 7.
                    platforms.add(2)
                offset += length
            objects += 1
        position += 60 + size + size % 2
    assert objects > 0 and platforms == {expected_platform}, (objects, platforms)
    return objects

libraries, hashes, evidence = [], {}, {}
for target, identifier, platform, variant in [
    ("aarch64-apple-ios", "ios-arm64", 2, None),
    ("aarch64-apple-ios-sim", "ios-arm64-simulator", 7, "simulator"),
]:
    source = root / "target" / target / "release" / libname
    evidence[identifier] = check_archive(source, platform)
    dest = framework / identifier
    (dest / "Headers").mkdir(parents=True, exist_ok=True)
    shutil.copyfile(source, dest / libname)
    copy_generated_text(root / "target/swift" / header, dest / "Headers" / header)
    copy_generated_text(root / "target/swift" / modulemap, dest / "Headers/module.modulemap")
    hashes[f"{identifier}/{libname}"] = hashlib.sha256(source.read_bytes()).hexdigest()
    item = dict(LibraryIdentifier=identifier, LibraryPath=libname, HeadersPath="Headers",
                SupportedArchitectures=["arm64"], SupportedPlatform="ios")
    if variant:
        item["SupportedPlatformVariant"] = variant
    libraries.append(item)
with (framework / "Info.plist").open("wb") as file:
    plistlib.dump(dict(CFBundlePackageType="XFWK", XCFrameworkFormatVersion="1.0",
                      AvailableLibraries=libraries), file)
(module / "include").mkdir(exist_ok=True)
copy_generated_text(root / "target/swift" / header, module / "include" / header)
copy_generated_text(root / "target/swift" / modulemap, module / "include/module.modulemap")
copy_generated_text(root / "target/swift/qyveil_olm_qualification.swift",
                module / "qyveil_olm_qualification.swift")
shutil.copyfile(root / "apple/NativeVaultOwner.swift", module / "NativeVaultOwner.swift")
patch_root = root.parents[3] / "patches" / "rust"
inputs = [root / "Cargo.toml", root / "Cargo.lock", *sorted((root / "src").glob("*.rs"))]
# Local dependency patches must be covered by native build provenance too.
patch_inputs = sorted(p for p in patch_root.rglob("*")
                      if p.is_file() and "target" not in p.parts and p.name != "Cargo.lock")
record = dict(
    compiler=subprocess.check_output(["rustup","run","1.99.1","rustc","--version"],text=True).strip(),
    files=hashes, object_counts=evidence,
    source_sha256={str(p.relative_to(root)):hashlib.sha256(p.read_bytes()).hexdigest() for p in inputs},
    dependency_patch_sha256={str(p.relative_to(patch_root)):hashlib.sha256(p.read_bytes()).hexdigest()
                             for p in patch_inputs},
    status=("Compiled on Apple host; final application linking and device runtime NOT verified"
            if arguments.apple_host else
            "Cross-compiled in Replit; final Apple linking and device runtime NOT verified"),
)
(module / "build-evidence.json").write_text(json.dumps(record,indent=2)+"\n")
metadata = json.loads(subprocess.check_output([
    "rustup","run","1.99.1","cargo","metadata","--locked","--format-version","1",
    "--features","native","--filter-platform","aarch64-apple-ios",
],cwd=root,text=True))
notices = ["Third-party notices for the pinned Rust dependency graph.\n"
           "Includes build-time dependencies; their inclusion does not imply runtime linking.\n"]
for package in sorted(metadata["packages"],key=lambda p:(p["name"],p["version"])):
    if not package.get("source"):
        continue
    notices.append(f'\n===== {package["name"]} {package["version"]} =====\n'
                   f'Declared license: {package.get("license")}\n'
                   f'Source: {package.get("repository") or package["source"]}\n')
    folder = Path(package["manifest_path"]).parent
    if folder.is_relative_to(patch_root):
        notices.append("LOCALLY MODIFIED dependency; changes and provenance: patches/rust/README.md\n")
        notices.append(f'Original upstream archive (not the patched source): https://crates.io/api/v1/crates/{package["name"]}/{package["version"]}/download\n')
    elif package.get("source") is None:
        notices.append("Local project source; not a published upstream crate.\n")
    else:
        notices.append(f'Exact unmodified crate source: https://crates.io/api/v1/crates/{package["name"]}/{package["version"]}/download\n')
    for candidate in sorted(folder.iterdir()):
        if candidate.is_file() and candidate.name.upper().startswith(("LICENSE", "LICENCE", "COPYING", "COPYRIGHT")):
            notices.append(candidate.read_text(errors="replace"))
(module / "THIRD_PARTY_NOTICES.txt").write_text("\n".join(line.rstrip() for line in "\n".join(notices).splitlines()) + "\n")
sysroot = Path(subprocess.check_output(
    ["rustup","run","1.99.1","rustc","--print","sysroot"],text=True).strip())
rust_docs = sysroot / "share/doc/rust"
licenses = module / "rust-licenses"
licenses.mkdir(exist_ok=True)
shutil.copyfile(rust_docs / "COPYRIGHT-library.html",licenses / "COPYRIGHT-library.html")
shutil.copytree(rust_docs / "licenses", licenses / "licenses", dirs_exist_ok=True)
print("PASS: ARM64 iPhone and ARM64 iOS Simulator Mach-O objects verified and packaged.")
subprocess.run(["python3", str(root / "tools/verify-native-package.py")], check=True)
print("NOT VERIFIED: CocoaPods/Swift compilation, final Apple linking or device execution.")