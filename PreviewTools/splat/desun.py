#!/usr/bin/env python3
"""Take the daylight out of a splat's horizontal surfaces (floor, table and counter tops) before relighting.

  python3 PreviewTools/splat/desun.py IN.ply OUT.ply [--cell 0.05] [--keep 0.35]

The capture was made in sunshine: bright sun patches and sharp chair/table shadows are painted into the floor's
colours. They are larger than the wood grain and plank seams, so each horizontal splat's colour is divided by the
average colour around it (cells of --cell metres, blurred to about 2.5 cells, kept per 10 cm height so the table
doesn't mix with the floor), and multiplied by one even tone per surface: the --keep quantile of those averages
(below the middle, i.e. the tone of the surface out of the sun). Grain finer than the cells stays.
Walls and anything not facing up/down are left alone by that step; a second step (--lift-cell) lifts soft near-black
smudges on light walls and ceilings to the colour around them. Uses read_ply/write_ply from clean.py; numpy only.
"""
import argparse, os, sys
import numpy as np
sys.path.insert(0, os.path.dirname(__file__))
from clean import read_ply, write_ply

SH0 = 0.28209479


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('src'); ap.add_argument('dst')
    ap.add_argument('--cell', type=float, default=0.05)
    ap.add_argument('--keep', type=float, default=0.35)
    ap.add_argument('--lift-cell', type=float, default=0.25, help='metres; 0 = leave dark smudges alone')
    ap.add_argument('--light', type=float, default=0.4, help='brightness counted as a light surface')
    ap.add_argument('--ceil-min', type=float, default=1.9, help='metres above the floor where ceilings start; 0 = off')
    ap.add_argument('--ceil-cell', type=float, default=0.25)
    a = ap.parse_args()
    d = read_ply(a.src); n = len(d)
    P = np.stack([d['x'], d['y'], d['z']], 1).astype(np.float64)
    alpha = 1 / (1 + np.exp(-d['opacity'].astype(np.float64)))
    col = 0.5 + SH0 * np.stack([d['f_dc_0'], d['f_dc_1'], d['f_dc_2']], 1).astype(np.float64)

    # Horizontal surface splats: flat discs whose short axis points up/down.
    q = np.stack([d['rot_0'], d['rot_1'], d['rot_2'], d['rot_3']], 1).astype(np.float64)
    q /= np.linalg.norm(q, axis=1, keepdims=True); w, x, y, z = q.T
    R = np.stack([
        np.stack([1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y)], 1),
        np.stack([2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x)], 1),
        np.stack([2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y)], 1)], 1)
    S = np.stack([d['scale_0'], d['scale_1'], d['scale_2']], 1)
    k = np.argmin(S, 1); N = R[np.arange(n), :, k]
    flat = np.exp(S.min(1) - np.median(S, 1))
    horiz = (np.abs(N[:, 1]) > 0.85) & (flat < 0.5) & (alpha > 0.05)
    print(f'{horiz.sum()} of {n} splats lie on horizontal surfaces')

    lo = P[horiz].min(0) - 0.2
    cs = np.array([a.cell, 0.1, a.cell])
    gi = ((P - lo) / cs).astype(int); gd = gi[horiz].max(0) + 3
    ok = horiz & np.all((gi >= 0) & (gi < gd), 1)
    flat_i = np.ravel_multi_index(gi[ok].T, gd)

    def blur(v):  # in x and z only
        for ax in (0, 2):
            for _ in range(2):
                pad = [(0, 0)] * 3; pad[ax] = (1, 1); c = np.pad(v, pad)
                v = (np.take(c, range(0, v.shape[ax]), ax) + np.take(c, range(1, v.shape[ax] + 1), ax) + np.take(c, range(2, v.shape[ax] + 2), ax)) / 3
        return v
    wt = alpha[ok]
    W = blur(np.bincount(flat_i, wt, gd.prod()).reshape(gd))
    local = np.zeros((ok.sum(), 3))
    for ch in range(3):
        local[:, ch] = (blur(np.bincount(flat_i, wt * col[ok, ch], gd.prod()).reshape(gd)).ravel() / np.maximum(W.ravel(), 1e-9))[flat_i]

    # One even tone per surface layer (10 cm of height): the --keep quantile of the local averages, by brightness.
    layer = gi[ok, 1]
    target = np.zeros_like(local)
    for L in np.unique(layer):
        m = layer == L
        if m.sum() < 50: target[m] = local[m]; continue
        lum = local[m] @ [0.3, 0.59, 0.11]
        pick = np.abs(lum - np.quantile(lum, a.keep)) <= np.quantile(np.abs(lum - np.quantile(lum, a.keep)), 0.1)
        target[m] = local[m][pick].mean(0)
    ratio = np.clip(target / np.maximum(local, 0.02), 0.35, 2.5)

    out = d.copy()
    newc = col[ok] * ratio
    for ch in range(3):
        v = out[f'f_dc_{ch}']; v[ok] = (newc[:, ch] - 0.5) / SH0; out[f'f_dc_{ch}'] = v
    rest = sorted([nm for nm in d.dtype.names if nm.startswith('f_rest_')], key=lambda nm: int(nm[7:])); per = len(rest) // 3
    for ch in range(3):
        for nm in rest[ch * per:(ch + 1) * per]:
            v = out[nm]; v[ok] = d[nm][ok] * ratio[:, ch]; out[nm] = v
    r = ratio @ [0.3, 0.59, 0.11]
    print(f'evened {ok.sum()} splats: brightness change p5/50/95 {np.percentile(r, [5, 50, 95]).round(2).tolist()}')

    # Dark smudges: soft see-through blobs that are near black in the scan, sitting on light walls and ceilings.
    # In daylight they read as faint shading; in the evening as dirt. Where most of the surrounding opacity
    # (--lift-cell metres) is light, lift those blobs to the surroundings' light colour. Small solid dark things
    # (curtain rod, handles, vents, light holes) are opaque and small, so they keep their colour.
    if a.lift_cell > 0:
        col2 = 0.5 + SH0 * np.stack([out['f_dc_0'], out['f_dc_1'], out['f_dc_2']], 1).astype(np.float64)
        lum = col2 @ [0.3, 0.59, 0.11]
        size = np.exp(S.max(1))
        g = a.lift_cell; lo2 = np.percentile(P, 0.2, 0) - 0.5
        gi2 = np.clip(((P - lo2) / g).astype(int), 0, None); gd2 = gi2.max(0) + 1; fi = np.ravel_multi_index(gi2.T, gd2)
        def blur3(v):
            for ax in range(3):
                pad = [(0, 0)] * 3; pad[ax] = (1, 1); c = np.pad(v, pad)
                v = (np.take(c, range(0, v.shape[ax]), ax) + np.take(c, range(1, v.shape[ax] + 1), ax) + np.take(c, range(2, v.shape[ax] + 2), ax)) / 3
            return v
        bright = lum > a.light
        Wall = blur3(np.bincount(fi, alpha, gd2.prod()).reshape(gd2)).ravel()
        Wb = blur3(np.bincount(fi, alpha * bright, gd2.prod()).reshape(gd2)).ravel()
        ref = np.zeros((n, 3))
        for ch in range(3):
            ref[:, ch] = (blur3(np.bincount(fi, alpha * bright * col2[:, ch], gd2.prod()).reshape(gd2)).ravel() / np.maximum(Wb, 1e-9))[fi]
        light_here = (Wb / np.maximum(Wall, 1e-9))[fi] > 0.45
        detail = (alpha > 0.7) & (size < 0.025)
        dark = light_here & ~detail & (lum < 0.6 * (ref @ [0.3, 0.59, 0.11]))
        newc = ref[dark] * 0.92
        for ch in range(3):
            v = out[f'f_dc_{ch}']; v[dark] = (newc[:, ch] - 0.5) / SH0; out[f'f_dc_{ch}'] = v
        for nm in rest:
            v = out[nm]; v[dark] = 0; out[nm] = v
        print(f'lifted {dark.sum()} dark smudge splats on light surfaces')

    # Ceilings: the scan has broad soft dark smears there, too much of the surface for the step above to call it
    # "light here". In each --ceil-cell column, splats within 30 cm of the top surface (between --ceil-min and 3.3 m
    # above the floor) that are much darker than the ceiling's own light tone take that tone; small solid fittings stay.
    if a.ceil_min > 0:
        col3 = 0.5 + SH0 * np.stack([out['f_dc_0'], out['f_dc_1'], out['f_dc_2']], 1).astype(np.float64)
        lum = col3 @ [0.3, 0.59, 0.11]
        h = -P[:, 1] - 0.1  # source is y-down, floor at y = -0.1
        zone = (h > a.ceil_min) & (h < 3.3)
        g = a.ceil_cell; lo2 = P[:, [0, 2]].min(0)
        ci = ((P[:, [0, 2]] - lo2) / g).astype(int); cd = ci.max(0) + 1; fc = np.ravel_multi_index(ci.T, cd)
        top = np.full(cd.prod(), -np.inf); sel = zone & (alpha > 0.5)
        np.maximum.at(top, fc[sel], h[sel])
        cand = zone & (h > top[fc] - 0.3)

        def blur2(v):
            for ax in range(2):
                for _ in range(2):
                    pad = [(0, 0)] * 2; pad[ax] = (1, 1); c = np.pad(v, pad)
                    v = (np.take(c, range(0, v.shape[ax]), ax) + np.take(c, range(1, v.shape[ax] + 1), ax) + np.take(c, range(2, v.shape[ax] + 2), ax)) / 3
            return v.ravel()
        w = alpha * cand
        mean = blur2(np.bincount(fc, w * lum, cd.prod()).reshape(cd)) / np.maximum(blur2(np.bincount(fc, w, cd.prod()).reshape(cd)), 1e-9)
        lightw = w * (lum > 0.8 * mean[fc])  # the ceiling's own light tone: splats above ~the cell's average
        W2 = np.maximum(blur2(np.bincount(fc, lightw, cd.prod()).reshape(cd)), 1e-9)
        ref = np.stack([blur2(np.bincount(fc, lightw * col3[:, ch], cd.prod()).reshape(cd)) / W2 for ch in range(3)], 1)[fc]
        size = np.exp(S.max(1)); detail = (alpha > 0.7) & (size < 0.025)
        dark = cand & ~detail & (lum < 0.6 * (ref @ [0.3, 0.59, 0.11])) & (W2[fc] > 1e-6)
        newc = ref[dark] * 0.95
        for ch in range(3):
            v = out[f'f_dc_{ch}']; v[dark] = (newc[:, ch] - 0.5) / SH0; out[f'f_dc_{ch}'] = v
        for nm in rest:
            v = out[nm]; v[dark] = 0; out[nm] = v
        print(f'ceilings: lifted {dark.sum()} of {cand.sum()} splats near the ceiling')
    write_ply(a.dst, out)


if __name__ == '__main__':
    main()
