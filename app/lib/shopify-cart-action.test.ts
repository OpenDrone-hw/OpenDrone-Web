import assert from 'node:assert/strict';
import fs from 'node:fs';
import {describe, it} from 'node:test';
import type {Catalog} from './catalog.ts';
import {PRODUCT_CONTENT} from './product-content.ts';
import {applyCampaign, bindingDate, campaignState, parseCampaignConfig, type CampaignConfig} from './preorder-campaign.ts';
import {
  ATTRIBUTES_CHECK_MS,
  ATTRIBUTES_WAIT_MS,
  VISIT_WAIT_MS,
  handleShopifyCartAction as actualCartAction,
  handleShopifyCartLoader,
  loadSessionCart,
  mixedPromises,
  cartCountry as actualCartCountry,
  cartLineInfo,
  createCartInCountry,
  setCartCountry,
  paidBatchLeft,
  paidBatchMessage,
  lineLimitMessage,
  replanCart,
  replanCheck,
  splitPlan,
  variantLink,
  type ShopifyCartDependencies,
} from './shopify-cart-action.ts';
import type {CartLineInput, ShopifyCart, ShopifyCartLine} from './shopify-storefront.ts';
import {shippingQuote} from './shipping-rates.ts';
import {DATES} from '../../test/preorders-with-steps.ts';

const APPROVED = Object.fromEntries(['BE', 'BG', 'SE', 'NL', 'AT'].map((c) => [c, {saleApproved: true}]));
const handleShopifyCartAction: typeof actualCartAction = (request, env, deps) =>
  actualCartAction(request, env, {registrations: APPROVED, ...deps});
const cartCountry = (request: Request) => actualCartCountry(request, APPROVED);

function request(values: Record<string, string | string[]>): Request {
  const body = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) {
    for (const v of Array.isArray(value) ? value : [value]) body.append(key, v);
  }
  return new Request('https://opendrone.be/api/shopify/cart', {
    method: 'POST',
    headers: {'Content-Type': 'application/x-www-form-urlencoded', Origin: 'https://opendrone.be', 'CF-IPCountry': 'BE'},
    body,
  });
}

const VARIANT_ID = 'gid://shopify/ProductVariant/server-authoritative';
const CHECKOUT = 'https://checkout.opendrone.be/checkouts/cn/ok';

const CATALOG: Catalog = {
  schema: 1,
  generated_at: '2026-09-20T00:00:00Z',
  max_age: 0,
  currency: 'EUR',
  prices_include_vat: true,
  shop_url: 'https://store.myshopify.com',
  cart_url: 'https://store.myshopify.com/cart',
  add_url: '/api/shopify/cart',
  add_method: 'POST',
  products: [{
    handle: 'openrx', title: 'OpenRX', family: null, description: null,
    url: '/products/openrx', images: [], rating: null,
    variants: [{
      sku: 'OPENRX-LITE', title: 'Lite', model: 'Lite', options: {Model: 'Lite'},
      price: 999.99, compare_price: null, currency: 'EUR',
      availability: 'preorder', ship_promise: 'preview promise', image: null,
      url: '/products/openrx', cart_add_url: '/api/shopify/cart',
      merchandise_id: VARIANT_ID,
    }],
  }],
};

const ENABLED_ENV = {
  SHOPIFY_CHECKOUT_WRITE_ENABLED: '1',
  PUBLIC_COMING_SOON: '0',
} as const;

function line(overrides: Partial<ShopifyCartLine> = {}): ShopifyCartLine {
  return {
    id: 'gid://shopify/CartLine/1?cart=a',
    merchandiseId: VARIANT_ID,
    quantity: 1,
    title: 'OpenRX',
    variantTitle: 'Lite',
    handle: 'openrx',
    sku: 'OPENRX-LITE',
    image: null,
    selectedOptions: [],
    shipPromise: 'preview promise',
    total: {amount: '999.99', currencyCode: 'EUR'},
    ...overrides,
  };
}

function cart(lines: ShopifyCartLine[] = [], id = 'gid://shopify/Cart/a?key=secret'): ShopifyCart {
  return {
    id,
    checkoutUrl: CHECKOUT,
    totalQuantity: lines.reduce((n, l) => n + l.quantity, 0),
    subtotal: {amount: '0.00', currencyCode: 'EUR'},
    total: {amount: '0.00', currencyCode: 'EUR'},
    lines,
  };
}

const MUST_NOT: Pick<ShopifyCartDependencies, 'createCart'> = {
  createCart: async () => { throw new Error('must not create'); },
};

async function thrownResponse(promise: Promise<unknown> | (() => unknown)): Promise<Response> {
  try {
    await (typeof promise === 'function' ? promise() : promise);
  } catch (error) {
    assert.ok(error instanceof Response);
    return error;
  }
  throw new Error('expected a thrown Response');
}

describe('Shopify cart action: gates', () => {
  it('rejects non-POST methods before any backend call', async () => {
    let fetched = false;
    const response = await thrownResponse(handleShopifyCartAction(
      new Request('https://opendrone.be/api/shopify/cart', {method: 'PUT'}),
      ENABLED_ENV,
      {fetchCatalog: async () => { fetched = true; return CATALOG; }, ...MUST_NOT},
    ));
    assert.equal(response.status, 405);
    assert.equal(response.headers.get('Allow'), 'POST');
    assert.equal(fetched, false);
  });

  it('is disabled until the write gate opens', async () => {
    let fetched = false;
    const response = await thrownResponse(handleShopifyCartAction(
      request({sku: 'OPENRX-LITE', qty: '1'}), {},
      {fetchCatalog: async () => { fetched = true; return CATALOG; }, ...MUST_NOT},
    ));
    assert.equal(response.status, 404);
    assert.equal(response.headers.get('Cache-Control'), 'no-store');
    assert.equal(fetched, false);
  });

  it('keeps checkout globally closed by default before catalog access', async () => {
    let fetched = false;
    const response = await thrownResponse(handleShopifyCartAction(
      request({sku: 'OPENRX-LITE', qty: '1'}),
      {SHOPIFY_CHECKOUT_WRITE_ENABLED: '1'},
      {fetchCatalog: async () => { fetched = true; return CATALOG; }, ...MUST_NOT},
    ));
    assert.equal(response.status, 404);
    assert.equal(await response.text(), 'Checkout is closed.');
    assert.equal(fetched, false);
  });

  it('rejects a cross-origin POST before backend access', async () => {
    let fetched = false;
    const bad = request({sku: 'OPENRX-LITE', qty: '1'});
    bad.headers.set('Origin', 'https://attacker.test');
    const response = await thrownResponse(handleShopifyCartAction(
      bad, ENABLED_ENV,
      {fetchCatalog: async () => { fetched = true; return CATALOG; }, ...MUST_NOT},
    ));
    assert.equal(response.status, 403);
    assert.equal(fetched, false);
  });

  it('rejects malformed, oversized and non-form bodies before fetching the catalog', async () => {
    let fetched = false;
    const deps = {fetchCatalog: async () => { fetched = true; return CATALOG; }, ...MUST_NOT};
    assert.equal((await thrownResponse(handleShopifyCartAction(request({sku: 'OPENRX-LITE', qty: '-1'}), ENABLED_ENV, deps))).status, 400);
    const oversized = request({sku: 'OPENRX-LITE', qty: '1'});
    oversized.headers.set('Content-Length', '8193');
    assert.equal((await thrownResponse(handleShopifyCartAction(oversized, ENABLED_ENV, deps))).status, 413);
    const json = new Request('https://opendrone.be/api/shopify/cart', {
      method: 'POST',
      headers: {'Content-Type': 'application/json', Origin: 'https://opendrone.be', 'CF-IPCountry': 'BE'},
      body: '{"sku":"OPENRX-LITE"}',
    });
    assert.equal((await thrownResponse(handleShopifyCartAction(json, ENABLED_ENV, deps))).status, 400);
    assert.equal((await thrownResponse(handleShopifyCartAction(request({sku: 'OPENRX-LITE', qty: '1', mode: 'set'}), ENABLED_ENV, deps))).status, 400);
    assert.equal((await thrownResponse(handleShopifyCartAction(request({intent: 'nope'}), ENABLED_ENV, deps))).status, 400);
    assert.equal(fetched, false);
  });
});

