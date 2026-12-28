import assert from 'node:assert/strict';
import fs from 'node:fs';
import {describe, it} from 'node:test';
import {EU_COUNTRY_CODES} from './eu-countries.ts';
import {RETURN_WINDOW_DAYS, returnPolicies, returnPolicyRefs} from './offer-policies.ts';
import {SHIPPING_ZONES, shippingQuote} from './shipping-rates.ts';

const usSales = JSON.parse(fs.readFileSync(new URL('../../content/us-sales.json', import.meta.url), 'utf8')) as {rate: number};
const US_RATE = usSales.rate;
const TERMS = fs.readFileSync(new URL('../content/legal/en/algemene-voorwaarden.md', import.meta.url), 'utf8');
const ALL_OPEN = Object.fromEntries(EU_COUNTRY_CODES.map((c) => [c, {saleApproved: true, offerNeedsNumber: false}]));

describe('SHIPPING_ZONES', () => {
  it('matches the rate table of the shipping page', () => {
    const page = fs.readFileSync(new URL('../content/legal/en/shipping.md', import.meta.url), 'utf8');
    for (const zone of SHIPPING_ZONES) assert.match(page, new RegExp(`\\| €${zone.rate.toFixed(2).replace('.', '\\.')} \\|`), zone.id);
    assert.match(page, new RegExp(`Flat USD ${US_RATE.toFixed(2).replace('.', '\\.')} per order`));
  });
});

describe('returnPolicies', () => {
  it('covers the EU, the US and the countries Article 7quater.2 names, each once and sold direct', () => {
    const listed = returnPolicies(US_RATE, ALL_OPEN).flatMap((p) => p.applicableCountry);
    assert.deepEqual([...listed].sort(), [...EU_COUNTRY_CODES, 'US', 'GB', 'NO', 'IS', 'LI', 'TR'].sort());
    for (const c of listed) assert.equal(shippingQuote(c, ALL_OPEN, US_RATE)?.kind, 'direct', c);
    assert.match(TERMS, /7quater\.2\..*United Kingdom, Norway, Iceland, Liechtenstein or Turkey have the right of withdrawal/);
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
    assert.match(TERMS, new RegExp(`withdraw from the contract within \\*\\*${RETURN_WINDOW_DAYS} calendar days\\*\\*`));
    assert.match(fs.readFileSync(new URL('../content/legal/en/herroepingsformulier.md', import.meta.url), 'utf8'), /You will have to bear the direct cost of returning the goods\./);
    assert.match(TERMS, new RegExp(`7ter\\.3\\..*unused item within ${RETURN_WINDOW_DAYS} days of delivery.*pays the return shipping`));
    for (const p of returnPolicies(US_RATE)) {
      assert.equal(p.merchantReturnDays, RETURN_WINDOW_DAYS);
      assert.equal(p.returnFees, 'https://schema.org/ReturnFeesCustomerResponsibility');
    }
  });
});
