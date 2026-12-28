/**
 * Hold paid preorder orders until their batch ships, and tag them by batch.
 *
 * A paid order with any line carrying the `Preorder` line attribute (the
 * ship promise the cart wrote, `PREORDER_ATTRIBUTE` in
 * `shopify-storefront.ts`), or with a live line of a SKU listed in
 * `content/preorders.json` (`skus` or `shipsWith`, so an admin, draft or
 * edited order that takes a batch slot is held too), gets:
 *
 * - a fulfillment hold (reason OTHER, handle `opendrone-preorder`) on each
 *   open fulfillment order, with a note naming the batch and its promise, so
 *   the bpost plugin does not import it for a label before the batch exists;
 * - the order tag `preorder` and one tag per campaign SKU batch its units
 *   fall into, e.g. `batch:OPENFC-LITE-2020:1`.
 *
 * Batches follow the campaign count (`shopify-orders.ts`): counted orders in
 * creation order, each unit of a line's `currentQuantity` taking the first
 * batch of its SKU with room that serves the order's region (its shipping
 * country: EU, US or INT, `regionOf`). A non-EU unit never takes an EU-only batch.
 * A line that runs over a batch boundary gets both batch tags. A SKU
 * that ships with another (`shipsWith` in `content/preorders.json`) takes
 * the lead SKU's batch tag: its pinned batch, or the batch the lead's next
 * unit fell into when the order was placed. It adds no units to the lead.
 * One with `stock` counts its own EU units: those past its stock take the
 * `after` batch tag. A US unit never takes stock (`shipsWithBatch`). Any
 * other SKU on a US line (`_ship_region` US) follows `usStock` the same way,
 * so an in-stock item bought for the US takes that batch's tag.
 *
 * An order whose shipping region differs from the region a preorder line's
 * promise was computed for (the hidden `_ship_region` line attribute, US;
 * absent means EU) also gets `promise-mismatch`, for manual follow-up. So
 * does an order tagged now whose line was promised another batch than the
 * one it is allocated (`batchPromiseMismatch`): a buyer who paid at the
 * paid-batch boundary while the last units went to someone else. No
 * customer mail is sent.
 *
 * Every paid order shipping to the US with a line that is not assigned to a
 * batch serving the US (in-stock items and other lines without a campaign
 * batch included, `Preorder` property or not) is held and tagged
 * `us-review`: a buyer can type a US address in Shopify checkout for an EU
 * cart. `planRelease` never releases it; it is followed up by hand.
 *
 * Idempotent: the `preorder` tag marks an order as done, and a fulfillment
 * order that already carries the `opendrone-preorder` hold is not held
 * again. The hold is written before the tags, so a failed tag write is
 * retried on the next pass without a second hold. Once
 * `scripts/release-batch.mjs` releases a hold, the tag keeps this module
 * from holding the order again.
 *
 * The Admin token needs `read_orders`, `write_merchant_managed_fulfillment_orders`
 * and `write_orders` (for the tags).
 *
 * Kept free of worker APIs and path aliases so node:test and the scripts
 * (`node --experimental-strip-types`) can load it.
 */

import {batchOfferOf} from './catalog.ts';
import {STOCK_SHIP_WORKING_DAYS} from './geo-availability.ts';
import {
  allocateUnit,
  batchOfUnit,
  configSoldUnder,
  grandfatheredPaidLine,
  lineAllocationRegion,
  REGIONS,
  regionOf,
  sellableUnits,
  servesRegion,
  shipsOnlyWithPaid,
  preorderChoiceLine,
  shipsWithBatch,
  usStockRule,
  type CampaignConfig,
  type Region,
  type ShipsWith,
} from './preorder-campaign.ts';

const DEFAULT_ADMIN_API_VERSION = '2026-07';
const PAGE_SIZE = 100;
const MAX_PAGES = 50;
const COUNTED_STATES = new Set(['PAID', 'PARTIALLY_REFUNDED']);
const HOLDABLE_STATES = new Set(['OPEN', 'ON_HOLD']);
const NOTE_LIMIT = 255;

/** Same key as `PREORDER_ATTRIBUTE` in `shopify-storefront.ts` (a test pins it). */
export const PREORDER_LINE_ATTRIBUTE = 'Preorder';
/** Same key as `SHIP_REGION_ATTRIBUTE` in `shopify-storefront.ts` (a test
 *  pins it): the region a line's promise was computed for, set on US lines. */
export const SHIP_REGION_LINE_ATTRIBUTE = '_ship_region';
/** Same key as `BATCH_ATTRIBUTE` in `shopify-storefront.ts` (a test pins
 *  it): `SKU:N`, the lead SKU and batch a line's promise was computed for. */
export const BATCH_LINE_ATTRIBUTE = '_batch';
/** Same key as `PREORDER_OWN_ATTRIBUTE` in `shopify-storefront.ts` (a test
 *  pins it): a line's own promise while `Preorder` carries the mixed wording. */
export const PREORDER_OWN_LINE_ATTRIBUTE = '_preorder_own';
/** Same key as `SHIP_PROMISE_ATTRIBUTE` in `shopify-storefront.ts` (a test
 *  pins it): the hidden promise of an EU line sold from batch 1 stock, which
 *  carries no `Preorder` attribute. Read wherever `Preorder` is read. */
export const SHIP_PROMISE_LINE_ATTRIBUTE = '_ship_promise';
/** Order tag for an order shipping to another region than its promise, or
 *  allocated another batch than its line promised. */
export const PROMISE_MISMATCH_TAG = 'promise-mismatch';
/** Order tag for a US order with a line that no US-serving batch carries
 *  (an in-stock item, a non-campaign SKU): held for manual follow-up. */
export const US_REVIEW_TAG = 'us-review';
export const INT_REVIEW_TAG = 'international-review';
/** Order tag of a reviewer kit: the one non-EU order a batch release may ship
 *  (Kristian's batch-1 exception, 2026-12-01). Every other non-EU order waits. */
export const REVIEW_KIT_TAG = 'review-kit';
/** What a non-EU order waits for in a batch-1 release plan: standing rule, a
 *  non-EU order ships with the March batch (2 and later), never with batch 1
 *  (the 2026-11-27 batch-1 release reopened US orders tagged only batch 1). */
export const NON_EU_WAIT = 'non-eu';
/** UK gross payments require accountant review while the VAT number is pending. */
export const UK_VAT_REVIEW_TAG = 'uk-vat-review';
/** Order tag for a shipping order the buyer collects at the Leuven pickup
 *  location instead: Shopify cannot switch it to pickup, so it stays held
 *  and is handed over with the buyer's pickup order. */