describe('Shopify cart action: add', () => {
  it('creates a cart from request-time catalog identity, ignores a client price and shows the cart', async () => {
    let received: unknown;
    let stored = '';
    const response = await handleShopifyCartAction(
      request({sku: 'OPENRX-LITE', qty: '2', price: '0.01', merchandiseId: 'attacker'}),
      ENABLED_ENV,
      {
        fetchCatalog: async () => CATALOG,
        createCart: async (lines) => { received = lines; return cart(); },
        setCartId: (id) => { stored = id; },
      },
    );
    assert.equal(response.status, 303);
    assert.equal(response.headers.get('Location'), '/cart');
    assert.equal(stored, 'gid://shopify/Cart/a?key=secret');
    assert.deepEqual(received, [{
      merchandiseId: VARIANT_ID,
      quantity: 2,
      attributes: [{key: 'Preorder', value: 'preview promise'}],
    }]);
  });

  it('adds several products in one go to the existing session cart', async () => {
    const two: Catalog = {
      ...CATALOG,
      products: [
        CATALOG.products[0],
        {
          ...CATALOG.products[0],
          handle: 'openesc',
          variants: [{...CATALOG.products[0].variants[0], sku: 'OPENESC-2020', availability: 'in_stock', ship_promise: null, merchandise_id: 'gid://shopify/ProductVariant/esc'}],
        },
      ],
    };
    let added: unknown;
    const response = await handleShopifyCartAction(
      request({lines: 'OPENRX-LITE:1,OPENESC-2020:2'}), ENABLED_ENV, {
        fetchCatalog: async () => two,
        getCartId: () => 'cart-a',
        getCart: async () => cart([line()], 'cart-a'),
        addCartLines: async (_id, lines) => {
          added = lines;
          return cart([
            line({quantity: 2}),
            line({id: 'gid://shopify/CartLine/3', merchandiseId: 'gid://shopify/ProductVariant/esc', quantity: 2, sku: 'OPENESC-2020'}),
          ], 'cart-a');
        },
        ...MUST_NOT,
      },
    );
    assert.equal(response.headers.get('Location'), '/cart');
    assert.deepEqual(added, [
      {merchandiseId: VARIANT_ID, quantity: 1, attributes: [{key: 'Preorder', value: 'preview promise'}]},
      {merchandiseId: 'gid://shopify/ProductVariant/esc', quantity: 2},
    ]);
  });

  it('re-adds a line Shopify dropped when adds to one cart ran in parallel', async () => {
    const calls: unknown[] = [];
    let held: ShopifyCartLine[] = [];
    const response = await handleShopifyCartAction(
      request({sku: 'OPENRX-LITE', qty: '2', response: 'summary'}), ENABLED_ENV, {
        fetchCatalog: async () => CATALOG,
        getCartId: () => 'cart-a',
        getCart: async () => cart(held, 'cart-a'),
        // The first add answers success but the line is gone (the lost write).
        addCartLines: async (_id, lines) => {
          calls.push(lines);
          if (calls.length > 1) held = [line({quantity: lines[0].quantity})];
          return cart(held, 'cart-a');
        },
        ...MUST_NOT,
      },
    );
    assert.equal(response.status, 200);
    assert.equal(calls.length, 2);
    assert.equal(((await response.json()) as {totalQuantity: number}).totalQuantity, 2);
  });

  it('fails the add instead of answering 200 when a line never lands', async () => {
    let adds = 0;
    const response = await thrownResponse(handleShopifyCartAction(
      request({sku: 'OPENRX-LITE', qty: '1', response: 'summary'}), ENABLED_ENV, {
        fetchCatalog: async () => CATALOG,
        getCartId: () => 'cart-a',
        getCart: async () => cart([], 'cart-a'),
        addCartLines: async () => { adds += 1; return cart([], 'cart-a'); },
        logError: () => {},
        ...MUST_NOT,
      },
    ));
    assert.equal(response.status, 503);
    assert.equal(adds, 3);
  });

  it('writes the first-touch attribution an add carries as cart attributes, best effort', async () => {
    let written: unknown;
    const response = await handleShopifyCartAction(
      request({sku: 'OPENRX-LITE', qty: '1', attr_ref: 'alice', attr_landing: '/', attr_medium: '<bad>'}), ENABLED_ENV, {
        fetchCatalog: async () => CATALOG,
        createCart: async () => cart(),
        setAttributes: async (id, attributes) => { written = {id, attributes}; },
      },
    );
    assert.equal(response.status, 303);
    assert.deepEqual(written, {id: 'gid://shopify/Cart/a?key=secret', attributes: [{key: '_ref', value: 'alice'}, {key: '_landing', value: '/'}]});
    const logged: string[] = [];
    const failed = await handleShopifyCartAction(
      request({sku: 'OPENRX-LITE', qty: '1', attr_ref: 'alice'}), ENABLED_ENV, {
        fetchCatalog: async () => CATALOG,
        getCartId: () => 'cart-a',
        getCart: async () => cart([], 'cart-a'),
        addCartLines: async () => cart([line()], 'cart-a'),
        setAttributes: async () => { throw new Error('upstream'); },
        logError: (message) => logged.push(message),
        ...MUST_NOT,
      },
    );
    assert.equal(failed.status, 303);
    assert.match(logged.join(), /attribution not recorded/);
  });

  it('writes a direct visit as the landing marker alone and keeps a cart that already has a first touch', async () => {
    let written: unknown;
    await handleShopifyCartAction(
      request({sku: 'OPENRX-LITE', qty: '1', attr_landing: '/products/openrx-lite'}), ENABLED_ENV, {
        fetchCatalog: async () => CATALOG,
        createCart: async () => cart(),
        setAttributes: async (id, attributes) => { written = {id, attributes}; },
      },
    );
    assert.deepEqual(written, {id: 'gid://shopify/Cart/a?key=secret', attributes: [{key: '_landing', value: '/products/openrx-lite'}]});
    // A later session of the same cart does not replace the first touch.
    let calls = 0;
    await handleShopifyCartAction(
      request({sku: 'OPENRX-LITE', qty: '1', attr_landing: '/', attr_referrer: 'www.google.com'}), ENABLED_ENV, {
        fetchCatalog: async () => CATALOG,
        getCartId: () => 'cart-a',
        getCart: async () => cart([], 'cart-a'),
        addCartLines: async () => ({...cart([line()], 'cart-a'), attributes: [{key: '_utm_source', value: 'youtube'}, {key: '_landing', value: '/x'}]}),
        setAttributes: async () => { calls += 1; },
        ...MUST_NOT,
      },
    );
    assert.equal(calls, 0);
  });

  it('enforces the cumulative per-SKU quantity limit', async () => {
    const response = await thrownResponse(handleShopifyCartAction(
      request({sku: 'OPENRX-LITE', qty: '2'}), ENABLED_ENV, {
        fetchCatalog: async () => CATALOG,
        getCartId: () => 'cart-b',
        getCart: async () => cart([line({quantity: 30}), line({id: 'gid://shopify/CartLine/2', quantity: 19})], 'cart-b'),
        addCartLines: async () => { throw new Error('must not add'); },
        ...MUST_NOT,
      },
    ));
    assert.equal(response.status, 400);
    assert.equal(
      await response.text(),
      'One order holds at most 50 units of each item. Your cart already has 49, so you can add 1 more.',
    );
  });

  it('states the per-order limit when the cart already holds 50', () => {
    assert.match(lineLimitMessage(50), /already has 50\. Check out this order first/);
    assert.match(lineLimitMessage(0), /you can add 50 more/);
  });

  it('starts a new cart when the session cart has expired', async () => {
    let unset = false;
    let created = false;
    const response = await handleShopifyCartAction(
      request({sku: 'OPENRX-LITE', qty: '1'}), ENABLED_ENV, {
        fetchCatalog: async () => CATALOG,
        getCartId: () => 'expired', getCart: async () => null,
        unsetCartId: () => { unset = true; },
        addCartLines: async () => { throw new Error('must not add'); },
        createCart: async () => { created = true; return cart(); },
      },
    );
    assert.equal(response.headers.get('Location'), '/cart');
    assert.equal(unset, true);
    assert.equal(created, true);
  });

  it('refuses an unknown SKU, a lifecycle-locked product and a preorder without a ship promise', async () => {
    assert.equal((await thrownResponse(handleShopifyCartAction(
      request({sku: 'UNKNOWN-SKU', qty: '1'}), ENABLED_ENV, {fetchCatalog: async () => CATALOG, ...MUST_NOT},
    ))).status, 409);

    const locked: Catalog = {
      ...CATALOG,
      products: [{...CATALOG.products[0], handle: 'openlink', variants: [{...CATALOG.products[0].variants[0], sku: 'LOCKED-SKU'}]}],
    };
    PRODUCT_CONTENT.openlink = {status: 'development'} as (typeof PRODUCT_CONTENT)[string];
    try {
      assert.equal((await thrownResponse(handleShopifyCartAction(
        request({sku: 'LOCKED-SKU', qty: '1'}), ENABLED_ENV, {fetchCatalog: async () => locked, ...MUST_NOT},
      ))).status, 409);
    } finally {
      delete PRODUCT_CONTENT.openlink;
    }

    const noPromise: Catalog = {
      ...CATALOG,
      products: [{...CATALOG.products[0], variants: [{...CATALOG.products[0].variants[0], ship_promise: null}]}],
    };
    assert.equal((await thrownResponse(handleShopifyCartAction(
      request({sku: 'OPENRX-LITE', qty: '1'}), ENABLED_ENV, {fetchCatalog: async () => noPromise, ...MUST_NOT},
    ))).status, 409);
  });

  it('turns an upstream failure into a safe 503', async () => {
    const response = await thrownResponse(handleShopifyCartAction(
      request({sku: 'OPENRX-LITE', qty: '1'}), ENABLED_ENV,
      {fetchCatalog: async () => { throw new Error('upstream secret detail'); }, ...MUST_NOT},
    ));
    assert.equal(response.status, 503);
    assert.equal(await response.text(), 'Checkout temporarily unavailable.');
    assert.equal(response.headers.get('Retry-After'), '60');
  });
});

describe('Shopify cart action: background add', () => {
  it('returns the cart summary instead of the /cart redirect when asked', async () => {
    const response = await handleShopifyCartAction(
      request({sku: 'OPENRX-LITE', qty: '1', response: 'summary'}), ENABLED_ENV, {
        fetchCatalog: async () => CATALOG,
        createCart: async () => cart([line()]),
      },
    );
    assert.equal(response.status, 200);
    const body = (await response.json()) as {totalQuantity: number; lines: Array<{sku: string; shipPromise: string}>};
    assert.equal(body.totalQuantity, 1);
    assert.deepEqual([body.lines[0].sku, body.lines[0].shipPromise], ['OPENRX-LITE', 'preview promise']);
    // The drawer shows the line total and the cart subtotal.
    const priced = body as unknown as {subtotal: {amount: string}; lines: Array<{total: {amount: string}}>};
    assert.equal(priced.subtotal.amount, '0.00');
    assert.equal(priced.lines[0].total.amount, '999.99');
  });
});

