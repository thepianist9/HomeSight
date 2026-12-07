#!/usr/bin/env python3
"""Shrink a 3D Gaussian Splat .ply for smooth playback in the Lens Studio preview.

  python3 PreviewTools/splat/clean.py IN.ply OUT.ply [--sh 1] [--max 600000] [--min-alpha 0.05] [--keep 0.995]

- drops splats that are nearly see-through (alpha < --min-alpha)
- drops stray floaters: splats outside the --keep quantile box of the scene
- trims view-dependent colour to SH degree --sh (0 = flat colour, 1 = a little sheen; source is usually 3)
- if still over --max splats, keeps the most visible ones (alpha x size)
Prints the scene bounds so the room can be lined up afterwards. Reads/writes binary little-endian .ply with numpy only.
"""
import argparse, sys
import numpy as np

TYPES = {'float': 'f4', 'float32': 'f4', 'double': 'f8', 'uchar': 'u1', 'uint8': 'u1', 'char': 'i1', 'int8': 'i1',
         'short': 'i2', 'ushort': 'u2', 'int': 'i4', 'int32': 'i4', 'uint': 'u4', 'uint32': 'u4'}


def read_ply(path):
    with open(path, 'rb') as f:
        if f.readline().strip() != b'ply':
            sys.exit('not a .ply file')
        props, count, fmt = [], 0, None
        in_vertex = False
        while True:
            line = f.readline().decode('ascii', 'replace').strip()
            if line.startswith('format'):
                fmt = line.split()[1]
            elif line.startswith('element'):
                _, name, n = line.split()
                in_vertex = name == 'vertex'
                if in_vertex:
                    count = int(n)
                elif count:
                    sys.exit('extra elements after vertex are not supported (compressed .ply? convert it to a plain .ply first)')
            elif line.startswith('property') and in_vertex:
                _, t, name = line.split()
                props.append((name, '<' + TYPES[t]))
            elif line == 'end_header':
                break
        if fmt != 'binary_little_endian':
            sys.exit(f'unsupported format {fmt}')
        data = np.fromfile(f, dtype=np.dtype(props), count=count)
    return data


def write_ply(path, data):
    inv = {v: k for k, v in TYPES.items() if k in ('float', 'double', 'uchar', 'char', 'short', 'ushort', 'int', 'uint')}
    head = ['ply', 'format binary_little_endian 1.0', f'element vertex {len(data)}']
    for name in data.dtype.names:
        head.append(f'property {inv[data.dtype[name].str[1:]]} {name}')
    head.append('end_header')
    with open(path, 'wb') as f:
        f.write(('\n'.join(head) + '\n').encode('ascii'))
        data.tofile(f)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('src'); ap.add_argument('dst')
    ap.add_argument('--sh', type=int, default=1, choices=[0, 1, 2, 3])
    ap.add_argument('--max', type=int, default=600000)
    ap.add_argument('--min-alpha', type=float, default=0.05)
    ap.add_argument('--keep', type=float, default=0.995)
    a = ap.parse_args()

    d = read_ply(a.src)
    n0 = len(d)
    alpha = 1 / (1 + np.exp(-d['opacity'].astype(np.float64)))
    xyz = np.stack([d['x'], d['y'], d['z']], 1).astype(np.float64)
    keep = alpha >= a.min_alpha
    lo, hi = np.quantile(xyz[keep], 1 - a.keep, 0), np.quantile(xyz[keep], a.keep, 0)
    keep &= np.all((xyz >= lo) & (xyz <= hi), 1)
    d, alpha, xyz = d[keep], alpha[keep], xyz[keep]
    n1 = len(d)

    if len(d) > a.max:
        size = np.exp(np.stack([d['scale_0'], d['scale_1'], d['scale_2']], 1).astype(np.float64)).prod(1) ** (1 / 3)
        top = np.argsort(-(alpha * size))[:a.max]
        d, xyz = d[np.sort(top)], xyz[np.sort(top)]

    # SH: f_rest_* are stored channel-major (15 per channel for degree 3); keep the first k per channel.
    rest = sorted([n for n in d.dtype.names if n.startswith('f_rest_')], key=lambda n: int(n[7:]))
    per = len(rest) // 3 if rest else 0
    k = (a.sh + 1) ** 2 - 1
    names = [n for n in d.dtype.names if not n.startswith('f_rest_')]
    out_rest = []
    if per and k:
        for c in range(3):
            out_rest += rest[c * per: c * per + min(k, per)]
    new_names = names + [f'f_rest_{i}' for i in range(len(out_rest))]
    out = np.empty(len(d), dtype=np.dtype([(n, '<f4') for n in new_names]))
    for n in names:
        out[n] = d[n]
    for i, n in enumerate(out_rest):
        out[f'f_rest_{i}'] = d[n]
    write_ply(a.dst, out)

    b0, b1 = xyz.min(0), xyz.max(0)
    print(f'splats: {n0} -> {n1} after cleanup -> {len(out)} kept; SH degree {a.sh} ({len(out_rest)} rest coeffs)')
    print(f'bounds min {np.round(b0, 3).tolist()} max {np.round(b1, 3).tolist()} size {np.round(b1 - b0, 3).tolist()}')
    print(f'size: {out.nbytes / 1e6:.1f} MB')


if __name__ == '__main__':
    main()
