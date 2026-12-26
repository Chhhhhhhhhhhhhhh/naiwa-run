#!/usr/bin/env python3
"""Generate Naiwa Android launcher icons and branded splash screens.

Usage:
    python mobile-plugin/generate_icons.py --source desktop/icon.png --res android/app/src/main/res

Uses only Python stdlib + Pillow. Writes files deterministically and only when bytes change.
"""

import argparse
import io
import sys
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw

BG_COLOR = (23, 54, 50)  # #173632
BG_HEX = "#173632"
DENSITIES = [
    ("mdpi", 48, 108),
    ("hdpi", 72, 162),
    ("xhdpi", 96, 216),
    ("xxhdpi", 144, 324),
    ("xxxhdpi", 192, 432),
]


def png_bytes(img: Image.Image) -> bytes:
    buf = io.BytesIO()
    img.save(buf, format="PNG", optimize=False, compress_level=6)
    return buf.getvalue()


def write_if_changed(path: Path, data: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    if path.exists():
        try:
            if path.read_bytes() == data:
                return
        except OSError:
            pass
    path.write_bytes(data)


def circle_mask(size: int) -> Image.Image:
    ss = size * 4
    mask = Image.new("L", (ss, ss), 0)
    draw = ImageDraw.Draw(mask)
    draw.ellipse((0, 0, ss - 1, ss - 1), fill=255)
    return mask.resize((size, size), Image.Resampling.LANCZOS)


def make_round_icon(source: Image.Image, size: int) -> Image.Image:
    base = source.resize((size, size), Image.Resampling.LANCZOS).convert("RGBA")
    alpha = base.getchannel("A")
    combined = ImageChops.multiply(alpha, circle_mask(size))
    base.putalpha(combined)
    return base


def make_foreground_icon(source: Image.Image, canvas_size: int) -> Image.Image:
    canvas = Image.new("RGBA", (canvas_size, canvas_size), (0, 0, 0, 0))
    inner = max(1, int(round(canvas_size * 0.68)))
    resized = source.resize((inner, inner), Image.Resampling.LANCZOS).convert("RGBA")
    offset = (canvas_size - inner) // 2
    canvas.alpha_composite(resized, (offset, offset))
    return canvas


def make_splash(source: Image.Image, width: int, height: int) -> Image.Image:
    canvas = Image.new("RGB", (width, height), BG_COLOR)
    icon_px = max(1, int(round(min(width, height) * 0.28)))
    resized = source.resize((icon_px, icon_px), Image.Resampling.LANCZOS).convert("RGBA")
    x = (width - icon_px) // 2
    y = (height - icon_px) // 2
    canvas.paste(resized, (x, y), resized)
    return canvas


def update_background_color(res_dir: Path) -> None:
    bg_xml = res_dir / "values" / "ic_launcher_background.xml"
    if not bg_xml.exists():
        return
    text = bg_xml.read_text(encoding="utf-8")
    import re

    updated = re.sub(
        r'(<color\s+name="ic_launcher_background">)[^<]*(</color>)',
        lambda m: m.group(1) + BG_HEX + m.group(2),
        text,
    )
    if updated != text:
        write_if_changed(bg_xml, updated.encode("utf-8"))


def main() -> int:
    parser = argparse.ArgumentParser(description="Generate Naiwa Android icons and splash images.")
    parser.add_argument("--source", required=True, help="Path to source icon PNG (desktop/icon.png)")
    parser.add_argument("--res", required=True, help="Android app res directory path")
    args = parser.parse_args()

    source_path = Path(args.source).resolve()
    res_dir = Path(args.res).resolve()
    if not source_path.is_file():
        print(f"Source icon not found: {source_path}", file=sys.stderr)
        return 2
    if not res_dir.is_dir():
        print(f"Android res directory not found: {res_dir}", file=sys.stderr)
        return 2

    with Image.open(source_path) as raw:
        source = raw.convert("RGBA")

    for density, legacy_size, fg_size in DENSITIES:
        mipmap_dir = res_dir / f"mipmap-{density}"
        write_if_changed(mipmap_dir / "ic_launcher.png", png_bytes(source.resize((legacy_size, legacy_size), Image.Resampling.LANCZOS).convert("RGBA")))
        write_if_changed(mipmap_dir / "ic_launcher_round.png", png_bytes(make_round_icon(source, legacy_size)))
        write_if_changed(mipmap_dir / "ic_launcher_foreground.png", png_bytes(make_foreground_icon(source, fg_size)))

    splash_paths = sorted(set(res_dir.rglob("splash.png")), key=lambda p: str(p).lower())
    for splash_path in splash_paths:
        with Image.open(splash_path) as sp:
            w, h = sp.size
        write_if_changed(splash_path, png_bytes(make_splash(source, w, h)))

    drawable_splash = res_dir / "drawable" / "splash.png"
    write_if_changed(drawable_splash, png_bytes(make_splash(source, 1080, 1920)))

    update_background_color(res_dir)
    print(f"icons OK: {len(DENSITIES)} densities, {len(splash_paths)} existing splash files updated, drawable/splash.png ensured 1080x1920")
    return 0


if __name__ == "__main__":
    sys.exit(main())
