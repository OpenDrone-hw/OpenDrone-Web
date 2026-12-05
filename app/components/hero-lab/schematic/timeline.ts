/*
 * The film's chapters in playhead units. The playhead is a float: chapter i
 * is at rest at exactly i, a step plays the move from i to i + 1 in time.
 */
export const CH = {
  schematic: 0,
  sheets: 1,
  copper: 2,
  fc: 3,
  esc: 4,
  rx: 5,
  cover: 6,
} as const;
export const LAST = CH.cover;

export const CHAPTERS: Array<{id: keyof typeof CH; label: string}> = [
  {id: 'schematic', label: 'Schematic'},
  {id: 'sheets', label: 'Sheets'},
  {id: 'copper', label: 'Copper'},
  {id: 'fc', label: 'Flight controller'},
  {id: 'esc', label: 'ESC'},
  {id: 'rx', label: 'Receiver'},
  {id: 'cover', label: 'Assembled'},
];

/** How long the move INTO chapter i takes, ms. Long where much happens. */
export const STEP_MS = [0, 2300, 3000, 2300, 2700, 2500, 3600];

/** 0..1 position of x between a and b, clamped. */
export const span = (x: number, a: number, b: number) => (x <= a ? 0 : x >= b ? 1 : (x - a) / (b - a));
/** Smootherstep: starts and lands at rest with no kink. */
export const smoother = (x: number) => x * x * x * (x * (6 * x - 15) + 10);

export const ease = {
  inQuad: (x: number) => x * x,
  /** The step curve: a soft start, most of the travel early, a long landing
   *  (cubic-bezier(0.45, 0, 0.15, 1)). */
  step(x: number) {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    const x1 = 0.45;
    const x2 = 0.15;
    let t = x;
    for (let i = 0; i < 8; i++) {
      const bx = 3 * (1 - t) ** 2 * t * x1 + 3 * (1 - t) * t * t * x2 + t ** 3 - x;
      const dx = 3 * (1 - t) ** 2 * x1 + 6 * (1 - t) * t * (x2 - x1) + 3 * t * t * (1 - x2);
      if (Math.abs(bx) < 1e-6 || !dx) break;
      t = Math.min(1, Math.max(0, t - bx / dx));
    }
    return 3 * (1 - t) * t * t + t ** 3;
  },
};
