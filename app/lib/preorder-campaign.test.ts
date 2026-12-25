import assert from 'node:assert/strict';
import fs from 'node:fs';
import {describe, it, test} from 'node:test';
import type {Catalog} from './catalog.ts';
import {
  stackPaidShips,
  allocateUnit,
  applyCampaign,
  batchFill,
  campaignDate,
  campaignEndsAt,
  campaignState,
  countedSkus,
  fundingClosed,
  latestShipDate,
  latestShipDay,
  mixedShipPromise,
  needsCampaignCounts,
  parseCampaignConfig,
  priceLadder,
  cartShipNote,
  sellableUnits,
  shipGroupKey,
  shipsOnlyWithPaid,
  shipsWithState,
  shipLabel,
  shipLabelFromPromise,
  shortCampaignDate,
  tiersFor,
  afterEndsOn,
  configSoldUnder,
  fundingPromise,
  paidPromises,
  promiseBatchMonth,
  shipOrderDay,
  soldUnderEras,
  waitsForTarget,
  type CampaignBatch,
} from './preorder-campaign.ts';
import {CAMPAIGN_CONFIRMED} from './campaign-file.ts';
import {fillSalesTokens} from './sales-model.ts';
import {preordersWithSteps} from '../../test/preorders-with-steps.ts';
import {DELIVERY, PROMISE, SHIPS_BY} from '../../test/ship-dates.ts';

const PENDING =
  'ships about 10 weeks after its target is reached: by 11 March 2027 if the target is reached by 31 December 2026, otherwise you choose a refund or to wait';
const STACK: CampaignBatch[] = [
  {units: 250, paid: true, ships: 'ships early November 2026'},
  {units: 250},
];
const FRAME: CampaignBatch[] = [{units: 250}, {units: 1000}];
const TIERS = [{upTo: 100, off: 0.2}, {upTo: 250, off: 0.1}];

describe('campaignState', () => {
  it('lists sold-out batches, the current one and the next', () => {
    const s = campaignState(STACK, 260, PENDING, TIERS);
    assert.deepEqual(
      s.batches.map(({batch, status, shipPromise}) => [batch, status, shipPromise]),
      [[1, 'sold_out', 'ships early November 2026'], [2, 'current', PENDING]],
    );
    assert.deepEqual(campaignState(FRAME, 0, PENDING, TIERS).batches.map((b) => b.status), ['current', 'next']);
  });

  it('sells paid stock with its own ship date and no early price', () => {
    const s = campaignState(STACK, 107, PENDING, TIERS);
    assert.equal(s.batch, 1);
    assert.equal(s.paidStock, true);
    assert.equal(s.batchOrdered, 107);
    assert.equal(s.batchUnits, 250);
    assert.equal(s.shipPromise, 'ships early November 2026');
    assert.equal(s.earlyPrice, true);
    assert.equal(s.target, 250);
    assert.equal(s.targetOrdered, 0);
  });

  it('moves the stack onto its funding target once paid stock is gone', () => {
    const s = campaignState(STACK, 250, PENDING, TIERS);
    assert.equal(s.batch, 2);
    assert.equal(s.paidStock, false);
    assert.equal(s.batchOrdered, 0);
    assert.equal(s.shipPromise, PENDING);
    assert.equal(s.earlyPrice, false);
    assert.equal(s.targetReached, false);
  });

  it('steps the price by paid units, whatever the batches', () => {
    const first = campaignState(FRAME, 40, PENDING, TIERS, 50);
    assert.equal(first.earlyPrice, true);
    assert.equal(first.tierUpTo, 100);
    assert.equal(first.tierLeft, 60);
    assert.equal(first.tierOff, 0.2);
    assert.equal(first.price, 40);
    assert.equal(first.nextPrice, 45);

    const second = campaignState(FRAME, 100, PENDING, TIERS, 50);
    assert.equal(second.tierUpTo, 250);
    assert.equal(second.tierLeft, 150);
    assert.equal(second.price, 45);
    assert.equal(second.nextPrice, 50);

    const full = campaignState(STACK, 260, PENDING, TIERS, 50);
    assert.equal(full.earlyPrice, false);
    assert.equal(full.tierUpTo, null);
    assert.equal(full.tierLeft, 0);
    assert.equal(full.price, 50);
    assert.equal(full.nextPrice, null);

    assert.equal(campaignState(FRAME, 0, PENDING, []).earlyPrice, false);
    assert.equal(campaignState(FRAME, 0, PENDING, TIERS).price, null, 'no retail, no price');
  });

  it('steps the price where the EU step bar stands: another region\'s units never move it', () => {
    // EU-only paid stock, then the funding batch every region shares.
    const lite: CampaignBatch[] = [
      {units: 250, reserved: 25, paid: true, ships: 'ships early November 2026', regions: ['EU']},
      {units: 250},
    ];
    const runs = [{region: 'EU' as const, units: 172}, {region: 'US' as const, units: 117}];
    for (const region of ['EU', 'US'] as const) {
      const s = campaignState(lite, runs, PENDING, TIERS, 39, region);
      assert.equal(s.ordered, 289);
      assert.equal(s.tierOrdered, 172);
      assert.equal(s.earlyPrice, true);
      assert.equal(s.tierUpTo, 250);
      assert.equal(s.tierLeft, 78);
      assert.equal(s.price, 35.1, `${region} pays the EU batch's step`);
    }
    // Once the EU stock is sold out, the EU bar counts it and every unit in the shared batch.
    const past = campaignState(lite, [{region: 'EU', units: 225}, {region: 'US', units: 20}, {region: 'EU', units: 4}], PENDING, TIERS, 39);
    assert.equal(past.tierOrdered, 249);
    assert.equal(past.tierLeft, 1);
    const retail = campaignState(lite, [{region: 'EU', units: 225}, {region: 'US', units: 25}], PENDING, TIERS, 39);
    assert.equal(retail.earlyPrice, false);
    assert.equal(retail.price, 39);
  });

  it('rounds a step to the cent', () => {
    assert.equal(campaignState(FRAME, 0, PENDING, TIERS, 29).price, 23.2);
    assert.equal(campaignState(FRAME, 150, PENDING, TIERS, 29).price, 26.1);
    assert.equal(campaignState(FRAME, 0, PENDING, [{upTo: 10, off: 0.15}], 19.99).price, 16.99);
  });

  it('counts toward the first target with the early price', () => {
    const s = campaignState(FRAME, 187, PENDING, TIERS);
    assert.equal(s.batch, 1);
    assert.equal(s.target, 250);
    assert.equal(s.targetOrdered, 187);
    assert.equal(s.targetReached, false);
    assert.equal(s.earlyPrice, true);
    assert.equal(s.shipPromise, PENDING);
  });

  it('reaches the target exactly at its unit count and opens the stretch batch', () => {
    const s = campaignState(FRAME, 250, PENDING, TIERS);
    assert.equal(s.targetReached, true);
    assert.equal(s.targetOrdered, 250);
    assert.equal(s.batch, 2);
    assert.equal(s.batchOrdered, 0);
    assert.equal(s.batchUnits, 1000);
    assert.equal(s.earlyPrice, false);
  });

  it('uses a batch ship promise once its supplier order is placed', () => {
    const placed: CampaignBatch[] = [{units: 250, ships: 'ships mid-December 2026'}, {units: 1000}];
    assert.equal(campaignState(placed, 10, PENDING, TIERS).shipPromise, 'ships mid-December 2026');
    assert.equal(campaignState(placed, 300, PENDING, TIERS).shipPromise, PENDING);
  });

  it('ships every unit past a reached last target with it: no new target, no cap', () => {
    const run: CampaignBatch[] = [{units: 250}];
    const s = campaignState(run, 1250 + 1000 + 3, PENDING, TIERS);
    assert.equal(s.batch, 1);
    assert.equal(s.batchOrdered, 2253);
    assert.equal(s.target, 250);
    assert.equal(s.targetOrdered, 250);
    assert.equal(s.targetReached, true);
    assert.equal(s.shipPromise, PENDING);
    assert.equal(s.paidLeft, null);
    assert.deepEqual(s.batches.map((b) => b.status), ['current']);

    const stack = campaignState(STACK, 250 + 600, PENDING, TIERS);
    assert.equal(stack.batch, 2, 'the stack run holds every unit past paid stock');
    assert.equal(stack.targetReached, true);
    assert.equal(stack.batchOrdered, 600);
  });

  it('follows a last batch of paid stock with one open funding target of its size', () => {
    const s = campaignState([{units: 10, paid: true, ships: 'ships now'}], 10 + 500, PENDING, TIERS);
    assert.equal(s.batch, 2);
    assert.equal(s.paidStock, false);
    assert.equal(s.batchOrdered, 500);
  });

  it('treats a negative or non-finite count as zero', () => {
    assert.equal(campaignState(FRAME, -5, PENDING, TIERS).ordered, 0);
    assert.equal(campaignState(FRAME, Number.NaN, PENDING, TIERS).ordered, 0);
  });

  it('has no target when every batch is paid stock', () => {
    const s = campaignState([{units: 10, paid: true, ships: 'ships now'}], 3, PENDING, TIERS);
    assert.equal(s.target, null);
    assert.equal(s.targetReached, false);
    assert.equal(s.earlyPrice, true);
  });
});

