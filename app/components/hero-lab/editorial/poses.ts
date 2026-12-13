/*
 * The five rows of the parts index and how each part is photographed. Shared by
 * the page, the live turntable and the still renderer, so a baked still and the
 * 3D that replaces it start from the same pose. Data for a new drone comes from
 * its own assets (public/models/od<size>/); these poses are per part, not per
 * drone, and are framed from geometry, so they hold for every size.
 */

export type PartKey = 'fc' | 'esc' | 'rx' | 'motor' | 'frame';
export type Subject = 'cover' | PartKey;

export type Pose = {
  /** explode.json group the part lives in. */
  group: string;
  /** Only these unit kinds of the group (the board, not its grommets). */
  kinds?: string[];
  yaw: number;
  pitch: number;
  fov: number;
  fill: number;
};

export const POSES: Record<PartKey, Pose> = {
  fc: {group: 'fc', kinds: ['fc'], yaw: 0.85, pitch: 0.95, fov: 18, fill: 0.9},
  esc: {group: 'esc', kinds: ['esc'], yaw: 0.6, pitch: 0.8, fov: 18, fill: 0.9},
  rx: {group: 'rx', kinds: ['rx'], yaw: 1.1, pitch: 0.85, fov: 18, fill: 0.86},
  motor: {group: 'motor', kinds: ['motor', 'propnut'], yaw: 0.7, pitch: 0.38, fov: 18, fill: 0.72},
  frame: {group: 'frame', yaw: 0.95, pitch: 0.55, fov: 22, fill: 0.98},
};

/** The brand cover: the drone seen from high at the front corner. */
export const COVER_POSE = {yaw: 2.58, pitch: 0.62, fov: 24, fill: 0.84};

/** Still sizes in pixels (width x height). */
export const STILL_SIZE: Record<Subject, [number, number]> = {
  cover: [2400, 1600],
  fc: [1200, 1200],
  esc: [1200, 1200],
  rx: [1200, 1200],
  motor: [1200, 1200],
  frame: [1200, 1200],
};

export const ROWS: Array<{key: PartKey; no: string; label: string; role: string}> = [
  {key: 'fc', no: '01', label: 'Flight controller', role: 'flight-controller'},
  {key: 'esc', no: '02', label: 'ESC', role: 'esc'},
  {key: 'rx', no: '03', label: 'Receiver', role: 'receiver'},
  {key: 'motor', no: '04', label: 'Motors', role: 'motors'},
  {key: 'frame', no: '05', label: 'Frame', role: 'frame'},
];

/** Turntable angles a part is framed over, so a full turn never clips; the
 *  baked still uses the same framing, so the 3D lands exactly on it. */
export const SPINS = Array.from({length: 12}, (_, i) => (i / 12) * Math.PI * 2);
