"""Compares our show of a deck with PowerPoint's video of it.

  python -I compare.py --probe ppt-player-probe.exe --deck deck.pptx --ref ref/reference.mp4 --out cmp

Our show is rendered to <out>/ours.mkv (lossless), or taken from --ours. Every quarter second it
reports the difference (mean absolute, 0-255), the structure similarity (SSIM, 1 is equal) and the
time offset at which the two fit best (positive: the reference is later). Needs numpy, Pillow,
ffmpeg.
"""

import argparse
import csv
import json
import os
import subprocess
import sys
import zlib

import numpy as np
from PIL import Image

FPS = 60
W, H = 1920, 1080
SMALL = (240, 135)
STEP = FPS // 4  # a moment every quarter second
FIT = f"fps={FPS},scale={W}:{H}:force_original_aspect_ratio=decrease,pad={W}:{H}:-1:-1:black"


def render(probe, deck, out, slide_secs):
    path = os.path.join(out, "ours.mkv")
    show = subprocess.Popen(
        [os.path.abspath(probe), deck, "--out", out, "--timeline", str(slide_secs)], stdout=subprocess.PIPE
    )
    encode = subprocess.run(
        ["ffmpeg", "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgba", "-s", f"{W}x{H}",
         "-r", str(FPS), "-i", "-", "-c:v", "libx264rgb", "-qp", "0", "-preset", "ultrafast", path],
        stdin=show.stdout,
    )
    if show.wait() or encode.returncode:
        sys.exit("rendering our show failed")
    return path


def decode(video, filters, size, channels):
    """The frames of `video` after `filters`, as an array."""
    pix = "gray" if channels == 1 else "rgb24"
    raw = subprocess.run(
        ["ffmpeg", "-v", "error", "-i", video, "-vf", filters, "-fps_mode", "passthrough",
         "-f", "rawvideo", "-pix_fmt", pix, "-"],
        stdout=subprocess.PIPE, check=True,
    ).stdout
    shape = (-1, size[1], size[0]) + ((3,) if channels == 3 else ())
    return np.frombuffer(raw, np.uint8).reshape(shape)


def small(video):
    return decode(video, f"{FIT},scale={SMALL[0]}:{SMALL[1]}", SMALL, 1).astype(np.int16)


