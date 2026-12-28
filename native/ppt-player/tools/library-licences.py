"""Copies the licence texts of the SVG libraries beside the probe: library-licences.py <folder>."""

import json
import pathlib
import shutil
import subprocess
import sys

manifest = pathlib.Path(__file__).resolve().parent.parent / "Cargo.toml"
out = pathlib.Path(sys.argv[1])
meta = json.loads(
    subprocess.check_output(
        ["cargo", "metadata", "--locked", "--format-version", "1", "--manifest-path", str(manifest)]
    )
)
wanted = {"resvg", "usvg", "tiny-skia", "tiny-skia-path"}
for package in meta["packages"]:
    if package["name"] not in wanted:
        continue
    texts = list(pathlib.Path(package["manifest_path"]).parent.glob("LICENSE*"))
    if not texts:
        sys.exit(f"no licence text in {package['name']}")
    target = out / f"{package['name']}-{package['version']}"
    target.mkdir(parents=True, exist_ok=True)
    for text in texts:
        shutil.copy(text, target / text.name)
    wanted.discard(package["name"])
if wanted:
    sys.exit(f"not in the dependency tree: {sorted(wanted)}")
