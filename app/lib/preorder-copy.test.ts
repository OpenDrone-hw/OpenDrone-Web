import {describe, it} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {fillSalesTokens} from './sales-model.ts';

// Run with:
//   node --experimental-strip-types --test app/lib/preorder-copy.test.ts

// As pages read it: with the sales facts of content/preorders.json filled in.
const copy = Object.fromEntries(
  Object.entries(
    JSON.parse(readFileSync(new URL('../../content/copy/preorder.json', import.meta.url), 'utf8')) as Record<string, unknown>,
  ).map(([k, v]) => [k, typeof v === 'string' ? fillSalesTokens(v) : v]),
) as Record<string, string>;

describe('/preorder channel copy', () => {
  // Founder 2026-11-03: Belgian FC/ESC stock (batch 1) ships to EU addresses
  // only; every non-EU destination, UK/CH/NO included, gets batch 2 with
  // import VAT and duties on delivery. The US line is not in this
  // text: it follows the PUBLIC_US_SALES gate (geo-availability.ts).
  it('EU text: Belgian stock ships to EU addresses, outside the EU batch 2, no US claim', () => {
    assert.match(copy.channel_eu_text, /stock in Belgium ships to EU addresses/);
    assert.match(copy.channel_eu_text, /Outside the EU, orders ship with batch 2\./);
    assert.doesNotMatch(copy.channel_eu_text, /\bUS\b/);
  });

  it('international text: batch 2 with the duties note, never Belgian stock or November for non-EU', () => {
    const text = copy.channel_international_text;
    assert.match(text, /stock in Belgium ships to EU addresses only/);
    assert.match(text, /Outside the EU, everything ships with batch 2\./);
    assert.doesNotMatch(text, /target/i);
    assert.match(text, /Outside the EU and US, import VAT and duties are paid by the buyer on delivery\./);
    assert.doesNotMatch(text, /ships to your country/);
    assert.doesNotMatch(text, /November/i);
    assert.doesNotMatch(text, /UK|United Kingdom|Switzerland|Norway/);
  });

  it('no channel text promises Belgian stock or a November date outside the EU, or US shipping', () => {
    for (const k of ['channel_eu_text', 'channel_international_text']) {
      assert.doesNotMatch(copy[k], /(international|your country|UK|Switzerland|Norway)[^.]*(stock|November)/i, k);
      assert.doesNotMatch(copy[k], /ships? to the US(?! yet)/, k);
    }
  });

  it('uses no em dash', () => {
    for (const k of ['channel_eu_text', 'channel_international_text']) {
      assert.ok(!copy[k].includes('—'), k);
    }
  });
});

describe('batch 1 stock on /preorder', () => {
  const route = readFileSync(new URL('../routes/preorder.tsx', import.meta.url), 'utf8');
  it('reads as stock for a visitor whose region gets it as stock, like the bar and the product page', () => {
    assert.match(route, /useGeoInStock\(null, data\.stackPromise\)/);
    assert.match(route, /<span className="po-group-meta">\{stockNow\}<\/span>/);
    // A visitor without a known country reads the stock promise itself, which names the EU.
    assert.match(route, /data\.stackStock && data\.stackPromise/);
  });
  it('has a parcel line for that visitor', () => {
    assert.match(copy.targets_line_stock, /^One order ships in one parcel, when its last item is ready\./);
  });
});

describe('/preorder promises no date and no refund', () => {
  it('in none of its texts, filled in as the page shows them', () => {
    for (const [key, value] of Object.entries(copy)) {
      if (typeof value !== 'string' || key.startsWith('$')) continue;
      assert.doesNotMatch(value, /20\d\d|\bships? by\b|refund|cancel|within a|in days/i, key);
    }
  });
});
