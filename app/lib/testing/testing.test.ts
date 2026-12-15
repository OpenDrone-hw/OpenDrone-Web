import {describe, it} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {holdNote, publishedCard, recordingIds} from './data.server.ts';
import {decimateSeries} from './decimate.ts';
import {buildGeometry, placeLabels} from './geometry.ts';
import {alignSeries, figureDomains, fmtTickSet, niceTicks, unitLabel} from './scale.ts';
import {matchesSelection, normalizeTier, pickFeatured, summarize} from './select.ts';
import {numberFigures} from './layout.ts';
import type {Fig, TestingIndex} from './types.ts';

// Run with:
//   node --experimental-strip-types --test app/lib/testing/testing.test.ts

const DIR = new URL('../../../public/testing/', import.meta.url);
const index = JSON.parse(fs.readFileSync(new URL('index.json', DIR), 'utf8')) as TestingIndex;
const fig = (id: string) => JSON.parse(fs.readFileSync(new URL(`fig/${id}.json`, DIR), 'utf8')) as Fig;

describe('published figures', () => {
  it('never reads an unlisted graph or mixes up a result and its source', () => {
    const id = 'openesc-die-temp-ramp';
    assert.ok(publishedCard(index, id, fig));
    for (const hidden of ['not-released', 'toString', '../other']) {
      assert.equal(publishedCard(index, hidden, () => assert.fail('unlisted file read')), null);
    }
    assert.equal(publishedCard(index, id, () => undefined), null);
    assert.equal(publishedCard(index, id, () => ({...fig(id), finding: 'old result'})), null);
    assert.equal(publishedCard(index, id, () => fig('openmotor-hold-rpm')), null);
    assert.equal(publishedCard(index, id, () => ({...fig(id), runId: 'other'})), null);
    assert.equal(publishedCard(index, id, () => ({...fig(id), tier: '30x30'})), null);
    assert.equal(publishedCard(index, id, () => ({...fig(id), caveats: []})), null);
    assert.equal(publishedCard(index, id, () => ({...fig(id), cite: ''})), null);
    assert.equal(publishedCard(index, id, () => ({...fig(id), cite: fig('openesc-shunt-vs-clamp').cite})), null);
    assert.equal(publishedCard({...index, products: []}, id, fig), null);
  });

  it('matches old links to saved views in the shipped explorer, even without a report', () => {
    const html = fs.readFileSync(new URL('../testing-explorer/index.html', DIR), 'utf8');
    const data = /^const data=(\{"files":.+\});$/m.exec(html);
    assert.ok(data, 'explorer fixture');
    type Source = {ref: string};
    type View = {id: string; sources: Source[]; notes?: unknown[]; measurements?: unknown[]};
    const {files} = JSON.parse(data[1]!) as {files: Record<string, View> & {
      'index.json': {views: Record<string, string>; fields: Record<string, string>};
      'views.json': {id: string; publish: string}[];
      'sources.json': {captures: Source[]; flights: Source[]};
      'customer-findings.json': unknown[];
      'settings.json': {operator: string};
      'health.json': {repo: string};
    }};
    const {views, fields} = files['index.json'];
    const ids = recordingIds(index, fig);
    assert.deepEqual(ids, Object.keys(index.figures));

    // The explorer also packages customer work. Check the actual files as well as the links.
    const listing = files['views.json'];
    assert.equal(listing.length, ids.length);
    assert.equal(Object.keys(views).length, ids.length);
    assert.equal(files['customer-findings.json'].length, 0);
    assert.ok(!files['settings.json'].operator && files['health.json'].repo === '.');
    const sourceId = (ref: string) => ref.split(/[?#]/, 1)[0]!;
    const sources = new Set<string>();
    for (const id of ids) {
      assert.ok(listing.some((row) => row.id === id && row.publish === 'publish'), id);
      const view = files[views[id]!];
      assert.ok(views[id]!.startsWith('views/') && view?.id === id, id);
      // The public labels are annotations. Notes and measurements belong to the operator.
      for (const items of [view.notes, view.measurements]) {
        assert.ok(items == null || (Array.isArray(items) && !items.length), id);
      }
      for (const {ref} of view.sources) sources.add(sourceId(ref));
    }
    const {captures, flights} = files['sources.json'];
    for (const {ref} of [...captures, ...flights]) assert.ok(sources.has(sourceId(ref)));
    assert.ok(Object.keys(fields).every((ref) => sources.has(sourceId(ref))));
    for (const ref of sources) assert.ok(fields[ref]?.startsWith('fields/') && files[fields[ref]!]);
    const paths = new Set([...Object.values(views), ...Object.values(fields)]);
    for (const [file, body] of Object.entries(files)) {
      if (/^(views|fields)\//.test(file)) assert.ok(paths.has(file));
      if (/^(views|fields|sources|index)[./]/.test(file)) assert.ok(publicMetadata(body));
    }

    function publicMetadata(value: unknown): boolean {
      if (typeof value === 'string') return !/\bprivate\b/i.test(value);
      if (!value || typeof value !== 'object') return true;
      return Object.entries(value).every(([key, item]) =>
        key === 'private' ? item === false : publicMetadata(key) && publicMetadata(item),
      );
    }
  });

  it('refuses missing or inconsistent recordings', () => {
    assert.deepEqual(recordingIds({...index, products: []}, fig), []);
    assert.deepEqual(recordingIds(index, () => undefined), []);
    assert.deepEqual(recordingIds(index, (id) => ({...fig(id), runId: 'stale'})), []);
  });

  it('holds draft runs and disputed captions back from cards and reports', () => {
    const draft = Object.keys(index.figures).filter((id) =>
      index.runs[index.figures[id]!.runId]!.setup.some((s) => s.startsWith('Run state: draft')),
    );
    for (const id of [...draft, 'openesc-30-four-motors', 'openfc-lite-flight-die-temp']) {
      assert.equal(publishedCard(index, id, () => assert.fail('withheld file read')), null);
    }
    assert.deepEqual(publishedCard(index, 'openesc-die-temp-ramp', fig)!.gaps, ['Continuous current rating']);
  });

  it('keeps the method, limits and source beside each released graph', () => {
    for (const id of Object.keys(index.figures)) {
      const raw = fig(id);
      const card = publishedCard(index, id, fig);
      if (!card) continue;
      assert.equal(card.fig.reduction, raw.reduction);
      assert.equal(card.fig.cite, raw.cite);
      assert.deepEqual(card.fig.holds, raw.holds);
      assert.deepEqual(card.fig.caveats, raw.caveats);
    }
  });

  it('distinguishes fixed-window medians, mixed sample counts and settled holds', () => {
    assert.match(holdNote(fig('openmotor-thrust-vs-rpm'))!, /400 readings from its final 2 s/);
    const mixed = holdNote(fig('openmotor-hold-pack-voltage'))!;
    assert.match(mixed, /final 2 s/);
    assert.doesNotMatch(mixed, /400 readings/);
    assert.equal(publishedCard(index, 'openesc-shunt-vs-clamp', fig)!.holdNote, null);
  });

  it('draws the reported quartiles on binned traces and keeps them paired when thinned', () => {
    const card = publishedCard(index, 'openrx-lq-vs-distance', fig)!;
    const raw = card.fig.series[0]!;
    assert.equal(buildGeometry(card.fig, {w: 340, h: 270}).series[0]!.bars.length, raw.x.length);
    const small = decimateSeries(raw, 12);
    assert.ok(small.x.length < raw.x.length);
    assert.deepEqual(small.lo, small.x.map((x) => raw.lo![raw.x.indexOf(x)]));
    assert.deepEqual(small.hi, small.x.map((x) => raw.hi![raw.x.indexOf(x)]));
  });

  it('keeps adjacent event numbers clear of the data and one another on a phone', () => {
    const card = publishedCard(index, 'openesc-die-temp-ramp', fig)!;
    const {lines, plot} = buildGeometry(card.fig, {w: 340, h: 270, narrow: true, compact: true});
    assert.ok(lines[0]!.x < lines[1]!.x);
    assert.ok(lines[0]!.y + 16 <= lines[1]!.y);
    assert.ok(lines[1]!.y + 8 < plot.y0);
  });

  it('every figure has a setup chip and its run is known', () => {
    for (const [id, s] of Object.entries(index.figures)) {
      assert.ok(s.chip.trim().length > 0, id);
      assert.ok(index.runs[s.runId], `${id} run`);
      assert.ok(fig(id).chip.trim().length > 0, `${id} json chip`);
    }
  });

  it('the thrust chip states the reference mass and one motor on one pack, and not the unrecorded ESC direction', () => {
    const c = index.figures['openmotor-thrust-vs-rpm']!.chip;
    assert.match(c, /1726 g/);
    assert.match(c, /one 6S pack/);
    assert.doesNotMatch(c, /reversed/);
    const setup = (index.runs[index.figures['openmotor-thrust-vs-rpm']!.runId]!.table ?? []).flat().join(' ');
    assert.match(setup, /207\.4 counts\/g/);
    assert.equal(index.figures['openmotor-thrust-vs-rpm']!.tier, '2306', 'the 2306 data is not shown on the 1604');
  });

  it('the thrust figure has one frame per rotor speed reading and holds are markers joined by a thin line', () => {
    const f = fig('openmotor-thrust-vs-rpm');
    const frames = f.series.filter((s) => s.kind === 'frames');
    for (const s of frames) {
      assert.equal(new Set(s.x).size, s.x.length, 'no two frames share an rpm value');
    }
    assert.ok(f.fit && f.fit.k > 1.6 && f.fit.k < 1.8, 'the 1.7 g per krpm squared claim is drawn');
    const g = buildGeometry(f, {w: 1200, h: 480});
    for (const s of g.series.filter((q) => q.kind === 'hold')) {
      assert.ok(s.d, 'the markers are joined, the fit is drawn apart');
      assert.ok(s.dots.length > 0);
      assert.ok(s.bars.length > 0);
    }
  });

  it('thrust-stand figures expose no current or power', () => {
    for (const id of index.products.find((p) => p.handle === 'openmotor')!.figures) {
      const f = fig(id);
      for (const s of f.series) assert.notEqual(s.quantity, 'current', id);
      assert.doesNotMatch(f.axes.y.unit, /^(A|W)$/);
    }
  });

  it('keeps null readings as gaps', () => {
    const f = fig('openesc-die-temp-ramp');
    const g = buildGeometry(f, {w: 700, h: 380});
    const clamp = g.series.find((s) => s.id === 's1.i_clamp')!;
    assert.ok((clamp.d!.match(/M/g) ?? []).length > 1, 'path breaks at missing readings');
  });
});

describe('scale and decimation', () => {
  it('ticks are round and inside the range', () => {
    const t = niceTicks(0, 29762, 6);
    assert.deepEqual(t.slice(0, 3), [0, 5000, 10000]);
    assert.ok(t.every((v) => v <= 29762));
  });

  it('min/max bucketing keeps a single-sample spike', () => {
    const n = 5000;
    const x = Array.from({length: n}, (_, i) => i);
    const y = x.map((i) => (i === 2503 ? 999 : 1));
    const d = decimateSeries({id: 'a', label: 'a', quantity: 'aux', kind: 'trace', x, y}, 400);
    assert.ok(d.x.length <= 800);
    assert.ok(d.y.includes(999));
  });

  it('aligns series on one sorted x array without inventing readings', () => {
    const a = alignSeries([
      {id: 'a', label: 'a', quantity: 'aux', kind: 'trace', x: [1, 3], y: [10, 30]},
      {id: 'b', label: 'b', quantity: 'aux', kind: 'trace', x: [2, 3], y: [null, 5]},
    ]);
    assert.deepEqual(a.x, [1, 2, 3]);
    assert.deepEqual(a.ys[0], [10, undefined, 30]);
    assert.deepEqual(a.ys[1], [undefined, null, 5]);
  });

  it('domains honour fixed axis limits and follow an x window', () => {
    const f = fig('openmotor-thrust-vs-rpm');
    const full = figureDomains(f);
    assert.equal(full.y[0], 0);
    const win = figureDomains(f, {xWindow: [12000, 18000]});
    assert.ok(win.y[1] < full.y[1]);
  });
});

describe('selection', () => {
  it('normalizes tiers', () => {
    assert.equal(normalizeTier('20×20'), '20x20');
  });
  it('keeps size-only test runs off the individual winding pages', () => {
    const size = index.figures['openmotor-thrust-vs-rpm']!.tier;
    for (const cells of ['4S', '6S', null]) {
      assert.equal(matchesSelection(size, '2306', cells), false);
      assert.equal(matchesSelection(null, '2306', cells), false);
    }
    assert.equal(matchesSelection('2306 / 6S', '2306', '4S'), false);
    assert.equal(matchesSelection('2306 / 6S', '2306', '6S'), true);
    assert.equal(matchesSelection('20x20', '20×20'), true);
    assert.equal(matchesSelection(null, 'Mono'), true);
  });
  it('picks the featured figure by tier and summarizes', () => {
    assert.equal(pickFeatured(index, 'openmotor')?.id, 'openmotor-thrust-vs-rpm');
    assert.equal(pickFeatured(index, 'openesc', '30x30')?.id, 'openesc-30-four-motors');
    assert.equal(pickFeatured(index, 'openesc', '20x20')?.id, 'openesc-die-temp-ramp');
    assert.equal(summarize(index).figures, Object.keys(index.figures).length);
  });

  it('both y axes of a dual-axis figure share their gridlines', () => {
    const f = fig('openesc-die-temp-ramp');
    const d = figureDomains(f);
    assert.ok(d.n && d.y2);
    assert.ok(d.y2![0] >= 0, 'no empty negative current range');
    const g = buildGeometry(f, {w: 1000, h: 400});
    assert.deepEqual(g.yTicks.map((t) => t.p), g.y2Ticks.map((t) => t.p));
  });
});

describe('axis labels', () => {
  it('writes one axis in one form: k from 5000 up, plain below', () => {
    assert.deepEqual(fmtTickSet([0, 5000, 10000, 15000]), ['0', '5k', '10k', '15k']);
    assert.deepEqual(fmtTickSet([2500, 3000, 3500]).length, 3);
    assert.deepEqual(fmtTickSet([2500, 3000, 3500]), ['2500', '3000', '3500']);
    assert.deepEqual(fmtTickSet([0, 500, 1000, 1500]), ['0', '500', '1000', '1500']);
    assert.deepEqual(fmtTickSet([0, 2500, 5000, 7500]), ['0', '2.5k', '5k', '7.5k']);
    assert.deepEqual(fmtTickSet([18, 20, 22, 24]), ['18', '20', '22', '24']);
  });
  it('writes degC as a degree sign', () => {
    assert.equal(unitLabel('degC'), '°C');
    assert.equal(unitLabel('rpm'), 'rpm');
  });
});

describe('end labels', () => {
  const bounds = {x0: 0, y0: 0, x1: 300, y1: 200};
  const overlap = (a: {left: number; top: number; w: number; h: number}, x: number, y: number, r: number) =>
    a.left < x + r && a.left + a.w > x - r && a.top < y + r && a.top + a.h > y - r;
  it('never sits on a marker, on another label or outside the plot', () => {
    const labels = [
      {x: 290, y: 20, w: 70, h: 13},
      {x: 288, y: 34, w: 70, h: 13},
      {x: 150, y: 100, w: 70, h: 13},
    ];
    const markers: Array<[number, number]> = [[290, 20], [288, 34], [150, 100], [200, 105], [140, 90]];
    const placed = placeLabels(labels, markers, bounds);
    placed.forEach((r, i) => {
      assert.ok(r.left >= 0 && r.left + r.w <= 300 && r.top >= 0 && r.top + r.h <= 200, `label ${i} inside`);
      for (const [x, y] of markers) assert.ok(!overlap(r, x, y, 4), `label ${i} clear of marker ${x},${y}`);
      for (let j = 0; j < i; j++) {
        const o = placed[j]!;
        assert.ok(r.left >= o.left + o.w || o.left >= r.left + r.w || r.top >= o.top + o.h || o.top >= r.top + r.h, `labels ${i} and ${j} apart`);
      }
    });
  });
});

describe('the OpenMotor section', () => {
  const previews = Object.fromEntries(Object.keys(index.figures).map((id) => [id, fig(id)]));
  const motor = () => index.products.find((p) => p.handle === 'openmotor')!;
  it('numbers its figures in document order, the thrust against rpm figure first', () => {
    const nums = numberFigures(index, (id) => Boolean(previews[id])).filter((n) => motor().figures.includes(n.id));
    assert.equal(nums[0]!.id, 'openmotor-thrust-vs-rpm');
    assert.deepEqual(nums.map((n) => n.no), nums.map((_, i) => nums[0]!.no + i));
    assert.ok(!nums.some((n) => n.id === 'openmotor-hold-rpm' && index.figures[n.id]!.duplicateOf));
  });
  it('draws the clean 16:48 run on every figure and the earlier packs only where they compare packs', () => {
    for (const id of Object.keys(index.figures).filter((i) => i.startsWith('openmotor-'))) {
      const labels = fig(id).series.map((s) => s.label);
      assert.ok(labels.some((l) => /^Clean run, 16:48/.test(l)), `${id} clean run`);
      const both = /thrust per throttle|Thrust per throttle|pack voltage/i.test(fig(id).title);
      assert.equal(labels.some((l) => /^Pack [AB]/.test(l)), both, `${id} earlier packs`);
    }
  });
  it('never plots the 16:35 run and says why', () => {
    for (const id of Object.keys(index.figures).filter((i) => i.startsWith('openmotor-'))) {
      assert.ok(!fig(id).series.some((s) => /16:35/.test(s.label)), id);
    }
    const caveats = fig('openmotor-thrust-vs-rpm').caveats.map((c) => (typeof c === 'string' ? c : c.text)).join(' ');
    assert.match(caveats, /16:35 UTC capture is not used/);
  });
  it('states that full-throttle thrust depends on the pack, flagged', () => {
    const c = fig('openmotor-hold-thrust').caveats.find((x) => /sagged to 19\.3 V/.test(typeof x === 'string' ? x : x.text));
    assert.ok(c && typeof c !== 'string' && c.flag, 'flagged');
  });
  it('uses 31283 rpm and a quadratic fit in the findings', () => {
    assert.match(index.figures['openmotor-hold-rpm']!.finding, /31283 rpm/);
    assert.match(index.figures['openmotor-thrust-vs-rpm']!.finding, /1652 g at 31283 rpm/);
    assert.equal(fig('openmotor-thrust-vs-rpm').fit!.k, 1.68);
  });
});

describe('the log', () => {
  it('records the run that stopped at 80 percent', () => {
    const e = index.log.find((l) => l.id === 'motor-thrust-map-bus-loss')!;
    assert.match(e.saw, /stopped at 80 percent/);
  });
});

describe('headline numbers and round 3 rules', () => {
  const at = (id: string, sid: RegExp, x: number) => {
    const s = fig(id).series.find((q) => q.kind === 'hold' && sid.test(q.label))!;
    return s.y[s.x.indexOf(x)]!;
  };
  it('pins thrust, rotor speed, voltage, temperature, the fit and the 70 percent voltage gap', () => {
    assert.ok(Math.abs(at('openmotor-hold-thrust', /Clean run/, 100) - 1652.2) < 0.5);
    assert.ok(Math.abs(at('openmotor-hold-thrust', /Pack B/, 100) - 1496.2) < 0.5);
    assert.ok(Math.abs(at('openmotor-hold-rpm', /Clean run/, 100) - 31283) < 1);
    assert.ok(Math.abs(at('openmotor-hold-pack-voltage', /Pack B/, 100) - 19.264) < 0.01);
    assert.ok(Math.abs(at('openmotor-hold-pack-voltage', /Clean run/, 10) - 23.912) < 0.01);
    assert.equal(at('openmotor-hold-esc-temp', /Clean run/, 100), 53);
    assert.equal(fig('openmotor-thrust-vs-rpm').fit!.k, 1.68);
    const gap = at('openmotor-hold-pack-voltage', /Pack A/, 70) - at('openmotor-hold-pack-voltage', /Pack B/, 70);
    assert.ok(gap > 1.8 && gap < 1.95, `gap ${gap}`);
  });
  it('a figure with four runs of one quantity gives each its own colour', async () => {
    const {assignStyles} = await import('./palette.ts');
    const f = fig('openfc-lite-flight-die-temp');
    const st = assignStyles(f.series, 'light');
    assert.equal(new Set(f.series.map((s) => st[s.id]!.color)).size, 4);
  });
  it('a reading that starts near zero gets no empty axis below zero', () => {
    assert.ok(figureDomains(fig('openesc-shunt-vs-clamp')).y[0] >= 0);
  });
  it('marks sit on published points and hold figures join their markers, with the fit a separate line', async () => {
    const f = fig('openmotor-thrust-vs-rpm');
    assert.equal(fig('openmotor-hold-thrust').marks?.[0]?.kind, 'line');
    const g = buildGeometry(fig('openesc-shunt-vs-clamp'), {w: 700, h: 380});
    assert.ok(g.series.every((s) => s.d), 'holds are joined');
    const fitted = buildGeometry(f, {w: 1000, h: 480});
    assert.ok(fitted.series.filter((s) => s.kind === 'hold').every((s) => s.d), 'a fitted figure joins its markers too');
    assert.ok(fitted.fit, 'the fit is its own line');
  });
});

describe('page wording comes from the views', () => {
  it('no figure or run wording is written in the storefront code', () => {
    const files = ['layout.ts', 'labels.ts', 'data.server.ts', 'select.ts'];
    for (const f of files) {
      const text = fs.readFileSync(new URL(f, import.meta.url), 'utf8');
      assert.doesNotMatch(text, /pole pairs|Pack [AB]\b|OpenMotor|UTC run|13:\d\d|calibrated|unplugged/, f);
    }
  });

  it('the card caveat, axis note, tiles and photo are published as data', () => {
    assert.match(fig('openmotor-hold-thrust').cardCaveat ?? '', /sagged to 19\.3 V/);
    assert.equal(fig('openmotor-thrust-vs-rpm').axes.x.note, '7 pole pairs assumed');
    assert.equal(index.figures['openmotor-hold-rpm']!.duplicateOf, 'openmotor-thrust-vs-rpm');
    const tiles = Object.values(index.figures).filter((f) => f.tile);
    assert.equal(tiles.length, 4);
    const photo = index.runs[index.figures['openmotor-thrust-vs-rpm']!.runId]!.photo!;
    assert.ok(photo.size[0] <= 1600);
    assert.ok(fs.existsSync(new URL(`.${photo.src.replace(/^\/testing/, '')}`, DIR)), 'photo file');
  });
});
