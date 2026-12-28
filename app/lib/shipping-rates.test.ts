import assert from 'node:assert/strict';
import fs from 'node:fs';
import {describe, it} from 'node:test';
import {
  BLOCKED_COUNTRIES,
  EU_COUNTRIES,
  SHIPPING_ZONES,
  LIKELY_SHIP_COUNTRIES,
  SHIP_COUNTRY_CODES,
  UNINHABITED_TERRITORIES,
  countryFromAcceptLanguage,
  cartQuoteCountry,
  countryName,
  shipCountryCookie,
  shipCountryForRequest,
  geoCountryForRequest,
  shipCountryFromCookie,
  shipCountryOptions,
  shipCountryPicker,
  shippingQuote,
  notSoldDirect,
  offersPickup,
  orderTotal,
  queryCountryCookie,
  soldThroughShops,
} from './shipping-rates.ts';

/** Every EU country open: the rate table alone, without the sale gate. */
const ALL_OPEN = Object.fromEntries([...EU_COUNTRIES].map((c) => [c, {saleApproved: true, offerNeedsNumber: false}]));

describe('shippingQuote', () => {
  const rate = (c: string) => {
    const q = shippingQuote(c, ALL_OPEN);
    return q?.kind === 'direct' ? q.rate : null;
  };

  it('uses the flat bpost rate table inside the EU', () => {
    assert.equal(rate('BE'), 8.5);
    for (const c of ['DE', 'FR', 'LU', 'NL']) assert.equal(rate(c), 9.95);
    for (const c of ['AT', 'ES', 'IT', 'PL', 'SE']) assert.equal(rate(c), 12.95);
    for (const c of ['CY', 'EE', 'MT']) assert.equal(rate(c), 16.95);
  });

  it('sells Bulgaria direct at its own rate', () => {
    assert.deepEqual(shippingQuote('BG', ALL_OPEN), {country: 'BG', kind: 'direct', zone: 'eu_bg', rate: 39.95});
  });

  it('retains the flat rate zones for exactly the EU27', () => {
    const all = SHIPPING_ZONES.flatMap((z) => z.countries);
    assert.equal(new Set(all).size, all.length);
    assert.deepEqual([...all].sort(), [...EU_COUNTRIES].sort());
    assert.equal(EU_COUNTRIES.size, 27);
    for (const c of EU_COUNTRIES) assert.equal(shippingQuote(c, ALL_OPEN)?.kind, 'direct', c);
  });

  it('keeps an EU country closed until the number its offer needs is set', () => {
    const file = (de: string | null) => ({
      DE: {weee: de, packaging: null, saleApproved: true, offerNeedsNumber: true},
      NL: {weee: null, packaging: null, saleApproved: true, offerNeedsNumber: false},
    });
    assert.deepEqual(shippingQuote('DE', file(null)), {country: 'DE', kind: 'closed'});
    assert.equal(shippingQuote('DE', file('DE12345678'))?.kind, 'direct');
    assert.equal(shippingQuote('NL', file(null))?.kind, 'direct');
    assert.equal(notSoldDirect('US'), 'shops');
    assert.equal(notSoldDirect('RU'), 'blocked');
    assert.equal(notSoldDirect('BY'), 'blocked');
    assert.equal(notSoldDirect(null), null);
  });

  it('sells direct to every EU country on the committed file', () => {
    for (const c of EU_COUNTRIES) assert.equal(notSoldDirect(c), null, c);
  });

  it('accepts permitted international destinations with an unknown checkout shipping charge', () => {
    for (const c of ['GB', 'CH', 'NO', 'IS', 'LI', 'CA', 'AU', 'JP', 'XK']) {
      assert.deepEqual(shippingQuote(c), {country: c, kind: 'direct', zone: 'international', rate: null});
      assert.equal(soldThroughShops(c), false, c);
      assert.equal(notSoldDirect(c), null, c);
    }
    assert.deepEqual(shippingQuote('US'), {country: 'US', kind: 'shops'});
    for (const code of UNINHABITED_TERRITORIES) assert.equal(shippingQuote(code)?.kind, 'shops');
    assert.equal(soldThroughShops('RU'), false);
    assert.equal(soldThroughShops(null), false);
  });

  it('does not sell to the blocked countries', () => {
    for (const c of ['RU', 'BY', 'IR', 'KP', 'SY', 'CU']) {
      assert.deepEqual(shippingQuote(c), {country: c, kind: 'blocked'});
    }
    assert.equal(BLOCKED_COUNTRIES.size, 6);
  });

  it('ignores an unknown or malformed country', () => {
    assert.equal(shippingQuote(null), null);
    assert.equal(shippingQuote('Belgium'), null);
    assert.equal(shippingQuote('ZZ'), null);
    assert.equal(shippingQuote('be')?.country, 'BE');
  });

  it('names a country in English', () => {
    assert.equal(countryName('BE'), 'Belgium');
    assert.equal(countryName('GB'), 'United Kingdom');
  });
});

