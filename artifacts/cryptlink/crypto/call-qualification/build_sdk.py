#!/usr/bin/env python3
"""Isolated Apple SDK qualification. Does not change the app's dependencies."""
import argparse
import hashlib
import json
import os
import platform
from pathlib import Path
import re
import shutil
import subprocess
import sys

HERE = Path(__file__).resolve().parent
APP = HERE.parents[1]
LOCK_PATH = HERE / "source-lock.json"
REQUIRED_TESTS = {
    "FrameCryptor.KeySize256DerivesA32ByteKey",
    "QyveilCallSDK.CopiesDiscardPolicyAnd256BitSelection",
    "QyveilCallSDK.Hkdf256RoundTripAndTamperRejection",
    "QyveilCallSDK.WrongAndMissingKeysFailAndRatchetStays256Bit",
    "QyveilMediaFrames.AudioAES256RoundTrip",
    "QyveilMediaFrames.VideoDeltaAES256RoundTrip",
    "QyveilMediaFrames.VideoKeyAES256RoundTrip",
    "QyveilMediaFrames.AudioRejectsTamperWrongAndMissingKeys",
    "QyveilMediaFrames.VideoRejectsTamperWrongAndMissingKeys",
    "QyveilMediaFrames.TruncatedAudioAndVideoFramesAreDropped",
}


def run(args, cwd=None, capture=False, env=None):
    print("+", " ".join(map(str, args)), flush=True)
    result = subprocess.run(
        list(map(str, args)), cwd=cwd, check=True, env=env,
        text=True, stdout=subprocess.PIPE if capture else None)
    return result.stdout.strip() if capture else None


def sha256(path):
    with Path(path).open("rb") as source:
        return hashlib.file_digest(source, "sha256").hexdigest()


def load_lock():
    lock = json.loads(LOCK_PATH.read_text())
    for key in ("webrtc", "builder", "depotTools"):
        if not re.fullmatch(r"[a-f0-9]{40}", lock[key]["commit"]):
            raise ValueError("Every repository must be pinned to a full commit")
    if (lock["frameKeyBits"] != 256 or lock["objcPrefix"] != "LK" or
            lock["framework"] != "LiveKitWebRTC" or
            lock["derivation"] != "HKDF-SHA256"):
        raise ValueError("Unexpected qualification/security target")
    return lock


def check_test_report(report):
    if report.get("tests", 0) < len(REQUIRED_TESTS):
        raise ValueError("No meaningful native test execution")
    if report.get("failures", 0) or report.get("disabled", 0) or report.get("errors", 0):
        raise ValueError("Native tests failed or were disabled")
    completed = set()
    for suite in report.get("testsuites", []):
        for test in suite.get("testsuite", []):
            if (test.get("status") == "RUN" and test.get("result") == "COMPLETED"
                    and not test.get("failures") and not test.get("skipped")):
                completed.add(suite["name"] + "." + test["name"])
    missing = REQUIRED_TESTS - completed
    if missing:
        raise ValueError("Required native tests did not complete: " + ", ".join(sorted(missing)))


def clone_locked(repo, destination, env):
    # Only new, isolated build directories. Never reset an existing checkout.
    run(["git", "init", destination], env=env)
    run(["git", "-C", destination, "remote", "add", "origin", repo["url"]], env=env)
    run(["git", "-C", destination, "fetch", "--depth=1", "origin", repo["commit"]], env=env)
    run(["git", "-C", destination, "checkout", "--detach", "FETCH_HEAD"], env=env)
    actual = run(["git", "-C", destination, "rev-parse", "HEAD"], capture=True, env=env)
    if actual != repo["commit"]:
        raise ValueError("Repository pin verification failed")


def bootstrap_depot_tools(depot, env):
    # With self-update disabled, gclient can run through vpython without
    # initializing the separate python-bin shim used by gn.
    bootstrap_env = dict(env, DEPOT_TOOLS_DIR=str(depot),
                         DEPOT_TOOLS_UPDATE="0",
                         DEPOT_TOOLS_BOOTSTRAP_PYTHON3="1")
    run(["bash", depot / "ensure_bootstrap"], cwd=depot, env=bootstrap_env)
    # ensure_bootstrap has background/best-effort steps; its exit status alone
    # does not prove that the interpreter required by gn can actually start.
    run([depot / "python-bin/python3", "--version"], cwd=depot, env=bootstrap_env)


