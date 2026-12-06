import type {StopId} from './stops';

/*
 * The words of each stop, per drone. Every fact here is from the hardware
 * repositories (README spec tables and AGENTS.md architecture notes) or from
 * public/models/<drone>/studio.json. No latency, range or thrust figures: the
 * repositories state none.
 *
 * A new drone adds one entry, keyed by its model folder. A drone without an
 * entry falls back to the generic words, which name no part numbers.
 */

export type StopCopy = {
  /** Small mono line over the headline. */
  eyebrow: string;
  headline: string;
  /** One honest sentence: what this step does. */
  line: string;
  /** Mono chips: the real parts doing it. */
  chips?: string[];
  /** A plain caveat under the chips. */
  note?: string;
  /** Static layout: the board render folder under public/boards. */
  board?: string;
};

export type DroneCopy = Partial<Record<StopId, StopCopy>>;

const GENERIC: DroneCopy = {
  xray: {
    eyebrow: 'Inside',
    headline: 'One stick input, six stops to thrust.',
    line: 'Under the carbon sit three open boards and four motors. Follow one command from your radio to the props.',
    chips: ['ExpressLRS', 'Betaflight', 'AM32'],
  },
  link: {
    eyebrow: '01 · Radio link',
    headline: 'Your sticks, over the air.',
    line: 'Your radio sends its stick positions over ExpressLRS, and the receiver picks them up through its antenna.',
    note: 'The radio transmitter is not sold here.',
  },
  crsf: {
    eyebrow: '02 · Receiver to flight controller',
    headline: 'Decoded, then one wire.',
    line: 'The receiver passes your channels to the flight controller over a serial wire as CRSF, and sends telemetry back.',
    chips: ['ExpressLRS', 'CRSF'],
  },
  gyro: {
    eyebrow: '03 · Flight controller',
    headline: 'Betaflight closes the loop.',
    line: 'A gyro measures how the quad is really rotating; Betaflight compares that with your sticks and works out what each motor must do, over and over.',
  },
  dshot: {
    eyebrow: '04 · Motor commands',
    headline: 'Four motors, four brains.',
    line: 'The flight controller sends a digital DShot command to each of four motor controllers running AM32.',
  },
  phase: {
    eyebrow: '05 · Power',
    headline: 'Three wires, switched in turn.',
    line: 'Each controller switches battery current through its motor’s three wires in sequence; the turning magnetic field pulls the bell around.',
    note: 'OpenMotor is an OEM motor, not an open design.',
  },
  thrust: {
    eyebrow: '06 · Thrust',
    headline: 'And the props bite air.',
    line: 'Four props at four speeds lift, tilt and turn the quad. The gyro sees the result, and the loop starts again.',
  },
};

const OD5: DroneCopy = {
  link: {
    eyebrow: '01 · Radio link · OpenRX Mono',
    headline: 'Your sticks, over the air.',
    line: 'Your radio sends its stick positions over ExpressLRS; one LR1121 on the receiver hears 2.4 GHz and sub-GHz, both bands through one U.FL connector.',
    chips: ['LR1121', '2.4 GHz + sub-GHz', 'U.FL', '10 x 17.3 mm'],
    note: 'The radio transmitter is not sold here.',
    board: 'openrx-mono',
  },
  crsf: {
    eyebrow: '02 · Receiver to flight controller',
    headline: 'Decoded, then one wire.',
    line: 'An ESP32-C3 running ExpressLRS turns each packet into CRSF and passes your channels to the flight controller over a serial wire; telemetry goes back the other way.',
    chips: ['ESP32-C3', 'ExpressLRS', 'CRSF'],
    board: 'openrx-mono',
  },
  gyro: {
    eyebrow: '03 · Flight controller · OpenFC Lite',
    headline: 'Betaflight closes the loop.',
    line: 'A BMI270 gyro on its own 1.8 V supply measures how the quad is really rotating; Betaflight on the RP2354B compares that with your sticks and works out what each motor must do, over and over.',
    chips: ['RP2354B', 'BMI270', 'Betaflight', 'microSD blackbox'],
    board: 'openfc-lite',
  },
  dshot: {
    eyebrow: '04 · Motor commands · OpenESC',
    headline: 'Four motors, four brains.',
    line: 'The flight controller sends a digital DShot command to four AT32F421 controllers, one per motor, each running AM32; bidirectional DShot reports each motor’s speed back for Betaflight’s filters.',
    chips: ['4 x AT32F421', 'AM32', 'Bidirectional DShot'],
    board: 'openesc-30x30',
  },
  phase: {
    eyebrow: '05 · Power · OpenESC to OpenMotor',
    headline: 'Three wires, switched in turn.',
    line: 'Each controller drives a gate driver and six MOSFETs that switch battery current through the motor’s three wires in sequence; the turning field pulls the 2306 bell around.',
    chips: ['6 MOSFETs per motor', '60 A per motor', '2-8S', '2306 · 1950KV'],
    note: 'OpenMotor is an OEM motor, not an open design.',
  },
  thrust: {
    eyebrow: '06 · Thrust · 5 inch props',
    headline: 'And the props bite air.',
    line: 'Four props at four speeds lift, tilt and turn the quad. The gyro sees the result, and the loop starts again.',
    chips: ['5 inch', 'Tri-blade'],
  },
};

