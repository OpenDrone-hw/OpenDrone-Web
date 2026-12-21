/**
 * The OpenESC thermal estimate: the tables OpenDrone-Tools computes, read
 * for one board, battery, cooling and current.
 *
 * The tables and board models are copied by scripts/sync-esc-thermal.mjs and
 * never edited here. This module is the arithmetic the section draws from,
 * kept free of React and the DOM so node:test covers it.
 */

export {ratedAmps, ratedMaxCells, thermalBoard} from './esc-thermal-board.ts';

export type ThermalCooling = {id: string; label: string; airspeed: number};

export type ThermalCase = {
  cells: number;
  cooling: string;
  steady_board_c: number[];
  steady_junction_c: number[];
  /** Seconds from ambient to the junction limit; null when it never gets there. */
  seconds_to_limit: Array<number | null>;
  /** The model has no survivable steady state at this current. */
  beyond_model: boolean[];
};

export type ThermalFet = {ref: string; x_mm: number; y_mm: number; side: 'F' | 'B'; rot: number};

export type ThermalTable = {
  schema: number;
  board: string;
  revision: string;
  calibrated: boolean;
  fixed: {motors: number; throttle_pct: number; ambient_c: number; tj_max_c: number};
  cells: number[];
  cooling: ThermalCooling[];
  current_a: number[];
  cases: ThermalCase[];
  fets: ThermalFet[];
  outline_mm: {w: number; h: number};
};

/** Heat colours from cool to the junction limit: legend, chart, glow. */
export const SPECTRUM = ['#367bff', '#00b5f5', '#4ad8c5', '#ffcf36', '#ff8220', '#ff392b'] as const;

/** The battery choices: the table's cell counts the board is rated for. */
export function cellChoices(table: ThermalTable, maxCells: number | null): number[] {
  return maxCells == null ? table.cells : table.cells.filter((c) => c <= maxCells);
}

/** The current the section opens on: 45 A, or the board's rating when lower. */
export function initialAmps(table: ThermalTable, rated: number | null): number {
  const want = Math.min(45, rated ?? 45);
  const amps = table.current_a;
  return amps.reduce((best, a) => (Math.abs(a - want) < Math.abs(best - want) ? a : best), amps[0]);
}

export type Estimate = {
  /** Seconds to the junction limit, null when the current holds indefinitely. */
  seconds: number | null;
  junction: number;
  board: number;
  beyond: boolean;
  /** 0 at ambient, 1 at the junction limit: the glow and the scale marker. */
  heat: number;
  /** The same scale for the board itself. */
  boardHeat: number;
};

/** Steady temperatures this close to the limit are called "at the limit": the
 *  uncalibrated model cannot tell 148 from 152 °C, and the seconds to reach
 *  the limit swing from forever to half a minute inside this band. */
export const LIMIT_BAND_C = 5;

export type Verdict = {kicker: string; answer: string; tone: 'holds' | 'edge' | 'limited'};

/** Seconds as this model can honestly state them: to 5 s, from a minute to 10 s. */
export function roundSeconds(s: number): number {
  const step = s < 60 ? 5 : 10;
  return Math.max(5, Math.round(s / step) * step);
}

/** The section's answer in words. */
export function verdict(est: Estimate, limit: number): Verdict {
  if (!est.beyond && Math.abs(est.junction - limit) <= LIMIT_BAND_C) {
    return {kicker: `Settles near ${limit} °C`, answer: 'At the limit', tone: 'edge'};
  }
  if (est.seconds === null) return {kicker: 'Holds', answer: 'Continuous', tone: 'holds'};
  return {kicker: `Reaches ${limit} °C in`, answer: `about ${roundSeconds(est.seconds)} s`, tone: 'limited'};
}

export function findCase(table: ThermalTable, cells: number, cooling: string): ThermalCase | null {
  return table.cases.find((c) => c.cells === cells && c.cooling === cooling) ?? null;
}

