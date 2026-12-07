#!/usr/bin/env python3
"""Build the 16 room-light states straight from the World Labs Relight exports (no cleanup of our own).

  python3 PreviewTools/splat/wlframes.py ORIG.ply AMBIENT.ply ALLON.ply OUT [--frames all|0,15] [--keep room_hq.ply] [--max-height 2.8]

ORIG is the scan uploaded to World Labs (scene.ply). AMBIENT / ALLON are its "Relit splat" exports with all lights
hidden / shown: same splats in the same order, turned into World Labs' frame and with World Labs' colour and opacity
(no SH). Each frame takes the scan's position, rotation and scale (our frame, so place.json still fits) and World Labs'
opacity and colour: frame 0 = AMBIENT, frame 15 = ALLON, and in between each room whose bit is set (0 living,
1 kitchen, 2 hallway, 3 study) adds its share of ALLON - AMBIENT, split by each light's 1/d^2 (LIGHTS in wlcombine.py).
"""
import argparse, os, sys
import numpy as np
sys.path.insert(0, os.path.dirname(__file__))
from clean import read_ply, write_ply
from wlcombine import LIGHTS, WL_YAW


def main():
    ap = argparse.ArgumentParser()
    for n in ('orig', 'ambient', 'allon', 'out'): ap.add_argument(n)
    ap.add_argument('--frames', default='all')
    ap.add_argument('--max-height', type=float, default=0, help='metres above the floor; splats higher up are dropped (the scan\'s upper floor starts about 3.0 m, the downstairs ceiling is at 2.55-2.75 m), 0 = keep all')
    ap.add_argument('--cut-box', help='lens cm x0,x1,z0,z1: limit --max-height to this floor area (the kitchen, under the upper floor)')
    ap.add_argument('--desk', help='PreviewTools/splat/desk.json: the study monitor glows in every frame, the desk lamp lights the desk with the study light')
    ap.add_argument('--keep', help='a PLY whose splats (matched by exact position) are the ones to keep, e.g. room_hq.ply (floaters removed by clean.py)')
    a = ap.parse_args()
    os.makedirs(a.out, exist_ok=True)
    o, am, al = read_ply(a.orig), read_ply(a.ambient), read_ply(a.allon)
    assert len(o) == len(am) == len(al)
    P = np.stack([o['x'], o['y'], o['z']], 1).astype(np.float64)
    t = np.radians(WL_YAW); c, s = np.cos(t), np.sin(t)
    W = np.stack([P[:, 0] * c + P[:, 2] * s, -P[:, 1], P[:, 0] * s - P[:, 2] * c], 1)
    assert np.abs(W - np.stack([am['x'], am['y'], am['z']], 1)).max() < 1e-3, 'export is not in the expected frame'
    share = np.zeros((4, len(W)))
    for bit, x, y, z, k in LIGHTS:
        share[bit] += k / (((W - [x, y, z]) ** 2).sum(1) + 0.05)
    share /= share.sum(0, keepdims=True)

    dcA = np.stack([am[f'f_dc_{i}'] for i in range(3)], 1).astype(np.float64)
    dcL = np.stack([al[f'f_dc_{i}'] for i in range(3)], 1).astype(np.float64) - dcA
    names = ['x', 'y', 'z', 'rot_0', 'rot_1', 'rot_2', 'rot_3', 'scale_0', 'scale_1', 'scale_2', 'opacity', 'f_dc_0', 'f_dc_1', 'f_dc_2']
    out = np.zeros(len(o), [(n, '<f4') for n in names])
    for n in names[:10]: out[n] = o[n]
    out['opacity'] = am['opacity']
    if a.keep:
        def key(d): return np.ascontiguousarray(np.stack([d['x'], d['y'], d['z']], 1).astype('<f4')).view('V12').ravel()
        ko, kk = key(o), np.sort(key(read_ply(a.keep)))
        pos = np.clip(np.searchsorted(kk, ko), 0, len(kk) - 1); sel = kk[pos] == ko
        print(f'keeping {sel.sum()} of {len(o)} splats')
        out, dcA, dcL, share = out[sel], dcA[sel], dcL[sel], share[:, sel]
    if a.max_height > 0:
        low = -out['y'] - 0.1 <= a.max_height  # scan is y-down, floor at y = -0.1
        if a.cut_box:  # lens = (-208 - 100x, ., -838 + 100z)
            x0, x1, z0, z1 = map(float, a.cut_box.split(','))
            lx, lz = -208 - 100 * out['x'], -838 + 100 * out['z']
            low |= ~((lx >= x0) & (lx <= x1) & (lz >= z0) & (lz <= z1))
        print(f'height cut at {a.max_height} m: dropping {(~low).sum()} splats above it')
        out, dcA, dcL, share = out[low], dcA[low], dcL[low], share[:, low]
    # The study desk (--desk): the monitor is on, so its screen is brighter in every frame and spills a little cool
    # light onto the desk and wall; the desk lamp (on with the study light) throws a warm pool on the desk round it.
    SH0 = 0.28209479
    lens = np.stack([-208 - 100 * out['x'], -145 - 100 * out['y'], -838 + 100 * out['z']], 1).astype(np.float64)
    glow, spill, pool = None, None, None
    if a.desk:
        import json
        D = json.load(open(a.desk)); s = D['screen']; rel = lens - s['c']
        dn, da, db = rel @ s['n'], rel @ s['a'], rel[:, 1]
        glow = (np.abs(dn) < s['depth']) & (np.abs(da) < s['half'][0]) & (np.abs(db) < s['half'][1])
        dist = np.linalg.norm(rel, axis=1); sp = s['spill']
        spill = np.clip(1 - dist / sp['r'], 0, 1) ** 2 * sp['k'] * (dn > -2) * ~glow
        L = D['lamp']; at = np.array([L['shade'][0], L['deskY'], L['shade'][2]])
        dl = np.linalg.norm((lens - at) * [1, 1.6, 1], axis=1)  # flatter pool: falls off faster up and down
        pool = np.clip(1 - dl / L['r'], 0, 1) ** 2 * L['k']
        near = np.linalg.norm(lens - L['shade'], axis=1) < 7  # the shade itself glows
        pool[near] = np.maximum(pool[near], 1.2)
        # Other things that are on (the hi-fi): each 'glows' box (lens cm, min/max corners) brightens in every frame,
        # each 'spills' sphere adds a soft light around it.
        extra = []
        for gl in D.get('glows', []):
            m = np.all((lens >= gl['min']) & (lens <= gl['max']), 1); extra.append((m, gl)); print(f"  {gl['name']}: {m.sum()} splats")
        # Each spill light keeps its own colour (they used to be added to the screen's, and so took its cool tint).
        spills = [(np.clip(1 - np.linalg.norm(lens - spl['c'], axis=1) / spl['r'], 0, 1) ** 2 * spl['k'], spl['tint']) for spl in D.get('spills', [])]
        print(f'desk: {glow.sum()} screen splats, {(spill > .01).sum()} lit by the screen, {(pool > .01).sum()} by the lamp, {len(spills)} other spill lights')
    frames = range(16) if a.frames == 'all' else [int(f) for f in a.frames.split(',')]
    for k in frames:
        dc = dcA.copy()
        for r in range(4):
            if k >> r & 1: dc += dcL * share[r][:, None]
        if a.desk:
            c = 0.5 + SH0 * dc
            g = 1 + spill[:, None] * sp['tint']
            for w, tint in spills: g = g + w[:, None] * tint
            if k >> L['bit'] & 1: g = g + pool[:, None] * L['tint']
            c = c * g
            c[glow] = np.minimum(1, c[glow] * s['gain'] + s['lift'])
            for m, gl in extra: c[m] = np.minimum(1, (c[m] * gl['gain'] + gl['lift']) * gl['tint'])
            dc = (np.minimum(c, 1.05) - 0.5) / SH0
        for i in range(3): out[f'f_dc_{i}'] = dc[:, i].astype('<f4')
        write_ply(os.path.join(a.out, f'frame_{k:02d}.ply'), out)
        lum = (0.5 + 0.28209479 * dc) @ [0.3, 0.59, 0.11]
        print(f'frame {k:2d}: brightness p10/50/90 {np.percentile(lum, [10, 50, 90]).round(3).tolist()}')


if __name__ == '__main__':
    main()