describe('Shopify cart action: update, remove, checkout', () => {
  it('sets one line quantity and removes lines, then shows the cart', async () => {
    let updated: unknown;
    let removed: unknown;
    const deps: ShopifyCartDependencies = {
      fetchCatalog: async () => CATALOG,
      getCartId: () => 'cart-a',
      getCart: async () => cart([line()], 'cart-a'),
      updateCartLines: async (_id, lines) => { updated = lines; return cart(); },
      removeCartLines: async (_id, ids) => { removed = ids; return cart(); },
      ...MUST_NOT,
    };
    const up = await handleShopifyCartAction(request({intent: 'update', lineId: 'gid://shopify/CartLine/1?cart=a', quantity: '3'}), ENABLED_ENV, deps);
    assert.equal(up.headers.get('Location'), '/cart');
    assert.deepEqual(updated, [{id: 'gid://shopify/CartLine/1?cart=a', quantity: 3}]);
    await handleShopifyCartAction(request({intent: 'remove', lineId: 'gid://shopify/CartLine/1?cart=a'}), ENABLED_ENV, deps);
    assert.deepEqual(removed, ['gid://shopify/CartLine/1?cart=a']);
  });

  it('rejects a forged line id, a bad quantity and a missing cart', async () => {
    const deps: ShopifyCartDependencies = {fetchCatalog: async () => CATALOG, getCartId: () => 'cart-a', ...MUST_NOT};
    assert.equal((await thrownResponse(handleShopifyCartAction(request({intent: 'remove', lineId: 'https://attacker.test'}), ENABLED_ENV, deps))).status, 400);
    assert.equal((await thrownResponse(handleShopifyCartAction(request({intent: 'update', lineId: 'gid://shopify/CartLine/1', quantity: '0'}), ENABLED_ENV, deps))).status, 400);
    assert.equal((await thrownResponse(handleShopifyCartAction(request({intent: 'update', lineId: 'gid://shopify/CartLine/1', quantity: '1'}), ENABLED_ENV, {...deps, getCartId: () => undefined}))).status, 409);
  });

  it('refuses more of one item than its own limit: 50, and 200 for a motor', async () => {
    const update = (sku: string, quantity: string) => {
      const held = cart([{...line(), sku}], 'cart-a');
      return handleShopifyCartAction(request({intent: 'update', lineId: held.lines[0].id, quantity}), ENABLED_ENV, {
        fetchCatalog: async () => CATALOG,
        getCartId: () => 'cart-a',
        getCart: async () => held,
        ...MUST_NOT,
        updateCartLines: async () => held,
      });
    };
    assert.equal((await thrownResponse(update('OPENESC-3030', '51'))).status, 400);
    assert.equal((await thrownResponse(update('OPENMOTOR-2306', '201'))).status, 400);
    assert.equal((await update('OPENMOTOR-2306', '200')).status, 303);
  });

  it('hands a current cart straight to Shopify checkout', async () => {
    const response = await handleShopifyCartAction(request({intent: 'checkout'}), ENABLED_ENV, {
      fetchCatalog: async () => CATALOG,
      getCartId: () => 'cart-a',
      getCart: async () => cart([line()], 'cart-a'),
      updateCartLines: async () => { throw new Error('must not update'); },
      ...MUST_NOT,
    });
    assert.equal(response.status, 303);
    assert.equal(response.headers.get('Location'), CHECKOUT);
  });

  it('tags an untagged cart at checkout, merged with what the cart holds by then', async () => {
    let reads = 0;
    let written: unknown;
    const deps: ShopifyCartDependencies = {
      fetchCatalog: async () => CATALOG,
      getCartId: () => 'cart-a',
      // Another tab wrote an attribute between the checkout's first read and the write.
      getCart: async () => ({...cart([line()], 'cart-a'), attributes: reads++ ? [{key: 'note', value: 'x'}] : []}),
      setAttributes: async (_id, attributes) => { written = attributes; },
      ...MUST_NOT,
    };
    const response = await handleShopifyCartAction(request({intent: 'checkout', attr_landing: '/', attr_ref: 'alice'}), ENABLED_ENV, deps);
    assert.equal(response.headers.get('Location'), CHECKOUT);
    assert.deepEqual(written, [{key: 'note', value: 'x'}, {key: '_ref', value: 'alice'}, {key: '_landing', value: '/'}]);
    // Tagged in the meantime: the other tab's first touch stays.
    reads = 0;
    written = undefined;
    await handleShopifyCartAction(request({intent: 'checkout', attr_landing: '/'}), ENABLED_ENV, {
      ...deps,
      getCart: async () => ({...cart([line()], 'cart-a'), attributes: reads++ ? [{key: '_landing', value: '/x'}] : []}),
    });
    assert.equal(written, undefined);
  });

  it('costs a tagged cart no Shopify call and never holds up checkout', async () => {
    let reads = 0;
    const tagged = {...cart([line()], 'cart-a'), attributes: [{key: '_landing', value: '/'}]};
    const deps: ShopifyCartDependencies = {
      fetchCatalog: async () => CATALOG,
      getCartId: () => 'cart-a',
      getCart: async () => { reads++; return tagged; },
      setAttributes: async () => { throw new Error('must not write'); },
      ...MUST_NOT,
    };
    await handleShopifyCartAction(request({intent: 'checkout', attr_landing: '/'}), ENABLED_ENV, deps);
    assert.equal(reads, 1);
    for (const setAttributes of [async () => { throw new Error('upstream'); }, () => new Promise<void>(() => {})]) {
      const logged: string[] = [];
      const started = Date.now();
      const response = await handleShopifyCartAction(request({intent: 'checkout', attr_landing: '/'}), ENABLED_ENV, {
        ...deps,
        getCart: async () => cart([line()], 'cart-a'),
        setAttributes,
        logError: (message) => logged.push(message),
      });
      assert.equal(response.headers.get('Location'), CHECKOUT);
      assert.match(logged.join(), /attribution not recorded/);
      assert.ok(Date.now() - started < ATTRIBUTES_WAIT_MS + 500);
    }
  });

  describe('the visit of the own statistics', () => {
    type Attributes = Array<{key: string; value: string}>;
    const VISIT = (letter: string) => letter.repeat(22);
    /** A Shopify cart that replaces its whole attribute list on a write, as the real one does. */
    function shop(attributes: Attributes = [], on = true) {
      const state = {attributes, writes: 0, starts: [] as unknown[]};
      const held = () => ({...cart([line()], 'cart-a'), attributes: state.attributes, subtotal: {amount: '24.99', currencyCode: 'EUR'}});
      const deps: ShopifyCartDependencies = {
        fetchCatalog: async () => CATALOG,
        getCartId: () => 'cart-a',
        getCart: async () => held(),
        addCartLines: async () => ({...held(), lines: [line({quantity: 2})]}),
        setAttributes: async (_id, next) => { state.writes++; state.attributes = next; },
        ...(on ? {visits: {checkoutStart: (start) => state.starts.push(start)}} : {}),
        ...MUST_NOT,
      };
      return {state, deps, run: (values: Record<string, string>) => handleShopifyCartAction(request(values), ENABLED_ENV, deps)};
    }
    const add = {sku: 'OPENRX-LITE', qty: '1', response: 'summary'};

    it('joins the first touch in one write, then costs no write until checkout', async () => {
      const {state, run} = shop();
      await run({...add, attr_landing: '/', attr_visit: VISIT('a')});
      assert.deepEqual(state.attributes, [{key: '_landing', value: '/'}, {key: '_visit', value: VISIT('a')}]);
      await run({...add, attr_landing: '/x', attr_visit: VISIT('b')});
      assert.equal(state.writes, 1);
      await run({intent: 'checkout', attr_landing: '/x', attr_visit: VISIT('b')});
      assert.deepEqual(state.attributes, [{key: '_landing', value: '/'}, {key: '_visit', value: VISIT('a')}, {key: '_visit_checkout', value: VISIT('b')}]);
      await run({intent: 'checkout', attr_visit: VISIT('b')});
      assert.equal(state.writes, 2);
      await run({intent: 'checkout', attr_visit: VISIT('c')});
      assert.deepEqual(state.attributes.map((x) => x.value), ['/', VISIT('a'), VISIT('c')]);
      assert.deepEqual(state.starts[0], {visit: VISIT('b'), entry: 'cart', product: 'openrx', value: {amount: '24.99', currencyCode: 'EUR'}});
      assert.equal(state.starts.length, 3);
    });

    it('reaches a cart that already had its first touch, and keeps everything else on it', async () => {
      const before = [{key: '_ref', value: 'alice'}, {key: '_landing', value: '/p'}, {key: 'gift', value: 'yes'}];
      const {state, run} = shop(before);
      await run({...add, attr_landing: '/', attr_visit: VISIT('a')});
      assert.deepEqual(state.attributes, [...before, {key: '_visit', value: VISIT('a')}]);
    });

    it('repairs what two overlapping tabs wrote over each other', async () => {
      const {state, deps} = shop([{key: '_ref', value: 'alice'}, {key: '_landing', value: '/'}]);
      const work: Promise<unknown>[] = [];
      const defer = (p: Promise<unknown>) => void work.push(p);
      let overlap: Promise<unknown> = Promise.resolve();
      let first = true;
      const response = await handleShopifyCartAction(request({intent: 'checkout', attr_visit: VISIT('b')}), ENABLED_ENV, {
        ...deps,
        defer,
        getCart: async (id) => {
          const read = await deps.getCart!(id);
          if (first) {
            first = false;
            overlap = handleShopifyCartAction(request({...add, attr_landing: '/x', attr_visit: VISIT('a')}), ENABLED_ENV, {...deps, defer});
          }
          await overlap;
          return read;
        },
      });
      assert.equal(response.headers.get('Location'), CHECKOUT);
      assert.ok(!state.attributes.some(({key}) => key === '_visit'), 'the checkout wrote from its older read');
      await Promise.all(work);
      assert.deepEqual(state.attributes.map((x) => x.key).sort(), ['_landing', '_ref', '_visit', '_visit_checkout']);
      assert.equal(state.writes, 3);
      assert.ok(ATTRIBUTES_CHECK_MS >= 1000);
    });

    it('costs a tagged cart one write at checkout, no read, and at most 400 ms', async () => {
      for (const ms of [100, 300, 3000]) {
        const {state, deps} = shop([{key: '_landing', value: '/'}, {key: '_visit', value: VISIT('a')}]);
        let reads = 0;
        const work: Promise<unknown>[] = [];
        const started = Date.now();
        const response = await handleShopifyCartAction(request({intent: 'checkout', attr_visit: VISIT('b')}), ENABLED_ENV, {
          ...deps,
          getCart: async (id) => { reads++; return deps.getCart!(id); },
          setAttributes: (id, next) => new Promise((resolve) => { setTimeout(() => resolve(deps.setAttributes!(id, next)), ms); }),
          defer: (p) => void work.push(p),
          logError: () => {},
        });
        const waited = Date.now() - started;
        assert.equal(response.headers.get('Location'), CHECKOUT);
        assert.equal(reads, 1, 'the checkout reads the cart once');
        assert.ok(waited < Math.min(ms, VISIT_WAIT_MS) + 60, `${ms} ms write: waited ${waited} ms`);
        await Promise.all(work);
        assert.equal(state.attributes.at(-1)?.value, VISIT('b'), 'the write finished after the answer');
      }
    });

    it('writes nothing while off, and nothing from a forged value', async () => {
      const off = shop([], false);
      await off.run({...add, attr_visit: VISIT('a')});
      await off.run({intent: 'checkout', attr_visit: VISIT('a')});
      assert.deepEqual([off.state.writes, off.state.starts], [0, []]);
      const forged = shop();
      for (const value of ['short', `${VISIT('a')}x`, '<script>aaaaaaaaaaaaaa>', '']) await forged.run({intent: 'checkout', attr_visit: value});
      assert.deepEqual([forged.state.writes, forged.state.starts], [0, []]);
    });

    it('counts a checkout only when the buyer leaves for Shopify', async () => {
      const {state, deps} = shop([{key: '_landing', value: '/'}]);
      const moved = await handleShopifyCartAction(request({intent: 'checkout', attr_visit: VISIT('a')}), ENABLED_ENV, {
        ...deps,
        getCart: async () => cart([line({shipPromise: 'an old promise'})], 'cart-a'),
        updateCartLines: async () => cart([line()], 'cart-a'),
      });
      assert.equal(moved.headers.get('Location'), '/cart?check=ship-date');
      assert.deepEqual([state.starts, state.writes], [[], 0]);
    });
  });

  it('never holds up an add for a slow attribute write, on a new and on an existing cart', async () => {
    for (const existing of [false, true]) {
      let finished = false;
      const started = Date.now();
      const response = await handleShopifyCartAction(
        request({sku: 'OPENRX-LITE', qty: '1', response: 'summary', attr_landing: '/'}), ENABLED_ENV, {
          fetchCatalog: async () => CATALOG,
          createCart: async () => cart([line()]),
          ...(existing ? {getCartId: () => 'cart-a', getCart: async () => cart([], 'cart-a'), addCartLines: async () => cart([line()], 'cart-a')} : {}),
          setAttributes: () => new Promise<void>((resolve) => { setTimeout(() => { finished = true; resolve(); }, 2000); }),
          logError: () => {},
        },
      );
      assert.equal(response.status, 200);
      const waited = Date.now() - started;
      assert.ok(waited >= ATTRIBUTES_WAIT_MS - 50 && waited < 1900, `waited ${waited} ms`);
      assert.equal(finished, false);
      await new Promise((resolve) => { setTimeout(resolve, 700); });
      assert.equal(finished, true, 'the write goes on');
    }
  });

  it('tags the second cart of a session and an add after a failed write', async () => {
    const written: unknown[] = [];
    const deps: ShopifyCartDependencies = {
      fetchCatalog: async () => CATALOG,
      createCart: async () => cart([line()]),
      setAttributes: async (_id, attributes) => {
        written.push(attributes);
        if (written.length === 1) throw new Error('upstream');
      },
      logError: () => {},
    };
    const add = () => request({sku: 'OPENRX-LITE', qty: '1', attr_landing: '/'});
    await handleShopifyCartAction(add(), ENABLED_ENV, deps);
    await handleShopifyCartAction(add(), ENABLED_ENV, {
      ...deps, getCartId: () => 'cart-a', getCart: async () => cart([], 'cart-a'), addCartLines: async () => cart([line()], 'cart-a'),
    });
    assert.deepEqual(written, [[{key: '_landing', value: '/'}], [{key: '_landing', value: '/'}]]);
  });

  it('refreshes a preorder line whose ship promise moved, then shows the cart before payment', async () => {
    let updated: unknown;
    const response = await handleShopifyCartAction(request({intent: 'checkout'}), ENABLED_ENV, {
      fetchCatalog: async () => CATALOG,
      getCartId: () => 'cart-a',
      getCart: async () => cart([line({shipPromise: 'ships early November 2026', quantity: 2})], 'cart-a'),
      updateCartLines: async (_id, lines) => { updated = lines; return {...cart([], 'cart-a'), checkoutUrl: `${CHECKOUT}?v=2`}; },
      ...MUST_NOT,
    });
    assert.equal(response.headers.get('Location'), '/cart?check=ship-date');
    assert.deepEqual(updated, [{
      id: 'gid://shopify/CartLine/1?cart=a',
      quantity: 2,
      attributes: [{key: 'Preorder', value: 'preview promise'}],
    }]);
  });

  it('returns the cart summary for a background quantity change', async () => {
    const response = await handleShopifyCartAction(
      request({intent: 'update', lineId: 'gid://shopify/CartLine/1?cart=a', quantity: '2', response: 'summary'}),
      ENABLED_ENV,
      {
        fetchCatalog: async () => CATALOG,
        getCartId: () => 'cart-a',
        getCart: async () => cart([line()], 'cart-a'),
        updateCartLines: async () => cart([line({quantity: 2})], 'cart-a'),
        ...MUST_NOT,
      },
    );
    assert.equal(response.status, 200);
    const body = (await response.json()) as {totalQuantity: number};
    assert.equal(body.totalQuantity, 2);
  });

  it('blocks checkout when a line is no longer sold', async () => {
    const closed: Catalog = {
      ...CATALOG,
      products: [{...CATALOG.products[0], variants: [{...CATALOG.products[0].variants[0], availability: 'sold_out'}]}],
    };
    const response = await thrownResponse(handleShopifyCartAction(request({intent: 'checkout'}), ENABLED_ENV, {
      fetchCatalog: async () => closed,
      getCartId: () => 'cart-a',
      getCart: async () => cart([line()], 'cart-a'),
      ...MUST_NOT,
    }));
    assert.equal(response.status, 409);
  });
});

