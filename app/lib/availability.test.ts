import assert from 'node:assert/strict';
import fs from 'node:fs';
import {describe, it} from 'node:test';
import {
  availabilityRows,
  batchLabel,
  batchPhrase,
  batchText,
  currentBatch,
  targetDates,
} from './availability.ts';
import {campaignState, parseCampaignConfig, sellableUnits, shipsWithState, tiersFor, type Region} from './preorder-campaign.ts';
import {serverPreorderWords as words} from './preorder-words.ts';
import {productNameOfSku} from './sales-model.ts';
import {lineAttributes} from './shopify-cart-action.ts';
import type {CatalogVariant} from './catalog.ts';
import {DATES as RUN} from '../../test/preorders-with-steps.ts';

const REAL = parseCampaignConfig(JSON.parse(fs.readFileSync(new URL('../../content/preorders.json', import.meta.url), 'utf8')));
const DATES = targetDates('15 December 2026');

/** The words as content/copy/preorder.json has them: these tests say which one shows where, not how it reads. */
const STOCK = words('batch_n', '');
const EU_ONLY = words('scope_eu', '');
const WORLDWIDE = words('scope_international', '');
const IN_STOCK = words('ship_stock', '');
const SHIPS_BATCH_2 = words('ship_eta', '', {batch: 'batch 2'});
const NOT_IN_US = words('not_in_region', '', {region: 'US'});
const NOT_IN_COUNTRY = words('not_in_international', '');
const left = (count: number) => words('batch_left', '', {count});
const withLead = (lead: string) => words('ships_with', '', {lead});

function state(sku: string, ordered: number, region: Region) {
  const entry = REAL.skus[sku];
  return campaignState(entry.batches, ordered, REAL.pendingShips, tiersFor(REAL, sku), 59, region);
}

