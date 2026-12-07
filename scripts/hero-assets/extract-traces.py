#!/usr/bin/env python3
"""Real copper of the hero signal-path nets, per board, for lighting traces on the 3D boards.

Run with KiCad's bundled Python (it imports pcbnew), from the web repo root:

  /Applications/KiCad/KiCad.app/Contents/Frameworks/Python.framework/Versions/Current/bin/python3 \
    scripts/hero-assets/extract-traces.py [--hardware DIR] [--png DIR]

  --hardware  OpenDrone hardware checkout (default ~/Incutec/OpenDrone/hardware)
  --png       also render one check PNG per board into DIR (needs Pillow, bundled with KiCad)

Reads the board list (outlineMm) and chip boxes from app/components/hero-final/data/chips.ts,
the .kicad_pcb named in each board's chip `source`. Each board is loaded from a temp copy
through pcbnew and never saved. Writes app/components/hero-final/data/traces/<drone>-<role>.json:

  {board, source, units:'mm', frame:'kicad', outlineMm, nets:[{
     name, group, side, layers,
     segments: [[x1,y1,x2,y2,widthMm,layer]],          ordered along the signal, x1,y1 upstream
     arcs:     [[x1,y1,xm,ym,x2,y2,widthMm,layer]],     start, mid, end; same ordering
     vias:     [[x,y,diaMm]],                           only vias the routing touches (no stitching)
     pads:     [[x,y,wMm,hMm,rotDeg,layer,shape]],      every pad on the net; layer '*' = through hole
     pathMm:   [[x,y],...]}]}                           source pad centre to sink pad centre

KiCad board millimetres from the KiCad origin, y down. side is 'top', 'bottom' or 'both' (copper
layers the net uses). Zones are dropped; where a net only continues through a pour (ESC phase
nodes) pathMm jumps straight across the pour. Direction is the story direction of the hero, the
received packet travelling antenna > radio > ESP32 > UART pad > FC MCU > DShot > ESC MCU >
gate driver > FET > motor pad, so radio SPI lines all run radio to ESP32 and IMU SPI lines all run
IMU to MCU, whatever the electrical driver.
"""
import argparse, heapq, json, math, os, re, shutil, sys, tempfile
from collections import defaultdict

import pcbnew

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
CHIPS_TS = os.path.join(ROOT, 'app/components/hero-final/data/chips.ts')
OUT_DIR = os.path.join(ROOT, 'app/components/hero-final/data/traces')
NM = 1e6

GROUP_COLOURS = {
    'rx-uart': (255, 170, 0), 'rx-rf': (230, 60, 200), 'fc-crsf': (255, 170, 0),
    'fc-imu-spi': (40, 200, 255), 'fc-imu-int': (120, 255, 120), 'fc-dshot': (255, 80, 60),
    'esc-dshot': (255, 80, 60), 'esc-pwm': (255, 220, 40), 'esc-gate': (60, 220, 255),
    'esc-phase': (190, 120, 255),
}


# ---------------------------------------------------------------- chips.ts (read only)

def read_chips_ts():
    text = open(CHIPS_TS).read()
    boards = {}
    for m in re.finditer(r"(\w+): \{role: '(\w+)', board: '([^']+)'.*?outlineMm: \[([^\]]+)\]", text):
        boards[m.group(3)] = {'role': m.group(2), 'outlineMm': [float(v) for v in m.group(4).split(',')]}
    for build in ('od5', 'od3'):
        block = text[text.index(f'  {build}: {{'):]
        block = block[:block.index('\n  },')]
        for m in re.finditer(r"board: '([^']+)'", block):
            boards[m.group(1)]['drone'] = build
    chips = defaultdict(list)
    for m in re.finditer(r'\{ref: "([^"]+)", part: "([^"]*)".*?board: "([^"]+)", xMm: ([-\d.]+), yMm: ([-\d.]+), '
                         r'side: "(\w+)", wMm: ([\d.]+), hMm: ([\d.]+).*?source: "([^"]+)"', text):
        ref, part, board, x, y, side, w, h, src = m.groups()
        chips[board].append({'ref': ref, 'part': part, 'x': float(x), 'y': float(y), 'side': side,
                             'w': float(w), 'h': float(h), 'source': src})
    for name, b in boards.items():
        b['source'] = chips[name][0]['source']
        b['chips'] = chips[name]
    return boards


