#!/usr/bin/env python3
"""Offline report/gating tests. Does not execute WebRTC media transforms."""
import copy
from pathlib import Path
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
