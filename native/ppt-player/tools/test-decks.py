"""Plays the two test decks in fixtures/ with our player (workflow "PPT Player", input "decks").

  python test-decks.py run <folder with probe and host> <out>
  python test-decks.py report <out of Linux> <out of Windows> <out>

`run` exports every slide at rest and plays every step and transition; it needs only Python.
`report` compares the two systems' pictures with compare.py's measures, makes the contact sheets and
writes one CSV line per slide; it needs numpy and Pillow.
"""

import csv
import json
import os
import posixpath
import re
import subprocess
import sys
import threading
import time
import zipfile
from pathlib import Path
from xml.etree import ElementTree

ROOT = Path(__file__).resolve().parents[3]
DECKS = ("all-effects", "smartart-charts")
LIMIT_SECS = 40 * 60
A = "{http://schemas.openxmlformats.org/drawingml/2006/main}"
P = "{http://schemas.openxmlformats.org/presentationml/2006/main}"
R = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}"


def peak_mb(process):
    """Waits for the process and gives the most memory it held, in MB."""
    if os.name == "nt":
        import ctypes
        from ctypes import wintypes

        class Counters(ctypes.Structure):
            _fields_ = [("cb", wintypes.DWORD), ("faults", wintypes.DWORD)] + [
                (name, ctypes.c_size_t) for name in
                ("peak", "now", "peak_paged", "paged", "peak_nonpaged", "nonpaged", "file", "peak_file")]

        process.wait()
        counters = Counters(cb=ctypes.sizeof(Counters))
        if not ctypes.windll.kernel32.K32GetProcessMemoryInfo(
                wintypes.HANDLE(int(process._handle)), ctypes.byref(counters), counters.cb):
            return None
        return round(counters.peak / 2**20)
    _, status, usage = os.wait4(process.pid, 0)
    process.returncode = os.waitstatus_to_exitcode(status)
    return round(usage.ru_maxrss / 1024)


def measured(command, stdout):
    start = time.monotonic()
    with open(stdout, "wb") as out, open(f"{stdout}.stderr", "wb") as err:
        process = subprocess.Popen(command, stdout=out, stderr=err)
        timer = threading.Timer(LIMIT_SECS, process.kill)
        timer.start()
        try:
            memory = peak_mb(process)
        finally:
            timer.cancel()
    text = Path(f"{stdout}.stderr").read_text(encoding="utf-8", errors="replace")
    return {"code": process.returncode, "secs": round(time.monotonic() - start, 1), "peak_mb": memory,
            "stderr": text[-2000:]}


def read_steps(folder):
    path = folder / "steps.jsonl"
    return [json.loads(line) for line in path.read_text().splitlines()] if path.exists() else []


def run(bin_dir, out):
    exe = ".exe" if os.name == "nt" else ""
    for deck in DECKS:
        file = ROOT / "fixtures" / f"{deck}.pptx"
        folder = out / deck
        (folder / "steps").mkdir(parents=True, exist_ok=True)
        export = measured([bin_dir / f"ppt-player-host{exe}", "export", file, folder, "1920"],
                          folder / "export.json")
        print(deck, "export", export, flush=True)
        plays, first = [], 1
        while first:
            play = measured([bin_dir / f"ppt-player-probe{exe}", file, "--out", folder / "steps",
                             "--steps", str(first)], folder / "probe.log")
            print(deck, "steps from slide", first, play, flush=True)
            plays.append(dict(play, first=first))
            done = read_steps(folder / "steps")
            # After a crash or a hang, go on behind the slide it stopped in.
            stopped = (done[-1]["slide"] + 1 if done else first) if play["code"] else 0
            first = max(stopped, first + 1) if stopped and len(plays) < 10 else 0
        (folder / "run.json").write_text(json.dumps({"export": export, "plays": plays}, indent=1))


def slide_texts(deck):
    """(title, other texts) of every slide, in show order."""
    def xml(name):
        return ElementTree.fromstring(z.read(name))

    with zipfile.ZipFile(ROOT / "fixtures" / f"{deck}.pptx") as z:
        targets = {r.get("Id"): r.get("Target") for r in xml("ppt/_rels/presentation.xml.rels")}
        slides = []
        for entry in xml("ppt/presentation.xml").iter(f"{P}sldId"):
            title, others = "", []
            for shape in xml(posixpath.join("ppt", targets[entry.get(f"{R}id")])).iter(f"{P}sp"):
                text = " ".join("".join(t.text or "" for t in p.iter(f"{A}t")) for p in shape.iter(f"{A}p")).strip()
                holder = shape.find(f"{P}nvSpPr/{P}nvPr/{P}ph")
                if holder is not None and holder.get("type") in ("title", "ctrTitle") and not title:
                    title = text
                elif text:
                    others.append(text)
            slides.append((title, others))
    return slides