def compile_probe(framework, sdk, target, output, env):
    sysroot = run(["xcrun", "--sdk", sdk, "--show-sdk-path"], capture=True, env=env)
    run([
        "xcrun", "--sdk", sdk, "clang++", "-target", target,
        "-isysroot", sysroot, "-fobjc-arc", "-fmodules",
        "-Werror=objc-method-access", "-dynamiclib",
        HERE / "SDKProbe.mm", "-F", framework.parent,
        "-framework", "Foundation", "-framework", "LiveKitWebRTC",
        "-o", output,
    ], env=env)


def fix_ios_framework_merge_names(src):
    # The pinned apple_prefix patch renames framework outputs, but leaves two
    # hard-coded WebRTC executable names in the iOS lipo packaging step.
    script = src / "tools_webrtc/ios/build_ios_libs.py"
    original = script.read_text()
    required = (
        "SDK_FRAMEWORK_NAME = 'LiveKitWebRTC.framework'",
        "SDK_DSYM_NAME = 'LiveKitWebRTC.dSYM'",
        "SDK_XCFRAMEWORK_NAME = 'LiveKitWebRTC.xcframework'",
    )
    replacements = (
        ("dylib_path = os.path.join(SDK_FRAMEWORK_NAME, 'WebRTC')",
         "dylib_path = os.path.join(SDK_FRAMEWORK_NAME, 'LiveKitWebRTC')"),
        ("'DWARF', 'WebRTC')", "'DWARF', 'LiveKitWebRTC')"),
    )
    if not all(original.count(value) == 1 for value in required):
        raise ValueError("Unexpected iOS framework namespace; merge repair refused")
    for before, after in replacements:
        if original.count(before) != 1 or after in original:
            raise ValueError("Unexpected iOS merge script; repair refused")
    modified = original
    for before, after in replacements:
        modified = modified.replace(before, after)
    compile(modified, str(script), "exec")
    script.write_text(modified)
    return script


def build_ios_framework(src, minimum_ios, env):
    # Upstream requires --output-dir beneath SRC_DIR. Keep intermediate
    # products inside the disposable checkout, not beside it in work/.
    ios = src / "out/qyveil-call-sdk-ios"
    run([
        src / "tools_webrtc/ios/build_ios_libs.sh",
        "--output-dir", ios, "--build_config", "release",
        "--arch", "device:arm64", "simulator:arm64",
        "--deployment-target", minimum_ios,
        "--extra-gn-args", "rtc_use_h264=false", "rtc_build_examples=false",
        "rtc_enable_protobuf=false", "rtc_enable_symbol_export=true",
    ], cwd=src, env=env)
    return ios / "LiveKitWebRTC.xcframework"