describe('availability block', () => {
  it('lists both FC/ESC batches for an EU buyer, batch 1 highlighted with its units left', () => {
    const rows = availabilityRows(state('OPENESC-3030', 1, 'EU'), DATES, 'EU', words);
    assert.deepEqual(rows.map((r) => [r.label, r.scope, r.state, r.note]), [
      [STOCK, EU_ONLY, 'current', left(sellableUnits(REAL.skus['OPENESC-3030'].batches[0]) - 1)],
      ['Batch 2', WORLDWIDE, 'next', null],
    ]);
    assert.equal(rows[0].detail, IN_STOCK);
    // Batch 2 is confirmed: its name alone, no target or deadline.
    assert.equal(rows[1].detail, SHIPS_BATCH_2);
  });

  it('shows a US buyer batch 1 as not available to the US and the March batch selected', () => {
    const rows = availabilityRows(state('OPENESC-3030', 1, 'US'), DATES, 'US', words);
    // Chronological in every region; the buyer's batch is the current one.
    assert.deepEqual(rows.map((r) => [r.label, r.state, r.note]), [
      [STOCK, 'other_region', NOT_IN_US],
      ['Batch 2', 'current', null],
    ]);
    assert.doesNotMatch(rows[1].detail, /deliver/i);
  });

  it('shows a NEAR buyer (GB, CH, NO) batch 1 as other-region and the March batch selected', () => {
    const rows = availabilityRows(state('OPENESC-3030', 1, 'NEAR'), DATES, 'NEAR', words);
    assert.deepEqual(rows.map((r) => [r.label, r.scope, r.state]), [
      [STOCK, EU_ONLY, 'other_region'],
      ['Batch 2', WORLDWIDE, 'current'],
    ]);
    assert.equal(rows[1].note, null);
    assert.equal(batchText(state('OPENESC-3030', 1, 'NEAR'), words), `Batch 2, ${WORLDWIDE}`);
  });

  it('tells a NEAR buyer batch 1 is not available in their country, as for INT', () => {
    const rows = availabilityRows(state('OPENESC-3030', 1, 'NEAR'), DATES, 'NEAR', words);
    assert.equal(rows[0].note, NOT_IN_COUNTRY);
  });

  it('shows an INT buyer batch 1 as not available in their country and the March batch selected', () => {
    const rows = availabilityRows(state('OPENESC-3030', 1, 'INT'), DATES, 'INT', words);
    assert.deepEqual(rows.map((r) => [r.label, r.scope, r.state, r.note]), [
      [STOCK, EU_ONLY, 'other_region', NOT_IN_COUNTRY],
      ['Batch 2', WORLDWIDE, 'current', null],
    ]);
    assert.equal(batchText(state('OPENESC-3030', 1, 'INT'), words), `Batch 2, ${WORLDWIDE}`);
  });

  it('marks a sold-out batch 1 and moves an EU buyer to the March batch', () => {
    const rows = availabilityRows(state('OPENESC-3030', 250, 'EU'), DATES, 'EU', words);
    assert.deepEqual(rows.map((r) => [r.state, r.note]), [['sold_out', words('batch_sold_out', '')], ['current', null]]);
  });

  it('sends a buyer to the March batch exactly when batch 1 has no sellable unit left', () => {
    const units = sellableUnits(REAL.skus['OPENESC-3030'].batches[0]);
    assert.equal(state('OPENESC-3030', units - 1, 'EU').batch, 1);
    const next = state('OPENESC-3030', units, 'EU');
    assert.equal(next.batch, 2);
    assert.equal(next.paidStock, false);
    assert.equal(next.shipPromise, REAL.pendingShips);
  });

  it('keeps the batch current once its target is reached, unconditional and still selling', () => {
    const sold = sellableUnits(REAL.skus['OPENESC-3030'].batches[0]);
    for (const [sku, ordered] of [['OPENRX-LITE', 250], ['OPENRX-LITE', 900], ['OPENESC-3030', sold + 250], ['OPENESC-3030', sold + 700]] as const) {
      const campaign = state(sku, ordered, 'EU');
      assert.equal(campaign.targetReached, true, `${sku} ${ordered}`);
      const rows = availabilityRows(campaign, DATES, 'EU', words);
      const row = rows.find((r) => r.state === 'current')!;
      assert.equal(row.label, 'Batch 2', `${sku} ${ordered}`);
      assert.equal(row.detail, SHIPS_BATCH_2, `${sku} ${ordered}`);
      assert.equal(row.note, null);
    }
    const open = availabilityRows(state('OPENRX-LITE', 249, 'EU'), DATES, 'EU', words).find((r) => r.state === 'current')!;
    // Confirmed: the same line before the count gets there.
    assert.equal(open.detail, SHIPS_BATCH_2);
    // A campaign that still runs on a target names its deadline.
    const target = {...open, shipPromise: 'ships by 31 March 2027 if the target is reached by 15 December 2026, otherwise you choose a refund or to wait'};
    assert.ok(target);
    const waiting = availabilityRows(
      {batch: 1, targetReached: false, batches: [{batch: 1, units: 250, status: 'current', paid: false, regions: ['EU', 'US', 'NEAR', 'INT'], ordered: 3, shipPromise: target.shipPromise}]},
      DATES, 'EU', words,
    )[0];
    assert.equal(waiting.detail, `${words('ship_deadline', '', {date: '15 Dec 2026'})}. ${words('ship_eta_if_funded', '', {batch: 'batch 2'})}`);
  });

  it('gives every other product one row: the March batch, International preorders', () => {
    for (const region of ['EU', 'US'] as const) {
      const rows = availabilityRows(state('OPENRX-LITE', 3, region), DATES, region, words);
      assert.equal(rows.length, 1, region);
      assert.deepEqual([rows[0].label, rows[0].scope, rows[0].state], ['Batch 2', WORLDWIDE, 'current']);
    }
  });

  it('names the batch a counter counts toward', () => {
    const eu = currentBatch(state('OPENESC-3030', 1, 'EU'))!;
    const us = currentBatch(state('OPENESC-3030', 1, 'US'))!;
    assert.equal(batchPhrase(eu, words), words('batch_phrase_n', ''));
    assert.equal(batchPhrase(us, words), 'batch 2');
    assert.equal(batchLabel(us, words), 'Batch 2');
  });

  it('names the batch on the product page and leaves it off the checkout line properties', () => {
    assert.equal(batchText(state('OPENESC-3030', 1, 'EU'), words), `${STOCK}, ${EU_ONLY}`);
    assert.equal(batchText(state('OPENESC-3030', 1, 'US'), words), `Batch 2, ${WORLDWIDE}`);
    const variant = (campaign: ReturnType<typeof state>): CatalogVariant => ({
      sku: 'OPENESC-3030', title: 'x', model: null, options: {}, price: 47.2, compare_price: 59, currency: 'EUR',
      availability: 'preorder', ship_promise: campaign.shipPromise, campaign, image: null, url: '/products/openesc',
      cart_add_url: '/api/shopify/cart', merchandise_id: 'gid://shopify/ProductVariant/1',
    });
    const attrs = (v: CatalogVariant, us: boolean) =>
      Object.fromEntries((lineAttributes(v, us) ?? []).map((a) => [a.key, a.value]));
    assert.equal(attrs(variant(state('OPENESC-3030', 1, 'EU')), false).Availability, undefined);
    const us = attrs(variant(state('OPENESC-3030', 1, 'US')), true);
    assert.equal(us.Availability, undefined);
    assert.equal(us._ship_region, 'US');
  });
});