export const PICKUP_TAG = 'pickup-leuven';
/** Order tag that marks an order as held and tagged by this module. */
export const PREORDER_TAG = 'preorder';
/** Order tag for an EU order that ships now from paid batch 1 stock
 *  (`shipsFromEuStock`): tagged once with its batch tags, never held. Like
 *  `preorder`, it marks the order done. */
export const EU_STOCK_TAG = 'eu-stock';
/** Hold handle: one per app per fulfillment order, so it doubles as the marker. */
export const PREORDER_HOLD_HANDLE = 'opendrone-preorder';

export type AdminEnv = Pick<
  Env,
  'SHOPIFY_STORE_DOMAIN' | 'SHOPIFY_ADMIN_API_TOKEN' | 'SHOPIFY_ADMIN_API_VERSION'
>;

export const PREORDER_ORDERS_QUERY = `#graphql
  query OpenDronePreorderOrders($first: Int!, $after: String, $query: String!) {
    orders(first: $first, after: $after, query: $query, sortKey: CREATED_AT) {
      pageInfo { hasNextPage endCursor }
      nodes {
        id
        name
        createdAt
        test
        cancelledAt
        displayFinancialStatus
        tags
        email
        customerLocale
        shippingAddress { countryCodeV2 }
        lineItems(first: 100) {
          pageInfo { hasNextPage }
          nodes { sku name variantTitle currentQuantity customAttributes { key value } }
        }
        fulfillmentOrders(first: 10) {
          nodes { id status fulfillBy fulfillmentHolds { id handle reasonNotes } }
        }
      }
    }
  }
`;

export const HOLD_MUTATION = `#graphql
  mutation OpenDronePreorderHold($id: ID!, $fulfillmentHold: FulfillmentOrderHoldInput!) {
    fulfillmentOrderHold(id: $id, fulfillmentHold: $fulfillmentHold) {
      userErrors { field message }
    }
  }
`;

export const RELEASE_MUTATION = `#graphql
  mutation OpenDronePreorderRelease($id: ID!, $holdIds: [ID!]) {
    fulfillmentOrderReleaseHold(id: $id, holdIds: $holdIds) {
      fulfillmentOrder { id status }
      userErrors { field message }
    }
  }
`;

export const DEADLINE_MUTATION = `#graphql
  mutation OpenDronePreorderDeadline($ids: [ID!]!, $deadline: DateTime!) {
    fulfillmentOrdersSetFulfillmentDeadline(fulfillmentOrderIds: $ids, fulfillmentDeadline: $deadline) {
      userErrors { field message }
    }
  }
`;

export const TAGS_ADD_MUTATION = `#graphql
  mutation OpenDronePreorderTags($id: ID!, $tags: [String!]!) {
    tagsAdd(id: $id, tags: $tags) {
      userErrors { field message }
    }
  }
`;

export type PreorderOrder = {
  id: string;
  name: string;
  createdAt: string;
  test: boolean;
  cancelledAt: string | null;
  displayFinancialStatus: string;
  tags: string[];
  email: string | null;
  customerLocale: string | null;
  shippingAddress?: {countryCodeV2: string | null} | null;
  lineItems: {
    pageInfo: {hasNextPage: boolean};
    nodes: Array<{
      sku: string | null;
      name: string;
      /** The variant title as the order recorded it ("20×20 / Buy now"). */
      variantTitle?: string | null;
      currentQuantity: number;
      customAttributes: Array<{key: string; value: string | null}>;
    }>;
  };
  fulfillmentOrders: {
    nodes: Array<{
      id: string;
      status: string;
      /** The fulfillment deadline Shopify shows as "Fulfill by". */
      fulfillBy?: string | null;
      fulfillmentHolds: Array<{id: string; handle: string | null; reasonNotes: string | null}>;
    }>;
  };
};

/** One campaign batch an order line's units fall into. `sku` is the
 *  campaign SKU the batch belongs to; `item` is the line's own SKU when it
 *  ships with that one. */
export type LineBatch = {sku: string; batch: number; units: number; shipPromise: string; item?: string};

export type HoldPlan = {
  orderId: string;
  orderName: string;
  /** Tags to add, `preorder` first. */
  tags: string[];
  /** Fulfillment orders that still need the preorder hold. */
  hold: string[];
  note: string;
  batches: LineBatch[];
};

/** Held preorder fulfillment orders whose deadline moves to the ship-by date. */
export type DeadlinePlan = {deadline: string; ids: string[]};

export type HoldSync = {
  planned: HoldPlan[];
  deadlines: DeadlinePlan[];
  applied: boolean;
  /** Order name to what failed; the next pass retries it. */
  errors: Record<string, string>;
};

export function adminEndpoint(env: AdminEnv): {url: string; token: string} {
  const domain = env.SHOPIFY_STORE_DOMAIN?.trim().toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/\/+$/, '');
  const token = env.SHOPIFY_ADMIN_API_TOKEN?.trim();
  if (!domain || !token || !/^[a-z0-9][a-z0-9.-]*\.myshopify\.com$/.test(domain)) {
    throw new Error('preorder fulfilment: Admin API is not configured');
  }
  const version = env.SHOPIFY_ADMIN_API_VERSION?.trim() || DEFAULT_ADMIN_API_VERSION;
  if (!/^\d{4}-(01|04|07|10)$/.test(version)) {
    throw new Error('preorder fulfilment: invalid Admin API version');
  }
  return {url: `https://${domain}/admin/api/${version}/graphql.json`, token};
}

type AdminBody<T> = {
  data?: T;
  errors?: Array<{message?: string; extensions?: {code?: string}}>;
  extensions?: {cost?: {requestedQueryCost?: number; throttleStatus?: {currentlyAvailable?: number; restoreRate?: number}}};
};

/** Retries of a THROTTLED response before it fails. */
const THROTTLE_RETRIES = 4;

/** How long until the bucket holds the query's cost again
 *  (`extensions.cost.throttleStatus`), 0.25 to 5 s; without it a growing wait. */
