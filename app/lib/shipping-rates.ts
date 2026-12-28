/**
 * Flat customer charges in EUR, including VAT: they must equal the rates of
 * the Shopify General delivery profile, which checkout charges for the final
 * address.
 * EU destinations retain their approvals and flat rates; the US retains its
 * sales gate and USD rate. Other permitted destinations accept preorders,
 * with shipping charges confirmed by Shopify at checkout.
 */

import {EU_COUNTRY_CODES} from './eu-countries.ts';
import {REGISTRATIONS, euSaleOpen, type RegistrationsFile} from './registrations.ts';
import {COUNTRY_NAMES_EN} from './country-names.ts';

/** Countries Incutec does not ship to. */
export const BLOCKED_COUNTRIES: ReadonlySet<string> = new Set(['RU', 'BY', 'IR', 'KP', 'SY', 'CU']);

/** The 27 EU member states, served by the EU allocation region. */
export const EU_COUNTRIES: ReadonlySet<string> = new Set(EU_COUNTRY_CODES);

export type ShippingZone = {
  id: 'be' | 'near' | 'eu' | 'eu_far' | 'eu_bg';
  /** Countries in the zone. Together the zones hold the EU27, once each. */
  countries: string[];
  /** Flat rate in EUR, VAT included. */
  rate: number;
};

/** The rate table, in the order a shipping page lists it. */
export const SHIPPING_ZONES: ShippingZone[] = [
  {id: 'be', countries: ['BE'], rate: 8.5},
  {id: 'near', countries: ['DE', 'FR', 'LU', 'NL'], rate: 9.95},
  {
    id: 'eu',
    countries: [...EU_COUNTRIES].filter((c) => !['BE', 'DE', 'FR', 'LU', 'NL', 'CY', 'EE', 'MT', 'BG'].includes(c)).sort(),
    rate: 12.95,
  },
  {id: 'eu_far', countries: ['CY', 'EE', 'MT'], rate: 16.95},
  {id: 'eu_bg', countries: ['BG'], rate: 39.95},
];

/** The US zone, sold direct only while US sales are open. Its rate is in
 *  USD, from `content/us-sales.json`. */
export const US_ZONE = 'us' as const;

/**
 * What a destination gets: `direct`, with a known EU/US flat rate or a
 * null international charge to be confirmed at checkout; `closed`, an EU country not approved for sale;
 * `shops`, not sold direct, retailer enquiries only; `blocked`, not sold at
 * all (`BLOCKED_COUNTRIES`).
 */
export type ShippingQuote =
  | {country: string; kind: 'blocked'}
  | {country: string; kind: 'shops'}
  | {country: string; kind: 'closed'}
  | {country: string; kind: 'direct'; zone: ShippingZone['id']; rate: number}
  | {country: string; kind: 'direct'; zone: typeof US_ZONE; rate: number; currency: 'USD'}
  | {country: string; kind: 'direct'; zone: 'international'; rate: null};

/** The quote for one supported destination, or null for an unknown country.
 *  `registrations` is for tests; the committed file is the default.
 *  `usRate` is the US rate while US sales are open (`usSalesRate`), null
 *  or omitted while they are closed: the US then buys through shops. */
export function shippingQuote(
  country: string | null,
  registrations: RegistrationsFile = REGISTRATIONS,
  usRate: number | null = null,
): ShippingQuote | null {
  const code = isoCode(country);
  if (!code) return null;
  if (BLOCKED_COUNTRIES.has(code)) return {country: code, kind: 'blocked'};
  if (UNINHABITED_TERRITORIES.has(code) || NO_SHOPIFY_ROUTE.has(code)) return {country: code, kind: 'shops'};
  const zone = SHIPPING_ZONES.find((z) => z.countries.includes(code));
  if (!zone) {
    if (code === 'US' && usRate != null) {
      return {country: code, kind: 'direct', zone: US_ZONE, rate: usRate, currency: 'USD'};
    }
    return code === 'US'
      ? {country: code, kind: 'shops'}
      : {country: code, kind: 'direct', zone: 'international', rate: null};
  }
  if (!euSaleOpen(code, registrations)) return {country: code, kind: 'closed'};
  return {country: code, kind: 'direct', zone: zone.id, rate: zone.rate};
}

