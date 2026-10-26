#!/usr/bin/env python3
"""Test real SDK frame transforms in an existing isolated Apple build checkout.

Does not change the app, installed Vendor cache or trusted candidate receipts.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import platform
import subprocess
import sys

HERE = Path(__file__).resolve().parent
REQUIRED = {
    "AudioAES256RoundTrip", "VideoDeltaAES256RoundTrip", "VideoKeyAES256RoundTrip",
    "AudioRejectsTamperWrongAndMissingKeys", "VideoRejectsTamperWrongAndMissingKeys",
    "TruncatedAudioAndVideoFramesAreDropped",
}
SOURCE_HASHES = {
    "api/crypto/frame_crypto_transformer.cc":
        "38d6ad7b40c7f59e18ae1832ba81862971cdb1ae1df2e2262f1eb682517a7c0e",
    # Exactly the pinned header plus the already-qualified discard-policy fix.
    "api/crypto/frame_crypto_transformer.h":
        "b68a7f032fed43ae107d284690788d348905ca631a1b5c50b24709480c89d7cd",
}


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def validate_report(report):
    if any(report.get(k, 0) for k in ("failures", "errors", "disabled")):
        raise ValueError("Media tests failed or were disabled")
    found = set()
    for suite in report.get("testsuites", []):
        if suite.get("name") != "QyveilMediaFrames":
            continue
        for test in suite.get("testsuite", []):
            if (test.get("status") == "RUN" and test.get("result") == "COMPLETED"
                    and not test.get("failures") and not test.get("skipped")):
                found.add(test.get("name"))
    if not REQUIRED.issubset(found):
        raise ValueError("Missing executed media tests: " + ", ".join(sorted(REQUIRED - found)))


def check_checkout(work):
    src = work / "source/webrtc/src"
    lock = json.loads((HERE / "source-lock.json").read_text())
    for repo, expected in (
        (src, lock["webrtc"]["commit"]),
        (work / "source/depot_tools", lock["depotTools"]["commit"]),
    ):
        actual = subprocess.check_output(
            ["git", "-C", str(repo), "rev-parse", "HEAD"], text=True).strip()
        if actual != expected:
            raise ValueError("Unexpected source/tooling revision")
    for relative, expected in SOURCE_HASHES.items():
        if digest(src / relative) != expected:
            raise ValueError("Unexpected production crypto source: " + relative)
    unit = src / "api/crypto/frame_crypto_transformer_unittest.cc"
    original = subprocess.check_output([
        "git", "-C", str(src), "show", "HEAD:api/crypto/frame_crypto_transformer_unittest.cc"])
    allowed = original + b'\n#include "api/crypto/qyveil_qualification_tests.inc"\n'
    with_media = allowed + b'\n#include "api/crypto/qyveil_media_frame_tests.inc"\n'
    if unit.read_bytes() not in (allowed, with_media):
        raise ValueError("Expected unmodified SDK qualification test translation unit")
    if (not (work / "host-tests/args.gn").is_file() or
            not (work / "result/qualification.json").is_file()):
        raise ValueError("First complete the existing isolated SDK build")
    return src, unit


def run(work):
    if platform.system() != "Darwin" or platform.machine() != "arm64":
        raise ValueError("Run actual media tests on the Apple Silicon SDK build worker")
    work = work.expanduser().resolve()
    src, unit = check_checkout(work)
    result = work / "result/media-frames"
    # Refuse stale reports and concurrent runs. Never overwrite an old PASS.
    result.mkdir()
    receipt = {
        "schema": 1, "scope": "host encoded-frame transformer tests only",
        "frameTestsPassed": False, "rtpNetworkTested": False,
        "iosMediaTested": False, "authenticatedCallKeysTested": False,
        "callsAvailable": False, "releaseReady": False,
        "testsSHA256": digest(HERE / "media_frame_tests.inc"),
        "productionSourceSHA256": SOURCE_HASHES,
    }
    receipt_path = result / "qualification.json"
    receipt_path.write_text(json.dumps(receipt, indent=2) + "\n")
    added = src / "api/crypto/qyveil_media_frame_tests.inc"
    prior_added = added.read_bytes() if added.exists() else None
    if prior_added is not None and prior_added != (HERE / "media_frame_tests.inc").read_bytes():
        raise ValueError("Refusing to overwrite a different media-test include")
    original = unit.read_bytes()
    env = dict(os.environ, DEPOT_TOOLS_UPDATE="0")
    env["PATH"] = str(work / "source/depot_tools") + os.pathsep + env.get("PATH", "")
    try:
        added.write_bytes((HERE / "media_frame_tests.inc").read_bytes())
        include = b'\n#include "api/crypto/qyveil_media_frame_tests.inc"\n'
        unit.write_bytes(original if include in original else original + include)
        subprocess.run(["autoninja", "-C", str(work / "host-tests"), "rtc_unittests"],
                       cwd=src, env=env, check=True, timeout=3600)
        report_path = result / "native-tests.json"
        subprocess.run([str(work / "host-tests/rtc_unittests"),
                        "--gtest_filter=QyveilMediaFrames.*",
                        "--gtest_output=json:" + str(report_path)],
                       cwd=src, env=env, check=True, timeout=180)
        validate_report(json.loads(report_path.read_text()))
        receipt["frameTestsPassed"] = True
        receipt["testReportSHA256"] = digest(report_path)
    finally:
        unit.write_bytes(original)
        if prior_added is None:
            added.unlink(missing_ok=True)
        else:
            added.write_bytes(prior_added)
        receipt_path.write_text(json.dumps(receipt, indent=2) + "\n")
    print("Host media-frame tests passed. Real calls remain disabled/unqualified.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--work-dir", required=True, type=Path)
    try:
        run(parser.parse_args().work_dir)
    except (OSError, ValueError, subprocess.SubprocessError) as error:
        print("Media qualification stopped:", error, file=sys.stderr)
        sys.exit(1)
