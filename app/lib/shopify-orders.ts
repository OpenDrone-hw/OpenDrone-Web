/**
 * Paid preorder units per SKU, read from Shopify orders through the Admin
 * API. This is the count behind every campaign meter and ship promise
 * (`app/lib/preorder-campaign.ts`).
 *
 * Counted: non-test, non-cancelled orders created on or after the
 * campaign's `countFrom` day whose financial status is PAID or
 * PARTIALLY_REFUNDED, using each line's `currentQuantity` (which drops
 * removed and refunded units). The search has no status filter, so closed
 * (fulfilled or archived) orders keep counting after they ship; cancelled
 * ones are dropped in code. `status:any` is the REST form and GraphQL
 * search rejects it.
 * Checkout must capture payment automatically, or an order stays
 * AUTHORIZED and never counts.
 *
 * Each unit also carries its region, from the order's shipping country
 * (`regionOf`: EU, US or INT), in order: `paidUnitRuns` returns those runs, for
 * batches that serve one region only. `paidUnits` sums them per SKU.
 *
 * With the campaign `config`, a unit of an order that also holds a line not
 * shipping with paid stock carries `march` (`shipsOnlyWithPaid`): it skips
 * paid batches, so paid stock is consumed only by orders that ship with it.
 * So does an order with a board bought as a pre-order (`preorderChoiceLine`,
 * the line's recorded `variantTitle`): each variant counts as what it sold.
 *
 * The Admin token needs `read_orders`, and `read_all_orders` once a campaign
 * runs longer than 60 days: without it Shopify only returns the last 60
 * days of orders and the counts would fall.
 *
 * One result per isolate per minute, shared across the isolates of a
 * Cloudflare location through the Cache API. Concurrent misses each fetch: a
 * Workers promise must never be shared across requests, or a request that
 * ends first leaves every later one waiting on it forever. A failed read
 * keeps the isolate off the Admin API for FAILURE_COOLDOWN_MS and falls back
 * to the last good result up to STALE_MS old: without both, every page view
 * of every isolate retried a throttled read and kept the shared Admin cost
 * bucket empty, so every campaign SKU stayed closed (2026-10-30). With no
 * result that recent, it throws; the caller closes campaign SKUs rather than
 * guessing.
 */

import {grandfatheredPaidLine, lineAllocationRegion, preorderChoiceLine, regionOf, shipsOnlyWithPaid, type CampaignConfig, type UnitRuns} from './preorder-campaign.ts';

const DEFAULT_ADMIN_API_VERSION = '2026-07';
const FRESH_MS = 60_000;
/** With a `waitUntil`, counts older than this (and still FRESH_MS-fresh) are
 *  served as they are while a background read replaces them, so the read
 *  finishes before the minute lapses and no visitor waits on it. The cart and
 *  checkout use counts no older than FRESH_MS, except the STALE_MS fallback
 *  after a failed read; a page render may use counts up to PAGE_COUNTS_MAX_MS
 *  old. The floor keeps busy
 *  traffic from reading the Admin API back to back (one read in flight per
 *  isolate, one start per 5 s). */
const REFRESH_AHEAD_MS = 5_000;
/** The oldest counts a failed read may fall back to. A paid batch can oversell by
 *  the units paid in this window, which the batch cap absorbs better than a
 *  closed shop. */
const STALE_MS = 15 * 60_000;
/** After a failed read, this isolate does not ask the Admin API again for this long. */
const FAILURE_COOLDOWN_MS = 30_000;
const SHARED_CACHE_URL = 'https://paid-units.opendrone.internal/v1';
/** How old the counts a page render (not the cart or checkout) may show while
 *  a background read replaces them: a location the cron does not warm keeps
 *  answering from its Cache API copy instead of waiting on the Admin API. */
export const PAGE_COUNTS_MAX_MS = 15 * 60_000;
export const ORDERS_PAGE_SIZE = 250;
const PAGE_SIZE = ORDERS_PAGE_SIZE;
/**
 * Line items per order in PAID_ORDERS_QUERY. Orders have a handful of lines
 * (a full build is under ten); an order with more fails the count loudly.
 * Reading `customAttributes` (grandfatheredPaidLine) adds an object per line,
 * so the page is 50, not 250: by Shopify's documented formula (a connection
 * costs 2 + first × its node cost, an object 1, a scalar 0) the query costs
 *   before: 2 + 250 × (1 order + 1 address + 2 + 250 × 1 line)       = 63,502
 *   now:    2 + 250 × (1 order + 1 address + 2 + 50 × (1 line + 1 attrs)) = 26,002
 * That formula overstates what Shopify enforces (the 63,502 query ran in
 * production under the 1,000-point single-query cap), so the guarantee is
 * relative: the new query never costs more than the one that ran. The test
 * pins both page sizes and this inequality.
 */
