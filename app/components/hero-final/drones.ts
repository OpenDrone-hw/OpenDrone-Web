import type {BoardRole, BuildId} from './data/chips';
import type {StopDef, StopId} from './story';

/*
 * One manifest per drone: everything the hero needs that is not solved from
 * the loaded model or read from data/. The scene, the page and the column have
 * no drone-specific branches; a new drone is a new entry here (plus its
 * models in public/models/<id>/, its chips from data/gen/run.sh and its copy
 * in data/copy.ts). See docs/drone-hero.md.
 */

export type DroneManifest = {
  /** Model folder under public/models and the build id in data/ (CHIPS, BOARDS, COPY). */
  id: BuildId;
  /** HERO_AIRFRAMES key and content/builds.json size: picks the kit to sell. */
  size: string;
  /** Craft name on the simulator's OSD. */
  craft: string;
  /**
   * Boards in the signal path: the explode unit kind that carries each role
   * (an all-in-one board maps fc and esc to the same kind), the folder under
   * public/boards and public/schematics, and the product name for the ESC inset.
   */
  boards: Record<BoardRole, {unit: string; art: string; name: string}>;
  /** Schematic sheets drawn behind the stops (folder/sheet under public/schematics). */
  sheets: Record<'rx' | 'fc-imu' | 'fc-mcu' | 'esc', string>;
  /**
   * The refs the pulse passes that are not found by chip group: the
   * receiver's antenna connector and CRSF TX pad, the FC's UART RX pad and
   * ESC connector, and the FC's four motor signal pads in channel order.
   */
  path: {antenna: string; rxTx: string; fcRx: string; fcEsc: string; motorPads: [string, string, string, string]};
  /** Pole pairs for turning the bell in step with the commutation, and where the number comes from. */
  motor: {polePairs: number; source: string};
  /** Extra prop clocking (rad) so no blade crosses the cover's buy row. */
  propClock?: number;
  /** Per-stop framing changes, only where the shared framing does not suit this drone's shape. */
  framing?: Partial<Record<StopId, Partial<Pick<StopDef, 'frame' | 'yaw' | 'pitch' | 'fov' | 'fill' | 'shift' | 'lift'>>>>;
  /** Height of the cover still at 900 px wide (public/hero-final/<id>-open.webp). */
  coverStillH: number;
};

export const DRONES: DroneManifest[] = [
  {
    id: 'od5',
    size: '5',
    craft: 'OPENDRONE 5"',
    boards: {
      rx: {unit: 'rx', art: 'openrx-mono', name: 'OpenRX Mono'},
      fc: {unit: 'fc', art: 'openfc-lite', name: 'OpenFC Lite 30x30'},
      esc: {unit: 'esc', art: 'openesc-30x30', name: 'OpenESC 30x30'},
    },
    sheets: {rx: 'openrx-mono/esp32-c3 + lr1121 mono', 'fc-imu': 'openfc-lite/imu', 'fc-mcu': 'openfc-lite/rp2350a', esc: 'openesc-30x30/esc1'},
    path: {antenna: 'J1', rxTx: 'TP2', fcRx: 'J44.1', fcEsc: 'P1', motorPads: ['J35.1', 'J37.1', 'J39.1', 'J41.1']},
    // The 2306's winding is not published (content/products/openmotor.json,
    // variant 2306: Configuration null). The bell turns as a 14-pole motor
    // would; no copy states a pole count for it.
    motor: {polePairs: 7, source: 'assumed, not published for the 2306'},
    coverStillH: 547,
  },
  {
    id: 'od3',
    size: '3',
    craft: 'OPENDRONE 3"',
    boards: {
      rx: {unit: 'rx', art: 'openrx-lite-ufl', name: 'OpenRX Lite UFL'},
      fc: {unit: 'fc', art: 'openfc-lite-mini', name: 'OpenFC Lite Mini 20x20'},
      esc: {unit: 'esc', art: 'openesc-20x20', name: 'OpenESC 20x20'},
    },
    sheets: {rx: 'openrx-lite-ufl/esp32-c3 + sx1281 core (ufl)', 'fc-imu': 'openfc-lite-mini/imu', 'fc-mcu': 'openfc-lite-mini/rp2350a', esc: 'openesc/esc1'},
    path: {antenna: 'J1', rxTx: 'TP2', fcRx: 'J44.1', fcEsc: 'P1', motorPads: ['J35.1', 'J37.1', 'J39.1', 'J41.1']},
    motor: {polePairs: 7, source: 'content/products/openmotor.json, 1604: Configuration 12N14P'},
    propClock: 1.15,
    // The 20x20 ESC is small next to its motor: frame a step closer so its MOSFETs read.
    // The 3" antenna stands tall: the radio stop frames it with the receiver, seen
    // from above so the wire runs short and its tip sits below the nav. Its motor
    // sits high: a smaller ESC frame.
    framing: {link: {frame: ['kind:rx', 'kind:rxant'], pitch: 1.42, fill: 0.78, shift: [0.32, 0.12]}, phase: {fill: 0.74, shift: [0.22, 0.02]}, kit: {fill: 1.0}},
    coverStillH: 687,
  },
];

export const DEFAULT_DRONE = DRONES[0];
export const droneById = (id: string | undefined | null) => DRONES.find((d) => d.id === id);
export const droneBySize = (size: string | undefined | null) => DRONES.find((d) => d.size === size);
/** The manifest for a model id, the first drone when unknown. */
export const manifest = (id: string) => droneById(id) ?? DEFAULT_DRONE;

/** A stop with this drone's framing changes applied. */
export function stopFor(m: DroneManifest, s: StopDef): StopDef {
  const f = m.framing?.[s.id];
  return f ? {...s, ...f} : s;
}