export function throttleWaitMs(body: Pick<AdminBody<unknown>, 'extensions'>, attempt: number): number {
  const cost = body.extensions?.cost;
  const need = (cost?.requestedQueryCost ?? 0) - (cost?.throttleStatus?.currentlyAvailable ?? 0);
  const rate = cost?.throttleStatus?.restoreRate ?? 0;
  const ms = rate > 0 && need > 0 ? Math.ceil((need / rate) * 1000) : 1000 * (attempt + 1);
  return Math.min(5000, Math.max(250, ms));
}

/** One Admin GraphQL call. A THROTTLED answer is retried after the wait the
 *  cost extension names (`throttleWaitMs`); any other error throws. */
export async function adminGraphql<T>(
  env: AdminEnv,
  query: string,
  variables: Record<string, unknown>,
  fetcher: typeof fetch = fetch,
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
): Promise<T> {
  const {url, token} = adminEndpoint(env);
  let body: AdminBody<T> = {};
  for (let attempt = 0; ; attempt += 1) {
    const response = await fetcher(url, {
      method: 'POST',
      headers: {'Content-Type': 'application/json', 'X-Shopify-Access-Token': token},
      body: JSON.stringify({query, variables}),
      redirect: 'manual',
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) throw new Error(`preorder fulfilment: Admin API returned ${response.status}`);
    body = (await response.json()) as AdminBody<T>;
    // Shopify rejects a throttled request before running it, so a retry never
    // runs a mutation twice.
    const throttled = body.errors?.some((e) => e.extensions?.code === 'THROTTLED' || e.message === 'Throttled');
    if (!throttled || attempt >= THROTTLE_RETRIES) break;
    await sleep(throttleWaitMs(body, attempt));
  }
  if (body.errors?.length) {
    throw new Error(`preorder fulfilment: ${String(body.errors[0]?.message ?? 'GraphQL error').slice(0, 200)}`);
  }
  if (!body.data) throw new Error('preorder fulfilment: no data');
  return body.data;
}

/** Every order created on or after `countFrom`, oldest first. */
export async function fetchPreorderOrders(
  env: AdminEnv,
  countFrom: string,
  fetcher: typeof fetch = fetch,
): Promise<PreorderOrder[]> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(countFrom)) {
    throw new Error('preorder fulfilment: countFrom must be YYYY-MM-DD');
  }
  const orders: PreorderOrder[] = [];
  let after: string | null = null;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const data: {
      orders: {pageInfo: {hasNextPage: boolean; endCursor: string | null}; nodes: PreorderOrder[]};
    } = await adminGraphql(
      env,
      PREORDER_ORDERS_QUERY,
      {first: PAGE_SIZE, after, query: `created_at:>=${countFrom}`},
      fetcher,
    );
    for (const order of data.orders.nodes) {
      if (order.lineItems.pageInfo.hasNextPage) {
        throw new Error(`preorder fulfilment: order ${order.name} has more than 100 lines`);
      }
      orders.push(order);
    }
    if (!data.orders.pageInfo.hasNextPage) return orders;
    after = data.orders.pageInfo.endCursor;
    if (!after) throw new Error('preorder fulfilment: pagination cursor is missing');
  }
  throw new Error('preorder fulfilment: more orders than the page limit');
}

/** Paid, not cancelled, not a test: the same orders the campaign counts. */
export function isCountedOrder(order: Pick<PreorderOrder, 'test' | 'cancelledAt' | 'displayFinancialStatus'>): boolean {
  return !order.test && !order.cancelledAt && COUNTED_STATES.has(order.displayFinancialStatus);
}

type OrderLine = PreorderOrder['lineItems']['nodes'][number];

function lineAttribute(line: OrderLine, key: string): string | null {
  return line.customAttributes.find((a) => a.key === key)?.value?.trim() || null;
}

/** The promise the cart wrote: `Preorder`, or the hidden `_ship_promise`
 *  of an EU stock line (the same text `Preorder` carried before). */
function linePromise(line: OrderLine): string | null {
  return lineAttribute(line, PREORDER_LINE_ATTRIBUTE) ?? lineAttribute(line, SHIP_PROMISE_LINE_ATTRIBUTE);
}

function hasPromise(line: OrderLine): boolean {
  return linePromise(line) !== null;
}

/** A live line of a SKU `content/preorders.json` lists (`skus` or `shipsWith`). */
function isCampaignLine(line: OrderLine, config: Pick<CampaignConfig, 'skus' | 'shipsWith'>): boolean {
  const sku = line.sku?.trim();
  return Boolean(sku) && line.currentQuantity > 0 && Boolean(config.skus[sku!] || config.shipsWith?.[sku!]);
}

/** An order with a preorder promise on any line or, given `config`, a live
 *  line of a campaign SKU: an admin, draft or edited order carries no
 *  `Preorder` attribute but takes a batch slot all the same. */
export function isPreorderOrder(order: PreorderOrder, config?: Pick<CampaignConfig, 'skus' | 'shipsWith'>): boolean {
  return order.lineItems.nodes.some((line) => hasPromise(line) || (config ? isCampaignLine(line, config) : false));
}

export {batchOfUnit};

export function batchTag(sku: string, batch: number): string {
  return `batch:${sku}:${batch}`;
}

/** Parse `batch:SKU:N`, or null. */
export function parseBatchTag(tag: string): {sku: string; batch: number} | null {
  const match = /^batch:([A-Za-z0-9-]+):(\d+)$/.exec(tag.trim());
  return match ? {sku: match[1], batch: Number(match[2])} : null;
}

/** The region an order ships to, from its shipping address. */
export function orderRegion(order: Pick<PreorderOrder, 'shippingAddress'>): Region {
  return regionOf(order.shippingAddress?.countryCodeV2);
}

/** The region recorded by the preorder line, with EU as the historical default. */
function lineRegion(line: PreorderOrder['lineItems']['nodes'][number]): Region {
  const value = line.customAttributes.find((a) => a.key === SHIP_REGION_LINE_ATTRIBUTE)?.value;
  return REGIONS.includes(value as Region) ? value as Region : 'EU';
}

/** True when a preorder line's promise was computed for another region
 *  than the order ships to. */
export function promiseMismatch(order: PreorderOrder): boolean {
  const region = orderRegion(order);
  return order.lineItems.nodes.some((line) => hasPromise(line) && !recordedFor(lineRegion(line), region));
}

/** True when a line recorded for `recorded` may ship to `region`: the same
 *  region, or an INT line to GB/CH/NO (NEAR), which the cart recorded as INT
 *  before NEAR existed and which ships through the same international market. */
function recordedFor(recorded: Region, region: Region): boolean {
  return recorded === region || (recorded === 'INT' && region === 'NEAR');
}