export const LINE_ITEMS_PAGE = 50;
const MAX_PAGES = 40;
const THROTTLE_RETRIES = 2;
const THROTTLE_WAIT_MS = 500;
const COUNTED_STATES = new Set(['PAID', 'PARTIALLY_REFUNDED']);

export const PAID_ORDERS_QUERY = `#graphql
  query OpenDronePaidPreorders($first: Int!, $after: String, $query: String!) {
    orders(first: $first, after: $after, query: $query, sortKey: CREATED_AT) {
      pageInfo { hasNextPage endCursor }
      nodes {
        test
        createdAt
        cancelledAt
        displayFinancialStatus
        shippingAddress { countryCodeV2 }
        lineItems(first: ${LINE_ITEMS_PAGE}) {
          pageInfo { hasNextPage }
          nodes { sku variantTitle currentQuantity customAttributes { key value } }
        }
      }
    }
  }
`;

type OrdersEnv = Pick<
  Env,
  'SHOPIFY_STORE_DOMAIN' | 'SHOPIFY_ADMIN_API_TOKEN' | 'SHOPIFY_ADMIN_API_VERSION'
>;

type OrdersPage = {
  orders: {
    pageInfo: {hasNextPage: boolean; endCursor: string | null};
    nodes: Array<{
      test: boolean;
      createdAt?: string | null;
      cancelledAt: string | null;
      displayFinancialStatus: string;
      shippingAddress?: {countryCodeV2: string | null} | null;
      lineItems: {
        pageInfo: {hasNextPage: boolean};
        nodes: Array<{sku: string | null; variantTitle?: string | null; currentQuantity: number; customAttributes?: Array<{key: string; value: string | null}> | null}>;
      };
    }>;
  };
};

function isThrottled(errors: unknown[] | undefined): boolean {
  return (errors ?? []).some((error) => {
    const e = error as {message?: unknown; extensions?: {code?: unknown}} | null;
    return e?.extensions?.code === 'THROTTLED' || e?.message === 'Throttled';
  });
}

type MemoEntry = {units: Record<string, UnitRuns>; fetchedAt: number};
const memo = new Map<string, MemoEntry>();
const failedAt = new Map<string, number>();
/** Keys with a refresh-ahead read running in this isolate, by start time. */
const refreshing = new Map<string, number>();

function adminEndpoint(env: OrdersEnv): {url: string; token: string} {
  const domain = env.SHOPIFY_STORE_DOMAIN?.trim().toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/\/+$/, '');
  const token = env.SHOPIFY_ADMIN_API_TOKEN?.trim();
  if (!domain || !token || !/^[a-z0-9][a-z0-9.-]*\.myshopify\.com$/.test(domain)) {
    throw new Error('shopify orders: Admin API is not configured');
  }
  const version = env.SHOPIFY_ADMIN_API_VERSION?.trim() || DEFAULT_ADMIN_API_VERSION;
  if (!/^\d{4}-(01|04|07|10)$/.test(version)) {
    throw new Error('shopify orders: invalid Admin API version');
  }
  return {url: `https://${domain}/admin/api/${version}/graphql.json`, token};
}

/** The orders search: every order since `countFrom`, whatever its status. */
export function paidOrdersSearch(countFrom: string): string {
  return `created_at:>=${countFrom}`;
}

/** Per SKU, the total of its runs. */
export function sumRuns(runs: Record<string, UnitRuns>): Record<string, number> {
  const units: Record<string, number> = {};
  for (const [sku, list] of Object.entries(runs)) {
    units[sku] = list.reduce((sum, run) => sum + run.units, 0);
  }
  return units;
}

/** Sum paid units for `skus` across every counted order since `countFrom`. */
export async function fetchPaidUnits(
  env: OrdersEnv,
  countFrom: string,
  skus: ReadonlySet<string>,
  fetcher: typeof fetch = fetch,
  config?: Pick<CampaignConfig, 'skus' | 'shipsWith' | 'choiceFrom'>,
): Promise<Record<string, number>> {
  return sumRuns(await fetchPaidUnitRuns(env, countFrom, skus, fetcher, config));
}

/** Paid units for `skus` since `countFrom`, oldest order first, as runs of
 *  one shipping region per SKU. */