const OD3: DroneCopy = {
  link: {
    eyebrow: '01 · Radio link · OpenRX Lite UFL',
    headline: 'Your sticks, over the air.',
    line: 'Your radio sends its stick positions over ExpressLRS; an SX1281 on the receiver listens on 2.4 GHz through a U.FL antenna.',
    chips: ['SX1281', '2.4 GHz', 'U.FL', '10 x 11.5 mm'],
    note: 'The radio transmitter is not sold here.',
    board: 'openrx-lite-ufl',
  },
  crsf: {
    eyebrow: '02 · Receiver to flight controller',
    headline: 'Decoded, then one wire.',
    line: 'An ESP32-C3 running ExpressLRS turns each packet into CRSF and passes your channels to the flight controller over a serial wire; telemetry goes back the other way.',
    chips: ['ESP32-C3', 'ExpressLRS', 'CRSF'],
    board: 'openrx-lite-ufl',
  },
  gyro: {
    eyebrow: '03 · Flight controller · OpenFC Lite 20x20',
    headline: 'Betaflight closes the loop.',
    line: 'A BMI270 gyro on its own 1.8 V supply measures how the quad is really rotating; Betaflight on the RP2354A compares that with your sticks and works out what each motor must do, over and over.',
    chips: ['RP2354A', 'BMI270', 'Betaflight', 'microSD blackbox'],
    board: 'openfc-lite-mini',
  },
  dshot: {
    eyebrow: '04 · Motor commands · OpenESC 20x20',
    headline: 'Four motors, four brains.',
    line: 'The flight controller sends a digital DShot command to four AT32F421 controllers, one per motor, each running AM32; bidirectional DShot reports each motor’s speed back for Betaflight’s filters.',
    chips: ['4 x AT32F421', 'AM32', 'Bidirectional DShot'],
    board: 'openesc-20x20',
  },
  phase: {
    eyebrow: '05 · Power · OpenESC to OpenMotor',
    headline: 'Three wires, switched in turn.',
    line: 'Each controller drives a gate driver and six MOSFETs that switch battery current through the motor’s three wires in sequence; the turning field pulls the 1604 bell around.',
    chips: ['6 MOSFETs per motor', '40 A per motor', '2-6S', '1604 · 2850KV'],
    note: 'OpenMotor is an OEM motor, not an open design.',
  },
  thrust: {
    eyebrow: '06 · Thrust · 3 inch props',
    headline: 'And the props bite air.',
    line: 'Four props at four speeds lift, tilt and turn the quad. The gyro sees the result, and the loop starts again.',
    chips: ['3 inch', 'Tri-blade'],
  },
};

const BY_MODEL: Record<string, DroneCopy> = {od5: OD5, od3: OD3};

export function copyFor(model: string, id: StopId): StopCopy | undefined {
  return BY_MODEL[model]?.[id] ?? GENERIC[id];
}
