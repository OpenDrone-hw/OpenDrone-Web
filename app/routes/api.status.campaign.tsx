import type {Route} from './+types/api.status.campaign';
import {CAMPAIGN} from '~/lib/catalog-client';
import type {UnitRuns} from '~/lib/preorder-campaign';
import {fetchPreorderOrders, holdHealth, type OverfullBatch} from '~/lib/preorder-fulfilment';
import {preorderHoldsEnabled} from '~/lib/preorder-ops';
import {opsStatus} from '~/lib/preorder-ops-status';
import {paidUnitRuns, sumRuns} from '~/lib/shopify-orders';
import {appCommerceEnabled} from '~/lib/commerce/app-api';
import {appCampaignStatus} from '~/lib/commerce/app-campaign-status';
import {priceTierWritesEnabled, syncPriceTiers} from '~/lib/shopify-price-tier';
import {constantTimeEqual} from '~/lib/support/tokens';
import {campaignHttpStatus, skuHealth} from '~/lib/campaign-health';

/**
 * Campaign health for an uptime monitor: `GET /api/status/campaign`.
 *
 * - `skus`: per campaign SKU, whether the storefront sells it (`open`) and
 *   its availability word. A SKU closes when the paid counts cannot be read
 *   or Shopify still prices it under its step, so `closed` on a SKU that
 *   should sell is the thing to alert on (`allOpen: false`). A cancelled SKU
 *   (`cancelled` in `content/preorders.json`) is still listed, marked
 *   `cancelled: true`, but never makes `allOpen` false.
 * - `paidCounts`: whether the Admin API answered, read now.
 * - `priceSync`: whether the Worker writes steps, and the SKUs whose Shopify
 *   price is not yet at its step (a dry run, read now).
 * - `holds`: read now, the paid orders the hold planner
 *   (`planPreorderHolds`) says need a fulfillment hold they do not have
 *   (`unheld`), and the batches whose `batch:SKU:N` tags carry more units
 *   than the batch has (`overfull`). `error` when the orders could not be
 *   read; `unheld` is then null. `holdsOk` is false on any of the three.
 * - `lastRuns`: the last webhook or scheduled run of each job seen by this
 *   Worker isolate, with its time and error. Best effort: another isolate
 *   may have run later.
 *
 * No secrets, no order or customer data, but the paid counts are sales
 * figures: the body above needs `Authorization: Bearer
 * <CAMPAIGN_STATUS_TOKEN>`. Without it (or with the secret unset) the answer
 * is only `checkedAt` and `allOpen`, with the same status code. Never
 * cached by the browser; the hold check is reused for a minute per isolate. Answers 200 when every live SKU is open and `holdsOk`, and 503
 * otherwise, so a plain HTTP check can alert on it without the token.
 */

const NO_STORE = {'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex'};

/** The hold check reads every campaign order from the Admin API, which the
 *  webhook and the cron also draw on. A public endpoint must not spend that
 *  budget per request, so each isolate reuses its last answer for a minute. */
const HOLDS_FRESH_MS = 60_000;
let holdsMemo: {at: number; unheld: number; overfull: OverfullBatch[]} | null = null;

async function readHoldHealth(env: Parameters<typeof fetchPreorderOrders>[0]) {
  if (holdsMemo && Date.now() - holdsMemo.at < HOLDS_FRESH_MS) return holdsMemo;
  const health = holdHealth(await fetchPreorderOrders(env, CAMPAIGN.countFrom), CAMPAIGN);
  holdsMemo = {at: Date.now(), ...health};
  return holdsMemo;
}

function message(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).replace(/\s+/g, ' ').slice(0, 200);
}

function authorized(request: Request, secret: string | undefined): boolean {
  const given = /^Bearer\s+(.+)$/i.exec(request.headers.get('Authorization') ?? '')?.[1]?.trim() ?? '';
  return Boolean(secret && given && constantTimeEqual(given, secret));
}