export async function fetchPaidUnitRuns(
  env: OrdersEnv,
  countFrom: string,
  skus: ReadonlySet<string>,
  fetcher: typeof fetch = fetch,
  config?: Pick<CampaignConfig, 'skus' | 'shipsWith' | 'choiceFrom'>,
): Promise<Record<string, UnitRuns>> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(countFrom)) {
    throw new Error('shopify orders: countFrom must be YYYY-MM-DD');
  }
  const {url, token} = adminEndpoint(env);
  const units: Record<string, UnitRuns> = {};
  /** Units each stocked SKU has taken from stock, by orders shipping with it. */
  const stockUsed: Record<string, number> = {};
  let after: string | null = null;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    let result: {data?: OrdersPage; errors?: unknown[]} = {};
    // A throttled page (the cost bucket is shared with the cron and every
    // isolate) is retried after the bucket refills a little, instead of
    // closing every campaign SKU for that visitor.
    for (let attempt = 0; attempt <= THROTTLE_RETRIES; attempt += 1) {
      const response = await fetcher(url, {
        method: 'POST',
        headers: {'Content-Type': 'application/json', 'X-Shopify-Access-Token': token},
        body: JSON.stringify({
          query: PAID_ORDERS_QUERY,
          variables: {first: PAGE_SIZE, after, query: paidOrdersSearch(countFrom)},
        }),
        redirect: 'manual',
        signal: AbortSignal.timeout(5000),
      });
      if (!response.ok) {
        await response.body?.cancel();
        throw new Error(`shopify orders: Admin API returned ${response.status}`);
      }
      result = (await response.json()) as {data?: OrdersPage; errors?: unknown[]};
      if (attempt < THROTTLE_RETRIES && isThrottled(result.errors)) {
        await new Promise((resolve) => setTimeout(resolve, THROTTLE_WAIT_MS * (attempt + 1)));
        continue;
      }
      break;
    }
    if (result.errors?.length || !result.data) {
      throw new Error('shopify orders: Admin API rejected the query');
    }
    for (const order of result.data.orders.nodes) {
      if (order.test || order.cancelledAt || !COUNTED_STATES.has(order.displayFinancialStatus)) {
        continue;
      }
      if (order.lineItems.pageInfo.hasNextPage) {
        throw new Error(`shopify orders: an order exceeds ${LINE_ITEMS_PAGE} lines`);
      }
      const region = regionOf(order.shippingAddress?.countryCodeV2);
      const lines = order.lineItems.nodes.map((l) => ({sku: l.sku, quantity: l.currentQuantity, preorder: config ? preorderChoiceLine(config, l, order.createdAt) : false}));
      const march = config ? !shipsOnlyWithPaid(config, lines, stockUsed) : false;
      if (config && !march) {
        for (const l of lines) {
          const sku = l.sku?.trim();
          if (sku && config.shipsWith?.[sku]?.stock !== undefined && l.quantity > 0) {
            stockUsed[sku] = (stockUsed[sku] ?? 0) + l.quantity;
          }
        }
      }
      for (const line of order.lineItems.nodes) {
        const sku = line.sku?.trim();
        if (!sku || !skus.has(sku)) continue;
        if (!Number.isSafeInteger(line.currentQuantity) || line.currentQuantity < 0) {
          throw new Error('shopify orders: invalid line quantity');
        }
        // A non-EU line sold batch 1 before it became EU only keeps it (`grandfatheredPaidLine`).
        const unitRegion = config
          ? lineAllocationRegion(region, grandfatheredPaidLine(config, {sku, variantTitle: line.variantTitle, attributes: line.customAttributes}))
          : region;
        const runs = (units[sku] ??= []);
        const last = runs[runs.length - 1];
        if (last && last.region === unitRegion && Boolean(last.march) === march) last.units += line.currentQuantity;
        else runs.push(march ? {region: unitRegion, units: line.currentQuantity, march} : {region: unitRegion, units: line.currentQuantity});
      }
    }
    if (!result.data.orders.pageInfo.hasNextPage) return units;
    after = result.data.orders.pageInfo.endCursor;
    if (!after) throw new Error('shopify orders: pagination cursor is missing');
  }
  throw new Error('shopify orders: more orders than the page limit');
}

/** {@link fetchPaidUnits}, memoized per isolate for a minute. */
export async function paidUnits(
  env: OrdersEnv,
  countFrom: string,
  skus: ReadonlySet<string>,
  fetcher: typeof fetch = fetch,
  config?: Pick<CampaignConfig, 'skus' | 'shipsWith' | 'choiceFrom'>,
): Promise<Record<string, number>> {
  return sumRuns(await paidUnitRuns(env, countFrom, skus, fetcher, Date.now, config));
}

/** {@link fetchPaidUnitRuns}, memoized per isolate and per location for a
 *  minute, with the failure cooldown and stale fallback described above. */
