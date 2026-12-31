"""Copies or bundles the third-party licence texts for ppt-player.

Usage:
  library-licences.py <folder>
      Copy the SVG library licence files into <folder>/<crate>-<version>/.
  library-licences.py --bundle <out-file> --fonts <fonts-dir>
      Write one combined LICENSES.txt for the installer: symphonia (MPL-2.0 with source URL),
      SVG libraries, fallback font crates, built-in stand-in fonts (OFL-1.1 from fetch-fonts.py),
      and the full third-party Rust crate inventory.
"""

import argparse
import hashlib
import json
import pathlib
import shutil
import subprocess
import sys
import time
import urllib.request

MANIFEST = pathlib.Path(__file__).resolve().parent.parent / "Cargo.toml"
SVG_CRATES = {"resvg", "usvg", "tiny-skia", "tiny-skia-path"}
FONT_LICENCES = ("carlito-OFL.txt", "caladea-OFL.txt", "liberation-OFL.txt")
SYMPHONIA_LICENSE_SHA256 = {
    "0.5.5": "c76f740d1521b9bed9ca7a04ad526c310493c62621b1341d623b431736533b30",
}


def fetch_text(url: str, expected_sha256: str | None = None, tries: int = 5) -> str:
    req = urllib.request.Request(url, headers={"User-Agent": "bridgecast-licence-bundle"})
    for attempt in range(1, tries + 1):
        try:
            with urllib.request.urlopen(req, timeout=60) as resp:
                data = resp.read()
            if expected_sha256:
                got = hashlib.sha256(data).hexdigest()
                if got != expected_sha256:
                    sys.exit(f"{url}: sha256 is {got}, expected {expected_sha256}")
            return data.decode("utf-8", errors="replace")
        except OSError as err:
            if attempt == tries:
                raise
            print(f"{url}: {err}, retrying", file=sys.stderr)
            time.sleep(5 * attempt)
    sys.exit(f"failed to fetch {url}")


def cargo_metadata():
    return json.loads(
        subprocess.check_output(
            ["cargo", "metadata", "--locked", "--format-version", "1", "--manifest-path", str(MANIFEST)]
        )
    )


def licence_files(package, recursive=False):
    root = pathlib.Path(package["manifest_path"]).parent
    if not recursive:
        return sorted(p for p in root.glob("LICENSE*") if p.is_file())
    found = set()
    for pat in ("*LICENSE*", "*LICENCE*", "*OFL*"):
        for p in root.rglob(pat):
            if p.is_file():
                found.add(p)
    return sorted(found)


def copy_svg_licences(out: pathlib.Path):
    meta = cargo_metadata()
    wanted = set(SVG_CRATES)
    for package in meta["packages"]:
        if package["name"] not in wanted:
            continue
        texts = licence_files(package)
        if not texts:
            sys.exit(f"no licence text in {package['name']}")
        target = out / f"{package['name']}-{package['version']}"
        target.mkdir(parents=True, exist_ok=True)
        for text in texts:
            shutil.copy(text, target / text.name)
        wanted.discard(package["name"])
    if wanted:
        sys.exit(f"not in the dependency tree: {sorted(wanted)}")


