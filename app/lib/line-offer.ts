/**
 * What a cart line says about its discount: the percentage off now, whatever
 * took it off (a quantity step, the build discount or a code), and the next
 * quantity step when it is near. Shopify decides the discount: the percentage
 * is read from the line's own two totals, never assumed.
 */
import {BUILD_DISCOUNT_OFF} from './build-discount.ts';
import {lineLimit} from './line-limit.ts';
import {stepsForSku, type PriceSteps} from './price-steps.ts';
import type {ShopifyCart, ShopifyCartLine} from './shopify-storefront.ts';

export type LineOffer = {off: number; next: {more: number; off: number} | null};

/** A step is near when no more than this share of its quantity is missing. */
const NEAR = 0.3;

/** The percentage a line's discount takes off, in whole percent; 0 without one. */
export function percentOff(line: Pick<ShopifyCartLine, 'total' | 'undiscounted'>): number {
  const was = Number(line.undiscounted?.amount ?? 0);
  return was > 0 ? Math.round((1 - Number(line.total.amount) / was) * 100) : 0;
}

/** Per line id. `max` is what the stock behind a line allows (`CartLineInfo.maxQuantity`). */
export function lineOffers(
  cart: Pick<ShopifyCart, 'lines'>,
  steps: PriceSteps,
  max: Record<string, {maxQuantity: number | null}> = {},
): Record<string, LineOffer> {
  const offers: Record<string, LineOffer> = {};
  const hinted = new Set<string>();
  for (const line of cart.lines) {
    const off = percentOff(line);
    const own = stepsForSku(steps[line.handle], line.sku);
    // Every version of the product counts, as Shopify counts them.
    const units = cart.lines.reduce(
      (sum, l) => (l.handle === line.handle && stepsForSku(steps[l.handle], l.sku).length ? sum + l.quantity : sum),
      0,
    );
    const step = own.find((s) => s.from > units);
    const more = step ? step.from - units : 0;
    const room = Math.min(lineLimit(line.sku), max[line.id]?.maxQuantity ?? Infinity) - line.quantity;
    // A code or the build discount may stay the better one, so no promise there. Once per product.
    const next = step && step.off > off && !line.byCode && !hinted.has(line.handle) && more <= step.from * NEAR && more <= room;
    if (next) hinted.add(line.handle);
    offers[line.id] = {off, next: next ? {more, off: step.off} : null};
  }
  return offers;
}

/** A line already has more off than the build discount gives. The two never add up, so completing a build may take nothing off. */
export function beatsBuildDiscount(offs: ReadonlyArray<number | undefined>): boolean {
  return offs.some((off) => (off ?? 0) > BUILD_DISCOUNT_OFF * 100);
}
