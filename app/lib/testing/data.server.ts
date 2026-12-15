import {previewFigure} from './decimate.ts';
import {featuredIds} from './select.ts';
import type {Fig, TestingIndex} from './types.ts';

/**
 * Reads the files `npm run sync:testing` wrote to `public/testing/`. Only a
 * route loader imports this: the `.server` suffix keeps it, and the figure data
 * it bundles, out of the browser build.
 */

const FILES: Record<string, {default: unknown}> = import.meta.env
  ? import.meta.glob('/public/testing/**/*.json', {eager: true})
  : {};

function load<T>(path: string): T | undefined {
  const hit = FILES[`/public/testing/${path}`];
  return hit?.default as T | undefined;
}

const EMPTY: TestingIndex = {products: [], runs: {}, figures: {}, log: [], built: ''};

export function getIndex(): TestingIndex {
  return load<TestingIndex>('index.json') ?? EMPTY;
}

function getFigure(id: string): Fig | undefined {
  return load<Fig>(`fig/${id}.json`);
}

// Saved recordings remain accessible even if their captions misstate the data.
const withheld = new Set([
  'openesc-30-four-motors', // A binned ratio is described as applying to every sample.
  'openfc-lite-flight-die-temp', // Flight maxima are described as the entire temperature range.
]);

function exportedView(index: TestingIndex, id: string, read: typeof getFigure) {
  const summary = index.figures[id]!;
  const product = index.products.find((p) => p.handle === summary.product && p.figures.includes(id));
  const run = index.runs[summary.runId];
  if (!product || !run?.setup?.length || run.chip !== summary.chip) return null;
  const fig = read(id);
  if (!fig?.series?.length || !fig.cite || !fig.reduction || fig.id !== id || fig.runId !== summary.runId ||
    fig.product !== summary.product || fig.tier !== summary.tier ||
    fig.chip !== summary.chip || fig.caveats?.length !== summary.caveats ||
    fig.title !== summary.title || fig.finding !== summary.finding || !citesRun(fig.cite, fig.runId)) return null;
  return {summary, run, fig, product};
}

/** Every cited log belongs to the figure's run: `esc-18-2026-08-21` cites `Logs/esc-18-…`. */
function citesRun(cite: string, runId: string) {
  const prefix = `${runId.replace(/-\d{4}-\d{2}-\d{2}$/, '')}-`;
  return cite.split(/;\s*/).every((ref) => ref.replace(/^Logs\/(?:_archive\/)?/, '').startsWith(prefix));
}

/** The public export names saved views. A recording alone does not qualify as a report. */
export function recordingIds(index: TestingIndex, read = getFigure) {
  return Object.keys(index.figures).filter((id) => /^[a-z0-9-]+$/.test(id) && exportedView(index, id, read));
}

export function releasedFigure(index: TestingIndex, id: string, read = getFigure) {
  if (!Object.hasOwn(index.figures, id) || withheld.has(id)) return null;
  const run = index.runs[index.figures[id]!.runId];
  for (const line of run?.setup ?? []) {
    const state = /^\s*Run state:\s*(.*)/i.exec(line);
    if (state && !/^validated\.?$/i.test(state[1]!.trim())) return null;
  }
  return exportedView(index, id, read);
}

/** Stand holds have an explicit time window in the exporter's series suffix.
 * The bench's settled-window reduction also produces holds, without this suffix. */
export function holdNote(fig: Fig) {
  const count = fig.holds?.[0]?.n;
  if (!count) return null;
  const series = fig.series.filter((s) => s.kind === 'hold');
  const windows = new Set(series.map((s) => /, hold median, last (\d+(?:\.\d+)?) s$/.exec(s.label)?.[1]));
  const [seconds] = windows;
  if (!seconds || windows.size !== 1) return null;
  const samples = fig.holds!.every((h) => h.n === count) ? `${count} readings from ` : '';
  return `Each throttle step shows the median of ${samples}its final ${seconds} s.`;
}

export function publishedCard(index: TestingIndex, id: string, read = getFigure) {
  const released = releasedFigure(index, id, read);
  if (!released) return null;
  const {summary, run, fig, product} = released;
  const preview = previewFigure(fig, 160);
  return {
    id,
    summary,
    date: run.date,
    holdNote: holdNote(fig),
    gaps: product.coverage?.gaps,
    thinned: preview.series.some((s, i) => s.x.length < fig.series[i]!.x.length),
    fig: preview,
  };
}
export type ProductCard = NonNullable<ReturnType<typeof publishedCard>>;

export function getProductCards(handle: string) {
  const index = getIndex();
  return featuredIds(index, handle).map((id) => publishedCard(index, id)).filter((card) => card !== null);
}
