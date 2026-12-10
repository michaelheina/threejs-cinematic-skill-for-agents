#!/usr/bin/env python3
# Colour match against the reference: mean RGB of the same zones of the frame in the reference and in a render, and
# their ratios. Fix the look by the ratios, not by eye. usage: python3 tools/measure.py reference.png render.png
import sys
from PIL import Image
import numpy as np
W, H = 1462, 628
ref = np.asarray(Image.open(sys.argv[1]).convert('RGB').resize((W, H))).astype(float)
our = np.asarray(Image.open(sys.argv[2]).convert('RGB').resize((W, H))).astype(float)
zones = {'sky_top_right': (0.80, 0.0, 1.0, 0.25), 'horizon_right': (0.85, 0.55, 1.0, 0.65), 'clouds_left': (0.0, 0.70, 0.25, 0.85),
         'clouds_right': (0.8, 0.75, 1.0, 0.95), 'glow_under': (0.42, 0.62, 0.62, 0.85), 'jets_bottom': (0.48, 0.85, 0.62, 1.0),
         'hull_front': (0.45, 0.2, 0.62, 0.4), 'planet': (0.0, 0.0, 0.12, 0.2), 'whole': (0, 0, 1, 1)}
for k, (x0, y0, x1, y1) in zones.items():
    a = ref[int(y0*H):int(y1*H), int(x0*W):int(x1*W)].reshape(-1, 3).mean(0); b = our[int(y0*H):int(y1*H), int(x0*W):int(x1*W)].reshape(-1, 3).mean(0)
    print(f'{k:14s} ref {a.round(0)} ours {b.round(0)} ratio {(a/np.maximum(b, 1)).round(2)}')
# tone and colour: luminance percentiles and mean saturation (lifted blacks, clipped highlights, washed-out colour)
for name, x in (('ref', ref), ('ours', our)):
    L = 0.2126*x[..., 0] + 0.7152*x[..., 1] + 0.0722*x[..., 2]; mx = x.max(2); mn = x.min(2)
    sat = np.where(mx > 0, (mx - mn)/np.maximum(mx, 1), 0)
    print(f'{name:5s} luminance p1/p5/p50/p99 {[round(float(np.percentile(L, p))) for p in (1, 5, 50, 99)]}  saturation {sat.mean():.3f}')
