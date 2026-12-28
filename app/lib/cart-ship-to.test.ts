import assert from 'node:assert/strict';
import fs from 'node:fs';
import {describe, it} from 'node:test';
import type {Catalog, CatalogVariant} from './catalog.ts';
import {applyCampaign, datedShipParts, parseCampaignConfig, shipLabelFromPromise, type Region} from './preorder-campaign.ts';
import {shipCountryFromCookie, shippingQuote} from './shipping-rates.ts';
import {forwardedCountry, handleShopifyCartAction, withCountry, type ShopifyCartDependencies} from './shopify-cart-action.ts';
import {handleCartCountry} from './shopify-cart-country.ts';
import {cartReplannedFor, cartTag, planCartPage} from './cart-replan.ts';
import type {CartLineInput, CartLineUpdate, ShopifyCart, ShopifyCartLine} from './shopify-storefront.ts';
import {DATES, preordersWithSteps} from '../../test/preorders-with-steps.ts';

const CAMPAIGN = parseCampaignConfig(
  preordersWithSteps(),
);
const NOW = new Date('2026-10-01T12:00:00Z');
const ENV = {SHOPIFY_CHECKOUT_WRITE_ENABLED: '1', PUBLIC_COMING_SOON: '0', PUBLIC_US_SALES: '1'} as const;
const REGISTRATIONS = {BE: {saleApproved: true}, DE: {saleApproved: true}};
const CHECKOUT = 'https://checkout.opendrone.be/checkouts/cn/ok';
const FC = 'gid://shopify/ProductVariant/OPENFC-LITE-2020';
const RX = 'gid://shopify/ProductVariant/OPENRX-LITE';
const EU_PROMISE = 'in stock in Belgium, ships to EU addresses';

function variant(sku: string, extra: Partial<CatalogVariant> = {}): CatalogVariant {
  return {
    sku,
    title: sku, model: null, options: {}, price: 31.2, compare_price: 39, currency: 'EUR',
    availability: 'preorder', ship_promise: null, image: null, url: '/products/x',
    cart_add_url: '/api/shopify/cart', merchandise_id: `gid://shopify/ProductVariant/${sku}`, ...extra,
  };
}

function catalogFor(region: Region): Catalog {
  const eur: Catalog = {
    schema: 1, generated_at: '2026-10-01T00:00:00Z', max_age: 0, currency: 'EUR', prices_include_vat: true,
    shop_url: 'https://s.myshopify.com', cart_url: 'https://s.myshopify.com', add_url: '/api/shopify/cart', add_method: 'POST',
    products: [
      {handle: 'openfc-lite', title: 'OpenFC Lite', family: null, description: null, url: '/products/openfc-lite', images: [], rating: null,
        variants: [variant('OPENFC-LITE-2020')]},
      {handle: 'openrx', title: 'OpenRX', family: null, description: null, url: '/products/openrx', images: [], rating: null,
        variants: [variant('OPENRX-LITE', {availability: 'in_stock'})]},
    ],
  };
  return applyCampaign(eur, CAMPAIGN, {'OPENFC-LITE-2020': 3}, NOW, region);
}

function cartLine(id: string, merchandiseId: string, sku: string, attributes: Array<{key: string; value: string}>): ShopifyCartLine {
  const promise = attributes.find((a) => a.key === 'Preorder')?.value ?? attributes.find((a) => a.key === '_ship_promise')?.value ?? null;
  const euStock = attributes.some((a) => a.key === '_ship_promise');
  const region = attributes.find((a) => a.key === '_ship_region')?.value;
  const deliveryBy = attributes.find((a) => a.key === 'Delivery by')?.value;
  return {
    id, merchandiseId, quantity: 1, title: sku, variantTitle: sku, handle: 'openfc-lite', sku, image: null,
    selectedOptions: [], shipPromise: promise, ...(deliveryBy ? {deliveryBy} : {}), ...(region ? {shipRegion: region} : {}), ...(euStock ? {euStock} : {}),
    total: {amount: '31.2', currencyCode: 'EUR'},
  };
}

/** A Shopify cart in memory: the buyer country decides the currency, and a
 *  line update replaces its attributes, as the Storefront API does. */
