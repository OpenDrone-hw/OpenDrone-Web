import type {BoardRole, BuildId} from '../chips';
import od5rx from './od5-rx.json';
import od5fc from './od5-fc.json';
import od5esc from './od5-esc.json';
import od3rx from './od3-rx.json';
import od3fc from './od3-fc.json';
import od3esc from './od3-esc.json';

/*
 * The signal path's copper, extracted from the KiCad boards (read-only) by
 * scripts/hero-assets/extract-traces.py. Board millimetres, KiCad frame (y down),
 * the same frame as chips.ts, so BOARDS' transform places it on the 3D board.
 */

export type TraceGroup =
  | 'rx-uart'
  | 'rx-rf'
  | 'fc-crsf'
  | 'fc-imu-spi'
  | 'fc-imu-int'
  | 'fc-dshot'
  | 'esc-dshot'
  | 'esc-pwm'
  | 'esc-gate'
  | 'esc-phase';

export type TraceNet = {
  name: string;
  group: TraceGroup;
  side: string;
  layers: string[];
  /** [x1, y1, x2, y2, width, layer] */
  segments: Array<[number, number, number, number, number, string]>;
  /** [xStart, yStart, xMid, yMid, xEnd, yEnd, width, layer] */
  arcs: Array<[number, number, number, number, number, number, number, string]>;
  /** [x, y, diameter] */
  vias: Array<[number, number, number]>;
  /** [x, y, w, h, rotDeg, layer ('*' = through hole), shape] */
  pads: Array<[number, number, number, number, number, string, string]>;
  /** The net in story order (antenna to MCU, IMU to MCU, MCU to ESC); not always electrical. */
  pathMm: Array<[number, number]> | null;
};

export type TraceBoard = {board: string; source: string; nets: TraceNet[]};

const asBoard = (j: unknown) => j as TraceBoard;

export const TRACES: Record<BuildId, Record<BoardRole, TraceBoard>> = {
  od5: {rx: asBoard(od5rx), fc: asBoard(od5fc), esc: asBoard(od5esc)},
  od3: {rx: asBoard(od3rx), fc: asBoard(od3fc), esc: asBoard(od3esc)},
};
