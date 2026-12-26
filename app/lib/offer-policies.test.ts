import assert from 'node:assert/strict';
import fs from 'node:fs';
import {describe, it} from 'node:test';
import {EU_COUNTRY_CODES} from './eu-countries.ts';
import {RETURN_WINDOW_DAYS, returnPolicies, returnPolicyRefs} from './offer-policies.ts';
import {SHIPPING_ZONES, SHIP_COUNTRY_CODES, shippingQuote} from './shipping-rates.ts';

const usSales = JSON.parse(fs.readFileSync(new URL('../../content/us-sales.json', import.meta.url), 'utf8')) as {rate: number};
const US_RATE = usSales.rate;
const ALL_OPEN = Object.fromEntries(EU_COUNTRY_CODES.map((c) => [c, {saleApproved: true, offerNeedsNumber: false}]));

describe('SHIPPING_ZONES', () => {
  it('matches the rate table of the shipping page', () => {
    const page = fs.readFileSync(new URL('../content/legal/en/shipping.md', import.meta.url), 'utf8');
    for (const zone of SHIPPING_ZONES) assert.match(page, new RegExp(`\\| €${zone.rate.toFixed(2).replace('.', '\\.')} \\|`), zone.id);
    assert.match(page, new RegExp(`Flat USD ${US_RATE.toFixed(2).replace('.', '\\.')} per order`));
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
