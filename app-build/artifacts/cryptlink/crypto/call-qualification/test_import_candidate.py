#!/usr/bin/env python3
"""Cheap importer rejection tests; --bundle additionally verifies real SDK bytes."""
import argparse
import io
import json
from pathlib import Path
import struct
import sys
import tempfile
import unittest
from unittest.mock import patch
import zipfile

sys.dont_write_bytecode = True
import import_candidate as candidate

BUNDLE = None


class CandidateImportTests(unittest.TestCase):
    def test_zip_rejects_unsafe_entries_and_duplicates(self):
        for name in ("/absolute", "../escape", "root/../escape", "root\\escape"):
            with self.subTest(name=name):
                with io.BytesIO() as buffer:
                    with zipfile.ZipFile(buffer, "w") as z:
                        z.writestr(name, b"fixture")
                    with zipfile.ZipFile(buffer) as z, self.assertRaises(ValueError):
                        candidate.check_zip(z)
        for mode in (0o120777, 0o020600):
            with io.BytesIO() as buffer:
                with zipfile.ZipFile(buffer, "w") as z:
                    info = zipfile.ZipInfo("root/link")
                    info.external_attr = mode << 16
                    z.writestr(info, b"target")
                with zipfile.ZipFile(buffer) as z, self.assertRaises(ValueError):
                    candidate.check_zip(z)

    def test_zip_expansion_and_root_are_bounded(self):
        with io.BytesIO() as buffer:
            with zipfile.ZipFile(buffer, "w") as z:
                z.writestr("unexpected/file", b"fixture")
            with zipfile.ZipFile(buffer) as z:
                with self.assertRaises(ValueError):
                    candidate.check_zip(z, "LiveKitWebRTC.xcframework")
                with patch.object(candidate, "MAX_EXPANDED", 1), self.assertRaises(ValueError):
                    candidate.check_zip(z)

    def test_platform_tags_and_macho_bounds(self):
        header = struct.pack("<8I", 0xFEEDFACF, 0x0100000C, 0, 6, 1, 24, 0, 0)
        for platform in (2, 7):
            binary = header + struct.pack("<6I", 0x32, 24, platform, 0, 0, 0)
            candidate.check_macho(binary, platform)
            fat = struct.pack(">7I", 0xCAFEBABE, 1, 0x0100000C, 0, 32, len(binary), 4)
            candidate.check_macho(fat + b"\0" * 4 + binary, platform)
            with self.assertRaises(ValueError):
                candidate.check_macho(fat + binary, platform)
            with self.assertRaises(ValueError):
                candidate.check_macho(binary, 7 if platform == 2 else 2)
        for bad in (b"", b"fixture", header, header + struct.pack("<6I", 0x32, 0, 2, 0, 0, 0)):
            with self.subTest(binary=bad), self.assertRaises(ValueError):
                candidate.check_macho(bad, 2)

    def test_changed_bundle_is_rejected_before_extraction(self):
        with tempfile.TemporaryDirectory() as directory:
            archive = Path(directory) / "bad.zip"
            archive.write_bytes(b"not-the-qualified-bundle")
            with self.assertRaisesRegex(ValueError, "checksum mismatch"):
                candidate.verify_bundle(archive)

    def test_pin_never_claims_release_ready(self):
        pin = json.loads((candidate.HERE / "candidate-lock.json").read_text())
        self.assertIs(pin["releaseReady"], False)
        for key in ("bundleSHA256", "frameworkSHA256", "fileInventorySHA256"):
            self.assertRegex(pin[key], r"^[a-f0-9]{64}$")

    def test_real_returned_candidate(self):
        if BUNDLE is None:
            self.skipTest("Pass --bundle to check the actual returned SDK")
        framework, evidence, inventory = candidate.verify_bundle(BUNDLE)
        self.assertGreater(len(framework), 1000000)
        from build_sdk import REQUIRED_TESTS
        # Upstream adds tests beyond the mandatory named qualification set;
        # verify_bundle already validates every required name and result.
        self.assertGreaterEqual(json.loads(evidence["native-tests.json"])["tests"], len(REQUIRED_TESTS))
        self.assertGreater(len(json.loads(inventory)), 200)
        with tempfile.TemporaryDirectory() as directory:
            vendor = Path(directory) / "Vendor"
            # A pre-existing cache must not be overwritten.
            vendor.mkdir()
            with patch.object(candidate, "VENDOR", vendor), \
                    patch.object(candidate, "verify_bundle", return_value=(framework, evidence, inventory)):
                with self.assertRaisesRegex(ValueError, "already exists"):
                    candidate.install(BUNDLE)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--bundle", type=Path)
    args, remaining = parser.parse_known_args()
    BUNDLE = args.bundle
    unittest.main(argv=[sys.argv[0], *remaining])
