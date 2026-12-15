/**
 * The request-scoped catalog client: the Shopify Storefront catalog mapped
 * into the shapes in `app/lib/catalog.ts`, with the preorder campaign
 * (`content/preorders.json`) applied from paid Shopify orders.
 *
 * `get` is the catalog as an EU buyer sees it (EUR, EU batches): the
 * sitemap and surfaces without a purchase hand-off. `forBuyer` is the
 * catalog for this request's destination, with its allocation region and
 * Shopify country-context prices. EU uses the base EUR catalog, US keeps
 * its USD price ladder, and INT copies the selected country's live prices.
 *
 * The pure half, including every type and mapper, is `app/lib/catalog.ts`;
 * the Storefront API adapter is `app/lib/shopify-storefront.ts`.
 */

import {withoutBuyNow, type Catalog} from './catalog.ts';
import {resolveRegion} from './region.ts';
import {fetchShopifyCatalog} from './shopify-storefront.ts';
import {REPLAN_REUSE_MS, memoCatalog, type CatalogPersist, readAndRemember, recentCatalog} from './catalog-memo.ts';
import {appCommerceEnabled} from './commerce/app-api.ts';
import {appCatalogClient} from './commerce/app-catalog.ts';
import {
  applyCampaign,
  campaignSkus,
  needsCampaignCounts,
  countedSkus,
  internationalRegion,
  isInternationalRegion,
  parseCampaignConfig,
  type Region,
} from './preorder-campaign.ts';
import {PAGE_COUNTS_MAX_MS, paidUnitRuns} from './shopify-orders.ts';
import {isInternationalQuote, isUsQuote, shipCountryForRequest, shippingQuote} from './shipping-rates.ts';
import {withInternationalPrices} from './international-prices.ts';
import {usSalesRate, withMarketPrices} from './us-sales.ts';
import type {Timings} from './server-timing.ts';
import preorders from '../../content/preorders.json';

export const CAMPAIGN = parseCampaignConfig(preorders);
const CAMPAIGN_SKUS = countedSkus(CAMPAIGN);

export type CatalogReader = {
  /** The catalog, read from the Shopify Storefront API, as an EU buyer
   *  sees it. */
  get: () => Promise<Catalog>;
  /** The catalog for this request's destination: `get` for every
   *  EU destination. Non-EU destinations use their own allocation and prices. */
  forBuyer: () => Promise<Catalog>;
  /** The catalog for one region, whatever this request's destination is:
   *  the cart country switch prices a cart for the country just picked. */
  forRegion: (region: Region, country?: string, exportStock?: boolean) => Promise<Catalog>;
  /** The region `forBuyer` serves. */
  region: Region;
};

/** Page reads go through a short per-isolate cache of the Shopify catalog;
 *  `fresh` reads Shopify every time, for the cart and checkout paths, which
 *  must judge prices and batches on the live catalog. */
/** `recent` reuses a Shopify read no older than REPLAN_REUSE_MS (the cart
 *  loader right after a Ship to switch, cart-replan.ts), else reads fresh. */
/** The page reader (the client itself) may show paid counts up to
 *  PAGE_COUNTS_MAX_MS old; `live` is the same cached catalog with the
 *  one-minute counts, for machine feeds and the campaign health check. */
export type CatalogClient = CatalogReader & {fresh: CatalogReader; recent: CatalogReader; live: CatalogReader};

/** The allocation region for a destination with consumer checkout. */
export function buyerRegion(request: Request | undefined, env: Pick<Env, 'PUBLIC_US_SALES'>): Region {
  if (!request) return 'EU';
  const quote = shippingQuote(shipCountryForRequest(request), undefined, usSalesRate(env));
  return isUsQuote(quote) ? 'US' : isInternationalQuote(quote) ? internationalRegion(quote?.country) : 'EU';
}

async function withCampaign(
  env: Env,
  catalog: Catalog,
  region: Region,
  dealer = false,
  waitUntil?: (p: Promise<unknown>) => void,
  timing?: Timings,
  countsMaxAgeMs?: number,
): Promise<Catalog> {
  // A closed store has no campaign preorder variant and never calls the
  // Admin API. Its campaign SKUs still never show a compare-at price.
  if (!needsCampaignCounts(catalog, CAMPAIGN, region)) return {...catalog, campaign_skus: campaignSkus(CAMPAIGN)};
  const counts = paidUnitRuns(env, CAMPAIGN.countFrom, CAMPAIGN_SKUS, fetch, Date.now, CAMPAIGN, waitUntil, countsMaxAgeMs);
  const units = await (timing ? timing.time('paid', counts) : counts).catch(
    (error: unknown) => {
      console.error(
        '[preorders] paid counts unavailable, closing campaign SKUs',
        error instanceof Error ? error.message : error,
      );
      return null;
    },
  );
  return applyCampaign(catalog, CAMPAIGN, units, new Date(), region, dealer);
}


/** Cron: keep this location's shared paid counts warm so the first visitor
 *  after a quiet minute does not wait on the Admin API. Never throws. */
export async function warmPaidCounts(env: Env, waitUntil: (p: Promise<unknown>) => void): Promise<void> {
  await paidUnitRuns(env, CAMPAIGN.countFrom, CAMPAIGN_SKUS, fetch, Date.now, CAMPAIGN, waitUntil).catch(
    (error: unknown) => console.error('[preorders] warm counts failed', error instanceof Error ? error.message : error),
  );
}

