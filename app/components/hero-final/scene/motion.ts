import {smoother} from './util';

/*
 * The two pieces of physics the film shows, as pure functions of time so the
 * scene, the insets and the tests agree.
 *
 * 6-step (trapezoidal) commutation, the scheme AM32 runs: at any moment one
 * phase is pulled to battery + by its high-side MOSFET, one to ground by its
 * low-side MOSFET, and the third floats (the ESC reads its back-EMF there to
 * time the next step). Six steps make one electrical turn; a 12N14P motor has
 * 7 pole pairs, so one mechanical turn of the bell takes 7 electrical turns.
 *
 * The gyro: a MEMS gyro measures rotation rate, not angle. Its proof mass is
 * driven back and forth along one axis; while the package rotates, the
 * Coriolis force pushes the moving mass sideways, in proportion to the rate.
 * At rest (any angle) the sideways deflection is zero.
 */

/** [high-side phase, low-side phase] per step; phases 0 = A, 1 = B, 2 = C. */
export const STEPS: ReadonlyArray<readonly [number, number]> = [
  [0, 1],
  [0, 2],
  [1, 2],
  [1, 0],
  [2, 0],
  [2, 1],
];

/** +1 pulled high, -1 pulled low, 0 floating. */
export function phaseState(step: number, phase: number): 1 | -1 | 0 {
  const [hi, lo] = STEPS[((step % 6) + 6) % 6];
  return phase === hi ? 1 : phase === lo ? -1 : 0;
}

/** Commutation rate (steps per second) at t seconds after the ESC stop settles. */
export const COMMUTATION = {
  /** Slow enough to follow each step: one electrical turn in about 3.5 s. */
  slow: 1.7,
  /** How long the steps stay readable before the motor spools up. */
  hold: 3.6,
  /** Spool-up: e-folding time of the rate, seconds. */
  rise: 0.42,
  /** Top rate for the film (illustrative, not a motor figure). */
  top: 220,
  /** When the motor eases back to the readable rate, and how fast (s). */
  downAt: 8.4,
  fall: 0.35,
  /** From here on the rate is the readable one for good. */
  settled: 10.8,
};
/** Readable steps, a spool-up to speed, a hold, then back to readable steps for as long as the stop lasts. */
export function commutationRate(t: number) {
  const C = COMMUTATION;
  if (t < 0) return 0;
  if (t < C.hold) return C.slow;
  if (t < C.downAt) return Math.min(C.top, C.slow * Math.exp((t - C.hold) / C.rise));
  return C.slow + (C.top - C.slow) * Math.exp(-(t - C.downAt) / C.fall);
}

/** Mechanical radians the bell turns per commutation step. */
export const bellPerStep = (polePairs: number) => (Math.PI * 2) / (6 * Math.max(1, polePairs));

/*
 * The gyro stop's manoeuvre: the quad rolls a few degrees and back, then
 * pitches, each move eased in and out (weighted, no wobble). Angles in
 * radians about the drone's roll (nose) and pitch (side) axes.
 */
const ROLL = {amp: 0.13, up: [0.5, 1.5], down: [2.5, 3.5]} as const;
const PITCH = {amp: -0.09, up: [1.1, 2.1], down: [3.0, 4.0]} as const;
export const MANOEUVRE_END = 4.2;

const dSmoother = (x: number) => (x <= 0 || x >= 1 ? 0 : 30 * x * x * (1 - x) * (1 - x));
function axis(def: {amp: number; up: readonly [number, number]; down: readonly [number, number]}, t: number) {
  const [a0, a1] = def.up;
  const [b0, b1] = def.down;
  const u = (t - a0) / (a1 - a0);
  const d = (t - b0) / (b1 - b0);
  const angle = def.amp * (smoother(u) - smoother(d));
  const rate = def.amp * (dSmoother(u) / (a1 - a0) - dSmoother(d) / (b1 - b0));
  return {angle, rate};
}

/** Attitude and body rates at t seconds after the gyro stop settles. */
export function manoeuvre(t: number, out: {roll: number; pitch: number; rollRate: number; pitchRate: number}) {
  const r = axis(ROLL, t);
  const p = axis(PITCH, t);
  out.roll = r.angle;
  out.pitch = p.angle;
  out.rollRate = r.rate;
  out.pitchRate = p.rate;
  return out;
}
/** The largest rate the manoeuvre reaches (to scale the inset's deflection). */
export const MAX_RATE = Math.max(Math.abs(ROLL.amp), Math.abs(PITCH.amp)) * 1.875;