/** What the order costs with its flat shipping rate, or null when the rate is only known at checkout. */
export function orderTotal(subtotal: {amount: string; currencyCode: string}, quote: ShippingQuote | null): number | null {
  if (quote?.kind !== 'direct' || quote.rate === null) return null;
  if (subtotal.currencyCode !== (quote.zone === US_ZONE ? 'USD' : 'EUR')) return null;
  return Math.round((Number(subtotal.amount) + quote.rate) * 100) / 100;
}

/** True for a quote in the US zone: a US consumer order. */
export function isUsQuote(quote: ShippingQuote | null | undefined): boolean {
  return quote?.kind === 'direct' && quote.zone === US_ZONE;
}

/** International preorders have no committed flat customer shipping charge. */
export function isInternationalQuote(quote: ShippingQuote | null | undefined): boolean {
  return quote?.kind === 'direct' && quote.zone === 'international';
}

/** True for a destination with no consumer checkout, such as the US while
 *  its gate is closed or a territory excluded from the destination picker. */
export function soldThroughShops(country: string | null, usRate: number | null = null): boolean {
  return shippingQuote(country, REGISTRATIONS, usRate)?.kind === 'shops';
}

/** Why a visitor from this country cannot buy direct: `shops` (no consumer
 *  checkout), `closed` (an EU country
 *  not open yet) or `blocked` (not sold at all, `BLOCKED_COUNTRIES`). Null
 *  for a country sold direct and an unknown one. */
export function notSoldDirect(
  country: string | null,
  usRate: number | null = null,
): 'shops' | 'closed' | 'blocked' | null {
  const kind = shippingQuote(country, REGISTRATIONS, usRate)?.kind;
  return kind === 'shops' || kind === 'closed' || kind === 'blocked' ? kind : null;
}

/** Destinations the cart offers free pickup at the Leuven office to.
 *  Shopify local pickup on the Leuven location supplies the checkout option. */
export const PICKUP_COUNTRIES: ReadonlySet<string> = new Set(['BE']);

/** True when the cart mentions free pickup for this destination. */
export function offersPickup(country: string | null): boolean {
  return PICKUP_COUNTRIES.has(country?.trim().toUpperCase() ?? '');
}

/** ISO 3166-1 country codes plus Shopify's XK destination for Kosovo. */
const DESTINATION_COUNTRIES = (
  'AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ ' +
  'CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR ' +
  'GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP ' +
  'KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT ' +
  'MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW ' +
  'SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG ' +
  'UM US UY UZ VA VC VE VG VI VN VU WF WS XK YE YT ZA ZM ZW'
).split(' ');

/** Territories with no postal addresses to ship to: Antarctica, Bouvet
 *  Island, Heard and McDonald Islands, South Georgia, the French Southern
 *  Territories, the US Minor Outlying Islands and the British Indian Ocean
 *  Territory. Left out of the picker; `shippingQuote` still prices them. */
export const UNINHABITED_TERRITORIES: ReadonlySet<string> = new Set([
  'AQ', 'BV', 'HM', 'GS', 'TF', 'UM', 'IO',
]);

/**
 * Destinations Shopify cannot sell to: in no Shopify market and no shipping
 * zone (Admin API, markets and the General delivery profile, read
 * 2026-11-11). A checkout to them dead-ends at the address step, so the site
 * treats them as not shipped to yet ("Not shipping to <country> yet" and the
 * launch-news signup) and the picker leaves them out. Re-check with
 * `npm run check:reach`; when Shopify adds a market or zone for one, remove
 * it here in the same PR.
 */
export const NO_SHOPIFY_ROUTE: ReadonlySet<string> = new Set([
  'AS', 'AX', 'BQ', 'CC', 'CX', 'EH', 'FM', 'GU', 'IM', 'IQ', 'MF', 'MH', 'MP', 'NF', 'PM', 'PN', 'PR', 'PS',
  'PW', 'SJ', 'TJ', 'TK', 'VI', 'WF', 'ZW',
]);

