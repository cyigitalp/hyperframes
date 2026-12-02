#!/usr/bin/env python3
"""Probe: a neutral placeholder character for testing the cut-out path.

Plain coloured geometric parts (a test dummy, deliberately not any channel's
mascot). Writes what a slicer would produce from a pose sheet:

  sheet.png       the parts laid out apart on a flat background
  parts/*.png     one transparent PNG per part (and per variant)
  pivots.json     hf-cutout/1: bbox in the sheet, pivot (sheet px), parent, z,
                  and `place` (where the bbox sits in the 400 x 640 rig canvas)

Then: node ../../cutout.mjs convert pivots.json --out probe.rig.json
Needs Pillow. Deterministic: same files every run.
"""

import json
import os
import sys

from PIL import Image, ImageDraw

SS = 4  # supersampling
W, H = 400, 640
INK = (30, 34, 48, 255)
OUT = 4  # outline px
C = {
    "head": (214, 219, 226, 255),
    "torso": (58, 166, 160, 255),
    "panel": (246, 196, 64, 255),
    "hips": (74, 84, 104, 255),
    "limb": (46, 132, 128, 255),
    "leg": (74, 84, 104, 255),
    "hand": (246, 196, 64, 255),
    "foot": (40, 44, 58, 255),
    "white": (255, 255, 255, 255),
    "mouth": (120, 40, 52, 255),
}


def s(v):
    return [round(x * SS) for x in v]