def write_bundle(out_file: pathlib.Path, fonts_dir: pathlib.Path):
    meta = cargo_metadata()
    by_name = {p["name"]: p for p in meta["packages"]}
    parts = [
        "Bridgecast PPT Player (ppt-player-host) - Third-Party Licences and Notices\n"
        "==========================================================================\n\n"
        "This file lists the third-party libraries and built-in stand-in fonts shipped\n"
        "inside ppt-player-host.exe.\n"
    ]

    # 1. Symphonia (MPL-2.0, unmodified, with source code locations)
    symphonia_pkgs = sorted(
        (p for p in meta["packages"] if p["name"] == "symphonia" or p["name"].startswith("symphonia-")),
        key=lambda p: p["name"],
    )
    sym_root = by_name.get("symphonia")
    if not sym_root:
        sys.exit("symphonia not found in cargo metadata")
    sym_repo = sym_root.get("repository") or "https://github.com/pdeljanov/Symphonia"
    sym_ver = sym_root["version"]
    sym_texts = []
    for pkg in symphonia_pkgs:
        found = licence_files(pkg)
        if found:
            sym_texts = found
            break
    parts.append(
        "\n==========================================================================\n"
        "1. SYMPHONIA AUDIO DECODER (MPL-2.0)\n"
        "==========================================================================\n\n"
        "The following Symphonia crates are included unmodified under the Mozilla\n"
        "Public License 2.0 (MPL-2.0):\n"
        + "".join(f"  - {p['name']} {p['version']}\n" for p in symphonia_pkgs)
        + "\nSource code for the unmodified Symphonia libraries is available at:\n"
        + f"  - Repository: {sym_repo}\n"
        + f"  - Crates.io:  https://crates.io/crates/symphonia/{sym_ver}\n"
    )
    if sym_texts:
        for text in sym_texts:
            parts.append(f"\n--- {sym_root['name']} {sym_ver} ({text.name}) ---\n")
            parts.append(text.read_text(encoding="utf-8", errors="replace").strip() + "\n")
    else:
        # Symphonia 0.5.x keeps LICENSE at the workspace root and omits it from the crate tarball.
        lic_url = f"https://raw.githubusercontent.com/pdeljanov/Symphonia/v{sym_ver}/LICENSE"
        mpl_text = fetch_text(lic_url, SYMPHONIA_LICENSE_SHA256.get(sym_ver))
        parts.append(f"\n--- symphonia {sym_ver} (LICENSE from {lic_url}) ---\n")
        parts.append(mpl_text.strip() + "\n")

    # 2. SVG rendering libraries (resvg / usvg / tiny-skia / tiny-skia-path)
    parts.append(
        "\n==========================================================================\n"
        "2. SVG RENDERING LIBRARIES\n"
        "==========================================================================\n"
    )
    for name in sorted(SVG_CRATES):
        pkg = by_name.get(name)
        if not pkg:
            sys.exit(f"not in the dependency tree: {name}")
        texts = licence_files(pkg)
        if not texts:
            sys.exit(f"no licence text in {name}")
        repo = pkg.get("repository") or ""
        lic = pkg.get("license") or "(see text below)"
        parts.append(f"\n--- {pkg['name']} {pkg['version']} ({lic}) {repo} ---\n")
        for text in texts:
            parts.append(f"\n[{text.name}]\n")
            parts.append(text.read_text(encoding="utf-8", errors="replace").strip() + "\n")

    # 3. Fallback font crates (epaint_default_fonts, if present)
    epaint = by_name.get("epaint_default_fonts")
    if epaint:
        parts.append(
            "\n==========================================================================\n"
            "3. FALLBACK FONT CRATE (epaint_default_fonts)\n"
            "==========================================================================\n"
            f"\n{epaint['name']} {epaint['version']} ({epaint.get('license') or 'MIT OR Apache-2.0'})\n"
            f"Repository: {epaint.get('repository') or 'https://github.com/storytold/egui'}\n"
        )
        for text in licence_files(epaint, recursive=True):
            rel = text.relative_to(pathlib.Path(epaint["manifest_path"]).parent)
            parts.append(f"\n[{rel.as_posix()}]\n")
            parts.append(text.read_text(encoding="utf-8", errors="replace").strip() + "\n")

    # 4. Built-in stand-in fonts (fetched by fetch-fonts.py, SIL OFL-1.1)
    manifest_file = fonts_dir / "fonts" / "manifest.txt"
    licences_dir = fonts_dir / "licences"
    if not manifest_file.is_file():
        sys.exit(f"missing stand-in font manifest: {manifest_file}")
    for needed in FONT_LICENCES:
        if not (licences_dir / needed).is_file():
            sys.exit(f"missing stand-in font licence: {licences_dir / needed}")
    parts.append(
        "\n==========================================================================\n"
        "4. BUILT-IN STAND-IN FONTS (SIL OPEN FONT LICENSE 1.1)\n"
        "==========================================================================\n\n"
        "Carlito, Caladea and the Liberation font families are built into\n"
        "ppt-player-host.exe as open stand-ins under the SIL Open Font License 1.1:\n\n"
        + manifest_file.read_text(encoding="utf-8").strip()
        + "\n"
    )
    for lic_file in sorted(licences_dir.glob("*.txt")):
        parts.append(f"\n--- {lic_file.name} ---\n")
        parts.append(lic_file.read_text(encoding="utf-8", errors="replace").strip() + "\n")

    # 5. Complete third-party Rust crate inventory
    third_party = sorted(
        (p for p in meta["packages"] if p["name"] != "ppt-player"),
        key=lambda p: (p["name"], p["version"]),
    )
    parts.append(
        "\n==========================================================================\n"
        f"5. ALL THIRD-PARTY RUST LIBRARIES ({len(third_party)} CRATES)\n"
        "==========================================================================\n\n"
    )
    for p in third_party:
        lic = p.get("license") or "(see package)"
        repo = p.get("repository") or p.get("homepage") or ""
        suffix = f" | {repo}" if repo else ""
        parts.append(f"- {p['name']} {p['version']} | {lic}{suffix}\n")

    out_file.parent.mkdir(parents=True, exist_ok=True)
    content = "".join(parts)
    out_file.write_text(content, encoding="utf-8", newline="\n")
    print(
        f"wrote {out_file} ({len(content.encode('utf-8'))} bytes, "
        f"{len(third_party)} crates, {len(list(licences_dir.glob('*.txt')))} font licences)"
    )


def main():
    parser = argparse.ArgumentParser(description="Copy or bundle ppt-player third-party licences.")
    parser.add_argument("folder", nargs="?", help="Destination folder for SVG library licences.")
    parser.add_argument("--bundle", help="Write one combined LICENSES.txt file to this path.")
    parser.add_argument("--fonts", help="Stand-in fonts folder from fetch-fonts.py (required with --bundle).")
    args = parser.parse_args()

    if args.bundle:
        if not args.fonts:
            sys.exit("--bundle requires --fonts <dir>")
        write_bundle(pathlib.Path(args.bundle), pathlib.Path(args.fonts))
    elif args.folder:
        copy_svg_licences(pathlib.Path(args.folder))
    else:
        parser.error("pass <folder> or --bundle <out-file> --fonts <fonts-dir>")


if __name__ == "__main__":
    main()