def sheets(tiles, columns, rows, size, out, name):
    """Saves `tiles` (label, list of picture paths) on sheets of columns x rows."""
    from PIL import Image, ImageDraw

    w, h = size
    per = columns * rows
    for page, at in enumerate(range(0, len(tiles), per), 1):
        batch = tiles[at:at + per]
        across = max(len(paths) for _, paths in batch)
        sheet = Image.new("RGB", (columns * (across * w + 8), rows * (h + 16)), (128, 128, 128))
        draw = ImageDraw.Draw(sheet)
        for i, (label, paths) in enumerate(batch):
            x, y = (i % columns) * (across * w + 8), (i // columns) * (h + 16)
            draw.text((x + 3, y + 3), label, fill=(255, 255, 255))
            for k, path in enumerate(paths):
                if path.exists():
                    sheet.paste(Image.open(path).convert("RGB").resize(size), (x + k * w, y + 16))
        sheet.save(out / f"{name}-{page:02}.png")


def empty_body(picture):
    """True when nothing stands below the title: every pixel there is like its row's first."""
    body = picture[picture.shape[0] * 14 // 100:].astype(int)
    return float((abs(body - body[:, :1]).max(axis=2) > 8).mean()) < 0.001


def report(linux, windows, out):
    import numpy as np
    from PIL import Image

    from compare import ssim

    out.mkdir(parents=True, exist_ok=True)
    systems = {"linux": linux, "windows": windows}
    for deck in DECKS:
        texts = slide_texts(deck)
        rows = [{"slide": n, "title": title, "texts": " | ".join(others)[:200]}
                for n, (title, others) in enumerate(texts, 1)]
        pictures = {}
        for system, base in systems.items():
            folder = base / deck
            export = json.loads((folder / "export.json").read_text(encoding="utf-8") or "{}")
            deck_report = json.loads((folder / "steps" / "deck.json").read_text(encoding="utf-8"))
            steps = read_steps(folder / "steps")
            pictures[system] = [folder / "_export" / f"Slide{n}.png" for n in range(1, len(texts) + 1)]
            print(deck, system, (folder / "run.json").read_text())
            print("fonts", [(f["requested"], f["resolved_family"]) for f in deck_report["fonts"]])
            for n, row in enumerate(rows, 1):
                mine = [s for s in steps if s["slide"] == n]
                row[f"{system}_missing_picture"] = int(not pictures[system][n - 1].exists())
                row[f"{system}_steps"] = " ".join(
                    f"{'T' if s['transition'] else 'S'}{s['step']}:{s['changes']}/{s['frames']}"
                    for s in mine if s["transition"] or s["playing"] or s["changes"] > 1)
                row[f"{system}_first_ms"] = round(max((s["first_frame_ms"] for s in mine), default=0), 1)
                row[f"{system}_median_ms"] = round(max((s["median_ms"] for s in mine), default=0), 1)
                row[f"{system}_max_ms"] = round(max((s["max_ms"] for s in mine), default=0), 1)
                row[f"{system}_over_16_7"] = sum(s["over_16_7ms"] for s in mine)
                row[f"{system}_played"] = int(bool(mine))
                row[f"{system}_sound"] = int(any(s["sound"] for s in mine))
                row[f"{system}_notices"] = " | ".join(
                    i["text"] for i in export.get("report", []) if i["slide"] == n)
                row[f"{system}_unsupported"] = " | ".join(
                    i["detail"] for i in deck_report["unsupported"] if i["slide"] == n)
            print("notices for the whole deck", [i for i in export.get("report", []) if i["slide"] == 0])
            sheets([(f"slide {n}", [path]) for n, path in enumerate(pictures[system], 1)], 4, 6, (400, 225),
                   out, f"{deck}-{system}-slides")
            strips = [(f"slide {s['slide']} {'transition' if s['transition'] else 'step ' + str(s['step'])}"
                       f"  changes {s['changes']}/{s['frames']}",
                       [folder / "steps" /
                        f"s{s['slide']:03}-{s['step']:02}{'-in' if s['transition'] else ''}-{k}.png"
                        for k in range(5)])
                      for s in steps if s["transition"] or s["playing"]]
            sheets(strips, 2, 15, (192, 108), out, f"{deck}-{system}-steps")

        for n, row in enumerate(rows):
            a, b = pictures["linux"][n], pictures["windows"][n]
            if a.exists() and b.exists():
                x, y = (np.asarray(Image.open(p).convert("RGB")) for p in (a, b))
                row["difference"] = round(float(np.abs(x.astype(np.int16) - y).mean()), 3)
                row["ssim"] = round(ssim(x, y), 4)
                row["empty_body"] = int(empty_body(x))
        with open(out / f"{deck}.csv", "w", newline="", encoding="utf-8") as f:
            table = csv.DictWriter(f, fieldnames=list(dict.fromkeys(k for row in rows for k in row)))
            table.writeheader()
            table.writerows(rows)


if __name__ == "__main__":
    command, paths = sys.argv[1], [Path(p).resolve() for p in sys.argv[2:]]
    assert re.fullmatch("run|report", command) and len(paths) == {"run": 2, "report": 3}[command], __doc__
    {"run": run, "report": report}[command](*paths)
    if command == "run":
        # A run that did not see every slide is not a result.
        for deck in DECKS:
            count = len(slide_texts(deck))
            exported = len(list((paths[1] / deck / "_export").glob("Slide*.png")))
            played = {s["slide"] for s in read_steps(paths[1] / deck / "steps")}
            print(f"{deck}: {count} slides, {exported} exported, {len(played)} played")
            assert exported == count, "slides without a picture"
