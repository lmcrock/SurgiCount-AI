"""
Generates the three SYNTHETIC demonstration images used by SurgiCount AI.

These are computer-drawn silhouettes of generic instrument-like shapes on a
drape-colored background. They are NOT photographs and contain no patient data.
The app processes them with the same real OpenCV.js pipeline as any upload;
nothing about their detection result is hard-coded.

Usage:  python3 tools/generate_demo_images.py   (requires Pillow + numpy)
"""
import math
import os
import random

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

W, H = 1200, 800
OUT = os.path.join(os.path.dirname(__file__), "..", "demo")

STEEL = (196, 202, 208, 255)
STEEL_DARK = (120, 128, 136, 255)
HIGHLIGHT = (232, 236, 240, 255)


def sprite(size):
    return Image.new("RGBA", size, (0, 0, 0, 0))


def ring(d, cx, cy, r, w):
    d.ellipse([cx - r, cy - r, cx + r, cy + r], fill=STEEL, outline=STEEL_DARK, width=2)
    d.ellipse([cx - r + w, cy - r + w, cx + r - w, cy + r - w], fill=(0, 0, 0, 0), outline=STEEL_DARK, width=2)


def scissors():
    im = sprite((360, 140)); d = ImageDraw.Draw(im)
    ring(d, 40, 40, 30, 9); ring(d, 40, 100, 30, 9)
    d.polygon([(62, 52), (200, 72), (350, 62), (352, 70), (200, 80), (62, 64)], fill=STEEL, outline=STEEL_DARK)
    d.polygon([(62, 88), (200, 68), (350, 76), (352, 84), (200, 78), (62, 76)], fill=STEEL, outline=STEEL_DARK)
    d.ellipse([192, 66, 208, 82], fill=STEEL_DARK)
    return im


def hemostat():
    im = sprite((380, 140)); d = ImageDraw.Draw(im)
    ring(d, 38, 38, 28, 8); ring(d, 38, 102, 28, 8)
    d.polygon([(58, 50), (220, 66), (220, 74), (58, 60)], fill=STEEL, outline=STEEL_DARK)
    d.polygon([(58, 90), (220, 74), (220, 82), (58, 80)], fill=STEEL, outline=STEEL_DARK)
    d.rectangle([95, 56, 115, 84], fill=STEEL, outline=STEEL_DARK)  # ratchet
    d.polygon([(215, 64), (370, 70), (372, 78), (215, 84)], fill=STEEL, outline=STEEL_DARK)
    for x in range(240, 365, 9):
        d.line([(x, 70), (x, 78)], fill=STEEL_DARK)
    return im


def scalpel_handle():
    im = sprite((330, 60)); d = ImageDraw.Draw(im)
    d.rounded_rectangle([10, 16, 260, 44], radius=10, fill=STEEL, outline=STEEL_DARK, width=2)
    d.polygon([(258, 22), (320, 27), (320, 33), (258, 38)], fill=STEEL, outline=STEEL_DARK)
    for x in range(40, 140, 8):
        d.line([(x, 20), (x, 40)], fill=STEEL_DARK)
    d.line([(150, 24), (245, 24)], fill=HIGHLIGHT, width=2)
    return im


def tissue_forceps():
    im = sprite((320, 80)); d = ImageDraw.Draw(im)
    d.polygon([(10, 34), (310, 14), (312, 24), (24, 40)], fill=STEEL, outline=STEEL_DARK)
    d.polygon([(10, 46), (310, 66), (312, 56), (24, 40)], fill=STEEL, outline=STEEL_DARK)
    d.rounded_rectangle([4, 30, 40, 50], radius=8, fill=STEEL, outline=STEEL_DARK, width=2)
    for x in range(120, 220, 7):
        d.line([(x, 22 + (x - 120) * 0 - 2), (x, 30)], fill=STEEL_DARK)
    return im


