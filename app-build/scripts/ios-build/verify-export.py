"""Validate the exact exported source snapshot before installing dependencies."""
import hashlib
import json
from pathlib import Path
import subprocess
import sys

root = Path(__file__).resolve().parents[2]
inventory = json.loads((root / "build-input-sha256.json").read_text())
assert inventory["schema"] == 1
for name, expected in inventory["files"].items():
    path = root / name
    assert path.resolve().is_relative_to(root), "Unsafe build input path"
    assert path.is_file() and not path.is_symlink(), "Missing input: " + name
    assert hashlib.sha256(path.read_bytes()).hexdigest() == expected, "Changed input: " + name
print(f"Verified {len(inventory['files'])} exported build inputs")
subprocess.run([sys.executable, str(root / "scripts/ios-build/test-export.py")], cwd=root, check=True)
