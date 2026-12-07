#!/usr/bin/env python3
"""Bake light switching into a Gaussian splat: one .ply per on/off combination of the home's room lights.

  python3 PreviewTools/splat/relight.py SPLAT.ply HOME.json PLACE.json OUT_DIR [--ambient 0.6] [--preview]

Lens Studio can't shade splats at runtime (no material on GaussianSplattingVisual), so the lighting is
worked out here, in the spirit of https://andrewkchan.dev/posts/lit-splat.html:
- each splat's surface normal = its flattest axis, turned toward open space (an occupancy grid of the splat);
- each light fitting in HOME.json "lightFixtures" (plus EXTRA below) lights a splat by n.l / d^2,
  with a shadow test marched through the occupancy grid;
- daylight mode: the capture is taken as "every light on", so with some lights off a splat keeps
      (A + sum of the lights still on) / (A + sum of all lights)
  of its colour, A being the daylight/ambient share (--ambient, times the typical light level);
- --evening E: late evening instead: E x blue dusk everywhere, plus for each light that is on a warm soft fill
  over its room and its direct light (brighter near the fittings, shadowed).
Frame k has room light i on when bit i of k is set (living=1, kitchen=2, hallway=4, bedroom/study=8).
--preview writes top-down PNGs of the light share per room instead of the frames.
"""
import argparse, json, os, sys, time
import numpy as np
sys.path.insert(0, os.path.dirname(__file__))
from clean import read_ply, write_ply

# Fittings seen in the splat that share a switch with a button in HOME.json (lens cm), so their light counts too.
EXTRA = [
    (0, [-438, 121, -978]), (0, [-238, 121, -838]), (0, [-438, 121, -708]),      # rest of the dining wood-ceiling spots
    (0, [-1198, 125, -1078]),                                                     # third lounge downlight
    (1, [-26, 30, -448]), (1, [-148, 30, -448]),                                    # other two island pendants
    (1, [-158, -5, -243]), (1, [92, -5, -243]),                                    # rest of the under-cabinet strip
    (3, [-418, 121, -228]),
]
VOX = 0.08  # metres