function shopify(country: string | null, lines: ShopifyCartLine[]) {
  const state = {country, lines, calls: [] as string[]};
  const view = (): ShopifyCart => {
    const currencyCode = ({US:'USD', CA:'CAD', AU:'AUD', GB:'GBP', CH:'CHF'} as Record<string,string>)[state.country ?? ''] ?? 'EUR';
    return {
      id: 'gid://shopify/Cart/a', checkoutUrl: CHECKOUT, totalQuantity: state.lines.length,
      subtotal: {amount: '31.2', currencyCode}, total: {amount: '31.2', currencyCode},
      ...(state.country ? {country: state.country} : {}),
      lines: state.lines.map((l) => ({...l, total: {amount: '31.2', currencyCode}})),
    };
  };
  return {
    state,
    getCart: async () => view(),
    setCountry: async (_id: string, code: string) => { state.calls.push(`country:${code}`); state.country = code; },
    updateCartLines: async (_id: string, updates: CartLineUpdate[]) => {
      for (const update of updates) {
        state.calls.push(`update:${update.id}`);
        state.lines = state.lines.map((l) => {
          if (l.id !== update.id) return l;
          const attrs = update.attributes ?? [];
          const region = attrs.find((a) => a.key === '_ship_region')?.value;
          const {shipRegion: _drop, deliveryBy: _dropDate, euStock: _dropStock, ...rest} = l;
          const deliveryBy = attrs.find((a) => a.key === 'Delivery by')?.value;
          const euStock = attrs.some((a) => a.key === '_ship_promise');
          return {...rest, shipPromise: attrs.find((a) => a.key === 'Preorder')?.value ?? attrs.find((a) => a.key === '_ship_promise')?.value ?? null, ...(deliveryBy ? {deliveryBy} : {}), ...(region ? {shipRegion: region} : {}), ...(euStock ? {euStock} : {})};
        });
      }
      return view();
    },
  };
}

// An EU batch 1 line: "In stock in Belgium" at checkout, the promise hidden.
const euLine = () => cartLine('gid://shopify/CartLine/1', FC, 'OPENFC-LITE-2020', [{key: 'Shipping', value: 'In stock in Belgium.'}, {key: '_ship_promise', value: EU_PROMISE}]);

function switchRequest(country: string): Request {
  return new Request('https://opendrone.be/api/shopify/cart-country', {
    method: 'POST',
    headers: {'Content-Type': 'application/x-www-form-urlencoded', Origin: 'https://opendrone.be'},
    body: new URLSearchParams({country}),
  });
}

function switcher(fake: ReturnType<typeof shopify>) {
  return {
    registrations: REGISTRATIONS,
    getCartId: () => 'gid://shopify/Cart/a',
    setCountry: fake.setCountry,
    getCart: fake.getCart,
    fetchCatalog: async (region: Region) => catalogFor(region),
    updateCartLines: fake.updateCartLines,
  };
}

describe('cart country switch', () => {
  it('rewrites every line promise EU to US and back, and re-prices in the market currency', async () => {
    const fake = shopify('BE', [euLine()]);

    const toUs = await handleCartCountry(switchRequest('US'), ENV, switcher(fake));
    assert.equal(toUs.status, 200);
    const us = (await toUs.json()) as {applied: boolean; summary: {subtotal: {currencyCode: string}; lines: Array<{shipPromise: string}>}};
    assert.equal(us.applied, true);
    assert.equal(us.summary.subtotal.currencyCode, 'USD');
    assert.match(us.summary.lines[0].shipPromise, new RegExp(DATES.ship));
    assert.doesNotMatch(us.summary.lines[0].shipPromise, /delivered/i);
    assert.equal(fake.state.lines[0].shipRegion, 'US');
    assert.equal(fake.state.country, 'US');

    const toBe = await handleCartCountry(switchRequest('BE'), ENV, switcher(fake));
    const eu = (await toBe.json()) as {summary: {subtotal: {currencyCode: string}; lines: Array<{shipPromise: string}>}};
    assert.equal(eu.summary.subtotal.currencyCode, 'EUR');
    assert.equal(eu.summary.lines[0].shipPromise, EU_PROMISE);
    assert.equal(fake.state.lines[0].shipRegion, undefined);
    assert.deepEqual(fake.state.calls, ['country:US', 'update:gid://shopify/CartLine/1', 'country:BE', 'update:gid://shopify/CartLine/1']);
  });

  it('sets the destination cookie the pages read', async () => {
    const res = await handleCartCountry(switchRequest('US'), ENV, switcher(shopify('BE', [euLine()])));
    const cookie = res.headers.get('Set-Cookie') ?? '';
    assert.match(cookie, /^od_ship_country=US;/);
    assert.equal(shipCountryFromCookie(cookie.split(';')[0]), 'US');
  });

  it('does not touch a line that is already right for the region', async () => {
    const fake = shopify('DE', [euLine()]);
    await handleCartCountry(switchRequest('BE'), ENV, switcher(fake));
    assert.deepEqual(fake.state.calls, ['country:BE']);
  });

  it('puts an in-stock line on the March batch promise when the destination becomes the US', async () => {
    const rx = cartLine('gid://shopify/CartLine/2', RX, 'OPENRX-LITE', []);
    const fake = shopify('BE', [euLine(), rx]);
    await handleCartCountry(switchRequest('US'), ENV, switcher(fake));
    assert.match(fake.state.lines[1].shipPromise ?? '', new RegExp(DATES.ship));
    assert.equal(fake.state.lines[1].shipRegion, 'US');
    assert.equal(fake.state.lines[0].shipRegion, 'US');
  });

  it('keeps the cart and sets only the cookie for a country not sold direct', async () => {
    const fake = shopify('BE', [euLine()]);
    const res = await handleCartCountry(switchRequest('FR'), ENV, switcher(fake));
    assert.deepEqual(await res.json(), {country: 'FR', applied: false});
    assert.match(res.headers.get('Set-Cookie') ?? '', /od_ship_country=FR/);
    assert.deepEqual(fake.state.calls, []);
  });

  it('sets no cookie when Shopify refuses the country', async () => {
    const fake = shopify('BE', [euLine()]);
    const res = await handleCartCountry(switchRequest('US'), ENV, {
      ...switcher(fake),
      setCountry: async () => { throw new Error('shopify: cartBuyerIdentityUpdate failed'); },
    });
    assert.equal(res.status, 502);
    assert.equal(res.headers.get('Set-Cookie'), null);
  });
});

