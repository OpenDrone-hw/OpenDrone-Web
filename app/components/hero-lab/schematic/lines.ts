/*
 * Line art from the real KiCad exports: a schematic sheet SVG (Eeschema) or a
 * board outline, flattened into straight segments, each with the moment it is
 * drawn. A sheet is drawn by a pen front that sweeps out from an origin (the
 * MCU of the sheet), every element written stroke by stroke, so text reads as
 * handwriting and wires race outward. Rendering is plain canvas 2D: segments
 * already drawn are stroked as cached Path2D buckets, only the segments under
 * the pen front are drawn one by one, brighter, with a short afterglow.
 */

export type LineSheet = {
  /** x0, y0, x1, y1 per segment, in sheet units (mm). */
  segs: Float32Array;
  /** Start of each segment's draw, 0..1 of the sheet's draw. */
  t0: Float32Array;
  /** Duration of each segment's draw. */
  dur: Float32Array;
  /** 1 for text strokes (drawn dimmer), 0 for graphics. */
  text: Uint8Array;
  /** Bounding box in sheet units. */
  box: {x: number; y: number; w: number; h: number};
  /** Segments sorted by t0, in buckets with cached paths. */
  buckets: Bucket[];
  count: number;
};

type Bucket = {
  from: number;
  to: number;
  /** Last moment any segment of the bucket is still drawing. */
  end: number;
  start: number;
  graphic: Path2D | null;
  text: Path2D | null;
};

const NUM = /-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi;

type Raw = {pts: number[]; text: boolean}[];

/** Flattens an SVG path `d` into polylines (one per subpath). */
function flattenPath(d: string, text: boolean, out: Raw) {
  const tokens = d.match(/[a-df-z]|-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi);
  if (!tokens) return;
  let i = 0;
  let cmd = 'M';
  let x = 0;
  let y = 0;
  let sx = 0;
  let sy = 0;
  let cur: number[] | null = null;
  const num = () => parseFloat(tokens[i++]);
  const isNum = () => i < tokens.length && !/^[a-z]$/i.test(tokens[i]);
  const flush = () => {
    if (cur && cur.length >= 4) out.push({pts: cur, text});
    cur = null;
  };
  while (i < tokens.length) {
    if (!isNum()) cmd = tokens[i++];
    const rel = cmd === cmd.toLowerCase();
    const C = cmd.toUpperCase();
    if (C === 'Z') {
      if (cur) cur.push(sx, sy);
      x = sx;
      y = sy;
      flush();
      continue;
    }
    if (!isNum()) continue;
    if (C === 'M') {
      flush();
      x = (rel ? x : 0) + num();
      y = (rel ? y : 0) + num();
      sx = x;
      sy = y;
      cur = [x, y];
      // Pairs after a moveto are linetos.
      cmd = rel ? 'l' : 'L';
    } else if (C === 'L') {
      x = (rel ? x : 0) + num();
      y = (rel ? y : 0) + num();
      (cur ??= [x, y]).push(x, y);
    } else if (C === 'H') {
      x = (rel ? x : 0) + num();
      (cur ??= [x, y]).push(x, y);
    } else if (C === 'V') {
      y = (rel ? y : 0) + num();
      (cur ??= [x, y]).push(x, y);
    } else if (C === 'C') {
      const x1 = (rel ? x : 0) + num();
      const y1 = (rel ? y : 0) + num();
      const x2 = (rel ? x : 0) + num();
      const y2 = (rel ? y : 0) + num();
      const ex = (rel ? x : 0) + num();
      const ey = (rel ? y : 0) + num();
      cur ??= [x, y];
      for (let k = 1; k <= 8; k++) {
        const t = k / 8;
        const u = 1 - t;
        cur.push(
          u * u * u * x + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * ex,
          u * u * u * y + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * ey,
        );
      }
      x = ex;
      y = ey;
    } else if (C === 'A') {
      const rx = Math.abs(num());
      const ry = Math.abs(num());
      const phi = (num() * Math.PI) / 180;
      const large = num() !== 0;
      const sweep = num() !== 0;
      const ex = (rel ? x : 0) + num();
      const ey = (rel ? y : 0) + num();
      cur ??= [x, y];
      arcPoints(x, y, rx, ry, phi, large, sweep, ex, ey, cur);
      x = ex;
      y = ey;
    } else {
      // An unsupported command: skip its numbers.
      while (isNum()) i++;
    }
  }
  flush();
}

