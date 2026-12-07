#!/usr/bin/env python3
"""Build the 16 room-light states from two World Labs Relight exports.

  python3 PreviewTools/splat/wlcombine.py ORIG.ply AMBIENT.ply ALLON.ply BASE.ply OUT [--max-gain 2.2] [--frames all|0,15]

ORIG is the scan that was uploaded to World Labs (scene.ply); AMBIENT and ALLON are its "Relit splat" PLY exports with
all lights hidden / all lights shown. They keep ORIG's splat order (World Labs only flips and turns them, see WL_YAW).
BASE is the scan we render (room_evening.ply: room_hq.ply with the sun taken out by desun.py), a subset of ORIG.

Per splat and channel, World Labs' light is read as a gain on the scan colour: ambient = AMBIENT / ORIG, lamps =
(ALLON - AMBIENT) / ORIG. The lamp gain is split between the rooms by each light's share of 1/d^2 at that splat
(LIGHTS: the 11 point lights in the Relight session, World Labs coordinates). Frame k (bit 0 living, 1 kitchen,
2 hallway, 3 study) = BASE colour x (ambient + lamp gains of the rooms whose bit is set), luminance gain capped at
--max-gain so the spots right under ceiling lights don't blow out. DC and the SH f_rest get the same per-channel gain.
"""
import argparse, os, sys
import numpy as np
sys.path.insert(0, os.path.dirname(__file__))
from clean import read_ply, write_ply

SH0 = 0.28209479
WL_YAW = -2.3  # degrees; World Labs shows scene.ply rotated 180 about X, then this about Y
# (room bit, x, y, z, intensity) in World Labs coordinates, as typed into the Relight session
LIGHTS = [(0, 2.36, 1.60, -0.09, 3), (1, -2.58, 1.60, -3.80, 3), (1, -1.36, 1.60, -3.85, 3), (1, -1.73, 1.37, -5.77, 1.5),
          (0, 0.40, 2.55, 0.03, 2), (0, 9.88, 2.60, -0.80, 2.5), (0, 10.35, 1.55, -0.22, 2), (0, 7.28, 1.45, 2.64, 1.5),
          (2, 4.38, 2.95, -2.98, 2), (3, 2.95, 2.55, -5.02, 2), (3, 5.89, 1.25, -4.22, 1.5)]


def dc(d):
    return 0.5 + SH0 * np.stack([d['f_dc_0'], d['f_dc_1'], d['f_dc_2']], 1).astype(np.float64)