function checkoutRequest(country: string | null, fields: Record<string, string> = {}): Request {
  return new Request('https://opendrone.be/api/shopify/cart', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded', Origin: 'https://opendrone.be',
      ...(country ? {Cookie: `od_ship_country=${country}`} : {}),
    },
    body: new URLSearchParams({intent: 'checkout', datesSeen: '1', ...fields}),
  });
}

function actionDeps(fake: ReturnType<typeof shopify>, regions: Region[] = []): ShopifyCartDependencies {
  return {
    registrations: REGISTRATIONS,
    fetchCatalog: async (region) => { regions.push(region ?? 'EU'); return catalogFor(region ?? 'EU'); },
    createCart: async () => { throw new Error('must not create'); },
    getCartId: () => 'gid://shopify/Cart/a',
    getCart: fake.getCart,
    setCountry: fake.setCountry,
    updateCartLines: fake.updateCartLines,
  };
}

describe('checkout re-derives the promises from the destination', () => {
  it('refreshes a BE cart to the US promise and market before a US checkout', async () => {
    const fake = shopify('BE', [euLine()]);
    const regions: Region[] = [];
    const res = await handleShopifyCartAction(checkoutRequest('US'), ENV, actionDeps(fake, regions));
    assert.equal(res.headers.get('Location'), '/cart?check=market');
    assert.deepEqual(regions, ['US']);
    assert.equal(fake.state.country, 'US');
    assert.doesNotMatch(fake.state.lines[0].shipPromise ?? '', /delivered/i);
    assert.equal(fake.state.lines[0].shipRegion, 'US');
  });

  it('refreshes a US cart to the EU promise and market before an EU checkout', async () => {
    const fake = shopify('US', [
      cartLine('gid://shopify/CartLine/1', FC, 'OPENFC-LITE-2020', [
        {key: 'Preorder', value: 'ships by 31 March 2027 if the target is reached by 15 December 2026'},
        {key: '_ship_region', value: 'US'},
      ]),
    ]);
    const res = await handleShopifyCartAction(checkoutRequest('BE'), ENV, actionDeps(fake));
    assert.equal(res.headers.get('Location'), '/cart?check=market');
    assert.equal(fake.state.country, 'BE');
    assert.equal(fake.state.lines[0].shipPromise, EU_PROMISE);
    assert.equal(fake.state.lines[0].shipRegion, undefined);
  });

  it('never hands a stale promise to checkout: a stale line goes back to the cart first', async () => {
    const fake = shopify('BE', [cartLine('gid://shopify/CartLine/1', FC, 'OPENFC-LITE-2020', [{key: 'Preorder', value: 'ships late September 2026'}])]);
    const res = await handleShopifyCartAction(checkoutRequest('BE'), ENV, actionDeps(fake));
    assert.equal(res.headers.get('Location'), '/cart?check=ship-date');
    assert.equal(fake.state.lines[0].shipPromise, EU_PROMISE);
  });

  it('points a cart at another EU country and goes on to checkout when the market is unchanged', async () => {
    const fake = shopify('BE', [euLine()]);
    const res = await handleShopifyCartAction(checkoutRequest('DE'), ENV, actionDeps(fake));
    assert.equal(res.headers.get('Location'), CHECKOUT);
    assert.equal(fake.state.country, 'DE');
  });

  it('goes straight to checkout when cart country, promises and destination agree', async () => {
    const fake = shopify('BE', [euLine()]);
    const res = await handleShopifyCartAction(checkoutRequest('BE'), ENV, actionDeps(fake));
    assert.equal(res.headers.get('Location'), CHECKOUT);
    assert.deepEqual(fake.state.calls, []);
  });

  it('re-derives a US cart line for an in-stock item to the March promise before checkout', async () => {
    const rx = cartLine('gid://shopify/CartLine/2', RX, 'OPENRX-LITE', []);
    const fake = shopify('US', [rx]);
    const res = await handleShopifyCartAction(checkoutRequest('US'), ENV, actionDeps(fake));
    assert.notEqual(res.headers.get('Location'), '/cart?check=us-eu-only');
    assert.match(fake.state.lines[0].shipPromise ?? '', new RegExp(DATES.ship));
    assert.equal(fake.state.lines[0].shipRegion, 'US');
  });
});

