import {describe, it} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {fillSalesTokens} from './sales-model.ts';
import {SHIPS_BY} from '../../test/ship-dates.ts';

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
  // only; every non-EU destination, UK/CH/NO included, gets the pre-order
  // batch with import VAT and duties on delivery. The US line is not in this
  // text: it follows the PUBLIC_US_SALES gate (geo-availability.ts).
  it('EU text: Belgian stock ships to EU addresses, outside the EU the pre-order batch, no US claim', () => {
    assert.match(copy.channel_eu_text, /stock in Belgium ships to EU addresses/);
    assert.match(copy.channel_eu_text, new RegExp(`Outside the EU, orders ship with the ${SHIPS_BY.month} preorder batch`));
    assert.doesNotMatch(copy.channel_eu_text, /\bUS\b/);
  });

  it('international text: the pre-order batch with the duties note, never Belgian stock or November for non-EU', () => {
    const text = copy.channel_international_text;
    assert.match(text, /stock in Belgium ships to EU addresses only/);
    assert.match(text, new RegExp(`Outside the EU, everything ships with the confirmed ${SHIPS_BY.month} preorder batch\\.`));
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
    assert.match(route, /stockNow\?\.line \?\? shipWord\('ships', stackWhen \?\? stackMonth \?\? ''\)/);
    // A visitor without a known country reads the stock promise itself, which names the EU.
    assert.match(route, /data\.stackStock && data\.stackPromise/);
  });
  it('has a parcel line without a ship month for that visitor', () => {
    assert.match(copy.targets_line_stock, /^One order ships in one parcel, when its last item is ready\./);
    assert.doesNotMatch(copy.targets_line_stock, /\{month\}/);
    assert.ok(copy.targets_line.startsWith('One order ships in one parcel, when its last item is ready.'));
  });
});
