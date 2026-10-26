import importlib.util
import json
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import unittest

spec = importlib.util.spec_from_file_location("export_source", Path(__file__).with_name("export-source.py"))
export_source = importlib.util.module_from_spec(spec)
spec.loader.exec_module(export_source)


class ExportPolicy(unittest.TestCase):
    def test_required_sources(self):
        for name in ("artifacts/cryptlink/app.json", "artifacts/cryptlink/modules/cryptlink-guard/ios/Privacy.swift",
                     "artifacts/cryptlink/crypto/olm-qualification/Cargo.lock", "patches/rust/core-models-0.0.7/Cargo.toml",
                     "artifacts/cryptlink/crypto/mls-qualification/transport/qr-runtime.ts",
                     "lib/transport-protocol/src/index.ts", "scripts/ios-build/github-workflow.yml"):
            self.assertTrue(export_source.allowed(name), name)

    def test_secrets_caches_and_unrelated_data(self):
        for name in ("artifacts/cryptlink/.env", "artifacts/cryptlink/.env.local",
                     "artifacts/cryptlink/key.p8", "artifacts/cryptlink/distribution.p12",
                     "artifacts/cryptlink/modules/guard/ios/key.pem",
                     "artifacts/cryptlink/modules/call/ios/Vendor/key.txt",
                     "artifacts/cryptlink/crypto/olm-qualification/target/release/private.a",
                     "artifacts/cryptlink/modules/ratchet/ios/library.a",
                     "artifacts/cryptlink/ios/Pods/file.swift", "artifacts/cryptlink/.cache/file",
                     ".replit", "attached_assets/private.txt", ".agents/memory/MEMORY.md",
                     "artifacts/api-server/src/index.ts", "node_modules/file",
                     "artifacts/cryptlink/crypto/mls-qualification/transport/test.txt"):
            self.assertFalse(export_source.allowed(name), name)

    def test_export_includes_app_alias_imports(self):
        """Router screens are bundled even if no navigation button opens them."""
        root = export_source.ROOT
        inventory = root / "build-input-sha256.json"
        if inventory.is_file():
            # A private GitHub snapshot lives below the repository's app-build/
            # directory; git ls-files there would return repository-prefixed paths.
            names = list(json.loads(inventory.read_text())["files"])
        else:
            names = subprocess.check_output(
                ["git", "ls-files", "--cached", "--others", "--exclude-standard", "-z"], cwd=root
            ).decode().split("\0")
        app = root / "artifacts/cryptlink"
        missing = []
        for name in sorted(set(filter(None, names))):
            if not name.startswith("artifacts/cryptlink/") or not export_source.allowed(name):
                continue
            if Path(name).suffix not in {".ts", ".tsx", ".js", ".jsx", ".mjs"}:
                continue
            for match in re.finditer(r"""(?:from\s*|import\s*\(\s*|require\s*\(\s*)['"](@/[^'"]+)['"]""",
                                     (root / name).read_text()):
                target = app / match.group(1)[2:]
                candidates = [target]
                for platform in ("", ".ios", ".native", ".web"):
                    for suffix in (".ts", ".tsx", ".js", ".jsx", ".json"):
                        candidates.extend((Path(str(target) + platform + suffix),
                                           target / ("index" + platform + suffix)))
                if not any(p.is_file() and export_source.allowed(p.relative_to(root).as_posix())
                           for p in candidates):
                    missing.append(f"{name}: {match.group(1)}")
        self.assertEqual(missing, [], "App imports missing from exported sources")

    def test_workflow_no_signing_or_automatic_build(self):
        workflow = Path(__file__).with_name("github-workflow.yml").read_text()
        build = Path(__file__).with_name("build-unsigned.sh").read_text()
        self.assertIn("workflow_dispatch:", workflow)
        self.assertNotIn("\n  push:", workflow)
        self.assertNotIn("\n  pull_request:", workflow)
        self.assertIn("github.event.repository.private == true", workflow)
        self.assertIn("CODE_SIGNING_ALLOWED=NO", build)
        self.assertNotIn("-allowProvisioningUpdates", build)
        self.assertNotIn("-exportArchive", build)
        self.assertIn("--locked", Path(__file__).with_name("build-rust-macos.sh").read_text())

    def test_runner_context_not_used_in_job_environment(self):
        workflow = Path(__file__).with_name("github-workflow.yml").read_text()
        job_environment = workflow.split("    env:\n", 1)[1].split("    steps:\n", 1)[0]
        self.assertNotIn("${{ runner.", job_environment)
        # Output falls back to the shell RUNNER_TEMP inside the build step.
        build = Path(__file__).with_name("build-unsigned.sh").read_text()
        self.assertIn('${RUNNER_TEMP:-/tmp}/qyveil-unsigned', build)

    def test_deployment_target_meets_expo_57_without_lowering_newer_targets(self):
        script = Path(__file__).with_name("build-unsigned.sh").read_text()
        code = script.split("python3 - <<'PY'\n", 1)[1].split("\nPY", 1)[0]
        for previous, expected in [(None, "16.4"), ("16.0", "16.4"), ("15.1", "16.4"),
                                   ("16.4", "16.4"), ("16.4.1", "16.4.1"), ("17.0", "17.0")]:
            with self.subTest(previous=previous), tempfile.TemporaryDirectory() as directory:
                props = Path(directory) / "ios/Podfile.properties.json"
                props.parent.mkdir()
                value = {"unrelatedSetting": "preserve"}
                if previous is not None:
                    value["ios.deploymentTarget"] = previous
                props.write_text(json.dumps(value))
                subprocess.run([sys.executable, "-c", code], cwd=directory, check=True)
                result = json.loads(props.read_text())
                self.assertEqual(result["ios.deploymentTarget"], expected)
                self.assertEqual(result["unrelatedSetting"], "preserve")
        rust = Path(__file__).with_name("build-rust-macos.sh").read_text()
        self.assertIn("IPHONEOS_DEPLOYMENT_TARGET=16.4", rust)


if __name__ == "__main__":
    unittest.main()
