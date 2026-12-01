#!/usr/bin/env python3
"""Make the on-screen logos from the original artwork.

The originals (src/assets/elitext.png and donga.png) are opaque, flat-colour art on white.
They are left untouched (PDF documents keep using them). This script writes copies whose
white background is truly transparent, trimmed of empty margin, never resized or recoloured.

Each pixel is solved as  pixel = alpha * ink + (1 - alpha) * white,  so soft edges stay soft
and no white fringe is left on dark backgrounds. Run from the project root: needs Pillow.
"""
from PIL import Image

WHITE = (255, 255, 255)
LOGOS = {"elitext": [(20, 93, 160)], "donga": [(0, 74, 173), (255, 102, 0)]}
PAD = 4  # transparent pixels kept around the artwork

def solve(p, inks):
    best = None
    d = [w - c for w, c in zip(WHITE, p)]
    for ink in inks:
        v = [w - c for w, c in zip(WHITE, ink)]
        a = sum(x * y for x, y in zip(d, v)) / sum(y * y for y in v)
        err = sum((x - a * y) ** 2 for x, y in zip(d, v))
        if best is None or err < best[0]:
            best = (err, a, ink)
    return best

for name, inks in LOGOS.items():
    src = Image.open(f"src/assets/{name}.png").convert("RGB")
    out = Image.new("RGBA", src.size)
    cache = {}
    def conv(p):
        err, a, ink = solve(p, inks)
        if a <= 0.012:
            return (0, 0, 0, 0)
        if a >= 0.985:
            return (*p, 255)          # solid artwork: original colour, unchanged
        return (*ink, round(a * 255))
    px = src.load(); o = out.load()
    for y in range(src.height):
        for x in range(src.width):
            p = px[x, y]
            if p not in cache:
                cache[p] = conv(p)
            o[x, y] = cache[p]
    l, t, r, b = out.getchannel("A").getbbox()
    out = out.crop((max(l - PAD, 0), max(t - PAD, 0), min(r + PAD, src.width), min(b + PAD, src.height)))
    out.save(f"src/assets/{name}-ui.png", optimize=True)
    # check: laid back over white the copy must match the original
    ref = src.crop((max(l - PAD, 0), max(t - PAD, 0), min(r + PAD, src.width), min(b + PAD, src.height)))
    flat = Image.alpha_composite(Image.new("RGBA", out.size, (*WHITE, 255)), out).convert("RGB")
    diffs = [max(abs(i - j) for i, j in zip(m, n)) for m, n in zip(flat.load() and [flat.getpixel((x, y)) for y in range(out.height) for x in range(out.width)], [ref.getpixel((x, y)) for y in range(out.height) for x in range(out.width)])]
    big = sum(1 for v in diffs if v > 8)
    corners = [out.getpixel(c)[3] for c in ((0, 0), (out.width - 1, 0), (0, out.height - 1), (out.width - 1, out.height - 1))]
    print(f"{name}-ui.png {out.size} corners alpha={corners} max diff on white={max(diffs)} mean={sum(diffs)/len(diffs):.4f} pixels off by >8: {big}")
