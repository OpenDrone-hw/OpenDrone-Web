/*
 * The hero film as data. Scroll is the edit: a list of composed shots, each a
 * framing of the drone (what it looks at, from where, through which lens, how
 * far apart the parts are), joined by camera moves. Scroll position is the
 * playhead; nothing here knows about three.js, so the timeline is testable.
 *
 * Framing is geometric, not authored in metres: a shot names the parts it
 * frames and how much of the screen they fill, and the scene solves the camera
 * distance from their bounding sphere. The same list therefore works for every
 * frame size.
 */

export type ShotDef = {
  id: string;
  /** studio.json beat whose copy captions this shot. */
  beat?: string;
  /** Explode progress at this shot, 0 assembled to 1 fully apart. */
  explode: number;
  /** explode.json group the shot frames; none frames the whole drone. */
  focus?: string;
  /** Frame only these part kinds of the group (the motor, not its prop). */
  frameKinds?: string[];
  /** Share of the viewport (its tighter direction) the framed parts cover, seen
   *  from the shot's angle; over 1 bleeds off the edges. */
  fill: number;
  /** Camera azimuth around the subject, radians (0.7 = front right). */
  yaw: number;
  /** Camera elevation above the subject's horizon, radians. */
  pitch: number;
  /** Vertical field of view, degrees. Long lens (small) for close-ups. */
  fov: number;
  /** Where the subject's centre sits on screen, in half-viewports (x right, y up). */
  shift?: [number, number];
  /** Fit the subject into the room the shift leaves (a shot beside a panel). */
  fit?: boolean;
  /** Camera roll, radians. Used once, for drama. */
  roll?: number;
  /** The group's own non-core parts dim fully, like the rest (default: a little, when near). */
  restFar?: boolean;
  /** How far the rest of the drone steps back while this shot's parts are shown. */
  dim?: number;
  /** Yaw drift over the hold, radians (default 0.05): the slow push. */
  drift?: number;
  /** Scroll weight of the move into this shot. */
  travel: number;
  /** Scroll weight of the hold on this shot. */
  hold: number;
};

/*
 * The teardown. Opening: the assembled drone seen from high at the front
 * corner, under the wordmark, the way the brand shows it. It comes apart while the camera cranes up and rolls (the film's one
 * roll): the hero moment, held. Then each part gets its own camera: straight
 * down onto the flight controller, across the stack for the ESC, sideways on the
 * receiver, close on the motor turning on its shaft, then high over the bare
 * frame with everything floating around it. It all goes back together and the
 * drone runs a motor test beside the parts list.
 */
export const SHOTS: ShotDef[] = [
  {id: 'open', explode: 0, fill: 1.08, yaw: 2.58, pitch: 0.62, fov: 24, shift: [0.02, -0.14], travel: 0, hold: 0.5},
  {id: 'apart', explode: 1, fill: 1.3, yaw: 0.98, pitch: 0.48, fov: 26, shift: [0.04, 0], roll: 0.06, drift: 0.12, travel: 1.4, hold: 0.4},
  {id: 'fc', beat: 'fc', explode: 1, focus: 'fc', frameKinds: ['fc'], fill: 0.6, yaw: 0.85, pitch: 1.05, fov: 15, shift: [0.3, 0], dim: 0.85, travel: 1, hold: 0.4},
  {id: 'esc', beat: 'esc', explode: 1, focus: 'esc', frameKinds: ['esc'], fill: 0.7, yaw: 0.45, pitch: 0.38, fov: 14, shift: [0.3, 0.1], dim: 0.85, travel: 0.8, hold: 0.4},
  {id: 'rx', beat: 'rx', explode: 1, focus: 'rx', frameKinds: ['rx'], fill: 0.52, yaw: 1.2, pitch: 0.45, fov: 16, shift: [0.22, 0], dim: 0.85, travel: 0.7, hold: 0.4},
  {id: 'motor', beat: 'motor', explode: 1, focus: 'motor', frameKinds: ['motor'], fill: 0.76, yaw: -0.15, pitch: 0.12, fov: 13, shift: [0.3, -0.06], dim: 0.85, travel: 1.1, hold: 0.4},
  {id: 'frame', beat: 'frame', explode: 1, focus: 'frame', frameKinds: ['top', 'middle', 'bottom', 'arm', 'cross', 'side'], fill: 0.95, yaw: 0.6, pitch: 0.75, fov: 22, shift: [0.24, -0.03], roll: 0.06, restFar: true, dim: 0.8, travel: 1, hold: 0.4},
  {id: 'built', explode: 0, fill: 1.15, yaw: 0.42, pitch: 0.32, fov: 24, shift: [0.37, -0.04], fit: true, travel: 1.4, hold: 0.5},
];

/** Framing keys a drone's studio.json may override per shot (never timing). */
const FRAMING = ['fill', 'yaw', 'pitch', 'fov', 'shift', 'roll', 'drift', 'dim'] as const;

/** The shot list with one drone's framing overrides applied. Timing stays shared,
 *  so the scroll mapping is the same for every drone. */
