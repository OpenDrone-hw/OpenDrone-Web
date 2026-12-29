/**
 * The batch 1 ship line by visitor country, and the schema.org availability
 * that goes with it, so the copy and the structured data never disagree.
 *
 * - `eu`: Cloudflare's `CF-IPCountry` is an EU member state (the one list,
 *   `eu-countries.ts`): "In stock in Belgium." InStock.
 * - `intl`: any other known country: "Pre-order, ships with batch 2."
 *   PreOrder.
 * - `fallback`: no header or an unknown country (`XX`, Tor): no override.
 *   The line stays the batch 1 promise of `content/preorders.json` (#784)
 *   and the offer keeps its PreOrder availability: an
 *   "in stock" claim nobody can tie to a country is the riskier mistake.
 *
 * The line replaces the batch 1 promise wherever a ship chip or ship line
 * shows it (product page, availability rows, cart, added-to-cart dialog);
 * the promise text itself, the checkout line property and the allocation are
 * unchanged. The country is where the visitor orders to
 * (`geoCountryForRequest` in shipping-rates.ts: `?country=XX`, the picked
 * destination cookie the cart and allocation read, else `CF-IPCountry`), so a
 * visitor who switches destination reads that destination's line, and
 * LocationNotice says so once. In the `eu` region a batch 1 SKU is sold as
 * stock: "Add to cart", not "Pre-order" (`useGeoInStock`).
 *
 * Bundler-free (type-only imports) so the node:test suites can load it.
 */

import type {Locale} from './i18n.ts';
import type {RootCard} from './product-shapes.ts';
import {EU_COUNTRY_CODES, IMPORT_COUNTRY_CODES} from './eu-countries.ts';
import {stockWords, type Region} from './preorder-campaign.ts';
import {isPausedVariant} from './product-content.ts';
import {SALES, salesBatch, stockShipsTo, type SalesModel} from './sales-model.ts';

/**
 * - `eu`: an EU member state: batch 1 stock, "In stock in Belgium."
 * - `import`: UK, Switzerland, Norway (`IMPORT_COUNTRY_CODES`, allocation region NEAR):
 *   batch 2 like `intl` (batch 1 is EU only, `paidRegions`), plus
 *   "Import VAT and duties: paid by you on delivery, unless collected at checkout." (`GEO_DUTIES_NOTE`).
 * - `intl`: any other known country except the US: batch 2 only.
 * - `us`: only while US sales are closed (`PUBLIC_US_SALES`): "Not shipping to the US yet.", no ship promise.
 *   Open, the US is `intl`.
 * - `fallback`: no known country: the batch promise itself.
 */
export type GeoAvailabilityRegion = 'eu' | 'import' | 'intl' | 'us' | 'fallback';
export type KnownGeoRegion = Exclude<GeoAvailabilityRegion, 'fallback'>;

const EU: ReadonlySet<string> = new Set(EU_COUNTRY_CODES);
const IMPORT: ReadonlySet<string> = new Set(IMPORT_COUNTRY_CODES);

/**
 * The region of a visitor country (already validated, or null). `usOpen` is
 * the US sales gate with its rate (`usSalesRate`, the root loader's
 * `usShippingRate`): open, the US reads batch 2 like every other
 * destination outside the EU (duties are in its price, so no duties note);
 * closed, it reads "Not shipping to the US yet."
 */
export function geoAvailabilityRegion(country: string | null | undefined, usOpen = false): GeoAvailabilityRegion {
  if (!country) return 'fallback';
  const code = country.toUpperCase();
  if (EU.has(code)) return 'eu';
  if (IMPORT.has(code)) return 'import';
  return code === 'US' && !usOpen ? 'us' : 'intl';
}

/** The allocation region of a visitor region. */
const CAMPAIGN_REGION: Record<KnownGeoRegion, Region> = {eu: 'EU', import: 'NEAR', intl: 'INT', us: 'US'};

/** True for a region stock ships to (`paidRegions` in `content/preorders.json`,
 *  while a product has a stock batch): sold as stock, not as a pre-order. */
