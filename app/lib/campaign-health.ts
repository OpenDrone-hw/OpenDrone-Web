/**
 * The SKU part of `GET /api/status/campaign`, shared by the Shopify and app modes. Pure so the node:test suites can
 * load it.
 *
 * A SKU is open when the storefront sells it (`preorder` or `in_stock`). A cancelled SKU (`cancelled` in
 * `content/preorders.json`) is still reported, marked `cancelled: true`, but does not count toward `allOpen`: the shop
 * no longer sells it, so its being closed is expected and not an alert.
 */

export type SkuHealth = {open: boolean; availability: string; ordered: number | null; cancelled?: true};

export function skuHealth(
  skus: readonly string[],
  cancelled: readonly string[],
  read: (sku: string) => {word: string | null; ordered: number | null},
): {skus: Record<string, SkuHealth>; allOpen: boolean} {
  const gone = new Set(cancelled);
  const status: Record<string, SkuHealth> = {};
  let allOpen = true;
  for (const sku of skus) {
    const {word, ordered} = read(sku);
    const open = word === 'preorder' || word === 'in_stock';
    status[sku] = {open, availability: word ?? 'not on the storefront', ordered};
    if (gone.has(sku)) status[sku].cancelled = true;
    else if (!open) allOpen = false;
  }
  return {skus: status, allOpen};
}

/** 200 when every live SKU is open and the holds are fine, 503 otherwise, so a plain HTTP check can alert on it. */
export function campaignHttpStatus(allOpen: boolean, holdsOk: boolean): 200 | 503 {
  return allOpen && holdsOk ? 200 : 503;
}