describe('parseCampaignConfig', () => {
  it('accepts the committed config', () => {
    const config = parseCampaignConfig(
      preordersWithSteps(),
    );
    assert.ok(Object.keys(config.skus).length > 0);
  });

  it('keeps the committed pending ship promise in step with the deadline and the latest ship date', () => {
    const config = parseCampaignConfig(
      preordersWithSteps(),
    );
    // Terms 7bis.2 (v2.9): the pre-order batch is confirmed, so the promise
    // names the ship-by date and no target or deadline.
    assert.equal(config.confirmed, true);
    assert.ok(config.pendingShips.includes(latestShipDate(config)), 'names the ship-by date');
    assert.ok(!/target|if\b|refund/.test(config.pendingShips), 'names no condition');
    assert.equal(config.endsOn, '2026-12-15');
    assert.equal(config.pendingShips, PROMISE);
    assert.ok(!config.pendingShips.includes('\u2014'), 'no em dash');
  });

  it('rejects a ship-by date that is missing, malformed or not after the deadline', () => {
    for (const shipsBy of [undefined, '2027-3-11', '2027-02-30', '2026-12-31']) {
      assert.throws(
        () =>
          parseCampaignConfig({
            countFrom: '2026-09-21', endsOn: '2026-12-31', shipsBy, priceTiers: TIERS,
            pendingShips: PENDING,
            skus: {X: {batches: [{units: 10}]}},
          }),
        /shipsBy/,
      );
    }
  });

  it('writes the delivery dates of a funding batch from its ship-by date and deliveryDays', () => {
    const base = {
      countFrom: '2026-09-21', endsOn: '2026-12-31', shipsBy: '2027-03-11', deliveryDays: {EU: 15, US: 30, INT: 40},
      priceTiers: TIERS, pendingShips: PENDING,
    };
    const dates = (batch: object) => {
      const [b] = parseCampaignConfig({...base, skus: {A: {batches: [{units: 1, ...batch}]}}}).skus.A.batches;
      return [b.deliveryBy, b.deliveryByUS, b.deliveryByINT];
    };
    assert.deepEqual(dates({}), ['2027-03-26', '2027-04-10', '2027-04-20']);
    assert.deepEqual(dates({ships: 'ships by 31 May 2027'}), ['2027-06-15', '2027-06-30', '2027-07-10'], 'from its own ship date');
    assert.throws(() => dates({deliveryBy: '2027-04-01'}), /A deliveryBy follows from deliveryDays \(2027-03-26\): leave it out/, 'no date of its own');
    assert.throws(() => dates({deliveryByINT: null}), /A deliveryByINT follows from deliveryDays/);
    assert.throws(() => dates({ships: 'ships by 31 April 2027'}), /A ships by a day that does not exist: 31 April 2027/);
    assert.deepEqual(dates({ships: 'ships early June 2027'}), [undefined, undefined, undefined], 'no day to count from');
    assert.deepEqual(dates({paid: true, ships: 'ships now'}), [undefined, undefined, undefined], 'paid stock');
    for (const deliveryDays of [null, {EU: 15, US: 30}, {EU: 0, US: 30, INT: 30}, {EU: '15', US: 30, INT: 30}]) {
      assert.throws(() => parseCampaignConfig({...base, deliveryDays, skus: {A: {batches: [{units: 1}]}}}), /deliveryDays/);
    }
  });

  it('rejects a paid batch without a ship promise', () => {
    assert.throws(
      () =>
        parseCampaignConfig({
          countFrom: '2026-09-21', endsOn: '2026-12-31', shipsBy: '2027-03-11', priceTiers: TIERS,
          pendingShips: PENDING,
          skus: {A: {batches: [{units: 1, paid: true}]}},
        }),
      /paid batch needs a ship promise/,
    );
  });

  it('rejects price tiers that are not whole and increasing', () => {
    for (const priceTiers of [undefined, [{upTo: 0, off: 0.2}], [{upTo: 100, off: 0.2}, {upTo: 100, off: 0.1}]]) {
      assert.throws(
        () =>
          parseCampaignConfig({
            countFrom: '2026-09-21', endsOn: '2026-12-31', shipsBy: '2027-03-11', priceTiers,
            pendingShips: PENDING,
            skus: {A: {batches: [{units: 1}]}},
          }),
        /priceTiers/,
      );
    }
  });

  it('rejects an off share outside 0 to 1', () => {
    for (const off of [0, 1, 1.5, '20%']) {
      assert.throws(
        () =>
          parseCampaignConfig({
            countFrom: '2026-09-21', endsOn: '2026-12-31', shipsBy: '2027-03-11', priceTiers: [{upTo: 100, off}],
            pendingShips: PENDING,
            skus: {A: {batches: [{units: 1}]}},
          }),
        /off share/,
      );
    }
  });

  it('rejects a batch without positive units', () => {
    assert.throws(
      () =>
        parseCampaignConfig({
          countFrom: '2026-09-21', endsOn: '2026-12-31', shipsBy: '2027-03-11', priceTiers: TIERS,
          pendingShips: PENDING,
          skus: {A: {batches: [{units: 0}]}},
        }),
      /positive units/,
    );
  });
});

function catalog(availability: 'preorder' | 'sold_out' | 'in_stock'): Catalog {
  return {
    schema: 1,
    generated_at: '2026-09-21T00:00:00Z',
    max_age: 300,
    currency: 'EUR',
    prices_include_vat: true,
    shop_url: 'https://store.myshopify.com',
    cart_url: 'https://store.myshopify.com',
    add_url: '/api/shopify/cart',
    products: [
      {
        handle: 'openframe',
        title: 'OpenFrame',
        family: null,
        description: null,
        url: '/products/openframe',
        images: [],
        rating: null,
        variants: [
          {
            sku: 'OPENFRAME-5',
            title: '5 inch',
            model: null,
            options: {},
            price: 79.2,
            compare_price: 99,
            currency: 'EUR',
            availability,
            ship_promise: null,
            image: null,
            url: '/products/openframe',
            cart_add_url: '/api/shopify/cart?sku=OPENFRAME-5&qty=1',
          },
          {
            sku: 'ACC-STRAP-20X220',
            title: 'Strap',
            model: null,
            options: {},
            price: 2,
            compare_price: null,
            currency: 'EUR',
            availability,
            ship_promise: 'ships in about 10 weeks',
            image: null,
            url: '/products/openframe',
            cart_add_url: '/api/shopify/cart?sku=ACC-STRAP-20X220&qty=1',
          },
        ],
      },
    ],
  };
}

/** A moment the funding targets are open, so these tests do not change
 *  meaning after the real deadline. */
const OPEN = new Date('2026-10-01T12:00:00Z');
const CONFIG = {countFrom: '2026-09-21', endsOn: '2026-12-31', shipsBy: '2027-03-11', priceTiers: TIERS, pendingShips: PENDING, skus: {'OPENFRAME-5': {batches: FRAME}}};

describe('latest ship date', () => {
  it('is the fixed ship-by date, however early the target is reached', () => {
    assert.equal(latestShipDay({shipsBy: '2027-03-31'}), '2027-03-31');
    assert.equal(latestShipDate({shipsBy: '2027-03-31'}), '31 March 2027');
    assert.equal(campaignDate('2026-12-31'), '31 December 2026');
  });
});

