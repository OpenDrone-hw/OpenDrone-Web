import {HERO_AIRFRAMES} from '~/lib/hero-airframes';
import type {HeroBuild} from '~/lib/hero-build';
import {ROWS, STILL_SIZE, type PartKey} from './poses';
import type {CoverDrawing, Sheet, SheetFigure, SheetRow, Still} from './types';

/*
 * One spec sheet per drone, built on the server from files that already exist:
 * the drone's studio.json (part names, one-line specs, the sales copy),
 * content/products/*.json (repository, firmware, OSHWA id per variant) and the
 * baked stills. A new drone in HERO_AIRFRAMES with a public/models/od<size>/
 * folder gets a sheet with no code change.
 */

type Beat = {id: string; title: string; note: string; handle?: string; headline?: string; pitch?: string; features?: Array<{title: string; detail: string}>};
type Studio = {name?: string; beats: Beat[]};
type Variant = {repoUrl?: string; oshwaUid?: string; aliases?: string[]};
type Product = {repoUrl?: string; firmware?: {project?: string; projectUrl?: string}; variants?: Record<string, Variant>};

const studios = import.meta.glob<Studio>('/public/models/od*/studio.json', {eager: true, import: 'default'});
const products = import.meta.glob<Product>('/content/products/*.json', {eager: true, import: 'default'});
const drawings = import.meta.glob<CoverDrawing>('/public/lab/editorial/*/cover.json', {eager: true, import: 'default'});
const baked = new Set(Object.keys(import.meta.glob('/public/lab/editorial/*/*.webp', {query: '?url', import: 'default'})));

const product = (handle: string | null) => (handle ? products[`/content/products/${handle}.json`] : undefined);

function still(model: string, subject: 'cover' | PartKey): Still | null {
  if (!baked.has(`/public/lab/editorial/${model}/${subject}.webp`)) return null;
  const [w, h] = STILL_SIZE[subject];
  return {src: `/lab/editorial/${model}/${subject}.webp`, srcHalf: `/lab/editorial/${model}/${subject}-half.webp`, w, h};
}

function variantOf(p: Product | undefined, opts: {modelParam: string | null; airframeModel: string; title: string; size: string}): Variant | undefined {
  const vs = Object.entries(p?.variants ?? {});
  const norm = (s: string) => s.toLowerCase().replace(/[-\s]+/g, ' ');
  return (
    vs.find(([k]) => opts.modelParam && k === opts.modelParam)?.[1] ??
    vs.find(([k]) => k === opts.airframeModel)?.[1] ??
    vs.find(([k]) => norm(opts.title).includes(norm(k)) && k.length > 2)?.[1] ??
    vs.find(([, v]) => v.aliases?.includes(opts.size))?.[1]
  );
}

const num = (text: string | undefined, re: RegExp) => {
  const m = text?.match(re);
  return m ? Number(m[1]) : null;
};

export function buildSheets(builds: HeroBuild[]): Sheet[] {
  return HERO_AIRFRAMES.flatMap((a) => {
    const model = `od${a.key}`;
    const studio = studios[`/public/models/${model}/studio.json`];
    if (!studio) return [];
    const beat = (id: string) => studio.beats.find((b) => b.id === id);
    const build = builds.find((b) => b.size === a.key);
    const rows: SheetRow[] = ROWS.map((r) => {
      const b = beat(r.key);
      const handle = b?.handle ?? null;
      const p = product(handle);
      const part = build?.parts.find((x) => x.role === r.role);
      const modelParam = part ? new URLSearchParams(part.url.split('?')[1] ?? '').get('Model') : null;
      const v = variantOf(p, {modelParam, airframeModel: a.model, title: b?.title ?? '', size: a.key});
      const open = r.key !== 'motor';
      const fw = p?.firmware?.project && p.firmware.project !== '-' ? {name: p.firmware.project, url: p.firmware.projectUrl ?? ''} : null;
      return {
        ...r,
        handle,
        title: b?.title ?? r.label,
        note: b?.note ?? '',
        headline: b?.headline ?? null,
        pitch: b?.pitch ?? null,
        features: b?.features ?? [],
        open,
        closedNote: open ? null : 'An OEM motor with our own bell. Not an open design: there are no design files to publish.',
        source: !open ? null : r.key === 'frame' ? 'STEP and PDF drawings' : 'KiCad schematic and board',
        firmware: fw,
        repo: open ? (v?.repoUrl ?? p?.repoUrl ?? null) : null,
        oshwa: open ? (v?.oshwaUid ?? null) : null,
        still: still(model, r.key),
      };
    });
    const frameNote = beat('frame')?.note;
    const figures: SheetFigure[] = [];
    const wb = num(frameNote, /(\d+(?:\.\d+)?)\s*mm(?!\s*arms)/);
    if (wb) figures.push({value: wb, decimals: 0, unit: 'mm', label: 'Wheelbase'});
    const g = num(frameNote, /(\d+)\s*g\b/);
    if (g) figures.push({value: g, decimals: 0, unit: 'g', label: 'Frame, before printed parts'});
    const amps = num(beat('esc')?.note, /(\d+)\s*A\b/);
    if (amps) figures.push({value: amps, decimals: 0, unit: 'A', label: 'ESC, per motor'});
    figures.push({value: rows.filter((r) => r.open).length, decimals: 0, unit: `/${rows.length}`, label: 'Parts with open design files'});
    const cover = still(model, 'cover');
    const drawing = drawings[`/public/lab/editorial/${model}/cover.json`];
    return [
      {
        size: a.key,
        label: a.label,
        model,
        name: studio.name ?? `OpenDrone ${a.key}"`,
        kind: beat('whole')?.note ?? a.label,
        figures,
        rows,
        cover: cover && drawing ? {...cover, drawing} : null,
      },
    ];
  });
}