export function stockRegion(region: GeoAvailabilityRegion | null | undefined): boolean {
  return stockRegionIn(region, SALES);
}

/** {@link stockRegion} for a given model (tests pass a fixture). */
export function stockRegionIn(region: GeoAvailabilityRegion | null | undefined, model: SalesModel): boolean {
  return Boolean(region && region !== 'fallback' && stockShipsTo(CAMPAIGN_REGION[region], model));
}

/** Working days (Monday to Friday) until the Shopify fulfil-by deadline of
 *  released stock (`preorder-fulfilment.ts`). No page shows it. */
export const STOCK_SHIP_WORKING_DAYS = 5;

/** Where stock is held, as a locale's line needs it: "in Belgium", "en Belgique". */
function stockIn(locale: Locale, model: SalesModel = SALES): string {
  return locale === 'fr' ? model.stockFrom.frIn : `in ${model.stockFrom[locale]}`;
}

const IN_STOCK: Record<Locale, string> = {en: 'In stock', nl: 'Op voorraad', fr: 'En stock'};

/** The line a visitor reads instead of the batch 1 promise, per locale:
 *  `eu` is the stock line, the others the pre-order line of that region. */
export function geoAvailabilityCopy(model: SalesModel = SALES): Record<Locale, Record<KnownGeoRegion, string>> {
  return {
    en: {
      eu: `${IN_STOCK.en} ${stockIn('en', model)}.`,
      import: `Pre-order, ships with ${salesBatch('en', model)}.`,
      intl: `Pre-order, ships with ${salesBatch('en', model)}.`,
      us: 'Not shipping to the US yet.',
    },
    nl: {
      eu: `${IN_STOCK.nl} ${stockIn('nl', model)}.`,
      import: `Pre-order, wordt verzonden met ${salesBatch('nl', model)}.`,
      intl: `Pre-order, wordt verzonden met ${salesBatch('nl', model)}.`,
      us: 'Nog geen verzending naar de VS.',
    },
    fr: {
      eu: `${IN_STOCK.fr} ${stockIn('fr', model)}.`,
      import: `Précommande, expédiée avec le ${salesBatch('fr', model)}.`,
      intl: `Précommande, expédiée avec le ${salesBatch('fr', model)}.`,
      us: 'Pas encore de livraison aux États-Unis.',
    },
  };
}

/** {@link geoAvailabilityCopy} of the shop's model. */
export const GEO_AVAILABILITY_COPY = geoAvailabilityCopy();

/** The duties note of the `import` region: PDP buy box, cart, bar, location notice. */
export const GEO_DUTIES_NOTE: Record<Locale, string> = {
  en: 'Import VAT and duties: paid by you on delivery, unless collected at checkout.',
  nl: 'Invoer-btw en invoerrechten: bij levering door jou betaald, tenzij geïnd bij de checkout.',
  fr: 'TVA à l’importation et droits : à votre charge à la livraison, sauf s’ils sont perçus au paiement.',
};

/** The duties note for a region, or null outside the `import` region. */
export function geoDutiesNote(region: GeoAvailabilityRegion | null | undefined, locale: Locale): string | null {
  return region === 'import' ? GEO_DUTIES_NOTE[locale] : null;
}

/** The line for a region, or null to keep the batch 1 promise (fallback).
 *  A region stock ships to reads the stock line (the `eu` entry); any other
 *  reads its pre-order line. */
export function geoShipText(region: GeoAvailabilityRegion, locale: Locale, model: SalesModel = SALES): string | null {
  if (region === 'fallback') return null;
  const copy = model === SALES ? GEO_AVAILABILITY_COPY[locale] : geoAvailabilityCopy(model)[locale];
  if (stockRegionIn(region, model)) return copy.eu;
  return region === 'eu' ? copy.intl : copy[region];
}

/** A region's line with its duties note: the bar and the location notice. */
export function geoFullLine(region: GeoAvailabilityRegion, locale: Locale): string | null {
  const line = geoShipText(region, locale);
  const duties = geoDutiesNote(region, locale);
  return line && duties ? `${line} ${duties}` : line;
}

