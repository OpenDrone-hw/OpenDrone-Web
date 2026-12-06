import type {StopId} from './story';

/*
 * Per-drone content the film reads: the three boards in the signal path, the
 * chips on them (board millimetres from the KiCad origin) and the words of
 * each stop. Everything goes through this file so the scene and the page
 * never care where a fact came from.
 *
 * Chips: read from the board exports in public/boards/<art>/components.json
 * (KiCad footprint positions, the same source the facts in data/ cite), picked
 * by part number. ESC chips are grouped per motor channel by distance: each
 * gate driver takes the nearest MCU and the six nearest MOSFETs.
 */

export type BoardKey = 'rx' | 'fc' | 'esc';
export type ChipRole = 'radio' | 'rx-mcu' | 'fc-mcu' | 'imu' | 'esc-mcu' | 'driver' | 'fet' | 'pad' | 'conn';

export type Chip = {
  ref: string;
  part: string;
  role: ChipRole;
  xMm: number;
  yMm: number;
  wMm: number;
  hMm: number;
  side: 'F' | 'B';
  /** ESC: motor channel 0..3. */
  ch?: number;
  /** ESC: phase 0..2 (A, B, C) of a MOSFET or phase pad. */
  phase?: number;
  /** ESC: high-side MOSFET. */
  high?: boolean;
  source: string;
};

export type BoardInfo = {
  key: BoardKey;
  /** Folder under public/boards and public/schematics. */
  art: string;
  /** KiCad viewBox of the board export: x, y, w, h in mm. */
  viewBox: [number, number, number, number];
  chips: Chip[];
};

export type DroneBoards = {model: string; boards: Record<BoardKey, BoardInfo>; polePairs: number};

/** Boards and their schematic sheets per drone (model folder). */
export const DRONES: Record<string, {art: Record<BoardKey, string>; sheets: Record<'rx' | 'fc-imu' | 'fc-mcu' | 'esc', string>; polePairs: number}> = {
  od5: {
    art: {rx: 'openrx-mono', fc: 'openfc-lite', esc: 'openesc-30x30'},
    sheets: {rx: 'openrx-mono/esp32-c3 + lr1121 mono', 'fc-imu': 'openfc-lite/imu', 'fc-mcu': 'openfc-lite/rp2350a', esc: 'openesc-30x30/esc1'},
    // The 2306's winding is not published (content/products/openmotor.json,
    // variant 2306: Configuration null): the film turns the bell as a 14-pole
    // motor would and the copy states no pole count.
    polePairs: 7,
  },
  od3: {
    art: {rx: 'openrx-lite-ufl', fc: 'openfc-lite-mini', esc: 'openesc-20x20'},
    sheets: {rx: 'openrx-lite-ufl/esp32-c3 + sx1281 core (ufl)', 'fc-imu': 'openfc-lite-mini/imu', 'fc-mcu': 'openfc-lite-mini/rp2350a', esc: 'openesc/esc1'},
    // content/products/openmotor.json, 1604: "Configuration 12N14P" (14 magnets, 7 pole pairs).
    polePairs: 7,
  },
};
export const droneOf = (model: string) => DRONES[model] ?? DRONES.od5;

type Raw = {ref: string; value: string; layer?: string; x: number; y: number; bbox: {w: number; h: number}};

const ROLE_BY_PART: Array<[RegExp, ChipRole, BoardKey]> = [
  [/^(LR1121|SX128)/i, 'radio', 'rx'],
  [/^ESP32/i, 'rx-mcu', 'rx'],
  [/^RP235/i, 'fc-mcu', 'fc'],
  [/^BMI270/i, 'imu', 'fc'],
  [/^AT32F421/i, 'esc-mcu', 'esc'],
  [/^NSG2065/i, 'driver', 'esc'],
];

