/**
 * The roadmap statuses an open shop shows.
 *
 * A board with a paid first production batch belongs under `status-beta`,
 * but its repo topic is changed by hand (docs/product-status.md), so an open
 * shop (production or the staging Worker) can run ahead of the topic and
 * would file the board under alpha while its product page says "First
 * production batch". This overlay takes the paid batches in
 * `content/preorders.json` as the source instead: while the shop is open, a
 * roadmap entry whose SKU has a paid batch reads at least beta. A closed
 * shop gets the topic statuses unchanged, and the static fallbacks in
 * roadmap-data.ts stay behind the topics as that file requires.
 *
 * Kept pure with relative imports so the node:test suites can load it.
 */

import {isConceptStatus, ROADMAP, STATUS_ORDER, type ProductStatus, type RoadmapItem} from './roadmap-data.ts';
import type {CampaignConfig} from './preorder-campaign.ts';
import type {ProductVariantFragment} from './product-shapes.ts';

/** The Shopify SKU each board on the roadmap sells as. */
export const ROADMAP_SKUS: Record<string, string> = {
  openfc_lite_30: 'OPENFC-LITE-3030',
  openfc_lite_mini_20: 'OPENFC-LITE-2020',
  openesc_20: 'OPENESC-2020',
  openesc_30: 'OPENESC-3030',
  openrx_lite: 'OPENRX-LITE',
  openrx_lite_ufl: 'OPENRX-LITE-UFL',
  openrx_mono: 'OPENRX-MONO',
  openrx_gemini: 'OPENRX-GEMINI',
};

const CARD_SKUS: Record<string, string> = {
  ...ROADMAP_SKUS,
  openframe: 'OPENFRAME-3',
  openframe_5: 'OPENFRAME-5',
};

type RoadmapCard = {
  handle: string;
  variants: {nodes: Pick<ProductVariantFragment, 'sku' | 'selectedOptions'>[]};
};

/** Missing models go to their design instead of the shop's first available size. */
export function roadmapProductUrl(item: RoadmapItem, cards: readonly RoadmapCard[]): string | null {
  if (!item.productPath || isConceptStatus(item.status)) return null;
  const sku = CARD_SKUS[item.id];
  if (!sku) return item.productPath;
  const product = cards.find((p) => `/products/${p.handle}` === item.productPath);
  const variant = product?.variants.nodes.find((v) => v.sku === sku);
  const model = variant?.selectedOptions.find((o) => o.name.toLowerCase() === 'model');
  if (!model?.value) return null;
  return `${item.productPath}?${new URLSearchParams([[model.name, model.value]])}`;
}

/**
 * `flags` (repo link to topic status) with every board that has a paid
 * batch raised to beta while `shopOpen`. Never lowers a status.
 */
export function launchedStatusFlags(
  flags: Record<string, ProductStatus>,
  shopOpen: boolean,
  config: Pick<CampaignConfig, 'skus'>,
): Record<string, ProductStatus> {
  if (!shopOpen) return flags;
  const out = {...flags};
  for (const item of ROADMAP) {
    const sku = ROADMAP_SKUS[item.id];
    if (!item.link || !sku) continue;
    const paid = config.skus[sku]?.batches.some((b) => b.paid);
    if (!paid) continue;
    const current = out[item.link] ?? item.status;
    if (STATUS_ORDER.indexOf(current) > STATUS_ORDER.indexOf('beta')) {
      out[item.link] = 'beta';
    }
  }
  return out;
}
