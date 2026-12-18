#!/usr/bin/env python3
"""
Prepares test decks in a temporary directory from the owner's real media in
C:/bridgecast-test-media/ using the exact same fixtures as the 2026-12-16 report:
  - deck-pdf: 27-page image-only PDF (`pages27.pdf`) + 27 slide PNGs rendered from PDF test.pdf
  - deck-img: KV test.jpg + color-distinct PNG slides for transition/black-frame verification
  - deck-video: Video Test.mp4 (original with audio) + frame-numbered Video_Test_fnum.mp4 (silent)
  - deck-web: anim.html (300 moving circles @ 30 fps + 16-bit frame-number blocks)
  - deck-ppt: PPT test.pptx (driven natively by ppt-bridge.exe unchanged)
"""

import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path
from PIL import Image, ImageDraw
import pymupdf

MEDIA_SRC = Path(os.environ.get("BRIDGECAST_TEST_MEDIA", r"C:\bridgecast-test-media"))
OUT_DIR = Path(
    os.environ.get(
        "BRIDGECAST_PROTO_DATA",
        str(Path(tempfile.gettempdir()) / "bridgecast-tauri-proto-data"),
    )
)
EVENT_ID = "proto-event-0001"


def ensure_dir(p: Path) -> Path:
    p.mkdir(parents=True, exist_ok=True)
    return p


def make_thumb(src_img: Image.Image, dst: Path) -> None:
    ensure_dir(dst.parent)
    thumb = src_img.convert("RGB")
    thumb.thumbnail((320, 180), Image.Resampling.LANCZOS)
    thumb.save(dst, format="JPEG", quality=80)


def prepare_kv() -> None:
    src = MEDIA_SRC / "KV test.jpg"
    if not src.exists():
        print(f"WARN: missing {src}")
        return
    dst_dir = ensure_dir(OUT_DIR / "kv" / EVENT_ID)
    dst = dst_dir / "kv.jpg"
    if not dst.exists():
        shutil.copy2(src, dst)
    thumb = dst_dir / "thumbs" / "kv.jpg"
    if not thumb.exists():
        with Image.open(src) as im:
            make_thumb(im, thumb)


