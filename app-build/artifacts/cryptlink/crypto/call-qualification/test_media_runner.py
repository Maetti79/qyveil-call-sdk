#!/usr/bin/env python3
"""Offline report/gating tests. Does not execute WebRTC media transforms."""
import copy
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
from unittest.mock import patch
import unittest
import sys

sys.dont_write_bytecode = True
import run_media_tests as runner


def success():
    return {"tests": len(runner.REQUIRED), "failures": 0, "disabled": 0,
            "testsuites": [{"name": "QyveilMediaFrames", "testsuite": [
                {"name": name, "status": "RUN", "result": "COMPLETED"}
                for name in sorted(runner.REQUIRED)]}]}


class MediaRunnerTests(unittest.TestCase):
    def test_wire_ranges_compile_with_unsafe_buffer_warnings_as_errors(self):
        # Compile and execute the exact range helper used by the Apple media
        # fixture. This checks layout/bounds, not AES or native media execution.
        compiler = shutil.which("clang++")
        self.assertIsNotNone(compiler, "Clang required for strict C++ range checks")
        source = (runner.HERE / "media_frame_tests.inc").read_text()
        helper = source.split("struct QyveilWireParts {", 1)[1].split(
            "void QyveilCheckAES256Wire(", 1)[0]
        self.assertNotRegex(source, r"\.data\(\)\s*[+-]")
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            test = root / "wire_ranges.cc"
            test.write_text(
                "#include <array>\n#include <cassert>\n#include <cstddef>\n"
                "#include <cstdint>\n#include <optional>\n#include <span>\n"
                "struct QyveilWireParts {" + helper + """
int main() {
  std::array<uint8_t, 94> bytes{};
  const auto wire = std::span<const uint8_t>(bytes);
  for (size_t clear : {size_t(0), size_t(1), size_t(3), size_t(10), size_t(64)}) {
    const auto parts = QyveilSplitWire(wire, clear);
    assert(parts.has_value());
    assert(parts->header.size() == clear);
    assert(parts->ciphertext.size() == wire.size() - clear - 14);
    assert(parts->iv.size() == 12);
    assert(parts->iv.data() == wire.subspan(80, 12).data());
    assert(parts->ciphertext.data() == wire.subspan(clear).data());
    assert(parts->header.size() + parts->ciphertext.size() + parts->iv.size() + 2
           == wire.size());
  }
  for (size_t length = 0; length < 30; ++length) {
    assert(!QyveilSplitWire(wire.first(length), 0).has_value());
  }
  assert(!QyveilSplitWire(wire, 65).has_value());
  assert(!QyveilSplitWire(wire, size_t(-1)).has_value());
  const auto minimum = QyveilSplitWire(wire.first(30), 0);
  assert(minimum.has_value() && minimum->ciphertext.size() == 16);
}
""")
            binary = root / "wire_ranges"
            subprocess.run(
                [compiler, "-std=c++20", "-Wall", "-Wextra", "-Werror",
                 "-Wunsafe-buffer-usage", "-fsanitize=undefined,address",
                 str(test), "-o", str(binary)], check=True,
                capture_output=True, text=True)
            subprocess.run([str(binary)], check=True, capture_output=True, text=True,
                           env={**os.environ, "ASAN_OPTIONS": "detect_leaks=0"})

    def test_concrete_refcounted_transformer_is_owned_directly(self):
        # Source regression guard only; the Apple worker still compiles/runs
        # the full fixture against the real pinned WebRTC implementation.
        source = (runner.HERE / "media_frame_tests.inc").read_text()
        self.assertIn(
            "scoped_refptr<FrameCryptorTransformer> transformer(new FrameCryptorTransformer(",
            source)
        self.assertNotRegex(source, r"make_ref_counted\s*<\s*FrameCryptorTransformer\s*>")
        self.assertIn("public_api = nullptr;", source)
        self.assertIn("transformer = nullptr;", source)

    def test_all_named_tests_required(self):
        runner.validate_report(success())
        for name in runner.REQUIRED:
            report = success()
            report["testsuites"][0]["testsuite"] = [
                t for t in report["testsuites"][0]["testsuite"] if t["name"] != name]
            with self.subTest(name=name), self.assertRaises(ValueError):
                runner.validate_report(report)

    def test_skip_fail_and_disable_cannot_count_as_pass(self):
        for change in ({"status": "NOTRUN"}, {"result": "SKIPPED"},
                       {"skipped": [{}]}, {"failures": [{"message": "failure"}]}):
            report = success()
            report["testsuites"][0]["testsuite"][0].update(change)
            with self.subTest(change=change), self.assertRaises(ValueError):
                runner.validate_report(report)

    def test_count_only_or_other_suite_rejected(self):
        for report in ({}, {"tests": 999}, {"testsuites": []}):
            with self.assertRaises(ValueError):
                runner.validate_report(report)
        report = success()
        report["testsuites"][0]["name"] = "NotMediaFrames"
        with self.assertRaises(ValueError):
            runner.validate_report(report)

    def test_top_level_failure_cannot_hide_behind_passed_names(self):
        for field in ("failures", "disabled", "errors"):
            report = copy.deepcopy(success())
            report[field] = 1
            with self.assertRaises(ValueError):
                runner.validate_report(report)

    def test_non_apple_environment_does_not_start_build(self):
        with patch.object(runner.platform, "system", return_value="Linux"), \
                patch.object(runner, "check_checkout") as checkout:
            with self.assertRaisesRegex(ValueError, "Apple Silicon"):
                runner.run(Path("/not-a-build"))
            checkout.assert_not_called()

    def test_fixture_tests_do_not_enable_calls_or_use_capture(self):
        source = (runner.HERE / "media_frame_tests.inc").read_text()
        for name in runner.REQUIRED:
            self.assertIn("TEST(QyveilMediaFrames, " + name + ")", source)
        for required in ("FrameCryptorTransformer", "SetEnabled(true)", "key_size = 256",
                         "EVP_aead_aes_256_gcm", "discard_frame_when_cryptor_not_ready = true",
                         "completed.Wait", "key_derivation_algorithm = KeyDerivationAlgorithm::kHKDF"):
            self.assertIn(required, source)
        for forbidden in ("getUserMedia", "createOffer", "password", "APNS"):
            self.assertNotIn(forbidden, source)


if __name__ == "__main__":
    unittest.main()