describe('add to cart forwards the resolved country', () => {
  function addRequest(fields: Record<string, string>, cookie?: string): Request {
    return new Request('https://opendrone.be/api/shopify/cart', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded', Origin: 'https://opendrone.be', 'CF-IPCountry': 'BE',
        ...(cookie ? {Cookie: cookie} : {}),
      },
      body: new URLSearchParams({sku: 'OPENFC-LITE-2020', qty: '1', ...fields}),
    });
  }

  async function add(fields: Record<string, string>, cookie?: string) {
    const seen: {region?: Region; lines?: CartLineInput[]; country?: string} = {};
    const res = await handleShopifyCartAction(addRequest(fields, cookie), ENV, {
      registrations: REGISTRATIONS,
      fetchCatalog: async (region) => { seen.region = region; return catalogFor(region ?? 'EU'); },
      createCart: async (lines, country) => {
        seen.lines = lines;
        seen.country = country;
        return shopify(country ?? null, []).getCart();
      },
    });
    return {res, seen};
  }

  it('creates a US cart from a ?country=US page on a Belgian IP', async () => {
    const {res, seen} = await add({country: 'US'});
    assert.equal(res.status, 303);
    assert.equal(seen.country, 'US');
    assert.equal(seen.region, 'US');
    assert.equal(seen.lines?.[0].attributes?.find((a) => a.key === '_ship_region')?.value, 'US');
    assert.match(seen.lines?.[0].attributes?.find((a) => a.key === 'Preorder')?.value ?? '', new RegExp(DATES.ship));
  });

  it('lets the forwarded country win over the cookie of the POST', async () => {
    const {seen} = await add({country: 'BE'}, 'od_ship_country=US');
    assert.equal(seen.country, 'BE');
    assert.equal(seen.region, 'EU');
  });

  it('falls back to the request without the field, and ignores a malformed one', async () => {
    assert.equal((await add({})).seen.country, 'BE');
    assert.equal((await add({country: 'USA'})).seen.country, 'BE');
    assert.equal((await add({country: '1'})).seen.country, 'BE');
  });

  it('builds the field the browser sends', () => {
    assert.deepEqual(withCountry([['sku', 'A']], 'US'), [['sku', 'A'], ['country', 'US']]);
    assert.deepEqual(withCountry([['sku', 'A']], null), [['sku', 'A']]);
    assert.deepEqual(withCountry([['country', 'BE']], 'US'), [['country', 'BE']]);
    assert.equal(forwardedCountry(new URLSearchParams({country: ' us '}) as unknown as FormData), 'US');
    assert.equal(forwardedCountry(new URLSearchParams({country: 'usa'}) as unknown as FormData), null);
  });
});

describe('one ship line everywhere', () => {
  it('names the month qualifier of a dated promise, and keeps the words of stock on hand', () => {
    assert.equal(datedShipParts(EU_PROMISE), null);
    assert.equal(shipLabelFromPromise(EU_PROMISE, 'short'), 'In stock');
    assert.equal(shipLabelFromPromise(EU_PROMISE, 'long'), 'In stock in Belgium, ships to EU addresses.');
    assert.deepEqual(datedShipParts('ships late November 2026'), {when: 'late Nov 2026'});
    assert.equal(shipLabelFromPromise('ships late November 2026', 'short'), 'Ships late Nov 2026');
    assert.equal(shipLabelFromPromise('ships October 2026', 'short'), 'Ships Oct 2026');
    assert.equal(datedShipParts('ships once funded'), null);
  });
});