# ---------------------------------------------------------------- net choice per board

def pads_by_net(board):
    out = defaultdict(list)
    for fp in board.GetFootprints():
        for pad in fp.Pads():
            out[pad.GetNetname()].append((fp.GetReference(), pad.GetNumber(), fp.GetValue(), pad))
    return out


def ref_with(pbn, net, pred):
    """Footprint refs on `net` whose (ref, value) satisfies pred."""
    return sorted({r for r, _, v, _ in pbn.get(net, []) if pred(r, v)})


def spec_rx(pbn, prefix, rf):
    """[(net, group, src refs, dst refs)] for an ESP32-C3 + Semtech receiver."""
    s = [('Net-(U1-U0TXD)', 'rx-uart', ['U1'], ['TP2']),   # ESP32 UART0 TX to the TX pad (to FC RX)
         ('Net-(U1-U0RXD)', 'rx-uart', ['TP1'], ['U1'])]   # RX pad (from FC TX) to ESP32 UART0 RX
    s += rf
    for sig in ('SCK', 'MOSI', 'MISO', 'NSS', 'DIO1', 'BUSY'):
        s.append((prefix + sig, 'rx-rf', ['U3'], ['U1']))
    return s


def spec_fc(pbn, mcu, rx_net, tx_net, spi):
    s = [(rx_net, 'fc-crsf', ['J44'], [mcu]),               # RX pad to MCU PIO UART0 RX
         (tx_net, 'fc-crsf', [mcu], ['J43'])]               # MCU PIO UART0 TX to the RX pad
    for sig in ('SCK', 'MOSI', 'MISO'):
        s.append((f'/IMU/{spi}.{sig}', 'fc-imu-spi', ['U9'], [mcu]))
    s.append(('/IMU/CS', 'fc-imu-spi', ['U9'], [mcu]))
    s.append(('/IMU/GYRO_INT', 'fc-imu-int', ['U9'], [mcu]))
    for n in range(1, 5):
        s.append((f'/PADS/M{n}', 'fc-dshot', [mcu], ['P1']))
    return s


def spec_esc(pbn):
    s = []
    mcus = sorted({r for net, pads in pbn.items() for r, _, v, _ in pads if v.startswith('AT32F421')},
                  key=lambda r: int(r[1:]))
    for mcu in mcus:
        pins = {num: net for net, pads in pbn.items() for r, num, _, _ in pads if r == mcu}
        ch = re.match(r'/ESC(\d)/', pins['20']).group(1)    # pad 20 = PA8 = AH
        e = f'/ESC{ch}/'
        pb4 = pins['25']                                     # DShot input, PB4
        res = ref_with(pbn, pb4, lambda r, v: r.startswith('R'))[0]
        mnet = [n for n, pads in pbn.items() if n.startswith('/M') and any(r == res for r, _, _, _ in pads)][0]
        s.append((mnet, 'esc-dshot', ['J1'], [res]))
        s.append((pb4, 'esc-dshot', [res], [mcu]))
        drv = ref_with(pbn, e + 'AH', lambda r, v: v.startswith('NSG'))
        for p in ('AH', 'BH', 'CH', 'AL', 'BL', 'CL'):
            s.append((e + p, 'esc-pwm', [mcu], drv))
        for g in ('GHA', 'GHB', 'GHC', 'GLA', 'GLB', 'GLC'):
            r = ref_with(pbn, e + g, lambda r, v: r.startswith('R'))
            s.append((e + g, 'esc-gate', drv, r))
            gn = [n for n, pads in pbn.items() if n != e + g and re.match(r'Net-\(Q\d+-G\)', n)
                  and any(rr == r[0] for rr, _, _, _ in pads)][0]
            s.append((gn, 'esc-gate', r, ref_with(pbn, gn, lambda r, v: r.startswith('Q'))))
        for ph in 'ABC':
            net = e + 'Motor' + ph
            # high-side FET: drain on +BATT; its source pins are the switch node
            hs = [r for r in ref_with(pbn, net, lambda r, v: r.startswith('Q'))
                  if any(n == '+BATT' for n, pads in pbn.items() for rr, _, _, _ in pads if rr == r)]
            block = [r for r in ref_with(pbn, net, lambda r, v: r.startswith('U'))
                     if any(rr == r for rr, _, _, _ in pbn.get('/M1', []))]   # FC/motor solder-pad block
            s.append((net, 'esc-phase', hs, block))
    return s