function pick(key: BoardKey, art: string, list: Raw[]): Chip[] {
  const source = `public/boards/${art}/components.json`;
  const chip = (c: Raw, role: ChipRole): Chip => ({
    ref: c.ref,
    part: c.value.replace(/_C\d+$/, ''),
    role,
    xMm: c.x,
    yMm: c.y,
    wMm: c.bbox.w,
    hMm: c.bbox.h,
    side: c.layer === 'B' ? 'B' : 'F',
    source,
  });
  const out: Chip[] = [];
  for (const c of list) {
    const hit = ROLE_BY_PART.find(([re, , b]) => b === key && re.test(c.value));
    if (hit) out.push(chip(c, hit[1]));
  }
  if (key === 'fc') {
    // The ESC connector (JST SH 8-pin) carries the four DShot lines.
    const p = list.find((c) => /^SM08B/i.test(c.value));
    if (p) out.push(chip(p, 'conn'));
  }
  if (key === 'esc') {
    const p = list.find((c) => /^SM08B/i.test(c.value));
    if (p) out.push(chip(p, 'conn'));
    const fets = list.filter((c) => /^Q\d+$/.test(c.ref)).map((c) => chip(c, 'fet'));
    const drivers = out.filter((c) => c.role === 'driver');
    const mcus = out.filter((c) => c.role === 'esc-mcu');
    const d2 = (a: Chip, b: {xMm: number; yMm: number}) => (a.xMm - b.xMm) ** 2 + (a.yMm - b.yMm) ** 2;
    // Channel order: by angle round the board centre, so channel k's chips sit together.
    drivers.forEach((d, k) => (d.ch = k));
    const freeMcu = new Set(mcus);
    for (const d of drivers) {
      let best: Chip | null = null;
      for (const m of freeMcu) if (!best || d2(m, d) < d2(best, d)) best = m;
      if (best) {
        best.ch = d.ch;
        freeMcu.delete(best);
      }
    }
    // Six MOSFETs per driver: greedy on distance with a capacity of six.
    const pairs: Array<[number, Chip, Chip]> = [];
    for (const f of fets) for (const d of drivers) pairs.push([d2(f, d), f, d]);
    pairs.sort((a, b) => a[0] - b[0]);
    const load = new Map<Chip, number>();
    for (const [, f, d] of pairs) {
      if (f.ch !== undefined || (load.get(d) ?? 0) >= 6) continue;
      f.ch = d.ch;
      load.set(d, (load.get(d) ?? 0) + 1);
    }
    // Within a channel: three phase legs (MOSFETs paired by place, stacked
    // or side by side), ordered along the channel's longest spread; the front
    // MOSFET of a pair is drawn as the high side.
    for (const d of drivers) {
      const mine = fets.filter((f) => f.ch === d.ch);
      const legs: Chip[][] = [];
      for (const f of [...mine].sort((a, b) => (a.side === b.side ? 0 : a.side === 'F' ? -1 : 1))) {
        const near = legs.find((l) => l.length < 2 && d2(l[0], f) < 9 && l[0].side !== f.side);
        if (near) near.push(f);
        else legs.push([f]);
      }
      // Leftover singles pair up by distance.
      const singles = legs.filter((l) => l.length === 1);
      while (singles.length >= 2) {
        const a = singles.shift()!;
        let bi = 0;
        singles.forEach((s, i) => d2(s[0], a[0]) < d2(singles[bi][0], a[0]) && (bi = i));
        a.push(singles.splice(bi, 1)[0][0]);
      }
      const full = legs.filter((l) => l.length === 2).slice(0, 3);
      const xs = full.map((l) => (l[0].xMm + l[1].xMm) / 2);
      const ys = full.map((l) => (l[0].yMm + l[1].yMm) / 2);
      const alongX = Math.max(...xs) - Math.min(...xs) > Math.max(...ys) - Math.min(...ys);
      full
        .map((l, i) => ({l, k: alongX ? xs[i] : ys[i]}))
        .sort((a, b) => a.k - b.k)
        .forEach(({l}, phase) => {
          const [a, b] = l[0].side === l[1].side ? [l[0], l[1]] : l[0].side === 'F' ? [l[0], l[1]] : [l[1], l[0]];
          a.phase = b.phase = phase;
          a.high = true;
          b.high = false;
        });
    }
    out.push(...fets.filter((f) => f.ch !== undefined));
    // Phase pads: the motor pads of the board outline (ESCn MotorA/B/C).
    for (const c of list) {
      const m = /ESC(\d)_Motor([ABC])_1$/.exec(c.ref);
      if (!m) continue;
      const pad = chip(c, 'pad');
      pad.phase = 'ABC'.indexOf(m[2]);
      pad.part = `ESC${m[1]} motor ${m[2]}`;
      out.push(pad);
    }
    // A pad set belongs to the channel whose driver is nearest its middle pad.
    const padsByEsc = new Map<string, Chip[]>();
    for (const p of out.filter((c) => c.role === 'pad')) {
      const k = p.part.split(' ')[0];
      padsByEsc.set(k, [...(padsByEsc.get(k) ?? []), p]);
    }
    const freeDrv = new Set(drivers);
    for (const pads of padsByEsc.values()) {
      const mx = pads.reduce((s, p) => s + p.xMm, 0) / pads.length;
      const my = pads.reduce((s, p) => s + p.yMm, 0) / pads.length;
      let best: Chip | null = null;
      for (const d of freeDrv) if (!best || d2(d, {xMm: mx, yMm: my}) < d2(best, {xMm: mx, yMm: my})) best = d;
      if (!best) continue;
      freeDrv.delete(best);
      for (const p of pads) p.ch = best.ch;
    }
  }
  return out;
}