/** schema.org Offer fields that match the line of a region. */
export type GeoOfferAvailability = {
  availability: 'https://schema.org/InStock' | 'https://schema.org/PreOrder';
};

/**
 * Where an Offer is not sold: the US while US sales are on hold (no US rate),
 * so no visitor or crawler reads an InStock or PreOrder offer as orderable
 * from the US. Spread into every Offer of the product's structured data.
 */
export function offerRegionRestriction(usSalesOpen: boolean): {ineligibleRegion?: Array<{'@type': 'Country'; name: string}>} {
  return usSalesOpen ? {} : {ineligibleRegion: [{'@type': 'Country', name: 'US'}]};
}

/** The offer fields of a region, or null to keep the offer as it is (fallback). */
export function geoOfferAvailability(region: GeoAvailabilityRegion): GeoOfferAvailability | null {
  // US (on hold) keeps the offer as it is: crawlers come from the US, and an
  // OutOfStock there would read as out of stock everywhere.
  if (stockRegion(region)) return {availability: 'https://schema.org/InStock'};
  if (region === 'intl' || region === 'import' || region === 'eu') return {availability: 'https://schema.org/PreOrder'};
  return null;
}

/** True when the buyer's next unit comes out of paid batch 1 stock (not once
 *  it is sold out, nor for a buyer whose region it does not ship to). */
export function hasBatchOne(campaign: {paidStock: boolean} | null | undefined): boolean {
  return Boolean(campaign?.paidStock);
}

/**
 * True when the visitor's next unit is batch 1 stock (`paidStock`, its
 * promise one of `batchOne`) and their region reads it as in stock: the EU.
 * The buy button then says "Add to cart", not "Pre-order".
 */
export function geoInStock(
  region: GeoAvailabilityRegion | null | undefined,
  campaign: {paidStock: boolean; shipPromise?: string | null} | null | undefined,
  batchOne: ReadonlySet<string>,
): boolean {
  return stockRegion(region) && hasBatchOne(campaign) && Boolean(campaign?.shipPromise && batchOne.has(campaign.shipPromise));
}

/** The ship promises of paid batch 1 stock in `content/preorders.json`. */
export function batchOnePromises(config: {
  skus: Record<string, {batches: ReadonlyArray<{paid?: boolean; ships?: string; [key: string]: unknown}>}>;
  soldUnder?: unknown;
}): ReadonlySet<string> {
  const out = new Set<string>();
  for (const sku of Object.values(config.skus)) for (const b of sku.batches) if (b.paid && b.ships) for (const words of stockWords(b.ships)) out.add(words);
  // The wording batch 1 was sold under before (`soldUnder` in preorders.json,
  // "ships late November 2026"): a cart line or order that still carries it
  // is the same stock.
  const eras = config.soldUnder === undefined ? [] : Array.isArray(config.soldUnder) ? config.soldUnder : [config.soldUnder];
  if (out.size) for (const era of eras as Array<{paidShips?: unknown}>) if (typeof era?.paidShips === 'string' && era.paidShips) out.add(era.paidShips);
  return out;
}

/**
 * One Offer's availability: sold out stays OutOfStock; a batch 1 offer takes
 * the visitor's region when there is one (`geo`); otherwise a pre-order is
 * PreOrder and the rest InStock.
 */
export function offerAvailability(
  offer: {availableForSale: boolean; preorder: boolean; batchOne: boolean},
  geo: GeoOfferAvailability | null,
): {availability: string} {
  if (!offer.availableForSale) return {availability: 'https://schema.org/OutOfStock'};
  if (offer.batchOne && geo) return {...geo};
  return {availability: offer.preorder ? 'https://schema.org/PreOrder' : 'https://schema.org/InStock'};
}