const PAID_ID = 'gid://shopify/ProductVariant/fc';
const PAID_PROMISE = 'ships early November 2026';
const BATCHES = [{units: 250, paid: true, ships: PAID_PROMISE}, {units: 250}];
const PENDING =
  'ships about 10 weeks after its target is reached: by 11 March 2027 if the target is reached by 31 December 2026, otherwise you choose a refund or to wait';

/** A catalog selling OPENFC-LITE-2020 from its paid batch after `ordered` paid units. */
function paidCatalog(ordered: number): Catalog {
  const campaign = campaignState(BATCHES, ordered, PENDING, [{upTo: 100, off: 0.2}, {upTo: 250, off: 0.1}], 29);
  return {
    ...CATALOG,
    products: [
      ...CATALOG.products,
      {
        handle: 'openfc-lite', title: 'OpenFC Lite', family: null, description: null,
        url: '/products/openfc-lite', images: [], rating: null,
        variants: [{
          sku: 'OPENFC-LITE-2020', title: '20×20', model: '20×20', options: {Model: '20×20'},
          price: campaign.price ?? 29, compare_price: 29, currency: 'EUR',
          availability: 'preorder', ship_promise: campaign.shipPromise, image: null,
          url: '/products/openfc-lite', cart_add_url: '/api/shopify/cart',
          merchandise_id: PAID_ID, campaign,
        }],
      },
    ],
  };
}

function fcLine(overrides: Partial<ShopifyCartLine> = {}): ShopifyCartLine {
  return line({
    id: 'gid://shopify/CartLine/fc?cart=a', merchandiseId: PAID_ID, handle: 'openfc-lite',
    sku: 'OPENFC-LITE-2020', title: 'OpenFC Lite', variantTitle: '20×20', shipPromise: PAID_PROMISE, euStock: true,
    ...overrides,
  });
}

describe('Shopify cart action: paid batch limit', () => {
  it('knows the units left in the paid batch, and nothing for a funding target', () => {
    assert.equal(paidBatchLeft(paidCatalog(240).products[1].variants[0]), 10);
    assert.equal(paidBatchLeft(paidCatalog(250).products[1].variants[0]), null);
    assert.equal(paidBatchLeft(CATALOG.products[0].variants[0]), null);
    assert.match(paidBatchMessage(10, PAID_PROMISE), /Only 10 units are left in the paid batch \(ships early November 2026\)/);
    assert.match(paidBatchMessage(1, null), /^Only 1 unit is left in the paid batch\. /);
    assert.match(paidBatchMessage(10, null, 4), /Your cart already has 4\.$/);
  });

  it('refuses an add past the units left, counting the cart and the add together', async () => {
    const response = await thrownResponse(handleShopifyCartAction(
      request({lines: 'OPENFC-LITE-2020:4,OPENFC-LITE-2020:3'}), ENABLED_ENV, {
        fetchCatalog: async () => paidCatalog(240),
        getCartId: () => 'cart-a',
        getCart: async () => cart([fcLine({quantity: 4})], 'cart-a'),
        addCartLines: async () => { throw new Error('must not add'); },
        ...MUST_NOT,
      },
    ));
    assert.equal(response.status, 409);
    assert.match(await response.text(), /Only 10 units are left in the paid batch/);
  });

  it('refuses a new cart past the units left and accepts one within them', async () => {
    const over = await thrownResponse(handleShopifyCartAction(
      request({sku: 'OPENFC-LITE-2020', qty: '11'}), ENABLED_ENV,
      {fetchCatalog: async () => paidCatalog(240), createCart: async () => { throw new Error('must not create'); }},
    ));
    assert.equal(over.status, 409);
    let created: unknown;
    await handleShopifyCartAction(
      request({sku: 'OPENFC-LITE-2020', qty: '10'}), ENABLED_ENV,
      {fetchCatalog: async () => paidCatalog(240), createCart: async (lines) => { created = lines; return cart(); }},
    );
    assert.deepEqual(created, [{merchandiseId: PAID_ID, quantity: 10, attributes: [{key: 'Shipping', value: 'In stock in Belgium.'}, {key: '_ship_promise', value: PAID_PROMISE}, {key: '_batch', value: 'OPENFC-LITE-2020:1'}]}]);
  });

  it('writes the batch promise, not the EU stock line, for a visitor with no known country (same source as the page geo)', async () => {
    const add = async (headers: Record<string, string>) => {
      let created: unknown;
      const body = new URLSearchParams({sku: 'OPENFC-LITE-2020', qty: '1'});
      await handleShopifyCartAction(
        new Request('https://opendrone.be/api/shopify/cart', {method: 'POST', headers: {'Content-Type': 'application/x-www-form-urlencoded', Origin: 'https://opendrone.be', ...headers}, body}),
        ENABLED_ENV,
        {fetchCatalog: async () => paidCatalog(0), createCart: async (lines) => { created = lines; return cart(); }},
      );
      return (created as CartLineInput[])[0].attributes;
    };
    // Accept-Language alone: the cart quotes the EU, the page shows the batch promise.
    assert.deepEqual(await add({'Accept-Language': 'nl-BE'}), [{key: 'Preorder', value: PAID_PROMISE}, {key: '_batch', value: 'OPENFC-LITE-2020:1'}]);
    assert.equal((await add({'CF-IPCountry': 'BE'}))?.[0].key, 'Shipping');
    assert.equal((await add({Cookie: 'od_ship_country=BE', 'Accept-Language': 'en-US'}))?.[0].key, 'Shipping');
  });

  it('refuses a quantity update past the units left, but never blocks lowering it', async () => {
    const deps: ShopifyCartDependencies = {
      fetchCatalog: async () => paidCatalog(245),
      getCartId: () => 'cart-a',
      getCart: async () => cart([fcLine({quantity: 8})], 'cart-a'),
      updateCartLines: async () => cart([fcLine()], 'cart-a'),
      ...MUST_NOT,
    };
    const up = await thrownResponse(handleShopifyCartAction(
      request({intent: 'update', lineId: 'gid://shopify/CartLine/fc?cart=a', quantity: '9', response: 'summary'}), ENABLED_ENV, deps,
    ));
    assert.equal(up.status, 409);
    assert.match(await up.text(), /Only 5 units/);
    const down = await handleShopifyCartAction(
      request({intent: 'update', lineId: 'gid://shopify/CartLine/fc?cart=a', quantity: '7', response: 'summary'}),
      ENABLED_ENV,
      {...deps, fetchCatalog: async () => { throw new Error('must not read the catalog to lower a quantity'); }},
    );
    assert.equal(down.status, 200);
  });

  it('sends checkout back to the cart when a line is over the units left', async () => {
    const response = await handleShopifyCartAction(request({intent: 'checkout'}), ENABLED_ENV, {
      fetchCatalog: async () => paidCatalog(245),
      getCartId: () => 'cart-a',
      getCart: async () => cart([fcLine({quantity: 4}), fcLine({id: 'gid://shopify/CartLine/fc2', quantity: 2})], 'cart-a'),
      updateCartLines: async () => { throw new Error('must not update'); },
      ...MUST_NOT,
    });
    assert.equal(response.headers.get('Location'), '/cart?check=paid-batch');
  });

  it('hands a cart within the paid batch to checkout', async () => {
    const response = await handleShopifyCartAction(request({intent: 'checkout'}), ENABLED_ENV, {
      fetchCatalog: async () => paidCatalog(245),
      getCartId: () => 'cart-a',
      getCart: async () => cart([fcLine({quantity: 5})], 'cart-a'),
      ...MUST_NOT,
    });
    assert.equal(response.headers.get('Location'), CHECKOUT);
  });
});

describe('Shopify cart action: mixed ship dates', () => {
  const FC_ID = 'gid://shopify/ProductVariant/fc-mixed';
  const mixedCatalog: Catalog = {
    ...CATALOG,
    products: [
      ...CATALOG.products,
      {
        ...CATALOG.products[0],
        handle: 'openfc', title: 'OpenFC', url: '/products/openfc',
        variants: [{
          ...CATALOG.products[0].variants[0],
          sku: 'OPENFC', title: 'Default Title', model: null, options: {},
          ship_promise: 'ships early November 2026', url: '/products/openfc', merchandise_id: FC_ID,
        }],
      },
    ],
  };
  const mixedCart = cart([
    line(),
    line({id: 'gid://shopify/CartLine/2?cart=a', merchandiseId: FC_ID, sku: 'OPENFC', title: 'OpenFC', handle: 'openfc', shipPromise: 'ships early November 2026'}),
  ], 'cart-a');
  const deps: ShopifyCartDependencies = {
    fetchCatalog: async () => mixedCatalog,
    getCartId: () => 'cart-a',
    getCart: async () => mixedCart,
    updateCartLines: async () => { throw new Error('must not update'); },
    ...MUST_NOT,
  };

  it('sends a checkout with lines on different dates to the cart notice first', async () => {
    const response = await handleShopifyCartAction(request({intent: 'checkout'}), ENABLED_ENV, deps);
    assert.equal(response.headers.get('Location'), '/cart?check=mixed-dates');
  });

  it('hands the same cart to checkout once the cart page has shown the notice', async () => {
    const response = await handleShopifyCartAction(request({intent: 'checkout', datesSeen: '1'}), ENABLED_ENV, deps);
    assert.equal(response.headers.get('Location'), CHECKOUT);
  });
});