export async function loader({request, context}: Route.LoaderArgs) {
  const full = await campaignStatus(context);
  if (authorized(request, context.env.CAMPAIGN_STATUS_TOKEN)) return full;
  const {checkedAt, allOpen} = (await full.json()) as {checkedAt: string; allOpen: boolean};
  return Response.json({checkedAt, allOpen}, {status: full.status, headers: NO_STORE});
}

async function campaignStatus(context: Route.LoaderArgs['context']) {
  const env = context.env;
  const checkedAt = new Date().toISOString();
  const skus = Object.keys(CAMPAIGN.skus);
  const cancelled = CAMPAIGN.cancelled ?? [];

  // App mode (COMMERCE_SOURCE=app): report from the app's catalog snapshot and never call Shopify. The holds and the
  // price dry run are Shopify-only and say so. 503 only when a live SKU is not open, which includes the app not answering.
  if (appCommerceEnabled(env)) {
    let catalog = null;
    let error: string | null = null;
    try {
      catalog = await context.catalog.get();
    } catch (e) {
      error = message(e);
    }
    const status = appCampaignStatus(catalog, error, skus, cancelled);
    return Response.json(
      {
        checkedAt,
        mode: 'app',
        allOpen: status.allOpen,
        catalog: status.catalog,
        skus: status.skus,
        paidCounts: status.paidCounts,
        priceSync: {notUsed: 'not used in app mode'},
        holdsOk: true,
        holds: {notUsed: 'not used in app mode'},
        lastRuns: opsStatus(),
      },
      {status: campaignHttpStatus(status.allOpen, true), headers: NO_STORE},
    );
  }

  let catalogError: string | null = null;
  const availability = new Map<string, string>();
  let countsVerified: boolean | null = null;
  try {
    const catalog = await context.catalog.live.get();
    countsVerified = catalog.campaign_counts === undefined ? null : catalog.campaign_counts === 'verified';
    for (const product of catalog.products) {
      for (const variant of product.variants) {
        if (CAMPAIGN.skus[variant.sku]) availability.set(variant.sku, variant.availability);
      }
    }
  } catch (error) {
    catalogError = message(error);
  }

  let runs: Record<string, UnitRuns> | null = null;
  let units: Record<string, number> | null = null;
  let countsError: string | null = null;
  try {
    runs = await paidUnitRuns(env, CAMPAIGN.countFrom, new Set(skus), fetch, Date.now, CAMPAIGN);
    units = sumRuns(runs);
  } catch (error) {
    countsError = message(error);
  }

  const writesEnabled = priceTierWritesEnabled(env);
  let pending: string[] | null = null;
  let priceError: string | null = null;
  if (runs) {
    try {
      const plan = await syncPriceTiers(env, CAMPAIGN, runs, {apply: false});
      pending = plan.changed.map((change) => change.sku);
    } catch (error) {
      priceError = message(error);
    }
  }

  let unheld: number | null = null;
  let overfull: OverfullBatch[] = [];
  let holdsError: string | null = null;
  try {
    ({unheld, overfull} = await readHoldHealth(env));
  } catch (error) {
    holdsError = message(error);
  }
  const holdsOk = holdsError === null && unheld === 0 && overfull.length === 0;

  const {skus: skuStatus, allOpen} = skuHealth(skus, cancelled, (sku) => ({
    word: availability.get(sku) ?? null,
    ordered: units ? (units[sku] ?? 0) : null,
  }));

  return Response.json(
    {
      checkedAt,
      allOpen,
      catalog: {ok: catalogError === null, error: catalogError, countsVerified},
      skus: skuStatus,
      paidCounts: {ok: countsError === null, error: countsError},
      priceSync: {writesEnabled, pending, error: priceError},
      holdsOk,
      holds: {enabled: preorderHoldsEnabled(env), unheld, overfull, error: holdsError},
      lastRuns: opsStatus(),
    },
    {status: campaignHttpStatus(allOpen, holdsOk), headers: NO_STORE},
  );
}