def main():
    ap = argparse.ArgumentParser()
    for n in ('orig', 'ambient', 'allon', 'base', 'out'): ap.add_argument(n)
    ap.add_argument('--max-gain', type=float, default=2.2)
    ap.add_argument('--frames', default='all')
    ap.add_argument('--smooth', type=float, default=0.12, help='metres; 0 = per-splat gains')
    a = ap.parse_args()
    os.makedirs(a.out, exist_ok=True)
    o, am, al, base = read_ply(a.orig), read_ply(a.ambient), read_ply(a.allon), read_ply(a.base)
    assert len(o) == len(am) == len(al), 'exports must have the scan\'s splat count'

    # BASE splats -> their index in ORIG, by exact position.
    def key(d): return np.ascontiguousarray(np.stack([d['x'], d['y'], d['z']], 1).astype('<f4')).view('V12').ravel()
    ko, kb = key(o), key(base)
    order = np.argsort(ko); pos = np.searchsorted(ko[order], kb); pos = np.clip(pos, 0, len(ko) - 1)
    idx = order[pos]; found = ko[idx] == kb
    print(f'{found.sum()} of {len(base)} base splats matched in the scan')
    if not found.all(): sys.exit('base splats missing from the scan')

    co = np.maximum(dc(o)[idx], 0.05)
    g_amb = np.clip(dc(am)[idx] / co, 0, 4)
    g_lamp = np.clip((dc(al)[idx] - dc(am)[idx]) / co, 0, 20)

    # Split the lamp gain between rooms by each light's 1/d^2 share at the splat (World Labs coordinates).
    P = np.stack([o['x'], o['y'], o['z']], 1).astype(np.float64)[idx]
    t = np.radians(WL_YAW); c, s = np.cos(t), np.sin(t)
    W = np.stack([P[:, 0] * c + P[:, 2] * s, -P[:, 1], P[:, 0] * s - P[:, 2] * c], 1)
    share = np.zeros((4, len(W)))
    for bit, x, y, z, k in LIGHTS:
        share[bit] += k / (((W - [x, y, z]) ** 2).sum(1) + 0.05)
    share /= share.sum(0, keepdims=True)
    # Per-splat ratios are noisy (dark or see-through splats, and the channels disagree splat to splat: dark blotches
    # and rainbow speckle). Light varies smoothly, so take each gain as a ratio of opacity-weighted sums over --smooth
    # metre cells, blurred, and read back per splat.
    if a.smooth > 0:
        wt = (1 / (1 + np.exp(-o['opacity'].astype(np.float64))))[idx]
        lo, hi = np.percentile(P, 0.1, 0) - 0.3, np.percentile(P, 99.9, 0) + 0.3
        gi = np.clip(((P - lo) / a.smooth).astype(int), 0, None); gd = np.minimum(gi.max(0), ((hi - lo) / a.smooth).astype(int)) + 1
        gi = np.minimum(gi, gd - 1); fi = np.ravel_multi_index(gi.T, gd)

        def field(v):
            g = np.bincount(fi, wt * v, gd.prod()).reshape(gd)
            for ax in range(3):
                for _ in range(2):
                    pad = [(0, 0)] * 3; pad[ax] = (1, 1); c = np.pad(g, pad)
                    g = (np.take(c, range(0, g.shape[ax]), ax) + np.take(c, range(1, g.shape[ax] + 1), ax) + np.take(c, range(2, g.shape[ax] + 2), ax)) / 3
            return g.ravel()[fi]
        corig = dc(o)[idx]; camb = dc(am)[idx]; clamp_ = dc(al)[idx] - camb
        den = [np.maximum(field(np.maximum(corig[:, ch], 0)), 1e-6) for ch in range(3)]
        g_amb = np.stack([field(np.maximum(camb[:, ch], 0)) / den[ch] for ch in range(3)], 1)
        lamp_r = [np.stack([field(np.maximum(clamp_[:, ch], 0) * share[r]) / den[ch] for ch in range(3)], 1) for r in range(4)]
        g_amb = np.clip(g_amb, 0, 4); lamp_r = [np.clip(x, 0, 20) for x in lamp_r]
        print(f'smoothed gains over {a.smooth} m cells')
    else:
        lamp_r = [g_lamp * share[r][:, None] for r in range(4)]
    for r, nm in enumerate(['living', 'kitchen', 'hallway', 'study']):
        print(f'{nm}: mean lamp gain where it dominates {np.median((g_lamp * share[r][:, None])[share[r] > .6].sum(1) / 3):.2f}')

    cb = dc(base)
    rest = sorted([n for n in base.dtype.names if n.startswith('f_rest_')], key=lambda n: int(n[7:])); per = len(rest) // 3
    lum = np.array([0.3, 0.59, 0.11])
    frames = range(16) if a.frames == 'all' else [int(f) for f in a.frames.split(',')]
    for k in frames:
        g = g_amb.copy()
        for r in range(4):
            if k >> r & 1: g += lamp_r[r]
        gl = g @ lum; cap = np.minimum(1, a.max_gain / np.maximum(gl, 1e-6)); g *= cap[:, None]
        out = base.copy()
        nc = cb * g
        for ch in range(3):
            out[f'f_dc_{ch}'] = ((nc[:, ch] - 0.5) / SH0).astype('<f4')
            for nm in rest[ch * per:(ch + 1) * per]: out[nm] = (base[nm] * g[:, ch]).astype('<f4')
        write_ply(os.path.join(a.out, f'frame_{k:02d}.ply'), out)
        print(f'frame {k:2d}: luminance gain p10/50/90 {np.percentile(g @ lum, [10, 50, 90]).round(2).tolist()}, capped {(cap < 1).mean() * 100:.2f}%')


if __name__ == '__main__':
    main()
