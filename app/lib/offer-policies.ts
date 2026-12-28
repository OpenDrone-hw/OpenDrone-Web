/**
 * The return policy the structured data publishes, built from the sources
 * the pages and checkout read: the destinations in `shipping-rates.ts`, the
 * EU sale gate in `content/registrations.json` and the US rate in
 * `content/us-sales.json` (passed in as `usRate`, null while US sales are
 * closed).
 *
 * It lives once, on the Organization (root layout); every Offer points at it
 * by `@id`.
 *
 * Relative imports only, so node:test loads it without Vite.
 */

import {EU_COUNTRY_CODES} from './eu-countries.ts';
import {REGISTRATIONS, euSaleOpen, type RegistrationsFile} from './registrations.ts';
import {shippingQuote} from './shipping-rates.ts';

const SITE_ORIGIN = 'https://opendrone.be';

/** The withdrawal period of the terms (Art. 5.1, 14 calendar days from
 *  receipt, Art. 5.2); the buyer pays the return (Art. 5.5). US orders have
 *  their own 14 days after delivery (Art. 7ter.3).
 *  `offer-policies.test.ts` reads the terms to check. */
export const RETURN_WINDOW_DAYS = 14;

/** The countries outside the EU where Art. 7quater.2 of the terms gives the
 *  same 14 days. The other destinations follow their own law, so no policy
 *  is published for them. */
const WITHDRAWAL_COUNTRIES = ['GB', 'NO', 'IS', 'LI', 'TR'];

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

function policy(id: string, countries: string[], page: string): ReturnPolicy {
  return {
    '@type': 'MerchantReturnPolicy',
    '@id': `${SITE_ORIGIN}/#return-policy-${id}`,
    applicableCountry: countries,
    returnPolicyCategory: 'https://schema.org/MerchantReturnFiniteReturnWindow',
    merchantReturnDays: RETURN_WINDOW_DAYS,
    returnMethod: 'https://schema.org/ReturnByMail',
    returnFees: 'https://schema.org/ReturnFeesCustomerResponsibility',
    merchantReturnLink: `${SITE_ORIGIN}${page}`,
  };
}

/** EU countries open for sale (`saleApproved`), in the order of the list. */
function openEuCountries(registrations: RegistrationsFile): string[] {
  return EU_COUNTRY_CODES.filter((c) => euSaleOpen(c, registrations));
}

/** One policy per region whose buyers have the 14 days: EU, US, and the
 *  countries of Art. 7quater.2 sold direct. */
export function returnPolicies(
  usRate: number | null,
  registrations: RegistrationsFile = REGISTRATIONS,
): ReturnPolicy[] {
  const policies = [policy('eu', openEuCountries(registrations), '/en/herroepingsrecht')];
  if (usRate != null) policies.push(policy('us', ['US'], '/en/algemene-voorwaarden#art-7ter'));
  const intl = WITHDRAWAL_COUNTRIES.filter((c) => {
    const q = shippingQuote(c, registrations, usRate);
    return q?.kind === 'direct' && q.zone === 'international';
  });
  policies.push(policy('intl', intl, '/en/herroepingsrecht'));
  return policies.filter((p) => p.applicableCountry.length > 0);
}

/** The `@id` references an Offer carries to the Organization's policies. */
export function returnPolicyRefs(
  usRate: number | null,
  registrations: RegistrationsFile = REGISTRATIONS,
): Array<{'@id': string}> {
  return returnPolicies(usRate, registrations).map((p) => ({'@id': p['@id']}));
}
