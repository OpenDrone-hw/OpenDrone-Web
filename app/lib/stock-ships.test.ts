import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {describe, it} from 'node:test';
import {registerCopy} from './copy.ts';

/**
 * `stock_ships` in content/copy/preorder.json filled: every sentence about
 * stock follows it, the pre-order sentences do not. The other test files run
 * with the list empty and hold the usual words. Some sentences are built when
 * their module loads, so the words come first.
 */
registerCopy('preorder', {stock_ships: ['after New Year', 'na Nieuwjaar', 'après le Nouvel An']});
const {withStockShips} = await import('./stock-ships.ts');
const {geoBarText, geoShipText, shipByDate, GEO_BANNER_DISMISSED_KEY, GEO_BAR_SHORT, batchOnePromises, geoInStock} = await import('./geo-availability.ts');
const {marketDispatch} = await import('./markets.ts');
const {offerShippingDetails} = await import('./offer-policies.ts');
const {regionFor} = await import('./region.ts');
const {applyCampaign, parseCampaignConfig, shipLabelFromPromise} = await import('./preorder-campaign.ts');
const {assignBatches, batchPromiseMismatch} = await import('./preorder-fulfilment.ts');
const {lineAttributes, rederiveLines} = await import('./shopify-cart-action.ts');
const {mapShopifyCatalog} = await import('./shopify-storefront.ts');
const {bySku} = await import('./catalog.ts');
const {orderPromise} = await import('./accounts/customer-shopify.ts');
const {orderStatus} = await import('./accounts/order-display.ts');
const {choiceCatalogData, CHOICE_IDS, CHOICE_POLICY} = await import('./batch-choice-fixture.ts');

const read = (path: string) => JSON.parse(readFileSync(new URL(`../../content/${path}`, import.meta.url), 'utf8')) as Record<string, unknown>;
const FC = 'OPENFC-LITE-2020';
const FILE = parseCampaignConfig(read('preorders.json'));
const CAMPAIGN = parseCampaignConfig(withStockShips(read('preorders.json')));
const NEW = 'in stock in Belgium, ships to EU addresses after New Year';
const OLD = 'in stock in Belgium, ships to EU addresses within a week';
const LINE = [
  {key: 'Shipping', value: 'In stock in Belgium, ships after New Year.'},
  {key: '_ship_promise', value: NEW},
  {key: '_batch', value: `${FC}:1`},
];