describe('shipping page', () => {
  it('lists the rate table of the code in every language', () => {
    const rates = SHIPPING_ZONES.map((z) => z.rate).sort((a, b) => a - b);
    for (const locale of ['en', 'nl', 'fr']) {
      const md = fs.readFileSync(new URL(`../content/legal/${locale}/shipping.md`, import.meta.url), 'utf8');
      const listed = md
        .split('\n')
        .filter((line) => line.startsWith('|'))
        .map((line) => /(\d+)[.,](\d{2})/.exec(line))
        .filter((m): m is RegExpExecArray => m !== null)
        .map((m) => Number(`${m[1]}.${m[2]}`))
        .sort((a, b) => a - b);
      assert.deepEqual(listed, rates, locale);
    }
  });
});

describe('shipCountryOptions', () => {
  it('leaves out every blocked country and quotes every one it lists', () => {
    const codes = shipCountryOptions().map((o) => o.code);
    for (const blocked of BLOCKED_COUNTRIES) assert.ok(!codes.includes(blocked), blocked);
    assert.equal(codes.length, SHIP_COUNTRY_CODES.length);
    assert.equal(new Set(codes).size, codes.length);
    for (const code of codes) {
      const q = shippingQuote(code);
      assert.ok(q && q.kind !== 'blocked', code);
    }
    for (const c of ['BE', 'US', 'GB', 'BG', 'JP', 'XK']) assert.ok(codes.includes(c), c);
  });

  it('sorts by country name', () => {
    const names = shipCountryOptions().map((o) => o.name);
    assert.deepEqual(names, [...names].sort((a, b) => a.localeCompare(b, 'en')));
    assert.equal(shipCountryOptions().find((o) => o.code === 'BE')?.name, 'Belgium');
  });
});

describe('shipCountryPicker', () => {
  it('lists Belgium, the Netherlands, Germany, France and Luxembourg first', () => {
    const {likely, rest} = shipCountryPicker();
    assert.deepEqual(likely.map((o) => o.code), ['BE', 'NL', 'DE', 'FR', 'LU']);
    assert.deepEqual(likely.map((o) => o.rate), [8.5, 9.95, 9.95, 9.95, 9.95]);
    assert.equal(likely[0].name, 'Belgium');
    for (const code of LIKELY_SHIP_COUNTRIES) assert.ok(!rest.some((o) => o.code === code), code);
    assert.equal(likely.length + rest.length, SHIP_COUNTRY_CODES.length);
    const names = rest.map((o) => o.name);
    assert.deepEqual(names, [...names].sort((a, b) => a.localeCompare(b, 'en')));
    assert.equal(rest.find((o) => o.code === 'US')?.rate, null);
    assert.equal(rest.find((o) => o.code === 'BG')?.rate, 39.95);
  });

  it('leaves out uninhabited territories and blocked countries', () => {
    const {likely, rest} = shipCountryPicker();
    const codes = [...likely, ...rest].map((o) => o.code);
    for (const c of ['AQ', 'BV', 'HM', 'GS', 'TF', 'UM', 'IO']) {
      assert.ok(UNINHABITED_TERRITORIES.has(c), c);
      assert.ok(!codes.includes(c), c);
    }
    for (const c of BLOCKED_COUNTRIES) assert.ok(!codes.includes(c), c);
    // A rate where sold direct, null for shops-only and closed countries.
    for (const o of [...likely, ...rest]) {
      const quote = shippingQuote(o.code);
      assert.equal(o.rate, quote?.kind === 'direct' ? quote.rate : null, o.code);
    }
  });
});