/** Every country the destination picker lists: supported destinations minus
 *  `BLOCKED_COUNTRIES`, `UNINHABITED_TERRITORIES` and `NO_SHOPIFY_ROUTE`. Checkout availability
 *  is decided separately by `shippingQuote`. */
export const SHIP_COUNTRY_CODES: readonly string[] = DESTINATION_COUNTRIES.filter(
  (code) => !BLOCKED_COUNTRIES.has(code) && !UNINHABITED_TERRITORIES.has(code) && !NO_SHOPIFY_ROUTE.has(code),
);

/** The destinations most orders go to, listed first in the picker, in
 *  this order, above a divider. */
export const LIKELY_SHIP_COUNTRIES: readonly string[] = ['BE', 'NL', 'DE', 'FR', 'LU'];

const optionsByLocale = new Map<string, Array<{code: string; name: string}>>();

/** The destination picker's options: every listed country, by
 *  name. The blocked countries are left out, from the same set
 *  `shippingQuote` refuses. Built once per locale. */
export function shipCountryOptions(locale = 'en'): Array<{code: string; name: string}> {
  let options = optionsByLocale.get(locale);
  if (!options) {
    // A plain comparison on accent-stripped names, not localeCompare: the
    // order must be the same in the Worker and in the browser (hydration).
    const key = (name: string) => name.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
    options = SHIP_COUNTRY_CODES.map((code) => ({code, name: countryName(code, locale)})).sort((a, b) =>
      key(a.name) < key(b.name) ? -1 : key(a.name) > key(b.name) ? 1 : 0,
    );
    optionsByLocale.set(locale, options);
  }
  return options;
}

/** One picker option: `rate` is the known flat charge, null when the charge
 *  is confirmed at checkout or the destination has no consumer checkout. */
export type ShipCountryOption = {code: string; name: string; rate: number | null};

/**
 * The destination picker in two groups: `likely` (Belgium, the
 * Netherlands, Germany, France, Luxembourg, in that order) goes first,
 * then a divider, then `rest`, every other listed country by name.
 * Each option carries its flat rate, or null where it buys through shops.
 */
export function shipCountryPicker(
  locale = 'en',
  usRate: number | null = null,
): {likely: ShipCountryOption[]; rest: ShipCountryOption[]} {
  const withRate = ({code, name}: {code: string; name: string}): ShipCountryOption => {
    const q = shippingQuote(code, REGISTRATIONS, usRate);
    return {code, name, rate: q?.kind === 'direct' ? q.rate : null};
  };
  const all = shipCountryOptions(locale);
  return {
    likely: LIKELY_SHIP_COUNTRIES.map((code) => withRate({code, name: countryName(code, locale)})),
    rest: all.filter((o) => !LIKELY_SHIP_COUNTRIES.includes(o.code)).map(withRate),
  };
}

/**
 * The English country name for a code, falling back to the code. English
 * names come from a fixed table (COUNTRY_NAMES_EN), never from Intl at render:
 * the Worker's and the browser's ICU disagree on some names (React #418).
 */
export function countryName(code: string, locale = 'en'): string {
  if (locale === 'en' && Object.hasOwn(COUNTRY_NAMES_EN, code)) return COUNTRY_NAMES_EN[code];
  try {
    return new Intl.DisplayNames([locale], {type: 'region'}).of(code) ?? code;
  } catch {
    return code;
  }
}

/** Cookie that holds the destination a buyer picked, shared by the product
 *  page, the added-to-cart dialog and the cart, and read by the server so the
 *  first render already quotes that country. Display only, like the rates:
 *  checkout charges the rate for the address the buyer enters there. */
export const SHIP_COUNTRY_COOKIE = 'od_ship_country';

const DESTINATION_SET: ReadonlySet<string> = new Set(DESTINATION_COUNTRIES);

/** A supported two-letter destination code, upper-cased, or null. */
function isoCode(value: string | null | undefined): string | null {
  const code = value?.trim().toUpperCase();
  return code && DESTINATION_SET.has(code) ? code : null;
}

