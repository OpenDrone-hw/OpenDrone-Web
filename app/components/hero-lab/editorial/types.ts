import type {PartKey} from './poses';

/** Drawing geometry baked with the cover still, in 0..1 image coordinates. */
export type CoverDrawing = {
  wheelbase: {a: [number, number]; b: [number, number]; a2: [number, number]; b2: [number, number]; mm: number} | null;
  prop: {mm: number; points: Array<[number, number]>; label: [number, number]} | null;
  callouts: Array<{key: PartKey; at: [number, number]; elbow?: [number, number]; label: [number, number]}>;
};

export type Still = {src: string; srcHalf: string; w: number; h: number};

export type SheetRow = {
  key: PartKey;
  no: string;
  label: string;
  role: string;
  handle: string | null;
  /** The part's name for this drone (OpenFC Lite, OpenRX Mono). */
  title: string;
  /** The one-line spec, from studio.json (RP2354B · BMI270 · 3-8S). */
  note: string;
  headline: string | null;
  pitch: string | null;
  features: Array<{title: string; detail: string}>;
  open: boolean;
  /** For a part that is not an open design: what it is instead. */
  closedNote: string | null;
  source: string | null;
  firmware: {name: string; url: string} | null;
  repo: string | null;
  oshwa: string | null;
  still: Still | null;
};

export type SheetFigure = {value: number; decimals: number; unit: string; label: string};

export type Sheet = {
  size: string;
  label: string;
  model: string;
  name: string;
  /** studio.json "whole" note: 5" freestyle build. */
  kind: string;
  figures: SheetFigure[];
  rows: SheetRow[];
  cover: (Still & {drawing: CoverDrawing}) | null;
};
