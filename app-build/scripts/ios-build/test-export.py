import importlib.util
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location("export_source", Path(__file__).with_name("export-source.py"))
export_source = importlib.util.module_from_spec(spec)
spec.loader.exec_module(export_source)


class ExportPolicy(unittest.TestCase):
    def test_required_sources(self):
        for name in ("artifacts/cryptlink/app.json", "artifacts/cryptlink/modules/cryptlink-guard/ios/Privacy.swift",
                     "artifacts/cryptlink/crypto/olm-qualification/Cargo.lock", "patches/rust/core-models-0.0.7/Cargo.toml",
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


if __name__ == "__main__":
    unittest.main()