const boardCache = new Map<string, Promise<DroneBoards>>();
/** The boards of one drone with their chips; cached for the page's life. */
export function loadBoards(model: string): Promise<DroneBoards> {
  let p = boardCache.get(model);
  if (p) return p;
  const d = droneOf(model);
  const one = (key: BoardKey) =>
    fetch(`/boards/${d.art[key]}/components.json`)
      .then((r) => {
        if (!r.ok) throw new Error(`${d.art[key]} components ${r.status}`);
        return r.json() as Promise<{viewBox: string; components: Raw[]}>;
      })
      .then((j): BoardInfo => {
        const vb = j.viewBox.split(/\s+/).map(Number) as [number, number, number, number];
        return {key, art: d.art[key], viewBox: vb, chips: pick(key, d.art[key], j.components)};
      });
  p = Promise.all([one('rx'), one('fc'), one('esc')]).then(([rx, fc, esc]) => ({model, boards: {rx, fc, esc}, polePairs: d.polePairs}));
  p.catch(() => boardCache.delete(model));
  boardCache.set(model, p);
  return p;
}

/* ------------------------------------------------------------------ words */

export type StopCopy = {
  eyebrow: string;
  headline: string;
  /** One or two plain sentences: what happens here. */
  line: string;
  /** Part numbers and figures, each traceable to a repo file. */
  chips?: string[];
  note?: string;
  /** Static layout: the board render folder under public/boards. */
  board?: string;
};

type DroneCopy = Partial<Record<StopId, StopCopy>>;

const GENERIC: DroneCopy = {
  link: {eyebrow: '01 Radio link', headline: 'The receiver takes the radio link.', line: 'Your transmitter sends stick positions over ExpressLRS. The receiver picks them up through its antenna.', note: 'The radio transmitter is not sold here.'},
  crsf: {eyebrow: '02 Receiver to flight controller', headline: 'CRSF over one UART.', line: 'The receiver sends the channels to the flight controller as CRSF over a serial line, and telemetry comes back the same way.'},
  gyro: {eyebrow: '03 Flight controller', headline: 'Gyro in, motor commands out.', line: 'Betaflight reads the gyro, compares the measured rotation with your sticks and computes four motor commands, every loop.'},
  dshot: {eyebrow: '04 Motor commands', headline: 'DShot to four MCUs.', line: 'The flight controller sends a digital DShot command to each motor controller running AM32.'},
  phase: {eyebrow: '05 Commutation', headline: 'Six steps per electrical turn.', line: 'Each controller switches battery current through two of the motor’s three phases at a time and steps the pair round.', note: 'OpenMotor is an OEM motor, not an open design.'},
  thrust: {eyebrow: '06 Thrust', headline: 'Four props, four speeds.', line: 'Different speeds tilt and turn the quad. The gyro measures the result and the loop runs again.'},
};