/** The `document.cookie` / `Set-Cookie` string that keeps a picked
 *  destination for a year on the whole site. Null for a code the picker does
 *  not list, so a blocked or bogus pick is never kept. */
export function shipCountryCookie(country: string, secure = true): string | null {
  const code = isoCode(country);
  if (!code || !SHIP_COUNTRY_CODES.includes(code)) return null;
  return `${SHIP_COUNTRY_COOKIE}=${code}; Path=/; Max-Age=31536000; SameSite=Lax${secure ? '; Secure' : ''}`;
}

/** The picked destination from a `Cookie` header (or `document.cookie`). */
export function shipCountryFromCookie(cookieHeader: string | null | undefined): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(';')) {
    const eq = part.indexOf('=');
    if (eq < 0 || part.slice(0, eq).trim() !== SHIP_COUNTRY_COOKIE) continue;
    const code = isoCode(part.slice(eq + 1));
    return code && SHIP_COUNTRY_CODES.includes(code) ? code : null;
  }
  return null;
}

/** The first region subtag in an `Accept-Language` header, by preference
 *  weight: `de-DE,de;q=0.9` gives DE, `en-US` gives US. A bare language
 *  (`de`, `fr`, `en`) names no country and is skipped. */
export function countryFromAcceptLanguage(header: string | null | undefined): string | null {
  if (!header) return null;
  const tags = header
    .split(',')
    .map((entry, index) => {
      const [tag, ...params] = entry.trim().split(';');
      const q = params.map((p) => p.trim()).find((p) => p.startsWith('q='));
      const weight = q ? Number(q.slice(2)) : 1;
      return {tag: tag.trim(), weight: Number.isFinite(weight) ? weight : 0, index};
    })
    .filter((t) => t.tag && t.weight > 0)
    .sort((a, b) => b.weight - a.weight || a.index - b.index);
  for (const {tag} of tags) {
    // The region is the first two-letter subtag after the language
    // (`zh-Hant-TW` gives TW; a numeric region like `es-419` is skipped).
    const region = tag.split('-').slice(1).find((sub) => /^[A-Za-z]{2}$/.test(sub));
    const code = isoCode(region);
    if (code) return code;
  }
  return null;
}

/** The visitor's IP country when it is in `BLOCKED_COUNTRIES`, else null. */
export function blockedIpCountry(request: Request): string | null {
  const ip = isoCode(request.headers.get('CF-IPCountry'));
  return ip && BLOCKED_COUNTRIES.has(ip) ? ip : null;
}

/** True for a supported two-letter destination code, including Shopify's XK. */
export function isIsoCountry(value: string | null | undefined): boolean {
  return isoCode(value) !== null;
}

/**
 * The destination a cart request resolves to: a blocked IP country always,
 * else the country the browser forwarded (already validated), else
 * `shipCountryForRequest`.
 */
export function destinationForRequest(request: Request, forwarded: string | null): string | null {
  return blockedIpCountry(request) ?? forwarded ?? shipCountryForRequest(request);
}

/** Where the resolved country came from, in precedence order. */
export type CountrySource = 'blocked-ip' | 'link' | 'choice' | 'geo' | 'default';

/**
 * The one precedence every surface reads (`app/lib/region.ts` builds the
 * typed region on top of it):
 *
 * 1. `blocked-ip`: a visitor whose IP is in `BLOCKED_COUNTRIES` stays there;
 *    no cookie or link moves them to a country sold direct.
 * 2. `link`: a `?country=XX` query. On a page load the Worker turns it into
 *    the choice cookie and redirects to the URL without it
 *    (`countryLinkRedirect`), so it never outlives the landing and can never
 *    override a later pick in the header (the cause of the "cannot choose
 *    US / USD" fault: the query outranked the cookie on every revalidation).
 * 3. `choice`: the buyer's pick in the `od_ship_country` cookie (header
 *    switch, cart Ship to).
 * 4. `geo`: Cloudflare's `CF-IPCountry`.
 * 5. `default`: null. The browser language is never read: it says nothing
 *    about where a parcel goes, and reading it made prices and the ship line
 *    disagree for a visitor with no known IP country.
 */
