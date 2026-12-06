import type {BuildRole} from '~/lib/build-recommendations';

/*
 * The story as data: a list of stops, one wheel gesture each. A stop says how
 * the camera frames the drone, what the x-ray shows, which legs of the signal
 * path are live, what the scene does on arrival and which kit role it sells.
 * Framing is geometric (parts are named by kind, the distance is solved from
 * their bounds), so every drone shares this file; words and chips are per
 * drone (content.ts).
 */

/** Legs of the signal path, in signal order. */
export const LEGS = ['ant', 'rx', 'crsf', 'loop', 'dshot', 'drive', 'phase'] as const;
export type Leg = (typeof LEGS)[number];

/** Scene classes: parts that dissolve and light together. */
/** 'focus' is the motor the ESC stop follows: elsewhere it behaves as 'motor'; at the ESC stop it stays solid while the other three turn to glass. */
export type SceneClass = 'shell' | 'motor' | 'focus' | 'prop' | 'fc' | 'esc' | 'rx';

export type StopId = 'open' | 'link' | 'crsf' | 'gyro' | 'dshot' | 'phase' | 'thrust' | 'kit' | 'fly';

/** What the faint drawing behind the drone shows at a stop. */
export type Backdrop = {sheet?: 'rx' | 'fc-imu' | 'fc-mcu' | 'esc'; copper?: boolean};

/** A chip to name: by group on a board (on the ESC, the followed channel's), by ref, or by the manifest's path ref; text overrides the part number. */
export type ChipLabel = {board: 'rx' | 'fc' | 'esc'; group?: string; ref?: string; path?: 'antenna' | 'rxTx' | 'fcRx' | 'fcEsc'; text?: string; high?: boolean};

export type StopDef = {
  id: StopId;
  /** The motor whose channel the ESC stop follows (`motor:side`: behind the ESC, screen right). */
  focus?: string;
  /** Parts framed: `kind:<kind>`, `motor:side` (the followed motor); empty frames the drone. */
  frame: string[];
  /** Camera azimuth around the subject (rad; world +z is the nose) and elevation. */
  yaw: number;
  pitch: number;
  fov: number;
  /** Share of the viewport the framed parts fill. */
  fill: number;
  /** Subject centre on screen, in half viewports (x right, y up). */
  shift: [number, number];
  /** 1 solid, 0 x-ray glass. */
  solid: Record<'shell' | 'motor' | 'prop', number>;
  /** Classes at full brightness; the rest step back. Omitted: all lit. */
  lit?: SceneClass[];
  /** The flight controller lifts off the ESC so the stack can be seen into. */
  lift: number;
  /** Legs the pulse runs at this stop (earlier legs stay lit, later ones faint). */
  legs: Leg[];
  /** On arrival: the quad rolls and pitches for the gyro, the ESC commutates, the props spin. */
  action?: 'imu' | 'commutate' | 'spin';
  backdrop?: Backdrop;
  /** Chips named on screen at this stop (a small mono label beside the lit chip). */
  labels?: ChipLabel[];
  /** Kit role this stop offers to buy. */
  role?: BuildRole;
  /** Label on the signal rail. */
  rail?: string;
};

const GLASS = {shell: 0, motor: 0, prop: 0};
const SOLID = {shell: 1, motor: 1, prop: 1};

export const STOPS: StopDef[] = [
  {id: 'open', frame: [], yaw: 2.58, pitch: 0.66, fov: 24, fill: 1.1, shift: [0.02, 0.15], solid: SOLID, lift: 0, legs: []},
  {id: 'link', frame: ['kind:rx'], yaw: 2.3, pitch: 1.0, fov: 16, fill: 0.52, shift: [0.34, -0.02], solid: GLASS, lit: ['rx'], lift: 0, legs: ['ant', 'rx'], labels: [{board: 'rx', group: 'radio'}, {board: 'rx', group: 'mcu'}], backdrop: {sheet: 'rx'}, role: 'receiver', rail: 'Radio'},
  {id: 'crsf', frame: ['kind:rx', 'kind:fc'], yaw: -2.75, pitch: 0.85, fov: 18, fill: 0.78, shift: [0.34, -0.02], solid: GLASS, lit: ['rx', 'fc'], lift: 0, legs: ['crsf'], labels: [{board: 'rx', path: 'rxTx', text: 'RX TX pad'}, {board: 'fc', path: 'fcRx', text: 'FC UART RX'}], backdrop: {sheet: 'fc-mcu'}, rail: 'Receiver'},
  {id: 'gyro', frame: ['kind:fc'], yaw: 2.3, pitch: 1.02, fov: 16, fill: 0.42, shift: [0.34, 0], solid: GLASS, lit: ['fc'], lift: 0, legs: ['loop'], labels: [{board: 'fc', group: 'mcu'}, {board: 'fc', group: 'imu'}], action: 'imu', backdrop: {sheet: 'fc-imu', copper: true}, role: 'flight-controller', rail: 'FC'},
  {id: 'dshot', frame: ['kind:fc', 'kind:esc'], yaw: 2.05, pitch: 0.36, fov: 16, fill: 0.6, shift: [0.34, 0], solid: GLASS, lit: ['fc', 'esc'], lift: 1, legs: ['dshot'], labels: [{board: 'fc', group: 'mcu'}, {board: 'esc', group: 'mcu'}], backdrop: {sheet: 'esc'}, role: 'esc', rail: 'ESC'},
  {id: 'phase', frame: ['kind:esc', 'motor:side'], focus: 'motor:side', yaw: 1.85, pitch: 0.78, fov: 18, fill: 0.74, shift: [0.22, 0.14], solid: {shell: 0, motor: 0, prop: 0}, lit: ['esc', 'motor'], lift: 1.9, legs: ['drive', 'phase'], labels: [{board: 'esc', group: 'gate-driver'}, {board: 'esc', group: 'fet', high: true, text: 'High-side MOSFET'}], action: 'commutate', backdrop: {sheet: 'esc'}, role: 'motors', rail: 'Motor'},
  {id: 'thrust', frame: [], yaw: 1.25, pitch: 0.5, fov: 24, fill: 1.0, shift: [0.3, -0.04], solid: {shell: 0, motor: 1, prop: 1}, lift: 1, legs: ['loop', 'dshot', 'drive'], action: 'spin', role: 'props', rail: 'Prop'},
  {id: 'kit', frame: [], yaw: 0.42, pitch: 0.32, fov: 24, fill: 1.12, shift: [0.37, -0.04], solid: SOLID, lift: 0, legs: [], rail: 'Kit'},
  {id: 'fly', frame: [], yaw: 2.58, pitch: 0.66, fov: 24, fill: 0.62, shift: [0, -0.34], solid: SOLID, lift: 0, legs: [], rail: 'Fly'},
];

export const LAST = STOPS.length - 1;
export const stopIndex = (id: StopId) => STOPS.findIndex((s) => s.id === id);
export const RAIL = STOPS.map((s, i) => ({i, s})).filter(({s}) => s.rail);
/** Stops between the cover and the kit tell the signal story. */
export const isStory = (i: number) => i > 0 && i < stopIndex('kit');

/** Leg index of each leg (for the shader arrays). */
export const LEG_INDEX = Object.fromEntries(LEGS.map((l, i) => [l, i])) as Record<Leg, number>;

/** The first stop at which each leg runs: legs before the current stop stay lit, later ones wait faintly. */
export const LEG_STOP: Record<Leg, number> = (() => {
  const out = {} as Record<Leg, number>;
  for (const l of LEGS) out[l] = STOPS.findIndex((s) => s.legs.includes(l));
  return out;
})();