describe('applyCampaign', () => {
  it('dates a funding-target unit with the deadline and the latest ship date', () => {
    const [frame] = applyCampaign(catalog('preorder'), CONFIG, {'OPENFRAME-5': 12}, OPEN).products[0].variants;
    assert.equal(frame.campaign?.deadline, '31 December 2026');
    assert.equal(frame.campaign?.latestShip, '11 March 2027');
    assert.match(frame.ship_promise ?? '', /by 11 March 2027 if the target is reached by 31 December 2026/);
  });

  it('sets the campaign state and ship promise on campaign preorder SKUs only', () => {
    const [frame, strap] = applyCampaign(catalog('preorder'), CONFIG, {'OPENFRAME-5': 12}, OPEN).products[0].variants;
    assert.equal(frame.campaign?.targetOrdered, 12);
    assert.equal(frame.ship_promise, PENDING);
    assert.equal(frame.availability, 'preorder');
    assert.equal(strap.campaign, undefined);
    assert.equal(strap.ship_promise, 'ships in about 10 weeks');
  });

  it('closes campaign SKUs when the paid counts could not be verified', () => {
    const [frame, strap] = applyCampaign(catalog('preorder'), CONFIG, null, OPEN).products[0].variants;
    assert.equal(frame.availability, 'sold_out');
    assert.equal(frame.ship_promise, null);
    assert.equal(strap.availability, 'preorder');
    assert.equal(applyCampaign(catalog('preorder'), CONFIG, null, OPEN).campaign_counts, 'unavailable');
  });

  it('closes a SKU Shopify still prices under its step', () => {
    // 99 retail, 120 paid units: the step is 10% off (89.10), but Shopify
    // still charges the 20% price of 79.
    const [frame] = applyCampaign(catalog('preorder'), CONFIG, {'OPENFRAME-5': 120}, OPEN).products[0].variants;
    assert.equal(frame.availability, 'sold_out');
    assert.equal(frame.campaign, null);
  });

  it('keeps selling once the step is written', () => {
    const stepped = catalog('preorder');
    stepped.products[0].variants[0] = {...stepped.products[0].variants[0], price: 89.1};
    const [frame] = applyCampaign(stepped, CONFIG, {'OPENFRAME-5': 120}, OPEN).products[0].variants;
    assert.equal(frame.availability, 'preorder');
    assert.equal(frame.campaign?.price, 89.1);
    assert.equal(frame.campaign?.nextPrice, 99);
  });

  it('sells at retail past the last step', () => {
    const full = catalog('preorder');
    full.products[0].variants[0] = {...full.products[0].variants[0], price: 99, compare_price: null};
    const [frame] = applyCampaign(full, CONFIG, {'OPENFRAME-5': 250}, OPEN).products[0].variants;
    assert.equal(frame.availability, 'preorder');
    assert.equal(frame.campaign?.earlyPrice, false);
    assert.equal(frame.campaign?.nextPrice, null);
  });

  it('leaves a SKU the policy keeps closed untouched', () => {
    const [frame] = applyCampaign(catalog('sold_out'), CONFIG, {'OPENFRAME-5': 12}, OPEN).products[0].variants;
    assert.equal(frame.availability, 'sold_out');
    assert.equal(frame.campaign, undefined);
  });

  it('asks for counts only when a campaign SKU is on preorder', () => {
    assert.equal(needsCampaignCounts(catalog('preorder'), CONFIG), true);
    assert.equal(needsCampaignCounts(catalog('sold_out'), CONFIG), false);
  });
});

describe('priceLadder', () => {
  it('lists every step by unit number, ending at retail', () => {
    assert.deepEqual(priceLadder(39, TIERS), [
      {from: 1, to: 100, price: 31.2},
      {from: 101, to: 250, price: 35.1},
      {from: 251, to: null, price: 39},
    ]);
  });

  it('is retail alone without tiers, and rounds to the cent', () => {
    assert.deepEqual(priceLadder(19.999, []), [{from: 1, to: null, price: 20}]);
    assert.deepEqual(priceLadder(29, [{upTo: 50, off: 0.15}]), [
      {from: 1, to: 50, price: 24.65},
      {from: 51, to: null, price: 29},
    ]);
  });

  it('content/preorders.json sells every SKU at retail: no price step left', () => {
    const config = parseCampaignConfig(JSON.parse(fs.readFileSync('content/preorders.json', 'utf8')));
    assert.deepEqual(config.priceTiers, []);
    for (const sku of Object.keys(config.skus)) assert.deepEqual(tiersFor(config, sku), [], sku);
    assert.deepEqual(priceLadder(59, config.priceTiers).map((s) => s.price), [59]);
  });
});

describe('paid batch and ship groups', () => {
  it('counts the units left in the paid batch, and none once it is sold', () => {
    assert.equal(campaignState(STACK, 240, PENDING, TIERS).paidLeft, 10);
    assert.equal(campaignState(STACK, 0, PENDING, TIERS).paidLeft, 250);
    assert.equal(campaignState(STACK, 250, PENDING, TIERS).paidLeft, null);
    assert.equal(campaignState(FRAME, 10, PENDING, TIERS).paidLeft, null);
  });

  it('ships paid stock on its date and a funding batch on its target', () => {
    assert.equal(campaignState(STACK, 10, PENDING, TIERS).shipsOnTarget, false);
    assert.equal(campaignState(STACK, 250, PENDING, TIERS).shipsOnTarget, true);
    assert.equal(campaignState([{units: 250, ships: 'ships March 2027'}], 3, PENDING, TIERS).shipsOnTarget, false);
  });

  it('groups fixed dates by date and funding batches by SKU and batch', () => {
    const fc = campaignState(STACK, 10, PENDING, TIERS);
    const rx = campaignState(FRAME, 10, PENDING, TIERS);
    const motor = campaignState([{units: 1000}, {units: 4000}], 10, PENDING, TIERS);
    // FC and ESC from their paid batches ship together.
    assert.equal(
      shipGroupKey('OPENFC-LITE-2020', fc.shipPromise, fc),
      shipGroupKey('OPENESC-2020', fc.shipPromise, fc),
    );
    // Same promise text, different targets: not the same shipment.
    assert.equal(rx.shipPromise, motor.shipPromise);
    assert.notEqual(
      shipGroupKey('OPENRX-LITE', rx.shipPromise, rx),
      shipGroupKey('OPENMOTOR-2306', motor.shipPromise, motor),
    );
    assert.equal(shipGroupKey('OPENRX-LITE', rx.shipPromise, rx), 'target:OPENRX-LITE:1');
    // Without campaign data (in stock, or counts unavailable): the promise text.
    assert.equal(shipGroupKey('ACC-1', null, null), 'date:');
    assert.equal(shipGroupKey('X', 'ships early November 2026', undefined), 'date:ships early November 2026');
  });
});

describe('funding deadline (endsOn)', () => {
  // 31 December 2026 is CET (UTC+1): 23:59 Brussels is 22:59 UTC.
  const LAST_MINUTE = new Date('2026-12-31T22:59:00Z');
  const LAST_MS = new Date('2026-12-31T22:59:59.999Z');
  const AFTER = new Date('2026-12-31T23:00:00Z');
  const STACK_CONFIG = {...CONFIG, skus: {'OPENFRAME-5': {batches: STACK}}};

  it('ends at midnight after endsOn in Brussels, summer or winter', () => {
    assert.equal(campaignEndsAt('2026-12-31').toISOString(), '2026-12-31T23:00:00.000Z');
    // CEST (UTC+2) in July.
    assert.equal(campaignEndsAt('2026-07-15').toISOString(), '2026-07-15T22:00:00.000Z');
    // The night the clocks go back: midnight after 24 October is still CEST.
    assert.equal(campaignEndsAt('2026-10-24').toISOString(), '2026-10-24T22:00:00.000Z');
    // After 25 October the offset is CET again.
    assert.equal(campaignEndsAt('2026-10-25').toISOString(), '2026-10-25T23:00:00.000Z');
  });

  it('is open through 23:59 on 31 December in Brussels and closed from midnight', () => {
    assert.equal(fundingClosed(CONFIG, LAST_MINUTE), false);
    assert.equal(fundingClosed(CONFIG, LAST_MS), false);
    assert.equal(fundingClosed(CONFIG, AFTER), true);
    assert.equal(fundingClosed(CONFIG, new Date('2027-03-01T00:00:00Z')), true);
  });

  it('keeps a funding-target SKU on sale at 23:59 and closes it at midnight', () => {
    const [before] = applyCampaign(catalog('preorder'), CONFIG, {'OPENFRAME-5': 12}, LAST_MINUTE).products[0].variants;
    assert.equal(before.availability, 'preorder');
    assert.equal(before.ship_promise, PENDING);
    const [after, strap] = applyCampaign(catalog('preorder'), CONFIG, {'OPENFRAME-5': 12}, AFTER).products[0].variants;
    assert.equal(after.availability, 'sold_out');
    assert.equal(after.ship_promise, null);
    assert.equal(after.campaign, null);
    // A SKU without a campaign entry is not touched by the deadline.
    assert.equal(strap.availability, 'preorder');
  });

  it('keeps a funding target on sale past the deadline once it is reached', () => {
    const single = {...CONFIG, skus: {'OPENFRAME-5': {batches: [{units: 250}]}}};
    const retail = catalog('preorder');
    retail.products[0].variants[0] = {...retail.products[0].variants[0], price: 99};
    const [short] = applyCampaign(retail, single, {'OPENFRAME-5': 249}, AFTER).products[0].variants;
    assert.equal(short.availability, 'sold_out');
    for (const ordered of [250, 600]) {
      const [met] = applyCampaign(retail, single, {'OPENFRAME-5': ordered}, AFTER).products[0].variants;
      assert.equal(met.availability, 'preorder', `${ordered} ordered`);
      assert.equal(met.campaign?.targetReached, true);
      assert.equal(met.campaign?.batch, 1);
    }
  });

  it('keeps paid stock on sale after the deadline, and closes it once only a funding batch is left', () => {
    const early = catalog('preorder');
    // 12 paid units: 20% step, 79.20 on a 99 retail.
    early.products[0].variants[0] = {...early.products[0].variants[0], price: 79.2};
    const [paid] = applyCampaign(early, STACK_CONFIG, {'OPENFRAME-5': 12}, AFTER).products[0].variants;
    assert.equal(paid.availability, 'preorder');
    assert.equal(paid.campaign?.paidStock, true);
    assert.equal(paid.ship_promise, 'ships early November 2026');
    const retail = catalog('preorder');
    retail.products[0].variants[0] = {...retail.products[0].variants[0], price: 99};
    const [spent] = applyCampaign(retail, STACK_CONFIG, {'OPENFRAME-5': 250}, AFTER).products[0].variants;
    assert.equal(spent.availability, 'sold_out');
    const [open] = applyCampaign(retail, STACK_CONFIG, {'OPENFRAME-5': 250}, LAST_MINUTE).products[0].variants;
    assert.equal(open.availability, 'preorder');
  });

  it('keeps a batch whose supplier order is placed (its own ship date) on sale', () => {
    const placed = {...CONFIG, skus: {'OPENFRAME-5': {batches: [{units: 250, ships: 'ships March 2027'}, {units: 1000}]}}};
    const [frame] = applyCampaign(catalog('preorder'), placed, {'OPENFRAME-5': 12}, AFTER).products[0].variants;
    assert.equal(frame.availability, 'preorder');
    assert.equal(frame.ship_promise, 'ships March 2027');
  });

  it('reads the deadline from content/preorders.json as 15 December 2026, end of day Brussels', () => {
    const config = parseCampaignConfig(JSON.parse(fs.readFileSync('content/preorders.json', 'utf8')));
    assert.equal(campaignEndsAt(config.endsOn).toISOString(), '2026-12-15T23:00:00.000Z');
  });
});