describe('Shopify cart action: stale lines', () => {
  const deps: ShopifyCartDependencies = {
    fetchCatalog: async () => CATALOG,
    getCartId: () => 'cart-a',
    getCart: async () => cart([line()], 'cart-a'),
    updateCartLines: async () => { throw new Error('must not update'); },
    removeCartLines: async () => { throw new Error('must not remove'); },
    ...MUST_NOT,
  };
  const gone = 'gid://shopify/CartLine/gone';

  it('treats removing a line that is already gone as a no-op', async () => {
    const summary = await handleShopifyCartAction(request({intent: 'remove', lineId: gone, response: 'summary'}), ENABLED_ENV, deps);
    assert.equal(summary.status, 200);
    assert.equal(((await summary.json()) as {totalQuantity: number}).totalQuantity, 1);
    const plain = await handleShopifyCartAction(request({intent: 'remove', lineId: gone}), ENABLED_ENV, deps);
    assert.equal(plain.headers.get('Location'), '/cart');
  });

  it('answers 409, not 503, for an update to a line that is gone', async () => {
    const response = await thrownResponse(handleShopifyCartAction(
      request({intent: 'update', lineId: gone, quantity: '2', response: 'summary'}), ENABLED_ENV, deps,
    ));
    assert.equal(response.status, 409);
    assert.equal(await response.text(), 'This item is no longer in your cart.');
    const plain = await handleShopifyCartAction(request({intent: 'update', lineId: gone, quantity: '2'}), ENABLED_ENV, deps);
    assert.equal(plain.headers.get('Location'), '/cart');
  });

  it('removes only the lines still in the cart', async () => {
    let removed: unknown;
    await handleShopifyCartAction(
      request({intent: 'remove', lineId: [gone, 'gid://shopify/CartLine/1?cart=a']}), ENABLED_ENV,
      {...deps, removeCartLines: async (_id, ids) => { removed = ids; return cart(); }},
    );
    assert.deepEqual(removed, ['gid://shopify/CartLine/1?cart=a']);
  });

  it('forgets an expired session cart instead of failing', async () => {
    let unset = false;
    const response = await handleShopifyCartAction(
      request({intent: 'remove', lineId: gone, response: 'summary'}), ENABLED_ENV,
      {...deps, getCart: async () => null, unsetCartId: () => { unset = true; }},
    );
    assert.equal(response.status, 200);
    assert.equal(unset, true);
    assert.equal((await thrownResponse(handleShopifyCartAction(
      request({intent: 'update', lineId: gone, quantity: '2'}), ENABLED_ENV,
      {...deps, getCart: async () => null},
    ))).status, 409);
  });
});

describe('cart line info and split plan', () => {
  /** The paid FC catalog plus RX (target 250) and a motor (target 1000), both funding targets. */
  function mixedCatalog(): Catalog {
    const base = paidCatalog(240);
    const funding = (sku: string, id: string, batches: Array<{units: number}>, ordered: number) => {
      const campaign = campaignState(batches, ordered, PENDING, [], 20);
      return {
        ...CATALOG.products[0],
        handle: sku.toLowerCase(),
        variants: [{...CATALOG.products[0].variants[0], sku, merchandise_id: id, ship_promise: campaign.shipPromise, campaign}],
      };
    };
    return {
      ...base,
      products: [
        base.products[1],
        funding('OPENRX-LITE', 'gid://shopify/ProductVariant/rx', [{units: 250}, {units: 1000}], 200),
        funding('OPENMOTOR-2306', 'gid://shopify/ProductVariant/motor', [{units: 1000}, {units: 4000}], 12),
      ],
    };
  }
  const rxLine = line({id: 'gid://shopify/CartLine/rx', merchandiseId: 'gid://shopify/ProductVariant/rx', sku: 'OPENRX-LITE', shipPromise: PENDING});
  const motorLine = line({id: 'gid://shopify/CartLine/motor', merchandiseId: 'gid://shopify/ProductVariant/motor', sku: 'OPENMOTOR-2306', shipPromise: PENDING, quantity: 4});

  it('groups two funding targets apart even with the same promise text, and offers no split', () => {
    const c = cart([rxLine, motorLine]);
    const info = cartLineInfo(c, mixedCatalog());
    assert.equal(info[rxLine.id].group, 'target:OPENRX-LITE:1');
    assert.equal(info[motorLine.id].group, 'target:OPENMOTOR-2306:1');
    assert.deepEqual(info[motorLine.id].target, {units: 1000, ordered: 12});
    // Neither has a date: a second order ships nothing sooner, so no split.
    assert.equal(splitPlan(c, info), null);
  });

  it('keeps the paid stack and moves the funding targets to a second order', () => {
    const c = cart([fcLine({quantity: 3}), fcLine({id: 'gid://shopify/CartLine/fc2', quantity: 2}), rxLine, motorLine]);
    const info = cartLineInfo(c, mixedCatalog());
    assert.equal(info['gid://shopify/CartLine/fc?cart=a'].group, `date:${PAID_PROMISE}`);
    assert.equal(info['gid://shopify/CartLine/fc?cart=a'].maxQuantity, 8);
    assert.equal(info['gid://shopify/CartLine/fc2'].maxQuantity, 7);
    assert.equal(info[rxLine.id].maxQuantity, null);
    // Read from the text alone in a confirmed shop: no condition (terms 2.9).
    assert.equal(info[rxLine.id].shipLabel, 'Ships by 11 Mar 2027');
    assert.equal(info['gid://shopify/CartLine/fc2'].shipLabel?.startsWith('Ships '), true);
    assert.deepEqual(splitPlan(c, info), {
      keep: ['gid://shopify/CartLine/fc?cart=a', 'gid://shopify/CartLine/fc2'],
      later: [rxLine.id, motorLine.id],
    });
  });

  it('offers no split when everything ships together, or without a catalog', () => {
    const one = cart([fcLine(), rxLine]);
    assert.equal(splitPlan(cart([rxLine]), cartLineInfo(cart([rxLine]), mixedCatalog())), null);
    const info = cartLineInfo(cart([rxLine, motorLine]), null);
    assert.equal(info[rxLine.id].group, info[motorLine.id].group);
    assert.equal(splitPlan(cart([rxLine, motorLine]), info), null);
    // Without the catalog a funding line cannot be told from a date: warn, but offer no split.
    assert.equal(splitPlan(one, cartLineInfo(one, null)), null);
  });
});

describe('variant link', () => {
  it('keeps the selected options and drops the default title', () => {
    assert.equal(
      variantLink('openfc-lite', [{name: 'Model', value: '30×30'}]),
      '/products/openfc-lite?Model=30%C3%9730',
    );
    assert.equal(variantLink('openrx', [{name: 'Title', value: 'Default Title'}]), '/products/openrx');
    assert.equal(variantLink('openmotor'), '/products/openmotor');
  });
});

describe('cart page and legacy cart link', () => {
  it('stay closed while checkout is closed, even with a session cart', async () => {
    let fetched = false;
    const getCart = async () => { fetched = true; return cart([line()]); };
    assert.equal((await thrownResponse(handleShopifyCartLoader(new Request('https://opendrone.be/api/shopify/cart'), {}))).status, 410);
    assert.equal((await thrownResponse(loadSessionCart({SHOPIFY_CHECKOUT_WRITE_ENABLED: '1'}, {getCartId: () => 'cart-a', getCart}))).status, 410);
    assert.equal(fetched, false);
  });

  it('send the legacy link to /cart and load the session cart once open', async () => {
    assert.equal((await handleShopifyCartLoader(new Request('https://opendrone.be/api/shopify/cart'), ENABLED_ENV)).headers.get('Location'), '/cart');
    const summary = await handleShopifyCartLoader(
      new Request('https://opendrone.be/api/shopify/cart?summary=1'), ENABLED_ENV,
      {getCartId: () => 'cart-a', getCart: async () => cart([line({quantity: 2})], 'cart-a')},
    );
    const body = (await summary.json()) as {totalQuantity: number; lines: unknown[]};
    assert.equal(body.totalQuantity, 2);
    assert.equal(JSON.stringify(body).includes('checkout'), false);
    const loaded = await loadSessionCart(ENABLED_ENV, {getCartId: () => 'cart-a', getCart: async () => cart([line()], 'cart-a')});
    assert.equal(loaded?.lines.length, 1);
    let unset = false;
    assert.equal(await loadSessionCart(ENABLED_ENV, {getCartId: () => 'gone', getCart: async () => null, unsetCartId: () => { unset = true; }}), null);
    assert.equal(unset, true);
  });
});

function fromCountry(values: Record<string, string>, country: string | null): Request {
  const r = request(values);
  if (country) r.headers.set('CF-IPCountry', country);
  else r.headers.delete('CF-IPCountry');
  return r;
}