def spec_for(name, pbn):
    if name == 'OpenRX-Mono':
        P = '/ESP32-C3 + LR1121 Mono/'
        rf = [('Net-(J1-In)', 'rx-rf', ['J1'], ['C24']),
              ('Net-(U5-RFC)', 'rx-rf', ['C24'], ['U5']),
              ('Net-(U5-J2)', 'rx-rf', ['U5'], ['C23']),       # 2.4 GHz branch
              ('Net-(U4-ANT)', 'rx-rf', ['C23'], ['U4']),
              ('Net-(FL1-OUT)', 'rx-rf', ['U4'], ['FL1']),
              ('Net-(FL1-IN)', 'rx-rf', ['FL1'], ['U3']),
              ('Net-(T1-RX)', 'rx-rf', ['U5'], ['T1']),         # sub-GHz branch through the IPD
              ('Net-(T1-TX_HP)', 'rx-rf', ['U5'], ['T1']),
              ('Net-(T1-RFI_P_LFO)', 'rx-rf', ['T1'], ['U3']),
              ('Net-(T1-RFI_N_LFO)', 'rx-rf', ['T1'], ['U3']),
              ('Net-(T1-RFO_LP_LF)', 'rx-rf', ['T1'], ['U3']),
              ('Net-(T1-RFO_HP_LF)', 'rx-rf', ['T1'], ['U3'])]
        return spec_rx(pbn, P, rf)
    if name == 'OpenRX-Lite-UFL':
        P = '/ESP32-C3 + SX1281 Core (UFL)/'
        rf = [('Net-(FL1-OUT)', 'rx-rf', ['J1'], ['FL1']),
              ('Net-(FL1-IN)', 'rx-rf', ['FL1'], ['U3'])]
        return spec_rx(pbn, P, rf)
    if name == 'OpenFC-Lite':
        return spec_fc(pbn, 'U2', '/PADS/PIOUART0_RX', '/PADS/PIOUART0_TX', 'SPI0')
    if name == 'OpenFC-Lite-Mini':
        return spec_fc(pbn, 'U10', '/PADS/PU0RX', '/PADS/PIOUART0_TX', 'SPI1')
    return spec_esc(pbn)


# ---------------------------------------------------------------- geometry and graph

def tidy(v):
    """Integral floats as ints, to keep the JSON small (90.0 -> 90)."""
    return int(v) if float(v).is_integer() else v


def mm(v):
    return tidy(round(v / NM, 2))


def pt(v):
    return (v.x, v.y)


def dist(a, b):
    return math.hypot(a[0] - b[0], a[1] - b[1])


def seg_project(p, a, b):
    dx, dy = b[0] - a[0], b[1] - a[1]
    L2 = dx * dx + dy * dy
    if L2 == 0:
        return 0.0, dist(p, a)
    t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L2
    t = max(0.0, min(1.0, t))
    q = (a[0] + t * dx, a[1] + t * dy)
    return t, dist(p, q)


def pad_shape(pad):
    try:
        sh = pad.GetShape(pcbnew.F_Cu if pad.IsOnLayer(pcbnew.F_Cu) else pcbnew.B_Cu)
    except TypeError:
        sh = pad.GetShape()
    names = {pcbnew.PAD_SHAPE_CIRCLE: 'circle', pcbnew.PAD_SHAPE_RECTANGLE: 'rect',
             pcbnew.PAD_SHAPE_OVAL: 'oval', pcbnew.PAD_SHAPE_ROUNDRECT: 'roundrect',
             pcbnew.PAD_SHAPE_TRAPEZOID: 'trapezoid', pcbnew.PAD_SHAPE_CHAMFERED_RECT: 'chamfered',
             pcbnew.PAD_SHAPE_CUSTOM: 'custom'}
    return names.get(sh, 'rect')