const LEAD = productNameOfSku('OPENFC-LITE-2020')!;

/** The state of an accessory that ships with the FC (`shipsWith`), for a buyer. */
function accessory(sku: string, region: Region, own = 0) {
  return shipsWithState(REAL, REAL.shipsWith![sku], 1, 6.9, own, region);
}

describe('one name for the November batch (G1)', () => {
  const NAME = `${STOCK}, ${EU_ONLY}`;

  it('names the FC/ESC batch and the accessories that ship with it the same', () => {
    assert.equal(batchText(state('OPENESC-3030', 1, 'EU'), words), NAME);
    for (const sku of ['ACC-STRAP-20X220', 'ACC-CAP-470UF-35V', 'ACC-CAP-470UF-50V', 'ACC-ANT-T', 'ACC-ANT-DUAL-T']) {
      assert.equal(batchText(accessory(sku, 'EU'), words), NAME, sku);
      assert.equal(batchLabel(currentBatch(accessory(sku, 'EU'))!, words), STOCK, sku);
    }
  });

  it('never calls the November batch "November 2026 batch"', () => {
    for (const sku of Object.keys(REAL.shipsWith!)) {
      for (const region of ['EU', 'US'] as const) {
        const text = batchText(accessory(sku, region), words);
        assert.doesNotMatch(text ?? '', /November 2026 batch/, `${sku} ${region}`);
      }
    }
  });

  it('lists the March batch after Batch 1 for an EU buyer of stocked accessories, as for a US buyer', () => {
    for (const sku of ['ACC-ANT-T', 'ACC-CAP-470UF-35V']) {
      const eu = availabilityRows(accessory(sku, 'EU'), DATES, 'EU', words);
      assert.deepEqual(eu.map((r) => [r.label, r.state]), [
        [STOCK, 'current'],
        [withLead(LEAD), 'next'],
      ], sku);
    }
  });

  it('gives the accessory the same rows and scope as the FC, with Batch 1 first, then the March batch, for a US buyer', () => {
    const eu = availabilityRows(accessory('ACC-STRAP-20X220', 'EU'), DATES, 'EU', words);
    assert.deepEqual(eu.map((r) => [r.label, r.scope, r.state]), [[STOCK, EU_ONLY, 'current']]);
    assert.equal(eu[0].detail, IN_STOCK);
    for (const sku of ['ACC-STRAP-20X220', 'ACC-ANT-T', 'ACC-CAP-470UF-35V']) {
      const us = availabilityRows(accessory(sku, 'US'), DATES, 'US', words);
      // G7: the accessory has no target of its own, so it names the lead's.
      assert.deepEqual(us.map((r) => [r.label, r.state, r.note]), [
        [STOCK, 'other_region', NOT_IN_US],
        [withLead(LEAD), 'current', null],
      ], sku);
      // Batch 2 is confirmed: its name alone.
      assert.equal(us[1].detail, SHIPS_BATCH_2, sku);
      assert.equal(batchText(accessory(sku, 'US'), words), `${withLead(LEAD)}, ${WORLDWIDE}`, sku);
    }
  });

  it('counts an accessory\'s own stock, not the FC\'s units, in "left"', () => {
    const rows = availabilityRows(accessory('ACC-ANT-T', 'EU', 10), DATES, 'EU', words);
    assert.equal(rows[0].note, left(90));
    assert.equal(availabilityRows(accessory('ACC-STRAP-20X220', 'EU'), DATES, 'EU', words)[0].note, null);
  });
});

