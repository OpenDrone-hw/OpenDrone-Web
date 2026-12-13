import {BOARDS, CHIPS, type BoardPlacement, type BoardRole, type BuildId, type Chip} from './data/chips';
import {COPY, type StopCopy as FactCopy} from './data/copy';
import type {StopId} from './story';
import {manifest} from './drones';

/*
 * The one door from the film to the facts in data/ (every value sourced
 * there): board placements, chips and the words per stop. The film's six story
 * stops fold the facts' eight into what one screen can carry: the radio stop
 * holds the link and the receiver, the commutation stop the ESC with the motor
 * line under it.
 */

export type {Chip, BoardPlacement, BoardRole, BuildId};

export type BoardData = {role: BoardRole; place: BoardPlacement; chips: Chip[]};

/** Chips of one board, duplicates (same ref, net and phase) dropped. */
export function boardData(model: string, role: BoardRole): BoardData {
  const b = manifest(model).id;
  const seen = new Set<string>();
  const chips = CHIPS[b][role].filter((c) => {
    const k = `${c.ref}|${c.net ?? ''}|${c.phase ?? ''}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  return {role, place: BOARDS[b][role], chips};
}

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

/** The first n sentences of a facts body: the hero keeps one or two. */
const sentences = (body: string, n: number) => (body.match(/[^.]+\.(\s|$)/g) ?? [body]).slice(0, n).join('').trim();

/** At most three spec chips, none repeating a word the caption line already says. */
const tidyChips = (c: StopCopy | undefined): StopCopy | undefined => {
  if (!c?.chips) return c;
  const line = c.line.toLowerCase();
  const chips = c.chips.filter((x) => !line.includes(x.toLowerCase())).slice(0, 3);
  return {...c, chips};
};

export function copyFor(model: string, id: StopId): StopCopy | undefined {
  return tidyChips(copyForRaw(model, id));
}

function copyForRaw(model: string, id: StopId): StopCopy | undefined {
  const m = manifest(model);
  const art = {rx: m.boards.rx.art, fc: m.boards.fc.art, esc: m.boards.esc.art};
  const f = (k: FactCopy['id']) => COPY[m.id].stops.find((s) => s.id === k);
  switch (id) {
    case 'link': {
      const link = f('link');
      const rx = f('rx');
      if (!link || !rx) return undefined;
      // The subject first (the packet from your radio), then the chip that takes it.
      return {eyebrow: '01 · Radio', headline: rx.title, line: `${sentences(link.body, 1)} ${sentences(rx.body, 1)}`, chips: rx.specs, board: art.rx};
    }
    case 'crsf': {
      const c = f('rx-fc');
      return c && {eyebrow: '02 · CRSF', headline: c.title, line: sentences(c.body, 1), chips: c.specs, board: art.rx};
    }
    case 'gyro': {
      const c = f('fc');
      return c && {eyebrow: '03 · FC', headline: c.title, line: c.body, chips: c.specs, board: art.fc};
    }
    case 'dshot': {
      const c = f('fc-esc');
      return c && {eyebrow: '04 · DShot', headline: c.title, line: sentences(c.body, 1), chips: c.specs, board: art.esc};
    }
    case 'phase': {
      const c = f('esc');
      return c && {eyebrow: '05 · ESC', headline: 'Six-step commutation', line: c.body, chips: c.specs, board: art.esc};
    }
    case 'thrust': {
      const c = f('thrust');
      // The buy row here is the motor: it says what the motor is.
      return c && {eyebrow: '06 · Thrust', headline: c.title, line: c.body, chips: c.specs, note: 'OEM motor, not an open design.'};
    }
    default:
      return undefined;
  }
}

export const coverCopy = (model: string) => COPY[manifest(model).id].cover;
export const buyCopy = (model: string) => COPY[manifest(model).id].buy;
