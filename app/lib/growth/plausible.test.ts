import assert from 'node:assert/strict';
import {beforeEach, describe, it} from 'node:test';
import {PLAUSIBLE_SNIPPET, initPlausible, plausibleRevenue, trackEvent} from './plausible.ts';
import {trackCheckoutClick} from './checkout-beacon.ts';

type Fake = {plausible?: ((...args: unknown[]) => void) & Record<string, unknown>};

const store = new Map<string, string>();
const fakeWindow = {
  location: {search: '?ref=alice-fpv', pathname: '/products/openfc'},
  sessionStorage: {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
  },
} as unknown as Fake & Record<string, unknown>;
(globalThis as unknown as {window: unknown}).window = fakeWindow;

/** The queued calls, as the site script would replay them. */
function queue(): unknown[][] {
  return ((fakeWindow.plausible as unknown as {q?: unknown[][]})?.q ?? []).map((args) => Array.from(args));
}

describe('plausibleRevenue', () => {
  it('turns a Shopify money string into a number in major units', () => {
    assert.deepEqual(plausibleRevenue({amount: '58.40', currencyCode: 'EUR'}), {currency: 'EUR', amount: 58.4});
    assert.deepEqual(plausibleRevenue({amount: '2.10', currencyCode: 'eur'}, 3), {currency: 'EUR', amount: 6.3});
    assert.deepEqual(plausibleRevenue({amount: 12, currency: 'USD'}), {currency: 'USD', amount: 12});
  });

  it('drops a missing, zero or malformed value instead of recording 0', () => {
    assert.equal(plausibleRevenue(null), undefined);
    assert.equal(plausibleRevenue({amount: '0.0', currencyCode: 'EUR'}), undefined);
    assert.equal(plausibleRevenue({amount: '', currencyCode: 'EUR'}), undefined);
    assert.equal(plausibleRevenue({amount: 'abc', currencyCode: 'EUR'}), undefined);
    assert.equal(plausibleRevenue({amount: '5', currencyCode: ''}), undefined);
  });
});

describe('Plausible client', () => {
  beforeEach(() => {
    delete fakeWindow.plausible;
  });

  it('queues events on a stub that matches the documented snippet', () => {
    trackEvent('PDP View', {props: {product: 'openfc'}});
    assert.equal(typeof fakeWindow.plausible?.init, 'function');
    assert.deepEqual(queue(), [['PDP View', {props: {product: 'openfc'}}]]);
    // The inline snippet leaves an existing stub alone.
    new Function('window', 'plausible', PLAUSIBLE_SNIPPET)(fakeWindow, fakeWindow.plausible);
    assert.equal(queue().length, 1);
  });

  it('sends the cart subtotal as Checkout Click revenue, with the entry point', () => {
    trackCheckoutClick({amount: '58.40', currencyCode: 'EUR'}, 'dialog');
    trackCheckoutClick({amount: '58.40', currencyCode: 'EUR'}, 'cart');
    assert.deepEqual(queue(), [
      ['Checkout Click', {props: {source: 'other', ref: 'alice-fpv', entry: 'dialog'}, revenue: {currency: 'EUR', amount: 58.4}}],
      ['Checkout Click', {props: {source: 'other', ref: 'alice-fpv', entry: 'cart'}, revenue: {currency: 'EUR', amount: 58.4}}],
    ]);
  });

  it('sends Checkout Click without revenue when the subtotal is missing or zero', () => {
    trackCheckoutClick({amount: '0.0', currencyCode: 'EUR'}, 'cart');
    trackCheckoutClick(null, 'dialog');
    assert.deepEqual(
      queue().map(([, opts]) => opts),
      [{props: {source: 'other', ref: 'alice-fpv', entry: 'cart'}}, {props: {source: 'other', ref: 'alice-fpv', entry: 'dialog'}}],
    );
  });

  it('inits once with the first-touch props for every event, pageviews included', () => {
    new Function('window', 'plausible', PLAUSIBLE_SNIPPET.replace(/plausible\./g, 'window.plausible.'))(fakeWindow);
    initPlausible();
    const options = fakeWindow.plausible?.o as {customProperties: (name: string) => unknown};
    assert.deepEqual(options.customProperties('pageview'), {source: 'other', ref: 'alice-fpv'});
    assert.deepEqual(Object.keys(options), ['customProperties', 'transformRequest']);
    initPlausible();
    assert.equal(fakeWindow.plausible?.o, options);
  });

  describe('link events, as the site script hands them over before sending', () => {
    type Payload = {n: string; u: string; p?: Record<string, unknown>};
    /** What is sent for a payload, with the options the site inits the script with. */
    const sent = (payload: Payload): Payload | null => {
      trackEvent('PDP View');
      initPlausible();
      return (fakeWindow.plausible?.o as {transformRequest: (p: Payload) => Payload | null}).transformRequest(payload);
    };
    const click = (url: string): Payload => ({n: 'Outbound Link: Click', u: 'https://opendrone.be/account', p: {source: 'other', url}});

    it('does not send a click on a link to an order page', () => {
      for (const url of [
        'https://checkout.example/123/orders/0a1b2c/authenticate?key=not-a-real-key',
        'https://checkout.example/orders/1/authenticate?key=not-a-real-key',
        'https://shopify.example/123/account/orders/456',
      ]) assert.equal(sent(click(url)), null, url);
    });

    it('sends every other outbound link without the part after the question mark', () => {
      const urls = {
        'https://github.com/OpenDrone-hw/OpenFC?tab=readme&token=x?y#files': 'https://github.com/OpenDrone-hw/OpenFC',
        'https://track.example/#/search?itemCode=1&postalCode=3000': 'https://track.example/#/search',
        'https://shopify.example/123/account/orders?locale=en': 'https://shopify.example/123/account/orders',
        'https://github.com/OpenDrone-hw/OpenRX': 'https://github.com/OpenDrone-hw/OpenRX',
      };
      for (const [url, address] of Object.entries(urls)) assert.deepEqual(sent(click(url)), click(address));
    });

    it('leaves every other event as it is', () => {
      const pageview: Payload = {n: 'pageview', u: 'https://opendrone.be/?ref=alice-fpv', p: {source: 'other', ref: 'alice-fpv'}};
      assert.equal(sent(pageview), pageview);
      const bare: Payload = {n: 'pageview', u: 'https://opendrone.be/'};
      assert.equal(sent(bare), bare);
    });
  });
});
