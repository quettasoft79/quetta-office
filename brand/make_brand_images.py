"""Quetta Office brand images: tab logo (light/dark) and app icon, from the Quetta 'Q' mark."""
import sys
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

ASSETS = Path(__file__).parent / "assets"
OUT = Path(sys.argv[1])
OUT.mkdir(parents=True, exist_ok=True)
Q = Image.open(ASSETS / "q-logo.png").convert("RGBA")
FONT = "/System/Library/Fonts/SFNS.ttf"


def q_at(height):
    w = round(Q.width * height / Q.height)
    return Q.resize((w, height), Image.LANCZOS)


def tab_logo(scale, text_rgb):
    w, h = 86 * scale, 20 * scale
    img = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    q = q_at(14 * scale)
    img.alpha_composite(q, (0, (h - q.height) // 2))
    font = ImageFont.truetype(FONT, 10 * scale)
    while font.getlength("QUETTA OFFICE") > w - q.width - 4 * scale:
        font = ImageFont.truetype(FONT, font.size - 1)
    d = ImageDraw.Draw(img)
    x = q.width + 3 * scale
    box = d.textbbox((0, 0), "QUETTA OFFICE", font=font)
    y = (h - (box[3] - box[1])) // 2 - box[1]
    d.text((x, y), "QUETTA OFFICE", font=font, fill=text_rgb + (255,))
    return img


def app_icon(size):
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    m = round(size * 100 / 1024)
    r = round(size * 185 / 1024)
    d = ImageDraw.Draw(img)
    d.rounded_rectangle((m, m, size - m, size - m), radius=r, fill=(255, 255, 255, 255))
    q = q_at(round(size * 520 / 1024))
    img.alpha_composite(q, ((size - q.width) // 2, (size - q.height) // 2))
    return img


for s, suf in ((1, ""), (2, "_2x")):
    tab_logo(s, (68, 68, 68)).save(OUT / f"logo{suf}.png")
    tab_logo(s, (255, 255, 255)).save(OUT / f"logo_white{suf}.png")

iconset = OUT / "AppIcon.iconset"
iconset.mkdir(exist_ok=True)
for base in (16, 32, 128, 256, 512):
    app_icon(base).save(iconset / f"icon_{base}x{base}.png")
    app_icon(base * 2).save(iconset / f"icon_{base}x{base}@2x.png")
