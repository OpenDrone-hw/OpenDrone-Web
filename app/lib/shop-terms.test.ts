import assert from 'node:assert/strict';
import {beforeEach, describe, it} from 'node:test';
import {followShopTerms, loadShopTerms, resetShopTermsMemo} from './shop-terms.ts';
import {priceListPercent} from './trade.ts';

const env = {SHOPIFY_STORE_DOMAIN: 'example.myshopify.com', SHOPIFY_ADMIN_API_TOKEN: 'x'} as Parameters<typeof followShopTerms>[0];
const down = (async () => new Response('', {status: 500})) as unknown as typeof fetch;

type Setup = {off?: string | null; minimum?: string | null; percent?: number; status?: string; tax?: string; usedBy?: string[]; handle?: string; fixed?: number; more?: boolean};

/** Shopify with another company market beside "shops"; keeps what is written. */
function shopify({off = '40.0', minimum = '340.0', percent = priceListPercent(40), status = 'ACTIVE', tax = 'ADD_TAXES_AT_CHECKOUT', usedBy = ['shops'], handle = 'shops', fixed = 0, more = false}: Setup = {}) {
  const written: Array<{id: string; value: number}> = [];
  const market = (name: string, id: string, value: number, users: string[]) => ({
    handle: name,
    status,
    priceInclusions: {inclusiveTaxPricingStrategy: tax},
    catalogs: {pageInfo: {hasNextPage: more}, nodes: [{status, markets: {nodes: users.map((user) => ({handle: user}))}, priceList: {id, fixedPricesCount: fixed, parent: {adjustment: {type: 'PERCENTAGE_DECREASE', value}}}}]},
  });
  const fetcher = (async (_url: string, init: RequestInit) => {
    const {query, variables} = JSON.parse(String(init.body)) as {query: string; variables: {id: string; value: number}};
    if (query.includes('mutation')) {
      written.push(variables);
      return Response.json({data: {priceListUpdate: {userErrors: []}}});
    }
    const field = (value: string | null) => (value === null ? null : {value});
    return Response.json({data: {
      shop: {off: field(off), minimum: field(minimum)},
      markets: {nodes: [market('other', 'other-list', 5, ['other']), market(handle, 'shops-list', percent, usedBy)]},
    }});
  }) as unknown as typeof fetch;
  return {fetcher, written};
}

describe('shop terms', () => {
  beforeEach(() => resetShopTermsMemo());

  it('reads the discount and the smallest order typed in Shopify', async () => {
    assert.deepEqual(await loadShopTerms(env, null, shopify({off: '12.5', percent: priceListPercent(12.5)}).fetcher), {off: 12.5, minimum: 340});
  });

  it('has none while a field is empty or out of range', async () => {
    for (const wrong of [{off: null}, {off: ''}, {off: '0'}, {off: '100'}, {minimum: null}, {minimum: ''}, {minimum: '-1'}]) {
      assert.equal(await loadShopTerms(env, null, shopify(wrong).fetcher), null, JSON.stringify(wrong));
    }
  });

  it('has none while a draft order would not get the shop price', async () => {
    for (const wrong of [{status: 'DRAFT'}, {percent: 10}, {tax: 'INCLUDES_TAXES_IN_PRICE'}, {handle: 'gone'}, {fixed: 1}, {more: true}]) {
      assert.equal(await loadShopTerms(env, null, shopify(wrong).fetcher), null, JSON.stringify(wrong));
    }
  });

  it('asks Shopify again for an order, whatever is kept, and keeps that answer for the page', async () => {
    const fresh = (fetcher: typeof fetch) => loadShopTerms(env, null, fetcher, 1000, true);
    await loadShopTerms(env, null, shopify().fetcher, 0);
    assert.equal(await fresh(down), null);
    const later = {off: 30, minimum: 340};
    assert.deepEqual(await fresh(shopify({off: '30', percent: priceListPercent(30)}).fetcher), later);
    assert.deepEqual(await loadShopTerms(env, null, down, 2000), later);
  });

  it('drops both kept copies when Shopify says the terms do not hold, and keeps them when it does not answer', async () => {
    const stored = new Map<string, Response>();
    const cache = {
      match: async (key: Request) => stored.get(key.url)?.clone(),
      put: async (key: Request, value: Response) => void stored.set(key.url, value),
      delete: async (key: Request) => stored.delete(key.url),
    } as unknown as Cache;
    const load = (fetcher: typeof fetch, now: number, fresh = false) => loadShopTerms(env, cache, fetcher, now, fresh);
    for (const wrong of [{status: 'DRAFT'}, {percent: 10}]) {
      const terms = await load(shopify().fetcher, 0);
      assert.equal(await load(down, 1000, true), null);
      assert.deepEqual([await load(down, 2000), stored.size], [terms, 1]);
      assert.equal(await load(shopify(wrong).fetcher, 3000, true), null);
      assert.deepEqual([await load(down, 4000), stored.size], [null, 0], JSON.stringify(wrong));
    }
  });

  it('has none, never an old number, when Shopify does not answer after ten minutes', async () => {
    const terms = await loadShopTerms(env, null, shopify().fetcher, 0);
    assert.deepEqual(terms, {off: 40, minimum: 340});
    assert.deepEqual(await loadShopTerms(env, null, down, 599_000), terms);
    assert.equal(await loadShopTerms(env, null, down, 601_000), null);
  });
});

describe('the price list of the market "shops"', () => {
  it('is written when the discount changed, also before the market is active, and left alone when it did not', async () => {
    const changed = shopify({percent: 10, status: 'DRAFT'});
    assert.equal(await followShopTerms(env, changed.fetcher), priceListPercent(40));
    assert.deepEqual(changed.written, [{id: 'shops-list', value: priceListPercent(40)}]);
    const same = shopify();
    assert.equal(await followShopTerms(env, same.fetcher), null);
    assert.deepEqual(same.written, []);
  });

  it('is never written from an empty field, when another market uses it, with VAT inside, under another handle or with more catalogs than it read', async () => {
    for (const wrong of [{off: null}, {usedBy: ['shops', 'us']}, {tax: 'INCLUDES_TAXES_IN_PRICE'}, {handle: 'gone'}, {more: true}]) {
      const shop = shopify({percent: 10, ...wrong});
      await assert.rejects(followShopTerms(env, shop.fetcher), JSON.stringify(wrong));
      assert.deepEqual(shop.written, []);
    }
  });
});
