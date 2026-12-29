/**
 * What a shop gets on an order of its own (/wholesale): the discount and the
 * smallest order. Both are typed in Shopify, under Settings, General,
 * Metafields; the page, the form and its mail read them here.
 *
 * A draft order for a company takes its prices from the price list of the
 * Shopify market with the handle "shops". That list is one percentage off the
 * price with VAT (`priceListPercent`), so `followShopTerms` writes it when the
 * discount changed. Until the market is active with that percentage a draft
 * order would not get the shop price, so the page shows none.
 */
import {adminGraphql, type AdminEnv} from './preorder-fulfilment.ts';
import {shopifyCopy} from './shopify-copy.ts';
import {priceListPercent} from './trade.ts';

/** `off` in percent; `minimum` in euro after it, without VAT. */
export type ShopTerms = {off: number; minimum: number};

const QUERY = `#graphql
  query OpenDroneShopTerms {
    shop {
      off: metafield(namespace: "shops", key: "discount_percent") { value }
      minimum: metafield(namespace: "shops", key: "smallest_order") { value }
    }
    markets(first: 10, type: COMPANY_LOCATION) {
      nodes {
        handle
        status
        priceInclusions { inclusiveTaxPricingStrategy }
        catalogs(first: 5) {
          pageInfo { hasNextPage }
          nodes {
            status
            ... on MarketCatalog { markets(first: 2) { nodes { handle } } }
            priceList { id fixedPricesCount parent { adjustment { type value } } }
          }
        }
      }
    }
  }
`;
const PRICE_LIST_UPDATE = `#graphql
  mutation OpenDroneShopPriceListUpdate($id: ID!, $value: Float!) {
    priceListUpdate(id: $id, input: {parent: {adjustment: {type: PERCENTAGE_DECREASE, value: $value}}}) {
      userErrors { field message }
    }
  }
`;

type Data = {
  shop: {off: {value: string} | null; minimum: {value: string} | null};
  markets: {
    nodes: Array<{
      handle: string;
      status: string;
      priceInclusions: {inclusiveTaxPricingStrategy: string} | null;
      catalogs: {
        pageInfo: {hasNextPage: boolean};
        nodes: Array<{
          status: string;
          markets?: {nodes: Array<{handle: string}>};
          priceList: {id: string; fixedPricesCount: number; parent: {adjustment: {type: string; value: number}} | null} | null;
        }>;
      };
    }>;
  };
};

/** The typed terms, and the one price list that carries them: `current` when it has their percentage, `active` when draft orders use it. */
function read({shop, markets}: Data) {
  const off = Number(shop.off?.value || NaN);
  const minimum = Number(shop.minimum?.value || NaN);
  if (!(off > 0 && off < 100 && minimum >= 0)) throw new Error('no discount or smallest order for shops in Shopify');
  const market = markets.nodes.find(({handle}) => handle === 'shops');
  const catalogs = market?.catalogs.nodes.filter(({priceList}) => priceList) ?? [];
  // Never when there are more catalogs than were asked for, a list another market uses too, one whose prices have the VAT inside, or one with a price of its own for a product.
  if (!market || market.catalogs.pageInfo.hasNextPage || catalogs.length !== 1 || catalogs[0].markets?.nodes.length !== 1 || catalogs[0].priceList!.fixedPricesCount !== 0 || market.priceInclusions?.inclusiveTaxPricingStrategy !== 'ADD_TAXES_AT_CHECKOUT') {
    throw new Error('the Shopify market "shops" needs one price list of its own, without VAT and without fixed prices');
  }
  const [{priceList, status}] = catalogs;
  const percent = priceListPercent(off);
  const now = priceList!.parent?.adjustment;
  return {
    terms: {off, minimum},
    id: priceList!.id,
    percent,
    current: now?.type === 'PERCENTAGE_DECREASE' && Math.abs(now.value - percent) < 0.005,
    active: market.status === 'ACTIVE' && status === 'ACTIVE',
  };
}

const copy = shopifyCopy('shop-terms', QUERY, (data: Data): ShopTerms => {
  const {terms, current, active} = read(data);
  // The dev server shows the page before the market is active; its form mails nobody.
  if (!current || !(active || import.meta.env?.DEV)) throw new Error('the price list for shops is not active or not at the discount yet');
  return terms;
});

/** Test hook. */
export const resetShopTermsMemo = copy.reset;

/** Null when Shopify does not answer, a field is empty or a draft order would not get this price: the page then asks to mail us. Never an old number. */
export const loadShopTerms = copy.load;

/** Makes the price list agree with the discount. The percentage written, or null when nothing had to change. */
export async function followShopTerms(env: AdminEnv, fetcher: typeof fetch = fetch): Promise<number | null> {
  const {id, percent, current} = read(await adminGraphql<Data>(env, QUERY, {}, fetcher));
  if (current) return null;
  const {priceListUpdate} = await adminGraphql<{priceListUpdate: {userErrors: Array<{message: string}>}}>(env, PRICE_LIST_UPDATE, {id, value: percent}, fetcher);
  if (priceListUpdate.userErrors.length) throw new Error(priceListUpdate.userErrors[0].message);
  return percent;
}
