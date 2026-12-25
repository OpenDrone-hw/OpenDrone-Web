import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {describe, it} from 'node:test';
import {MARKET_COLUMNS, marketDispatch, marketRows} from './markets.ts';
import {PREORDER_SHIPS_BY, shipByDate} from './geo-availability.ts';
import {regionFor} from './region.ts';
import {SHIPS_BY} from '../../test/ship-dates.ts';

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const table = (rows: ReturnType<typeof marketRows>) => rows.map((r) => [r.market, ...MARKET_COLUMNS.map(([key]) => r[key])]);

/**
 * /markets ("Where we ship") is generated from the region resolver and the
 * shipping data. The snapshot below is what the page says today; a change to
 * a market, a tax rule or a rate shows up here first.
 */
describe('/markets: generated from the region data', () => {
  it('the table compares rates without promising inventory across markets', () => {
    assert.deepEqual(MARKET_COLUMNS.map(([, title]) => title), ['Destination', 'Currency', 'Taxes', 'Shipping']);
    assert.deepEqual(table(marketRows(9.95)), [
      ['eu', 'EU countries (27)', 'EUR', 'VAT included', 'From Belgium, €8.50 to €39.95'],
      ['us', 'United States', 'USD', 'Duties included', 'Flat US$9.95'],
      ['import', 'United Kingdom, Switzerland and Norway', 'EUR', 'No EU VAT. Import taxes may apply on delivery.', 'From Belgium, rate at checkout'],
      ['world', 'Other destinations (181 countries)', 'EUR', 'No EU VAT. Import taxes may apply on delivery.', 'From Belgium, rate at checkout'],
      ['none', 'Countries not served yet (31)', '-', '-', 'Not yet'],
    ]);
  });

  it('the US row drops out while sales are closed', () => {
    assert.deepEqual(table(marketRows(null)), [
      ['eu', 'EU countries (27)', 'EUR', 'VAT included', 'From Belgium, €8.50 to €39.95'],
      ['import', 'United Kingdom, Switzerland and Norway', 'EUR', 'No EU VAT. Import taxes may apply on delivery.', 'From Belgium, rate at checkout'],
      ['world', 'Other destinations (181 countries)', 'EUR', 'No EU VAT. Import taxes may apply on delivery.', 'From Belgium, rate at checkout'],
      ['none', 'Countries not served yet (32)', '-', '-', 'Not yet'],
    ]);
  });

  it('every row agrees with the resolver for a country of that market', () => {
    const sample: Record<string, string> = {eu: 'DE', us: 'US', import: 'GB', world: 'AU'};
    for (const row of marketRows(9.95)) {
      if (row.market === 'none') continue;
      const region = regionFor(sample[row.market], 'choice', true);
      assert.equal(region.market, row.market);
      assert.equal(row.currency, region.currency);
    }
  });

  it('an EU country not approved for sale moves to "not served yet"', () => {
    // An empty registrations file: no EU country is approved for consumer sale.
    const rows = marketRows(9.95, {});
    assert.equal(rows.find((r) => r.market === 'eu'), undefined);
    assert.equal(rows.find((r) => r.market === 'none')!.who, 'Countries not served yet (58)');
  });

  it('limits dispatch times to eligible offers in the selected country', () => {
    const be = regionFor('BE', 'choice', true);
    assert.deepEqual(marketDispatch(be, 'stock'), {text: 'Orders from stock ship in days.', preorder: false});
    assert.equal(marketDispatch(be, 'preorder')?.text, `Pre-orders ship by ${SHIPS_BY.long}.`);
    assert.equal(marketDispatch(be, 'mixed')?.text, `Orders from stock ship in days. With a pre-order, we ship by ${SHIPS_BY.long}.`);
    for (const country of ['GB', 'US', 'AU']) {
      const region = regionFor(country, 'choice', true);
      assert.equal(marketDispatch(region, 'stock'), null);
      assert.equal(marketDispatch(region, 'mixed')?.text, `Pre-orders ship by ${SHIPS_BY.long}.`);
    }
  });

  it('makes no dispatch promise for unavailable offers or destinations', () => {
    assert.equal(marketDispatch(regionFor('BE', 'choice', true), null), null);
    for (const country of ['RU', 'US', 'PR', null]) {
      assert.equal(marketDispatch(regionFor(country, 'choice', false), 'mixed'), null);
    }
    assert.equal(marketDispatch(regionFor('DE', 'choice', true, {}), 'mixed'), null);
  });

  it('the ship-by date is the campaign one', () => {
    const config = JSON.parse(read('../../content/preorders.json')) as {shipsBy: string};
    assert.equal(PREORDER_SHIPS_BY, config.shipsBy);
    assert.equal(shipByDate('en'), SHIPS_BY.long);
  });
});

describe('/markets: dispatch estimate for the selected country', () => {
  it('stock ships in days only where stock can go; outside a campaign it goes everywhere served', () => {
    const be = regionFor('BE', 'choice', false);
    const gb = regionFor('GB', 'choice', false);
    assert.equal(marketDispatch(be, 'stock')?.text, 'Orders from stock ship in days.');
    assert.equal(marketDispatch(be, 'mixed')?.preorder, true);
    assert.equal(marketDispatch(gb, 'stock'), null);
    assert.equal(marketDispatch(gb, 'mixed')?.text, `Pre-orders ship by ${shipByDate('en')}.`);
    assert.equal(marketDispatch(gb, 'stock', true)?.text, 'Orders from stock ship in days.');
    assert.equal(marketDispatch(be, null), null);
  });
});

describe('/markets: wired into the site', () => {
  const page = read('../routes/markets.tsx');
  it('renders the generated rows, the wholesale line, the pre-order terms and the launch-list form', () => {
    assert.match(page, /const rows = marketRows\(usRate\);/);
    assert.match(page, /marketDispatch\(current, offers, Boolean\(root\?\.ordinaryShop\)\)/);
    assert.match(page, /to="\/wholesale"/);
    // Pre-order terms only with a pre-order estimate; the signup only for a settled, unserved destination.
    assert.match(page, /\{dispatch\?\.preorder \? \(\s*<li>\s*<Link prefetch="intent" to="\/preorder">/);
    assert.match(page, /\{!pending && !current\?\.shipping\.available \? \(\s*<section className="markets-notify"[^>]*>\s*<NewsletterSignup/);
    const copy = JSON.parse(read('../../content/copy/markets.json')) as Record<string, string>;
    assert.equal(copy.title, 'Where we ship');
    // States only what stays true: shops can apply, the link goes to /wholesale. No stock or ship claim.
    assert.equal(copy.wholesale_link, 'Apply for wholesale pricing');
    assert.equal(copy.notify_title, 'Not shipping to your country yet? Get notified.');
    for (const v of Object.values(copy)) assert.doesNotMatch(v, /—/, 'no em dashes');
  });
  it('is linked from the footer next to Shipping, the sitemap, and the price line\'s tax wording', () => {
    assert.match(read('../components/Footer.tsx'), /\{to: '\/shipping', copy: 'nav_shipping'\},\s+\{to: '\/markets', copy: 'nav_markets'\}/);
    assert.match(read('./sitemap-paths.ts'), /'\/markets'/);
    assert.match(read('../routes/products.$handle.tsx'), /<Link prefetch="intent" to="\/markets" className="product-buy-vat product-buy-vat-link">\{vatNote\}<\/Link>/);
  });
});
