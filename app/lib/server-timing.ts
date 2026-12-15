/**
 * Server-Timing for one request: how long it waited on each source, as
 * durations only (`catalog;dur=12.3`). Read it in the browser's network panel
 * or with `curl -sI`. Names: `catalog` (the page catalog, memo or Shopify),
 * `shopify` (a Shopify catalog read it waited for), `paid` (the paid order
 * counts), `status` (the GitHub roadmap flags), `loader-<route>` (each route
 * loader, the work above included), `total` (until the response starts; a streamed body may run on).
 *
 * In a Worker the clock only moves across I/O, so these are wait times.
 * Bundler-free so the node:test suite loads it.
 */

export type Timings = {
  /** Wait for `work`, recording its duration under `name`. A name timed more
   *  than once (the root and route loaders both read the catalog, in
   *  parallel) reports its longest wait. */
  time<T>(name: string, work: Promise<T> | (() => Promise<T> | T)): Promise<T>;
  /** Record a duration measured elsewhere, under the same longest-wait rule. */
  record(name: string, ms: number): void;
  /** The Server-Timing header value, or '' when nothing was timed. */
  header(): string;
};

export function createTimings(now: () => number = () => performance.now()): Timings {
  const totals = new Map<string, number>();
  const add = (name: string, ms: number) => totals.set(name, Math.max(totals.get(name) ?? 0, ms));
  return {
    async time(name, work) {
      const start = now();
      try {
        return await (typeof work === 'function' ? work() : work);
      } finally {
        add(name, now() - start);
      }
    },
    record: add,
    header() {
      return [...totals].map(([name, ms]) => `${name};dur=${ms.toFixed(1)}`).join(', ');
    },
  };
}

/** A route id as a Server-Timing name: `routes/products.$handle` -> `loader-products._handle`. */
export function loaderTimingName(routeId: string): string {
  return `loader-${routeId.replace(/^routes\//, '').replace(/[^\w.-]/g, '_')}`;
}