def lens_to_splat(p, place):
    ax, ay, az = place['at']; s = place['scale']
    return np.array([(ax - p[0]) / s, (ay - p[1]) / s, (p[2] - az) / s])  # asset is flipped in X and Y


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('src'); ap.add_argument('home'); ap.add_argument('place'); ap.add_argument('out')
    ap.add_argument('--ambient', type=float, default=0.6)
    ap.add_argument('--floor', type=float, default=0.12, help='never darker than this share of the capture')
    ap.add_argument('--preview', action='store_true')
    ap.add_argument('--evening', type=float, default=0.0, help='late evening: dusk light through the windows as a share of the typical light (0 = keep daylight)')
    ap.add_argument('--gain', type=float, default=1.25, help='evening: how bright a room gets with its light on')
    ap.add_argument('--smooth', type=float, default=0.2, help='metres: average the light over cells this size (0 = per splat)')
    ap.add_argument('--frames', default='all', help='comma list of frame numbers to write (default all 16)')
    a = ap.parse_args()
    t0 = time.time()
    d = read_ply(a.src)
    home = json.load(open(a.home)); place = json.load(open(a.place))
    P = np.stack([d['x'], d['y'], d['z']], 1).astype(np.float32)
    alpha = (1 / (1 + np.exp(-d['opacity'].astype(np.float32))))
    n = len(d)

    # Occupancy grid: how much splat opacity sits in each voxel.
    lo = np.percentile(P, 0.2, 0) - 0.5; hi = np.percentile(P, 99.8, 0) + 0.5
    dims = np.ceil((hi - lo) / VOX).astype(int)
    idx = np.clip(((P - lo) / VOX).astype(int), 0, dims - 1)
    occ = np.zeros(dims, np.float32)
    np.add.at(occ, (idx[:, 0], idx[:, 1], idx[:, 2]), alpha)
    dens = np.minimum(1, occ * 0.3)  # per-voxel opacity seen by a passing ray (splats are fuzzy: keep shadows soft)
    print(f'grid {dims.tolist()} ({time.time()-t0:.0f}s)')

    def look(Q):
        i = ((Q - lo) / VOX).astype(int)
        ok = np.all((i >= 0) & (i < dims), 1)
        out = np.zeros(len(Q), np.float32)
        j = i[ok]; out[ok] = dens[j[:, 0], j[:, 1], j[:, 2]]
        return out

    # Normals: the shortest axis of each gaussian, pointing to the emptier side.
    q = np.stack([d['rot_0'], d['rot_1'], d['rot_2'], d['rot_3']], 1).astype(np.float32)
    q /= np.linalg.norm(q, axis=1, keepdims=True)
    w, x, y, z = q.T
    R = np.stack([
        np.stack([1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y)], 1),
        np.stack([2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x)], 1),
        np.stack([2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y)], 1)], 1)  # rows
    S = np.stack([d['scale_0'], d['scale_1'], d['scale_2']], 1)
    k = np.argmin(S, 1)
    N = R[np.arange(n), :, k]  # column k = the flattest axis
    flat = np.exp(S.min(1)) / np.exp(np.median(S, 1))  # 1 = round blob, small = a disc with a clear normal
    side = look(P + N * 0.16) + look(P + N * 0.3) - look(P - N * 0.16) - look(P - N * 0.3)
    N[side > 0] *= -1
    print(f'normals ({time.time()-t0:.0f}s)')

    fixtures = [(f['light'], f['at']) for f in home['lightFixtures']] + EXTRA
    rooms = 4
    cache = os.path.join(a.out, 'light.npz'); key = json.dumps([fixtures, os.path.getsize(a.src), 'v3'])
    if os.path.exists(cache) and str(np.load(cache)['key']) == key:
        L = np.load(cache)['L']; fixtures = []; print('light from cache')
    else:
        L = np.zeros((rooms, n), np.float32)
        steps = 60
        for li, at in fixtures:
            Lp = lens_to_splat(at, place).astype(np.float32)
            v = Lp - P; dist = np.linalg.norm(v, axis=1); l = v / np.maximum(dist, 1e-4)[:, None]
            ndl = np.einsum('ij,ij->i', N, l)
            # Blobs with no clear facing take light from any side (soft things, fabric).
            lam = np.where(flat < 0.5, np.maximum(ndl, 0), 0.5 + 0.5 * np.abs(ndl))
            T = np.ones(n, np.float32)
            live = lam > 0
            for s in range(1, steps):
                f = s / steps
                # skip a little around the splat and the fitting itself
                near = (dist * f > 0.12) & (dist * (1 - f) > 0.15) & live
                if not near.any(): continue
                Q = P[near] + v[near] * f
                T[near] *= (1 - look(Q)) ** (dist[near] / steps / VOX)
            # Soft: fuzzy splat walls make hard shadows and grazing light look like dirt, so keep both gentle.
            L[li] += (0.45 + 0.55 * lam) * (0.55 + 0.45 * T) / (dist ** 2 + 0.3)
            print(f'  light {li} at {np.round(Lp, 2).tolist()} ({time.time()-t0:.0f}s)')

    if fixtures:
        os.makedirs(a.out, exist_ok=True); np.savez(cache, L=L, key=key)
    # Light worked out per splat is noisy (guessed normals, single shadow rays), which shows as grey blotches on
    # flat walls. Average it over a coarse grid (weighted by opacity), blur that, and read it back per splat.
    if a.smooth > 0:
        g = a.smooth; gd = np.ceil((hi - lo) / g).astype(int) + 1
        gi = np.clip(((P - lo) / g).astype(int), 0, gd - 1); flat_i = np.ravel_multi_index(gi.T, gd)
        def blur(v):
            for ax in range(3):
                for _ in range(2):  # two box passes ~ a gaussian about 1.5 cells wide
                    pad = [(0, 0)] * 3; pad[ax] = (1, 1); c = np.pad(v, pad)
                    v = (np.take(c, range(0, v.shape[ax]), ax) + np.take(c, range(1, v.shape[ax] + 1), ax) + np.take(c, range(2, v.shape[ax] + 2), ax)) / 3
            return v
        wgt = blur(np.bincount(flat_i, alpha, gd.prod()).reshape(gd).astype(np.float32))
        for r in range(rooms):
            num = blur(np.bincount(flat_i, alpha * L[r], gd.prod()).reshape(gd).astype(np.float32))
            L[r] = (num.ravel() / np.maximum(wgt.ravel(), 1e-6))[flat_i]
        print(f'light smoothed over {g * 100:.0f} cm cells ({time.time()-t0:.0f}s)')
    tot = L.sum(0)
    typ = np.median(tot[tot > np.percentile(tot, 20)])
    A = a.ambient * typ
    print(f'typical light {typ:.3f}, ambient {A:.3f}')
    os.makedirs(a.out, exist_ok=True)

    if a.preview:
        from PIL import Image
        for r in range(rooms):
            share = 1 - (A + tot - L[r]) / (A + tot)  # how much turning this light off removes
            sel = (alpha > .3) & (P[:, 1] > -2.3)
            X, Z = P[sel, 0], P[sel, 2]; o = np.argsort(-P[sel, 1])
            s = 30; x0, z0 = -7, -5; W, H = 19 * s, 13 * s
            im = np.zeros((H, W), np.float32)
            i = ((X[o] - x0) * s).astype(int); j = ((Z[o] - z0) * s).astype(int); kk = (i >= 0) & (i < W) & (j >= 0) & (j < H)
            im[j[kk], i[kk]] = share[sel][o][kk]
            Image.fromarray((np.clip(im, 0, 1) * 255).astype(np.uint8)).save(f'{a.out}/share_{r}.png')
        return

    dc = np.stack([d['f_dc_0'], d['f_dc_1'], d['f_dc_2']], 1)
    base = 0.5 + 0.28209479 * dc
    rest = [nm for nm in d.dtype.names if nm.startswith('f_rest_')]
    rest.sort(key=lambda nm: int(nm[7:])); per = len(rest) // 3
    DUSK = np.array([.55, .68, 1.0], np.float32); WARM = np.array([1.0, .84, .64], np.float32)
    # Which room each splat is in (HOME.json "rooms", lens cm; only up to the ceiling).
    FILL = 0.65
    lx = place['at'][0] - P[:, 0] * place['scale']; lz = place['at'][2] + P[:, 2] * place['scale']
    inroom = np.zeros((rooms, n), np.float32)
    ids = ['living', 'kitchen', 'hallway', 'bedroom']
    for room in home['rooms']:
        f = np.array(room['floor'], np.float32)
        m = (lx >= f[:, 0].min()) & (lx <= f[:, 0].max()) & (lz >= f[:, 1].min()) & (lz <= f[:, 1].max()) & (P[:, 1] > -3.3)
        inroom[ids.index(room['id']), m] = 1
    frames = range(2 ** rooms) if a.frames == 'all' else [int(f) for f in a.frames.split(',')]
    for frame in frames:
        on = np.array([(frame >> r) & 1 for r in range(rooms)], np.float32)
        lit = (on[:, None] * L).sum(0)
        if a.evening > 0:
            # Late evening: dim blue dusk everywhere, plus each light that is on: a soft fill over its own room
            # (stands in for light bouncing off the walls) and its direct light, brighter near the fittings, with shadows.
            light = (on[:, None] * (FILL * inroom + a.gain * 0.5 * np.minimum(L / typ, 1.6))).sum(0)
            s = a.evening * DUSK[None, :] + np.minimum(light, 1.5)[:, None] * WARM[None, :]
            s = np.clip(s, 0.03, 1.6)
        else:
            s = np.repeat(np.maximum(a.floor, (A + lit) / (A + tot))[:, None], 3, 1)
        out = d.copy()
        c = base * s
        for ch in range(3):
            out[f'f_dc_{ch}'] = (c[:, ch] - 0.5) / 0.28209479
            for nm in rest[ch * per:(ch + 1) * per]: out[nm] = d[nm] * s[:, ch]
        write_ply(f'{a.out}/frame_{frame:02d}.ply', out)
        print(f'frame {frame:2d} lights {on.astype(int).tolist()} mean scale {s.mean():.2f} ({time.time()-t0:.0f}s)')


if __name__ == '__main__':
    main()
