/**
 * The quantity price steps on the product pages, read from Shopify: every
 * active automatic discount for all buyers that takes a percentage off chosen
 * products from a minimum quantity on. Shopify applies it in the cart and at
 * checkout; the page only shows it. No product, quantity or percentage is
 * written here: a step made, changed or switched off in Shopify shows on the
 * page within FRESH_SECONDS.
 */
import {adminGraphql, type AdminEnv} from './preorder-fulfilment.ts';

/** `off` in percent. `skus` null: every version of the product. */
export type PriceStep = {from: number; off: number; skus: string[] | null};
export type PriceSteps = Record<string, PriceStep[]>;

export const PRICE_STEPS_QUERY = `#graphql
  query OpenDronePriceSteps {
    discountNodes(first: 50, query: "method:automatic AND status:active") {
      nodes {
        discount {
          ... on DiscountAutomaticBasic {
            status
            context { __typename }
            minimumRequirement { ... on DiscountMinimumQuantity { greaterThanOrEqualToQuantity } }
            customerGets {
              value { ... on DiscountPercentage { percentage } }
              items {
                ... on DiscountProducts {
                  products(first: 20) { nodes { handle } }
                  productVariants(first: 50) { nodes { sku product { handle } } }
                }
              }
            }
          }
        }
      }
    }
  }
`;

export type DiscountNode = {
  discount: {
    status?: string;
    context?: {__typename?: string} | null;
    minimumRequirement?: {greaterThanOrEqualToQuantity?: string | number} | null;
    customerGets?: {
      value?: {percentage?: number} | null;
      items?: {
        products?: {nodes: Array<{handle: string}>};
        productVariants?: {nodes: Array<{sku: string | null; product: {handle: string}}>};
      } | null;
    } | null;
  } | null;
};

/** The steps per product handle, lowest quantity first. */
export function stepsFromDiscounts(nodes: readonly DiscountNode[]): PriceSteps {
  const steps: PriceSteps = {};
  for (const {discount} of nodes) {
    const from = Number(discount?.minimumRequirement?.greaterThanOrEqualToQuantity);
    const off = Math.round((discount?.customerGets?.value?.percentage ?? 0) * 10_000) / 100;
    const items = discount?.customerGets?.items;
    if (discount?.status !== 'ACTIVE' || discount.context?.__typename !== 'DiscountBuyerSelectionAll') continue;
    if (!Number.isSafeInteger(from) || from < 2 || off <= 0 || !items) continue;
    for (const {handle} of items.products?.nodes ?? []) (steps[handle] ??= []).push({from, off, skus: null});
    const byHandle = new Map<string, string[]>();
    for (const {sku, product} of items.productVariants?.nodes ?? []) {
      if (sku) byHandle.set(product.handle, [...(byHandle.get(product.handle) ?? []), sku]);
    }
    for (const [handle, skus] of byHandle) (steps[handle] ??= []).push({from, off, skus});
  }
  for (const list of Object.values(steps)) list.sort((a, b) => a.from - b.from);
  return steps;
}

/** One piece after the step. Shopify rounds the amount off each piece to the
 *  cent, half a cent down, so the page shows what the cart charges. */
export function stepPrice(amount: number, off: number): number {
  const cents = Math.round(amount * 100);
  return (cents - Math.ceil((cents * Math.round(off * 100) - 5_000) / 10_000)) / 100;
}

/** The steps for one version of a product. */
export function stepsForSku(steps: readonly PriceStep[] | undefined, sku: string | null | undefined): PriceStep[] {
  return (steps ?? []).filter((step) => !step.skus || (sku != null && step.skus.includes(sku)));
}

/** The step `units` pieces reach, or null below the first one. */
export function stepAt(steps: readonly PriceStep[], units: number): PriceStep | null {
  return steps.reduce<PriceStep | null>((best, step) => (step.from <= units && (!best || step.off > best.off) ? step : best), null);
}

/** What parts bought together cost, each at the step its own quantity reaches, and before the steps. */
export function stepTotal(
  steps: PriceSteps,
  parts: ReadonlyArray<{handle: string; sku: string | null | undefined; price: number; quantity: number}>,
): {now: number; was: number} {
  const cents = (now: boolean) =>
    parts.reduce((sum, part) => {
      const step = now ? stepAt(stepsForSku(steps[part.handle], part.sku), part.quantity) : null;
      return sum + Math.round((step ? stepPrice(part.price, step.off) : part.price) * 100) * part.quantity;
    }, 0) / 100;
  return {now: cents(true), was: cents(false)};
}

const CACHE_KEY = 'https://price-steps.invalid/v1';
const FRESH_SECONDS = 600;
/** The oldest copy shown while Shopify does not answer. */
const STALE_SECONDS = 3600;
type Copy = {at: number; steps: PriceSteps};
let memo: Copy | null = null;

/** Test hook. */
export function resetPriceStepsMemo(): void {
  memo = null;
}

/** The steps of every product. Never throws: with no answer and no recent copy there are none, and a page shows no table. */
export async function loadPriceSteps(
  env: Partial<AdminEnv>,
  cache: Cache | null = (globalThis as {caches?: {default?: Cache}}).caches?.default ?? null,
  fetcher: typeof fetch = fetch,
  now = Date.now(),
): Promise<PriceSteps> {
  const age = (copy: Copy | null) => (copy ? now - copy.at : Infinity);
  if (memo && age(memo) < FRESH_SECONDS * 1000) return memo.steps;
  const key = new Request(CACHE_KEY);
  const hit = cache ? ((await cache.match(key).then((r) => r?.json()).catch(() => null)) as Copy | null) : null;
  if (age(hit) < age(memo)) memo = hit;
  if (memo && age(memo) < FRESH_SECONDS * 1000) return memo.steps;
  if (!env.SHOPIFY_STORE_DOMAIN?.trim() || !env.SHOPIFY_ADMIN_API_TOKEN?.trim()) return {};
  try {
    const data = await adminGraphql<{discountNodes: {nodes: DiscountNode[]}}>(env as AdminEnv, PRICE_STEPS_QUERY, {}, fetcher);
    memo = {at: now, steps: stepsFromDiscounts(data.discountNodes.nodes)};
    if (cache) {
      await cache
        .put(key, new Response(JSON.stringify(memo), {headers: {'content-type': 'application/json', 'cache-control': `max-age=${STALE_SECONDS}`}}))
        .catch(() => {});
    }
    return memo.steps;
  } catch (error) {
    console.error('[price-steps]', error instanceof Error ? error.message : 'error');
    return memo && age(memo) < STALE_SECONDS * 1000 ? memo.steps : {};
  }
}