describe('default destination', () => {
  const req = (headers: Record<string, string>, query = '') =>
    new Request(`https://example.test/products/x${query}`, {headers});

  it('reads the region from Accept-Language by weight, skipping bare languages', () => {
    assert.equal(countryFromAcceptLanguage('de-DE,de;q=0.9,en;q=0.8'), 'DE');
    assert.equal(countryFromAcceptLanguage('de,en-US;q=0.5'), 'US');
    assert.equal(countryFromAcceptLanguage('en-GB;q=0.4,fr-BE;q=0.8'), 'BE');
    assert.equal(countryFromAcceptLanguage('zh-Hant-TW'), 'TW');
    assert.equal(countryFromAcceptLanguage('es-419,fr'), null);
    assert.equal(countryFromAcceptLanguage('de'), null);
    assert.equal(countryFromAcceptLanguage(null), null);
  });

  it('keeps only a shippable pick in the cookie', () => {
    assert.equal(shipCountryCookie('de'), 'od_ship_country=DE; Path=/; Max-Age=31536000; SameSite=Lax; Secure');
    assert.equal(shipCountryCookie('NL', false), 'od_ship_country=NL; Path=/; Max-Age=31536000; SameSite=Lax');
    assert.equal(shipCountryCookie('RU'), null);
    assert.equal(shipCountryCookie('AQ'), null);
    assert.equal(shipCountryCookie('ZZ'), null);
    assert.equal(shipCountryFromCookie('a=1; od_ship_country=FR; b=2'), 'FR');
    assert.equal(shipCountryFromCookie('od_ship_country=RU'), null);
    assert.equal(shipCountryFromCookie('xod_ship_country=FR'), null);
    assert.equal(shipCountryFromCookie(undefined), null);
  });

  it('geo country (the ship line): query, cookie, CF-IPCountry, never Accept-Language', () => {
    const all = {Cookie: 'od_ship_country=NL', 'CF-IPCountry': 'US', 'Accept-Language': 'de-DE'};
    assert.equal(geoCountryForRequest(req(all, '?country=gb')), 'GB');
    // The picked destination wins over the IP: the line follows where they order.
    assert.equal(geoCountryForRequest(req(all)), 'NL');
    assert.equal(geoCountryForRequest(req({'CF-IPCountry': 'BE', 'Accept-Language': 'de-DE'})), 'BE');
    // No known country: no guess from the browser language (fallback region).
    assert.equal(geoCountryForRequest(req({'CF-IPCountry': 'XX', 'Accept-Language': 'de-DE'})), null);
    assert.equal(geoCountryForRequest(req({'CF-IPCountry': 'T1'})), null);
    // A blocked IP country stays, whatever the cookie says.
    assert.equal(geoCountryForRequest(req({'CF-IPCountry': 'RU', Cookie: 'od_ship_country=BE'})), 'RU');
  });

  it('orders query, cookie, CF-IPCountry, never Accept-Language', () => {
    const all = {Cookie: 'od_ship_country=NL', 'CF-IPCountry': 'BE', 'Accept-Language': 'de-DE'};
    assert.equal(shipCountryForRequest(req(all, '?country=us')), 'US');
    assert.equal(shipCountryForRequest(req(all)), 'NL');
    assert.equal(shipCountryForRequest(req({'CF-IPCountry': 'BE', 'Accept-Language': 'de-DE'})), 'BE');
    // Same answer as the ship line: prices and the line never describe two countries.
    assert.equal(shipCountryForRequest(req({'CF-IPCountry': 'XX', 'Accept-Language': 'de-DE'})), null);
    assert.equal(shipCountryForRequest(req({'CF-IPCountry': 'T1'})), null);
    // A blocked IP country stays visible so the page can say so.
    assert.equal(shipCountryForRequest(req({'CF-IPCountry': 'RU'})), 'RU');
    assert.equal(shipCountryForRequest(req({})), null);
  });

  it('keeps Shopify Kosovo as the destination through query, cookie and IP handoffs', () => {
    const picked = shipCountryCookie('xk')!;
    assert.equal(shipCountryForRequest(req({'CF-IPCountry': 'BE'}, '?country=xk')), 'XK');
    assert.equal(shipCountryFromCookie(picked), 'XK');
    assert.equal(shipCountryForRequest(req({Cookie: picked, 'CF-IPCountry': 'BE'})), 'XK');
    assert.equal(shipCountryForRequest(req({'CF-IPCountry': 'XK'})), 'XK');
    assert.equal(shipCountryPicker().rest.find((option) => option.code === 'XK')?.name, 'Kosovo');
  });
});

