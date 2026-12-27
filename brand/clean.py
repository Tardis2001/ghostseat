"""Makes brand/icon.png, the clean master, from the generated art: one shape, smooth edge, no light fringe.

Usage: python3 brand/clean.py   (needs Pillow and numpy; only when the art changes)
"""
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

HERE = Path(__file__).parent
art = Image.open(HERE / "source/icon-transparent.png").convert("RGBA")
w, h = art.size

# The background is everything reachable from a corner: loose specks go away and holes close.
solid = art.getchannel("A").point(lambda v: 255 if v > 127 else 0).filter(ImageFilter.MedianFilter(9))
for corner in [(0, 0), (w - 1, 0), (0, h - 1), (w - 1, h - 1)]:
    if solid.getpixel(corner) == 0:
        ImageDraw.floodfill(solid, corner, 128)
shape = solid.point(lambda v: 0 if v == 128 else 255)

# The cut was made pixel by pixel. A wide blur and a narrow ramp round it off again, a little inside.
soft = shape.filter(ImageFilter.GaussianBlur(9))
alpha = soft.point(lambda v: max(0, min(255, round((v - 140) * 255 / 40))))

# The outline is one colour: painting its outer part removes what the old background left behind.
core = shape.filter(ImageFilter.GaussianBlur(12)).point(lambda v: 255 if v > 250 else 0)
deeper = shape.filter(ImageFilter.GaussianBlur(24)).point(lambda v: 255 if v > 250 else 0)
ring = (np.array(core) == 255) & (np.array(deeper) == 0)
outline = tuple(int(v) for v in np.median(np.array(art)[ring][:, :3], axis=0))
flat = Image.new("RGB", (w, h), outline)
flat.paste(art.convert("RGB"), mask=core)
flat.putalpha(alpha)

box = alpha.getbbox()
side = max(box[2] - box[0], box[3] - box[1])
pad = round(side * 0.02)
out = Image.new("RGBA", (side + 2 * pad,) * 2, (*outline, 0))
out.paste(flat.crop(box), (pad + (side - (box[2] - box[0])) // 2, pad + (side - (box[3] - box[1])) // 2))
# Premultiplied, or the transparent pixels would bleed into the edge.
out.resize((1024, 1024), Image.Resampling.LANCZOS, reducing_gap=3).save(HERE / "icon.png", optimize=True)
print("outline", outline, "box", box)