describe('price steps inside one cart line', () => {
  it('prices every unit of the next order at the current step, even past its end', () => {
    // 95 paid: 5 units left at 20% off. A line of 10 is charged at the
    // Shopify price, which is this step: the buyer gets the cheaper price
    // on all 10 (founder decision, kept on purpose).
    const s = campaignState(FRAME, 95, PENDING, TIERS, 39);
    assert.equal(s.tierLeft, 5);
    assert.equal(s.price, 31.2);
    assert.equal(s.nextPrice, 35.1);
    // The step moves only once those units are paid.
    const after = campaignState(FRAME, 105, PENDING, TIERS, 39);
    assert.equal(after.price, 35.1);
    assert.equal(after.tierUpTo, 250);
  });

  it('steps at the exact unit boundaries: 100 is the last 20% unit, 250 the last 10% unit', () => {
    assert.equal(campaignState(FRAME, 99, PENDING, TIERS, 39).price, 31.2);
    assert.equal(campaignState(FRAME, 100, PENDING, TIERS, 39).price, 35.1);
    assert.equal(campaignState(FRAME, 249, PENDING, TIERS, 39).price, 35.1);
    assert.equal(campaignState(FRAME, 250, PENDING, TIERS, 39).price, 39);
    assert.equal(campaignState(FRAME, 250, PENDING, TIERS, 39).earlyPrice, false);
  });

  it('sells paid stock at the last unit and moves to the funding batch after it', () => {
    const last = campaignState(STACK, 249, PENDING, TIERS);
    assert.equal(last.paidStock, true);
    assert.equal(last.paidLeft, 1);
    const next = campaignState(STACK, 250, PENDING, TIERS);
    assert.equal(next.paidStock, false);
    assert.equal(next.target, 250);
    assert.equal(next.targetOrdered, 0);
    assert.equal(next.shipPromise, PENDING);
  });
});

describe('shipLabel', () => {
  const LONG =
    'Ships about 10 weeks after its target is reached: by 11 March 2027 if the target is reached by 31 December 2026, otherwise you choose a refund or to wait.';

  it('gives a funding-target SKU a short label and the full sentence as the long form', () => {
    const state = {...campaignState(FRAME, 12, PENDING, TIERS), latestShip: '11 March 2027'};
    assert.equal(shipLabel(state, 'short'), 'Ships by 11 Mar 2027 if the target is reached');
    assert.equal(shipLabel(state, 'long'), LONG);
    const bare = campaignState(FRAME, 12, PENDING, TIERS);
    assert.equal(shipLabel(bare, 'short'), 'Ships by 11 Mar 2027 if the target is reached');
  });

  it('gives paid stock its batch date in both forms', () => {
    const state = campaignState(STACK, 10, PENDING, TIERS);
    assert.equal(shipLabel(state, 'short'), 'Ships early Nov 2026');
    assert.equal(shipLabel(state, 'long'), 'Ships early November 2026.');
    const past = campaignState(STACK, 250, PENDING, TIERS);
    assert.equal(shipLabel(past, 'short'), 'Ships by 11 Mar 2027 if the target is reached');
  });

  it('reads the same labels from the promise text alone', () => {
    // A campaign that still runs on targets (`confirmed` false).
    assert.equal(shipLabelFromPromise(PENDING, 'short', false), 'Ships by 11 Mar 2027 if the target is reached');
    assert.equal(shipLabelFromPromise(PENDING, 'long', false), LONG);
    assert.equal(shipLabelFromPromise('ships early November 2026', 'short'), 'Ships early Nov 2026');
    assert.equal(shipLabelFromPromise('ships early November 2026', 'long'), 'Ships early November 2026.');
    assert.equal(shipLabelFromPromise(null, 'short'), null);
    assert.equal(shipLabelFromPromise('  ', 'long'), null);
  });

  it('reads a late-month promise as a month, never a day or a funding target', () => {
    assert.equal(shipLabelFromPromise('ships late November 2026', 'short'), 'Ships late Nov 2026');
    assert.equal(shipLabelFromPromise('ships late November 2026', 'long'), 'Ships late November 2026.');
    assert.equal(shortCampaignDate('late November 2026'), null);
    assert.equal(cartShipNote(['ships late November 2026', null]), null);
  });

  it('matches the configured promise in content/preorders.json', () => {
    const config = parseCampaignConfig(
      preordersWithSteps(),
    );
    const short = `Ships by ${shortCampaignDate(latestShipDate(config))}`;
    assert.equal(shipLabelFromPromise(config.pendingShips, 'short'), short);
    assert.equal(shipLabelFromPromise(config.pendingShips, 'long'), `Ships by ${latestShipDate(config)}.`);
    assert.equal(cartShipNote([config.pendingShips]), null);
  });

  it('reads an order sold on a target as the confirmed batch (terms 2.9, 7bis.3bis)', () => {
    const config = parseCampaignConfig(
      preordersWithSteps(),
    );
    assert.equal(config.confirmed, true);
    assert.equal(CAMPAIGN_CONFIRMED, true);
    const sold = soldUnderEras(config).flatMap((era) => era.pendingShips ?? []);
    assert.deepEqual([...new Set(sold)], [
      'ships by 31 March 2027 if the target is reached by 15 December 2026, otherwise you choose a refund or to wait',
    ]);
    for (const text of sold) {
      // Still recognised as the pre-order batch, by the words existing orders carry.
      assert.deepEqual(fundingPromise(text), {latestShip: '31 March 2027', conditional: true});
      assert.equal(promiseBatchMonth(text), 'March 2027');
      // And read as confirmed: no condition, no target note.
      assert.equal(waitsForTarget(text), false);
      assert.equal(shipLabelFromPromise(text, 'short'), 'Ships by 31 Mar 2027');
      assert.equal(shipLabelFromPromise(text, 'long'), 'Ships by 31 March 2027.');
      assert.equal(cartShipNote([text]), null);
    }
    assert.deepEqual(fundingPromise(config.pendingShips), {latestShip: SHIPS_BY.long, conditional: false});
    // Other promises are never a funding batch.
    assert.equal(fundingPromise('ships with the rest of this order by 31 March 2027'), null);
    assert.equal(fundingPromise('ships late November 2026'), null);
    assert.equal(fundingPromise(config.skus['OPENFC-LITE-2020'].batches[0].ships), null);
  });

  it('writes a short date without the September abbreviation quirk', () => {
    assert.equal(shortCampaignDate('11 March 2027'), '11 Mar 2027');
    assert.equal(shortCampaignDate('1 September 2027'), '1 Sep 2027');
    assert.equal(shortCampaignDate('early November 2026'), null);
  });

  it('puts the long funding sentence in a cart note once, only when a line waits for a target', () => {
    assert.equal(cartShipNote(['ships early November 2026', PENDING, PENDING], false), LONG);
    assert.equal(cartShipNote(['ships early November 2026', PENDING, PENDING], true), null);
    assert.equal(cartShipNote(['ships early November 2026', null]), null);
    assert.equal(cartShipNote([]), null);
  });
});

