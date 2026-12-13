#!/usr/bin/env python3
"""The faint circuit-trace pattern behind the homepage film (public/hero/traces.svg).

Routed like a board: traces on a 20 px grid, straight runs with 45 degree bends,
a pad or a via at each end, a few bus groups running side by side. Deterministic
(fixed seed), drawn in one colour; the page sets its strength, so the file is
only the shapes. usage: traces.py [out.svg]"""
import math, os, random, sys

W, H, G = 1920, 1200, 20
rng = random.Random(7)
DIRS = [(1, 0), (1, 1), (0, 1), (-1, 1), (-1, 0), (-1, -1), (0, -1), (1, -1)]


def route(x, y, d, n):
    pts = [(x, y)]
    for _ in range(n):
        run = rng.randint(3, 14)
        x += DIRS[d][0] * run * G
        y += DIRS[d][1] * run * G
        pts.append((x, y))
        d = (d + rng.choice([-1, 1])) % 8   # 45 degree bend
        if d % 2 and rng.random() < 0.6:     # diagonals stay short
            run = rng.randint(1, 3)
            x += DIRS[d][0] * run * G
            y += DIRS[d][1] * run * G
            pts.append((x, y))
            d = (d + rng.choice([-1, 1])) % 8
    return pts


def inside(p, m=-200):
    return m <= p[0] <= W - m and m <= p[1] <= H - m


paths, ends = [], []
for _ in range(34):
    x = rng.randrange(0, W // G) * G
    y = rng.randrange(0, H // G) * G
    d = rng.randrange(0, 8, 2)
    bus = rng.choice([1, 1, 1, 2, 3, 4])
    base = route(x, y, d, rng.randint(2, 5))
    for k in range(bus):
        off = k * G * 0.6
        nx, ny = -DIRS[d][1], DIRS[d][0]
        pts = [(px + nx * off, py + ny * off) for px, py in base]
        if not any(inside(p) for p in pts):
            continue
        paths.append(pts)
        ends += [(pts[0], rng.random()), (pts[-1], rng.random())]

out = [f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" fill="none" stroke="#000" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">']
for pts in paths:
    out.append('<path d="M' + ' L'.join(f'{x:.0f} {y:.0f}' for x, y in pts) + '"/>')
for (x, y), r in ends:
    if r < 0.45:
        out.append(f'<circle cx="{x:.0f}" cy="{y:.0f}" r="6"/>')              # via
    elif r < 0.8:
        out.append(f'<circle cx="{x:.0f}" cy="{y:.0f}" r="3" fill="#000"/>')  # pad
    else:
        out.append(f'<rect x="{x - 7:.0f}" y="{y - 5:.0f}" width="14" height="10" rx="2"/>')
# A loose via field, as on a ground pour.
for _ in range(60):
    x = rng.randrange(1, W // G) * G
    y = rng.randrange(1, H // G) * G
    out.append(f'<circle cx="{x}" cy="{y}" r="4"/>')
out.append('</svg>')
dest = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(__file__), '..', '..', 'public', 'hero', 'traces.svg')
open(dest, 'w').write('\n'.join(out) + '\n')
print(dest, os.path.getsize(dest))