/** The region a line's units fill the batches in (`lineAllocationRegion`). */
function lineFillRegion(config: CampaignConfig, line: PreorderOrder['lineItems']['nodes'][number], region: Region): Region {
  return lineAllocationRegion(region, grandfatheredPaidLine(config, {sku: line.sku, attributes: line.customAttributes}));
}

/** Parse a `_batch` line attribute, `SKU:N`, or null. */
export function parseBatchAttribute(value: string | null | undefined): {sku: string; batch: number} | null {
  return value ? parseBatchTag(`batch:${value.trim()}`) : null;
}

/**
 * True when a live preorder line was promised another batch than the one
 * its units are allocated (`orderBatches`, from `assignBatches`). The
 * promised batch is the `_batch` line attribute the cart writes. A line
 * without it (added before the attribute existed) is compared by its own
 * promise text against each batch's promise, as the order was sold
 * (`configSoldUnder`): a mismatch only when the text names another batch of
 * the lead SKU, never when it names none. An order that also holds a line
 * outside paid stock ships whole in March (`shipsOnlyWithPaid`): a line
 * promised a paid batch is not a mismatch when the rule moved it, since the
 * cart showed the whole parcel's March date.
 */
/** An order's lines as `shipsOnlyWithPaid` reads them: a board bought as a
 *  pre-order (`preorderChoiceLine`) makes the whole order a March order. */
function paidCheckLines(order: Pick<PreorderOrder, 'createdAt' | 'lineItems'>, config: Pick<CampaignConfig, 'choiceFrom'>) {
  return order.lineItems.nodes.map((l) => ({sku: l.sku, quantity: l.currentQuantity, preorder: preorderChoiceLine(config, l, order.createdAt)}));
}

/** True for a line of a board's `Buy now` variant: sold as batch 1 stock at retail. */
function buyNowLine(line: {variantTitle?: string | null}): boolean {
  return batchOfferOf(line.variantTitle ?? '') === 'buy_now';
}

export function batchPromiseMismatch(order: PreorderOrder, orderBatches: LineBatch[], config: CampaignConfig): boolean {
  const sold = configSoldUnder(config, order.createdAt);
  const textOf = (sku: string, batch: number) => sold.skus[sku]?.batches[batch - 1]?.ships?.trim() || sold.pendingShips;
  const march = !shipsOnlyWithPaid(config, paidCheckLines(order, config));
  return order.lineItems.nodes.some((line) => {
    if (!(line.currentQuantity > 0) || !hasPromise(line)) return false;
    const sku = line.sku?.trim();
    if (!sku) return false;
    const mine = orderBatches.filter((b) => (b.item ?? b.sku) === sku);
    if (!mine.length) return false;
    // A `Buy now` unit outside batch 1 stock: the site never sells that (the
    // cart refuses it with a March line), so the order came another way.
    if (buyNowLine(line) && mine.some((b) => !sold.skus[b.sku]?.batches[b.batch - 1]?.paid)) return true;
    const promised = parseBatchAttribute(lineAttribute(line, BATCH_LINE_ATTRIBUTE));
    if (promised && march && sold.skus[promised.sku]?.batches[promised.batch - 1]?.paid) return false;
    if (promised) return mine.some((b) => b.sku !== promised.sku || b.batch !== promised.batch);
    const own = lineAttribute(line, PREORDER_OWN_LINE_ATTRIBUTE) ?? linePromise(line);
    if (mine.every((b) => textOf(b.sku, b.batch) === own)) return false;
    if (march && mine.some((b) => (sold.skus[b.sku]?.batches ?? []).some((e, i) => e.paid && textOf(b.sku, i + 1) === own))) return false;
    return mine.some((b) => (sold.skus[b.sku]?.batches ?? []).some((_, i) => textOf(b.sku, i + 1) === own));
  });
}

/** A batch holding more units, by the order tags, than it has. */
export type OverfullBatch = {sku: string; batch: number; units: number; tagged: number};

/**
 * Batches with a fixed size (every batch but an open-ended last funding
 * target) that hold more units than the batch sells (`sellableUnits`:
 * reserved units are not for sale). An order still waiting counts by the
 * allocation (`orderBatchesNow`); an order that took stock (`eu-stock`) or
 * one the allocation does not cover counts by its `batch:SKU:N` tags, which
 * are written once, so stock that left while a late-indexed or edited order
 * now takes its place shows here. Such an order's units of the SKU count
 * toward a tagged batch by the allocation when it agrees, else all of them
 * (the tag is all that is known). Accessory units never count: they add
 * nothing to the lead.
 */
export function overfullBatches(orders: PreorderOrder[], config: CampaignConfig): OverfullBatch[] {
  const allocated = assignBatches(orders, config);
  const tagged = new Map<string, number>();
  for (const order of orders) {
    if (!isCountedOrder(order)) continue;
    const mine = allocated.get(order.id) ?? [];
    if (allocationDecides(order, allocated)) {
      for (const b of mine) {
        if (b.item) continue;
        const tag = batchTag(b.sku, b.batch);
        tagged.set(tag, (tagged.get(tag) ?? 0) + b.units);
      }
      continue;
    }
    for (const tag of new Set(order.tags)) {
      const parsed = parseBatchTag(tag);
      if (!parsed || !config.skus[parsed.sku]) continue;
      const agreed = mine.find((b) => b.sku === parsed.sku && b.batch === parsed.batch && !b.item);
      const units = agreed
        ? agreed.units
        : order.lineItems.nodes
            .filter((l) => l.sku?.trim() === parsed.sku && l.currentQuantity > 0)
            .reduce((sum, l) => sum + l.currentQuantity, 0);
      tagged.set(tag, (tagged.get(tag) ?? 0) + units);
    }
  }
  const out: OverfullBatch[] = [];
  for (const [sku, entry] of Object.entries(config.skus)) {
    const last = entry.batches.length - 1;
    entry.batches.forEach((b, i) => {
      if (i === last && !b.paid) return;
      const units = tagged.get(batchTag(sku, i + 1)) ?? 0;
      if (units > sellableUnits(b)) out.push({sku, batch: i + 1, units: sellableUnits(b), tagged: units});
    });
  }
  return out;
}

/**
 * The campaign batches of every counted order, walking orders oldest first
 * so batch numbers agree with the campaign meter. Each unit takes the first
 * batch with room that serves the order's shipping region. Keyed by order id.
 */