export function resolveCountry(request: Request): {country: string | null; source: CountrySource} {
  const blocked = blockedIpCountry(request);
  if (blocked) return {country: blocked, source: 'blocked-ip'};
  const link = isoCode(new URL(request.url).searchParams.get('country'));
  if (link) return {country: link, source: 'link'};
  const picked = shipCountryFromCookie(request.headers.get('Cookie'));
  if (picked) return {country: picked, source: 'choice'};
  const ip = isoCode(request.headers.get('CF-IPCountry'));
  if (ip) return {country: ip, source: 'geo'};
  return {country: null, source: 'default'};
}

/** The destination the shop quotes for this request (`resolveCountry`). */
export function shipCountryForRequest(request: Request): string | null {
  return resolveCountry(request).country;
}

/** True for a React Router data request (`/path.data`), a revalidation. */
function isDataRequest(url: URL): boolean {
  return url.pathname.endsWith('.data');
}

/** Paths whose `country` query is a form field, not a region link. */
const COUNTRY_FIELD_PATH = /^\/(api|shop|account)(\/|$)/;

/**
 * The cookie an explicit `?country=XX` link sets, so the choice survives the
 * next page the way the region switch does. Null without the parameter, for
 * a code the picker does not list, for a blocked IP country (no link moves
 * it), when the cookie already holds that country, and for a data request:
 * a revalidation of a page that still carries the link must never write the
 * cookie back over a pick made since.
 */
export function queryCountryCookie(request: Request): string | null {
  if (blockedIpCountry(request)) return null;
  const url = new URL(request.url);
  if (isDataRequest(url) || COUNTRY_FIELD_PATH.test(url.pathname)) return null;
  const code = isoCode(url.searchParams.get('country'));
  if (!code || shipCountryFromCookie(request.headers.get('Cookie')) === code) return null;
  return shipCountryCookie(code, url.protocol === 'https:');
}

/**
 * A page load with `?country=XX` (GET, not a data request, not a form
 * route): a 302 to the same URL without the parameter that stores the
 * choice in the cookie. The link then acts once, as a choice, and the URL
 * the visitor keeps, shares or has indexed is region-free. Null when there
 * is nothing to redirect.
 */
export function countryLinkRedirect(request: Request): Response | null {
  if (request.method !== 'GET') return null;
  const url = new URL(request.url);
  if (!url.searchParams.has('country') || isDataRequest(url) || COUNTRY_FIELD_PATH.test(url.pathname)) return null;
  if (/\.[a-z0-9]+$/i.test(url.pathname)) return null;
  const cookie = queryCountryCookie(request);
  url.searchParams.delete('country');
  const headers = new Headers({Location: url.pathname + url.search + url.hash, 'Cache-Control': 'no-store'});
  if (cookie) headers.append('Set-Cookie', cookie);
  return new Response(null, {status: 302, headers});
}

/**
 * The country the batch 1 ship line follows (app/lib/geo-availability.ts):
 * the same `resolveCountry` answer as prices and the cart, so the ship line
 * and the price can never describe two different countries.
 */
export function geoCountryForRequest(request: Request): string | null {
  return resolveCountry(request).country;
}

/**
 * The one country the buy button (root loader) and the server-side add
 * refusal read: `shipCountryForRequest`, also used by the cart and checkout.
 */
export function buyerCountry(request: Request, _usRate: number | null): string | null {
  return shipCountryForRequest(request);
}

/**
 * The country the cart page quotes: the country the cart itself carries
 * (`buyerIdentity.countryCode`, the market Shopify prices it in), so the
 * currency, the Ship to line and the VAT wording always agree. A visitor
 * in a blocked country stays there, and a cart with no country falls back
 * to the visitor's country.
 */
export function cartQuoteCountry(
  cartCountry: string | null | undefined,
  visitorCountry: string | null,
  usRate: number | null,
): string | null {
  const cart = isoCode(cartCountry);
  if (!cart) return visitorCountry;
  if (visitorCountry && shippingQuote(visitorCountry, undefined, usRate)?.kind === 'blocked') return visitorCountry;
  return cart;
}
