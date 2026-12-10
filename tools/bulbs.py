# Measure how bulbs look in a set of pictures: python3 bulbs.py <glob> [max pictures]
import sys, glob, numpy as np
from PIL import Image
files = sorted(glob.glob(sys.argv[1])); step = max(1, len(files) // int(sys.argv[2]) if len(sys.argv) > 2 else 1); files = files[::step]
R = 12
yy, xx = np.mgrid[-R:R+1, -R:R+1]; rr = np.hypot(xx, yy); ring = np.rint(rr).astype(int)
out = {'red': [], 'blue': []}; spacing = []; backs = []; counts = []; noise = []
for f in files:
    im = np.asarray(Image.open(f).convert('RGB')).astype(np.float32); H, W, _ = im.shape
    v = im.max(axis=2)
    # local maxima that stand out
    from numpy.lib.stride_tricks import sliding_window_view
    pad = np.pad(v, 4, mode="edge"); mx = sliding_window_view(pad, (9, 9)).max(axis=(2, 3))
    from PIL import ImageFilter
    wide = np.asarray(Image.fromarray(v.astype(np.uint8)).filter(ImageFilter.BoxBlur(10))).astype(np.float32)
    pk = np.argwhere((v == mx) & (v > 200) & (v - wide > 100))
    # merge plateaus: keep one per 3px
    keep = []
    for y, x in pk:
        if all(abs(y - a) > 3 or abs(x - b) > 3 for a, b in keep): keep.append((y, x))
    pk = np.array(keep) if keep else np.zeros((0, 2), int)
    counts.append(len(pk)); backs.append(np.median(im.mean(axis=2)))
    # noise: std of high-pass on the darkest quarter... simple: median abs diff of neighbours
    g = im.mean(axis=2); noise.append(np.median(np.abs(g[:, 1:] - g[:, :-1])))
    if len(pk) < 5: continue
    d = np.hypot(pk[:, None, 0] - pk[None, :, 0], pk[:, None, 1] - pk[None, :, 1]); np.fill_diagonal(d, 1e9); nn = d.min(axis=1); spacing += list(nn)
    for (y, x), n in zip(pk, nn):
        if n < 12 or y < R or x < R or y >= H - R or x >= W - R: continue   # isolated bulbs only
        patch = im[y-R:y+R+1, x-R:x+R+1]
        prof = np.array([patch[ring == k].mean(axis=0) for k in range(R + 1)])   # ring -> rgb
        back = prof[10:13].mean(axis=0)
        mid = prof[2:5].mean(axis=0) - back
        if abs(mid[0] - mid[2]) < 15: continue
        out['red' if mid[0] > mid[2] else 'blue'].append(np.concatenate([prof.ravel(), back]))
print(f'{len(files)} pictures; bright spots per picture: median {np.median(counts):.0f}; nearest-neighbour gap px: median {np.median(spacing):.1f}; background level {np.median(backs):.0f}/255; pixel-to-pixel noise {np.median(noise):.1f}')
for name, rows in out.items():
    if len(rows) < 5: print(name, 'too few', len(rows)); continue
    a = np.median(np.array(rows), axis=0); prof = a[:-3].reshape(R + 1, 3); back = a[-3:]
    ex = prof - back; lum = ex.max(axis=1); main = 0 if name == 'red' else 2; other = 2 if name == 'red' else 0
    half = np.interp(0.5, (lum / lum[0])[::-1], np.arange(R + 1)[::-1]); tenth = np.interp(0.1, (lum / lum[0])[::-1], np.arange(R + 1)[::-1])
    print(f'{name}: {len(rows)} bulbs. centre rgb {prof[0].round()}  back rgb {back.round()}')
    print('   radius px:      ' + ' '.join(f'{k:5d}' for k in range(0, 9)))
    print('   main channel:   ' + ' '.join(f'{prof[k][main]:5.0f}' for k in range(0, 9)))
    print('   green:          ' + ' '.join(f'{prof[k][1]:5.0f}' for k in range(0, 9)))
    print('   other channel:  ' + ' '.join(f'{prof[k][other]:5.0f}' for k in range(0, 9)))
    print(f'   glow above background falls to half at {half:.1f}px, to a tenth at {tenth:.1f}px')
