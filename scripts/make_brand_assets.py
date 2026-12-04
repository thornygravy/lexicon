#!/usr/bin/env python3
"""Rebuild every logo-derived image from the two originals in docs/brand/.

    pip install pillow
    python scripts/make_brand_assets.py

Originals (white artwork on a transparent background):
    docs/brand/lexicon-logo.png   the mark on its own
    docs/brand/logo-title.png     the mark with the LEXICON wordmark under it

Writes:
    docs/logo-dark.png            README header for dark themes (white artwork)
    docs/logo-light.png           README header for light themes (dark ink)
    docs/icon-512.png             app icon for dashboards and container templates
    docs/social-preview.png       1280x640 card; upload it in the repo's Settings > Social preview
    app/static/logo-mark.png      the mark, used as a CSS mask so it follows the page's text color
    app/static/favicon-dark.png   browser tab icon for dark tabs (white mark, transparent background)
    app/static/favicon-light.png  browser tab icon for light tabs (navy mark, transparent background)
    app/static/apple-touch-icon.png   home screen icon on iPhone and iPad
"""
from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
MARK = Image.open(ROOT / "docs/brand/lexicon-logo.png").convert("RGBA")
TITLE = Image.open(ROOT / "docs/brand/logo-title.png").convert("RGBA")

TILE_BG = (14, 19, 32)      # --bg in app/static/style.css (#0e1320)
INK_LIGHT = (21, 27, 46)    # --text in the light theme (#151b2e)
WHITE = (255, 255, 255)


def tint(im: Image.Image, rgb) -> Image.Image:
    """Same shape and transparency, one flat color."""
    out = Image.new("RGBA", im.size, rgb + (0,))
    out.putalpha(im.getchannel("A"))
    return out


def fit(im: Image.Image, *, width=None, height=None) -> Image.Image:
    if width is not None:
        height = round(im.height * width / im.width)
    else:
        width = round(im.width * height / im.height)
    return im.resize((width, height), Image.LANCZOS)


def save(im: Image.Image, path: str) -> None:
    out = ROOT / path
    out.parent.mkdir(parents=True, exist_ok=True)
    im.save(out, optimize=True)
    print(f"{path:34} {im.width}x{im.height}  {out.stat().st_size / 1024:.0f} KB")


def bare_icon(size: int, rgb, fill: float = 0.94) -> Image.Image:
    """The mark alone on a transparent square. Fills most of the height so it stays readable at 16px."""
    canvas = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    mark = fit(tint(MARK, rgb), height=round(size * fill))
    canvas.alpha_composite(mark, ((size - mark.width) // 2, (size - mark.height) // 2))
    return canvas


def tile(size: int, fill: float, rounded: bool) -> Image.Image:
    """Dark square with the white mark centered. `fill` is the mark's height as a share of the tile."""
    s = 4                                   # draw large, then shrink, for smooth corners
    big = Image.new("RGBA", (size * s, size * s), (0, 0, 0, 0))
    d = ImageDraw.Draw(big)
    if rounded:
        d.rounded_rectangle((0, 0, size * s - 1, size * s - 1), radius=int(size * s * 0.22), fill=TILE_BG + (255,))
    else:
        d.rectangle((0, 0, size * s, size * s), fill=TILE_BG + (255,))
    mark = fit(tint(MARK, WHITE), height=round(size * s * fill))
    big.alpha_composite(mark, ((big.width - mark.width) // 2, (big.height - mark.height) // 2))
    return big.resize((size, size), Image.LANCZOS)


# README header, one per theme (the README picks with prefers-color-scheme)
save(fit(tint(TITLE, WHITE), width=1000), "docs/logo-dark.png")
save(fit(tint(TITLE, INK_LIGHT), width=1000), "docs/logo-light.png")

# Icons
save(tile(512, 0.60, rounded=True), "docs/icon-512.png")
save(bare_icon(64, WHITE), "app/static/favicon-dark.png")
save(bare_icon(64, INK_LIGHT), "app/static/favicon-light.png")
save(tile(180, 0.60, rounded=False).convert("RGB"), "app/static/apple-touch-icon.png")  # iOS rounds the corners itself

# The mark alone, for the web UI
save(fit(tint(MARK, WHITE), height=256), "app/static/logo-mark.png")

# Social preview: 1280x640 is what GitHub recommends
card = Image.new("RGBA", (1280, 640), TILE_BG + (255,))
title = fit(tint(TITLE, WHITE), height=380)
card.alpha_composite(title, ((card.width - title.width) // 2, (card.height - title.height) // 2))
save(card.convert("RGB"), "docs/social-preview.png")
