/*
 * Sim tuning per build. These numbers make the sim feel like a 5" or a 3"
 * freestyle quad; they are tuning, NOT product specifications, and must never
 * be quoted as such (no thrust, weight or speed claim comes from here).
 *
 * The only facts: the cell count per build (content/builds.json: the
 * OPENMOTOR-2306 is the 6S motor, the OPENMOTOR-1604-4S the 4S one) and the
 * full LiPo cell voltage (4.20 V, chemistry, not a claim).
 */

export type BuildId = 'od5' | 'od3';

export type Rates = {
  /** Betaflight "RC rate", 1.00 = 100 in the configurator. */
  rcRate: number;
  /** Betaflight "super rate", 0.70 = 70. */
  superRate: number;
  /** Betaflight "RC expo", 0..1. */
  expo: number;
};

export type SimTuning = {
  /** Model folder under public/models. */
  folder: string;
  label: string;
  /** Fact: series cells of the build's pack. */
  cells: number;
  /** Sim tuning from here down. */
  thrustToWeight: number;
  /** Thrust = TWR * g * throttle^curve: puts hover near a quarter stick. */
  thrustCurve: number;
  /** Motor idle (dshot idle), share of full throttle. */
  idle: number;
  /** Axial airspeed (m/s) at which the props stop producing thrust. */
  propPitchSpeed: number;
  /** Motor spool time constant, seconds. */
  motorTau: number;
  /** Body-rate response time constant (PID plus motors), seconds. */
  rateTau: number;
  /** Linear drag per axis in body space [right, up, back], 1/s. */
  dragLin: [number, number, number];
  /** Quadratic drag per axis in body space, 1/m. */
  dragQuad: [number, number, number];
  /** Prop wash shake when sinking into the props' own downwash, 0 off to 1. */
  propWash: number;
  /** Collision sphere radius, metres. */
  radius: number;
  /** Camera uptilt, degrees. */
  uptiltDeg: number;
  /** Horizontal field of view of the FPV camera, degrees. */
  hfovDeg: number;
  /** Rates per axis: roll, pitch, yaw. */
  rates: [Rates, Rates, Rates];
  /** Angle mode tilt limit, degrees. */
  angleLimitDeg: number;
};

const BF_DEFAULT: Rates = {rcRate: 1.0, superRate: 0.7, expo: 0};

export const SIM_TUNING: Record<BuildId, SimTuning> = {
  od5: {
    folder: 'od5',
    label: '5"',
    cells: 6,
    thrustToWeight: 9,
    thrustCurve: 1.6,
    idle: 0.045,
    propPitchSpeed: 72,
    motorTau: 0.035,
    rateTau: 0.03,
    dragLin: [0.05, 0.1, 0.04],
    dragQuad: [0.016, 0.026, 0.013],
    propWash: 1,
    radius: 0.13,
    uptiltDeg: 25,
    hfovDeg: 118,
    rates: [BF_DEFAULT, BF_DEFAULT, BF_DEFAULT],
    angleLimitDeg: 55,
  },
  od3: {
    folder: 'od3',
    label: '3"',
    cells: 4,
    thrustToWeight: 8,
    thrustCurve: 1.6,
    idle: 0.05,
    propPitchSpeed: 60,
    motorTau: 0.025,
    rateTau: 0.025,
    dragLin: [0.07, 0.12, 0.06],
    dragQuad: [0.022, 0.034, 0.018],
    propWash: 1.2,
    radius: 0.09,
    uptiltDeg: 20,
    hfovDeg: 118,
    rates: [BF_DEFAULT, BF_DEFAULT, BF_DEFAULT],
    angleLimitDeg: 55,
  },
};

export const FULL_CELL_V = 4.2;

export const tuningFor = (id: string): SimTuning => SIM_TUNING[id as BuildId] ?? SIM_TUNING.od5;

/** Betaflight's "Betaflight" rate type: stick -1..1 to deg/s. */
export function bfRate(cmd: number, r: Rates): number {
  const a = Math.abs(cmd);
  let c = cmd;
  if (r.expo) c = cmd * a * a * a * r.expo + cmd * (1 - r.expo);
  let rc = r.rcRate;
  if (rc > 2) rc += 14.54 * (rc - 2);
  let rate = 200 * rc * c;
  if (r.superRate) rate *= 1 / Math.min(1, Math.max(0.01, 1 - a * r.superRate));
  return rate;
}

/** Throttle stick (0..1) to motor command, with the idle floor (air mode keeps it spinning). */
export const motorCommand = (t: SimTuning, throttle: number) => t.idle + (1 - t.idle) * throttle;

/** Throttle stick (0..1) that holds a hover with level props. */
export const hoverThrottle = (t: SimTuning) => (Math.pow(1 / t.thrustToWeight, 1 / t.thrustCurve) - t.idle) / (1 - t.idle);