export function estimate(table: ThermalTable, row: ThermalCase, amps: number): Estimate | null {
  const i = table.current_a.indexOf(amps);
  if (i < 0) return null;
  const {ambient_c: ambient, tj_max_c: limit} = table.fixed;
  const beyond = row.beyond_model[i];
  const junction = row.steady_junction_c[i];
  const scale = (t: number) => Math.min(1, Math.max(0, ((beyond ? limit : t) - ambient) / (limit - ambient)));
  return {
    seconds: row.seconds_to_limit[i],
    junction,
    board: row.steady_board_c[i],
    beyond,
    heat: scale(junction),
    boardHeat: scale(row.steady_board_c[i]),
  };
}

/** The chart's x ticks: the first current and every multiple of 20 A. */
export function tickAmps(table: ThermalTable): number[] {
  return table.current_a.filter((a) => a === table.current_a[0] || a % 20 === 0);
}

/** The first current that reaches the limit, for the chart's label. */
export function firstLimited(table: ThermalTable, row: ThermalCase): number | null {
  const i = row.seconds_to_limit.findIndex((t) => t !== null);
  return i < 0 ? null : table.current_a[i];
}

/** The widget's cooling names, with the bench as a plain place. */
export function coolingLabel(c: ThermalCooling): string {
  return c.id === 'bench' ? 'On the bench' : c.label;
}

type Rgb = [number, number, number];

const hex = (h: string): Rgb => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)) as Rgb;
const toLinear = (c: number) => (c /= 255) <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
const toSrgb = (c: number) =>
  Math.round(255 * Math.min(1, Math.max(0, c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055)));

function oklab([r, g, b]: Rgb): Rgb {
  [r, g, b] = [toLinear(r), toLinear(g), toLinear(b)];
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

function fromOklab([L, a, b]: Rgb): Rgb {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    toSrgb(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    toSrgb(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    toSrgb(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
  ];
}

/** Mix two sRGB colours in OKLab, `t` of the way from `a` to `b`. */
export function mixOklab(a: Rgb, b: Rgb, t: number): Rgb {
  const [p, q] = [oklab(a), oklab(b)];
  return fromOklab([0, 1, 2].map((i) => p[i] + (q[i] - p[i]) * t) as Rgb);
}

/** The heat colour at 0 (ambient) to 1 (junction limit), smooth in OKLab. */
export function heatRgb(heat: number): Rgb {
  const n = Math.min(1, Math.max(0, heat)) * (SPECTRUM.length - 1);
  const j = Math.min(SPECTRUM.length - 2, Math.floor(n));
  return mixOklab(hex(SPECTRUM[j]), hex(SPECTRUM[j + 1]), n - j);
}

export const rgbCss = ([r, g, b]: Rgb, alpha = 1) => (alpha === 1 ? `rgb(${r},${g},${b})` : `rgba(${r},${g},${b},${alpha})`);

/** The glow's gradient stops: a pale core, the heat colour, a fading halo. */
export function glowStops(heat: number): Array<[number, string]> {
  const c = heatRgb(heat);
  const core = mixOklab(c, hex('#fff4bd'), (12 + heat ** 3 * 48) / 100);
  return [[0, rgbCss(core)], [0.19, rgbCss(c)], [0.4, rgbCss(c, 0.45)], [0.65, rgbCss(c, 0.12)], [1, rgbCss(c, 0)]];
}

/** Glow diameter in board millimetres, as in the OpenDrone-Tools widget. */
export const glowDiameter = (t: ThermalTable) => Math.min(t.outline_mm.w, t.outline_mm.h) * 0.245;

/** 3D is an extra: never on Save-Data or a 2G/3G connection. */
export function connectionAllows3d(connection: {saveData?: boolean; effectiveType?: string} | undefined): boolean {
  if (!connection) return true;
  if (connection.saveData) return false;
  return !/(^|-)(2g|3g)$/.test(connection.effectiveType ?? '');
}
