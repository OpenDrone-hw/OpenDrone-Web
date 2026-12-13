/*
 * Knolling as a function: parts in, a laid-out mat out. Pure geometry, no
 * three.js, so any drone's parts lay out the same way.
 *
 * The mat is a stack of rows (props and motors; plates and arms; electronics,
 * printed parts and the video system; hardware). Within a row, identical
 * parts sit side by side as one group, groups keep a wider gap, and a row
 * wraps when it would run wider than the mat allows. Every row is centred, so
 * the mat reads as one composed flat lay rather than a grid.
 */

export type KnollItem = {
  id: string;
  /** Row the part lays out in (smaller is further from the viewer). */
  row: number;
  /** Groups identical parts; also the order key within the row. */
  group: string;
  order: number;
  /** Footprint on the mat after laying the part flat, metres. */
  w: number;
  h: number;
  /** A separate cluster in its row (the video system the shop does not sell). */
  aside?: boolean;
};

export type KnollSlot = {id: string; x: number; y: number; line: number};
export type KnollGroupBox = {group: string; row: number; x0: number; y0: number; x1: number; y1: number; count: number; aside?: boolean};
export type KnollLayout = {
  slots: Map<string, KnollSlot>;
  groups: KnollGroupBox[];
  /** Laid-out extent, centred on the origin. */
  width: number;
  height: number;
};

export function knoll(items: KnollItem[], opts: {maxWidth: number; unit: number}): KnollLayout {
  const {unit} = opts;
  const gapItem = unit * 0.35;
  const gapGroup = unit * 1.1;
  const gapRow = unit * 1.25;
  const gapAside = unit * 2.4;

  // Groups in order, per row.
  const rows = new Map<number, Map<string, KnollItem[]>>();
  for (const it of [...items].sort((a, b) => a.order - b.order || a.id.localeCompare(b.id, 'en', {numeric: true}))) {
    if (!rows.has(it.row)) rows.set(it.row, new Map());
    const g = rows.get(it.row)!;
    const key = `${it.aside ? '1' : '0'}|${it.group}`;
    if (!g.has(key)) g.set(key, []);
    g.get(key)!.push(it);
  }

  // Big parts breathe more than screws: the gap grows with the part.
  const itemGap = (its: KnollItem[]) => Math.max(gapItem, 0.14 * Math.min(...its.map((i) => Math.min(i.w, i.h))));
  type Line = {groups: Array<{key: string; items: KnollItem[]; gap: number; w: number; h: number; aside: boolean}>; w: number; h: number};
  const lines: Line[] = [];
  for (const row of [...rows.keys()].sort((a, b) => a - b)) {
    // A group wider than the mat (four props on a phone) splits into even runs.
    const runs: Array<[string, KnollItem[]]> = [];
    for (const [key, its] of rows.get(row)!.entries()) {
      const gap = itemGap(its);
      const total = its.reduce((s, i) => s + i.w, 0) + gap * (its.length - 1);
      const n = Math.min(its.length, Math.max(1, Math.ceil(total / opts.maxWidth)));
      const per = Math.ceil(its.length / n);
      for (let i = 0; i < its.length; i += per) runs.push([key, its.slice(i, i + per)]);
    }
    const groups = runs.map(([key, its]) => ({
      key,
      items: its,
      gap: itemGap(its),
      w: its.reduce((s, i) => s + i.w, 0) + itemGap(its) * (its.length - 1),
      h: Math.max(...its.map((i) => i.h)),
      aside: Boolean(its[0].aside),
    }));
    let line: Line = {groups: [], w: 0, h: 0};
    for (const g of groups) {
      const gap = line.groups.length ? (g.aside && !line.groups[line.groups.length - 1].aside ? gapAside : gapGroup) : 0;
      if (line.groups.length && line.w + gap + g.w > opts.maxWidth) {
        lines.push(line);
        line = {groups: [], w: 0, h: 0};
      }
      const gap2 = line.groups.length ? gap : 0;
      line.groups.push(g);
      line.w += gap2 + g.w;
      line.h = Math.max(line.h, g.h);
    }
    if (line.groups.length) lines.push(line);
  }

  const height = lines.reduce((s, l) => s + l.h, 0) + gapRow * Math.max(0, lines.length - 1);
  const width = Math.max(...lines.map((l) => l.w));
  const slots = new Map<string, KnollSlot>();
  const boxes: KnollGroupBox[] = [];
  // y up: the first row is the far one.
  let y = height / 2;
  lines.forEach((line, li) => {
    const cy = y - line.h / 2;
    let x = -line.w / 2;
    line.groups.forEach((g, gi) => {
      if (gi) x += g.aside && !line.groups[gi - 1].aside ? gapAside : gapGroup;
      const x0 = x;
      for (const it of g.items) {
        slots.set(it.id, {id: it.id, x: x + it.w / 2, y: cy, line: li});
        x += it.w + g.gap;
      }
      x -= g.gap;
      boxes.push({
        group: g.key.slice(2),
        row: li,
        x0,
        x1: x,
        y0: cy - g.h / 2,
        y1: cy + g.h / 2,
        count: g.items.length,
        aside: g.aside,
      });
    });
    y -= line.h + gapRow;
  });
  return {slots, groups: boxes, width, height};
}

/** The layout whose extent comes closest to an aspect ratio (width / height). */
export function knollToAspect(items: KnollItem[], opts: {aspect: number; unit: number; margin: number}): KnollLayout {
  const widest = Math.max(...items.map((i) => i.w));
  let lo = widest;
  let hi = items.reduce((s, i) => s + i.w + opts.unit * 2, 0);
  let best: KnollLayout | null = null;
  let bestErr = Infinity;
  for (let k = 0; k < 18; k++) {
    const mid = (lo + hi) / 2;
    const l = knoll(items, {maxWidth: mid, unit: opts.unit});
    const a = (l.width + opts.margin * 2) / (l.height + opts.margin * 2);
    const err = Math.abs(Math.log(a / opts.aspect));
    if (err < bestErr) {
      bestErr = err;
      best = l;
    }
    if (a > opts.aspect) hi = mid;
    else lo = mid;
  }
  return best!;
}