export function assignBatches(
  orders: PreorderOrder[],
  config: CampaignConfig,
): Map<string, LineBatch[]> {
  /** Units in each batch per campaign SKU, as allocated so far. */
  const fills: Record<string, number[]> = {};
  /** EU units of a SKU that ships from limited stock. */
  const euStock: Record<string, number> = {};
  const result = new Map<string, LineBatch[]>();
  const sorted = [...orders].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  for (const order of sorted) {
    if (!isCountedOrder(order)) continue;
    const region = orderRegion(order);
    const found: LineBatch[] = [];
    // An order with a line that does not ship with paid stock ships whole in
    // March: none of its units takes a paid batch or stock on hand.
    const march = !shipsOnlyWithPaid(
      config,
      paidCheckLines(order, config),
      euStock,
    );
    // The lead counts as the storefront showed them when the order was placed.
    const before: Record<string, number[]> = Object.fromEntries(
      Object.entries(fills).map(([sku, fill]) => [sku, [...fill]]),
    );
    for (const line of order.lineItems.nodes) {
      const sku = line.sku?.trim();
      // A non-EU line with a recorded destination (`_ship_region` US or INT) that
      // the campaign does not list ships with the `usStock` batch. Without
      // that line attribute an unlisted SKU stays unassigned and under review.
      const rule = sku
        ? (config.shipsWith?.[sku] ?? (lineRegion(line) !== 'EU' ? usStockRule(config, sku, region) : null) ?? undefined)
        : undefined;
      if (sku && rule && config.skus[rule.sku] && line.currentQuantity > 0) {
        const lead = config.skus[rule.sku].batches;
        const add = (batch: number, units: number) => {
          if (units <= 0) return;
          const ships = lead[batch - 1]?.ships?.trim() || config.pendingShips;
          const existing = found.find((b) => b.sku === rule.sku && b.batch === batch && b.item === sku);
          if (existing) existing.units += units;
          else found.push({sku: rule.sku, batch, units, shipPromise: ships, item: sku});
        };
        // The batch the lead's next unit for this region fell into.
        // A non-EU line sold batch 1 before it became EU only keeps it (`grandfatheredPaidLine`).
        const leadNext = () => nextBatchFromFill(lead, before[rule.sku], lineFillRegion(config, line, region), march);
        if (march) {
          // Pinned to paid stock or not, the parcel ships with the March batch.
          const pinned = rule.batch ? lead[rule.batch - 1] : undefined;
          const batch = pinned && !pinned.paid && servesRegion(pinned, region) ? rule.batch : undefined;
          add(batch ?? leadNext(), line.currentQuantity);
        } else if (region === 'EU' && rule.stock !== undefined && rule.batch && rule.after) {
          // Units on hand ship with the pinned batch, later ones with `after`.
          const start = euStock[sku] ?? 0;
          const fromStock = Math.max(0, Math.min(line.currentQuantity, rule.stock - start));
          add(rule.batch, fromStock);
          add(rule.after, line.currentQuantity - fromStock);
          euStock[sku] = start + line.currentQuantity;
        } else {
          const {batch} = shipsWithBatch(rule, lead, region, euStock[sku] ?? 0);
          add(batch ?? leadNext(), line.currentQuantity);
        }
        continue;
      }
      const entry = sku ? config.skus[sku] : undefined;
      if (!sku || !entry || !(line.currentQuantity > 0)) continue;
      const fill = (fills[sku] ??= []);
      for (let unit = 0; unit < line.currentQuantity; unit += 1) {
        const {batch, entry: batchEntry} = allocateUnit(entry.batches, fill, lineFillRegion(config, line, region), march);
        const existing = found.find((b) => b.sku === sku && b.batch === batch && !b.item);
        if (existing) existing.units += 1;
        else {
          found.push({sku, batch, units: 1, shipPromise: batchEntry.ships?.trim() || config.pendingShips});
        }
      }
    }
    result.set(order.id, found);
  }
  return result;
}

/** The 1-based batch the next unit for `region` takes, given a SKU's
 *  batch fill so far (none yet: every batch empty). */
function nextBatchFromFill(batches: CampaignConfig['skus'][string]['batches'], fill: number[] | undefined, region: Region, march = false): number {
  return allocateUnit(batches, [...(fill ?? [])], region, march).batch;
}

/** The hold note: which batch the order waits for, in plain words. */
export function holdNote(batches: LineBatch[]): string {
  const parts = batches.map(
    (b) => `${b.item ? `${b.item} with ` : ''}${b.sku} batch ${b.batch} (${b.shipPromise})`,
  );
  const text = parts.length
    ? `Preorder: hold until every batch ships. ${parts.join('; ')}.`
    : 'Preorder: hold until the preorder items ship.';
  return text.length > NOTE_LIMIT ? `${text.slice(0, NOTE_LIMIT - 3)}...` : text;
}

function hasPreorderHold(fo: PreorderOrder['fulfillmentOrders']['nodes'][number]): boolean {
  return fo.fulfillmentHolds.some((h) => h.handle === PREORDER_HOLD_HANDLE);
}

/**
 * True for an order shipping to the US with a live line that no US-serving
 * batch carries: a line without a campaign batch (an in-stock item, a SKU
 * outside the campaign) or with a batch that serves the EU only.
 */
export function needsUsReview(order: PreorderOrder, orderBatches: LineBatch[], config: CampaignConfig): boolean {
  if (orderRegion(order) !== 'US') return false;
  return needsDestinationReview(order, orderBatches, config);
}

/** Non-EU orders with missing, mismatched or incompatible promises stay held. */
export function needsDestinationReview(order: PreorderOrder, orderBatches: LineBatch[], config: CampaignConfig): boolean {
  const region = orderRegion(order);
  if (region === 'EU') return false;
  return order.lineItems.nodes.some((line) => {
    if (!(line.currentQuantity > 0)) return false;
    if (!hasPromise(line) || !recordedFor(lineRegion(line), region)) return true;
    // A grandfathered paid line is checked in the region it was allocated in.
    const served = lineFillRegion(config, line, region);
    const sku = line.sku?.trim();
    if (!sku) return true;
    const mine = orderBatches.filter((b) => (b.item ?? b.sku) === sku);
    if (!mine.length) return true;
    return mine.some((b) => {
      const entry = config.skus[b.sku]?.batches[b.batch - 1];
      return entry ? !servesRegion(entry, served) : false;
    });
  });
}