describe('blocked visitors, half-applied switches, checkout country', () => {
  it('keeps a blocked IP country blocked whatever the cookie, field or query says', async () => {
    const headers = {
      'Content-Type': 'application/x-www-form-urlencoded', Origin: 'https://opendrone.be',
      'CF-IPCountry': 'RU', Cookie: 'od_ship_country=BE',
    };
    for (const url of ['https://opendrone.be/api/shopify/cart', 'https://opendrone.be/api/shopify/cart?country=BE']) {
      for (const intent of ['checkout', 'add']) {
        const fake = shopify('BE', [euLine()]);
        const response = await handleShopifyCartAction(
          new Request(url, {method: 'POST', headers, body: new URLSearchParams({intent, country: 'BE', sku: 'OPENFC-LITE-2020', qty: '1', datesSeen: '1'})}),
          ENV,
          {...actionDeps(fake), addCartLines: async () => { throw new Error('must not add'); }, createCart: async () => { throw new Error('must not create'); }},
        ).then((r) => r, (e: unknown) => e);
        // Checkout is refused outright; an add is refused only while US sales are open, which they are here.
        assert.ok(response instanceof Response, `${intent} ${url}`);
        assert.equal(response.status, 403, `${intent} ${url}`);
      }
    }
    const res = await handleCartCountry(
      new Request('https://opendrone.be/api/shopify/cart-country', {method: 'POST', headers, body: new URLSearchParams({country: 'BE'})}),
      ENV, switcher(shopify('BE', [euLine()])),
    );
    assert.equal(res.status, 403);
    assert.equal(res.headers.get('Set-Cookie'), null);
  });

  it('ignores a forwarded country that is not an ISO code', () => {
    for (const bad of ['XX', 'ZZ', 'AA', 'usa', '']) {
      assert.equal(forwardedCountry(new URLSearchParams({country: bad}) as unknown as FormData), null, bad);
    }
    assert.equal(forwardedCountry(new URLSearchParams({country: 'us'}) as unknown as FormData), 'US');
  });

  it('puts the previous country back when the reprice fails after the country was set', async () => {
    const fake = shopify('BE', [euLine()]);
    const res = await handleCartCountry(switchRequest('US'), ENV, {
      ...switcher(fake),
      updateCartLines: async () => { throw new Error('shopify: cartLinesUpdate failed'); },
      logError: () => {},
    });
    assert.equal(res.status, 502);
    assert.equal(res.headers.get('Set-Cookie'), null);
    assert.equal(fake.state.country, 'BE');
    assert.deepEqual(fake.state.calls, ['country:US', 'country:BE']);
  });

  it('honours the country a checkout form forwards over the request cookie', async () => {
    const fake = shopify('US', [
      cartLine('gid://shopify/CartLine/1', FC, 'OPENFC-LITE-2020', [
        {key: 'Preorder', value: DATES.promise},
        {key: '_ship_region', value: 'US'},
      ]),
    ]);
    // The page asked nothing of a Belgian visitor; the country the checkout goes to decides.
    const unticked = await handleShopifyCartAction(checkoutRequest('BE', {country: 'US'}), ENV, actionDeps(fake));
    assert.equal(unticked.headers.get('Location'), '/cart?check=us-terms');
    const res = await handleShopifyCartAction(checkoutRequest('BE', {country: 'US', us_terms: '1'}), ENV, actionDeps(fake));
    assert.equal(res.headers.get('Location'), CHECKOUT);
    assert.equal(fake.state.country, 'US');
  });
});


