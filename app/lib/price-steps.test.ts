import assert from 'node:assert/strict';
import {beforeEach, describe, it} from 'node:test';
import {loadPriceSteps, resetPriceStepsMemo, stepAt, stepPrice, stepTotal, stepsForSku, stepsFromDiscounts, type DiscountNode} from './price-steps.ts';

const node = (from: number, percentage: number, items: object, extra: object = {}): DiscountNode => ({
  discount: {
    status: 'ACTIVE',
    context: {__typename: 'DiscountBuyerSelectionAll'},
    minimumRequirement: {greaterThanOrEqualToQuantity: String(from)},
    customerGets: {value: {percentage}, items},
    ...extra,
  },
});
const product = (handle: string) => ({products: {nodes: [{handle}]}, productVariants: {nodes: []}});
const env = {SHOPIFY_STORE_DOMAIN: 'example.myshopify.com', SHOPIFY_ADMIN_API_TOKEN: 'x'};
const answer = (nodes: DiscountNode[]) => (async () => Response.json({data: {discountNodes: {nodes}}})) as unknown as typeof fetch;
const down = (async () => new Response('', {status: 500})) as unknown as typeof fetch;

describe('price steps', () => {
  beforeEach(() => resetPriceStepsMemo());

  it('lists the steps of each product, lowest quantity first', () => {
    const steps = stepsFromDiscounts([node(8, 0.2, product('a')), node(4, 0.1, product('a')), node(6, 0.125, product('b'))]);
    assert.deepEqual(steps, {
      a: [{from: 4, off: 10, skus: null}, {from: 8, off: 20, skus: null}],
      b: [{from: 6, off: 12.5, skus: null}],
    });
  });

  it('keeps the versions a step is limited to', () => {
    const items = {products: {nodes: []}, productVariants: {nodes: [{sku: 'A-1', product: {handle: 'a'}}, {sku: 'A-2', product: {handle: 'a'}}]}};
    assert.deepEqual(stepsFromDiscounts([node(4, 0.1, items)]).a, [{from: 4, off: 10, skus: ['A-1', 'A-2']}]);
  });

  it('leaves out a discount that is off, for some buyers only, without a quantity or not a percentage', () => {
    assert.deepEqual(
      stepsFromDiscounts([
        {discount: {}},
        node(4, 0.1, product('a'), {status: 'EXPIRED'}),
        node(4, 0.1, product('a'), {context: {__typename: 'DiscountCustomers'}}),
        node(4, 0.1, product('a'), {minimumRequirement: null}),
        node(4, 0, product('a')),
      ]),
      {},
    );
  });

  it('finds the step a quantity reaches, for the versions it covers', () => {
    const steps = [{from: 4, off: 10, skus: ['A-1']}, {from: 8, off: 20, skus: ['A-1']}];
    assert.equal(stepAt(stepsForSku(steps, 'A-1'), 3), null);
    assert.equal(stepAt(stepsForSku(steps, 'A-1'), 7)!.off, 10);
    assert.equal(stepAt(stepsForSku(steps, 'A-1'), 90)!.off, 20);
    assert.deepEqual(stepsForSku(steps, 'A-2'), []);
    assert.deepEqual(stepsForSku(undefined, 'A-1'), []);
  });

  it('totals parts bought together, each at its own step', () => {
    const steps = {a: [{from: 4, off: 10, skus: null}], b: [{from: 8, off: 25, skus: null}]};
    const parts = [{handle: 'a', sku: 'A', price: 39, quantity: 5}, {handle: 'b', sku: 'B', price: 59, quantity: 5}];
    assert.deepEqual(stepTotal(steps, parts), {now: 470.5, was: 490});
  });

  it('rounds each piece as the Shopify cart does', () => {
    assert.equal(stepPrice(39, 10), 35.1);
    assert.equal(stepPrice(15.9, 25), 11.93);
    assert.equal(stepPrice(40.5, 15), 34.43);
    assert.equal(stepPrice(22.5, 25), 16.88);
    assert.equal(stepPrice(48.9, 10), 44.01);
  });

  it('serves the last copy for an hour when Shopify does not answer, then none', async () => {
    const steps = await loadPriceSteps(env, null, answer([node(4, 0.1, product('a'))]), 0);
    assert.equal(steps.a!.length, 1);
    assert.deepEqual(await loadPriceSteps(env, null, down, 1_800_000), steps);
    assert.deepEqual(await loadPriceSteps(env, null, down, 3_700_000), {});
  });
});