def layer(draw_fn):
    im = Image.new("RGBA", (W * SS, H * SS), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    draw_fn(d)
    im = im.resize((W, H), Image.LANCZOS)
    bb = im.getbbox()
    return im.crop(bb), bb[:2]


def rrect(d, box, r, fill, outline=True):
    d.rounded_rectangle(s(box), radius=r * SS, fill=fill, outline=INK if outline else None,
                        width=OUT * SS if outline else 0)


def circ(d, cx, cy, r, fill, outline=True):
    d.ellipse(s([cx - r, cy - r, cx + r, cy + r]), fill=fill,
              outline=INK if outline else None, width=OUT * SS if outline else 0)


def line(d, pts, w=OUT):
    d.line([tuple(s(p)) for p in pts], fill=INK, width=w * SS, joint="curve")
    for p in (pts[0], pts[-1]):
        d.ellipse(s([p[0] - w / 2, p[1] - w / 2, p[0] + w / 2, p[1] + w / 2]), fill=INK)


def arc(d, box, a0, a1, w=OUT):
    d.arc(s(box), a0, a1, fill=INK, width=w * SS)


# name, variant, parent, z, pivot (canvas), draw
PARTS = []


def part(name, parent, z, pivot, fn, variant=None, extra=None):
    PARTS.append(dict(name=name, variant=variant, parent=parent, z=z, pivot=pivot, fn=fn,
                      extra=extra or {}))


part("hips", None, 2, (200, 392), lambda d: rrect(d, (128, 368, 272, 420), 14, C["hips"]))
part("torso", "hips", 3, (200, 392), lambda d: (
    rrect(d, (112, 226, 288, 398), 26, C["torso"]),
    rrect(d, (170, 270, 230, 330), 8, C["panel"]),
))
for side, x in (("L", 170), ("R", 230)):
    sx = -1 if side == "L" else 1
    part(f"thigh{side}", "hips", 1, (x, 400),
         lambda d, x=x: rrect(d, (x - 21, 388, x + 21, 512), 18, C["leg"]))
    part(f"shin{side}", f"thigh{side}", 1, (x, 505),
         lambda d, x=x: rrect(d, (x - 19, 494, x + 19, 610), 16, C["leg"]))
    part(f"foot{side}", f"shin{side}", 1.1, (x, 600),
         lambda d, x=x, sx=sx: rrect(d, (min(x, x + sx * 52) - 14, 596, max(x, x + sx * 52) + 14, 630),
                                     12, C["foot"]))
for side, x in (("L", 116), ("R", 284)):
    part(f"upperArm{side}", "torso", 4, (x, 250),
         lambda d, x=x: rrect(d, (x - 19, 232, x + 19, 344), 18, C["limb"]))
    part(f"foreArm{side}", f"upperArm{side}", 4.1, (x, 334),
         lambda d, x=x: rrect(d, (x - 17, 322, x + 17, 424), 16, C["limb"]))
    part(f"hand{side}", f"foreArm{side}", 4.2, (x, 418),
         lambda d, x=x: circ(d, x, 436, 21, C["hand"]), variant="open")
    part(f"hand{side}", f"foreArm{side}", 4.2, (x, 418),
         lambda d, x=x: (rrect(d, (x - 7, 436, x + 7, 482), 6, C["hand"]), circ(d, x, 432, 19, C["hand"])),
         variant="point")
part("head", "torso", 6, (200, 228), lambda d: (
    rrect(d, (180, 206, 220, 236), 6, C["hips"]),
    rrect(d, (122, 88, 278, 216), 30, C["head"]),
))
part("antenna", "head", 5.9, (200, 92), lambda d: (
    line(d, [(200, 92), (200, 46)], 6),
    circ(d, 200, 40, 11, C["panel"]),
))
for side, x in (("L", 164), ("R", 236)):
    part(f"eye{side}", "head", 7, (x, 146), lambda d, x=x: circ(d, x, 146, 19, C["white"]),
         variant="open")
    part(f"eye{side}", "head", 7, (x, 146), lambda d, x=x: circ(d, x, 146, 24, C["white"]),
         variant="wide")
    part(f"eye{side}", "head", 7, (x, 146), lambda d, x=x: arc(d, (x - 17, 132, x + 17, 156), 20, 160, 5),
         variant="closed")
    part(f"pupil{side}", f"eye{side}", 7.1, (x, 147), lambda d, x=x: circ(d, x, 147, 8, INK, False))
    part(f"brow{side}", "head", 7.5, (x, 114),
         lambda d, x=x: rrect(d, (x - 20, 109, x + 20, 119), 5, INK, False))
MOUTH = {
    "rest": lambda d: line(d, [(184, 192), (216, 192)], 5),
    "smile": lambda d: arc(d, (178, 170, 222, 200), 25, 155, 5),
    "laugh": lambda d: d.chord(s([176, 172, 224, 214]), 0, 180, fill=C["mouth"], outline=INK,
                               width=OUT * SS),
    "surprise": lambda d: d.ellipse(s([188, 178, 212, 208]), fill=C["mouth"], outline=INK,
                                    width=OUT * SS),
    "frown": lambda d: arc(d, (180, 188, 220, 212), 205, 335, 5),
    "think": lambda d: line(d, [(186, 196), (214, 190)], 5),
}
for v, fn in MOUTH.items():
    part("mouth", "head", 7.5, (200, 193), fn, variant=v)


def main(out):
    os.makedirs(os.path.join(out, "parts"), exist_ok=True)
    rendered = []
    for p in PARTS:
        im, (px, py) = layer(p["fn"])
        fname = p["name"] + (f"-{p['variant']}" if p["variant"] else "") + ".png"
        rendered.append((p, im, (px, py), fname))
    # lay the parts out apart on a flat sheet, in rows, like a pose sheet
    SW, GAP = 1100, 24
    x = y = GAP
    row_h = 0
    slots = []
    for p, im, place, fname in rendered:
        if x + im.width + GAP > SW:
            x, y, row_h = GAP, y + row_h + GAP, 0
        slots.append((x, y))
        x += im.width + GAP
        row_h = max(row_h, im.height)
    SH = y + row_h + GAP
    sheet = Image.new("RGBA", (SW, SH), (244, 241, 234, 255))
    entries = []
    for (p, im, place, fname), (sx, sy) in zip(rendered, slots):
        sheet.alpha_composite(im, (sx, sy))
        im.save(os.path.join(out, "parts", fname), optimize=True)
        e = {
            "name": p["name"],
            "file": f"parts/{fname}",
            "bbox": [sx, sy, im.width, im.height],
            "pivot": [sx + p["pivot"][0] - place[0], sy + p["pivot"][1] - place[1]],
            "parent": p["parent"],
            "z": p["z"],
            "place": list(place),
        }
        if p["variant"]:
            e["variant"] = p["variant"]
        entries.append(e)
    sheet.convert("RGB").save(os.path.join(out, "sheet.png"), optimize=True)
    manifest = {
        "format": "hf-cutout/1",
        "name": "probe",
        "version": "1.0.0",
        "sheet": {"file": "sheet.png", "size": [SW, SH]},
        "canvas": [W, H],
        "ground": [200, 630],
        "pupilRange": 7,
        "parts": entries,
    }
    with open(os.path.join(out, "pivots.json"), "w") as f:
        json.dump(manifest, f, indent=1)
        f.write("\n")
    print(f"{len(entries)} slices, sheet {SW}x{SH}")


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else os.path.dirname(os.path.abspath(__file__)))