describe('international cart country switches', () => {
  it('moves FC and an in-stock line EU to INT and back: batch 1 FC stock no longer serves INT, both lines take the March batch', async () => {
    for (const [country,currency] of [['CA','CAD'],['AU','AUD'],['JP','EUR']]) {
      const rx=cartLine('gid://shopify/CartLine/2',RX,'OPENRX-LITE',[]);
      const fake=shopify('BE',[euLine(),rx]);
      const requested:Array<[Region,string|undefined]>=[];
      const dependencies={...switcher(fake),fetchCatalog:async(region:Region,destination?:string)=>{requested.push([region,destination]);return catalogFor(region);}};
      const result=await handleCartCountry(switchRequest(country),ENV,dependencies);
      const summary=(await result.json()) as {summary:{subtotal:{currencyCode:string}}};
      assert.deepEqual(requested,[['INT',country]]);
      assert.equal(summary.summary.subtotal.currencyCode,currency);
      assert.equal(fake.state.country,country);
      assert.ok(fake.state.lines.every(line=>line.shipRegion==='INT'));
      // INT buyers take the March funding batch only (founder 2026-11-03), with the international arrival date.
      for (const line of fake.state.lines) {
        assert.match(line.shipPromise??'',new RegExp(DATES.ship),String(line.sku));
        assert.equal(line.deliveryBy,DATES.int,String(line.sku));
      }
      await handleCartCountry(switchRequest('BE'),ENV,dependencies);
      assert.equal(fake.state.lines[0].shipPromise,EU_PROMISE);
      // Back in the EU it is Belgian stock again: no delivery date.
      assert.ok(!fake.state.lines[0].deliveryBy);
      assert.equal(fake.state.lines[0].euStock,true);
      assert.equal(fake.state.lines[1].shipPromise,null);
      assert.ok(fake.state.lines.every(line=>line.shipRegion===undefined));
    }
  });

  it('moves FC and an in-stock line EU to NEAR (GB, CH, NO) and back: both lines take the March batch, with the duties notice', async () => {
    for (const [country,currency] of [['GB','GBP'],['CH','CHF'],['NO','EUR']]) {
      const rx=cartLine('gid://shopify/CartLine/2',RX,'OPENRX-LITE',[]);
      const fake=shopify('BE',[euLine(),rx]);
      const requested:Array<[Region,string|undefined]>=[];
      const written:CartLineUpdate[]=[];
      const dependencies={
        ...switcher(fake),
        fetchCatalog:async(region:Region,destination?:string)=>{requested.push([region,destination]);return catalogFor(region);},
        updateCartLines:async(id:string,updates:CartLineUpdate[])=>{written.push(...updates);return fake.updateCartLines(id,updates);},
      };
      const result=await handleCartCountry(switchRequest(country),ENV,dependencies);
      const summary=(await result.json()) as {summary:{subtotal:{currencyCode:string}}};
      assert.deepEqual(requested,[['NEAR',country]]);
      assert.equal(summary.summary.subtotal.currencyCode,currency);
      assert.equal(fake.state.country,country);
      assert.ok(fake.state.lines.every(line=>line.shipRegion==='NEAR'));
      // Batch 1 is EU only: NEAR takes the March batch with the international arrival date, like INT.
      for (const line of fake.state.lines) {
        assert.match(line.shipPromise??'',new RegExp(DATES.ship),String(line.sku));
        assert.equal(line.deliveryBy,DATES.int,String(line.sku));
      }
      assert.ok(written.length>0);
      for (const update of written) {
        assert.equal(update.attributes?.find(a=>a.key==='Import VAT and duties')?.value,'Paid by you on delivery, unless collected at checkout',update.id);
      }
      written.length=0;
      await handleCartCountry(switchRequest('BE'),ENV,dependencies);
      assert.equal(fake.state.lines[0].shipPromise,EU_PROMISE);
      // Back in the EU the FC is batch 1 stock again: no delivery date (hotfix a9b758b).
      assert.equal(fake.state.lines[0].deliveryBy,undefined);
      assert.equal(fake.state.lines[1].shipPromise,null);
      assert.ok(fake.state.lines.every(line=>line.shipRegion===undefined));
      assert.ok(written.every(update=>!update.attributes?.some(a=>a.key==='Import VAT and duties')));
    }
  });

  it('moves batch 1 FC stock to the March batch for an INT checkout and re-checks the cart once', async () => {
    const fake=shopify('BE',[euLine()]);
    const regions:Region[]=[];
    const first=await handleShopifyCartAction(checkoutRequest('CA'),ENV,actionDeps(fake,regions));
    assert.equal(first.headers.get('Location'),'/cart?check=market');
    assert.equal(fake.state.country,'CA');
    assert.equal(fake.state.lines[0].shipRegion,'INT');
    assert.match(fake.state.lines[0].shipPromise??'',new RegExp(DATES.ship));
    assert.equal(fake.state.lines[0].deliveryBy,DATES.int);
    const second=await handleShopifyCartAction(checkoutRequest('CA'),ENV,actionDeps(fake,regions));
    assert.equal(second.headers.get('Location'),CHECKOUT);
    assert.deepEqual(regions,['INT','INT']);
  });

  it('moves batch 1 FC stock to the March batch for a NEAR checkout and re-checks the cart once', async () => {
    const fake=shopify('BE',[euLine()]);
    const regions:Region[]=[];
    const first=await handleShopifyCartAction(checkoutRequest('GB'),ENV,actionDeps(fake,regions));
    assert.equal(first.headers.get('Location'),'/cart?check=market');
    assert.equal(fake.state.country,'GB');
    assert.equal(fake.state.lines[0].shipRegion,'NEAR');
    assert.match(fake.state.lines[0].shipPromise??'',new RegExp(DATES.ship));
    assert.equal(fake.state.lines[0].deliveryBy,DATES.int);
    const second=await handleShopifyCartAction(checkoutRequest('GB'),ENV,actionDeps(fake,regions));
    assert.equal(second.headers.get('Location'),CHECKOUT);
    assert.deepEqual(regions,['NEAR','NEAR']);
  });
});


it('an INT product add reprices the existing EU cart and moves its paid-stock line to the March batch', async () => {
  const fake=shopify('BE',[euLine()]);
  const req=new Request('https://opendrone.be/api/shopify/cart',{
    method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded',Origin:'https://opendrone.be','CF-IPCountry':'BE'},
    body:new URLSearchParams({sku:'OPENRX-LITE',qty:'1',country:'CA',response:'summary'}),
  });
  const result=await handleShopifyCartAction(req,ENV,{
    ...actionDeps(fake),
    addCartLines:async(_id,lines)=>{
      for(const line of lines) fake.state.lines.push(cartLine('added',line.merchandiseId,'OPENRX-LITE',line.attributes??[]));
      return fake.getCart();
    },
  });
  const summary=(await result.json()) as {subtotal:{currencyCode:string};lines:Array<{shipPromise:string}>};
  assert.equal(summary.subtotal.currencyCode,'CAD');
  assert.equal(fake.state.country,'CA');
  assert.equal(summary.lines.length,2);
  // INT takes the March batch only: the batch 1 FC line is refreshed to the March promise.
  assert.match(summary.lines[0].shipPromise,new RegExp(DATES.ship));
  assert.match(summary.lines[1].shipPromise,new RegExp(DATES.ship));
  assert.ok(fake.state.lines.every(line=>line.shipRegion==='INT'));
});

