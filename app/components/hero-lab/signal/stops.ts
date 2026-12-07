import type {BuildRole} from '~/lib/build-recommendations';

/*
 * "From stick to thrust" as data. The film is a list of stops; scroll moves
 * between them. Each stop says how the camera frames the drone, what the scene
 * shows (x-ray or solid, which board is lit, which leg of the signal path the
 * gold pulse runs) and which kit role it sells.
 *
 * Framing and scene state are shared by every drone (they are geometric: a
 * stop names the parts it frames, the camera distance is solved from their
 * bounds). The words are per drone, in `copy.ts`, because the parts differ.
 */

/** Legs of the signal path the scene can draw. */
export type TraceGroup = 'air' | 'ant' | 'crsf' | 'loop' | 'dshot' | 'phase';

/** Scene classes: parts that dissolve and light together. */
export type SceneClass = 'shell' | 'motor' | 'prop' | 'fc' | 'esc' | 'rx';

export type StopId = 'open' | 'xray' | 'link' | 'crsf' | 'gyro' | 'dshot' | 'phase' | 'thrust' | 'built';

export type StopDef = {
  id: StopId;
  /** Parts the camera frames: `kind:<kind>`, `group:<explode group>` or `anchor:ant` (the antenna tip); empty frames the whole drone. */
  frame: string[];
  /** Camera azimuth around the subject, radians (world +z is the nose). */
  yaw: number;
  /** Elevation above the subject's horizon, radians. */
  pitch: number;
  /** Vertical field of view, degrees. */
  fov: number;
  /** Share of the viewport the framed parts fill. */
  fill: number;
  /** Subject centre on screen, in half viewports (x right, y up). */
  shift: [number, number];
  /** 1 solid, 0 x-ray (a sweep from the nose back turns carbon to glass). */
  solid: Record<'shell' | 'motor' | 'prop', number>;
  /** Classes at full brightness; the others step back. Omitted: all lit. */
  lit?: SceneClass[];
  /** Glass edge brightness, 1 by default (the wide x-ray view needs more to keep the drone's shape). */
  glass?: number;
  /** The flight controller lifts off the ESC so the stack can be seen into. */
  lift: number;
  /** 'map' draws the whole path faintly; a list runs the pulse on those legs. */
  traces: 'none' | 'map' | TraceGroup[];
  /** Arrival business: the motors turn over, or the props spin up. */
  action?: 'turn' | 'spin';
  /** Kit role this stop offers to buy. */
  role?: BuildRole;
  /** Label on the signal rail (stops with a label are on it). */
  rail?: string;
};

const SHELL_GLASS = {shell: 0, motor: 0, prop: 0};

export const STOPS: StopDef[] = [
  {id: 'open', frame: [], yaw: 2.58, pitch: 0.66, fov: 24, fill: 1.1, shift: [0.02, 0.15], solid: {shell: 1, motor: 1, prop: 1}, lift: 0, traces: 'none'},
  {id: 'xray', frame: ['group:frame'], yaw: 2.2, pitch: 0.72, fov: 24, fill: 1.35, shift: [0.32, -0.02], solid: SHELL_GLASS, glass: 5, lit: ['fc', 'esc', 'rx'], lift: 0, traces: 'map'},
  {id: 'link', frame: ['kind:rx'], yaw: 2.3, pitch: 1.0, fov: 16, fill: 0.34, shift: [0.32, -0.02], solid: SHELL_GLASS, lit: ['rx'], lift: 0, traces: ['air', 'ant'], role: 'receiver', rail: 'Radio'},
  {id: 'crsf', frame: ['kind:rx', 'kind:fc'], yaw: -2.75, pitch: 0.85, fov: 18, fill: 0.78, shift: [0.32, -0.02], solid: SHELL_GLASS, lit: ['rx', 'fc'], lift: 0, traces: ['crsf'], rail: 'Receiver'},
  {id: 'gyro', frame: ['kind:fc'], yaw: 2.3, pitch: 1.02, fov: 16, fill: 0.4, shift: [0.32, 0], solid: SHELL_GLASS, lit: ['fc'], lift: 0, traces: ['loop'], role: 'flight-controller', rail: 'Flight controller'},
  {id: 'dshot', frame: ['kind:fc', 'kind:esc'], yaw: 2.05, pitch: 0.36, fov: 16, fill: 0.6, shift: [0.32, 0], solid: SHELL_GLASS, lit: ['fc', 'esc'], lift: 1, traces: ['dshot'], role: 'esc', rail: 'ESC'},
  {id: 'phase', frame: [], yaw: 1.7, pitch: 0.95, fov: 22, fill: 0.92, shift: [0.3, -0.02], solid: {shell: 0, motor: 1, prop: 0}, lit: ['esc', 'motor'], lift: 1, traces: ['phase'], action: 'turn', role: 'motors', rail: 'Motor'},
  {id: 'thrust', frame: [], yaw: 1.25, pitch: 0.5, fov: 24, fill: 1.0, shift: [0.3, -0.04], solid: {shell: 0, motor: 1, prop: 1}, lift: 1, traces: ['loop'], action: 'spin', role: 'props', rail: 'Prop'},
  {id: 'built', frame: [], yaw: 0.42, pitch: 0.32, fov: 24, fill: 1.12, shift: [0.37, -0.04], solid: {shell: 1, motor: 1, prop: 1}, lift: 0, traces: 'none'},
];

export const RAIL = STOPS.map((s, i) => ({i, s})).filter(({s}) => s.rail);

/** For a stop with a list of legs: every leg run by an earlier stop in the sequence. */
export function pastTraces(index: number): Set<TraceGroup> {
  const out = new Set<TraceGroup>();
  const here = STOPS[index]?.traces;
  if (!Array.isArray(here)) return out;
  for (let i = 0; i < index; i++) {
    const t = STOPS[i].traces;
    if (Array.isArray(t)) for (const g of t) out.add(g);
  }
  for (const g of here) out.delete(g);
  return out;
}