/**
 * True for an EU order that ships now from paid stock in Belgium: every
 * batch its units were allocated (`assignBatches`) is a paid batch, and
 * every live preorder or campaign line has one and was sold for the EU (no
 * `_ship_region`). It gets no `preorder` tag
 * and no hold (founder 2026-11-03). An EU order with any line outside paid
 * stock (motors, frames, receivers) is allocated the March batch whole
 * (`shipsOnlyWithPaid`) and stays a held preorder. Non-EU orders, pickup
 * orders and orders already carrying this module's hold: false.
 */
export function shipsFromEuStock(order: PreorderOrder, orderBatches: LineBatch[], config: CampaignConfig): boolean {
  if (orderRegion(order) !== 'EU' || !orderBatches.length) return false;
  // A pickup order stays held: released, it would reach the bpost plugin.
  if (order.tags.includes(PICKUP_TAG)) return false;
  // A legacy order this module already held (tag write failed): finish it
  // as the preorder it was planned as.
  if (order.fulfillmentOrders.nodes.some(hasPreorderHold)) return false;
  if (!orderBatches.every((b) => config.skus[b.sku]?.batches[b.batch - 1]?.paid === true)) return false;
  return order.lineItems.nodes.every((line) => {
    if (!(line.currentQuantity > 0) || !(hasPromise(line) || isCampaignLine(line, config))) return true;
    const sku = line.sku?.trim();
    return Boolean(sku) && lineRegion(line) === 'EU' && orderBatches.some((b) => (b.item ?? b.sku) === sku);
  });
}

const US_REVIEW_NOTE = 'US review: an item does not ship to the US from any batch. Hold for manual follow-up.';

/**
 * What each paid order still needs. A preorder order (`isPreorderOrder`,
 * which counts any live campaign SKU line) already tagged `preorder` is
 * done, including after its hold was released. A US order
 * that needs review (`needsUsReview`) and is not yet tagged `us-review` is
 * held and tagged, preorder or not.
 */
export function planPreorderHolds(orders: PreorderOrder[], config: CampaignConfig): HoldPlan[] {
  const batches = assignBatches(orders, config);
  const plans: HoldPlan[] = [];
  for (const order of orders) {
    if (!isCountedOrder(order)) continue;
    const orderBatches = batches.get(order.id) ?? [];
    const pending = isPreorderOrder(order, config) && !order.tags.includes(PREORDER_TAG) && !order.tags.includes(EU_STOCK_TAG);
    // EU batch 1 stock: tagged once (`eu-stock` + batch tags, so it counts in
    // `overfullBatches` and is never re-planned), never held.
    const euStock = pending && shipsFromEuStock(order, orderBatches, config);
    const preorder = pending && !euStock;
    // NEAR (GB, CH, NO) was INT before it had a region of its own: it keeps the international review tag.
    const reviewTag = orderRegion(order) === 'US' ? US_REVIEW_TAG : INT_REVIEW_TAG;
    const review = !order.tags.includes(reviewTag) && needsDestinationReview(order, orderBatches, config);
    // The batch promise is checked when the batch tags are written: later
    // drift between tags and allocation is `overfullBatches`.
    const mismatch =
      (promiseMismatch(order) || (preorder && batchPromiseMismatch(order, orderBatches, config))) &&
      !order.tags.includes(PROMISE_MISMATCH_TAG);
    const ukVatReview = order.shippingAddress?.countryCodeV2 === 'GB' && !order.tags.includes(UK_VAT_REVIEW_TAG);
    if (!preorder && !euStock && !review && !mismatch && !ukVatReview) continue;
    const hold = preorder || review || mismatch || ukVatReview
      ? order.fulfillmentOrders.nodes
          .filter((fo) => HOLDABLE_STATES.has(fo.status) && !hasPreorderHold(fo))
          .map((fo) => fo.id)
      : [];
    const reviewNote = reviewTag === INT_REVIEW_TAG
      ? 'International review: an item does not ship to this destination from any batch. Hold for manual follow-up.'
      : US_REVIEW_NOTE;
    const allocationNote = review
      ? preorder
        ? `${reviewNote} ${holdNote(orderBatches)}`.slice(0, NOTE_LIMIT)
        : reviewNote
      : holdNote(orderBatches);
    const note = ukVatReview
      ? `UK VAT review: preserve the gross payment, currency and payment date for accountant review. ${allocationNote}`.slice(0, NOTE_LIMIT)
      : allocationNote;
    plans.push({
      orderId: order.id,
      orderName: order.name,
      tags: [
        ...(preorder || euStock
          ? [
              preorder ? PREORDER_TAG : EU_STOCK_TAG,
              ...new Set(orderBatches.map((b) => batchTag(b.sku, b.batch))),
            ]
          : []),
        ...(review ? [reviewTag] : []),
        ...(mismatch ? [PROMISE_MISMATCH_TAG] : []),
        ...(ukVatReview ? [UK_VAT_REVIEW_TAG] : []),
      ],
      hold,
      note,
      batches: orderBatches,
    });
  }
  return plans;
}

/** Hold health for `/api/status/campaign`: the paid orders the planner
 *  says need a fulfillment hold they do not have, and the overfull batches. */
export function holdHealth(orders: PreorderOrder[], config: CampaignConfig): {unheld: number; overfull: OverfullBatch[]} {
  return {
    unheld: planPreorderHolds(orders, config).filter((plan) => plan.hold.length > 0).length,
    overfull: overfullBatches(orders, config),
  };
}

/** Fulfillment orders per deadline write. */
export const DEADLINE_CHUNK = 50;

/** The ship-by date the order was sold under, as an end-of-day deadline. */
function shipByDeadline(config: CampaignConfig, createdAt: string): string {
  return `${configSoldUnder(config, createdAt).shipsBy}T23:59:59Z`;
}

/**
 * Shopify sets "Fulfill by" a business day after the order, so every held
 * preorder shows as overdue. Each preorder fulfillment order this module
 * holds, or `plans` is about to hold, gets the ship-by date the order was
 * sold under instead; one already at or past that date is left alone, so a
 * pass after the first writes nothing. Grouped by date, one write each.
 */
