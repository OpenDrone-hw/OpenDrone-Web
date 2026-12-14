import assert from 'node:assert/strict';
import fs from 'node:fs';
import {describe, it} from 'node:test';
import {EU_COUNTRY_CODES} from './eu-countries.ts';
import {GEO_AVAILABILITY_COPY, STOCK_SHIPS_WITHIN_DAYS} from './geo-availability.ts';
import {RETURN_WINDOW_DAYS, offerShippingDetails, returnPolicies, returnPolicyRefs} from './offer-policies.ts';
import {SHIPPING_ZONES, SHIP_COUNTRY_CODES, shippingQuote} from './shipping-rates.ts';

const usSales = JSON.parse(fs.readFileSync(new URL('../../content/us-sales.json', import.meta.url), 'utf8')) as {rate: number};
const US_RATE = usSales.rate;
const ALL_OPEN = Object.fromEntries(EU_COUNTRY_CODES.map((c) => [c, {saleApproved: true, offerNeedsNumber: false}]));

/** country -> {rate, currency} as the structured data publishes it. */
function published(details: ReturnType<typeof offerShippingDetails>) {
  const out = new Map<string, {rate: number; currency: string}>();
  for (const d of details) {
    for (const dest of d.shippingDestination) {
      assert.ok(!out.has(dest.addressCountry), `${dest.addressCountry} listed twice`);
      out.set(dest.addressCountry, {rate: d.shippingRate.value, currency: d.shippingRate.currency});
    }
  }
  return out;
}

describe('offerShippingDetails', () => {
  it('publishes exactly the EU rate table on an EUR offer', () => {
    const got = published(offerShippingDetails({currency: 'EUR', country: 'BE', usRate: US_RATE, inStock: true, registrations: ALL_OPEN}));
    assert.equal(got.size, 27);
    for (const zone of SHIPPING_ZONES) {
      for (const c of zone.countries) assert.deepEqual(got.get(c), {rate: zone.rate, currency: 'EUR'}, c);
    }
    // Every published rate is the one the ship-to quote and cart show.
    for (const [c, {rate}] of got) {
      const q = shippingQuote(c, ALL_OPEN);
      assert.equal(q?.kind === 'direct' ? q.rate : null, rate, c);
    }
  });

  it('publishes the US rate of content/us-sales.json on a USD offer from the US', () => {
    const got = published(offerShippingDetails({currency: 'USD', country: 'US', usRate: US_RATE, inStock: false}));
    assert.deepEqual([...got], [['US', {rate: US_RATE, currency: 'USD'}]]);
  });

  it('publishes nothing whose currency differs from the offer', () => {
    assert.deepEqual(offerShippingDetails({currency: 'EUR', country: 'US', usRate: US_RATE, inStock: false}), []);
    assert.deepEqual(offerShippingDetails({currency: 'USD', country: 'DE', usRate: US_RATE, inStock: true}), []);
  });

  it('publishes nothing for the US while US sales are closed, nor where checkout prices by weight', () => {
    assert.deepEqual(offerShippingDetails({currency: 'USD', country: 'US', usRate: null, inStock: false}), []);
    for (const c of ['GB', 'CH', 'JP', 'CA']) {
      assert.deepEqual(offerShippingDetails({currency: 'EUR', country: c, usRate: US_RATE, inStock: false}), [], c);
    }
  });

  it('leaves out an EU country closed for sale', () => {
    const closedFr = {...ALL_OPEN, FR: {saleApproved: false}};
    const got = published(offerShippingDetails({currency: 'EUR', country: null, usRate: null, inStock: true, registrations: closedFr}));
    assert.equal(got.has('FR'), false);
    assert.equal(got.get('DE')?.rate, 9.95);
    assert.deepEqual(offerShippingDetails({currency: 'EUR', country: 'FR', usRate: null, inStock: true, registrations: closedFr}), []);
  });

  it('gives an in-stock offer the stock line handling time, a pre-order none', () => {
    const [stock] = offerShippingDetails({currency: 'EUR', country: 'NL', usRate: null, inStock: true});
    assert.deepEqual(stock.deliveryTime?.handlingTime, {'@type': 'QuantitativeValue', minValue: 0, maxValue: 7, unitCode: 'DAY'});
    const [preorder] = offerShippingDetails({currency: 'EUR', country: 'NL', usRate: null, inStock: false});
    assert.equal(preorder.deliveryTime, undefined);
  });

  it('matches the rate table of the shipping page', () => {
    const page = fs.readFileSync(new URL('../content/legal/en/shipping.md', import.meta.url), 'utf8');
    for (const zone of SHIPPING_ZONES) assert.match(page, new RegExp(`\\| €${zone.rate.toFixed(2).replace('.', '\\.')} \\|`), zone.id);
    assert.match(page, new RegExp(`Flat USD ${US_RATE.toFixed(2).replace('.', '\\.')} per order`));
  });
});

describe('STOCK_SHIPS_WITHIN_DAYS', () => {
  it('is the week of the stock line, the same promise in every locale', () => {
    assert.equal(STOCK_SHIPS_WITHIN_DAYS, 7);
    const preorders = fs.readFileSync(new URL('../../content/preorders.json', import.meta.url), 'utf8');
    assert.match(preorders, /ships to EU addresses within a week/);
    assert.match(GEO_AVAILABILITY_COPY.en.eu, /ships within a week/);
    assert.match(GEO_AVAILABILITY_COPY.nl.eu, /binnen een week verzonden/);
    assert.match(GEO_AVAILABILITY_COPY.fr.eu, /expédié sous une semaine/);
  });
});

describe('returnPolicies', () => {
  it('covers every destination sold direct exactly once, at most 50 per policy', () => {
    const policies = returnPolicies(US_RATE, ALL_OPEN);
    const listed = policies.flatMap((p) => p.applicableCountry);
    assert.equal(new Set(listed).size, listed.length);
    for (const p of policies) assert.ok(p.applicableCountry.length <= 50, p['@id']);
    const direct = SHIP_COUNTRY_CODES.filter((c) => shippingQuote(c, ALL_OPEN, US_RATE)?.kind === 'direct');
    assert.deepEqual([...listed].sort(), [...direct].sort());
    for (const c of EU_COUNTRY_CODES) assert.ok(listed.includes(c), c);
    assert.ok(listed.includes('US'));
  });

  it('leaves the US out while US sales are closed', () => {
    assert.equal(returnPolicies(null, ALL_OPEN).some((p) => p.applicableCountry.includes('US')), false);
  });

  it('offers point at the same ids the Organization holds', () => {
    assert.deepEqual(
      returnPolicyRefs(US_RATE).map((r) => r['@id']),
      returnPolicies(US_RATE).map((p) => p['@id']),
    );
  });

  it('states the window and the return cost of the terms', () => {
    const terms = fs.readFileSync(new URL('../content/legal/en/algemene-voorwaarden.md', import.meta.url), 'utf8');
    assert.match(terms, new RegExp(`cooling-off period of \\*\\*${RETURN_WINDOW_DAYS} calendar days\\*\\*`));
    assert.match(terms, /5\.5\. The costs of returning the product are borne by the consumer\./);
    for (const p of returnPolicies(US_RATE)) {
      assert.equal(p.merchantReturnDays, RETURN_WINDOW_DAYS);
      assert.equal(p.returnFees, 'https://schema.org/ReturnFeesCustomerResponsibility');
    }
  });
});