describe('stock_ships: when an order from stock ships', () => {
  it('the file holds no words, or one text per language', () => {
    const words = read('copy/preorder.json').stock_ships as string[];
    assert.ok(Array.isArray(words) && (words.length === 0 || words.length === 3), 'use [] or [English, Dutch, French]');
    for (const word of words) assert.ok(word.trim(), 'use [] for the usual words');
  });

  it('the banner says it, on a phone too, and keeps the pre-order date', () => {
    assert.equal(geoBarText('eu', 'en', false, 'stock'), 'Orders from stock ship after New Year');
    assert.equal(geoBarText('eu', 'en', false, 'mixed'), `In-stock orders ship after New Year · Pre-orders ship by ${shipByDate('en')}`);
    assert.equal(geoBarText('eu', 'en', true, 'mixed'), 'In-stock orders ship after New Year');
    assert.equal(geoBarText('eu', 'nl', true, 'mixed'), 'Op voorraad, na Nieuwjaar verzonden');
    assert.equal(geoBarText('eu', 'nl', false, 'stock'), 'Op voorraad? Verzending na Nieuwjaar');
    assert.equal(geoBarText('eu', 'nl', false, 'mixed'), `Op voorraad, na Nieuwjaar verzonden · Pre-orders uiterlijk ${shipByDate('nl')}`);
    assert.equal(geoBarText('eu', 'fr', true, 'mixed'), 'En stock, envoi après le Nouvel An');
    assert.equal(geoBarText('eu', 'fr', false, 'stock'), 'Articles en stock expédiés après le Nouvel An');
    for (const region of ['intl', 'import'] as const) {
      assert.equal(geoBarText(region, 'en', false, 'mixed'), `Pre-orders ship by ${shipByDate('en')}`);
    }
  });

  it('a visitor who closed the banner before sees the new words', () => {
    assert.notEqual(GEO_BANNER_DISMISSED_KEY, 'od-availability-bar-v1');
  });

  it('the stock lines say it in each language', () => {
    assert.equal(geoShipText('eu', 'en'), 'In stock in Belgium, ships after New Year.');
    assert.equal(geoShipText('eu', 'nl'), 'Op voorraad in België, wordt na Nieuwjaar verzonden.');
    assert.equal(geoShipText('eu', 'fr'), 'En stock en Belgique, expédié après le Nouvel An.');
    assert.equal(GEO_BAR_SHORT.en.eu, 'In stock, ships after New Year');
    assert.equal(marketDispatch(regionFor('BE', 'choice', true), 'stock')?.text, 'Orders from stock ship after New Year.');
    assert.deepEqual(offerShippingDetails({currency: 'EUR', country: 'BE', usRate: null, inStock: true}), [], 'no handling time in days for search engines');
  });

  it('the short label of a stock promise says it too', () => {
    assert.equal(shipLabelFromPromise(NEW, 'short'), 'In stock, ships after New Year');
    assert.equal(shipLabelFromPromise(OLD, 'short'), 'In stock, ships within a week');
  });

  it('only the stock promises of the campaign change', () => {
    for (const [sku, {batches}] of Object.entries(CAMPAIGN.skus)) {
      batches.forEach((batch, i) => assert.equal(batch.ships, batch.inStock ? NEW : FILE.skus[sku].batches[i].ships, `${sku} batch ${i + 1}`));
    }
    const batchOne = batchOnePromises(FILE);
    for (const shipPromise of [NEW, OLD]) assert.equal(geoInStock('eu', {paidStock: true, shipPromise}, batchOne), true);
  });

  it('an order line saves it, a cart line from before gets it at checkout, and both stay batch 1', () => {
    const shop = mapShopifyCatalog(choiceCatalogData(), 'open-drone-test.myshopify.com', JSON.stringify(CHOICE_POLICY), '1', 'default', true);
    const catalog = applyCampaign(shop, CAMPAIGN, {}, new Date('2026-12-26T12:00:00Z'), 'EU');
    assert.deepEqual(lineAttributes(bySku(catalog, FC)!.variant), LINE);

    const money = {amount: '29.00', currencyCode: 'EUR'};
    const cart = (shipPromise: string) => ({
      id: 'cart', checkoutUrl: 'https://checkout.opendrone.be/', totalQuantity: 1, subtotal: money, total: money, country: 'BE',
      lines: [{
        id: 'line', merchandiseId: CHOICE_IDS[FC].buyNow, quantity: 1, title: 'OpenFC Lite', variantTitle: '20×20', handle: 'openfc-lite', sku: FC,
        image: null, selectedOptions: [], shipPromise, euStock: true, batch: `${FC}:1`, total: money,
      }],
    });
    assert.deepEqual(rederiveLines(cart(OLD), catalog, 'EU', false).refresh, [{id: 'line', quantity: 1, attributes: LINE}]);
    assert.deepEqual(rederiveLines(cart(NEW), catalog, 'EU', false).refresh, []);

    const order = {
      id: 'gid://shopify/Order/1', name: '#1', createdAt: '2026-12-26T12:00:00Z', tags: [], currencyCode: 'EUR',
      displayFinancialStatus: 'PAID', displayFulfillmentStatus: 'UNFULFILLED', cancelledAt: null, shippingAddress: {countryCodeV2: 'BE'},
      lineItems: {pageInfo: {hasNextPage: false}, nodes: [{id: 'l1', sku: FC, title: 'OpenFC Lite', variantTitle: '20×20 / Buy now', quantity: 1, currentQuantity: 1, customAttributes: LINE}]},
    } as unknown as Parameters<typeof batchPromiseMismatch>[0];
    const batches = assignBatches([order], FILE).get(order.id)!;
    assert.deepEqual(batches.map((b) => [b.sku, b.batch]), [[FC, 1]]);
    assert.equal(batchPromiseMismatch(order, batches, FILE), false);
  });

  it('the order page says it under an order from stock', () => {
    const promise = orderPromise({
      tags: ['eu-stock', `batch:${FC}:1`],
      lineItems: {nodes: [{sku: FC, title: 'OpenFC Lite', variantTitle: '20×20', currentQuantity: 1}]},
    } as unknown as Parameters<typeof orderPromise>[0], FILE);
    const order = {
      id: '1', name: '#1', createdAt: '2026-12-26T12:00:00Z', statusPageUrl: null, lines: [], total: null,
      fulfillmentStatus: 'UNFULFILLED', financialStatus: 'PAID', cancelled: false, isPreorder: false, promise,
    } as Parameters<typeof orderStatus>[0];
    assert.deepEqual(orderStatus(order), {tone: 'processing', label: 'Processing', note: 'Ships after New Year.'});
    assert.equal(orderStatus({...order, fulfillmentStatus: 'FULFILLED'}).note, null);
  });
});