def pad_size(pad):
    try:
        s = pad.GetSize(pcbnew.F_Cu if pad.IsOnLayer(pcbnew.F_Cu) else pcbnew.B_Cu)
    except TypeError:
        s = pad.GetSize()
    if pad_shape(pad) == 'custom':   # anchor is tiny; use the full copper box in pad frame
        bb = pad.GetBoundingBox()
        if abs(pad.GetOrientationDegrees()) % 90 < 0.01:
            w, h = bb.GetWidth(), bb.GetHeight()
            if abs(pad.GetOrientationDegrees()) % 180 > 1:
                w, h = h, w
            return w, h
    return s.x, s.y


def pad_layer(pad):
    if pad.GetAttribute() in (pcbnew.PAD_ATTRIB_PTH, pcbnew.PAD_ATTRIB_NPTH):
        return '*'
    return 'F.Cu' if pad.IsOnLayer(pcbnew.F_Cu) else 'B.Cu'


def extract_net(board, pbn, net, group, src, dst):
    code = board.GetNetcodeFromNetname(net)
    if code < 0 or net not in pbn:
        raise KeyError(net)
    tracks = [t for t in board.GetTracks() if t.GetNetCode() == code]
    segs = [t for t in tracks if t.GetClass() == 'PCB_TRACK']
    arcs = [t for t in tracks if t.GetClass() == 'PCB_ARC']
    vias = [t for t in tracks if t.GetClass() == 'PCB_VIA']
    pads = pbn[net]

    # edges: (a, b, polyline, kind, index); nodes are integer nm points or pad keys
    edges = []
    ends = []   # (point, half width, layer)
    for t in segs + arcs:
        for e in (pt(t.GetStart()), pt(t.GetEnd())):
            ends.append((e, t.GetWidth() // 2, t.GetLayer()))
    for v in vias:   # a via on any layer can land mid-track
        ends.append((pt(v.GetPosition()), v.GetWidth(pcbnew.F_Cu) // 2, None))
    # An endpoint inside the copper of another track on the same layer joins it: at its end, or
    # splitting it (T junction). Catches tracks that overlap without sharing an exact endpoint.
    for i, t in enumerate(segs):
        a, b = pt(t.GetStart()), pt(t.GetEnd())
        hw = t.GetWidth() // 2
        cuts = [(0.0, a), (1.0, b)]
        for e, ehw, layer in ends:
            if e == a or e == b or layer not in (None, t.GetLayer()):
                continue
            tt, d = seg_project(e, a, b)
            if d > max(hw, ehw, 5000):
                continue
            if dist(e, a) <= max(hw, ehw):
                edges.append((e, a, [e, a], 'seg', i))
            elif dist(e, b) <= max(hw, ehw):
                edges.append((e, b, [e, b], 'seg', i))
            else:
                q = (a[0] + tt * (b[0] - a[0]), a[1] + tt * (b[1] - a[1]))
                cuts.append((tt, q))
                if q != e:
                    edges.append((e, q, [e, q], 'seg', i))
        cuts.sort()
        for (_, p), (_, q) in zip(cuts, cuts[1:]):
            if p != q:
                edges.append((p, q, [p, q], 'seg', i))
    for i, t in enumerate(arcs):
        a, m, b = pt(t.GetStart()), pt(t.GetMid()), pt(t.GetEnd())
        edges.append((a, b, [a, m, b], 'arc', i))
    nodes = {e for ed in edges for e in (ed[0], ed[1])}
    rad = defaultdict(int)   # copper radius around each node, for touching pads
    for t in segs + arcs:
        for e in (pt(t.GetStart()), pt(t.GetEnd())):
            rad[e] = max(rad[e], t.GetWidth() // 2)
    used_vias = []
    for i, v in enumerate(vias):
        c, r = pt(v.GetPosition()), v.GetWidth(pcbnew.F_Cu) // 2
        touch = [n for n in nodes if dist(n, c) <= max(r, 5000)]
        for n in touch:
            if n != c:
                edges.append((c, n, [c, n], 'via', i))
        if touch:
            used_vias.append(v)
            nodes.add(c)
            rad[c] = max(rad[c], r)
    pad_keys = []
    for ref, num, _, pad in pads:
        key = ('pad', ref, num, pt(pad.GetPosition()))
        pad_keys.append(key)
        for n in list(nodes):
            if pad.HitTest(pcbnew.VECTOR2I(int(n[0]), int(n[1])), int(rad[n])):
                edges.append((key, n, [key[3], n], 'pad', -1))
    # zone-only continuity (e.g. ESC phase pours): everything inside any pour of the net is joined
    zones = [z for z in board.Zones() if z.GetNetCode() == code and not z.GetIsRuleArea()]
    if zones:
        inside = []
        cand = list(nodes) + pad_keys
        for n in cand:
            p = n[3] if isinstance(n[0], str) else n
            for z in zones:
                if any(z.HitTestFilledArea(l, pcbnew.VECTOR2I(int(p[0]), int(p[1])), 0)
                       for l in z.GetLayerSet().CuStack()):
                    inside.append(n)
                    break
        for i, a in enumerate(inside):
            pa = a[3] if isinstance(a[0], str) else a
            for b in inside[i + 1:]:
                pb = b[3] if isinstance(b[0], str) else b
                edges.append((a, b, [pa, pb], 'zone', -1))

    adj = defaultdict(list)
    for k, (a, b, poly, kind, idx) in enumerate(edges):
        L = sum(dist(p, q) for p, q in zip(poly, poly[1:]))
        if kind == 'zone':
            L *= 3   # prefer real copper where it exists
        adj[a].append((b, L, k, False))
        adj[b].append((a, L, k, True))
    srcs = [k for k in pad_keys if k[1] in src]
    dsts = {k for k in pad_keys if k[1] in dst}
    # Dijkstra from all source pads
    distn, prev = {}, {}
    hq = [(0.0, i, k) for i, k in enumerate(srcs)]
    for _, _, k in hq:
        distn[k] = 0.0
    heapq.heapify(hq)
    cnt = len(hq)
    while hq:
        d, _, u = heapq.heappop(hq)
        if d > distn.get(u, 1e30):
            continue
        for v, L, k, rev in adj[u]:
            nd = d + L
            if nd < distn.get(v, 1e30):
                distn[v] = nd
                prev[v] = (u, k, rev)
                cnt += 1
                heapq.heappush(hq, (nd, cnt, v))
    reach = [k for k in dsts if k in distn]
    path = []
    note = None
    if srcs and reach:
        end = min(reach, key=lambda k: distn[k])
        chain = []
        u = end
        while u in prev:
            pu, k, rev = prev[u]
            poly = edges[k][2]
            chain.append(list(reversed(poly)) if not rev else list(poly))
            u = pu
        # chain edges were collected sink to source with each poly oriented sink-ward... rebuild
        chain = [list(reversed(p)) for p in chain][::-1]
        for poly in chain:
            for p in poly:
                if not path or dist(path[-1], p) > 1000:
                    path.append(p)
    else:
        s = srcs[0][3] if srcs else pt(pads[0][3].GetPosition())
        d = next(iter(dsts))[3] if dsts else pt(pads[-1][3].GetPosition())
        path = [s, d]
        note = 'no copper path found between source and sink, straight line'

    def node_d(p):
        return distn.get(p, 1e30)

    seg_out = []
    for t in segs:
        a, b = pt(t.GetStart()), pt(t.GetEnd())
        if node_d(b) < node_d(a):
            a, b = b, a
        seg_out.append((min(node_d(a), node_d(b)),
                        [mm(a[0]), mm(a[1]), mm(b[0]), mm(b[1]), mm(t.GetWidth()), t.GetLayerName()]))
    arc_out = []
    for t in arcs:
        a, m, b = pt(t.GetStart()), pt(t.GetMid()), pt(t.GetEnd())
        if node_d(b) < node_d(a):
            a, b = b, a
        arc_out.append((min(node_d(a), node_d(b)),
                        [mm(a[0]), mm(a[1]), mm(m[0]), mm(m[1]), mm(b[0]), mm(b[1]), mm(t.GetWidth()),
                         t.GetLayerName()]))
    seg_out.sort(key=lambda x: x[0])
    arc_out.sort(key=lambda x: x[0])
    layers = sorted({s[1][5] for s in seg_out} | {a[1][7] for a in arc_out} |
                    {pad_layer(p[3]) for p in pads if pad_layer(p[3]) != '*'},
                    key=lambda l: board.GetLayerID(l))
    if used_vias:
        layers = sorted(set(layers) | {'F.Cu', 'B.Cu'}, key=lambda l: board.GetLayerID(l))
    side = 'both' if ('F.Cu' in layers and 'B.Cu' in layers) else ('top' if 'F.Cu' in layers else 'bottom')
    pad_out = []
    for ref, num, _, pad in sorted(pads, key=lambda p: node_d(('pad', p[0], p[1], pt(p[3].GetPosition())))):
        w, h = pad_size(pad)
        p = pad.GetPosition()
        pad_out.append([mm(p.x), mm(p.y), mm(w), mm(h), tidy(round(pad.GetOrientationDegrees(), 1)),
                        pad_layer(pad), pad_shape(pad)])
    via_out = []
    for v in used_vias:
        p = v.GetPosition()
        via_out.append([mm(p.x), mm(p.y), mm(v.GetWidth(pcbnew.F_Cu))])
    # drop collinear points in the path
    simp = []
    for p in path:
        q = [mm(p[0]), mm(p[1])]
        if simp and q == simp[-1]:
            continue
        if len(simp) >= 2:
            (x0, y0), (x1, y1) = simp[-2], simp[-1]
            if abs((x1 - x0) * (q[1] - y0) - (y1 - y0) * (q[0] - x0)) < 1e-4:
                simp[-1] = q
                continue
        simp.append(q)
    info = {'name': net, 'group': group, 'side': side, 'layers': layers,
            'segments': [s[1] for s in seg_out], 'arcs': [a[1] for a in arc_out],
            'vias': via_out, 'pads': pad_out, 'pathMm': simp}
    srcref = ','.join(src)
    dstref = ','.join(dst)
    zone_used = srcs and reach and any(edges[prev[x][1]][3] == 'zone' for x in _path_nodes(prev, end))
    log = f'  {group:11s} {net:32s} {srcref}>{dstref:10s} segs={len(seg_out):3d} arcs={len(arc_out)} ' \
          f'vias={len(via_out):2d} pads={len(pad_out):2d}'
    if note:
        log += '  ! ' + note
    elif zone_used:
        log += '  (path crosses a pour)'
    return info, log


def _path_nodes(prev, end):
    u = end
    while u in prev:
        yield u
        u = prev[u][0]


# ---------------------------------------------------------------- render check PNG

def render(data, chips, out_png):
    from PIL import Image, ImageDraw
    x0, y0, x1, y1 = data['outlineMm']
    pad_mm = 1.0
    S = 1400 / max(x1 - x0 + 2 * pad_mm, y1 - y0 + 2 * pad_mm)
    W, H = int((x1 - x0 + 2 * pad_mm) * S), int((y1 - y0 + 2 * pad_mm) * S) + 40 + 22 * 6
    img = Image.new('RGB', (W, H), (18, 20, 24))
    d = ImageDraw.Draw(img)

    def P(x, y):
        return ((x - x0 + pad_mm) * S, (y - y0 + pad_mm) * S)

    d.rectangle([P(x0, y0), P(x1, y1)], outline=(110, 110, 110), width=2)
    for c in chips:
        if '.' in c['ref']:
            continue
        col = (150, 150, 150) if c['side'] == 'top' else (90, 90, 170)
        d.rectangle([P(c['x'] - c['w'] / 2, c['y'] - c['h'] / 2), P(c['x'] + c['w'] / 2, c['y'] + c['h'] / 2)],
                    outline=col, width=2)
        cx, cy = P(c['x'], c['y'])
        d.text((cx - 6 * len(c['ref']) / 2, cy - 5), c['ref'], fill=col if c['side'] == 'top' else (120, 120, 200))
    for n in data['nets']:
        col = GROUP_COLOURS[n['group']]
        dim = tuple(int(v * 0.55) for v in col)
        for x, y, w, h, r, layer, shape in n['pads']:
            a = math.radians(-r)
            cs, sn = math.cos(a), math.sin(a)
            pts = [P(x + cs * dx - sn * dy, y + sn * dx + cs * dy)
                   for dx, dy in ((-w / 2, -h / 2), (w / 2, -h / 2), (w / 2, h / 2), (-w / 2, h / 2))]
            d.polygon(pts, outline=dim)
        for s in n['segments']:
            c = col if s[5] == 'F.Cu' else dim
            d.line([P(s[0], s[1]), P(s[2], s[3])], fill=c, width=max(1, int(s[4] * S)))
        for a in n['arcs']:
            c = col if a[7] == 'F.Cu' else dim
            d.line([P(a[0], a[1]), P(a[2], a[3]), P(a[4], a[5])], fill=c, width=max(1, int(a[6] * S)))
        for x, y, dia in n['vias']:
            r = dia / 2
            d.ellipse([P(x - r, y - r), P(x + r, y + r)], outline=(230, 230, 230))
        pth = [P(x, y) for x, y in n['pathMm']]
        if len(pth) > 1:
            d.line(pth, fill=(255, 255, 255), width=1)
            d.ellipse([pth[0][0] - 4, pth[0][1] - 4, pth[0][0] + 4, pth[0][1] + 4], fill=(255, 255, 255))
    ty = int((y1 - y0 + 2 * pad_mm) * S) + 8
    d.text((10, ty), f"{data['board']}  ({data['source']})  bright = F.Cu, dim = inner/B.Cu, "
                     f"white line = pathMm, dot = source, grey box = top chip, blue box = bottom chip", fill=(220, 220, 220))
    groups = []
    for n in data['nets']:
        if n['group'] not in groups:
            groups.append(n['group'])
    for i, g in enumerate(groups):
        d.rectangle([10, ty + 22 + i * 22, 30, ty + 36 + i * 22], fill=GROUP_COLOURS[g])
        names = ', '.join(sorted({n['name'] for n in data['nets'] if n['group'] == g}))
        d.text((38, ty + 22 + i * 22), f'{g}: {names[:180]}', fill=(220, 220, 220))
    img.save(out_png)


# ---------------------------------------------------------------- main

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--hardware', default=os.path.expanduser('~/Incutec/OpenDrone/hardware'))
    ap.add_argument('--png')
    args = ap.parse_args()
    boards = read_chips_ts()
    os.makedirs(OUT_DIR, exist_ok=True)
    if args.png:
        os.makedirs(args.png, exist_ok=True)
    for name, b in sorted(boards.items(), key=lambda kv: (kv[1]['drone'], kv[1]['role'])):
        tmp = tempfile.mkdtemp()
        try:
            path = os.path.join(tmp, 'board.kicad_pcb')
            shutil.copyfile(os.path.join(args.hardware, b['source']), path)
            board = pcbnew.LoadBoard(path)
            pbn = pads_by_net(board)
            nets = []
            print(f"{b['drone']}-{b['role']} {name}")
            for net, group, src, dst in spec_for(name, pbn):
                info, log = extract_net(board, pbn, net, group, src, dst)
                nets.append(info)
                print(log)
        finally:
            shutil.rmtree(tmp)
        data = {'board': name, 'source': b['source'], 'units': 'mm', 'frame': 'kicad',
                'outlineMm': b['outlineMm'], 'nets': nets}
        out = os.path.join(OUT_DIR, f"{b['drone']}-{b['role']}.json")
        with open(out, 'w') as f:
            json.dump(data, f, separators=(',', ':'))
            f.write('\n')
        print(f'  -> {os.path.relpath(out, ROOT)} {os.path.getsize(out)} B')
        if args.png:
            render(data, b['chips'], os.path.join(args.png, f"{b['drone']}-{b['role']}.png"))


if __name__ == '__main__':
    main()