describe('Shopify cart action: buyer country', () => {
  it('takes the visitor country when it is sold direct (the EU)', () => {
    assert.equal(cartCountry(fromCountry({}, 'be')), 'BE');
    assert.equal(cartCountry(fromCountry({}, 'BG')), 'BG');
    assert.equal(cartCountry(fromCountry({}, 'SE')), 'SE');
  });

  it('leaves the country out when it is unknown, blocked or sold through shops', () => {
    assert.equal(cartCountry(fromCountry({}, null)), undefined);
    assert.equal(cartCountry(fromCountry({}, 'XX')), undefined);
    assert.equal(cartCountry(fromCountry({}, 'T1')), undefined);
    for (const other of ['RU', 'BY', 'IR', 'KP', 'SY', 'CU', 'US', 'AQ']) {
      assert.equal(cartCountry(fromCountry({}, other)), undefined, other);
    }
    for (const other of ['GB', 'CH', 'NO', 'JP']) assert.equal(cartCountry(fromCountry({}, other)), other);
  });

  it('prefers the destination the buyer picked, never the browser language', () => {
    const picked = fromCountry({}, 'BE');
    picked.headers.set('Cookie', 'session=abc; od_ship_country=NL');
    assert.equal(cartCountry(picked), 'NL');
    // No IP country: no guess from the browser language (the one resolver,
    // app/lib/region.ts); Shopify checkout asks for the address.
    const noIp = fromCountry({}, null);
    noIp.headers.set('Accept-Language', 'de-AT,de;q=0.9');
    assert.equal(cartCountry(noIp), undefined);
    // A closed EU country (no offer number yet) is left out like shops-only.
    assert.equal(cartCountry(fromCountry({}, 'DE')), undefined);
  });

  it('passes the visitor country when it creates a cart', async () => {
    let country: string | undefined = 'unset';
    await handleShopifyCartAction(
      fromCountry({sku: 'OPENRX-LITE', qty: '1'}, 'NL'), ENABLED_ENV,
      {fetchCatalog: async () => CATALOG, createCart: async (_lines, code) => { country = code; return cart(); }},
    );
    assert.equal(country, 'NL');
    const blocked = await thrownResponse(handleShopifyCartAction(
      fromCountry({sku: 'OPENRX-LITE', qty: '1'}, 'RU'), ENABLED_ENV,
      {fetchCatalog: async () => CATALOG, ...MUST_NOT},
    ));
    assert.equal(blocked.status, 403);
  });

  it('refuses blocked, uninhabited and unavailable destinations before reading products', async () => {
    for (const [code, message] of [['RU', /not available/], ['AQ', /not available/], ['US', /not available/]] as const) {
      let calls = 0;
      const error = await thrownResponse(handleShopifyCartAction(fromCountry({sku: 'OPENRX-LITE', qty: '1'}, code), ENABLED_ENV, {
        fetchCatalog: async () => { calls++; return CATALOG; },
        createCart: async () => { calls++; return cart(); },
      }));
      assert.equal(error.status, 403, code);
      assert.match(await error.text(), message);
      assert.equal(calls, 0, code);
    }
  });

  it('sets the country on the new cart and reads it back in that market', async () => {
    const calls: string[] = [];
    const repriced = {...cart([line()]), subtotal: {amount: '8.00', currencyCode: 'EUR'}};
    const result = await createCartInCountry([{merchandiseId: VARIANT_ID, quantity: 1}], 'US', {
      create: async () => { calls.push('create'); return cart([line()]); },
      setCountry: async (id, code) => { calls.push(`country:${id}:${code}`); },
      getCart: async () => { calls.push('get'); return repriced; },
    });
    assert.deepEqual(calls, ['create', 'country:gid://shopify/Cart/a?key=secret:US', 'get']);
    assert.equal(result.subtotal.amount, '8.00');
  });

  it('skips the country step without a country', async () => {
    const calls: string[] = [];
    await createCartInCountry([{merchandiseId: VARIANT_ID, quantity: 1}], undefined, {
      create: async () => { calls.push('create'); return cart(); },
      setCountry: async () => { calls.push('country'); },
      getCart: async () => { calls.push('get'); return cart(); },
    });
    assert.deepEqual(calls, ['create']);
  });

  it('keeps the cart in the primary market when Shopify refuses the country', async () => {
    const logged: string[] = [];
    const created = cart([line()]);
    const result = await createCartInCountry([{merchandiseId: VARIANT_ID, quantity: 1}], 'AQ', {
      create: async () => created,
      setCountry: async () => { throw new Error('shopify: cartBuyerIdentityUpdate failed'); },
      getCart: async () => { throw new Error('must not read'); },
      logError: (m) => logged.push(m),
    });
    assert.equal(result, created);
    assert.match(logged[0], /cart country AQ not set/);
  });

  it('sends only the country code in cartBuyerIdentityUpdate and fails on a user error', async () => {
    const env = {SHOPIFY_STORE_DOMAIN: 'store.myshopify.com', SHOPIFY_STOREFRONT_TOKEN: 'token'} as Parameters<typeof setCartCountry>[0];
    let body: {query: string; variables: unknown} | null = null;
    const ok = (async (_url: string, init: RequestInit) => {
      body = JSON.parse(String(init.body)) as {query: string; variables: unknown};
      return Response.json({data: {cartBuyerIdentityUpdate: {cart: {id: 'c'}, userErrors: []}}});
    }) as unknown as typeof fetch;
    await setCartCountry(env, 'c', 'US', ok);
    assert.match(body!.query, /cartBuyerIdentityUpdate/);
    assert.deepEqual(body!.variables, {cartId: 'c', buyerIdentity: {countryCode: 'US'}});
    const refused = (async () => Response.json({
      data: {cartBuyerIdentityUpdate: {cart: null, userErrors: [{message: 'invalid'}]}},
    })) as unknown as typeof fetch;
    await assert.rejects(setCartCountry(env, 'c', 'AQ', refused), /cartBuyerIdentityUpdate failed/);
  });
});

describe('Shopify cart action: a line across a price step', () => {
  it('accepts a line longer than the units left at this step: every unit gets the cheaper price', async () => {
    // 95 paid units: 5 left at 20% off. A line of 10 is not capped at 5 and
    // is not split; Shopify charges all 10 at the current step (kept on
    // purpose: the buyer is never charged more than the page showed).
    const catalog = paidCatalog(95);
    const variant = catalog.products[1].variants[0];
    assert.equal(variant.campaign?.tierLeft, 5);
    assert.equal(variant.price, 23.2);
    let created: unknown;
    const response = await handleShopifyCartAction(
      request({sku: 'OPENFC-LITE-2020', qty: '10'}), ENABLED_ENV,
      {fetchCatalog: async () => catalog, createCart: async (lines) => { created = lines; return cart(); }},
    );
    assert.equal(response.status, 303);
    assert.deepEqual(created, [{merchandiseId: PAID_ID, quantity: 10, attributes: [{key: 'Shipping', value: 'In stock in Belgium.'}, {key: '_ship_promise', value: PAID_PROMISE}, {key: '_batch', value: 'OPENFC-LITE-2020:1'}]}]);
  });

  it('lets checkout through when the step moved on but the paid batch still covers the line', async () => {
    // Added at 95 paid; 20 more were paid before checkout. The line keeps
    // its ship date, so checkout goes straight to Shopify at its price.
    const response = await handleShopifyCartAction(
      request({intent: 'checkout', datesSeen: '1'}), ENABLED_ENV,
      {
        fetchCatalog: async () => paidCatalog(115),
        getCartId: () => 'cart-a',
        getCart: async () => cart([fcLine({quantity: 10})], 'cart-a'),
        ...MUST_NOT,
      },
    );
    assert.equal(response.status, 303);
    assert.equal(response.headers.get('Location'), CHECKOUT);
  });

  it('sends the buyer back to the cart when the paid batch shrank under the line', async () => {
    const response = await handleShopifyCartAction(
      request({intent: 'checkout', datesSeen: '1'}), ENABLED_ENV,
      {
        fetchCatalog: async () => paidCatalog(245),
        getCartId: () => 'cart-a',
        getCart: async () => cart([fcLine({quantity: 8})], 'cart-a'),
        ...MUST_NOT,
      },
    );
    assert.equal(response.headers.get('Location'), '/cart?check=paid-batch');
  });
});

describe('destination approval at checkout', () => {
  it('rejects US, unapproved EU and unknown destinations before reading a cart', async () => {
    let calls = 0;
    for (const country of ['US', 'DE', null]) {
      await assert.rejects(
        () => actualCartAction(fromCountry({intent: 'checkout'}, country), ENABLED_ENV, {
          registrations: APPROVED,
          getCartId: () => { calls++; return 'cart'; },
          fetchCatalog: async () => { calls++; return CATALOG; },
          createCart: async () => { calls++; return cart(); },
          getCart: async () => { calls++; return cart(); },
        }),
        (error: unknown) => error instanceof Response && error.status === 403,
      );
    }
    // getCartId is local; no Shopify read or write is made for these requests.
    assert.equal(calls, 3);
  });

});

