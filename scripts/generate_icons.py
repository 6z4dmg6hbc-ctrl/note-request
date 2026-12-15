#!/usr/bin/env python3
"""Draw the Note Taker Request app icons. Re-run after changing the glyph."""

from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[1] / "icons"
BLUE = "#0A84FF"
PAPER = "#FFFFFF"
RULE = "#FF6B6B"
LINE = "#C7C7CC"


def rounded_bar(draw, box, fill):
    left, top, right, bottom = box
    radius = max(1, (bottom - top) / 2)
    draw.rounded_rectangle(box, radius=radius, fill=fill)


def draw_icon(size: int, maskable: bool) -> Image.Image:
    image = Image.new("RGB", (size, size), BLUE)
    draw = ImageDraw.Draw(image)

    if maskable:
        # Stay inside the circular safe zone used by maskable icons.
        margin = int(round(size * 0.22))
        top = margin
        bottom = size - margin
    else:
        margin = int(round(size * 0.16))
        top = int(round(size * 0.14))
        bottom = size - int(round(size * 0.14))

    left = margin
    right = size - margin
    radius = max(4, int(round(size * 0.07)))
    draw.rounded_rectangle((left, top, right, bottom), radius=radius, fill=PAPER)

    rule_x = left + int(round((right - left) * 0.18))
    rule_width = max(2, size // 64)
    inset = max(radius // 2, size // 40)
    draw.line(
        [(rule_x, top + inset), (rule_x, bottom - inset)],
        fill=RULE,
        width=rule_width,
    )

    line_left = rule_x + int(round(size * 0.07))
    line_right = right - int(round(size * 0.09))
    line_count = 3 if size < 64 else 4
    band_top = top + int(round((bottom - top) * 0.24))
    band_bottom = bottom - int(round((bottom - top) * 0.18))
    thickness = max(2, size // 40)
    gap = (band_bottom - band_top) / max(1, line_count - 1)
    for index in range(line_count):
        y = band_top + index * gap
        end = line_right if index < line_count - 1 else line_left + int(round((line_right - line_left) * 0.62))
        if end - line_left < thickness * 2:
            continue
        rounded_bar(
            draw,
            (line_left, y - thickness / 2, end, y + thickness / 2),
            LINE,
        )

    return image


def main() -> None:
    ROOT.mkdir(parents=True, exist_ok=True)
    outputs = {
        "favicon-32.png": draw_icon(32, False),
        "apple-touch-icon.png": draw_icon(180, False),
        "icon-192.png": draw_icon(192, False),
        "icon-512.png": draw_icon(512, False),
        "icon-maskable-192.png": draw_icon(192, True),
        "icon-maskable-512.png": draw_icon(512, True),
    }
    for name, image in outputs.items():
        path = ROOT / name
        image.save(path, "PNG")
        print(f"wrote {path} ({image.size[0]}x{image.size[1]})")


if __name__ == "__main__":
    main()
