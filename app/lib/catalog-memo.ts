/**
 * A short per-isolate memo of Shopify catalog reads, keyed by market, for
 * page rendering. The cart and checkout paths bypass it (`catalog.fresh`).
 *
 * Bundler-free (type imports only) so the node:test suites can load it.
 */

import type {Catalog} from './catalog.ts';

/** How long a page may show a Shopify catalog read by an earlier request in
 *  the same isolate. Paid counts are memoised for the same minute
 *  (`paidUnitRuns`); the cart and checkout always read fresh. */
export const CATALOG_TTL_MS = 60_000;

/** How long the cart loader right after a Ship to switch reuses the catalog
 *  the switch just read (cart-replan.ts), and the switch marker lives. */
export const REPLAN_REUSE_MS = 15_000;

/** With a `waitUntil`, a page may show a catalog up to this old while a
 *  background read replaces it, so a visitor after the minute lapses (or the
 *  first one on a warm isolate) does not wait on Shopify. Older than this,
 *  the page waits for a fresh read. */
export const CATALOG_STALE_MS = 2 * CATALOG_TTL_MS;

/** A copy of the catalog kept outside the isolate (Cache API, per location),
 *  so a cold isolate answers from it instead of waiting on Shopify. */
export type CatalogPersist = {
  read: (market: string) => Promise<{catalog: Catalog; fetchedAt: number} | null>;
  write: (market: string, catalog: Catalog, fetchedAt: number) => Promise<void>;
};

/** The oldest persisted catalog a cold isolate may show (refreshed behind). */
export const CATALOG_PERSIST_MAX_MS = 5 * 60_000;

/** Part of the copy's address. Raise it with every change to a name or field
 *  of the mapped catalog: a release never reads the copy of another one, which
 *  still has the old option values and would show a product as not for sale. */
const COPY_VERSION = 2;
const copyUrl = (market: string) => `https://catalog.opendrone.internal/v${COPY_VERSION}/${market}`;
const edgeStore = () => (globalThis as {caches?: {default?: Cache}}).caches?.default;

/** Catalog copy in this location's Cache API (JSON, `fetchedAt` in a header),
 *  shared by every isolate there. Best effort: any failure reads as a miss. */
export const catalogPersist: CatalogPersist = {
  async read(market) {
    const res = await edgeStore()?.match(copyUrl(market));
    if (!res) return null;
    return {fetchedAt: Number(res.headers.get('x-fetched-at')), catalog: (await res.json()) as Catalog};
  },
  async write(market, catalog, fetchedAt) {
    await edgeStore()?.put(
      copyUrl(market),
      new Response(JSON.stringify(catalog), {
        headers: {'cache-control': 'max-age=300', 'x-fetched-at': String(fetchedAt)},
      }),
    );
  },
};

const catalogMemo = new Map<string, {catalog: Catalog; fetchedAt: number}>();

/** The Shopify catalog for `market`, from the memo while it is younger than
 *  CATALOG_TTL_MS. Only finished results are kept, never an in-flight
 *  promise: a promise shared across Worker requests hangs the isolate when
 *  the request that started it ends first (#617). Each caller gets its own
 *  copy, so no request can change another's catalog. */
export async function memoCatalog(
  market: string,
  load: () => Promise<Catalog>,
  now: () => number = Date.now,
  waitUntil?: (p: Promise<unknown>) => void,
  persist?: CatalogPersist,
): Promise<Catalog> {
  let hit = catalogMemo.get(market);
  let staleMs = CATALOG_STALE_MS;
  if (!hit && persist && waitUntil) {
    const kept = await persist.read(market).catch(() => null);
    if (kept && now() - kept.fetchedAt < CATALOG_PERSIST_MAX_MS) {
      rememberCatalog(market, kept.catalog, kept.fetchedAt);
      hit = catalogMemo.get(market);
      staleMs = CATALOG_PERSIST_MAX_MS;
    }
  }
  const age = hit ? now() - hit.fetchedAt : Infinity;
  if (hit && age < CATALOG_TTL_MS) return structuredClone(hit.catalog);
  const startedAt = now();
  if (hit && waitUntil && age < staleMs) {
    // Stale but recent: answer now, refresh behind the response. The read is
    // owned by this request's waitUntil (never shared), and a failure keeps
    // the older catalog until the next request retries.
    waitUntil(
      load()
        .then((fresh) => {
          rememberCatalog(market, fresh, startedAt);
          return persist?.write(market, fresh, startedAt);
        })
        .catch(() => undefined),
    );
    return structuredClone(hit.catalog);
  }
  const catalog = await load();
  rememberCatalog(market, catalog, startedAt);
  if (persist && waitUntil) waitUntil(persist.write(market, catalog, startedAt).catch(() => undefined));
  return structuredClone(catalog);
}

/** Keep a catalog read from Shopify (the cart's `fresh` path too), so a
 *  read moments later in this isolate can reuse it (`recentCatalog`).
 *  `fetchedAt` is when the read STARTED: its data is no newer than that. A
 *  slow read that started before the kept one never replaces it, and never
 *  makes an older catalog look younger. */
export function rememberCatalog(market: string, catalog: Catalog, fetchedAt: number): void {
  const kept = catalogMemo.get(market);
  if (kept && kept.fetchedAt >= fetchedAt) return;
  catalogMemo.set(market, {catalog: structuredClone(catalog), fetchedAt});
}

/** The memoised catalog for `market` when it is younger than `maxAgeMs`,
 *  else a new read (kept in the memo). The cart loader right after a Ship to
 *  switch reads the catalog the switch's POST just read (cart-replan.ts). */
export async function recentCatalog(
  market: string,
  maxAgeMs: number,
  load: () => Promise<Catalog>,
  now: () => number = Date.now,
): Promise<Catalog> {
  const hit = catalogMemo.get(market);
  if (hit && now() - hit.fetchedAt < maxAgeMs) return structuredClone(hit.catalog);
  const startedAt = now();
  const catalog = await load();
  rememberCatalog(market, catalog, startedAt);
  return structuredClone(catalog);
}

/** A fresh Shopify read that is also kept in the memo, stamped when it
 *  started (catalog-client `fresh`). */
export async function readAndRemember(market: string, load: () => Promise<Catalog>, now: () => number = Date.now): Promise<Catalog> {
  const startedAt = now();
  const catalog = await load();
  rememberCatalog(market, catalog, startedAt);
  return catalog;
}

/** For tests: forget every memoised catalog. */
export function clearCatalogMemo(): void {
  catalogMemo.clear();
}
