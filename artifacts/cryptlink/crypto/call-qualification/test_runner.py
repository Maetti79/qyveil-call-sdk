#!/usr/bin/env python3
"""Offline build-runner tests. Optional --upstream-header tests the actual C++ struct."""
import argparse
import ast
import hashlib
import importlib.util
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import call, patch

HERE = Path(__file__).resolve().parent
sys.dont_write_bytecode = True
spec = importlib.util.spec_from_file_location("call_sdk_builder", HERE / "build_sdk.py")
builder = importlib.util.module_from_spec(spec)
spec.loader.exec_module(builder)
UPSTREAM_HEADER = None
UPSTREAM_SOURCE = None
UPSTREAM_IOS_BUILDER = None
EXPECTED_HEADER_SHA256 = "97e5f1bdbfc6b9167668b12b895bff7fd72c5906a533e1a961bb78367d7e8a43"


def success_report():
    suites = {}
    for test in sorted(builder.REQUIRED_TESTS):
        suite, name = test.split(".", 1)
        suites.setdefault(suite, []).append(
            {"name": name, "status": "RUN", "result": "COMPLETED"})
    return {
        "tests": len(builder.REQUIRED_TESTS), "failures": 0, "disabled": 0,
        "testsuites": [{"name": suite, "testsuite": tests} for suite, tests in suites.items()],
    }


