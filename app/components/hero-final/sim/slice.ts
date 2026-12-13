/*
 * Time slicing for the idle-time work (preload, poster): the hero is animating
 * while it runs, so no single task may block the main thread for long. Work
 * calls `await s.check()` often; it yields only once the slice budget is spent.
 */

type Scheduler = {yield?: () => Promise<void>};

/** Hands the main thread back for one task. */
export function yieldTask(): Promise<void> {
  const sch = (globalThis as {scheduler?: Scheduler}).scheduler;
  if (sch?.yield) return sch.yield();
  return new Promise((resolve) => {
    const ch = new MessageChannel();
    ch.port1.onmessage = () => {
      ch.port1.close();
      resolve();
    };
    ch.port2.postMessage(0);
  });
}

export type Slicer = {
  /** Yields if this slice has run past its budget. */
  check(): Promise<void>;
  /** Always yields, and starts a new slice. */
  next(): Promise<void>;
  /** The longest slice so far, ms (for tests). */
  readonly longest: number;
};

export function slicer(budgetMs = 6): Slicer {
  let start = performance.now();
  let longest = 0;
  const next = async () => {
    const d = performance.now() - start;
    longest = Math.max(longest, d);
    await yieldTask();
    start = performance.now();
  };
  return {
    check: () => (performance.now() - start > budgetMs ? next() : Promise.resolve()),
    next,
    get longest() {
      return longest;
    },
  };
}
