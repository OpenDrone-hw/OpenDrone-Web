/**
 * The boards with a thermal table synced from OpenDrone-Tools
 * (scripts/sync-esc-thermal.mjs). A lazy glob: the product route gets the
 * file names only; the tables load with the section.
 */
export const THERMAL_BOARDS: string[] = Object.keys(import.meta.glob('./OpenESC-*.json'))
  .map((f) => /(OpenESC-[\w]+)\.json$/.exec(f)?.[1])
  .filter((b): b is string => Boolean(b));