export function planDeadlines(orders: PreorderOrder[], config: CampaignConfig, plans: HoldPlan[] = []): DeadlinePlan[] {
  const holding = new Map(
    plans.filter((p) => p.tags.includes(PREORDER_TAG)).map((p) => [p.orderId, new Set(p.hold)]),
  );
  const byDate = new Map<string, string[]>();
  for (const order of orders) {
    if (!isCountedOrder(order)) continue;
    const planned = holding.get(order.id);
    if (!planned && !order.tags.includes(PREORDER_TAG)) continue;
    const deadline = shipByDeadline(config, order.createdAt);
    for (const fo of order.fulfillmentOrders.nodes) {
      if (!HOLDABLE_STATES.has(fo.status)) continue;
      if (!hasPreorderHold(fo) && !planned?.has(fo.id)) continue;
      if (fo.fulfillBy && Date.parse(fo.fulfillBy) >= Date.parse(deadline)) continue;
      const ids = byDate.get(deadline) ?? [];
      ids.push(fo.id);
      byDate.set(deadline, ids);
    }
  }
  return [...byDate].map(([deadline, ids]) => ({deadline, ids}));
}

type UserErrors = Array<{field?: string[] | null; message: string}>;

/**
 * Hold and tag every paid preorder order that is not yet done. `apply`
 * false only plans. One order's failure does not stop the others; it is
 * named in `errors` and retried on the next pass.
 */
export async function syncPreorderHolds(
  env: AdminEnv,
  config: CampaignConfig,
  {apply = false, fetcher = fetch}: {apply?: boolean; fetcher?: typeof fetch} = {},
): Promise<HoldSync> {
  const orders = await fetchPreorderOrders(env, config.countFrom, fetcher);
  const planned = planPreorderHolds(orders, config);
  const deadlines = planDeadlines(orders, config, planned);
  const errors: Record<string, string> = {};
  if (!apply) return {planned, deadlines, applied: false, errors};

  for (const plan of planned) {
    try {
      for (const id of plan.hold) {
        const data = await adminGraphql<{fulfillmentOrderHold: {userErrors: UserErrors}}>(
          env,
          HOLD_MUTATION,
          {
            id,
            fulfillmentHold: {
              reason: 'OTHER',
              reasonNotes: plan.note,
              handle: PREORDER_HOLD_HANDLE,
              notifyMerchant: false,
            },
          },
          fetcher,
        );
        const userErrors = data.fulfillmentOrderHold.userErrors;
        if (userErrors.length) throw new Error(`hold: ${userErrors[0].message}`);
      }
      const data = await adminGraphql<{tagsAdd: {userErrors: UserErrors}}>(
        env,
        TAGS_ADD_MUTATION,
        {id: plan.orderId, tags: plan.tags},
        fetcher,
      );
      const userErrors = data.tagsAdd.userErrors;
      if (userErrors.length) throw new Error(`tags: ${userErrors[0].message}`);
    } catch (error) {
      errors[plan.orderName] = (error instanceof Error ? error.message : String(error)).slice(0, 200);
    }
  }
  // After the holds, so a fulfillment order held this pass is on hold. Keyed
  // by date, not order name: a failed write never marks an order unheld.
  for (const {deadline, ids} of deadlines) {
    for (let i = 0; i < ids.length; i += DEADLINE_CHUNK) {
      try {
        const data = await adminGraphql<{fulfillmentOrdersSetFulfillmentDeadline: {userErrors: UserErrors}}>(
          env,
          DEADLINE_MUTATION,
          {ids: ids.slice(i, i + DEADLINE_CHUNK), deadline},
          fetcher,
        );
        const userErrors = data.fulfillmentOrdersSetFulfillmentDeadline.userErrors;
        if (userErrors.length) throw new Error(userErrors[0].message);
      } catch (error) {
        errors[`deadline ${deadline.slice(0, 10)} part ${i / DEADLINE_CHUNK + 1}`] =
          `deadline: ${(error instanceof Error ? error.message : String(error)).slice(0, 190)}`;
      }
    }
  }
  return {planned, deadlines, applied: true, errors};
}

/** The batches of an order read back from its tags, ignoring SKUs whose
 *  lines are gone (refunded or removed, `currentQuantity` 0). A live line
 *  of a SKU that ships with another keeps its lead's tags live. */
export function orderBatchesFromTags(
  order: PreorderOrder,
  shipsWith: Record<string, ShipsWith> = {},
  usStock?: ShipsWith,
): Array<{sku: string; batch: number}> {
  const live = new Set(
    order.lineItems.nodes
      .filter((l) => l.currentQuantity > 0 && l.sku)
      .flatMap((l) => {
        const sku = l.sku!.trim();
        // A US line for a SKU the campaign does not list waits for the
        // `usStock` lead's batch as well.
        return [shipsWith[sku]?.sku ?? sku, ...(usStock && lineRegion(l) !== 'EU' ? [usStock.sku] : [])];
      }),
  );
  return order.tags
    .map(parseBatchTag)
    .filter((b): b is {sku: string; batch: number} => b !== null && live.has(b.sku));
}

/** True when the allocation, not the tags, says which batches a counted
 *  order is in: it covers the order and the order took no stock yet. */
function allocationDecides(order: PreorderOrder, allocated: ReadonlyMap<string, LineBatch[]> | undefined): boolean {
  return isCountedOrder(order) && !order.tags.includes(EU_STOCK_TAG) && Boolean(allocated?.get(order.id)?.length);
}

/**
 * The batches an order is in now. A counted order still waiting follows the
 * allocation (`assignBatches`): tags are written once, so an order tagged
 * before a rule changed keeps a stale tag (founder 2026-11-01: an order with
 * any March item ships whole with the March batch, so its boards left paid
 * stock). An order that took stock (`eu-stock`: the tags record the stock it
 * shipped from), or one the allocation does not cover, follows its live tags
 * (`orderBatchesFromTags`). Without `allocated`, tags only.
 */
export function orderBatchesNow(
  order: PreorderOrder,
  allocated?: ReadonlyMap<string, LineBatch[]>,
  shipsWith: Record<string, ShipsWith> = {},
  usStock?: ShipsWith,
): Array<{sku: string; batch: number}> {
  if (!allocationDecides(order, allocated)) return orderBatchesFromTags(order, shipsWith, usStock);
  const seen = new Set<string>();
  const out: Array<{sku: string; batch: number}> = [];
  for (const b of allocated!.get(order.id)!) {
    const tag = batchTag(b.sku, b.batch);
    if (seen.has(tag)) continue;
    seen.add(tag);
    out.push({sku: b.sku, batch: b.batch});
  }
  return out;
}

/** The campaign SKU a live line ships with, as `assignBatches` reads it:
 *  its own, its `shipsWith` lead, or for a non-EU line of an unlisted SKU
 *  the `usStock` lead; null for none. */
