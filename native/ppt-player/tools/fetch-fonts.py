"""Fetch the open stand-in fonts and write the manifest DeckCraft builds them in from.

Usage: fetch-fonts.py <dir>, then build with CRAFT_FONTS_DIR=<dir>. Font licences go to <dir>/licences.
"""

import hashlib
import io
import sys
import tarfile
import time
import urllib.request
from pathlib import Path

GOOGLE = "https://raw.githubusercontent.com/google/fonts/d50d12f162efc7bde4ce60f64b03949c56c9f317/ofl/"
LIBERATION = (
    "https://github.com/liberationfonts/liberation-fonts/files/7261482/liberation-fonts-ttf-2.1.5.tar.gz",
    "7191c669bf38899f73a2094ed00f7b800553364f90e2637010a69c0e268f25d0",
)
FILES = {
    "carlito/Carlito-Regular.ttf": "f6418f708baede9789daef5d458c0f53d2a888af9820e8062934e504fedc6595",
    "carlito/Carlito-Bold.ttf": "bb5d20f79b82599ec72983597437373a80f2d2085fa91fc144fd74e876a594db",
    "carlito/Carlito-Italic.ttf": "0b019225e58d702bfedcbd35c21696769f8ee115cb6343f84c2f240312450d1c",
    "carlito/Carlito-BoldItalic.ttf": "b32928186c119599e03ca6a1ffc680fdcb7fac95772f4b95d989cf6cd3861517",
    "carlito/OFL.txt": "58402f82a7c332a700294988fe7554fbb0a63a8d27ccc1ee3bbc640311990a00",
    "caladea/Caladea-Regular.ttf": "f1e899278b7b4491aba5b6a8253c4b04c050cc59b21865be5c37559a775153cd",
    "caladea/Caladea-Bold.ttf": "ae3cb2dcbc925809dd29d2a44e9802211cab66be541bacbfc9c08c74b27c3742",
    "caladea/Caladea-Italic.ttf": "4359a8e24f748b6447b1ff6d7a174febe70961d29f8bb8634b56dacd740a3deb",
    "caladea/Caladea-BoldItalic.ttf": "ccabaa7b7e2fdf253d2b1a5fa699dd8a3df8d835a9eb285ad82631a677eb76c0",
    "caladea/OFL.txt": "ccdab61d371d8c8683a128a92cd7d498dbdb1d37689f7cb21f1bf6b16658d213",
}
STYLES = {"Regular": "Regular", "Bold": "Bold", "Italic": "Italic", "BoldItalic": "Bold Italic"}


def download(url, tries=5):
    request = urllib.request.Request(url, headers={"User-Agent": "font-fetch"})
    for attempt in range(1, tries + 1):
        try:
            with urllib.request.urlopen(request, timeout=60) as response:
                return response.read()
        except OSError as error:  # the hosts answer 503 under load
            if attempt == tries:
                raise
            print(f"{url}: {error}, trying again")
            time.sleep(5 * attempt)


def fetch(url, sha256):
    data = download(url)
    got = hashlib.sha256(data).hexdigest()
    if got != sha256:
        sys.exit(f"{url}: sha256 is {got}, expected {sha256}")
    return data


def main(out):
    (out / "fonts").mkdir(parents=True, exist_ok=True)
    (out / "licences").mkdir(exist_ok=True)
    files = {name.split("/")[1]: fetch(GOOGLE + name, sha) for name, sha in FILES.items() if name.endswith(".ttf")}
    for family in ("carlito", "caladea"):
        text = fetch(GOOGLE + f"{family}/OFL.txt", FILES[f"{family}/OFL.txt"])
        (out / "licences" / f"{family}-OFL.txt").write_bytes(text)
    with tarfile.open(fileobj=io.BytesIO(fetch(*LIBERATION))) as archive:
        for member in archive.getmembers():
            name = member.name.rsplit("/", 1)[-1]
            if name.endswith(".ttf"):
                files[name] = archive.extractfile(member).read()
            elif name == "LICENSE":
                (out / "licences" / "liberation-OFL.txt").write_bytes(archive.extractfile(member).read())

    lines = []
    for name, data in sorted(files.items()):
        (out / "fonts" / name).write_bytes(data)
        family, style = name.removesuffix(".ttf").split("-")
        family = family.replace("Liberation", "Liberation ")
        lines.append(f"{family} | {STYLES[style]} | fonts/{name} | Latn | OFL-1.1\n")
    (out / "fonts" / "manifest.txt").write_text("".join(lines), encoding="utf-8")
    print(f"{len(files)} fonts, {sum(map(len, files.values())) / 1e6:.1f} MB")


if __name__ == "__main__":
    main(Path(sys.argv[1]))
