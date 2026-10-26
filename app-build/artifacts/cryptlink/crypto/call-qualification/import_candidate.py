#!/usr/bin/env python3
"""Verify an exact SDK qualification bundle before optional native integration."""
import argparse
import hashlib
import io
import json
from pathlib import Path, PurePosixPath
import plistlib
import stat
import struct
import subprocess
import tempfile
import zipfile

from build_sdk import APP, HERE, check_test_report, load_lock, sha256

VENDOR = APP / "modules/qyveil-call-candidate/ios/Vendor"
MAX_EXPANDED = 600 * 1024 * 1024


def require(condition, message):
    if not condition:
        raise ValueError(message)


def check_zip(archive, prefix=None):
    names = set()
    require(sum(i.file_size for i in archive.infolist()) <= MAX_EXPANDED,
            "Expanded SDK archive is too large")
    for item in archive.infolist():
        path = PurePosixPath(item.filename)
        require(item.filename not in names, "Duplicate archive entry")
        names.add(item.filename)
        require(not path.is_absolute() and ".." not in path.parts and
                "\\" not in item.filename and path.parts, "Unsafe archive path")
        mode = (item.external_attr >> 16) & 0o170000
        require(mode in (0, stat.S_IFREG, stat.S_IFDIR), "Archive contains a non-regular entry")
        if prefix:
            require(path.parts[0] == prefix, "Unexpected SDK archive root")


def check_macho(data, expected_platform):
    # lipo -create wraps even a single ARM64 slice in a big-endian FAT header.
    if data[:4] == b"\xca\xfe\xba\xbe":
        require(len(data) >= 28, "Truncated FAT framework")
        count, cpu, _, offset, size, alignment = struct.unpack_from(">6I", data, 4)
        require(count == 1 and cpu == 0x0100000C, "Expected one ARM64 FAT slice")
        require(alignment <= 30 and offset >= 28 and size >= 32 and
                offset + size <= len(data) and offset % (1 << alignment) == 0,
                "Invalid FAT slice bounds")
        data = data[offset:offset + size]
    require(data[:4] == b"\xcf\xfa\xed\xfe", "Expected a thin ARM64 Mach-O")
    require(len(data) >= 32, "Truncated Mach-O")
    _, cpu, _, kind, commands, command_bytes, _, _ = struct.unpack_from("<8I", data)
    require(cpu == 0x0100000C and kind == 6, "Expected an ARM64 dynamic framework")
    require(32 + command_bytes <= len(data), "Invalid Mach-O command area")
    platforms, offset = [], 32
    for _ in range(commands):
        require(offset + 8 <= 32 + command_bytes, "Truncated Mach-O command")
        command, length = struct.unpack_from("<II", data, offset)
        require(length >= 8 and offset + length <= 32 + command_bytes, "Invalid Mach-O command")
        if command == 0x32:
            require(length >= 24, "Truncated build-version command")
            platforms.append(struct.unpack_from("<I", data, offset + 8)[0])
        offset += length
    require(platforms == [expected_platform], "Wrong native framework platform")