def prepare_pdf_deck() -> dict:
    src = MEDIA_SRC / "PDF test.pdf"
    deck_dir = ensure_dir(OUT_DIR / "decks" / "deck-pdf")
    thumbs_dir = ensure_dir(deck_dir / "thumbs")
    pdf_out = deck_dir / "source.pdf"

    slides = []
    if src.exists():
        doc = pymupdf.open(src)
        page_count = len(doc)
        # Build image-only 1920x1080 pages27.pdf (same as 2026-12-16 report) + slide PNGs.
        need_pdf = not pdf_out.exists()
        img_pdf = pymupdf.open() if need_pdf else None
        for i in range(page_count):
            fname = f"{i + 1:03d}.png"
            png_path = deck_dir / fname
            jpg_path = thumbs_dir / f"{i + 1:03d}.jpg"
            if not png_path.exists() or need_pdf or not jpg_path.exists():
                page = doc[i]
                scale = min(1920.0 / max(page.rect.width, 1.0), 1080.0 / max(page.rect.height, 1.0))
                pix = page.get_pixmap(matrix=pymupdf.Matrix(scale, scale), alpha=False)
                im = Image.frombytes("RGB", [pix.width, pix.height], pix.samples)
                canvas = Image.new("RGB", (1920, 1080), (0, 0, 0))
                canvas.paste(im, ((1920 - im.width) // 2, (1080 - im.height) // 2))
                if not png_path.exists():
                    canvas.save(png_path, format="PNG")
                if not jpg_path.exists():
                    make_thumb(canvas, jpg_path)
                if img_pdf is not None:
                    buf_jpg = deck_dir / f"_tmp_{i}.jpg"
                    canvas.save(buf_jpg, format="JPEG", quality=88)
                    p = img_pdf.new_page(width=1920, height=1080)
                    p.insert_image(pymupdf.Rect(0, 0, 1920, 1080), filename=str(buf_jpg))
                    buf_jpg.unlink(missing_ok=True)
            slides.append({"file": fname, "notes": f"PDF page {i + 1}"})
        if img_pdf is not None:
            img_pdf.save(pdf_out, deflate=True)
            img_pdf.close()
        doc.close()
    else:
        print(f"WARN: missing {src}")

    return {
        "id": "deck-pdf",
        "name": "PDF test (27 pages)",
        "source": "pdf",
        "playback": "vector",
        "fit": "fit",
        "audio": {"volume": 100, "muted": False},
        "width": 1920,
        "height": 1080,
        "slides": slides,
    }


def prepare_img_deck() -> dict:
    deck_dir = ensure_dir(OUT_DIR / "decks" / "deck-img")
    thumbs_dir = ensure_dir(deck_dir / "thumbs")
    colors = [
        (38, 105, 190),
        (195, 72, 48),
        (46, 152, 92),
        (166, 98, 28),
        (114, 66, 178),
    ]
    slides = []
    kv_src = MEDIA_SRC / "KV test.jpg"
    if kv_src.exists():
        dst = deck_dir / "001.png"
        if not dst.exists():
            with Image.open(kv_src) as im:
                im.convert("RGB").save(dst, format="PNG")
                make_thumb(im, thumbs_dir / "001.jpg")
        slides.append({"file": "001.png", "notes": "KV test.jpg"})
    start_idx = len(slides) + 1
    for j, rgb in enumerate(colors):
        idx = start_idx + j
        fname = f"{idx:03d}.png"
        p = deck_dir / fname
        if not p.exists():
            im = Image.new("RGB", (1920, 1080), rgb)
            draw = ImageDraw.Draw(im)
            draw.rectangle([160, 160, 1760, 920], outline=(240, 240, 240), width=12)
            im.save(p, format="PNG")
            make_thumb(im, thumbs_dir / f"{idx:03d}.jpg")
        slides.append({"file": fname, "notes": f"Color slide {idx}"})

    return {
        "id": "deck-img",
        "name": "Images & KV",
        "source": "images",
        "playback": "images",
        "fit": "fit",
        "audio": {"volume": 100, "muted": False},
        "width": 1920,
        "height": 1080,
        "slides": slides,
    }


def probe_duration(video_path: Path) -> float:
    try:
        out = subprocess.check_output(
            [
                "ffprobe",
                "-v",
                "error",
                "-show_entries",
                "format=duration",
                "-of",
                "default=noprint_wrappers=1:nokey=1",
                str(video_path),
            ],
            text=True,
        ).strip()
        return float(out)
    except Exception:
        return 30.0


def prepare_video_deck() -> dict:
    src = MEDIA_SRC / "Video Test.mp4"
    deck_dir = ensure_dir(OUT_DIR / "decks" / "deck-video")
    thumbs_dir = ensure_dir(deck_dir / "thumbs")
    slides = []
    if src.exists():
        # Slide 1: original Video Test.mp4 with real audio track
        v1 = deck_dir / "001.mp4"
        p1 = deck_dir / "001.png"
        if not v1.exists():
            shutil.copy2(src, v1)
        if not p1.exists():
            subprocess.run(
                ["ffmpeg", "-y", "-i", str(v1), "-frames:v", "1", str(p1)],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                check=True,
            )
            with Image.open(p1) as im:
                make_thumb(im, thumbs_dir / "001.jpg")
        dur = probe_duration(v1)
        slides.append({"file": "001.png", "video": "001.mp4", "duration": dur, "notes": "Video Test.mp4 (with audio)"})

        # Slide 2: exact 16-bit frame-numbered copy from the 2026-12-16 report (silent)
        v2 = deck_dir / "002.mp4"
        p2 = deck_dir / "002.png"
        if not v2.exists():
            print("Encoding frame-numbered Video Test copy (same ffmpeg filter as 2026-12-16 report)...")
            vf = (
                "format=yuv420p,"
                "geq=lum='if(lt(Y,32)*lt(X,512),if(bitand(N,pow(2,floor(X/32))),235,16),lum(X,Y))':"
                "cb='if(lt(Y,16)*lt(X,256),128,cb(X,Y))':"
                "cr='if(lt(Y,16)*lt(X,256),128,cr(X,Y))'"
            )
            subprocess.run(
                [
                    "ffmpeg",
                    "-y",
                    "-i",
                    str(src),
                    "-vf",
                    vf,
                    "-c:v",
                    "libx264",
                    "-preset",
                    "veryfast",
                    "-b:v",
                    "2500k",
                    "-g",
                    "50",
                    "-af",
                    "volume=0",
                    str(v2),
                ],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                check=True,
            )
        if not p2.exists():
            subprocess.run(
                ["ffmpeg", "-y", "-i", str(v2), "-frames:v", "1", str(p2)],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                check=True,
            )
            with Image.open(p2) as im:
                make_thumb(im, thumbs_dir / "002.jpg")
        slides.append({"file": "002.png", "video": "002.mp4", "duration": dur, "notes": "Video Test (frame-numbered, silent)"})
    else:
        print(f"WARN: missing {src}")

    return {
        "id": "deck-video",
        "name": "Video Test",
        "source": "media",
        "playback": "images",
        "fit": "fit",
        "audio": {"volume": 100, "muted": False},
        "width": 1280,
        "height": 720,
        "slides": slides,
    }


def prepare_web_deck() -> dict:
    deck_dir = ensure_dir(OUT_DIR / "decks" / "deck-web")
    thumbs_dir = ensure_dir(deck_dir / "thumbs")
    p1 = deck_dir / "001.png"
    if not p1.exists():
        im = Image.new("RGB", (1920, 1080), (20, 24, 36))
        draw = ImageDraw.Draw(im)
        draw.ellipse([760, 340, 1160, 740], fill=(70, 150, 245))
        im.save(p1, format="PNG")
        make_thumb(im, thumbs_dir / "001.jpg")
    return {
        "id": "deck-web",
        "name": "Web Animation (300 circles @ 30fps)",
        "source": "web",
        "playback": "images",
        "fit": "fit",
        "audio": {"volume": 100, "muted": False},
        "web": {"url": "http://127.0.0.1:18765/anim.html"},
        "width": 1920,
        "height": 1080,
        "slides": [{"file": "001.png", "notes": "Moving web page"}],
    }


def prepare_ppt_deck() -> dict:
    deck_dir = ensure_dir(OUT_DIR / "decks" / "deck-ppt")
    thumbs_dir = ensure_dir(deck_dir / "thumbs")
    slides = []
    for i, rgb in enumerate([(44, 62, 80), (52, 73, 94), (60, 84, 108)], start=1):
        fname = f"{i:03d}.png"
        p = deck_dir / fname
        if not p.exists():
            im = Image.new("RGB", (1920, 1080), rgb)
            im.save(p, format="PNG")
            make_thumb(im, thumbs_dir / f"{i:03d}.jpg")
        slides.append({"file": fname, "notes": f"PPT slide {i}", "clicks": 1 if i == 2 else 0})
    return {
        "id": "deck-ppt",
        "name": "PPT test (PowerPoint Native)",
        "source": "pptx",
        "playback": "native",
        "fit": "fit",
        "audio": {"volume": 100, "muted": False},
        "width": 1920,
        "height": 1080,
        "slides": slides,
    }


def main() -> None:
    ensure_dir(OUT_DIR)
    prepare_kv()
    decks = [
        prepare_pdf_deck(),
        prepare_img_deck(),
        prepare_video_deck(),
        prepare_web_deck(),
        prepare_ppt_deck(),
    ]
    manifest = OUT_DIR / "decks.json"
    manifest.write_text(json.dumps(decks, indent=2), encoding="utf-8")
    print(f"Prepared {len(decks)} decks in {OUT_DIR}")
    for d in decks:
        print(f"  - {d['id']}: {d['name']} ({len(d['slides'])} slides)")


if __name__ == "__main__":
    main()