def retractor():
    im = sprite((300, 130)); d = ImageDraw.Draw(im)
    d.rounded_rectangle([10, 50, 220, 80], radius=12, fill=STEEL, outline=STEEL_DARK, width=2)
    d.rectangle([210, 20, 250, 110], fill=STEEL, outline=STEEL_DARK)
    for y in (26, 50, 74, 98):
        d.polygon([(250, y), (290, y + 4), (250, y + 10)], fill=STEEL, outline=STEEL_DARK)
    d.ellipse([28, 57, 48, 73], fill=(0, 0, 0, 0), outline=STEEL_DARK, width=3)
    return im


def towel_clamp():
    im = sprite((260, 140)); d = ImageDraw.Draw(im)
    ring(d, 36, 36, 26, 8); ring(d, 36, 104, 26, 8)
    d.polygon([(56, 46), (170, 66), (170, 74), (56, 56)], fill=STEEL, outline=STEEL_DARK)
    d.polygon([(56, 94), (170, 74), (170, 82), (56, 84)], fill=STEEL, outline=STEEL_DARK)
    # curved jaws joined to the shanks so the clamp remains ONE connected object
    d.arc([160, 34, 240, 114], start=210, end=150, fill=STEEL, width=8)
    d.line([(166, 70), (165, 52)], fill=STEEL, width=8)
    d.line([(166, 78), (165, 96)], fill=STEEL, width=8)
    return im


SHAPES = [scissors, hemostat, scalpel_handle, tissue_forceps, retractor, towel_clamp]


def background(seed):
    rng = np.random.default_rng(seed)
    base = np.zeros((H, W, 3), dtype=np.float32)
    base[..., 0], base[..., 1], base[..., 2] = 34, 96, 110  # drape blue-green
    yy, xx = np.mgrid[0:H, 0:W]
    vignette = 1 - 0.18 * (((xx - W / 2) / W) ** 2 + ((yy - H / 2) / H) ** 2) * 4
    base *= vignette[..., None]
    base += rng.normal(0, 4, (H, W, 1))  # fabric grain
    weave = (np.sin(xx / 2.2) * np.sin(yy / 2.2)) * 3
    base += weave[..., None]
    return Image.fromarray(np.clip(base, 0, 255).astype(np.uint8), "RGB").convert("RGBA")


def compose(count, seed, cols, rows):
    random.seed(seed)
    img = background(seed)
    shadow_layer = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    obj_layer = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    cw, ch = W / cols, H / rows
    cells = [(c, r) for r in range(rows) for c in range(cols)]
    random.shuffle(cells)
    for i in range(count):
        c, r = cells[i]
        spr = SHAPES[i % len(SHAPES)]()
        max_w, max_h = cw * 0.86, ch * 0.86
        # choose an angle such that the rotated sprite fits its cell
        for _ in range(40):
            ang = random.uniform(-35, 35)
            rot = spr.rotate(ang, expand=True, resample=Image.BICUBIC)
            scale = min(1.0, max_w / rot.width, max_h / rot.height)
            if scale > 0.55:
                break
        rot = rot.resize((max(1, int(rot.width * scale)), max(1, int(rot.height * scale))), Image.LANCZOS)
        x = int(c * cw + (cw - rot.width) / 2 + random.uniform(-0.04, 0.04) * cw)
        y = int(r * ch + (ch - rot.height) / 2 + random.uniform(-0.04, 0.04) * ch)
        alpha = rot.split()[3]
        sh = Image.new("RGBA", rot.size, (0, 0, 0, 90)); sh.putalpha(alpha.point(lambda a: int(a * 0.35)))
        shadow_layer.alpha_composite(sh, (x + 5, y + 6))
        obj_layer.alpha_composite(rot, (x, y))
    img.alpha_composite(shadow_layer.filter(ImageFilter.GaussianBlur(4)))
    img.alpha_composite(obj_layer)
    return img.convert("RGB")


if __name__ == "__main__":
    os.makedirs(OUT, exist_ok=True)
    specs = [("demo-a-5-objects.jpg", 5, 11, 3, 2), ("demo-b-8-objects.jpg", 8, 22, 4, 2), ("demo-c-12-objects.jpg", 12, 33, 4, 3)]
    for name, count, seed, cols, rows in specs:
        compose(count, seed, cols, rows).save(os.path.join(OUT, name), quality=88, optimize=True)
        print("wrote", name, count)