export async function paidUnitRuns(
  env: OrdersEnv,
  countFrom: string,
  skus: ReadonlySet<string>,
  fetcher: typeof fetch = fetch,
  now: () => number = Date.now,
  config?: Pick<CampaignConfig, 'skus' | 'shipsWith' | 'choiceFrom'>,
  waitUntil?: (p: Promise<unknown>) => void,
  maxAgeMs: number = FRESH_MS,
): Promise<Record<string, UnitRuns>> {
  // Older than a minute only with a waitUntil to refresh behind the response.
  const fresh = waitUntil ? Math.max(FRESH_MS, maxAgeMs) : FRESH_MS;
  // The key names the rule, so a result counted before it never serves a read that applies it.
  const key = `${env.SHOPIFY_STORE_DOMAIN ?? ''}|${countFrom}|${[...skus].sort().join(',')}|${config ? 'b1only' : 'plain'}`;
  // Refresh ahead: a still-fresh result past REFRESH_AHEAD_MS is answered now
  // and replaced behind the response by this request's own waitUntil (never a
  // shared promise). One refresh per key per isolate; a failure only starts
  // the usual cooldown, the kept counts keep serving until they lapse.
  const refreshAhead = (entry: MemoEntry) => {
    if (!waitUntil || now() - entry.fetchedAt < REFRESH_AHEAD_MS) return;
    const started = refreshing.get(key);
    if (started !== undefined && now() - started < FRESH_MS) return;
    const failed = failedAt.get(key);
    if (failed !== undefined && now() - failed < FAILURE_COOLDOWN_MS) return;
    refreshing.set(key, now());
    waitUntil(
      fetchPaidUnitRuns(env, countFrom, skus, fetcher, config)
        .then(async (units) => {
          const next = {units, fetchedAt: now()};
          memo.set(key, next);
          failedAt.delete(key);
          await writeShared(key, next);
        })
        .catch(() => void failedAt.set(key, now()))
        .finally(() => void refreshing.delete(key)),
    );
  };
  const cached = memo.get(key);
  // The isolate's own copy answers alone only while it is under a minute old;
  // past that the location's copy may be newer (another isolate, the cron),
  // so the page window applies to the newest of the two.
  if (cached && now() - cached.fetchedAt < FRESH_MS) {
    refreshAhead(cached);
    return cached.units;
  }
  const shared = await readShared(key);
  // Against the memo as it is now: a refresh may have landed during the read.
  const current = memo.get(key);
  if (shared && (!current || shared.fetchedAt > current.fetchedAt)) memo.set(key, shared);
  const best = memo.get(key);
  if (best && now() - best.fetchedAt < fresh) {
    refreshAhead(best);
    return best.units;
  }
  const stale = () => {
    if (best && now() - best.fetchedAt < STALE_MS) return best.units;
    return null;
  };
  const failed = failedAt.get(key);
  if (failed !== undefined && now() - failed < FAILURE_COOLDOWN_MS) {
    const units = stale();
    if (units) return units;
    throw new Error('shopify orders: Admin API read failed recently, waiting before the next try');
  }
  try {
    const units = await fetchPaidUnitRuns(env, countFrom, skus, fetcher, config);
    const entry = {units, fetchedAt: now()};
    memo.set(key, entry);
    failedAt.delete(key);
    await writeShared(key, entry);
    return units;
  } catch (error) {
    failedAt.set(key, now());
    const units = stale();
    if (units) {
      console.error('[preorders] paid counts read failed, using counts from', new Date(best!.fetchedAt).toISOString(), error instanceof Error ? error.message : error);
      return units;
    }
    throw error;
  }
}

function sharedCache(): Cache | null {
  const store = (globalThis as {caches?: {default?: Cache}}).caches;
  return store?.default ?? null;
}

function sharedRequest(key: string): Request {
  return new Request(`${SHARED_CACHE_URL}?k=${encodeURIComponent(key)}`);
}

/** The location's last good counts, or null (no Cache API, a miss, an error). */
async function readShared(key: string): Promise<MemoEntry | null> {
  const cache = sharedCache();
  if (!cache) return null;
  try {
    const hit = await cache.match(sharedRequest(key));
    if (!hit) return null;
    const entry = (await hit.json()) as MemoEntry;
    return entry && typeof entry.fetchedAt === 'number' && entry.units ? entry : null;
  } catch {
    return null;
  }
}

async function writeShared(key: string, entry: MemoEntry): Promise<void> {
  const cache = sharedCache();
  if (!cache) return;
  try {
    await cache.put(sharedRequest(key), new Response(JSON.stringify(entry), {
      headers: {'Content-Type': 'application/json', 'Cache-Control': `max-age=${STALE_MS / 1000}`},
    }));
  } catch {
    // Best effort: the isolate memo still holds the result.
  }
}

/** Test seam: drop the per-isolate memory. */
export function resetPaidUnitsMemo(): void {
  memo.clear();
  failedAt.clear();
  refreshing.clear();
}