class RunnerTests(unittest.TestCase):
    def test_complete_patch_applies_to_pinned_source_and_only_decryption(self):
        if UPSTREAM_SOURCE is None or UPSTREAM_HEADER is None:
            self.skipTest("Pass --upstream-header and --upstream-source for full patch check")
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            target = root / "api/crypto"
            target.mkdir(parents=True)
            header = target / "frame_crypto_transformer.h"
            source = target / "frame_crypto_transformer.cc"
            header.write_bytes(UPSTREAM_HEADER.read_bytes())
            source.write_bytes(UPSTREAM_SOURCE.read_bytes())
            subprocess.run(["git", "init", "-q", root], check=True)
            candidate = HERE / "patches/preserve-discard-policy.diff"
            # Exactly the two commands used on the Apple worker, not an
            # in-memory substitute or a different operating system patch tool.
            for args in (["--check"], []):
                subprocess.run(["git", "apply", *args, candidate], cwd=root,
                               check=True, capture_output=True, text=True)
            self.assertEqual(hashlib.sha256(source.read_bytes()).hexdigest(),
                             "38d6ad7b40c7f59e18ae1832ba81862971cdb1ae1df2e2262f1eb682517a7c0e")
            before, decrypt = source.read_text().split(
                "void FrameCryptorTransformer::decryptFrame(", 1)
            self.assertNotIn("minimum_encrypted_size", before)
            self.assertEqual(decrypt.count("const size_t minimum_encrypted_size"), 1)
            self.assertIn("encrypted_buffer.size() < static_cast<size_t>(ivLength) + 2 + 16",
                          decrypt)
            patched_header = header.read_bytes()
            second = subprocess.run(["git", "apply", "--check", candidate], cwd=root,
                                    capture_output=True)
            self.assertNotEqual(second.returncode, 0, "Already-patched source must fail")
            # A failed complete preflight must not partly modify the header.
            header.write_bytes(UPSTREAM_HEADER.read_bytes())
            source.write_bytes(UPSTREAM_SOURCE.read_bytes().replace(
                b"uint8_t unencrypted_bytes = get_unencrypted_bytes(frame.get(), type_);",
                b"uint8_t codec_header_length = 0;"))
            wrong = subprocess.run(["git", "apply", "--check", candidate], cwd=root,
                                   capture_output=True)
            self.assertNotEqual(wrong.returncode, 0)
            self.assertEqual(header.read_bytes(), UPSTREAM_HEADER.read_bytes())
            self.assertNotEqual(header.read_bytes(), patched_header)

    def test_pinned_target_and_paths(self):
        lock = builder.load_lock()
        self.assertEqual(lock["frameKeyBits"], 256)
        self.assertEqual(lock["derivation"], "HKDF-SHA256")
        self.assertTrue((builder.APP / "scripts/qualify-call-media.mjs").is_file())
        self.assertTrue((HERE / "SDKProbe.mm").is_file())

    def test_empty_and_count_only_results_cannot_pass(self):
        for report in ({}, {"tests": 100, "failures": 0}):
            with self.assertRaises(ValueError):
                builder.check_test_report(report)

    def test_success_requires_every_named_test_to_run(self):
        builder.check_test_report(success_report())
        report = success_report()
        report["testsuites"][0]["testsuite"][0]["status"] = "NOTRUN"
        with self.assertRaises(ValueError):
            builder.check_test_report(report)
        report = success_report()
        report["testsuites"][0]["testsuite"][0]["result"] = "SKIPPED"
        with self.assertRaises(ValueError):
            builder.check_test_report(report)

    def test_failure_disabled_and_skipped_results_cannot_pass(self):
        for field in ("failures", "disabled", "errors"):
            report = success_report()
            report[field] = 1
            with self.assertRaises(ValueError):
                builder.check_test_report(report)
        report = success_report()
        report["testsuites"][0]["testsuite"][0]["skipped"] = [{"message": "not executed"}]
        with self.assertRaises(ValueError):
            builder.check_test_report(report)

    def test_describe_does_not_claim_build_or_release(self):
        run = subprocess.run(
            [sys.executable, HERE / "build_sdk.py", "--describe"],
            check=True, capture_output=True, text=True)
        report = json.loads(run.stdout)
        for field in ("willModifyApp", "buildExecuted", "releaseReady"):
            self.assertIs(report[field], False)

    @unittest.skipIf(sys.platform == "darwin", "Linux/non-Apple refusal test")
    def test_non_apple_build_refused_before_files_are_created(self):
        with tempfile.TemporaryDirectory() as directory:
            work = Path(directory) / "must-not-be-created"
            run = subprocess.run(
                [sys.executable, HERE / "build_sdk.py", "--build", "--work-dir", work],
                capture_output=True, text=True)
            self.assertNotEqual(run.returncode, 0)
            self.assertIn("requires macOS", run.stderr)
            self.assertFalse(work.exists())

    def test_bootstrap_initializes_pinned_tools_and_checks_gn_interpreter(self):
        depot = Path("/isolated/depot_tools")
        env = {"PATH": "/usr/bin", "DEPOT_TOOLS_UPDATE": "1",
               "DEPOT_TOOLS_BOOTSTRAP_PYTHON3": "0",
               "DEPOT_TOOLS_DIR": "/unrelated/depot_tools"}
        original = dict(env)
        expected = dict(env, DEPOT_TOOLS_DIR=str(depot), DEPOT_TOOLS_UPDATE="0",
                        DEPOT_TOOLS_BOOTSTRAP_PYTHON3="1")
        with patch.object(builder, "run") as run:
            builder.bootstrap_depot_tools(depot, env)
        self.assertEqual(run.call_args_list, [
            call(["bash", depot / "ensure_bootstrap"], cwd=depot, env=expected),
            call([depot / "python-bin/python3", "--version"], cwd=depot, env=expected),
        ])
        self.assertEqual(env, original)

    def test_bootstrap_failure_cannot_silently_continue(self):
        for failed_step in (0, 1):
            with self.subTest(failed_step=failed_step):
                failure = subprocess.CalledProcessError(1, "bootstrap-or-python")
                results = [None] * failed_step + [failure]
                with patch.object(builder, "run", side_effect=results) as run:
                    with self.assertRaises(subprocess.CalledProcessError):
                        builder.bootstrap_depot_tools(Path("/isolated/depot_tools"), {})
                self.assertEqual(run.call_count, failed_step + 1)

    def test_ios_output_is_inside_upstream_source_and_shared_with_packaging(self):
        src = Path("/disposable/source/webrtc/src")
        env = {"PATH": "/isolated/tools"}
        with patch.object(builder, "run") as run:
            framework = builder.build_ios_framework(src, "15.1", env)
        run.assert_called_once_with([
            src / "tools_webrtc/ios/build_ios_libs.sh",
            "--output-dir", src / "out/qyveil-call-sdk-ios",
            "--build_config", "release",
            "--arch", "device:arm64", "simulator:arm64",
            "--deployment-target", "15.1",
            "--extra-gn-args", "rtc_use_h264=false", "rtc_build_examples=false",
            "rtc_enable_protobuf=false", "rtc_enable_symbol_export=true",
        ], cwd=src, env=env)
        self.assertTrue(framework.is_relative_to(src))
        self.assertEqual(framework, src / "out/qyveil-call-sdk-ios/LiveKitWebRTC.xcframework")

    def test_ios_build_failure_cannot_return_a_candidate_path(self):
        with patch.object(builder, "run", side_effect=subprocess.CalledProcessError(1, "ios-build")):
            with self.assertRaises(subprocess.CalledProcessError):
                builder.build_ios_framework(Path("/disposable/source/webrtc/src"), "15.1", {})

    def test_namespaced_ios_merge_uses_existing_executable_and_debug_symbols(self):
        if UPSTREAM_IOS_BUILDER is None:
            self.skipTest("Pass --upstream-ios-builder for actual pinned iOS packaging source")
        # Reproduce only the three constant renames made by pinned apple_prefix.
        original = UPSTREAM_IOS_BUILDER.read_text()
        for suffix in ("framework", "dSYM", "xcframework"):
            before = "'WebRTC." + suffix + "'"
            self.assertEqual(original.count(before), 1)
            original = original.replace(before, "'LiveKitWebRTC." + suffix + "'")
        with tempfile.TemporaryDirectory() as directory:
            src = Path(directory)
            script = src / "tools_webrtc/ios/build_ios_libs.py"
            script.parent.mkdir(parents=True)
            script.write_text(original)
            self.assertEqual(builder.fix_ios_framework_merge_names(src), script)
            modified = script.read_text()
            # Evaluate the real packaging expressions, without importing Apple
            # tooling or duplicating the path construction in the test.
            assignments = {}
            for node in ast.walk(ast.parse(modified)):
                if isinstance(node, ast.Assign) and len(node.targets) == 1:
                    name = getattr(node.targets[0], "id", None)
                    if name in ("dylib_path", "dsym_path"):
                        assignments[name] = node.value
            self.assertEqual(set(assignments), {"dylib_path", "dsym_path"})
            import os
            namespace = {"os": os, "SDK_FRAMEWORK_NAME": "LiveKitWebRTC.framework",
                         "SDK_DSYM_NAME": "LiveKitWebRTC.dSYM"}
            for name, expression in assignments.items():
                relative = eval(compile(ast.Expression(expression), str(script), "eval"), namespace)
                expected = ("LiveKitWebRTC.framework/LiveKitWebRTC" if name == "dylib_path"
                            else "LiveKitWebRTC.dSYM/Contents/Resources/DWARF/LiveKitWebRTC")
                self.assertEqual(relative, expected)
                for platform in ("device_arm64_libs", "simulator_arm64_libs"):
                    binary = src / platform / expected
                    binary.parent.mkdir(parents=True, exist_ok=True)
                    binary.write_bytes(b"test-only-path-fixture")
                    self.assertTrue((src / platform / relative).is_file())
            with self.assertRaises(ValueError):
                builder.fix_ios_framework_merge_names(src)
            self.assertEqual(script.read_text(), modified, "Repeated repair must not modify source")

    def test_ios_merge_repair_rejects_changed_or_partial_sources_without_writing(self):
        fixture = (
            "SDK_FRAMEWORK_NAME = 'LiveKitWebRTC.framework'\n"
            "SDK_DSYM_NAME = 'LiveKitWebRTC.dSYM'\n"
            "SDK_XCFRAMEWORK_NAME = 'LiveKitWebRTC.xcframework'\n"
            "dylib_path = os.path.join(SDK_FRAMEWORK_NAME, 'WebRTC')\n"
            "dsym_path = os.path.join(SDK_DSYM_NAME, 'Contents', 'Resources', 'DWARF', 'WebRTC')\n"
        )
        for bad in (fixture.replace("LiveKitWebRTC.framework", "WebRTC.framework"),
                    fixture.replace("'DWARF', 'WebRTC'", "'DWARF', 'LiveKitWebRTC'"),
                    fixture + "dylib_path = os.path.join(SDK_FRAMEWORK_NAME, 'WebRTC')\n"):
            with self.subTest(source=bad), tempfile.TemporaryDirectory() as directory:
                src = Path(directory)
                script = src / "tools_webrtc/ios/build_ios_libs.py"
                script.parent.mkdir(parents=True)
                script.write_text(bad)
                with self.assertRaises(ValueError):
                    builder.fix_ios_framework_merge_names(src)
                self.assertEqual(script.read_text(), bad)

    def test_manual_only_workflow_does_not_publish_or_change_pods(self):
        root = builder.APP.parents[1]
        workflow_path = root / ".github/workflows/qualify-call-sdk.yml"
        if not workflow_path.is_file():
            # The minimal Mac handoff exports a non-active Actions example only.
            workflow_path = root / "docs/qualify-call-sdk.yml"
        workflow = workflow_path.read_text()
        self.assertIn("workflow_dispatch:", workflow)
        self.assertNotIn("  push:", workflow)
        self.assertNotIn("  pull_request:", workflow)
        self.assertNotIn("contents: write", workflow)
        self.assertNotIn("pod install", workflow)
        self.assertNotIn("eas submit", workflow)

    def test_pinned_upstream_copy_policy_patch_compiles(self):
        if UPSTREAM_HEADER is None:
            self.skipTest("Pass --upstream-header for real-source C++ copy-policy check")
        content = UPSTREAM_HEADER.read_bytes()
        self.assertEqual(hashlib.sha256(content).hexdigest(), EXPECTED_HEADER_SHA256)
        compiler = shutil.which("clang++") or shutil.which("g++")
        self.assertIsNotNone(compiler, "C++ compiler required for this explicit check")
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            original = content.decode()
            copy_ctor = original.split("KeyProviderOptions(KeyProviderOptions& copy)", 1)[1].split("{}", 1)[0]
            self.assertNotIn("discard_frame_when_cryptor_not_ready(copy.", copy_ctor)
            # Isolate the header section of the multi-file candidate patch.
            diff = (HERE / "patches/preserve-discard-policy.diff").read_text().split(
                "--- a/api/crypto/frame_crypto_transformer.cc", 1)[0].splitlines()
            self.assertEqual(diff[:3], [
                "--- a/api/crypto/frame_crypto_transformer.h",
                "+++ b/api/crypto/frame_crypto_transformer.h",
                "@@ -71,3 +71,4 @@",
            ])
            self.assertTrue(all(line[:1] in (" ", "+", "-") for line in diff[3:]))
            before = "".join(line[1:] + "\n" for line in diff[3:] if not line.startswith("+"))
            after = "".join(line[1:] + "\n" for line in diff[3:] if not line.startswith("-"))
            self.assertEqual(len(before.splitlines()), 3)
            self.assertEqual(len(after.splitlines()), 4)
            self.assertEqual(original.count(before), 1)
            modified = original.replace(before, after)
            self.assertEqual(modified.count(before), 0, "Already-modified source must be rejected")
            start = modified.index("struct KeyProviderOptions {")
            end = modified.index("\n};", start) + len("\n};")
            real_struct = modified[start:end]
            self.assertIn(
                "discard_frame_when_cryptor_not_ready(copy.discard_frame_when_cryptor_not_ready)",
                real_struct)
            source = root / "copy_policy.cc"
            source.write_text(
                "#include <vector>\n#include <cstdint>\n#include <cstddef>\n#include <cassert>\n"
                "enum KeyDerivationAlgorithm { kPBKDF2 = 0, kHKDF };\n"
                "const size_t DEFAULT_KEYRING_SIZE = 16;\n" + real_struct + """
int main() {
  for (bool discard : {true, false}) {
    for (int bits : {128, 256}) {
      KeyProviderOptions options;
      options.discard_frame_when_cryptor_not_ready = discard;
      options.key_derivation_algorithm = kHKDF;
      options.key_size = bits;
      KeyProviderOptions copy(options);
      assert(copy.discard_frame_when_cryptor_not_ready == discard);
      assert(copy.frame_key_bits() == static_cast<unsigned>(bits));
      assert(copy.key_derivation_algorithm == kHKDF);
    }
  }
}
""")
            binary = root / "copy_policy"
            subprocess.run([compiler, "-std=c++17", "-Wall", "-Wextra", "-Werror",
                            source, "-o", binary], check=True, capture_output=True, text=True)
            subprocess.run([binary], check=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--upstream-header", type=Path)
    parser.add_argument("--upstream-source", type=Path)
    parser.add_argument("--upstream-ios-builder", type=Path)
    args, remaining = parser.parse_known_args()
    UPSTREAM_SOURCE = args.upstream_source
    UPSTREAM_HEADER = args.upstream_header
    UPSTREAM_IOS_BUILDER = args.upstream_ios_builder
    if UPSTREAM_HEADER is None:
        print("Offline runner tests only. Actual upstream C++ check not requested.", flush=True)
    unittest.main(argv=[sys.argv[0], *remaining])