export function leadSkuOf(
  order: PreorderOrder,
  line: OrderLine,
  config: Pick<CampaignConfig, 'skus' | 'shipsWith' | 'usStock'>,
): string | null {
  const sku = line.sku?.trim();
  if (!sku) return null;
  if (config.skus[sku]) return sku;
  if (config.shipsWith?.[sku]) return config.shipsWith[sku].sku;
  if (lineRegion(line) === 'EU') return null;
  return usStockRule(config as CampaignConfig, sku, orderRegion(order))?.sku ?? null;
}

export type ReleasePlan = {
  orderId: string;
  orderName: string;
  /** Fulfillment order id to the preorder hold ids on it. */
  release: Array<{id: string; holdIds: string[]}>;
  /** Other batches this order still waits for; empty when it can ship. */
  waitsFor: string[];
};

/**
 * Orders held for `sku` batch `batch` (`orderBatchesNow`: the allocation
 * when `allocated` is given, else the tags). An order ships as one parcel,
 * so it is released only when every batch it carries is `ready` (the
 * requested batch plus any the operator names as ready or settled) and no
 * fulfillment order carries a hold of another handle (one placed in admin
 * or by another app), which this never lifts. An order with only such a hold
 * is listed as waiting for it, with nothing to release.
 */
export function planRelease(
  orders: PreorderOrder[],
  sku: string,
  batch: number,
  ready: ReadonlySet<string>,
  shipsWith: Record<string, ShipsWith> = {},
  usStock?: ShipsWith,
  allocated?: ReadonlyMap<string, LineBatch[]>,
): ReleasePlan[] {
  const covered = new Set([batchTag(sku, batch), ...ready]);
  const plans: ReleasePlan[] = [];
  for (const order of orders) {
    if (!isCountedOrder(order)) continue;
    const now = orderBatchesNow(order, allocated, shipsWith, usStock);
    if (!now.some((b) => b.sku === sku && b.batch === batch)) continue;
    const release = order.fulfillmentOrders.nodes
      .map((fo) => ({
        id: fo.id,
        holdIds: fo.fulfillmentHolds.filter((h) => h.handle === PREORDER_HOLD_HANDLE).map((h) => h.id),
      }))
      .filter((fo) => fo.holdIds.length > 0);
    const otherHolds = order.fulfillmentOrders.nodes
      .filter((fo) => HOLDABLE_STATES.has(fo.status))
      .flatMap((fo) => fo.fulfillmentHolds.filter((h) => h.handle !== PREORDER_HOLD_HANDLE))
      .map((h) => `another hold (${h.handle || 'no handle'}), release it in Shopify admin`);
    if (!release.length && !otherHolds.length) continue;
    const waitsFor = [
      ...now.map((b) => batchTag(b.sku, b.batch)).filter((tag) => !covered.has(tag)),
      ...new Set(otherHolds),
      // A US order under review is released by hand, never by a batch.
      ...(order.tags.includes(US_REVIEW_TAG) ? [US_REVIEW_TAG] : []),
      ...(order.tags.includes(INT_REVIEW_TAG) ? [INT_REVIEW_TAG] : []),
      ...(order.tags.includes(PROMISE_MISMATCH_TAG) ? [PROMISE_MISMATCH_TAG] : []),
      ...(order.tags.includes(UK_VAT_REVIEW_TAG) ? [UK_VAT_REVIEW_TAG] : []),
      // A pickup order released here would reach the bpost plugin.
      ...(order.tags.includes(PICKUP_TAG) ? [PICKUP_TAG] : []),
    ];
    // Standing rule: a non-EU order ships with the March batch (batch 2 and
    // later), never with batch 1, whatever its batch tags say: the 2026-11-27
    // batch-1 release reopened US orders tagged only batch 1. A reviewer kit is
    // the one exception. An order already waiting for a review or a promise
    // check needs no second reason. (No shipping country counts as EU.)
    if (
      batch === 1 &&
      orderRegion(order) !== 'EU' &&
      !order.tags.includes(REVIEW_KIT_TAG) &&
      !waitsFor.some((w) => w === US_REVIEW_TAG || w === INT_REVIEW_TAG || w === UK_VAT_REVIEW_TAG || w === PROMISE_MISMATCH_TAG)
    ) {
      waitsFor.push(NON_EU_WAIT);
    }
    plans.push({orderId: order.id, orderName: order.name, release, waitsFor});
  }
  return plans;
}

/** The end of the day `days` working days (Monday to Friday) after `now`. */
function workingDaysAfter(now: Date, days: number): string {
  const day = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  for (let left = days; left > 0; ) {
    day.setUTCDate(day.getUTCDate() + 1);
    if (day.getUTCDay() !== 0 && day.getUTCDay() !== 6) left -= 1;
  }
  return `${day.toISOString().slice(0, 10)}T23:59:59Z`;
}

/**
 * The "Fulfill by" of the fulfillment orders a release lifts. While held,
 * `planDeadlines` set it to the March ship-by date; released, the order
 * keeps the promise of the released batch: a paid batch ships its stock in
 * within a week (`STOCK_SHIP_WORKING_DAYS` after `now`), a funding
 * batch by the ship-by date the order was sold under. A deadline already at
 * or before that date is left alone. `released` names the plans whose
 * release succeeded. Grouped by date, one write each.
 */
export function planReleaseDeadlines(
  orders: PreorderOrder[],
  released: ReleasePlan[],
  config: CampaignConfig,
  sku: string,
  batch: number,
  now: Date,
): DeadlinePlan[] {
  const paid = config.skus[sku]?.batches[batch - 1]?.paid === true;
  const byId = new Map(orders.map((o) => [o.id, o]));
  const byDate = new Map<string, string[]>();
  for (const plan of released) {
    const order = byId.get(plan.orderId);
    if (!order) continue;
    const deadline = paid ? workingDaysAfter(now, STOCK_SHIP_WORKING_DAYS) : shipByDeadline(config, order.createdAt);
    for (const {id} of plan.release) {
      const fo = order.fulfillmentOrders.nodes.find((f) => f.id === id);
      if (fo?.fulfillBy && Date.parse(fo.fulfillBy) <= Date.parse(deadline)) continue;
      const ids = byDate.get(deadline) ?? [];
      ids.push(id);
      byDate.set(deadline, ids);
    }
  }
  return [...byDate].map(([deadline, ids]) => ({deadline, ids}));
}