const OD5: DroneCopy = {
  link: {
    eyebrow: '01 Radio link · OpenRX Mono',
    headline: 'LR1121 receives the link.',
    line: 'The LR1121 receives the ExpressLRS packet on 2.4 GHz or sub-GHz through one U.FL antenna. The ESP32-C3 next to it runs ExpressLRS.',
    chips: ['LR1121', 'ESP32-C3', '2.4 GHz + sub-GHz', '10 x 17.3 mm'],
    note: 'The radio transmitter is not sold here.',
    board: 'openrx-mono',
  },
  crsf: {
    eyebrow: '02 Receiver to flight controller',
    headline: 'CRSF over one UART.',
    line: 'The ESP32-C3 sends the channels to the flight controller as CRSF over a serial line. Telemetry goes back on the same pair.',
    chips: ['ESP32-C3', 'CRSF', 'UART'],
    board: 'openrx-mono',
  },
  gyro: {
    eyebrow: '03 Flight controller · OpenFC Lite',
    headline: 'BMI270 in, motor commands out.',
    line: 'The BMI270 measures rotation rate on three axes from its own 1.8 V supply. Betaflight on the RP2354B compares it with your sticks and computes four motor commands, every loop.',
    chips: ['RP2354B', 'BMI270', 'Betaflight', '6-layer PCB'],
    board: 'openfc-lite',
  },
  dshot: {
    eyebrow: '04 Motor commands · OpenESC',
    headline: 'DShot to four AT32F421s.',
    line: 'The flight controller sends one DShot command per motor to four AT32F421 MCUs running AM32. Bidirectional DShot returns each motor’s speed to Betaflight’s filters.',
    chips: ['4 x AT32F421', 'AM32', 'Bidirectional DShot'],
    board: 'openesc-30x30',
  },
  phase: {
    eyebrow: '05 Commutation · OpenESC to OpenMotor',
    headline: 'Six steps per electrical turn.',
    line: 'Per motor, a gate driver switches six MOSFETs: one phase to battery, one to ground, one floating. AM32 steps that pair round the three phases and the bell follows the field.',
    chips: ['6 MOSFETs per motor', '2306 · 1950KV'],
    note: 'OpenMotor is an OEM motor, not an open design.',
  },
  thrust: {
    eyebrow: '06 Thrust · 5 inch props',
    headline: 'Four props, four speeds.',
    line: 'Different speeds tilt and turn the quad. The gyro measures the result and the loop runs again.',
    chips: ['5 inch', 'Tri-blade'],
  },
};

const OD3: DroneCopy = {
  ...OD5,
  link: {
    eyebrow: '01 Radio link · OpenRX Lite UFL',
    headline: 'SX1281 receives the link.',
    line: 'The SX1281 receives the ExpressLRS packet on 2.4 GHz through a U.FL antenna. The ESP32-C3 next to it runs ExpressLRS.',
    chips: ['SX1281', 'ESP32-C3', '2.4 GHz', '10 x 11.5 mm'],
    note: 'The radio transmitter is not sold here.',
    board: 'openrx-lite-ufl',
  },
  crsf: {...OD5.crsf!, board: 'openrx-lite-ufl'},
  gyro: {
    ...OD5.gyro!,
    eyebrow: '03 Flight controller · OpenFC Lite 20x20',
    line: 'The BMI270 measures rotation rate on three axes from its own 1.8 V supply. Betaflight on the RP2354A compares it with your sticks and computes four motor commands, every loop.',
    chips: ['RP2354A', 'BMI270', 'Betaflight'],
    board: 'openfc-lite-mini',
  },
  dshot: {...OD5.dshot!, eyebrow: '04 Motor commands · OpenESC 20x20', board: 'openesc-20x20'},
  phase: {
    ...OD5.phase!,
    line: 'Per motor, a gate driver switches six MOSFETs: one phase to battery, one to ground, one floating. AM32 steps that pair round; on the 12N14P motor seven electrical turns make one turn of the bell.',
    chips: ['6 MOSFETs per motor', '1604 · 2850KV', '12N14P'],
  },
  thrust: {...OD5.thrust!, eyebrow: '06 Thrust · 3 inch props', chips: ['3 inch', 'Tri-blade']},
};

const BY_MODEL: Record<string, DroneCopy> = {od5: OD5, od3: OD3};

export function copyFor(model: string, id: StopId): StopCopy | undefined {
  return BY_MODEL[model]?.[id] ?? GENERIC[id];
}