def build(work, lock):
    if platform.system() != "Darwin":
        raise ValueError("Apple SDK build requires macOS with Xcode; no build was started")
    if platform.machine() != "arm64":
        raise ValueError("This qualification runner currently requires an Apple Silicon Mac")
    if not shutil.which("xcodebuild") or not shutil.which("xcrun"):
        raise ValueError("Full Xcode is required; command-line tools alone are insufficient")
    xcode = run(["xcodebuild", "-version"], capture=True)
    match = re.search(r"Xcode (\d+)", xcode)
    if not match or int(match[1]) < 26:
        raise ValueError("The pinned upstream builder targets Xcode 26 or later")
    work = work.expanduser().resolve()
    if work == Path("/") or work == Path.home() or work.exists():
        raise ValueError("Choose a NEW dedicated work directory; existing paths are never overwritten")
    # Do not download giant sources or binaries into tracked application sources.
    root = APP.parents[1]
    if work.is_relative_to(root) and not work.is_relative_to(root / "generated-artifacts"):
        raise ValueError("Within this repository, work must be under generated-artifacts/")
    # Catch fixture range/compiler regressions before fetching/building WebRTC.
    # This is only a preflight; the real media tests below remain mandatory.
    run([sys.executable, HERE / "test_media_runner.py"])
    work.mkdir(parents=True)
    output = work / "result"
    output.mkdir()
    # This receipt remains incomplete on every failure, including partial tests.
    receipt = {
        "schema": 1, "sourceLock": lock, "xcode": xcode,
        "builderScriptSHA256": sha256(Path(__file__)),
        "probeSHA256": sha256(HERE / "SDKProbe.mm"),
        "hostCryptoTestsPassed": False, "iosCompileAndLinkPassed": False,
        "iosProbeExecuted": False, "rtpFrameTestsPassed": False,
        "authenticatedCallKeyTestsPassed": False, "twoIPhoneTestsPassed": False,
        "releaseReady": False,
    }
    receipt_file = output / "qualification.json"
    receipt_file.write_text(json.dumps(receipt, indent=2) + "\n")
    env = dict(os.environ, DEPOT_TOOLS_UPDATE="0")
    builder = work / "builder"
    sources = work / "source"
    sources.mkdir()
    clone_locked(lock["builder"], builder, env)
    clone_locked(lock["depotTools"], sources / "depot_tools", env)
    env["PATH"] = str(sources / "depot_tools") + os.pathsep + env.get("PATH", "")
    bootstrap_depot_tools(sources / "depot_tools", env)
    # Upstream apple_prefixed applies its LK / LiveKitWebRTC namespace patch.
    # This target fetches sources; its run.py branch does not build platforms.
    run([
        sys.executable, builder / "build/run.py", "build", "apple_prefixed",
        "--source-dir", sources, "--build-dir", work / "bootstrap",
        "--commit", lock["webrtc"]["commit"], "--webrtc-fetch", "--test",
    ], cwd=builder / "build", env=env)
    src = sources / "webrtc/src"
    actual = run(["git", "-C", src, "rev-parse", "HEAD"], capture=True, env=env)
    if actual != lock["webrtc"]["commit"]:
        raise ValueError("Unexpected WebRTC source revision")
    depot = run(["git", "-C", sources / "depot_tools", "rev-parse", "HEAD"],
                capture=True, env=env)
    if depot != lock["depotTools"]["commit"]:
        raise ValueError("depot_tools moved despite the pinned bootstrap")
    (output / "deps-revisions.txt").write_text(
        run(["gclient", "revinfo", "--actual"], cwd=src, capture=True, env=env) + "\n")

    # Local, explicitly documented candidate fix; never label it upstream.
    patch = HERE / "patches/preserve-discard-policy.diff"
    # Use the same strict patch engine in local regression tests and Apple CI.
    # Check the complete multi-file patch before changing any source file.
    run(["git", "apply", "--check", patch], cwd=src, env=env)
    run(["git", "apply", patch], cwd=src, env=env)
    shutil.copyfile(HERE / "qualification_tests.inc", src / "api/crypto/qyveil_qualification_tests.inc")
    shutil.copyfile(HERE / "media_frame_tests.inc", src / "api/crypto/qyveil_media_frame_tests.inc")
    tests = src / "api/crypto/frame_crypto_transformer_unittest.cc"
    tests.write_text(tests.read_text() + '\n#include "api/crypto/qyveil_qualification_tests.inc"\n'
                     + '\n#include "api/crypto/qyveil_media_frame_tests.inc"\n')
    receipt["localPatchSHA256"] = sha256(patch)
    receipt["localTestsSHA256"] = sha256(HERE / "qualification_tests.inc")
    receipt["localMediaTestsSHA256"] = sha256(HERE / "media_frame_tests.inc")
    receipt["frameSourceSHA256"] = sha256(src / "api/crypto/frame_crypto_transformer.cc")
    receipt_file.write_text(json.dumps(receipt, indent=2) + "\n")

    host = work / "host-tests"
    host_args = (
        'target_os="mac" target_cpu="arm64" is_debug=false '
        'is_component_build=false rtc_include_tests=true rtc_enable_protobuf=true '
        'rtc_build_examples=false rtc_use_h264=false use_rtti=true'
    )
    run(["gn", "gen", host, "--args=" + host_args], cwd=src, env=env)
    run(["autoninja", "-C", host, "rtc_unittests"], cwd=src, env=env)
    test_report = output / "native-tests.json"
    run([
        host / "rtc_unittests",
        "--gtest_filter=FrameCryptor.*:DataPacketCryptor.*:KeyProvider.*:QyveilCallSDK.*:QyveilMediaFrames.*",
        "--gtest_output=json:" + str(test_report),
    ], cwd=src, env=env)
    check_test_report(json.loads(test_report.read_text()))
    receipt["hostCryptoTestsPassed"] = True
    receipt["mediaFrameTestsPassed"] = True
    receipt["truncatedFrameTestsPassed"] = True
    receipt_file.write_text(json.dumps(receipt, indent=2) + "\n")

    merge_script = fix_ios_framework_merge_names(src)
    receipt["iosMergeScriptSHA256"] = sha256(merge_script)
    receipt_file.write_text(json.dumps(receipt, indent=2) + "\n")
    framework = build_ios_framework(src, lock["minimumIOS"], env)
    # iOS/simulator have no macOS-style versioned framework symlink layout.
    compile_probe(framework / "ios-arm64/LiveKitWebRTC.framework",
                  "iphoneos", "arm64-apple-ios" + lock["minimumIOS"],
                  output / "device-probe.dylib", env)
    compile_probe(framework / "ios-arm64-simulator/LiveKitWebRTC.framework",
                  "iphonesimulator", "arm64-apple-ios" + lock["minimumIOS"] + "-simulator",
                  output / "simulator-probe.dylib", env)
    receipt["iosCompileAndLinkPassed"] = True
    receipt_file.write_text(json.dumps(receipt, indent=2) + "\n")

    if not (framework / "LICENSE.md").exists() and not (framework / "LICENSE").exists():
        raise ValueError("Generated dependency license inventory is missing")
    # Preserve upstream license/patent/notice files with the candidate.
    for name in ("LICENSE", "PATENTS", "NOTICE", "AUTHORS"):
        if (src / name).is_file():
            shutil.copyfile(src / name, framework / ("UPSTREAM-" + name))
    shutil.copyfile(patch, framework / "QYVEIL-CANDIDATE-PATCH.diff")
    shutil.copyfile(merge_script, output / "build_ios_libs.py")
    (framework / "QYVEIL-CANDIDATE-NOTICE.txt").write_text(
        "Locally built Qyveil qualification candidate; NOT an upstream release.\n"
        "Source and builder revisions are in source-lock.json in the result bundle.\n"
        "Includes a local fix preserving discard-when-not-ready across option copies.\n"
        "Includes a local packaging fix for namespaced framework/dSYM merge paths.\n"
        "No live-call, RTP-frame, interoperability or release approval is implied.\n")
    artifact = output / "LiveKitWebRTC.xcframework.zip"
    run(["zip", "-q", "-r", "-y", artifact, framework.name], cwd=framework.parent, env=env)
    header_report = run([
        "node", APP / "scripts/qualify-call-media.mjs", artifact,
    ], capture=True, env=env)
    header_evidence = json.loads(header_report)
    if not header_evidence.get("nativeAPICandidate"):
        raise ValueError("Built SDK still lacks required public API prerequisites")
    (output / "headers.json").write_text(json.dumps(header_evidence, indent=2) + "\n")
    receipt["artifactSHA256"] = sha256(artifact)
    receipt["sdkCandidateBuilt"] = True
    receipt["scope"] = "SDK candidate only; no live-call or media-frame approval"
    receipt_file.write_text(json.dumps(receipt, indent=2) + "\n")
    shutil.copyfile(LOCK_PATH, output / LOCK_PATH.name)
    print("SDK candidate built:", output)
    print("Not release-ready. RTP frames, authenticated call keys and device tests remain unqualified.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--describe", action="store_true", help="Offline: show pins; do not download/build")
    mode.add_argument("--build", action="store_true", help="Explicitly build on an Apple Silicon Mac")
    parser.add_argument("--work-dir", type=Path)
    args = parser.parse_args()
    try:
        lock = load_lock()
        if args.describe:
            print(json.dumps({"sourceLock": lock, "willModifyApp": False,
                              "buildExecuted": False, "releaseReady": False}, indent=2))
        else:
            if args.work_dir is None:
                raise ValueError("--build requires --work-dir pointing to a new dedicated directory")
            build(args.work_dir, lock)
    except (ValueError, OSError, subprocess.SubprocessError) as exc:
        print("SDK qualification stopped:", exc, file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