/** SVG endpoint arc to points (spec F.6.5), appended to `out`. */
function arcPoints(
  x1: number,
  y1: number,
  rx: number,
  ry: number,
  phi: number,
  large: boolean,
  sweep: boolean,
  x2: number,
  y2: number,
  out: number[],
) {
  if (!rx || !ry) {
    out.push(x2, y2);
    return;
  }
  const cos = Math.cos(phi);
  const sin = Math.sin(phi);
  const dx = (x1 - x2) / 2;
  const dy = (y1 - y2) / 2;
  const xp = cos * dx + sin * dy;
  const yp = -sin * dx + cos * dy;
  const lam = (xp * xp) / (rx * rx) + (yp * yp) / (ry * ry);
  if (lam > 1) {
    rx *= Math.sqrt(lam);
    ry *= Math.sqrt(lam);
  }
  const num = rx * rx * ry * ry - rx * rx * yp * yp - ry * ry * xp * xp;
  const den = rx * rx * yp * yp + ry * ry * xp * xp;
  let k = Math.sqrt(Math.max(0, num / den));
  if (large === sweep) k = -k;
  const cxp = (k * rx * yp) / ry;
  const cyp = (-k * ry * xp) / rx;
  const cx = cos * cxp - sin * cyp + (x1 + x2) / 2;
  const cy = sin * cxp + cos * cyp + (y1 + y2) / 2;
  const ang = (ux: number, uy: number, vx: number, vy: number) => {
    const a = Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
    return a;
  };
  const th1 = ang(1, 0, (xp - cxp) / rx, (yp - cyp) / ry);
  let dth = ang((xp - cxp) / rx, (yp - cyp) / ry, (-xp - cxp) / rx, (-yp - cyp) / ry);
  if (!sweep && dth > 0) dth -= 2 * Math.PI;
  if (sweep && dth < 0) dth += 2 * Math.PI;
  const n = Math.max(4, Math.ceil(Math.abs(dth) / (Math.PI / 16)));
  for (let s = 1; s <= n; s++) {
    const t = th1 + (dth * s) / n;
    const px = rx * Math.cos(t);
    const py = ry * Math.sin(t);
    out.push(cos * px - sin * py + cx, sin * px + cos * py + cy);
  }
}

function circlePoints(cx: number, cy: number, r: number): number[] {
  const n = r < 0.6 ? 8 : 20;
  const pts: number[] = [];
  for (let s = 0; s <= n; s++) {
    const a = (s / n) * Math.PI * 2;
    pts.push(cx + r * Math.cos(a), cy + r * Math.sin(a));
  }
  return pts;
}

const attr = (tag: string, name: string) => {
  const m = tag.match(new RegExp(`\\s${name}="([^"]*)"`));
  return m ? parseFloat(m[1]) : NaN;
};

/**
 * Reads an Eeschema SVG (or any SVG of strokes) into raw polylines. A string
 * scan, not a DOM parse: these files hold 30 000 paths.
 */
