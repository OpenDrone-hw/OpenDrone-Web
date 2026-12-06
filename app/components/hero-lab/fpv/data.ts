/*
 * What the OSD shows per drone. Only facts from the build: the cell count is
 * the build's motor (content/builds.json: OPENMOTOR-2306 is the 6S motor,
 * OPENMOTOR-1604-4S the 4S one), the radio chip is the build's receiver
 * (public/models/od*\/studio.json, rx beat note), the ESC input range and the
 * frame's wheelbase and arm thickness are the hardware READMEs' spec tables
 * (OpenESC-30x30/-20x20, OpenFrame-5F/-3F). No current rating: there is no
 * published test data behind it. A full LiPo cell is 4.20 V, so
 * the full-pack voltage is physics, not a claim.
 *
 * A new drone: one entry here, its model folder, its studio.json.
 */
export type OsdBuild = {
  /** HERO_AIRFRAMES key, also the model folder suffix (od5, od3). */
  size: string;
  cells: number;
  /** Receiver radio as the OSD shows it. */
  radio: string;
  /** Short spec lines for the OSD's build column: label, value. */
  specs: Array<[string, string]>;
};

export const OSD_BUILDS: Record<string, OsdBuild> = {
  '5': {
    size: '5',
    cells: 6,
    radio: 'ELRS LR1121',
    specs: [
      ['FC', 'RP2354B BTFL'],
      ['ESC', 'AM32 4IN1 2-8S'],
      ['RX', 'LR1121 2.4+SUB-G'],
      ['MOT', '2306 1950KV'],
      ['FRM', '226MM 6MM ARMS'],
    ],
  },
  '3': {
    size: '3',
    cells: 4,
    radio: 'ELRS SX1281',
    specs: [
      ['FC', 'RP2354A BTFL'],
      ['ESC', 'AM32 4IN1 2-6S'],
      ['RX', 'SX1281 2.4G'],
      ['MOT', '1604 2850KV'],
      ['FRM', '141MM 4MM ARMS'],
    ],
  },
};

export const FULL_CELL_V = 4.2;

export const osdFor = (size: string): OsdBuild => OSD_BUILDS[size] ?? OSD_BUILDS['5'];

/** The parts the bench pitches, in rail order: studio.json beat ids. */
export const BENCH_BEATS = ['fc', 'esc', 'rx', 'motor', 'frame'] as const;
export type BenchBeat = (typeof BENCH_BEATS)[number];
