#!/usr/bin/env python3
"""Real file/hash and podspec tests; not an Apple compilation or device test."""
import hashlib
import json
from pathlib import Path
import plistlib
import shutil
import subprocess
import tempfile
import unittest

from prepare_build_package import HERE, VENDOR, PROFILE, PLIST, SYMBOL_ROOTS, verify_files
from test_candidate_wiring import DSL, RUBY


@unittest.skipUnless(RUBY, "Ruby required for the strict CocoaPods DSL fixture")
class ReducedPackage(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.temp = tempfile.TemporaryDirectory()
        app = Path(cls.temp.name) / "artifacts/cryptlink"
        cls.ios = app / "modules/qyveil-call-candidate/ios"
        cls.vendor = cls.ios / "Vendor"
        cls.ios.mkdir(parents=True)
        shutil.copytree(VENDOR, cls.vendor)
        shutil.copyfile(VENDOR.parent / "QyveilCallCandidate.podspec",
                        cls.ios / "QyveilCallCandidate.podspec")
        shutil.copyfile(VENDOR.parent.parent / "integration-build.json",
                        cls.ios.parent / "integration-build.json")
        qualification = app / "crypto/call-qualification"
        (qualification / "patches").mkdir(parents=True)
        for name in ("candidate-lock.json", "build-package-lock.json",
                     "patches/preserve-discard-policy.diff"):
            shutil.copyfile(HERE / name, qualification / name)

    @classmethod
    def tearDownClass(cls):
        cls.temp.cleanup()

    def podspec(self):
        return subprocess.run([RUBY, "-e", DSL, str(self.ios / "QyveilCallCandidate.podspec")],
                              capture_output=True, text=True)

    def changed(self, name, contents):
        target = self.vendor / name
        before = target.read_bytes()
        try:
            target.write_bytes(contents)
            self.assertNotEqual(self.podspec().returncode, 0, name)
        finally:
            target.write_bytes(before)

    def test_reduced_profile_passes_real_hash_checks_and_podspec(self):
        inventory = json.loads((self.vendor / "file-sha256.json").read_bytes())
        verify_files(self.vendor, inventory, {"candidate-lock.json", "file-sha256.json",
                     "qualified-file-sha256.json", "build-package-lock.json"})
        result = self.podspec()
        self.assertEqual(result.returncode, 0, result.stderr)

    def test_original_executable_hashes_preserved_only_symbols_and_plist_differ(self):
        original = json.loads((self.vendor / "qualified-file-sha256.json").read_bytes())
        current = json.loads((self.vendor / "file-sha256.json").read_bytes())
        profile = json.loads(PROFILE.read_bytes())
        removed = {name: digest for name, digest in original.items() if name.startswith(SYMBOL_ROOTS)}
        self.assertEqual(removed, profile["removedFiles"])
        self.assertEqual(set(original) - set(current), set(removed))
        for name in current:
            if name != PLIST:
                self.assertEqual(original[name], current[name], name)
        self.assertEqual(hashlib.sha256((self.vendor / "qualified-file-sha256.json").read_bytes()).hexdigest(),
                         profile["qualifiedInventorySHA256"])
        self.assertFalse(any(p.name == "dSYMs" for p in self.vendor.rglob("*")))
        info = plistlib.loads((self.vendor / PLIST).read_bytes())
        self.assertTrue(all("DebugSymbolsPath" not in lib for lib in info["AvailableLibraries"]))

    def test_modified_executable_rejected(self):
        self.changed("LiveKitWebRTC.xcframework/ios-arm64/LiveKitWebRTC.framework/LiveKitWebRTC", b"altered")

    def test_modified_plist_rejected(self):
        self.changed(PLIST, b"altered")

    def test_forged_reduced_manifest_rejected(self):
        self.changed("file-sha256.json", b"{}\n")

    def test_forged_profile_rejected(self):
        self.changed("build-package-lock.json", b"{}\n")

    def test_changed_original_provenance_rejected(self):
        self.changed("qualified-file-sha256.json", b"{}\n")

    def test_hidden_extra_file_rejected(self):
        target = self.vendor / ".untracked"
        try:
            target.write_text("extra")
            self.assertNotEqual(self.podspec().returncode, 0)
        finally:
            target.unlink()

    def test_symlink_rejected(self):
        target = self.vendor / ".symlink"
        try:
            target.symlink_to(self.vendor / "file-sha256.json")
            self.assertNotEqual(self.podspec().returncode, 0)
        finally:
            target.unlink()

    def test_missing_profile_marker_cannot_bypass_original_inventory(self):
        target = self.vendor / "build-package-lock.json"
        before = target.read_bytes()
        try:
            target.unlink()
            self.assertNotEqual(self.podspec().returncode, 0)
        finally:
            target.write_bytes(before)


if __name__ == "__main__":
    unittest.main()
