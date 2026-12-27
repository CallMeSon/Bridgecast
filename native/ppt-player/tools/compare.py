"""Compares our show of a deck with PowerPoint's video of it.

  python -I compare.py --probe ppt-player-probe.exe --deck deck.pptx --ref ref/reference.mp4 --out cmp

Our show is rendered to <out>/ours.mkv (lossless), or taken from --ours. PowerPoint waits other
times between steps than we do, so each step is found in the reference on its own (<out>/steps.json).
Every quarter second it reports the difference (mean absolute, 0-255) and the structure similarity
(SSIM, 1 is equal) to the same moment of that step. Needs numpy, Pillow, ffmpeg.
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
FIT = f"fps={FPS},scale={W}:{H}:force_original_aspect_ratio=decrease:in_color_matrix=bt709,pad={W}:{H}:-1:-1:black"


def render(probe, deck, out, slide_secs, fonts):
    path = os.path.join(out, "ours.mkv")
    command = [os.path.abspath(probe), deck, "--out", out, "--timeline", str(slide_secs)]
    show = subprocess.Popen(command + (["--font-dir", fonts] if fonts else []), stdout=subprocess.PIPE)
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


def moving(ours, start, end):
    """Frames from `start` until the picture of a step stops changing."""
    change = np.abs(np.diff(ours[start:end], axis=0)).mean(axis=(1, 2))
    # Our video is lossless: a still picture does not change at all, a small fade changes little.
    busy = np.flatnonzero(change > 0)
    return int(busy[-1]) + 1 if len(busy) else 0


def align(ours, ref, starts):
    """The reference frame at which each of our steps starts, how long each moves, and how far
    the pictures are apart there. PowerPoint waits other times between steps than we do, so each
    step is placed on its own, in order (dynamic programming over all reference frames)."""
    ends = starts[1:] + [len(ours)]
    lengths = [moving(ours, s, e) for s, e in zip(starts, ends)]
    ours, ref = ours[:, ::4, ::4], ref[:, ::4, ::4]
    total, back = None, []
    frames = np.arange(len(ref))
    for i, (start, end) in enumerate(zip(starts, ends)):
        # From just before the step to just after it has come to rest.
        offsets = np.unique(np.linspace(-4, min(lengths[i] + STEP, end - start - 1), 24).astype(int))
        offsets = offsets[start + offsets >= 0]
        cost = sum(np.abs(ref[np.clip(frames + o, 0, len(ref) - 1)] - ours[start + o]).mean(axis=(1, 2))
                   for o in offsets) / len(offsets)
        if total is None:
            # The show starts with the video.
            total = cost + frames * 1e-3
            continue
        # The step before has finished moving, give or take a few frames.
        gap = max(lengths[i - 1] - 6, 1)
        best, at = np.full(len(ref), np.inf), np.zeros(len(ref), int)
        low, low_at = np.inf, 0
        for r in range(gap, len(ref)):
            if total[r - gap] < low:
                low, low_at = total[r - gap], r - gap
            best[r], at[r] = low, low_at
        # Among equal places the earliest.
        total = cost + best + frames * 1e-7
        back.append((at, cost))
    if not np.isfinite(total).any():
        sys.exit("the reference is too short for our steps")
    found = [int(total.argmin())]
    costs = []
    for at, cost in reversed(back):
        costs.append(float(cost[found[-1]]))
        found.append(int(at[found[-1]]))
    return found[::-1], lengths, [0.0] + costs[::-1]


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawTextHelpFormatter)
    ap.add_argument("--ref", required=True, help="PowerPoint's video")
    ap.add_argument("--out", required=True)
    ap.add_argument("--probe")
    ap.add_argument("--deck")
    ap.add_argument("--font-dir", help="passed to the probe: fonts PowerPoint had and the probe would not find")
    ap.add_argument("--ours", help="an ours.mkv from an earlier run (with its timeline.json)")
    ap.add_argument("--slide-secs", type=float, default=5, help="for slides without a timing")
    args = ap.parse_args()
    os.makedirs(args.out, exist_ok=True)
    if not args.ours and not (args.probe and args.deck):
        ap.error("give --probe and --deck, or --ours")
    ours_path = args.ours or render(args.probe, args.deck, args.out, args.slide_secs, args.font_dir)
    with open(os.path.join(os.path.dirname(ours_path) or ".", "timeline.json")) as f:
        starts = json.load(f)

    ours, ref = small(ours_path), small(args.ref)
    found, lengths, costs = align(ours, ref, [s["frame"] for s in starts])
    with open(os.path.join(args.out, "steps.json"), "w") as f:
        json.dump([dict(s, ref_frame=r, moving=n, difference=round(c, 3))
                   for s, r, n, c in zip(starts, found, lengths, costs)], f)
    moments = []
    for frame in range(0, len(ours), STEP):
        i = max(i for i, s in enumerate(starts) if s["frame"] <= frame)
        # A step at rest is compared with the reference at rest, however long either waits.
        into = min(frame - starts[i]["frame"], lengths[i] + STEP)
        # PowerPoint may start its next step before we would stop comparing this one at rest.
        rest = found[i + 1] if i + 1 < len(found) and into >= lengths[i] else len(ref) - 1
        ref_frame = min(found[i] + into, rest, len(ref) - 1)
        moments.append({"frame": frame, "slide": starts[i]["slide"], "step": i, "ref_frame": ref_frame,
                        "moving": frame - starts[i]["frame"] < lengths[i]})
    a = pick(ours_path, [m["frame"] for m in moments])
    b = pick(args.ref, [m["ref_frame"] for m in moments])
    for m in moments:
        x, y = unpack(a[m["frame"]]), unpack(b[m["ref_frame"]])
        m["difference"] = float(np.abs(x.astype(np.int16) - y).mean())
        m["ssim"] = ssim(x, y)

    with open(os.path.join(args.out, "compare.csv"), "w", newline="") as f:
        table = csv.writer(f)
        table.writerow(["seconds", "slide", "step", "difference", "ssim", "reference_seconds", "moving"])
        for m in moments:
            table.writerow([f"{m['frame'] / FPS:.2f}", m["slide"], m["step"], f"{m['difference']:.3f}",
                            f"{m['ssim']:.4f}", f"{m['ref_frame'] / FPS:.2f}", int(m["moving"])])

    worst = sorted(moments, key=lambda m: m["ssim"])[:8]
    for m in worst:
        x, y = unpack(a[m["frame"]]), unpack(b[m["ref_frame"]])
        diff = np.minimum(np.abs(x.astype(np.int16) - y) * 4, 255).astype(np.uint8)
        side = Image.fromarray(np.concatenate([x, y, diff], axis=1)).resize((W * 3 // 2, H // 2))
        side.save(os.path.join(args.out, f"worst-{m['frame'] / FPS:07.2f}s-slide-{m['slide']:02}.png"))

    def line(name, group):
        print(f"{name:>9}: difference {np.mean([m['difference'] for m in group]):7.3f}  "
              f"ssim min {min(m['ssim'] for m in group):.4f}  moving moments {sum(m['moving'] for m in group)}")

    for slide in dict.fromkeys(m["slide"] for m in moments):
        line(f"slide {slide}", [m for m in moments if m["slide"] == slide])
    line("all", moments)
    print(f"length: ours {len(ours) / FPS:.2f} s, reference {len(ref) / FPS:.2f} s")

    # PowerPoint's own slide pictures (all effects done) against our last picture of each slide.
    folder = os.path.dirname(args.ref) or "."
    ends = {s["slide"]: n["frame"] - 1 for s, n in zip(starts, starts[1:]) if s["slide"] != n["slide"]}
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