def verify_bundle(path):
    pin = json.loads((HERE / "candidate-lock.json").read_text())
    require(sha256(path) == pin["bundleSHA256"], "Qualification bundle checksum mismatch")
    with zipfile.ZipFile(path) as bundle:
        check_zip(bundle)
        receipt = json.loads(bundle.read("qualification.json"))
        require(receipt.get("schema") == 1 and receipt.get("sourceLock") == load_lock(),
                "Candidate source pins do not match")
        for field in ("hostCryptoTestsPassed", "iosCompileAndLinkPassed", "sdkCandidateBuilt",
                      "mediaFrameTestsPassed", "truncatedFrameTestsPassed"):
            require(receipt.get(field) is True, "Required qualification did not pass: " + field)
        # A candidate receipt must never be reinterpreted as release approval.
        for field in ("releaseReady", "iosProbeExecuted", "rtpFrameTestsPassed",
                      "authenticatedCallKeyTestsPassed", "twoIPhoneTestsPassed"):
            require(receipt.get(field) is False, "Unexpected qualification scope: " + field)
        inputs = {
            "builderScriptSHA256": HERE / "build_sdk.py",
            "probeSHA256": HERE / "SDKProbe.mm",
            "localPatchSHA256": HERE / "patches/preserve-discard-policy.diff",
            "localTestsSHA256": HERE / "qualification_tests.inc",
            "localMediaTestsSHA256": HERE / "media_frame_tests.inc",
        }
        for field, source in inputs.items():
            require(receipt.get(field) == sha256(source), "Candidate input mismatch: " + field)
        require(json.loads(bundle.read("source-lock.json")) == load_lock(), "Bundled source pins differ")
        check_test_report(json.loads(bundle.read("native-tests.json")))
        require(hashlib.sha256(bundle.read("build_ios_libs.py")).hexdigest() ==
                receipt.get("iosMergeScriptSHA256"), "Packaging script checksum mismatch")
        framework = bundle.read("LiveKitWebRTC.xcframework.zip")
        digest = hashlib.sha256(framework).hexdigest()
        require(digest == pin["frameworkSHA256"] == receipt.get("artifactSHA256"),
                "Framework archive checksum mismatch")
        headers = json.loads(bundle.read("headers.json"))
        require(headers.get("sha256") == digest and headers.get("nativeAPICandidate") is True
                and headers.get("releaseReady") is False, "Header receipt mismatch")
        with zipfile.ZipFile(io.BytesIO(framework)) as sdk:
            check_zip(sdk, "LiveKitWebRTC.xcframework")
            prefix = "LiveKitWebRTC.xcframework/"
            info = plistlib.loads(sdk.read(prefix + "Info.plist"))
            libs = info.get("AvailableLibraries", [])
            require(len(libs) == 2, "Unexpected SDK platform count")
            require({lib["LibraryIdentifier"] for lib in libs} ==
                    {"ios-arm64", "ios-arm64-simulator"}, "Unexpected SDK slice identifiers")
            for lib in libs:
                identifier = lib["LibraryIdentifier"]
                simulator = identifier.endswith("-simulator")
                require(lib.get("SupportedPlatform") == "ios" and
                        lib.get("SupportedArchitectures") == ["arm64"] and
                        lib.get("SupportedPlatformVariant") == ("simulator" if simulator else None)
                        and lib.get("LibraryPath") == "LiveKitWebRTC.framework", "SDK slice mismatch")
                base = prefix + identifier + "/LiveKitWebRTC.framework/"
                check_macho(sdk.read(base + "LiveKitWebRTC"), 7 if simulator else 2)
                require("framework module LiveKitWebRTC" in
                        sdk.read(base + "Modules/module.modulemap").decode(), "SDK module mismatch")
            for name in ("LICENSE.md", "UPSTREAM-LICENSE", "UPSTREAM-PATENTS",
                         "QYVEIL-CANDIDATE-PATCH.diff", "QYVEIL-CANDIDATE-NOTICE.txt"):
                require(len(sdk.read(prefix + name)) > 0, "Missing SDK license/provenance file")
            inventory = {i.filename: hashlib.sha256(sdk.read(i)).hexdigest()
                         for i in sdk.infolist() if not i.is_dir()}
        evidence = {name: bundle.read(name) for name in
                    ("qualification.json", "native-tests.json", "headers.json",
                     "source-lock.json", "deps-revisions.txt", "build_ios_libs.py")}
        inventory.update({name: hashlib.sha256(content).hexdigest()
                          for name, content in evidence.items()})
        inventory_bytes = (json.dumps(inventory, sort_keys=True, indent=2) + "\n").encode()
        require(hashlib.sha256(inventory_bytes).hexdigest() == pin["fileInventorySHA256"],
                "Candidate file inventory mismatch")
    # Re-run the inspector against the actual returned archive, not its receipt alone.
    with tempfile.TemporaryDirectory() as directory:
        archive = Path(directory) / "candidate.zip"
        archive.write_bytes(framework)
        report = json.loads(subprocess.check_output([
            "node", APP / "scripts/qualify-call-media.mjs", archive], text=True))
        require(report.get("nativeAPICandidate") is True and report.get("sha256") == digest,
                "Returned public API did not pass inspection")
    return framework, evidence, inventory_bytes


def install(path):
    framework, evidence, inventory = verify_bundle(path)
    require(not VENDOR.exists(), "Vendor cache already exists; refusing to overwrite")
    VENDOR.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix=".candidate-", dir=VENDOR.parent) as directory:
        stage = Path(directory) / "Vendor"
        stage.mkdir()
        with zipfile.ZipFile(io.BytesIO(framework)) as sdk:
            sdk.extractall(stage)  # Paths/types/size checked above on these exact bytes.
        for name, content in evidence.items():
            (stage / name).write_bytes(content)
        (stage / "candidate-lock.json").write_bytes((HERE / "candidate-lock.json").read_bytes())
        (stage / "file-sha256.json").write_bytes(inventory)
        stage.rename(VENDOR)
    return VENDOR


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("bundle", type=Path)
    parser.add_argument("--install", action="store_true",
                        help="Create ignored native Vendor cache after all checks pass")
    parser.add_argument("--without-debug-symbols", action="store_true",
                        help="Install the separately pinned symbol-free build profile")
    args = parser.parse_args()
    require(not args.without_debug_symbols or args.install, "Build profile requires --install")
    if args.install:
        if args.without_debug_symbols:
            from prepare_build_package import install as install_build_package
            print("Verified build profile installed:", install_build_package(args.bundle)["profile"])
        else:
            print("Verified candidate installed:", install(args.bundle))
    else:
        verify_bundle(args.bundle)
        print("Candidate verified. No native dependency enabled. releaseReady=false")
