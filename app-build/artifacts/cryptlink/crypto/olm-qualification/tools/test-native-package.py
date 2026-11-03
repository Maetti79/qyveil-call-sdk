"""Regression: host source tests cannot qualify an older packaged iOS core."""
import hashlib
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest

spec = importlib.util.spec_from_file_location("native_package", Path(__file__).with_name("verify-native-package.py"))
verifier = importlib.util.module_from_spec(spec)
spec.loader.exec_module(verifier)


class PackageConsistency(unittest.TestCase):
    def test_stale_sources_and_archives_are_rejected(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            crate, module = root / "crate", root / "module"
            (crate / "src").mkdir(parents=True)
            (crate / "Cargo.toml").write_text("package")
            (crate / "Cargo.lock").write_text("locked")
            (crate / "src/pq.rs").write_text("current dispatcher")
            data = b"!<arch>\nFileStatus pending_file_version ProcessControl control_processing_version ReserveRenewal renewal_reservation_version"
            record = {"source_sha256": {
                str(p.relative_to(crate)): hashlib.sha256(p.read_bytes()).hexdigest()
                for p in crate.rglob("*") if p.is_file()
            }, "files": {}}
            for variant in ("ios-arm64", "ios-arm64-simulator"):
                name = f"{variant}/libqyveil_olm_qualification.a"
                destination = module / "QyveilOlm.xcframework" / name
                destination.parent.mkdir(parents=True)
                destination.write_bytes(data)
                record["files"][name] = hashlib.sha256(data).hexdigest()
            evidence = module / "build-evidence.json"
            evidence.write_text(json.dumps(record))
            verifier.verify(crate, module)
            (crate / "src/pq.rs").write_text("updated dispatcher")
            with self.assertRaisesRegex(ValueError, "stale"):
                verifier.verify(crate, module)
            (crate / "src/pq.rs").write_text("current dispatcher")
            for variant in ("ios-arm64", "ios-arm64-simulator"):
                name = f"{variant}/libqyveil_olm_qualification.a"
                destination = module / "QyveilOlm.xcframework" / name
                destination.write_bytes(b"old archive")
                with self.assertRaisesRegex(ValueError, "hash mismatch"):
                    verifier.verify(crate, module)
                record["files"][name] = hashlib.sha256(b"old archive").hexdigest()
                evidence.write_text(json.dumps(record))
                with self.assertRaisesRegex(ValueError, "lacks"):
                    verifier.verify(crate, module)
                destination.write_bytes(data)
                record["files"][name] = hashlib.sha256(data).hexdigest()
                evidence.write_text(json.dumps(record))
            verifier.verify(crate, module)


if __name__ == "__main__":
    unittest.main()