it('a NEAR product add reprices the existing EU cart and moves its paid-stock line to the March batch', async () => {
  const fake=shopify('BE',[euLine()]);
  const req=new Request('https://opendrone.be/api/shopify/cart',{
    method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded',Origin:'https://opendrone.be','CF-IPCountry':'BE'},
    body:new URLSearchParams({sku:'OPENRX-LITE',qty:'1',country:'GB',response:'summary'}),
  });
  const result=await handleShopifyCartAction(req,ENV,{
    ...actionDeps(fake),
    addCartLines:async(_id,lines)=>{
      for(const line of lines) fake.state.lines.push(cartLine('added',line.merchandiseId,'OPENRX-LITE',line.attributes??[]));
      return fake.getCart();
    },
  });
  const summary=(await result.json()) as {subtotal:{currencyCode:string};lines:Array<{shipPromise:string}>};
  assert.equal(summary.subtotal.currencyCode,'GBP');
  assert.equal(fake.state.country,'GB');
  assert.equal(summary.lines.length,2);
  assert.match(summary.lines[0].shipPromise,new RegExp(DATES.ship));
  assert.match(summary.lines[1].shipPromise,new RegExp(DATES.ship));
  assert.ok(fake.state.lines.every(line=>line.shipRegion==='NEAR'));
});

describe('the cart loader right after a Ship to switch (cart-replan.ts)', () => {
  const setCookies = (res: Response) => (res.headers.getSetCookie?.() ?? [res.headers.get('Set-Cookie') ?? '']).join('\n');
  it('the switch leaves the marker for the country it re-planned the cart for', async () => {
    const res = await handleCartCountry(switchRequest('BE'), ENV, switcher(shopify('US', [euLine()])));
    const cookies = setCookies(res);
    assert.match(cookies, /od_ship_country=BE;/);
    // Bound to the cart it re-planned: country + a tag of the cart id.
    assert.ok(cookies.includes(`od_cart_replanned=BE.${cartTag('gid://shopify/Cart/a')}; Path=/; Max-Age=15; HttpOnly; SameSite=Lax; Secure`), cookies);
  });
  it('drops Secure on http', async () => {
    const req = new Request('http://localhost:8799/api/shopify/cart-country', {
      method: 'POST',
      headers: {'Content-Type': 'application/x-www-form-urlencoded', Origin: 'http://localhost:8799'},
      body: new URLSearchParams({country: 'BE'}),
    });
    const cookies = setCookies(await handleCartCountry(req, ENV, switcher(shopify('US', [euLine()]))));
    assert.match(cookies, /od_cart_replanned=BE\.[0-9a-f]{8}; Path=\/; Max-Age=15; HttpOnly; SameSite=Lax(?!; Secure)/);
  });
  it('no marker when the cart is gone after the switch (summary null)', async () => {
    const fake = shopify('US', [euLine()]);
    let reads = 0;
    // The first read (the previous country) finds the cart; the re-price read finds none.
    const res = await handleCartCountry(switchRequest('BE'), ENV, {...switcher(fake), getCart: async () => (reads++ === 0 ? fake.getCart() : null)});
    assert.equal(res.status, 200);
    assert.doesNotMatch(setCookies(res), /od_cart_replanned/);
  });
  it('no marker for a country not sold direct, or without a cart', async () => {
    const shops = await handleCartCountry(switchRequest('FR'), ENV, switcher(shopify('BE', [euLine()])));
    assert.doesNotMatch(setCookies(shops), /od_cart_replanned/);
    const empty = await handleCartCountry(switchRequest('BE'), ENV, {...switcher(shopify('US', [euLine()])), getCartId: () => undefined});
    assert.doesNotMatch(setCookies(empty), /od_cart_replanned/);
  });
  it('re-plans on the switch catalog, never reading Shopify again, with the same result as a fresh read', async () => {
    const fake = shopify('US', [euLine()]);
    const res = await handleCartCountry(switchRequest('BE'), ENV, switcher(fake));
    const marker = cartReplannedFor(setCookies(res).split('\n').find((c) => c.startsWith('od_cart_replanned'))!.split(';')[0]);
    assert.deepEqual(marker, {country: 'BE', cart: cartTag('gid://shopify/Cart/a')});
    const cart = (await fake.getCart())!;
    let freshReads = 0;
    let recentReads = 0;
    const deps = {
      fresh: async (region: Region) => { freshReads += 1; return catalogFor(region); },
      recent: async (region: Region) => { recentReads += 1; return catalogFor(region); },
      setCountry: fake.setCountry, getCart: fake.getCart, updateCartLines: fake.updateCartLines,
      fetchPaymentMethods: async () => ['visa'],
    };
    const quote = shippingQuote('BE', REGISTRATIONS, 12);
    const reused = await planCartPage(cart, quote, ENV, marker, deps);
    assert.equal(reused.reused, true);
    assert.equal(freshReads, 0);
    assert.equal(recentReads, 1);
    const fresh = await planCartPage(cart, quote, ENV, null, deps);
    assert.equal(fresh.reused, false);
    assert.equal(freshReads, 1);
    // Same lines, same promises, no change to report, nothing written.
    assert.deepEqual(reused.cart, fresh.cart);
    assert.equal(reused.change, fresh.change);
    assert.deepEqual(reused.payments, ['visa']);
  });
  it('still rewrites a stale promise on the reused catalog (replanCart is unchanged)', async () => {
    // The cart says BE but a line still carries the US promise: the re-plan writes it back.
    const fake = shopify('US', [euLine()]);
    await handleCartCountry(switchRequest('US'), ENV, switcher(fake));
    fake.state.country = 'BE';
    const cart = (await fake.getCart())!;
    const plan = await planCartPage(cart, shippingQuote('BE', REGISTRATIONS, 12), ENV, {country: 'BE', cart: cartTag(cart.id)}, {
      fresh: async () => { throw new Error('no fresh read expected'); },
      recent: async (region: Region) => catalogFor(region),
      setCountry: fake.setCountry, getCart: fake.getCart, updateCartLines: fake.updateCartLines,
      fetchPaymentMethods: async () => [],
    });
    assert.equal(plan.reused, true);
    assert.equal(plan.cart.lines[0].shipPromise, EU_PROMISE);
    assert.equal(fake.state.lines[0].shipRegion, undefined);
  });
});