describe('SKUs that ship with a campaign SKU', () => {
  const WITH = {
    ...CONFIG,
    skus: {'OPENFRAME-5': {batches: FRAME}, 'OPENFC-LITE-2020': {batches: STACK}},
    shipsWith: {
      'ACC-STRAP-20X220': {sku: 'OPENFC-LITE-2020', batch: 1},
      'ACC-FRM-ARM-5': {sku: 'OPENFRAME-5'},
    },
  };
  const spare = (catalogIn: Catalog) => {
    catalogIn.products[0].variants.push({
      ...catalogIn.products[0].variants[1],
      sku: 'ACC-FRM-ARM-5',
      price: 7.5,
      ship_promise: null,
    });
    return catalogIn;
  };

  it('parses the real config: every accessory rides a campaign SKU', () => {
    const real = parseCampaignConfig(preordersWithSteps());
    const rules = Object.entries(real.shipsWith ?? {});
    assert.ok(rules.length > 0);
    for (const [sku, rule] of rules) {
      assert.ok(sku.startsWith('ACC-'), sku);
      assert.ok(real.skus[rule.sku], `${sku} rides ${rule.sku}`);
      assert.deepEqual(tiersFor(real, sku), [], `${sku} has a flat price`);
    }
    // Props and the 15x200 strap have no stock: they ship with the FC run.
    assert.equal(real.shipsWith?.['ACC-PROP-5-HQ-J37']?.batch, 2);
    assert.equal(real.shipsWith?.['ACC-STRAP-15X200']?.batch, 2);
    assert.deepEqual(real.shipsWith?.['ACC-ANT-T'], {sku: 'OPENFC-LITE-2020', batch: 1, stock: 100, after: 2});
    assert.deepEqual(real.shipsWith?.['ACC-CAP-470UF-35V'], {sku: 'OPENFC-LITE-2020', batch: 1, stock: 50, after: 2});
    assert.equal(real.shipsWith?.['ACC-FRM-ARM-3']?.sku, 'OPENFRAME-3');
  });

  it('rejects an unknown lead or batch, and stock without a dated batch and an after batch', () => {
    assert.throws(() => parseCampaignConfig({...WITH, shipsWith: {X: {sku: 'NOPE'}}}), /unknown campaign SKU/);
    assert.throws(
      () => parseCampaignConfig({...WITH, shipsWith: {X: {sku: 'OPENFC-LITE-2020', batch: 3}}}),
      /does not exist/,
    );
    assert.throws(
      () => parseCampaignConfig({...WITH, shipsWith: {X: {sku: 'OPENFC-LITE-2020', batch: 2, stock: 5, after: 1}}}),
      /own ship date/,
    );
    assert.throws(
      () => parseCampaignConfig({...WITH, shipsWith: {X: {sku: 'OPENFC-LITE-2020', batch: 1, stock: 5}}}),
      /stock and after together/,
    );
    assert.throws(
      () => parseCampaignConfig({...WITH, shipsWith: {X: {sku: 'OPENFC-LITE-2020', batch: 1, stock: 5, after: 1}}}),
      /another/,
    );
    assert.throws(
      () => parseCampaignConfig({...WITH, shipsWith: {'OPENFRAME-5': {sku: 'OPENFC-LITE-2020'}}}),
      /cannot ship with another/,
    );
  });

  it('pins stock accessories to the dated batch at a flat price, whatever the lead sold', () => {
    const [, strap] = applyCampaign(catalog('preorder'), WITH, {'OPENFC-LITE-2020': 400}, OPEN).products[0].variants;
    assert.equal(strap.availability, 'preorder');
    assert.equal(strap.ship_promise, 'ships early November 2026');
    assert.equal(strap.campaign?.earlyPrice, false);
    assert.equal(strap.campaign?.paidStock, false);
    assert.equal(strap.campaign?.shipsOnTarget, false);
    assert.equal(strap.campaign?.price, 2);
    assert.equal(shipLabel(strap.campaign!, 'short'), 'Ships early Nov 2026');
  });

  it('pins a no-stock accessory to the lead run: its target, date and cart group', () => {
    const run = {...WITH, shipsWith: {...WITH.shipsWith, 'ACC-STRAP-20X220': {sku: 'OPENFC-LITE-2020', batch: 2}}};
    const early = applyCampaign(catalog('preorder'), run, {'OPENFC-LITE-2020': 30}, OPEN).products[0].variants[1];
    assert.equal(early.ship_promise, PENDING, 'waits for the run while paid stock still sells');
    assert.equal(early.campaign?.shipsOnTarget, true);
    assert.equal(early.campaign?.target, 250);
    assert.equal(early.campaign?.targetOrdered, 0);
    assert.equal(early.campaign?.latestShip, '11 March 2027');
    const funded = applyCampaign(catalog('preorder'), run, {'OPENFC-LITE-2020': 250 + 260}, OPEN).products[0].variants[1];
    assert.equal(funded.campaign?.targetReached, true);
    assert.equal(
      shipGroupKey('ACC-STRAP-20X220', funded.ship_promise, funded.campaign),
      shipGroupKey('OPENFC-LITE-2020', PENDING, campaignState(STACK, 510, PENDING, TIERS)),
    );
    const late = new Date('2027-01-05T12:00:00Z');
    assert.equal(applyCampaign(catalog('preorder'), run, {'OPENFC-LITE-2020': 30}, late).products[0].variants[1].availability, 'sold_out');
  });

  it('sells an accessory from stock with the dated batch, then ships the rest with the run', () => {
    const rule = {sku: 'OPENFC-LITE-2020', batch: 1, stock: 100, after: 2};
    const stocked = {...WITH, shipsWith: {...WITH.shipsWith, 'ACC-STRAP-20X220': rule}};
    assert.ok(countedSkus(parseCampaignConfig(stocked)).has('ACC-STRAP-20X220'));
    assert.ok(!countedSkus(parseCampaignConfig(stocked)).has('ACC-FRM-ARM-5'));
    const on = (own: number) =>
      applyCampaign(catalog('preorder'), stocked, {'OPENFC-LITE-2020': 30, 'ACC-STRAP-20X220': own}, OPEN).products[0].variants[1];
    const inStock = on(97);
    assert.equal(inStock.ship_promise, 'ships early November 2026');
    assert.equal(inStock.campaign?.paidStock, true);
    assert.equal(inStock.campaign?.paidLeft, 3, 'a cart line is capped at what is left');
    const past = on(100);
    assert.equal(past.ship_promise, PENDING);
    assert.equal(past.campaign?.paidStock, false);
    assert.equal(past.campaign?.paidLeft, null);
    assert.equal(past.campaign?.shipsOnTarget, true);
  });

  it('lets spares follow the frame target, grouped with the frame in a cart', () => {
    const [frame, , arm] = applyCampaign(spare(catalog('preorder')), WITH, {'OPENFRAME-5': 12}, OPEN).products[0].variants;
    assert.equal(arm.ship_promise, frame.ship_promise);
    assert.equal(arm.campaign?.latestShip, '11 March 2027');
    assert.equal(arm.campaign?.earlyPrice, false);
    assert.equal(arm.campaign?.price, 7.5);
    assert.equal(shipGroupKey('ACC-FRM-ARM-5', arm.ship_promise, arm.campaign), shipGroupKey('OPENFRAME-5', frame.ship_promise, frame.campaign));
  });

  it('closes spares after the deadline and keeps the pinned accessories selling', () => {
    const late = new Date('2027-01-05T12:00:00Z');
    const [, strap, arm] = applyCampaign(spare(catalog('preorder')), WITH, {'OPENFRAME-5': 12}, late).products[0].variants;
    assert.equal(arm.availability, 'sold_out');
    assert.equal(strap.availability, 'preorder');
  });

  it('asks for counts when only an accessory is on preorder', () => {
    const c = catalog('sold_out');
    c.products[0].variants[1] = {...c.products[0].variants[1], availability: 'preorder'};
    assert.equal(needsCampaignCounts(c, WITH), true);
  });
});