describe('cartQuoteCountry', () => {
  it('quotes the country the cart carries, so a US cart never reads as Belgium', () => {
    // /cart without ?country=US from a Belgian IP: the cart is a US cart.
    assert.equal(cartQuoteCountry('US', 'BE', 9.95), 'US');
    assert.equal(cartQuoteCountry('BE', 'US', 9.95), 'BE');
  });

  it('falls back to the visitor when the cart has no country', () => {
    assert.equal(cartQuoteCountry(null, 'BE', 9.95), 'BE');
    assert.equal(cartQuoteCountry(undefined, null, null), null);
    assert.equal(cartQuoteCountry('zz-not-a-country', 'DE', null), 'DE');
  });

  it('keeps a visitor in a blocked country there whatever the cart says', () => {
    assert.equal(cartQuoteCountry('BE', 'RU', null), 'RU');
  });
});

describe('queryCountryCookie (an explicit ?country link is remembered)', () => {
  const req = (url: string, headers: Record<string, string> = {}) => new Request(url, {headers});

  it('keeps ?country=US the way the region switch does', () => {
    const cookie = queryCountryCookie(req('https://opendrone.be/?country=US', {'CF-IPCountry': 'BE'}));
    assert.equal(cookie, shipCountryCookie('US'));
    // The next page, with no parameter, quotes the United States.
    const next = req('https://opendrone.be/products/openfc-lite', {'CF-IPCountry': 'BE', Cookie: cookie!.split(';')[0]});
    assert.equal(shipCountryForRequest(next), 'US');
  });

  it('keeps an EU country and reads it case-insensitively', () => {
    assert.equal(queryCountryCookie(req('https://opendrone.be/?country=de')), shipCountryCookie('DE'));
  });

  it('sets nothing without the parameter, for a bogus code, or when the cookie already holds it', () => {
    assert.equal(queryCountryCookie(req('https://opendrone.be/')), null);
    assert.equal(queryCountryCookie(req('https://opendrone.be/?country=ZZ')), null);
    assert.equal(queryCountryCookie(req('https://opendrone.be/?country=US', {Cookie: 'od_ship_country=US'})), null);
  });

  it('never moves a visitor whose IP is in a blocked country', () => {
    const blocked = [...BLOCKED_COUNTRIES][0];
    assert.equal(queryCountryCookie(req('https://opendrone.be/?country=US', {'CF-IPCountry': blocked})), null);
  });

  it('omits Secure on plain http (local dev)', () => {
    assert.doesNotMatch(queryCountryCookie(req('http://localhost:5173/?country=US'))!, /Secure/);
  });
});

describe('offersPickup', () => {
  it('offers Leuven pickup to Belgium only', () => {
    assert.equal(offersPickup('BE'), true);
    assert.equal(offersPickup('be'), true);
    assert.equal(offersPickup('NL'), false);
    assert.equal(offersPickup('US'), false);
    assert.equal(offersPickup(null), false);
  });
});

describe('orderTotal', () => {
  const eur = {amount: '204.70', currencyCode: 'EUR'};
  it('adds the flat rate in the EU and the US', () => {
    assert.equal(orderTotal(eur, shippingQuote('BE', ALL_OPEN)), 213.2);
    assert.equal(orderTotal({amount: '283.50', currencyCode: 'USD'}, shippingQuote('US', ALL_OPEN, 9.95)), 293.45);
  });
  it('gives no total while the rate is unknown or in another currency', () => {
    assert.equal(orderTotal(eur, shippingQuote('CH', ALL_OPEN)), null);
    assert.equal(orderTotal(eur, shippingQuote('US', ALL_OPEN, 9.95)), null);
    assert.equal(orderTotal(eur, null), null);
  });
});
