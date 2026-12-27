import assert from 'node:assert/strict';
import {describe, it} from 'node:test';
import {requestedLines} from './shopify-cart-input.ts';
import {beatsBuildDiscount, lineOffers} from './line-offer.ts';
import type {ShopifyCartLine} from './shopify-storefront.ts';

const steps = {a: [{from: 10, off: 10, skus: null}, {from: 15, off: 15, skus: null}, {from: 20, off: 20, skus: null}]};
const line = (id: string, quantity: number, off = 0, extra: Partial<ShopifyCartLine> = {}): ShopifyCartLine =>
  ({
    id,
    handle: 'a',
    sku: `A-${id}`,
    quantity,
    total: {amount: String(quantity * 30 * (1 - off / 100)), currencyCode: 'EUR'},
    ...(off ? {undiscounted: {amount: String(quantity * 30), currencyCode: 'EUR'}} : {}),
    ...extra,
  }) as ShopifyCartLine;
const offers = (lines: ShopifyCartLine[], max = {}) => lineOffers({lines}, steps, max);

describe('line offers', () => {
  it('says what is off now and how many more reach a near step', () => {
    assert.deepEqual(offers([line('1', 1)])['1'], {off: 0, next: null});
    assert.deepEqual(offers([line('1', 8)])['1'], {off: 0, next: {more: 2, off: 10}});
    assert.deepEqual(offers([line('1', 12, 10)])['1'], {off: 10, next: {more: 3, off: 15}});
    assert.deepEqual(offers([line('1', 40, 20)])['1'], {off: 20, next: null});
  });

  it('counts every version of a product and hints once', () => {
    const got = offers([line('1', 5), line('2', 3)]);
    assert.deepEqual(got['1'], {off: 0, next: {more: 2, off: 10}});
    assert.deepEqual(got['2'], {off: 0, next: null});
  });

  it('promises no step to a line with a code, or without the room to reach it', () => {
    assert.deepEqual(offers([line('1', 12, 10, {byCode: true})])['1'], {off: 10, next: null});
    assert.deepEqual(offers([line('1', 8)], {'1': {maxQuantity: 9}})['1'], {off: 0, next: null});
  });

  it('knows when a line has more off than the build discount gives', () => {
    assert.equal(beatsBuildDiscount([10, undefined]), false);
    assert.equal(beatsBuildDiscount([15]), true);
  });
});

describe('quantity limit', () => {
  const ask = (sku: string, qty: number) => {
    const form = new FormData();
    form.set('lines', `${sku}:${qty}`);
    return requestedLines(form);
  };
  it('takes up to 200 of one motor and 50 of anything else', () => {
    assert.equal(ask('OPENMOTOR-2306', 200)[0]!.quantity, 200);
    assert.throws(() => ask('OPENMOTOR-2306', 201));
    assert.equal(ask('OPENESC-3030', 50)[0]!.quantity, 50);
    assert.throws(() => ask('OPENESC-3030', 51));
  });
});