test('a ship promise names the ship date only, never a delivery date, and follows the batch into the catalog and its accessories', () => {
  const config = parseCampaignConfig({
    countFrom: '2026-09-21', endsOn: '2026-12-31', shipsBy: '2027-03-11', pendingShips: 'ships once funded', priceTiers: [],
    skus: {A: {batches: [{units: 20, paid: true, ships: 'ships October 2026', deliveryBy: '2026-11-15'}]}},
    shipsWith: {B: {sku: 'A', batch: 1}},
  });
  const state = campaignState(config.skus.A.batches, 0, config.pendingShips, []);
  assert.equal(state.shipPromise, 'ships October 2026');
  const target = parseCampaignConfig({...config, shipsWith: {}, skus: {A: {batches: [{units: 20, deliveryBy: '2027-04-15'}]}}});
  const pending = campaignState(target.skus.A.batches, 0, target.pendingShips, []).shipPromise;
  assert.equal(pending, 'ships once funded');
  assert.equal(state.batches[0].shipPromise, state.shipPromise);
  assert.equal(shipsWithState(config, config.shipsWith!.B, 0, 10).shipPromise, state.shipPromise);
  assert.throws(() => parseCampaignConfig({...config, skus: {A: {batches: [{units: 1, deliveryBy: '2027-02-30'}]}}}), /calendar date/);
});

test('mixedShipPromise names the latest line ship-by date only', () => {
  assert.equal(
    mixedShipPromise({shipByDay: '2027-03-31', shipsText: null}),
    'ships with the rest of this order by 31 March 2027',
  );
  assert.equal(
    mixedShipPromise({shipByDay: null, shipsText: 'ships late November 2026'}),
    'ships with the rest of this order in late November 2026',
  );
  assert.equal(mixedShipPromise({shipByDay: null, shipsText: null}), null);
});

test('a state carries the delivery day of its region for ordering lines, never for display', () => {
  const batches: CampaignBatch[] = [{units: 5, deliveryBy: '2027-04-15', deliveryByUS: '2027-04-30'}];
  assert.equal(campaignState(batches, 0, PENDING, [], null, 'EU').deliveryByDay, '2027-04-15');
  assert.equal(campaignState(batches, 0, PENDING, [], null, 'US').deliveryByDay, '2027-04-30');
});