describe('switch marker binding (cart-replan.ts reuseSwitchCatalog)', () => {
  const plan = async (cart: ShopifyCart, destination: string, marker: {country: string; cart: string} | null) => {
    let fresh = 0;
    let recent = 0;
    const out = await planCartPage(cart, shippingQuote(destination, REGISTRATIONS, 12), ENV, marker, {
      fresh: async (region: Region) => { fresh += 1; return catalogFor(region); },
      recent: async (region: Region) => { recent += 1; return catalogFor(region); },
      fetchPaymentMethods: async () => [],
    });
    return {fresh, recent, reused: out.reused};
  };
  it('marker A, cart B, page destination C: fresh', async () => {
    const cart = (await shopify('DE', [euLine()]).getCart())!;
    assert.deepEqual(await plan(cart, 'BE', {country: 'US', cart: cartTag(cart.id)}), {fresh: 1, recent: 0, reused: false});
  });
  it('a marker for another cart id: fresh', async () => {
    const cart = (await shopify('BE', [euLine()]).getCart())!;
    assert.deepEqual(await plan(cart, 'BE', {country: 'BE', cart: cartTag('gid://shopify/Cart/other')}), {fresh: 1, recent: 0, reused: false});
    assert.deepEqual(await plan(cart, 'BE', {country: 'BE', cart: cartTag(cart.id)}), {fresh: 0, recent: 1, reused: true});
  });
  it('A -> B -> A within 15 s: each loader reuses only for the switch that set its marker', async () => {
    const fake = shopify('BE', [euLine()]);
    const marker = async (country: string) => {
      const res = await handleCartCountry(switchRequest(country), ENV, switcher(fake));
      const all = (res.headers.getSetCookie?.() ?? [res.headers.get('Set-Cookie') ?? '']).join('; ');
      return cartReplannedFor(all.split('; ').find((c) => c.startsWith('od_cart_replanned=')) ?? null);
    };
    const toUs = await marker('US');
    assert.equal(toUs?.country, 'US');
    assert.equal((await plan((await fake.getCart())!, 'US', toUs)).reused, true);
    const toBe = await marker('BE');
    assert.equal(toBe?.country, 'BE');
    // The newer marker is BE: a loader still planning US (a late request) reads fresh.
    assert.equal((await plan((await fake.getCart())!, 'US', toBe)).reused, false);
    assert.equal((await plan((await fake.getCart())!, 'BE', toBe)).reused, true);
    // The stale US marker no longer matches the cart's country.
    assert.equal((await plan((await fake.getCart())!, 'BE', toUs)).reused, false);
  });
});