describe('Shopify cart action: one promise for a mixed order', () => {
  const REAL = parseCampaignConfig(
    JSON.parse(fs.readFileSync(new URL('../../content/preorders.json', import.meta.url), 'utf8')),
  );
  const NOW = new Date('2026-10-01T12:00:00Z');
  const FC = 'gid://shopify/ProductVariant/fc3030';
  const RX = 'gid://shopify/ProductVariant/rx';
  const STRAP = 'gid://shopify/ProductVariant/strap';
  const FC_LINE = 'gid://shopify/CartLine/fc?cart=a';
  const RX_LINE = 'gid://shopify/CartLine/rx?cart=a';
  const OWN_EARLY = 'in stock in Belgium, ships to EU addresses';
  const OWN_LATE = DATES.promise;
  const REWRITE = `ships with the rest of this order by ${DATES.ship}`;
  // An EU line from batch 1 stock: the site's EU line, no Preorder and no Delivery by.
  const own = (value: string) => [{key: 'Shipping', value: 'In stock in Belgium.'}, {key: '_ship_promise', value}, {key: '_batch', value: 'OPENFC-LITE-3030:1'}];

  function base(sku: string, handle: string, id: string, preorder: boolean) {
    return {
      handle, title: handle, family: null, description: null, url: `/products/${handle}`, images: [], rating: null,
      variants: [{
        sku, title: 'Default Title', model: null, options: {}, price: 100, compare_price: 100, currency: 'EUR',
        availability: preorder ? 'preorder' : 'in_stock',
        ship_promise: preorder ? 'preview promise' : null, image: null,
        url: `/products/${handle}`, cart_add_url: '/api/shopify/cart', merchandise_id: id,
      }],
    } as Catalog['products'][number];
  }
  const RAW: Catalog = {
    ...CATALOG,
    products: [
      base('OPENFC-LITE-3030', 'openfc-lite', FC, true),
      base('OPENRX-LITE', 'openrx', RX, true),
      base('ACC-STRAP-20X220', 'openfc-lite', STRAP, false),
    ],
  };
  const EU = applyCampaign(RAW, REAL, {}, NOW, 'EU');
  const US = applyCampaign(RAW, REAL, {}, NOW, 'US');

  const fcLine = (overrides: Partial<ShopifyCartLine> = {}) =>
    line({id: FC_LINE, merchandiseId: FC, sku: 'OPENFC-LITE-3030', handle: 'openfc-lite', shipPromise: OWN_EARLY, euStock: true, ...(overrides.orderPromise ? {orderDeliveryBy:DATES.eu} : {}), ...overrides});
  const rxLine = (overrides: Partial<ShopifyCartLine> = {}) =>
    line({id: RX_LINE, merchandiseId: RX, sku: 'OPENRX-LITE', handle: 'openrx', shipPromise: OWN_LATE, deliveryBy:DATES.eu, ...overrides});
  const strapLine = () =>
    line({id: 'gid://shopify/CartLine/strap?cart=a', merchandiseId: STRAP, sku: 'ACC-STRAP-20X220', handle: 'openfc-lite', shipPromise: null});

  function run(
    lines: ShopifyCartLine[],
    fields: Record<string, string>,
    opts: {catalog?: Catalog; us?: boolean} = {},
  ) {
    const updates: unknown[][] = [];
    const c = cart(lines, 'cart-a');
    if (opts.us) c.subtotal = {amount: '0.00', currencyCode: 'USD'};
    const response = handleShopifyCartAction(
      request({intent: 'checkout', ...fields}), ENABLED_ENV,
      {
        ...(opts.us ? {usRate: 9.95} : {}),
        fetchCatalog: async () => opts.catalog ?? EU,
        getCartId: () => 'cart-a',
        getCart: async () => c,
        updateCartLines: async (_id, updated) => { updates.push(updated); return c; },
        ...MUST_NOT,
      },
    );
    return {updates, response};
  }
  const location = async (response: Promise<Response>) => (await response).headers.get('Location');

  it('derives the earlier lines and the latest promise from the campaign', () => {
    const map = mixedPromises(cart([fcLine(), rxLine(), strapLine()]), EU);
    assert.deepEqual([...map], [[FC_LINE, REWRITE]]);
    assert.equal(mixedPromises(cart([fcLine()]), EU).size, 0);
    assert.equal(mixedPromises(cart([rxLine(), rxLine({id: 'gid://shopify/CartLine/rx2?cart=a'})]), EU).size, 0);
  });

  it('rewrites the earlier line at checkout and hands the cart to checkout', async () => {
    const {updates, response} = run([fcLine(), rxLine()], {datesSeen: '1'});
    assert.equal(await location(response), CHECKOUT);
    assert.deepEqual(updates, [[{
      id: FC_LINE,
      quantity: 1,
      // In a parcel waiting for March the stock line is a preorder again.
      attributes: [{key: 'Preorder', value: REWRITE}, {key: '_ship_promise', value: OWN_EARLY}, {key: '_batch', value: 'OPENFC-LITE-3030:1'}, {key:'Delivery by',value:DATES.eu}, {key: '_preorder_own', value: OWN_EARLY}],
    }]]);
  });

  it('drops the old Availability property of a line added before checkout stopped showing batch names', async () => {
    const {updates, response} = run([fcLine({availability: 'Batch 1 · EU only'})], {});
    assert.equal(await location(response), CHECKOUT);
    assert.deepEqual(updates, [[{id: FC_LINE, quantity: 1, attributes: own(OWN_EARLY)}]]);
  });

  it('shows the mixed notice first and rewrites nothing before the buyer has seen it', async () => {
    const {updates, response} = run([fcLine(), rxLine()], {});
    assert.equal(await location(response), '/cart?check=mixed-dates');
    assert.deepEqual(updates, []);
  });

  it('does not write or bounce again for a line that already carries the wording', async () => {
    const {updates, response} = run([fcLine({orderPromise: REWRITE}), rxLine()], {datesSeen: '1'});
    assert.equal(await location(response), CHECKOUT);
    assert.deepEqual(updates, []);
  });

  it('leaves a cart whose lines ship together, and lines without a date, as they are', async () => {
    for (const lines of [[fcLine()], [strapLine()]]) {
      const {updates, response} = run(lines, {});
      assert.equal(await location(response), CHECKOUT);
      assert.deepEqual(updates, []);
    }
    const {updates, response} = run([rxLine(), strapLine()], {datesSeen: '1'});
    assert.equal(await location(response), CHECKOUT);
    assert.deepEqual(updates, [], 'the in-stock line gets no Preorder attribute and the target line keeps its own');
  });

  it('puts the line back to its own promise once the late items are gone', async () => {
    const {updates, response} = run([fcLine({orderPromise: REWRITE})], {});
    assert.equal(await location(response), CHECKOUT);
    assert.deepEqual(updates, [[{id: FC_LINE, quantity: 1, attributes: own(OWN_EARLY)}]]);
  });

  it('keeps a rewritten line in its own ship group, so the cart still reads and splits as mixed', () => {
    const c = cart([fcLine({orderPromise: REWRITE}), rxLine()]);
    const info = cartLineInfo(c, EU);
    assert.equal(info[FC_LINE].group, `date:${OWN_EARLY}`);
    assert.equal(info[FC_LINE].shipLabel, 'In stock');
    assert.deepEqual(splitPlan(c, info), {keep: [FC_LINE], later: [RX_LINE]});
  });

  it('still bounces to the cart when a line promise really changed', async () => {
    const stale = run([fcLine({shipPromise: 'ships late October 2026'}), rxLine()], {datesSeen: '1'});
    assert.equal(await location(stale.response), '/cart?check=ship-date');
    assert.deepEqual(stale.updates, [[{id: FC_LINE, quantity: 1, attributes: own(OWN_EARLY)}]]);
    // The late line moved: it bounces, and only it is refreshed.
    const moved = run(
      [fcLine({orderPromise: REWRITE}), rxLine({shipPromise: 'ships by 1 January 2027 if the target is reached'})],
      {datesSeen: '1'},
    );
    assert.equal(await location(moved.response), '/cart?check=ship-date');
    assert.deepEqual(moved.updates, [[{id: RX_LINE, quantity: 1, attributes: [{key: 'Preorder', value: OWN_LATE}, {key:'Delivery by',value:DATES.eu}, {key: '_batch', value: 'OPENRX-LITE:1'}]}]]);
  });

  describe('US destination', () => {
    const usLine = (l: ShopifyCartLine): ShopifyCartLine => ({...l, shipRegion: 'US', deliveryBy: undefined, euStock: undefined});

    it('replans a cart built for the US once the header moves to Belgium: country, promise, date and batch', async () => {
      const usCart = {...cart([usLine(fcLine({shipPromise: OWN_LATE, batch: 'OPENFC-LITE-3030:2'}))], 'cart-a'), country: 'US'};
      const moved = {...usCart, country: 'BE', subtotal: {amount: '41.00', currencyCode: 'EUR'}};
      const countries: string[] = [];
      const updates: unknown[] = [];
      const plan = await replanCart(usCart, shippingQuote('BE', undefined, 9.95), ENABLED_ENV, {
        fetchCatalog: async (region) => { assert.equal(region, 'EU'); return EU; },
        setCountry: async (_id, code) => { countries.push(code); },
        getCart: async () => moved,
        updateCartLines: async (_id, lines) => { updates.push(...lines); return moved; },
      });
      assert.deepEqual(countries, ['BE']);
      assert.deepEqual(updates, [{id: FC_LINE, quantity: 1, attributes: own(OWN_EARLY)}]);
      assert.equal(plan.change, 'both');
      assert.equal(replanCheck(plan.change), 'price-and-date');
    });

    it('leaves a cart alone when its country and lines already match the header', async () => {
      const euCart = {...cart([fcLine({batch: 'OPENFC-LITE-3030:1'})], 'cart-a'), country: 'BE'};
      const plan = await replanCart(euCart, shippingQuote('BE', undefined, 9.95), ENABLED_ENV, {
        fetchCatalog: async () => EU,
        setCountry: async () => { throw new Error('must not move'); },
        getCart: async () => euCart,
        updateCartLines: async () => { throw new Error('must not write'); },
      });
      assert.equal(plan.change, null);
      assert.equal(replanCheck(plan.change), null);
    });

    it('puts a cart without a buyer country on the header country, so checkout preselects it', async () => {
      const bare = cart([fcLine({batch: 'OPENFC-LITE-3030:1'})], 'cart-a');
      const countries: string[] = [];
      const plan = await replanCart(bare, shippingQuote('BE', undefined, 9.95), ENABLED_ENV, {
        fetchCatalog: async () => EU,
        setCountry: async (_id, code) => { countries.push(code); },
        getCart: async () => ({...bare, country: 'BE'}),
        updateCartLines: async () => { throw new Error('must not write'); },
      });
      assert.deepEqual(countries, ['BE']);
      assert.equal(plan.change, null);
    });

    it('leaves a US cart alone when every line ships on the US date', async () => {
      const usPromise = US.products[1].variants[0].ship_promise!;
      assert.doesNotMatch(usPromise, /delivered/i);
      const lines = [
        usLine(rxLine({shipPromise: usPromise})),
        usLine(fcLine({shipPromise: US.products[0].variants[0].ship_promise!})),
      ];
      const {updates, response} = run(lines, {datesSeen: '1', country: 'US', us_terms: '1'}, {catalog: US, us: true});
      assert.equal(await location(response), CHECKOUT);
      assert.deepEqual(updates, []);
    });

    it('sends a US checkout without the ticked terms back to the cart, and writes nothing', async () => {
      const lines = [usLine(rxLine({shipPromise: US.products[1].variants[0].ship_promise!}))];
      for (const fields of [{}, {us_terms: ''}, {us_terms: '0'}] as Array<Record<string, string>>) {
        const {updates, response} = run(lines, {datesSeen: '1', country: 'US', ...fields}, {catalog: US, us: true});
        assert.equal(await location(response), '/cart?check=us-terms');
        assert.deepEqual(updates, []);
      }
      // Nobody else is asked.
      assert.equal(await location(run([rxLine()], {datesSeen: '1', country: 'BE'}).response), CHECKOUT);
    });

    it('a batch on its own ship date: cart and checkout name that date for the whole US order', async () => {
      const config = parseCampaignConfig({
        ...(JSON.parse(JSON.stringify({...REAL, pendingShips: undefined})) as CampaignConfig),
        skus: {...REAL.skus, 'OPENRX-LITE': {batches: [{units: 250, ships: 'ships by 31 December 2029'}]}},
      });
      const catalog = applyCampaign(RAW, config, {}, NOW, 'US');
      const state = (sku: string) => catalog.products.flatMap((p) => p.variants).find((v) => v.sku === sku)!;
      assert.equal(state('OPENRX-LITE').campaign?.shipByDay, '2029-12-31');
      assert.equal(state('OPENRX-LITE').campaign?.deliveryByDay ?? null, null);
      const lines = [
        usLine(fcLine({shipPromise: state('OPENFC-LITE-3030').ship_promise!, batch: 'OPENFC-LITE-3030:2'})),
        usLine(rxLine({shipPromise: state('OPENRX-LITE').ship_promise!})),
      ];
      assert.deepEqual(bindingDate(lines, true), {kind: 'ship', date: '31 December 2029'});
      const {updates, response} = run(lines, {datesSeen: '1', country: 'US', us_terms: '1'}, {catalog, us: true});
      assert.equal(await location(response), CHECKOUT);
      // The confirmation reads its date from this order line (shopify-templates.test.ts).
      const synced = updates.flat() as Array<{id: string; attributes: Array<{key: string; value: string}>}>;
      assert.deepEqual(synced.map((l) => [l.id, l.attributes.find((a) => a.key === 'Preorder')?.value]), [[FC_LINE, 'ships with the rest of this order by 31 December 2029']]);
    });

    it('keeps dispatch and the combined US arrival deadline in separate properties', async () => {
      const config: CampaignConfig = {
        ...REAL,
        skus: {
          ...REAL.skus,
          'OPENFC-LITE-3030': {batches: [
            {units: 250, paid: true, ships: 'ships early November 2026', deliveryBy: '2026-11-30', deliveryByUS: '2026-12-10'},
            {units: 250},
          ]},
          'OPENRX-LITE': {batches: [{units: 250, deliveryByUS: DATES.intDay}]},
        },
      };
      const catalog = applyCampaign(RAW, config, {}, NOW, 'US');
      const early = catalog.products[0].variants[0].ship_promise!;
      assert.equal(early, 'ships early November 2026');
      const lines = [
        {...usLine(fcLine({shipPromise: early})),deliveryBy:'10 December 2026'},
        {...usLine(rxLine({shipPromise: catalog.products[1].variants[0].ship_promise!})), deliveryBy: DATES.int},
      ];
      const {updates, response} = run(lines, {datesSeen: '1', country: 'US', us_terms: '1'}, {catalog, us: true});
      assert.equal(await location(response), CHECKOUT);
      assert.deepEqual(updates, [[{
        id: FC_LINE,
        quantity: 1,
        attributes: [
          {key: 'Preorder', value: `ships with the rest of this order by ${DATES.ship}`},
          {key: '_ship_region', value: 'US'},
          {key: '_batch', value: 'OPENFC-LITE-3030:1'},
          {key:'Delivery by',value:DATES.int},
          {key:'_delivery_by_own',value:'10 December 2026'},
          {key: '_preorder_own', value: early},
        ],
      }]]);
    });
  });
});


