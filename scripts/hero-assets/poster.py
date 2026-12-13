#!/usr/bin/env python3
"""Poster PNGs (poster.mjs) -> public/models/od<N>/poster.webp, lossy with alpha.

usage: poster.py <dir with od5.png od3.png> <public/models>
"""
import os
import sys

from PIL import Image

src, dst = sys.argv[1], sys.argv[2]
for f in sorted(os.listdir(src)):
    if not f.endswith('.png'):
        continue
    im = Image.open(os.path.join(src, f)).convert('RGBA')
    out = os.path.join(dst, f[:-4], 'poster.webp')
    im.save(out, 'WEBP', quality=80, alpha_quality=70, method=6)
    print(out, im.size, os.path.getsize(out) // 1024, 'KB')