/** The site-wide availability banner: its heading, line labels and dismiss label. */
export const GEO_BANNER_COPY: Record<Locale, Record<KnownGeoRegion, string> & {title: string; dismiss: string}> = {
  en: {title: 'Availability', eu: 'EU', import: 'UK, CH, NO', intl: 'Elsewhere', us: 'US', dismiss: 'Dismiss the availability notice'},
  nl: {title: 'Beschikbaarheid', eu: 'EU', import: 'VK, CH, NO', intl: 'Elders', us: 'VS', dismiss: 'Melding over beschikbaarheid sluiten'},
  fr: {title: 'Disponibilité', eu: 'UE', import: 'R.-U., CH, NO', intl: 'Ailleurs', us: 'É.-U.', dismiss: 'Fermer l’avis de disponibilité'},
};

/** The short line per region, for chips. */
export const GEO_BAR_SHORT: Record<Locale, Record<KnownGeoRegion, string>> = {
  en: {eu: IN_STOCK.en, import: 'Pre-order + duties', intl: 'Pre-order', us: 'Not shipping to the US yet'},
  nl: {eu: IN_STOCK.nl, import: 'Pre-order + rechten', intl: 'Pre-order', us: 'Nog geen verzending naar de VS'},
  fr: {eu: IN_STOCK.fr, import: 'Précommande + droits', intl: 'Précommande', us: 'Pas encore de livraison aux É.-U.'},
};

export type BarOffers = 'stock' | 'preorder' | 'mixed' | null;

/** Use the same offers as the buy box. A Buy now board can also have a pre-order. */
export function barOffers(products: readonly RootCard[], handle?: string): BarOffers {
  let stock = false;
  let preorder = false;
  for (const product of products) {
    if (handle && product.handle !== handle) continue;
    for (const variant of product.variants.nodes) {
      if (isPausedVariant(product.handle, variant.selectedOptions)) continue;
      // A family with a sold-out option cannot promise stock for the selected item.
      if (!variant.availableForSale || variant.availability === 'sold_out') {
        if (handle) return null;
        continue;
      }
      const now = variant.offer === 'buy_now' || variant.availability === 'in_stock' || variant.campaign?.paidStock;
      if (now && variant.campaign?.paidLeft !== 0) stock = true;
      if ((!now && variant.availability === 'preorder') || variant.preorderOffer?.availableForSale) preorder = true;
    }
  }
  return stock ? (preorder ? 'mixed' : 'stock') : preorder ? 'preorder' : null;
}

const BOARDS = {'openfc-lite': 'FC', openesc: 'ESC'};
/** The boards the bar may call in stock. */
export function boardsInStock(products: readonly RootCard[]): string[] {
  return Object.entries(BOARDS).filter(([handle]) => ['stock', 'mixed'].includes(barOffers(products, handle) ?? '')).map(([, name]) => name);
}

/** The bar's words; `batch` is the pre-order batch ("batch 2", "lot 2") and `boards` what is in stock. No line names a date. */
const BAR = {
  en: (batch: string, short: boolean, boards: string[]) => ({
    preorder: `${capital(batch)} is open for pre-order`,
    mixed: `${boards.length ? `${boards.join(' and ')} in stock` : IN_STOCK.en}, ${short ? `pre-order ${batch}` : `${batch} open for pre-order`}`,
  }),
  nl: (batch: string, short: boolean, boards: string[]) => ({
    preorder: `${capital(batch)} is open voor pre-order`,
    mixed: `${boards.length ? `${boards.join(' en ')} op voorraad` : IN_STOCK.nl}, ${short ? `pre-order ${batch}` : `${batch} open voor pre-order`}`,
  }),
  fr: (batch: string, short: boolean, boards: string[]) => ({
    preorder: `Le ${batch} est ouvert en précommande`,
    mixed: short ? `${IN_STOCK.fr}, ${batch} en précommande` : `${boards.length ? `${boards.join(' et ')} en stock` : IN_STOCK.fr}, ${batch} ouvert en précommande`,
  }),
};

