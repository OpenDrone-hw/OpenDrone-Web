import {previewFigure} from './decimate.ts';
import {featuredIds} from './select.ts';
import type {Fig, TestingIndex} from './types.ts';

/**
 * Reads the files `npm run sync:testing` wrote to `public/testing/`. Only a
 * route loader imports this: the `.server` suffix keeps it, and the figure data
 * it bundles, out of the browser build. The browser fetches single figures from
 * `/testing/fig/<id>.json` instead.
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

/** Read the released index first. Never combine a new finding with an older figure. */
export function releasedFigure(index: TestingIndex, id: string, read = getFigure) {
  if (!Object.hasOwn(index.figures, id)) return null;
  const summary = index.figures[id]!;
  const run = index.runs[summary.runId];
  const fig = read(id);
  if (!run || !fig || fig.id !== id || fig.runId !== summary.runId ||
    fig.title !== summary.title || fig.finding !== summary.finding) return null;
  return {summary, run, fig};
}

/** Stand holds have an explicit time window in the exporter's series suffix.
 * The bench's settled-window reduction also produces holds, without this suffix. */
function holdNote(fig: Fig) {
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
  const {summary, run, fig} = released;
  return {
    id,
    summary,
    date: run.date,
    holdNote: holdNote(fig),
    state: run.setup.find((line) => line.startsWith('Run state:')) ?? null,
    fig: previewFigure(fig, 160),
  };
}
export type ProductCard = NonNullable<ReturnType<typeof publishedCard>>;

export function getProductCards(handle: string) {
  const index = getIndex();
  return featuredIds(index, handle).map((id) => publishedCard(index, id)).filter((card) => card !== null);
}