export function parseSvgLines(svg: string): Raw {
  const out: Raw = [];
  // Stroked text sits in <g class="stroked-text">…</g>; mark those paths.
  const textRanges: Array<[number, number]> = [];
  const reText = /<g class="stroked-text">/g;
  let m: RegExpExecArray | null;
  while ((m = reText.exec(svg))) {
    const end = svg.indexOf('</g>', m.index);
    textRanges.push([m.index, end < 0 ? svg.length : end]);
  }
  let r = 0;
  const inText = (at: number) => {
    while (r < textRanges.length && textRanges[r][1] < at) r++;
    return r < textRanges.length && textRanges[r][0] <= at;
  };
  const reEl = /<(path|circle|rect|polyline|polygon)\b[^>]*>/g;
  while ((m = reEl.exec(svg))) {
    const tag = m[0];
    const kind = m[1];
    // Clip paths and invisible helpers are not drawing.
    if (/opacity="0"/.test(tag)) continue;
    const text = inText(m.index);
    if (kind === 'path') {
      const d = tag.match(/\sd="([^"]*)"/);
      if (d) flattenPath(d[1], text, out);
    } else if (kind === 'circle') {
      const cx = attr(tag, 'cx');
      const cy = attr(tag, 'cy');
      const rr = attr(tag, 'r');
      if (Number.isFinite(cx) && rr > 0) out.push({pts: circlePoints(cx, cy, rr), text});
    } else if (kind === 'rect') {
      const x = attr(tag, 'x');
      const y = attr(tag, 'y');
      const w = attr(tag, 'width');
      const h = attr(tag, 'height');
      if (Number.isFinite(x) && w > 0 && h > 0) out.push({pts: [x, y, x + w, y, x + w, y + h, x, y + h, x, y], text});
    } else {
      const p = tag.match(/\spoints="([^"]*)"/);
      const nums = p?.[1].match(NUM)?.map(Number) ?? [];
      if (kind === 'polygon' && nums.length >= 4) nums.push(nums[0], nums[1]);
      if (nums.length >= 4) out.push({pts: nums, text});
    }
  }
  return out;
}

/** The viewBox of an SVG string. */
export function svgViewBox(svg: string): {x: number; y: number; w: number; h: number} | null {
  const m = svg.match(/viewBox="([^"]+)"/);
  const n = m?.[1].match(NUM)?.map(Number);
  return n && n.length === 4 ? {x: n[0], y: n[1], w: n[2], h: n[3]} : null;
}