def pick(video, frames):
    """Full-size RGB of the given frame numbers, by number, packed: a long show does not fit in memory otherwise."""
    wanted, got, size = set(frames), {}, W * H * 3
    stream = subprocess.Popen(
        ["ffmpeg", "-v", "error", "-i", video, "-vf", FIT, "-fps_mode", "passthrough",
         "-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
        stdout=subprocess.PIPE,
    )
    for n in range(max(wanted) + 1):
        raw = stream.stdout.read(size)
        if len(raw) < size:
            sys.exit(f"{video} ends before frame {n}")
        if n in wanted:
            got[n] = zlib.compress(raw, 1)
    stream.kill()
    stream.wait()
    return got


def unpack(packed):
    return np.frombuffer(zlib.decompress(packed), np.uint8).reshape(H, W, 3)


def ssim(a, b):
    """Mean SSIM of the grey pictures over 8x8 blocks."""
    def blocks(img):
        grey = img @ np.array([0.299, 0.587, 0.114])
        h, w = grey.shape[0] // 8 * 8, grey.shape[1] // 8 * 8
        return grey[:h, :w].reshape(h // 8, 8, w // 8, 8).swapaxes(1, 2).reshape(-1, 64)

    x, y = blocks(a), blocks(b)
    mx, my = x.mean(1), y.mean(1)
    cov = ((x - mx[:, None]) * (y - my[:, None])).mean(1)
    c1, c2 = (0.01 * 255) ** 2, (0.03 * 255) ** 2
    s = (2 * mx * my + c1) * (2 * cov + c2) / ((mx**2 + my**2 + c1) * (x.var(1) + y.var(1) + c2))
    return float(s.mean())


def fit(ours, ref, frame, prior, window):
    """Best offset of the reference around `frame`, and whether the picture moves enough to say."""
    around = np.clip(frame + np.arange(-6, 7, 2), 0, len(ours) - 1)
    offsets = np.arange(prior - window, prior + window + 1)
    cost = np.array(
        [np.abs(ours[around] - ref[np.clip(around + o, 0, len(ref) - 1)]).mean() for o in offsets]
    )
    best = cost.min()
    near = offsets[cost <= best + max(0.02, best * 0.03)]
    if near.max() - near.min() > STEP:
        return prior, False
    return int(min(offsets[cost == best], key=lambda o: abs(o - prior))), True


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawTextHelpFormatter)
    ap.add_argument("--ref", required=True, help="PowerPoint's video")
    ap.add_argument("--out", required=True)
    ap.add_argument("--probe")
    ap.add_argument("--deck")
    ap.add_argument("--ours", help="an ours.mkv from an earlier run (with its timeline.json)")
    ap.add_argument("--slide-secs", type=float, default=5, help="for slides without a timing")
    ap.add_argument("--window", type=float, default=3, help="largest offset step to search, seconds")
    args = ap.parse_args()
    os.makedirs(args.out, exist_ok=True)
    if not args.ours and not (args.probe and args.deck):
        ap.error("give --probe and --deck, or --ours")
    ours_path = args.ours or render(args.probe, args.deck, args.out, args.slide_secs)
    with open(os.path.join(os.path.dirname(ours_path) or ".", "timeline.json")) as f:
        starts = json.load(f)

    ours, ref = small(ours_path), small(args.ref)
    moments, prior = [], 0
    for frame in range(0, len(ours), STEP):
        slide = [s["slide"] for s in starts if s["frame"] <= frame][-1]
        offset, measured = fit(ours, ref, frame, prior, int(args.window * FPS))
        prior = offset
        moments.append({"frame": frame, "slide": slide, "offset": offset, "measured": measured})
    # A still picture fits anywhere: take the offset of the nearest moving moment of its slide.
    for m in moments:
        near = [o for o in moments if o["measured"] and o["slide"] == m["slide"]]
        if not m["measured"] and near:
            m["offset"] = min(near, key=lambda o: abs(o["frame"] - m["frame"]))["offset"]

    last = len(ref) - 1
    for m in moments:
        m["ref_frame"] = min(max(m["frame"] + m["offset"], 0), last)
    a = pick(ours_path, [m["frame"] for m in moments])
    b = pick(args.ref, [m["ref_frame"] for m in moments])
    for m in moments:
        x, y = unpack(a[m["frame"]]), unpack(b[m["ref_frame"]])
        m["difference"] = float(np.abs(x.astype(np.int16) - y).mean())
        m["ssim"] = ssim(x, y)

    with open(os.path.join(args.out, "compare.csv"), "w", newline="") as f:
        table = csv.writer(f)
        table.writerow(["seconds", "slide", "difference", "ssim", "offset_ms", "offset_measured"])
        for m in moments:
            table.writerow([f"{m['frame'] / FPS:.2f}", m["slide"], f"{m['difference']:.3f}",
                            f"{m['ssim']:.4f}", round(m["offset"] * 1000 / FPS), int(m["measured"])])

    worst = sorted(moments, key=lambda m: m["ssim"])[:8]
    for m in worst:
        x, y = unpack(a[m["frame"]]), unpack(b[m["ref_frame"]])
        diff = np.minimum(np.abs(x.astype(np.int16) - y) * 4, 255).astype(np.uint8)
        side = Image.fromarray(np.concatenate([x, y, diff], axis=1)).resize((W * 3 // 2, H // 2))
        side.save(os.path.join(args.out, f"worst-{m['frame'] / FPS:07.2f}s-slide-{m['slide']:02}.png"))

    def line(name, group):
        offs = [o["offset"] * 1000 / FPS for o in group if o["measured"]]
        offset = f"{np.median(offs):+.0f} ms ({len(offs)} moving)" if offs else "still"
        print(f"{name:>9}: difference {np.mean([m['difference'] for m in group]):7.3f}  "
              f"ssim min {min(m['ssim'] for m in group):.4f}  offset {offset}")

    for slide in dict.fromkeys(m["slide"] for m in moments):
        line(f"slide {slide}", [m for m in moments if m["slide"] == slide])
    line("all", moments)
    print(f"length: ours {len(ours) / FPS:.2f} s, reference {len(ref) / FPS:.2f} s")

    # PowerPoint's own slide pictures (all effects done) against our last picture of each slide.
    folder = os.path.dirname(args.ref) or "."
    ends = {s["slide"]: n["frame"] - 1 for s, n in zip(starts, starts[1:])}
    ends[starts[-1]["slide"]] = len(ours) - 1
    stills = {s: os.path.join(folder, f"slide-{s:02}.png") for s in ends}
    stills = {s: p for s, p in stills.items() if os.path.exists(p)}
    if stills:
        final = pick(ours_path, [ends[s] for s in stills])
        for slide, path in sorted(stills.items()):
            still = Image.open(path).convert("RGB")
            still.thumbnail((W, H))
            canvas = Image.new("RGB", (W, H))
            canvas.paste(still, ((W - still.width) // 2, (H - still.height) // 2))
            x, y = unpack(final[ends[slide]]), np.asarray(canvas)
            print(f"still {slide:>3}: difference {np.abs(x.astype(np.int16) - y).mean():7.3f}  "
                  f"ssim {ssim(x, y):.4f}")


if __name__ == "__main__":
    main()