/** Catalog copy in this location's Cache API (JSON, `fetchedAt` in a header),
 *  shared by every isolate there. Best effort: any failure reads as a miss. */
const catalogPersist: CatalogPersist = {
  async read(market) {
    const store = (globalThis as {caches?: {default?: Cache}}).caches?.default;
    const res = await store?.match(`https://catalog.opendrone.internal/${market}`);
    if (!res) return null;
    return {fetchedAt: Number(res.headers.get('x-fetched-at')), catalog: (await res.json()) as Catalog};
  },
  async write(market, catalog, fetchedAt) {
    const store = (globalThis as {caches?: {default?: Cache}}).caches?.default;
    await store?.put(
      `https://catalog.opendrone.internal/${market}`,
      new Response(JSON.stringify(catalog), {
        headers: {'cache-control': 'max-age=300', 'x-fetched-at': String(fetchedAt)},
      }),
    );
  },
};

/**
 * `dealer`: the session carries an applied wholesale code (`DEALER_SESSION_KEY`).
 * Outside the EU (and outside the US, which has its own partner) such a buyer
 * is offered batch 1 stock too; the express checkout checks the code again.
 */
export function createCatalogClient({
  env,
  request,
  dealer = false,
  waitUntil,
  timing,
}: {
  env: Env;
  request?: Request;
  dealer?: boolean;
  waitUntil?: (p: Promise<unknown>) => void;
  timing?: Timings;
}): CatalogClient {
  if (appCommerceEnabled(env)) return appCatalogClient(env);
  const shopify = (market: string) => (market === 'default' ? fetchShopifyCatalog(env) : fetchShopifyCatalog(env, fetch, market));
  const memo = async (market = 'default') => {
    if (!timing) return memoCatalog(market, () => shopify(market), Date.now, waitUntil, catalogPersist);
    // `shopify` only for a read this request waited on: a refresh behind the
    // response is still running when the memo answers, so it is not counted.
    let read: {start: number; end?: number} | undefined;
    const load = () => {
      const start = performance.now();
      read = {start};
      return shopify(market).finally(() => {
        if (read) read.end = performance.now();
      });
    };
    try {
      return await timing.time('catalog', () => memoCatalog(market, load, Date.now, waitUntil, catalogPersist));
    } finally {
      if (read?.end !== undefined) timing.record('shopify', read.end - read.start);
    }
  };
  // Pages may show paid counts up to PAGE_COUNTS_MAX_MS old, refreshed behind the response; live, fresh and
  // recent use the one-minute counts.
  const cached = catalogReader(env, request, dealer, memo, waitUntil, timing, PAGE_COUNTS_MAX_MS);
  const live = catalogReader(env, request, dealer, memo, waitUntil, timing);
  const read = (market = 'default') =>
    market === 'default' ? fetchShopifyCatalog(env) : fetchShopifyCatalog(env, fetch, market);
  // A fresh read is kept in the memo too, so the cart loader right after a
  // Ship to switch can reuse it (`recent`).
  const fresh = catalogReader(env, request, dealer, (market = 'default') => readAndRemember(market, () => read(market)));
  const recent = catalogReader(env, request, dealer, (market = 'default') => recentCatalog(market, REPLAN_REUSE_MS, () => read(market)));
  return {...cached, fresh, recent, live};
}

function catalogReader(
  env: Env,
  request: Request | undefined,
  dealer: boolean,
  load: (market?: string) => Promise<Catalog>,
  waitUntil?: (p: Promise<unknown>) => void,
  timing?: Timings,
  countsMaxAgeMs?: number,
): CatalogReader {
  const region = buyerRegion(request, env);
  const country = request ? shipCountryForRequest(request) ?? undefined : undefined;
  const get = async () => withCampaign(env, await load('default'), 'EU', false, waitUntil, timing, countsMaxAgeMs);
  // A wholesale buyer (`dealer`) outside the EU and the US buys from Belgian
  // stock too, on every surface that plans for a region: the cart page, the
  // add, the Ship to switch and checkout, not only the express Buy now.
  const forRegion = async (target: Region, destination = country, exportStock = dealer && isInternationalRegion(target)): Promise<Catalog> => {
    if (target === 'EU') return get();
    if (isInternationalRegion(target) && !destination) throw new Error('catalog: international destination missing');
    const [catalog, market] = await Promise.all([
      load('default'),
      load(target === 'US' ? 'US' : destination!).catch((error: unknown) => {
        console.error(
          '[catalog] destination market prices unavailable, closing destination sales',
          error instanceof Error ? error.message : error,
        );
        return null;
      }),
    ]);
    const campaign = await withCampaign(env, catalog, target, exportStock && target !== 'US', waitUntil, timing, countsMaxAgeMs);
    return target === 'US' ? withMarketPrices(campaign, market, CAMPAIGN) : withInternationalPrices(campaign, market);
  };
  // The Buy now lane only where the visitor's region has it (region.ts
  // `lanes.buyNow`): an EU country, never an unknown one. Without a request
  // (sitemap, feeds) the catalog is the EU one, unchanged.
  const buyNowLane = request ? resolveRegion(request, usSalesRate(env) != null).lanes.buyNow : true;
  // A wholesale buyer outside the EU and the US keeps the Buy now lane.
  const dealerLane = dealer && isInternationalRegion(region);
  return {get, region, forRegion, forBuyer: async () => {
    const catalog = await forRegion(region, country, dealerLane);
    return buyNowLane || dealerLane ? catalog : withoutBuyNow(catalog);
  }};
}
