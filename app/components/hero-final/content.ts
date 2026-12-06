import {BOARDS, CHIPS, type BoardPlacement, type BoardRole, type BuildId, type Chip} from './data/chips';
import {COPY, type StopCopy as FactCopy} from './data/copy';
import type {StopId} from './story';

/*
 * The one door from the film to the facts in data/ (every value sourced
 * there): board placements, chips and the words per stop. The film's six story
 * stops fold the facts' eight into what one screen can carry: the radio stop
 * holds the link and the receiver, the commutation stop the ESC with the motor
 * line under it.
 */

export type {Chip, BoardPlacement, BoardRole, BuildId};

export const buildOf = (model: string): BuildId => (model === 'od3' ? 'od3' : 'od5');

export type BoardData = {role: BoardRole; place: BoardPlacement; chips: Chip[]};

/** Chips of one board, duplicates (same ref, net and phase) dropped. */
export function boardData(model: string, role: BoardRole): BoardData {
  const b = buildOf(model);
  const seen = new Set<string>();
  const chips = CHIPS[b][role].filter((c) => {
    const k = `${c.ref}|${c.net ?? ''}|${c.phase ?? ''}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  return {role, place: BOARDS[b][role], chips};
}

/** Board art folders, schematic sheets and the motor's pole pairs per drone. */
export const DRONES: Record<BuildId, {art: Record<BoardRole, string>; sheets: Record<'rx' | 'fc-imu' | 'fc-mcu' | 'esc', string>; polePairs: number}> = {
  od5: {
    art: {rx: 'openrx-mono', fc: 'openfc-lite', esc: 'openesc-30x30'},
    sheets: {rx: 'openrx-mono/esp32-c3 + lr1121 mono', 'fc-imu': 'openfc-lite/imu', 'fc-mcu': 'openfc-lite/rp2350a', esc: 'openesc-30x30/esc1'},
    // The 2306's winding is not published (content/products/openmotor.json,
    // variant 2306: Configuration null). The film turns the bell as a 14-pole
    // motor would; no copy states a pole count for it.
    polePairs: 7,
  },
  od3: {
    art: {rx: 'openrx-lite-ufl', fc: 'openfc-lite-mini', esc: 'openesc-20x20'},
    sheets: {rx: 'openrx-lite-ufl/esp32-c3 + sx1281 core (ufl)', 'fc-imu': 'openfc-lite-mini/imu', 'fc-mcu': 'openfc-lite-mini/rp2350a', esc: 'openesc/esc1'},
    // content/products/openmotor.json, 1604: Configuration 12N14P (7 pole pairs).
    polePairs: 7,
  },
};
export const droneOf = (model: string) => DRONES[buildOf(model)];

/* ------------------------------------------------------------------ words */

export type StopCopy = {
  eyebrow: string;
  headline: string;
  line: string;
  chips?: string[];
  note?: string;
  /** Static layout: the board render folder under public/boards. */
  board?: string;
};

export function copyFor(model: string, id: StopId): StopCopy | undefined {
  const d = droneOf(model);
  const f = (k: FactCopy['id']) => COPY[buildOf(model)].stops.find((s) => s.id === k);
  switch (id) {
    case 'link': {
      const link = f('link');
      const rx = f('rx');
      if (!link || !rx) return undefined;
      return {eyebrow: `01 · ${link.title}`, headline: rx.title, line: `${link.body} ${rx.body}`, chips: rx.specs, note: 'The radio transmitter is not sold here.', board: d.art.rx};
    }
    case 'crsf': {
      const c = f('rx-fc');
      return c && {eyebrow: '02 · Receiver to flight controller', headline: c.title, line: c.body, chips: c.specs, board: d.art.rx};
    }
    case 'gyro': {
      const c = f('fc');
      return c && {eyebrow: '03 · Flight controller', headline: c.title, line: c.body, chips: c.specs, board: d.art.fc};
    }
    case 'dshot': {
      const c = f('fc-esc');
      return c && {eyebrow: '04 · Motor commands', headline: c.title, line: c.body, chips: c.specs, board: d.art.esc};
    }
    case 'phase': {
      const c = f('esc');
      const m = f('motor');
      return c && {eyebrow: `05 · ${c.title}`, headline: 'Six-step commutation', line: c.body, chips: c.specs, note: m?.body, board: d.art.esc};
    }
    case 'thrust': {
      const c = f('thrust');
      return c && {eyebrow: '06 · Thrust', headline: c.title, line: c.body, chips: c.specs};
    }
    default:
      return undefined;
  }
}

export const coverCopy = (model: string) => COPY[buildOf(model)].cover;
export const buyCopy = (model: string) => COPY[buildOf(model)].buy;
