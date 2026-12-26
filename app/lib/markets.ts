/**
 * /markets compares rates across destinations. Only the selected country
 * has a catalog, so its dispatch times stay out of the comparison table.
 *
 * Bundler-free (relative imports) so the node:test suites can load it.
 */

import {COUNTRY_NAMES_EN} from './country-names.ts';
import {EU_COUNTRY_CODES, IMPORT_COUNTRY_CODES} from './eu-countries.ts';
import {geoAvailabilityRegion, shipByDate, stockRegion, type BarOffers} from './geo-availability.ts';
import {stockFrom} from './sales-model.ts';
import {regionFor, type MarketId, type Region, type TaxShown} from './region.ts';
import type {RegistrationsFile} from './registrations.ts';
import {SHIPPING_ZONES, countryName} from './shipping-rates.ts';
import {stockShips} from './stock-ships.ts';

export type MarketRow = {
  market: MarketId;
  who: string;
  currency: string;
  includes: string;
  shipping: string;
};

const TAXES: Record<TaxShown, string> = {
  'eu-vat-included': 'VAT included',
  'us-duties-included': 'Duties included',
  'import-on-delivery': 'No EU VAT. Import taxes may apply on delivery.',
};

const ORDER: MarketId[] = ['eu', 'us', 'import', 'world', 'none'];

const euro = (n: number) => `€${n.toFixed(2)}`;

/** Every country code the site knows, by market. */
function countriesByMarket(usOpen: boolean, registrations?: RegistrationsFile): Map<MarketId, Region[]> {
  const out = new Map<MarketId, Region[]>();
  for (const code of Object.keys(COUNTRY_NAMES_EN)) {
    const region = regionFor(code, 'choice', usOpen, registrations);
    out.set(region.market, [...(out.get(region.market) ?? []), region]);
  }
  return out;
}

/** "Belgium, the Netherlands and Germany" style list. */
function list(names: string[]): string {
  return names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}

/** Show only the offers that can ship to this country. */
export function marketDispatch(region: Region, offers: BarOffers, ordinary = false) {
  if (!region.country || !region.shipping.available || !offers) return null;
  // Outside a campaign, stock ships to every served destination.
  const stock = offers !== 'preorder' && (ordinary || (region.lanes.buyNow && stockRegion(geoAvailabilityRegion(region.country))));
  const preorder = offers !== 'stock' && region.lanes.preorder;
  if (!stock && !preorder) return null;
  const text = stock
    ? `Orders from stock ship ${stockShips('in days')}.` + (preorder ? ` With a pre-order, we ship by ${shipByDate('en')}.` : '')
    : `Pre-orders ship by ${shipByDate('en')}.`;
  return {text, preorder};
}

export function marketRows(usRate: number | null, registrations?: RegistrationsFile): MarketRow[] {
  const usOpen = usRate != null;
  const byMarket = countriesByMarket(usOpen, registrations);
  const euRates = SHIPPING_ZONES.map((z) => z.rate);
  const rows: MarketRow[] = [];
  for (const market of ORDER) {
    const regions = byMarket.get(market) ?? [];
    if (!regions.length) continue;
    const sample = regions[0];
    if (market === 'none') {
      rows.push({market, who: `Countries not served yet (${regions.length})`, currency: '-', includes: '-', shipping: 'Not yet'});
      continue;
    }
    const who =
      market === 'eu'
        ? `EU countries (${regions.length === EU_COUNTRY_CODES.length ? regions.length : `${regions.length} of ${EU_COUNTRY_CODES.length}`})`
        : market === 'us'
          ? 'United States'
          : market === 'import'
            ? list(IMPORT_COUNTRY_CODES.filter((c) => regions.some((r) => r.country === c)).map((c) => countryName(c)))
            : `Other destinations (${regions.length} countries)`;
    const shipping =
      market === 'eu'
        ? `From ${stockFrom()}, ${euro(Math.min(...euRates))} to ${euro(Math.max(...euRates))}`
        : market === 'us'
          ? `Flat US$${usRate!.toFixed(2)}`
          : `From ${stockFrom()}, rate at checkout`;
    rows.push({
      market,
      who,
      currency: sample.currency,
      includes: TAXES[sample.taxes],
      shipping,
    });
  }
  return rows;
}

/** The column headings, in the row's key order. */
export const MARKET_COLUMNS: Array<[keyof Omit<MarketRow, 'market'>, string]> = [
  ['who', 'Destination'],
  ['currency', 'Currency'],
  ['includes', 'Taxes'],
  ['shipping', 'Shipping'],
];