describe('international cart destination handoffs', () => {
  const config = parseCampaignConfig(JSON.parse(fs.readFileSync(new URL('../../content/preorders.json', import.meta.url), 'utf8')));
  const international = applyCampaign(CATALOG, config, {}, new Date('2026-10-01'), 'INT');
  const near = applyCampaign(CATALOG, config, {}, new Date('2026-10-01'), 'NEAR');

  it('adds an international preorder with the exact destination and INT promise metadata', async () => {
    for (const destination of ['CA', 'XK']) {
      let chosen = '';
      await handleShopifyCartAction(request({sku:'OPENRX-LITE', country:destination}), ENABLED_ENV, {
        fetchCatalog: async (region,country) => { assert.equal(region,'INT'); assert.equal(country,destination); return international; },
        createCart: async (lines,country) => {
          chosen = country!;
          assert.equal(lines[0].attributes?.find(a=>a.key==='_ship_region')?.value,'INT');
          assert.equal(lines[0].attributes?.find(a=>a.key==='Import VAT and duties'),undefined);
          assert.equal(lines[0].attributes?.find(a=>a.key==='Delivery by')?.value,DATES.int);
          assert.match(lines[0].attributes?.find(a=>a.key==='Preorder')?.value??'',new RegExp(DATES.ship));
          assert.doesNotMatch(lines[0].attributes?.find(a=>a.key==='Preorder')?.value??'',/15 April|30 April/);
          return cart();
        },
      });
      assert.equal(chosen,destination);
    }
  });

  it('adds a NEAR preorder (GB, CH, NO) with the exact destination, NEAR region and the import duties notice', async () => {
    for (const destination of ['GB', 'CH', 'NO']) {
      let chosen = '';
      await handleShopifyCartAction(request({sku:'OPENRX-LITE', country:destination}), ENABLED_ENV, {
        fetchCatalog: async (region,country) => { assert.equal(region,'NEAR'); assert.equal(country,destination); return near; },
        createCart: async (lines,country) => {
          chosen = country!;
          const attr = (key: string) => lines[0].attributes?.find(a=>a.key===key)?.value;
          assert.equal(attr('_ship_region'),'NEAR');
          assert.equal(attr('Import VAT and duties'),'Paid by you on delivery, unless collected at checkout');
          // A funding-batch line takes the international arrival date.
          assert.equal(attr('Delivery by'),DATES.int);
          assert.match(attr('Preorder')??'',new RegExp(DATES.ship));
          return cart();
        },
      });
      assert.equal(chosen,destination);
    }
  });

  it('refreshes an EU cart and shows international prices and March dates before native checkout', async () => {
    const previous = {...cart([line({shipPromise:'ships early November 2026'})]), country:'BE'};
    const updates: unknown[] = [];
    const destinations: string[] = [];
    const result = await handleShopifyCartAction(request({intent:'checkout',country:'AU'}), ENABLED_ENV, {
      getCartId:()=>previous.id, getCart:async()=>previous,
      fetchCatalog:async(region,country)=>{assert.equal(region,'INT');assert.equal(country,'AU');return international;},
      setCountry:async(_id,country)=>{destinations.push(country);},
      updateCartLines:async(_id,lines)=>{updates.push(...lines);return previous;}, ...MUST_NOT,
    });
    assert.equal(result.headers.get('Location'),'/cart?check=market');
    assert.deepEqual(destinations,['AU']);
    assert.equal((updates[0] as {attributes:Array<{key:string;value:string}>}).attributes.find(a=>a.key==='_ship_region')?.value,'INT');
  });

  it('shows another international country market even when both currencies are EUR', async () => {
    // INT to INT (Montenegro to Kosovo, both EUR) and NEAR to NEAR (Switzerland to Norway).
    for (const [region, catalog, from, to] of [['INT', international, 'ME', 'XK'], ['NEAR', near, 'CH', 'NO']] as const) {
      const promise = catalog.products[0].variants[0].ship_promise;
      const previous = {...cart([line({shipPromise:promise,shipRegion:region,deliveryBy:DATES.int})]), country:from};
      const destinations: string[] = [];
      const result = await handleShopifyCartAction(request({intent:'checkout',country:to}), ENABLED_ENV, {
        getCartId:()=>previous.id,getCart:async()=>previous,
        fetchCatalog:async(r,country)=>{assert.equal(r,region);assert.equal(country,to);return catalog;},
        setCountry:async(_id,country)=>{destinations.push(country);}, ...MUST_NOT,
      });
      assert.equal(result.headers.get('Location'),'/cart?check=market',region);
      assert.deepEqual(destinations,[to],region);
    }
  });

  it('allows native checkout once the international country and promise have been reviewed', async () => {
    const promise = international.products[0].variants[0].ship_promise;
    const reviewed = {...cart([line({shipPromise:promise,shipRegion:'INT',deliveryBy:DATES.int})]),country:'CA'};
    const result = await handleShopifyCartAction(request({intent:'checkout',country:'CA'}), ENABLED_ENV, {
      getCartId:()=>reviewed.id,getCart:async()=>reviewed,fetchCatalog:async()=>international,...MUST_NOT,
    });
    assert.equal(result.headers.get('Location'),CHECKOUT);
  });
});

describe('Shopify cart action: build discount', () => {
  const BUILD = {'OPENFC-LITE-2020': 1, 'OPENESC-2020': 1, 'OPENFRAME-3': 1, 'OPENMOTOR-1604-4S': 4};
  const catalog: Catalog = {
    ...CATALOG,
    products: Object.keys(BUILD).map((sku) => ({
      ...CATALOG.products[0], handle: sku.toLowerCase(),
      variants: [{...CATALOG.products[0].variants[0], sku, merchandise_id: `gid://shopify/ProductVariant/${sku}`}],
    })),
  };
  const add = async (skus: string[], setDiscountCodes: ShopifyCartDependencies['setDiscountCodes']) => {
    const lines = skus.map((sku) => line({id: `l-${sku}`, sku, merchandiseId: `gid://shopify/ProductVariant/${sku}`, quantity: BUILD[sku as keyof typeof BUILD]}));
    let coded = false;
    const held = () => ({...cart(lines, 'cart-a'), discountCodes: [], subtotal: {amount: coded ? '90.0' : '100.0', currencyCode: 'EUR'}});
    const response = await handleShopifyCartAction(
      request({lines: skus.map((sku) => `${sku}:${BUILD[sku as keyof typeof BUILD]}`).join(','), response: 'summary'}),
      {...ENABLED_ENV, BUILD_DISCOUNT_CODE: 'BUILD-X'},
      {
        fetchCatalog: async () => catalog,
        createCart: async () => held(),
        getCart: async () => held(),
        setDiscountCodes: async (id, codes) => { const answer = await setDiscountCodes!(id, codes); coded = true; return answer; },
        logError: () => {},
      },
    );
    return ((await response.json()) as {subtotal: {amount: string}}).subtotal.amount;
  };
  it('answers an add that completes a build with the discounted total', async () => {
    const sent: string[][] = [];
    const set = async (_id: string, codes: string[]) => { sent.push(codes); return codes.map((code) => ({code, applicable: true})); };
    assert.equal(await add(Object.keys(BUILD), set), '90.0');
    assert.deepEqual(sent, [['BUILD-X']]);
    assert.equal(await add(['OPENFC-LITE-2020'], set), '100.0');
    assert.equal(sent.length, 1);
  });
  it('keeps the add when the code cannot be written', async () => {
    assert.equal(await add(Object.keys(BUILD), async () => { throw new Error('down'); }), '100.0');
  });
});

describe('Shopify cart action: discount code', () => {
  it('sends the code as typed, clears on empty', async () => {
    const sent: string[][] = [];
    const deps: ShopifyCartDependencies = {
      fetchCatalog: async () => CATALOG,
      getCartId: () => 'cart-a',
      setDiscountCodes: async (_id, codes) => { sent.push(codes); return codes.map((code) => ({code, applicable: true})); },
      ...MUST_NOT,
    };
    const promo = await handleShopifyCartAction(request({intent: 'discount', code: ' summer10 '}), ENABLED_ENV, deps);
    assert.equal(promo.headers.get('Location'), '/cart');
    assert.deepEqual(sent[0], ['SUMMER10']);
    const bad = await handleShopifyCartAction(request({intent: 'discount', code: 'NO!CODE'}), ENABLED_ENV, deps);
    assert.equal(bad.headers.get('Location'), '/cart?check=code');
    assert.equal(sent.length, 1);
    const cleared = await handleShopifyCartAction(request({intent: 'discount', code: ''}), ENABLED_ENV, deps);
    assert.equal(cleared.headers.get('Location'), '/cart');
    assert.deepEqual(sent[1], []);
  });
  it('takes a code Shopify does not apply out again, with a notice', async () => {
    const sent: string[][] = [];
    const res = await handleShopifyCartAction(request({intent: 'discount', code: 'EXPIRED'}), ENABLED_ENV, {
      fetchCatalog: async () => CATALOG, getCartId: () => 'cart-a', ...MUST_NOT,
      setDiscountCodes: async (_id, codes) => { sent.push(codes); return codes.map((code) => ({code, applicable: false})); },
    });
    assert.equal(res.headers.get('Location'), '/cart?check=code-not-applied');
    assert.deepEqual(sent, [['EXPIRED'], []]);
  });
  it('returns to the cart with a notice when Shopify fails or does not take the code', async () => {
    const base = {fetchCatalog: async () => CATALOG, getCartId: () => 'cart-a', ...MUST_NOT};
    const failed = await handleShopifyCartAction(request({intent: 'discount', code: 'SUMMER10'}), ENABLED_ENV, {
      ...base, setDiscountCodes: async () => { throw new Error('shopify: cartDiscountCodesUpdate failed'); },
    });
    assert.equal(failed.headers.get('Location'), '/cart?check=code-failed');
    const refused = await handleShopifyCartAction(request({intent: 'discount', code: 'SUMMER10'}), ENABLED_ENV, {
      ...base, setDiscountCodes: async (_id, codes) => codes.map((code) => ({code, applicable: false})),
    });
    assert.equal(refused.headers.get('Location'), '/cart?check=code-not-applied');
    const taken = await handleShopifyCartAction(request({intent: 'discount', code: 'SUMMER10'}), ENABLED_ENV, {
      ...base, setDiscountCodes: async (_id, codes) => codes.map((code) => ({code, applicable: true})),
    });
    assert.equal(taken.headers.get('Location'), '/cart');
  });
  it('declares every discount code list non-null, as the Storefront schema requires', async () => {
    const {CART_DISCOUNT_CODES_UPDATE_MUTATION} = await import('./shopify-storefront.ts');
    assert.match(CART_DISCOUNT_CODES_UPDATE_MUTATION, /\$discountCodes: \[String!\]!/);
  });
});