export function shotsFor(overrides: Record<string, Record<string, unknown>> = {}, shots: readonly ShotDef[] = SHOTS): ShotDef[] {
  return shots.map((shot) => {
    const o = overrides[shot.id];
    if (!o) return shot;
    const out: ShotDef = {...shot};
    for (const k of FRAMING) {
      const v = o[k];
      if (k === 'shift' ? Array.isArray(v) && v.length === 2 && v.every((x) => typeof x === 'number') : typeof v === 'number') {
        (out as Record<string, unknown>)[k] = v;
      }
    }
    return out;
  });
}

export type Segment = {index: number; start: number; travelEnd: number; end: number};

/** Scroll positions (0..1) where each shot's travel starts, arrives and its hold ends. */
export function timeline(shots: readonly ShotDef[]): Segment[] {
  const total = shots.reduce((s, x) => s + x.travel + x.hold, 0) || 1;
  let at = 0;
  return shots.map((shot, index) => {
    const start = at / total;
    at += shot.travel;
    const travelEnd = at / total;
    at += shot.hold;
    return {index, start, travelEnd, end: at / total};
  });
}

/** Cubic in-out: a camera move that leaves and lands softly. */
export const easeInOut = (x: number) => (x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2);
const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);

export type Playhead = {
  /** Shot being left. Equal to `to` during a hold. */
  from: number;
  to: number;
  /** Eased progress of the move, 0 to 1; 1 during a hold. */
  t: number;
  /** Raw progress of the move (for the crane arc). */
  raw: number;
  /** Shot whose hold is playing, else -1. */
  holding: number;
  /** Progress through the hold, 0 to 1 (for the slow push in a hold). */
  holdT: number;
};

/** Where the film is at scroll position p (0..1). */
export function playhead(segs: readonly Segment[], p: number): Playhead {
  const x = clamp01(p);
  for (const s of segs) {
    if (x < s.travelEnd && s.index > 0) {
      const raw = clamp01((x - s.start) / Math.max(1e-9, s.travelEnd - s.start));
      return {from: s.index - 1, to: s.index, t: easeInOut(raw), raw, holding: -1, holdT: 0};
    }
    if (x <= s.end) {
      const holdT = clamp01((x - s.travelEnd) / Math.max(1e-9, s.end - s.travelEnd));
      return {from: s.index, to: s.index, t: 1, raw: 1, holding: s.index, holdT};
    }
  }
  const last = segs[segs.length - 1];
  return {from: last.index, to: last.index, t: 1, raw: 1, holding: last.index, holdT: 1};
}

/**
 * How visible a shot's caption is at p: fades in over the first part of its
 * hold and out over the last, so text never sits over a camera move.
 */
export function captionAlpha(seg: Segment, p: number, fade = 0.28) {
  const len = seg.end - seg.travelEnd;
  if (len <= 0 || p < seg.travelEnd - len * 0.15 || p > seg.end) return 0;
  const u = (p - seg.travelEnd) / len;
  return clamp01(Math.min((u + 0.15) / fade, (1 - u) / fade));
}

/** The scroll position (0..1) where a shot's hold is centred: deep links land here. */
export function holdCentre(seg: Segment) {
  return (seg.travelEnd + seg.end) / 2;
}

/**
 * The dim of the rest of the drone, and whose parts are lit, at a playhead.
 * Between two shots that light different parts the dim fades out, the lit set
 * swaps at the dark point, and it fades back in: a crossfade, not a switch.
 */
export function focusAt(shots: readonly ShotDef[], ph: Playhead): {shot: number; amount: number} {
  const a = shots[ph.from];
  const b = shots[ph.to];
  if (ph.from === ph.to || (a.focus ?? '') === (b.focus ?? '')) {
    const amount = (a.dim ?? 0) + ((b.dim ?? 0) - (a.dim ?? 0)) * ph.t;
    return {shot: ph.to, amount: b.focus ? amount : a.focus ? amount : 0};
  }
  return ph.t < 0.5
    ? {shot: ph.from, amount: (a.dim ?? 0) * (1 - ph.t * 2)}
    : {shot: ph.to, amount: (b.dim ?? 0) * (ph.t * 2 - 1)};
}

/** Shortest-way angle interpolation. */
export function lerpAngle(a: number, b: number, t: number) {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

/** Product pages and short links use these names for the same places. */
const SHOT_ALIASES: Record<string, string> = {
  motors: 'motor',
  radio: 'rx',
  build: 'built',
  'build-guide': 'built',
  kit: 'built',
  parts: 'built',
};

/** Scroll fraction (0..1) of a shot's hold for a URL hash (/#fc, /#motors), or null. */
export function shotScroll(hash: string, shots: readonly ShotDef[] = SHOTS): number | null {
  const id = SHOT_ALIASES[hash] ?? hash;
  const i = shots.findIndex((s) => s.id === id);
  return i < 0 ? null : holdCentre(timeline(shots)[i]);
}