function capital(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Stock requires both a sellable offer and a destination that can receive it; null when there is nothing to say.
 *  `ordinary`: no campaign is running, so stock ships to every served destination. */
export function geoBarText(region: GeoAvailabilityRegion, locale: Locale, short: boolean, offers: BarOffers, model: SalesModel = SALES, ordinary = false, boards: string[] = Object.values(BOARDS)): string | null {
  if (region === 'us') return (short ? GEO_BAR_SHORT[locale].us : GEO_AVAILABILITY_COPY[locale].us).replace(/\.$/, '');
  const words = {...BAR[locale](salesBatch(locale, model), short, boards), stock: `${IN_STOCK[locale]} ${stockIn(locale, model)}`};
  if (!offers || region === 'fallback') return null;
  if (ordinary || stockRegionIn(region, model)) return words[offers];
  return offers === 'stock' ? null : words.preorder;
}

/** localStorage key of a dismissed banner; bump it when the lines change.
 *  It holds '1', or the words of the announcement that was dismissed. */
export const GEO_BANNER_DISMISSED_KEY = 'od-availability-bar-v2';

export type Announcement = {text: string; link: string | null};

/** A day that exists, written like 2027-01-31. */
export function isDay(text: string): boolean {
  const day = new Date(`${text}T00:00:00Z`);
  return !Number.isNaN(day.getTime()) && day.toISOString().slice(0, 10) === text;
}

/**
 * One line of the shop's own in the bar (content/copy/site.json `announcement`),
 * in place of the availability line up to and including its last day. Null while
 * it is empty, that day has passed or is not written as a day.
 */
export function announcementOn(today: string, text = '', link = '', until = ''): Announcement | null {
  const last = until.trim();
  if (!text.trim() || (last && (!isDay(last) || today > last))) return null;
  return {text: text.trim(), link: link.trim() || null};
}

/** Skip the banner on tools, guides and its own destination pages. Match whole segments, with or
 *  without a locale segment (the same en/nl/fr as i18n.ts LOCALES; that module is not
 *  importable from plain Node tests). */
const GEO_BANNER_EXCLUDED_ROOTS = ['flash', 'guides', 'markets', 'shipping'] as const;
const PATH_LOCALES = new Set(['en', 'nl', 'fr']);

export function availabilityBannerHiddenOn(pathname: string): boolean {
  const segments = pathname.split('?')[0]!.split('#')[0]!.split('/').filter(Boolean);
  if (PATH_LOCALES.has(segments[0] ?? '')) segments.shift();
  return (GEO_BANNER_EXCLUDED_ROOTS as readonly string[]).includes((segments[0] ?? '').toLowerCase());
}

/**
 * The banner's lines: the visitor's own line when the country is known, both
 * lines when it is not. Every line carries its text label ("EU", "Outside
 * the EU"), so nothing depends on colour.
 */
export function geoBannerLines(
  region: GeoAvailabilityRegion,
  locale: Locale,
): Array<{region: KnownGeoRegion; label: string; text: string}> {
  const regions: KnownGeoRegion[] = region === 'fallback' ? ['eu', 'intl'] : [region];
  return regions.map((r) => ({region: r, label: GEO_BANNER_COPY[locale][r], text: geoFullLine(r, locale) ?? ''}));
}

/** The location notice and its dismiss label. */
export const GEO_NOTICE_COPY: Record<Locale, {destination: string; dismiss: string}> = {
  en: {destination: 'Shipping to {country}.', dismiss: 'Dismiss the shipping notice'},
  nl: {destination: 'Verzending naar {country}.', dismiss: 'Melding over verzending sluiten'},
  fr: {destination: 'Livraison vers {country}.', dismiss: 'Fermer l’avis de livraison'},
};

/**
 * True when a cart line is a pre-order for this visitor: it carries a ship
 * promise, and that promise is not batch 1 stock read as stock in their
 * region (`stockRegion`). "Early bird preorder prices." shows only then.
 */
export function geoPreorderLine(
  promise: string | null | undefined,
  region: GeoAvailabilityRegion | null | undefined,
  batchOne: ReadonlySet<string>,
): boolean {
  if (!promise) return false;
  return !(stockRegion(region) && batchOne.has(promise));
}