/** Tiny deterministic hash for per-element jitter. */
const hash = (i: number) => {
  const s = Math.sin(i * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
};

/**
 * Builds a drawable sheet. `origin` is where the pen front starts (sheet
 * units); the front reaches the farthest element at t = 0.82, and every
 * element then writes its own strokes in order.
 */
export function buildSheet(
  raw: Raw,
  box: {x: number; y: number; w: number; h: number},
  origin?: {x: number; y: number},
): LineSheet {
  let n = 0;
  for (const p of raw) n += p.pts.length / 2 - 1;
  const segs = new Float32Array(n * 4);
  const t0 = new Float32Array(n);
  const dur = new Float32Array(n);
  const text = new Uint8Array(n);
  const ox = origin?.x ?? box.x + box.w / 2;
  const oy = origin?.y ?? box.y + box.h / 2;
  // Farthest corner from the origin: the front's full reach.
  const reach = Math.max(
    Math.hypot(box.x - ox, box.y - oy),
    Math.hypot(box.x + box.w - ox, box.y - oy),
    Math.hypot(box.x - ox, box.y + box.h - oy),
    Math.hypot(box.x + box.w - ox, box.y + box.h - oy),
  );
  let k = 0;
  raw.forEach((p, e) => {
    const pts = p.pts;
    // The element starts when the front reaches its first point.
    const r = Math.hypot(pts[0] - ox, pts[1] - oy) / reach;
    // Ease the front: it leaves the origin quickly and slows as it spreads,
    // so the outer sheet is not a rush at the end.
    const base = 0.82 * Math.pow(Math.min(1, r), 0.85) + 0.02 * hash(e);
    let len = 0;
    for (let s = 0; s + 3 < pts.length; s += 2) len += Math.hypot(pts[s + 2] - pts[s], pts[s + 3] - pts[s + 1]);
    // Writing speed: a long wire takes longer than a glyph stroke, capped.
    const total = Math.min(0.12, 0.012 + len * 0.0016);
    let acc = 0;
    for (let s = 0; s + 3 < pts.length; s += 2) {
      const l = Math.hypot(pts[s + 2] - pts[s], pts[s + 3] - pts[s + 1]);
      segs.set([pts[s], pts[s + 1], pts[s + 2], pts[s + 3]], k * 4);
      t0[k] = base + (len ? (acc / len) * total : 0);
      dur[k] = Math.max(0.004, len ? (l / len) * total : total);
      text[k] = p.text ? 1 : 0;
      acc += l;
      k++;
    }
  });
  // Sort by start so the front only ever touches a few buckets.
  const order = Array.from({length: n}, (_, i) => i).sort((a, b) => t0[a] - t0[b]);
  const s2 = new Float32Array(n * 4);
  const t2 = new Float32Array(n);
  const d2 = new Float32Array(n);
  const x2 = new Uint8Array(n);
  order.forEach((src, dst) => {
    s2.set(segs.subarray(src * 4, src * 4 + 4), dst * 4);
    t2[dst] = t0[src];
    d2[dst] = dur[src];
    x2[dst] = text[src];
  });
  const buckets: Bucket[] = [];
  const size = Math.max(64, Math.ceil(n / 160));
  for (let from = 0; from < n; from += size) {
    const to = Math.min(n, from + size);
    let end = 0;
    for (let i = from; i < to; i++) end = Math.max(end, t2[i] + d2[i]);
    buckets.push({from, to, start: t2[from], end, graphic: null, text: null});
  }
  return {segs: s2, t0: t2, dur: d2, text: x2, box, buckets, count: n};
}

function bucketPaths(sheet: LineSheet, b: Bucket) {
  if (b.graphic) return;
  const g = new Path2D();
  const t = new Path2D();
  const s = sheet.segs;
  for (let i = b.from; i < b.to; i++) {
    const p = sheet.text[i] ? t : g;
    p.moveTo(s[i * 4], s[i * 4 + 1]);
    p.lineTo(s[i * 4 + 2], s[i * 4 + 3]);
  }
  b.graphic = g;
  b.text = t;
}

/** Where and how a sheet is drawn this frame. */
export type Placement = {
  sheet: LineSheet;
  /** Screen centre of the sheet's box, CSS px. */
  cx: number;
  cy: number;
  /** CSS px per sheet unit. */
  scale: number;
  /** Draw progress: 0 nothing, 1 complete (the afterglow fades past 1). */
  progress: number;
  /** 0..1 */
  alpha: number;
  /** Line width in CSS px. */
  width?: number;
  /** A colour other than the gold. */
  rgb?: [number, number, number];
};

const GOLD: [number, number, number] = [251, 182, 0];
const HOT: [number, number, number] = [255, 236, 190];

/** Draws placements into a 2D context already scaled for the device pixels. */
export function drawPlacements(ctx: CanvasRenderingContext2D, list: Placement[]) {
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const pl of list) {
    if (pl.alpha <= 0.002 || pl.progress <= 0) continue;
    const {sheet} = pl;
    const s = pl.scale;
    const [r, g, b] = pl.rgb ?? GOLD;
    ctx.save();
    ctx.setTransform(
      ctx.getTransform().a * s,
      0,
      0,
      ctx.getTransform().d * s,
      ctx.getTransform().a * (pl.cx - (sheet.box.x + sheet.box.w / 2) * s),
      ctx.getTransform().d * (pl.cy - (sheet.box.y + sheet.box.h / 2) * s),
    );
    const w = (pl.width ?? 0.9) / s;
    const p = pl.progress;
    const hot: number[] = [];
    // Finished buckets: one stroke each. The front: one segment at a time.
    ctx.lineWidth = w;
    for (const bk of sheet.buckets) {
      if (bk.start >= p) break;
      if (bk.end <= p) {
        bucketPaths(sheet, bk);
        ctx.strokeStyle = `rgba(${r},${g},${b},${0.92 * pl.alpha})`;
        ctx.stroke(bk.graphic!);
        ctx.strokeStyle = `rgba(${r},${g},${b},${0.55 * pl.alpha})`;
        ctx.stroke(bk.text!);
        // Recently finished segments still glow a little.
        if (p - bk.end < 0.06) for (let i = bk.from; i < bk.to; i++) hot.push(i);
        continue;
      }
      const sg = sheet.segs;
      ctx.beginPath();
      const tp = new Path2D();
      for (let i = bk.from; i < bk.to; i++) {
        const q = (p - sheet.t0[i]) / sheet.dur[i];
        if (q <= 0) continue;
        const k = q >= 1 ? 1 : q;
        const x0 = sg[i * 4];
        const y0 = sg[i * 4 + 1];
        const x1 = x0 + (sg[i * 4 + 2] - x0) * k;
        const y1 = y0 + (sg[i * 4 + 3] - y0) * k;
        const path = sheet.text[i] ? tp : null;
        if (path) {
          path.moveTo(x0, y0);
          path.lineTo(x1, y1);
        } else {
          ctx.moveTo(x0, y0);
          ctx.lineTo(x1, y1);
        }
        hot.push(i);
      }
      ctx.strokeStyle = `rgba(${r},${g},${b},${0.92 * pl.alpha})`;
      ctx.stroke();
      ctx.strokeStyle = `rgba(${r},${g},${b},${0.55 * pl.alpha})`;
      ctx.stroke(tp);
    }
    // The pen front: bright, a touch wider, fading over a short afterglow.
    if (hot.length && p < 1.08) {
      const levels = [new Path2D(), new Path2D(), new Path2D()];
      const sg = sheet.segs;
      for (const i of hot) {
        const end = sheet.t0[i] + sheet.dur[i];
        const age = p - end;
        if (age > 0.06) continue;
        const lv = age <= 0 ? 0 : age < 0.025 ? 1 : 2;
        const k = Math.min(1, (p - sheet.t0[i]) / sheet.dur[i]);
        const x0 = sg[i * 4];
        const y0 = sg[i * 4 + 1];
        levels[lv].moveTo(x0, y0);
        levels[lv].lineTo(x0 + (sg[i * 4 + 2] - x0) * k, y0 + (sg[i * 4 + 3] - y0) * k);
      }
      const [hr, hg, hb] = HOT;
      ctx.lineWidth = w * 1.6;
      [0.95, 0.5, 0.22].forEach((a, lv) => {
        ctx.strokeStyle = `rgba(${hr},${hg},${hb},${a * pl.alpha})`;
        ctx.stroke(levels[lv]);
      });
    }
    ctx.restore();
  }
}

