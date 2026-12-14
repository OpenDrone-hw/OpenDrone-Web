/**
 * The return policy and shipping details the structured data publishes,
 * built from the sources the pages and checkout read: the rate table and
 * destinations in `shipping-rates.ts`, the EU sale gate in
 * `content/registrations.json`, the US rate in `content/us-sales.json`
 * (passed in as `usRate`, null while US sales are closed) and the stock
 * line's handling time in `geo-availability.ts`.
 *
 * The return policy lives once, on the Organization (root layout); every
 * Offer points at it by `@id`. Shipping details sit on each Offer, in the
 * offer's own currency only (Google requires the shipping currency to
 * equal the offer currency).
 *
 * Relative imports only, so node:test loads it without Vite.
 */

import {EU_COUNTRY_CODES} from './eu-countries.ts';
import {STOCK_SHIPS_WITHIN_DAYS} from './geo-availability.ts';
import {REGISTRATIONS, euSaleOpen, type RegistrationsFile} from './registrations.ts';
import {SHIPPING_ZONES, SHIP_COUNTRY_CODES, US_ZONE, shippingQuote} from './shipping-rates.ts';

const SITE_ORIGIN = 'https://opendrone.be';

/** The withdrawal period of the terms (Art. 5.1, 14 calendar days from
 *  receipt, Art. 5.2); the buyer pays the return (Art. 5.5). The same
 *  article applies to US (Art. 7ter.3) and other non-EU deliveries
 *  (Art. 7quater.1). `offer-policies.test.ts` reads the terms to check. */
export const RETURN_WINDOW_DAYS = 14;

/** Google reads at most 50 countries per policy. */
const MAX_COUNTRIES_PER_POLICY = 50;

export type ReturnPolicy = {
  '@type': 'MerchantReturnPolicy';
  '@id': string;
  applicableCountry: string[];
  returnPolicyCategory: 'https://schema.org/MerchantReturnFiniteReturnWindow';
  merchantReturnDays: number;
  returnMethod: 'https://schema.org/ReturnByMail';
  returnFees: 'https://schema.org/ReturnFeesCustomerResponsibility';
  merchantReturnLink: string;
};

function policy(id: string, countries: string[]): ReturnPolicy {
  return {
    '@type': 'MerchantReturnPolicy',
    '@id': `${SITE_ORIGIN}/#return-policy-${id}`,
    applicableCountry: countries,
    returnPolicyCategory: 'https://schema.org/MerchantReturnFiniteReturnWindow',
    merchantReturnDays: RETURN_WINDOW_DAYS,
    returnMethod: 'https://schema.org/ReturnByMail',
    returnFees: 'https://schema.org/ReturnFeesCustomerResponsibility',
    merchantReturnLink: `${SITE_ORIGIN}/en/herroepingsrecht`,
  };
}

/** EU countries open for sale (`saleApproved`), in the order of the list. */
function openEuCountries(registrations: RegistrationsFile): string[] {
  return EU_COUNTRY_CODES.filter((c) => euSaleOpen(c, registrations));
}

/**
 * Every country sold direct, one policy per region (EU, US, the other
 * checkout destinations in chunks of 50): the same terms everywhere.
 */
export function returnPolicies(
  usRate: number | null,
  registrations: RegistrationsFile = REGISTRATIONS,
): ReturnPolicy[] {
  const policies = [policy('eu', openEuCountries(registrations))];
  if (usRate != null) policies.push(policy('us', ['US']));
  const intl = SHIP_COUNTRY_CODES.filter((c) => {
    const q = shippingQuote(c, registrations, usRate);
    return q?.kind === 'direct' && q.zone === 'international';
  });
  for (let i = 0; i * MAX_COUNTRIES_PER_POLICY < intl.length; i++) {
    policies.push(policy(`intl-${i + 1}`, intl.slice(i * MAX_COUNTRIES_PER_POLICY, (i + 1) * MAX_COUNTRIES_PER_POLICY)));
  }
  return policies.filter((p) => p.applicableCountry.length > 0);
}

/** The `@id` references an Offer carries to the Organization's policies. */
export function returnPolicyRefs(
  usRate: number | null,
  registrations: RegistrationsFile = REGISTRATIONS,
): Array<{'@id': string}> {
  return returnPolicies(usRate, registrations).map((p) => ({'@id': p['@id']}));
}

export type OfferShippingDetails = {
  '@type': 'OfferShippingDetails';
  shippingRate: {'@type': 'MonetaryAmount'; value: number; currency: 'EUR' | 'USD'};
  shippingDestination: Array<{'@type': 'DefinedRegion'; addressCountry: string}>;
  deliveryTime?: {
    '@type': 'ShippingDeliveryTime';
    handlingTime: {'@type': 'QuantitativeValue'; minValue: number; maxValue: number; unitCode: 'DAY'};
  };
};

function details(
  rate: number,
  currency: 'EUR' | 'USD',
  countries: string[],
  inStock: boolean,
): OfferShippingDetails {
  return {
    '@type': 'OfferShippingDetails',
    shippingRate: {'@type': 'MonetaryAmount', value: rate, currency},
    shippingDestination: countries.map((c) => ({'@type': 'DefinedRegion', addressCountry: c})),
    // Only the stock line states a time ("ships within a week"); a
    // pre-order ships on its batch date (the offer's availabilityStarts).
    // No transit time is published: the shop states none.
    ...(inStock
      ? {
          deliveryTime: {
            '@type': 'ShippingDeliveryTime',
            handlingTime: {'@type': 'QuantitativeValue', minValue: 0, maxValue: STOCK_SHIPS_WITHIN_DAYS, unitCode: 'DAY'},
          },
        }
      : {}),
  } as OfferShippingDetails;
}

/** The EU flat-rate zones, each with its countries open for sale. */
function euDetails(inStock: boolean, registrations: RegistrationsFile): OfferShippingDetails[] {
  return SHIPPING_ZONES.map((z) => ({rate: z.rate, countries: z.countries.filter((c) => euSaleOpen(c, registrations))}))
    .filter((z) => z.countries.length > 0)
    .map((z) => details(z.rate, 'EUR', z.countries, inStock));
}

/**
 * The shipping details of one Offer: the flat rates for the market the
 * offer is priced in. An EUR offer seen from the EU (or from an unknown
 * country, whose price is the EU price) carries the EU zones; a USD offer
 * seen from the US carries the US rate while US sales are open. Any other
 * destination has no flat rate (Shopify prices it by weight at checkout),
 * so the offer carries none.
 */
export function offerShippingDetails({
  currency,
  country,
  usRate,
  inStock,
  registrations = REGISTRATIONS,
}: {
  currency: string | null | undefined;
  country: string | null | undefined;
  usRate: number | null;
  inStock: boolean;
  registrations?: RegistrationsFile;
}): OfferShippingDetails[] {
  const quote = country ? shippingQuote(country, registrations, usRate) : null;
  if (country && quote?.kind !== 'direct') return [];
  const zone = quote?.kind === 'direct' ? quote.zone : null;
  if (zone === US_ZONE) {
    return currency === 'USD' && usRate != null ? [details(usRate, 'USD', ['US'], false)] : [];
  }
  if (zone === 'international') return [];
  return currency === 'EUR' ? euDetails(inStock, registrations) : [];
}
