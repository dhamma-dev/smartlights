"""Turn a night photo of a lit-up building into a simulator scene.

Finds the small round bulbs inside the regions named below, writes a copy of the photo with those
bulbs painted out (the backdrop), and a list of where each bulb was and what colour it showed.
The simulator hangs one of our lights at each spot.

    python3 tools/photo-scene.py <photo> <name> [check.png]

writes public/scenes/<name>.jpg and public/scenes/<name>.json. The regions are for one photo: the
British Columbia Parliament Buildings from across Victoria's Inner Harbour.
"""
import json
import sys

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage as nd

photo, name = sys.argv[1], sys.argv[2]
check = sys.argv[3] if len(sys.argv) > 3 else None

# Where the Christmas lights are, in photo pixels. Each group becomes one string.
# Rectangles are (x0, y0, x1, y1); anything longer is a polygon.
REGIONS = {
    'tree': [
        [(440, 530), (395, 560), (360, 700), (290, 900), (255, 1100), (255, 1222), (520, 1222), (650, 1185), (720, 1140),
         (720, 960), (600, 890), (590, 790), (545, 640), (505, 560)],
    ],
    'building': [
        (570, 725, 725, 910),  # the small turret by the tree
        (870, 800, 1350, 1095),  # left wing
        [(995, 700), (1022, 740), (1047, 790), (1047, 810), (943, 810), (943, 790), (968, 740)],  # its two domes
        [(1162, 700), (1187, 740), (1212, 790), (1212, 810), (1108, 810), (1108, 790), (1135, 740)],
        (1040, 783, 1120, 802),
        (1350, 785, 1500, 1095),  # centre block
        (1425, 610, 1535, 800),
        (1500, 600, 1960, 940),
        [(1775, 280), (1835, 280), (1840, 395), (1965, 560), (1965, 800), (1640, 800), (1640, 560), (1745, 395)],  # the dome
        (1930, 885, 2150, 915),  # the roof line running right
        (2140, 712, 2576, 968),  # right wing
    ],
}

# Things inside those regions that are not Christmas lights: street lamps, a lit doorway, windows
# of the towers behind. (x0, y0, x1, y1)
NOT = [(300, 1122, 342, 1165), (358, 1122, 400, 1165), (1380, 1030, 1500, 1095), (1532, 688, 1570, 730)]

im = Image.open(photo).convert('RGB')
W, H = im.size
rgb = np.asarray(im).astype(np.float32)
value = rgb.max(axis=2)


def disk(r):
    y, x = np.ogrid[-r:r + 1, -r:r + 1]
    return x * x + y * y <= r * r


# What is left when everything wider than a bulb is taken away: the bulbs, and little else.
# (Lit windows and lamps are bigger, so they go.)
small = value - nd.grey_opening(value, footprint=disk(8))
soft = nd.gaussian_filter(small, 1.2)
peak = (soft == nd.maximum_filter(soft, size=9)) & (soft > 24)

def region(shapes):
    mask = Image.new('L', (W, H), 0)
    draw = ImageDraw.Draw(mask)
    for s in shapes:
        if len(s) == 4 and not isinstance(s[0], tuple):
            draw.rectangle(s, fill=255)
        else:
            draw.polygon(s, fill=255)
    for s in NOT:
        draw.rectangle(s, fill=0)
    return np.asarray(mask) > 0


masks = {group: region(shapes) for group, shapes in REGIONS.items()}
found = {group: [] for group in REGIONS}
ys, xs = np.nonzero(peak & (masks['tree'] | masks['building']))
for x, y in zip(xs, ys):
    patch = rgb[max(0, y - 2):y + 3, max(0, x - 2):x + 3].reshape(-1, 3)
    top = patch.mean(axis=0).max()
    # The middle of a bright bulb is washed out towards white: take its colour from the edge
    # of the blob as well, where it still shows.
    ring = rgb[max(0, y - 5):y + 6, max(0, x - 5):x + 6].reshape(-1, 3)
    ring = ring[ring.max(axis=1) > 0.35 * top]
    rich = 1 - ring.min(axis=1) / ring.max(axis=1)
    hue = ring[np.argsort(rich)[-max(3, len(ring) // 5):]].mean(axis=0)
    hue = hue / hue.max()
    # Where the tree stands in front of the building, the tree's bulbs are the red and green ones.
    coloured = hue.min() < 0.45
    group = 'tree' if masks['tree'][y, x] and (coloured or not masks['building'][y, x]) else 'building'
    found[group].append((int(x), int(y), hue * min(1.0, top / 210)))

lights = []
strings = []
for group, here in found.items():
    # Along the string: start at the top and keep going to the nearest light not yet visited.
    left = sorted(here, key=lambda f: f[1])
    at = left.pop(0)
    order = [at]
    pts = np.array([[f[0], f[1]] for f in left], dtype=np.float32)
    alive = np.ones(len(left), dtype=bool)
    for _ in range(len(left)):
        d = ((pts - np.array(at[:2], dtype=np.float32)) ** 2).sum(axis=1)
        d[~alive] = np.inf
        k = int(d.argmin())
        alive[k] = False
        at = left[k]
        order.append(at)
    strings.append(len(order))
    lights += order
    print(f'{group}: {len(order)} lights')

# The backdrop: each bulb, and the glow round it, filled in from what surrounds it. Where bulbs
# crowd together the nearest clear surroundings are further off, so the fill reaches further.
hole = np.zeros((H, W), dtype=bool)
for x, y, _ in lights:
    hole[y, x] = True
hole = nd.binary_dilation(hole, structure=disk(9))
clear = (~hole).astype(np.float32)
fill = np.zeros_like(rgb)
done = np.zeros((H, W), dtype=bool)
for reach in (3, 6, 12, 24, 48, 96, 200):
    weight = nd.gaussian_filter(clear, reach)
    ok = (weight > 0.25) & ~done
    for k in range(3):
        fill[..., k][ok] = (nd.gaussian_filter(rgb[..., k] * clear, reach) / np.maximum(weight, 1e-3))[ok]
    done |= ok
# Never brighter than the darkest thing nearby: the surroundings are themselves lit by the bulbs.
behind = np.stack([nd.grey_opening(rgb[..., k], footprint=disk(8)) for k in range(3)], axis=2)
fill[~done] = 0
fill = np.minimum(fill, nd.gaussian_filter(behind, (3, 3, 0)) + 6)
cover = nd.gaussian_filter(hole.astype(np.float32), 1.5)[..., None]
out = rgb * (1 - cover) + fill * cover
Image.fromarray(out.clip(0, 255).astype(np.uint8)).save(f'public/scenes/{name}.jpg', quality=90)

json.dump({
    'width': W, 'height': H, 'strings': strings,
    # x, y in photo pixels, then the colour it showed in the photo
    'lights': [[x, y, *(int(round(v * 255)) for v in c)] for x, y, c in lights],
}, open(f'public/scenes/{name}.json', 'w'), separators=(',', ':'))

if check:
    mark = Image.fromarray(out.clip(0, 255).astype(np.uint8))
    d = ImageDraw.Draw(mark)
    for x, y, c in lights:
        d.ellipse((x - 3, y - 3, x + 3, y + 3), fill=tuple(int(v * 255) for v in c))
    mark.save(check)