describe('a batch name never carries a date (G6, G8)', () => {
  const skus = [...Object.keys(REAL.skus), ...Object.keys(REAL.shipsWith!)];
  const campaigns = (region: Region) =>
    skus.flatMap((sku) => {
      try {
        return [[sku, REAL.shipsWith?.[sku] ? accessory(sku, region) : state(sku, 1, region)] as const];
      } catch {
        return [];
      }
    });

  it('has no month, year or "ships" in the batch text of any SKU, in every region', () => {
    for (const region of ['EU', 'US', 'NEAR', 'INT'] as const) {
      for (const [sku, campaign] of campaigns(region)) {
        const text = batchText(campaign, words) ?? '';
        assert.doesNotMatch(text, /\bships (early|mid|late|by|in)\b|\b(Nov|Dec|Jan|Feb|Mar|March)\b|202\d\b/i, `${sku} ${region}: ${text}`);
      }
    }
  });

  it('names every accessory that waits for a lead target with the lead, International preorders', () => {
    const leads = ['OPENFC-LITE-2020', 'OPENFRAME-5'].map((sku) => `${withLead(productNameOfSku(sku)!)}, ${WORLDWIDE}`);
    for (const region of ['EU', 'US', 'NEAR', 'INT'] as const) {
      for (const [sku, campaign] of campaigns(region)) {
        if (!REAL.shipsWith?.[sku]) continue;
        const current = currentBatch(campaign)!;
        const text = batchText(campaign, words)!;
        if (current.paid) assert.equal(text, `${STOCK}, ${EU_ONLY}`, `${sku} ${region}`);
        else assert.ok(leads.includes(text), `${sku} ${region}: ${text}`);
      }
    }
  });

  it('gives each line of a mixed EU cart its own date in the checkout properties and no batch name', () => {
    const variant = (sku: string, campaign: ReturnType<typeof state>): CatalogVariant => ({
      sku, title: 'x', model: null, options: {}, price: 47.2, compare_price: 59, currency: 'EUR',
      availability: 'preorder', ship_promise: campaign.shipPromise, campaign, image: null, url: '/products/x',
      cart_add_url: '/api/shopify/cart', merchandise_id: `gid://shopify/ProductVariant/${sku}`,
    });
    const attrs = (v: CatalogVariant) => Object.fromEntries((lineAttributes(v, false) ?? []).map((a) => [a.key, a.value]));
    const nov = attrs(variant('OPENESC-3030', state('OPENESC-3030', 1, 'EU')));
    const march = attrs(variant('OPENRX-LITE', state('OPENRX-LITE', 1, 'EU')));
    // The date lives in `Preorder` only; EU batch 1 stock reads the EU line instead, its promise hidden.
    assert.equal(nov.Availability, undefined);
    assert.equal(march.Availability, undefined);
    assert.equal(nov.Preorder, undefined);
    assert.equal(nov.Shipping, 'In stock in Belgium.');
    assert.match(nov._ship_promise, /^in stock in Belgium/);
    assert.equal(nov['Delivery by'], undefined);
    assert.match(march.Preorder, new RegExp(RUN.ship));
  });
});