/** Fetches and builds a sheet; cached per URL for the page's life. */
const cache = new Map<string, Promise<LineSheet>>();
export function loadSheet(
  url: string,
  originFor?: (box: {x: number; y: number; w: number; h: number}) => {x: number; y: number} | undefined,
  key = url,
): Promise<LineSheet> {
  let p = cache.get(key);
  if (!p) {
    p = fetch(url)
      .then((r) => {
        if (!r.ok) throw new Error(`${url} ${r.status}`);
        return r.text();
      })
      .then((svg) => {
        const box = svgViewBox(svg) ?? {x: 0, y: 0, w: 100, h: 100};
        return buildSheet(parseSvgLines(svg), box, originFor?.(box));
      });
    p.catch(() => cache.delete(key));
    cache.set(key, p);
  }
  return p;
}

/** A sheet from one closed outline (a board's edge), drawn as one sweep around. */
export function outlineSheet(d: string, box: {x: number; y: number; w: number; h: number}): LineSheet {
  const raw: Raw = [];
  flattenPath(d, false, raw);
  // One continuous stroke: time follows the arc length around the outline.
  const sheet = buildSheet(raw, box);
  let total = 0;
  for (let i = 0; i < sheet.count; i++) {
    const s = sheet.segs;
    total += Math.hypot(s[i * 4 + 2] - s[i * 4], s[i * 4 + 3] - s[i * 4 + 1]);
  }
  let acc = 0;
  // Re-time along the path order (the build sort kept order for equal starts).
  const segs: number[][] = [];
  for (const p of raw) for (let s = 0; s + 3 < p.pts.length; s += 2) segs.push([p.pts[s], p.pts[s + 1], p.pts[s + 2], p.pts[s + 3]]);
  segs.forEach((sg, i) => {
    const l = Math.hypot(sg[2] - sg[0], sg[3] - sg[1]);
    sheet.segs.set(sg, i * 4);
    sheet.t0[i] = (acc / total) * 0.98;
    sheet.dur[i] = Math.max(0.002, (l / total) * 0.98);
    sheet.text[i] = 0;
    acc += l;
  });
  for (const b of sheet.buckets) {
    b.start = sheet.t0[b.from];
    let end = 0;
    for (let i = b.from; i < b.to; i++) end = Math.max(end, sheet.t0[i] + sheet.dur[i]);
    b.end = end;
    b.graphic = b.text = null;
  }
  return sheet;
}
