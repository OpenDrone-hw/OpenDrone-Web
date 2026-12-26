import {copyFill, copyText} from './copy.ts';
import {shortCampaignDate} from './preorder-campaign.ts';
import {laneShipping} from './sales-model.ts';
import {stockShips} from './stock-ships.ts';

/**
 * What a product page offers the visitor for the chosen version, in one of
 * three states, the way every shop says it:
 *
 * | kind       | dot   | label             | action                    |
 * |------------|-------|-------------------|---------------------------|
 * | `order`    | green | In stock          | Buy now / Add to cart     |
 * | `preorder` | gold  | Pre-order         | Pre-order                 |
 * | `later`    | grey  | Sold out, Not in production, Coming soon, ... | Notify me |
 *
 * The buy box, the pinned bar and the version cards all read this, so a
 * state is decided once and shown the same everywhere.
 */
export type BuyKind = 'order' | 'preorder' | 'later';

/** Why a version cannot be ordered now. */
export type LaterReason = 'soon' | 'idea' | 'paused' | 'sold_out' | 'not_direct';

export type BuyState =
  | {kind: 'order'}
  | {kind: 'preorder'; date: string | null}
  | {kind: 'later'; reason: LaterReason};

export type BuyStateInput = {
  /** Lifecycle status of the product: `idea` / `development` are not for sale. */
  status: string | null | undefined;
  /** The chosen version is not made now (`paused` in content). */
  paused: boolean;
  /** The visitor's country is not sold direct (`notSoldDirect`). */
  notDirect: boolean;
  /** The chosen variant (or bundle) can be bought now. */
  available: boolean;
  /** The pre-order campaign of the chosen variant, when it is sold as one. */
  campaign: {latestShip?: string | null; inStock?: boolean} | null;
  /** Batch stock that sells as stock in this region (`useGeoInStock`). */
  geoInStock: boolean;
};

/** The one decision: which of the three states this visitor sees. */
export function buyState(input: BuyStateInput): BuyState {
  if (input.status === 'idea') return {kind: 'later', reason: 'idea'};
  if (input.status === 'development') return {kind: 'later', reason: 'soon'};
  if (input.paused) return {kind: 'later', reason: 'paused'};
  if (input.notDirect) return {kind: 'later', reason: 'not_direct'};
  if (!input.available) return {kind: 'later', reason: 'sold_out'};
  if (input.campaign && !input.geoInStock) {
    const lane = laneShipping(input.campaign);
    if (lane.kind !== 'stock') return {kind: 'preorder', date: lane.kind === 'date' ? lane.date : null};
  }
  return {kind: 'order'};
}

/** The status line's words: a short label and, when it adds something, a detail. */
export function buyStateWords(
  state: BuyState,
  notDirectNote: string | null = null,
): {label: string; detail: string | null} {
  const say = (key: string, fallback: string, vars: Record<string, string> = {}) =>
    copyFill(`product-chrome.${key}`, fallback, vars);
  if (state.kind === 'order') {
    return {
      label: say('offer_in_stock', 'In stock'),
      detail: say('status_order_detail', 'Ships {when}', {when: stockShips('in days')}),
    };
  }
  if (state.kind === 'preorder') {
    return {
      label: say('offer_preorder', 'Pre-order'),
      // One date format on every surface: "31 Mar 2027".
      detail: state.date
        ? say('offer_preorder_ships', 'Ships by {date}', {date: shortCampaignDate(state.date) ?? state.date})
        : say('offer_preorder_ships_plain', 'Ships with the next batch'),
    };
  }
  switch (state.reason) {
    case 'idea':
      return {label: copyText('product-chrome.buy_status_concept') ?? 'Concept', detail: null};
    case 'soon':
      return {label: copyText('product-chrome.buy_status_soon') ?? 'Coming soon', detail: null};
    case 'paused':
      return {label: copyText('product-chrome.buy_paused') ?? 'Not in production', detail: null};
    case 'not_direct':
      return {label: notDirectNote ?? (copyText('product-chrome.buy_not_shipping_plain') ?? 'Not shipping here yet'), detail: null};
    case 'sold_out':
    default:
      return {label: copyText('product-chrome.buy_stock_out') ?? 'Sold out', detail: null};
  }
}