describe('committed dates derive from content/preorders.json', () => {
  const read = (rel: string) => fs.readFileSync(new URL(`../../${rel}`, import.meta.url), 'utf8');
  const json = (rel: string) => JSON.parse(read(rel)) as {statusNote?: string};
  const config = parseCampaignConfig(JSON.parse(read('content/preorders.json')));
  const day = (iso: string, locale: string) => {
    const [y, m, d] = iso.split('-').map(Number);
    return new Intl.DateTimeFormat(locale, {day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC'}).format(
      new Date(Date.UTC(y, m - 1, d)),
    );
  };
  const funded = config.skus['OPENRX-LITE'].batches[0];
  const early = config.skus['OPENFC-LITE-2020'].batches[0];

  it('has the decided run: close 15 Dec 2026, delivery counted from shipsBy', () => {
    assert.equal(config.endsOn, '2026-12-15');
    assert.deepEqual(
      [funded.deliveryBy, funded.deliveryByUS, funded.deliveryByINT],
      [DELIVERY.EU.iso, DELIVERY.US.iso, DELIVERY.INT.iso],
    );
    // Batch 1 is stock on hand (founder 2026-11-11): no ship month and no
    // delivery date of its own; terms 7.1 govern its delivery period.
    assert.equal(early.inStock, true);
    assert.equal(early.deliveryBy, undefined);
    // Belgian paid stock ships to the EU only, set once in paidRegions (founder 2026-11-03); NEAR and INT take the pre-order batch.
    assert.deepEqual(config.paidRegions, ['EU']);
    assert.deepEqual(early.regions, ['EU']);
    assert.equal(early.ships, 'in stock in Belgium, ships to EU addresses within a week');
    // The pre-order batch is confirmed; after the deadline it stays open at retail until the founder says otherwise.
    assert.equal(config.confirmed, true);
    assert.equal(config.afterEndsOn, 'retail');
  });

  it('keeps what earlier orders were promised (terms 15.1): the 30 November delivery date and their ship-by date', () => {
    const eras = soldUnderEras(config).slice(0, 2);
    assert.deepEqual(eras.map((era) => era.paidShips), ['ships late October 2026', 'ships late November 2026']);
    assert.deepEqual(eras.map((era) => era.paidDeliveryBy), ['2026-11-30', '2026-11-30']);
    // An order placed before terms 2.9 (orders #1300, #1467 and #1529 are
    // among them): batch 1 reads late November with delivery by 30 November.
    const before = configSoldUnder(config, '2026-11-10T09:00:00Z');
    const [paid, march] = before.skus['OPENFC-LITE-2020'].batches;
    assert.equal(paid.ships, 'ships late November 2026');
    assert.equal(paid.deliveryBy, '2026-11-30');
    assert.equal(paid.inStock, undefined);
    assert.equal(before.shipsBy, '2027-03-31');
    assert.equal(march.deliveryBy, '2027-04-15');
    assert.match(before.pendingShips, /if the target is reached by 15 December 2026/);
    // The first days of the campaign keep their own earlier dates.
    const first = configSoldUnder(config, '2026-09-27T09:00:00Z');
    assert.equal(first.shipsBy, '2027-03-14');
    assert.equal(first.skus['OPENFC-LITE-2020'].batches[0].ships, 'ships late October 2026');
    assert.equal(first.skus['OPENFC-LITE-2020'].batches[1].deliveryBy, '2027-03-31');
    // An order after the publication is sold from stock, on the confirmed batch.
    const after = configSoldUnder(config, '2026-11-12T09:00:00Z');
    const [stock] = after.skus['OPENFC-LITE-2020'].batches;
    assert.deepEqual([stock.inStock, stock.ships, stock.deliveryBy], [true, early.ships, undefined]);
    assert.equal(waitsForTarget(after.pendingShips), false);
    // From the last change on, an order reads the campaign as it is.
    assert.equal(configSoldUnder(config, soldUnderEras(config).at(-1)!.before), config);
    // Every wording paid stock was sold under still names paid stock.
    assert.deepEqual([...paidPromises(config, 'OPENFC-LITE-2020')].sort(), [
      'in stock in Belgium, ships to EU addresses within a week',
      'ships late November 2026',
      'ships late October 2026',
    ]);
    assert.equal(paidPromises(config, 'OPENRX-LITE').size, 0);
  });

  it('keeps the ship date of the orders placed so far (terms 7bis.3)', () => {
    // Orders as they were sold: a row never changes. After a new shipsBy, add an order sold with it.
    const onTarget = 'ships by 31 March 2027 if the target is reached by 15 December 2026, otherwise you choose a refund or to wait';
    const rows = [
      ['2026-09-27T09:00:00Z', '2027-03-14', onTarget, '2027-03-31', '2027-04-15', '2027-04-30'],
      ['2026-11-10T09:00:00Z', '2027-03-31', onTarget, '2027-04-15', '2027-04-30', '2027-04-30'],
      ['2026-12-25T12:00:00Z', '2027-03-31', 'ships by 31 March 2027', '2027-04-15', '2027-04-30', '2027-04-30'],
    ];
    for (const [createdAt, ...promised] of rows) {
      const sold = configSoldUnder(config, createdAt);
      const [batch] = sold.skus['OPENRX-MONO'].batches;
      assert.deepEqual(
        [sold.shipsBy, sold.pendingShips, batch.deliveryBy, batch.deliveryByUS, batch.deliveryByINT],
        promised,
        'content/preorders.json: a new shipsBy also needs a line in soldUnder, {"before": "<when it goes live, in UTC>", "shipsBy": "<the old date>"}, or orders already placed lose the date they were sold with',
      );
    }
  });

  it('keeps the dates of an order from before a new shipsBy, from a soldUnder line with before and shipsBy', () => {
    const file = JSON.parse(read('content/preorders.json')) as {skus: object};
    const moved = parseCampaignConfig({
      ...file,
      shipsBy: '2027-05-31',
      deliveryDays: {EU: 15, US: 30, INT: 30},
      soldUnder: [{before: '2027-01-15T12:00:00Z', shipsBy: '2027-03-31'}],
      skus: {...file.skus, 'OPENRX-MONO': {batches: [{units: 250, ships: 'ships by 30 June 2027'}]}},
    });
    const promise = (createdAt: string, sku = 'OPENRX-LITE') => {
      const c = configSoldUnder(moved, createdAt);
      const [b] = c.skus[sku].batches;
      return [c.shipsBy, b.ships ?? c.pendingShips, b.deliveryBy, b.deliveryByUS, b.deliveryByINT];
    };
    assert.deepEqual(promise('2027-01-15T11:59:59Z'), ['2027-03-31', 'ships by 31 March 2027', '2027-04-15', '2027-04-30', '2027-04-30']);
    assert.deepEqual(promise('2027-01-15T12:00:00Z'), ['2027-05-31', 'ships by 31 May 2027', '2027-06-15', '2027-06-30', '2027-06-30']);
    // A product with a ship date of its own, and stock, keep their own promise.
    assert.deepEqual(promise('2027-01-15T11:59:59Z', 'OPENRX-MONO').slice(1), ['ships by 30 June 2027', '2027-07-15', '2027-07-30', '2027-07-30']);
    assert.equal(configSoldUnder(moved, '2027-01-15T11:59:59Z').skus['OPENFC-LITE-2020'].batches[0].ships, early.ships);
  });

  it('keeps the delivery dates of an order from before new deliveryDays, each destination on its own', () => {
    const file = JSON.parse(read('content/preorders.json')) as {skus: object};
    const era = {before: '2027-01-15T12:00:00Z', shipsBy: '2027-03-31'};
    const delivery = (typed: object, sku = 'OPENRX-LITE') => {
      const c = parseCampaignConfig({
        ...file,
        deliveryDays: {EU: 20, US: 40, INT: 50},
        soldUnder: [{...era, ...typed}],
        skus: {...file.skus, 'OPENRX-MONO': {batches: [{units: 250, ships: 'ships by 30 June 2027'}]}},
      });
      const [b] = configSoldUnder(c, '2027-01-15T11:59:59Z').skus[sku].batches;
      return [b.deliveryBy, b.deliveryByUS, b.deliveryByINT];
    };
    const typed = {deliveryBy: '2027-04-15', deliveryByUS: '2027-04-30', deliveryByINT: '2027-04-30'};
    assert.deepEqual(delivery(typed), Object.values(typed));
    assert.deepEqual(delivery({deliveryBy: '2027-04-15'}), ['2027-04-15', '2027-05-10', '2027-05-20']);
    assert.deepEqual(delivery(typed, 'OPENRX-MONO'), ['2027-07-20', '2027-08-09', '2027-08-19'], 'a ship date of its own');
    assert.throws(() => delivery({deliveryByINT: '2027-02-30'}), /soldUnder dates must be calendar dates/);
    assert.throws(() => delivery({shipsBy: undefined}), /every soldUnder entry needs shipsBy/);
  });

  it('starts the confirmed-batch promises at the end of the day terms 2.9 are published', () => {
    const version = /Version: (\d+\.\d+), published (\d{4}-\d{2}-\d{2})/.exec(read('app/content/legal/en/algemene-voorwaarden.md'));
    assert.ok(version, 'the terms state their version and publication day');
    assert.equal(version[1], '2.9');
    const onTarget = soldUnderEras(config).filter((era) => era.pendingShips).at(-1)!;
    // The end of that day in Brussels: an order of the publication day
    // itself keeps the earlier promises, the safe side for the buyer.
    assert.equal(new Date(onTarget.before).toISOString(), campaignEndsAt(version[2]).toISOString());
    for (const lang of ['nl', 'fr']) {
      assert.ok(read(`app/content/legal/${lang}/algemene-voorwaarden.md`).includes(version[2]), `${lang} names ${version[2]}`);
    }
  });

  it('keeps every product note in step with the campaign', () => {
    // The pre-order products type no date: their note is the campaign's
    // promise, written from shipsBy (app/lib/preorder.ts preorderNote).
    assert.equal(config.pendingShips, `ships by ${latestShipDate(config)}`);
    for (const file of ['openrx', 'openframe', 'openmotor']) {
      assert.equal(json(`content/products/${file}.json`).statusNote, undefined, file);
    }
    for (const file of ['openfc-lite', 'openesc']) {
      assert.equal(json(`content/products/${file}.json`).statusNote, early.ships, file);
    }
    // The timeline names where batch 1 ships (paidRegions: EU only) and that the rest take the pre-order batch.
    const batch1 = fillSalesTokens((JSON.parse(read('content/copy/timeline.json')) as Record<string, string>).event_batch1_paid_detail);
    assert.ok(batch1.includes(`Ships from Belgium to EU addresses; outside the EU, orders take the ${SHIPS_BY.month} batch.`), batch1);
    assert.ok(!/international|UK|Switzerland|Norway/i.test(batch1), batch1);
  });

  it('states the same dates in the shipping page and the terms in en, nl and fr, each one a date orders were promised', () => {
    // The legal text changes with a new version of the terms, not with
    // shipsBy: it may name the dates of an earlier promise, never a new one.
    const eras = [config, ...soldUnderEras(config).map((era) => configSoldUnder(config, new Date(Date.parse(era.before) - 1).toISOString()))];
    const promised = new Set<string | null | undefined>(eras.flatMap((c) => [
      c.endsOn, c.shipsBy,
      ...Object.values(c.skus).flatMap((entry) => entry.batches.flatMap((b) => [b.deliveryBy, b.deliveryByUS, b.deliveryByINT])),
    ]));
    // Two years from the delivery date earlier batch 1 orders were given.
    const first = '2026-11-30';
    const days = Array.from({length: 730}, (_, n) => new Date(Date.parse(first) + n * 86_400_000).toISOString().slice(0, 10));
    const named = (lang: string, locale: string, file: string) => {
      const text = read(`app/content/legal/${lang}/${file}`);
      return days.filter((iso) => new RegExp(`(?<!\\d)${day(iso, locale)}`).test(text));
    };
    for (const file of ['shipping.md', 'algemene-voorwaarden.md']) {
      const en = named('en', 'en-GB', file);
      assert.ok(en.includes(first), `${file} keeps that date`);
      // The last day an order sold on a target may be terminated (7bis.3bis).
      if (file !== 'shipping.md') assert.ok(en.includes(config.endsOn), `${file} names ${config.endsOn}`);
      for (const iso of en) assert.ok(promised.has(iso), `${file} names ${iso}, which content/preorders.json never promised`);
      assert.deepEqual(named('nl', 'nl-BE', file), en, `nl/${file}`);
      assert.deepEqual(named('fr', 'fr-BE', file), en, `fr/${file}`);
    }
    // v2.9: the batch is confirmed in all three languages, and no text still makes it depend on a target.
    for (const lang of ['en', 'nl', 'fr']) {
      for (const file of ['shipping.md', 'algemene-voorwaarden.md']) {
        const text = read(`app/content/legal/${lang}/${file}`);
        assert.ok(/is confirmed|is bevestigd|est confirmé/.test(text), `${lang}/${file} states the confirmed batch`);
        assert.ok(!/provided the funding target|if the funding target/i.test(text), `${lang}/${file} has no funding condition`);
      }
    }
  });

  it('names no US warehouse and no Belgian QC for preorder-run goods in public copy', () => {
    const files = [
      'app/content/legal/en/shipping.md', 'app/content/legal/nl/shipping.md', 'app/content/legal/fr/shipping.md',
      'app/content/legal/en/algemene-voorwaarden.md', 'app/content/legal/nl/algemene-voorwaarden.md',
      'app/content/legal/fr/algemene-voorwaarden.md', 'content/copy/production.json', 'content/copy/open-source.json',
      'content/copy/preorder.json', 'app/lib/support/ask-rules.ts',
    ];
    for (const file of files) {
      const text = read(file);
      assert.ok(!/US fulfil|Amerikaans fulfilment|entrepôt logistique américain|inspected and flashed in Belgium|inspected, flashed and (packed|shipped)/i.test(text), file);
    }
  });
});

describe('reserved units on a paid batch', () => {
  const RESERVED: CampaignBatch[] = [
    {units: 250, reserved: 10, paid: true, ships: 'ships early November 2026', regions: ['EU']},
    {units: 250},
  ];

  it('keeps the purchase order quantity and reserves the review units of each FC and ESC batch 1', () => {
    const config = parseCampaignConfig(
      preordersWithSteps(),
    );
    // Batch 1 sells 220 per SKU: 30 held back for reviewers, testing and
    // discards (founder count 2026-11-27: 220 sellable per board). Order #1504 counts as a paid order once paid,
    // so no extra reserve for it (it would count twice); same for #1507 (paid 2026-11-02).
    const reserved: Record<string, number> = {
      'OPENFC-LITE-2020': 30,
      'OPENFC-LITE-3030': 30,
      'OPENESC-2020': 30,
      'OPENESC-3030': 30,
    };
    for (const [sku, held] of Object.entries(reserved)) {
      const [paid, funding] = config.skus[sku].batches;
      assert.equal(paid.paid, true, sku);
      assert.equal(paid.units, 250, sku);
      assert.equal(paid.reserved, held, sku);
      assert.equal(sellableUnits(paid), 250 - held, sku);
      assert.equal(funding.reserved, undefined, sku);
      assert.equal(sellableUnits(funding), 250, sku);
    }
    for (const [sku, entry] of Object.entries(config.skus)) {
      if (sku.startsWith('OPENFC-LITE-') || sku.startsWith('OPENESC-')) continue;
      assert.ok(entry.batches.every((b) => b.reserved === undefined), sku);
    }
  });

  it('caps the paid batch at its sellable units', () => {
    const fresh = campaignState(RESERVED, 0, PENDING, TIERS);
    assert.equal(fresh.batchUnits, 240);
    assert.equal(fresh.paidLeft, 240);
    assert.equal(fresh.batches[0].units, 240);
    assert.equal(fresh.batches[1].units, 250);
    const last = campaignState(RESERVED, 239, PENDING, TIERS);
    assert.equal(last.paidStock, true);
    assert.equal(last.paidLeft, 1);
    assert.equal(last.shipPromise, 'ships early November 2026');
  });

  it('moves the 241st paid unit to the funding target, which counts only customer units', () => {
    const next = campaignState(RESERVED, 240, PENDING, TIERS);
    assert.equal(next.batch, 2);
    assert.equal(next.paidStock, false);
    assert.equal(next.shipPromise, PENDING);
    assert.equal(next.target, 250);
    assert.equal(next.targetOrdered, 0);
    assert.deepEqual(next.batches.map(({batch, units, status, ordered}) => [batch, units, status, ordered]), [
      [1, 240, 'sold_out', 240],
      [2, 250, 'current', 0],
    ]);
    assert.equal(campaignState(RESERVED, 245, PENDING, TIERS).targetOrdered, 5);
  });

  it('steps the price by paid customer units only, as without a reserve', () => {
    for (const ordered of [0, 99, 100, 239, 240, 249, 250]) {
      const withReserve = campaignState(RESERVED, ordered, PENDING, TIERS, 39);
      const without = campaignState(STACK, ordered, PENDING, TIERS, 39);
      assert.equal(withReserve.tierOff, without.tierOff, `unit ${ordered + 1}`);
      assert.equal(withReserve.tierLeft, without.tierLeft, `unit ${ordered + 1}`);
      assert.equal(withReserve.price, without.price, `unit ${ordered + 1}`);
    }
  });

  it('allocates 240 EU units to the paid batch and sends non-EU units past it', () => {
    assert.deepEqual(batchFill(RESERVED, 250), [240, 10]);
    assert.deepEqual(batchFill(RESERVED, [{region: 'US', units: 3}, {region: 'EU', units: 240}]), [240, 3]);
    const fill = [239, 0];
    assert.equal(allocateUnit(RESERVED, fill, 'EU').batch, 1);
    assert.equal(allocateUnit(RESERVED, fill, 'EU').batch, 2);
    assert.deepEqual(fill, [240, 1]);
  });

  it('rejects a reserve on a funding target, at or above the batch, or not whole', () => {
    const base = {countFrom: '2026-09-21', endsOn: '2026-12-31', shipsBy: '2027-03-11', priceTiers: TIERS, pendingShips: PENDING};
    const paid = {units: 250, paid: true, ships: 'ships early November 2026'};
    assert.throws(() => parseCampaignConfig({...base, skus: {A: {batches: [{units: 250, reserved: 10}]}}}), /reserved units need a paid batch/);
    for (const reserved of [-1, 250, 2.5]) {
      assert.throws(
        () => parseCampaignConfig({...base, skus: {A: {batches: [{...paid, reserved}, {units: 250}]}}}),
        /reserved must be a whole number/,
        String(reserved),
      );
    }
    assert.doesNotThrow(() => parseCampaignConfig({...base, skus: {A: {batches: [{...paid, reserved: 0}, {units: 250}]}}}));
  });
});

describe('batch-1-only orders (founder 2026-11-01)', () => {
  const MARCH = {region: 'EU' as const, units: 30, march: true};
  const ONLY = {region: 'EU' as const, units: 50};

  it('sends units of a mixed order past paid batches to the first funding batch', () => {
    assert.deepEqual(batchFill(STACK, [ONLY, MARCH]), [50, 30]);
    assert.deepEqual(batchFill(STACK, [MARCH, ONLY]), [50, 30]);
    // Without the flag the same 80 units fill paid stock, as before.
    assert.deepEqual(batchFill(STACK, [ONLY, {region: 'EU', units: 30}]), [80, 0]);
    const fill = [0, 0];
    assert.equal(allocateUnit(STACK, fill, 'EU', true).batch, 2);
    assert.deepEqual(fill, [0, 1]);
  });

  it('counts only batch-1-only units in the paid batch counter', () => {
    const state = campaignState(STACK, [ONLY, MARCH], PENDING, TIERS);
    assert.equal(state.batch, 1);
    assert.equal(state.paidLeft, 200);
    assert.equal(state.batches[0].ordered, 50);
    assert.equal(state.ordered, 80);
  });

  it('keeps the price steps and the units total on every paid unit', () => {
    for (const march of [0, 30, 90, 240]) {
      const rule = campaignState(STACK, [ONLY, {region: 'EU', units: march, march: true}], PENDING, TIERS, 100);
      const legacy = campaignState(STACK, 50 + march, PENDING, TIERS, 100);
      assert.equal(rule.ordered, legacy.ordered);
      assert.equal(rule.tierOff, legacy.tierOff, `march ${march}`);
      assert.equal(rule.tierLeft, legacy.tierLeft, `march ${march}`);
      assert.equal(rule.price, legacy.price, `march ${march}`);
    }
  });

  it('adds march units to the funding target count at once', () => {
    assert.equal(campaignState(STACK, [ONLY, MARCH], PENDING, TIERS).targetOrdered, 30);
    assert.equal(campaignState(STACK, 80, PENDING, TIERS).targetOrdered, 0);
  });

  const CONFIG = parseCampaignConfig({
    countFrom: '2026-09-21',
    endsOn: '2026-12-31', shipsBy: '2027-03-11',
    priceTiers: TIERS,
    pendingShips: 'ships about 10 weeks after its target is reached',
    skus: {
      'OPENFC-LITE-2020': {batches: STACK},
      'OPENRX-LITE': {batches: FRAME},
    },
    shipsWith: {
      'ACC-STRAP-20X220': {sku: 'OPENFC-LITE-2020', batch: 1},
      'ACC-PROP': {sku: 'OPENFC-LITE-2020', batch: 2},
      'ACC-ANT-T': {sku: 'OPENFC-LITE-2020', batch: 1, stock: 4, after: 2},
    },
  });

  it('names an order that ships with paid stock only', () => {
    const only = (lines: Array<[string | null, number]>, used = {}) =>
      shipsOnlyWithPaid(CONFIG, lines.map(([sku, quantity]) => ({sku, quantity})), used);
    assert.equal(only([['OPENFC-LITE-2020', 2], ['ACC-STRAP-20X220', 1]]), true);
    assert.equal(only([['OPENFC-LITE-2020', 2], ['OPENRX-LITE', 1]]), false);
    assert.equal(only([['OPENFC-LITE-2020', 2], ['ACC-PROP', 1]]), false);
    assert.equal(only([['OPENFC-LITE-2020', 2], ['SOMETHING-ELSE', 1]]), false);
    assert.equal(only([['OPENFC-LITE-2020', 2], [null, 1]]), false);
    // A refunded line (0 units) does not count.
    assert.equal(only([['OPENFC-LITE-2020', 2], ['OPENRX-LITE', 0]]), true);
    assert.equal(only([['ACC-ANT-T', 4]]), true);
    assert.equal(only([['ACC-ANT-T', 2]], {'ACC-ANT-T': 3}), false);
  });
});

describe('the /preorder page stack lane by region (stackPaidShips)', () => {
  const live = parseCampaignConfig(preordersWithSteps());
  it('shows the paid stack ship date to EU buyers only: UK/CH/NO, INT and US see no November lane', () => {
    assert.equal(stackPaidShips('EU', 'ships late November 2026', live.paidRegions), 'ships late November 2026');
    for (const region of ['NEAR', 'INT', 'US'] as const) {
      assert.equal(stackPaidShips(region, 'ships late November 2026', live.paidRegions), null, region);
    }
  });
  it('the preorder route reads it with the catalog region', () => {
    const src = fs.readFileSync(new URL('../routes/preorder.tsx', import.meta.url), 'utf8');
    assert.match(src, /stackPaidShips\(context\.catalog\.region, paidShips, CAMPAIGN\.paidRegions\)/);
    assert.match(src, /const international = isInternationalRegion\(context\.catalog\.region\)/);
  });
});
