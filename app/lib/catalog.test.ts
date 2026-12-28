import {describe, it} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  byHandle,
  bySku,
  cartAddUrl,
  familyGroups,
  formatPrice,
  mapProductOptions,
  parseCatalog,
  selectVariant,
  setVariantOption,
  toCard,
  withQuantity,
  thirdPartyBrand,
  toCards,
  toProduct,
  type Catalog,
} from './catalog.ts';
import {applyCampaign, campaignSkus, parseCampaignConfig} from './preorder-campaign.ts';

// Run with:
//   node --experimental-strip-types --test app/lib/catalog.test.ts

const FIXTURE: Catalog = parseCatalog(
  JSON.parse(
    fs.readFileSync(
      new URL('../../test/fixtures/catalog.json', import.meta.url),
      'utf8',
    ),
  ),
);

describe('parseCatalog', () => {
  it('accepts the contract document', () => {
    assert.equal(FIXTURE.products.length, 2);
    assert.equal(FIXTURE.prices_include_vat, true);
  });

  it('rejects anything that is not a catalog', () => {
    assert.throws(() => parseCatalog(null));
    assert.throws(() => parseCatalog({products: []}));
    assert.throws(() => parseCatalog('<html>login</html>'));
  });
});

describe('lookups', () => {
  it('finds a product by handle', () => {
    assert.equal(byHandle(FIXTURE, 'openrx')?.title, 'OpenRX');
    assert.equal(byHandle(FIXTURE, 'nope'), null);
    assert.equal(byHandle(FIXTURE, null), null);
  });

  it('finds a variant by sku', () => {
    const hit = bySku(FIXTURE, 'OPENFC-LITE-3030');
    assert.equal(hit?.product.handle, 'openfc-lite');
    assert.equal(hit?.variant.price, 59.99);
    assert.equal(bySku(FIXTURE, 'NOPE'), null);
  });

  it('groups by family, preferring the local content family', () => {
    const groups = familyGroups(FIXTURE);
    const families = groups.map((g) => g.family);
    // openfc-lite has no Shopify product type; the content file supplies one.
    assert.ok(families.includes('ELRS Receiver') || families.includes(''));
    const total = groups.reduce((n, g) => n + g.products.length, 0);
    assert.equal(total, FIXTURE.products.length);
  });
});

describe('withQuantity', () => {
  it('sets the pieces of a one-SKU link and leaves a bundle link alone', () => {
    assert.equal(withQuantity('/api/shopify/cart?sku=OPENMOTOR-2306&qty=1&next=cart', 4), '/api/shopify/cart?sku=OPENMOTOR-2306&qty=4&next=cart');
    assert.equal(withQuantity('/api/shopify/cart?lines=A%3A1%2CB%3A1', 4), '/api/shopify/cart?lines=A%3A1%2CB%3A1');
  });
});

describe('cartAddUrl', () => {
  const add = '/api/shopify/cart';

  it('builds the single-line hand-off', () => {
    assert.equal(
      cartAddUrl(add, [{sku: 'OPENRX-GEMINI'}]),
      `${add}?sku=OPENRX-GEMINI&qty=1&next=cart`,
    );
  });

  it('builds the multi-line hand-off', () => {
    assert.equal(
      cartAddUrl(add, [
        {sku: 'OPENFC-LITE-3030', quantity: 1},
        {sku: 'OPENESC-3030', quantity: 2},
      ]),
      `${add}?lines=OPENFC-LITE-3030%3A1%2COPENESC-3030%3A2&next=cart`,
    );
  });

  it('carries mode and next', () => {
    const url = cartAddUrl(add, [{sku: 'A'}], {mode: 'set', next: 'checkout'});
    assert.ok(url.includes('mode=set'));
    assert.ok(url.endsWith('next=checkout'));
  });

  it('clamps quantities and line count, and drops empty skus', () => {
    assert.ok(cartAddUrl(add, [{sku: 'A', quantity: 999}]).includes('qty=50'));
    // Fifteen builds take sixty motors.
    assert.ok(cartAddUrl(add, [{sku: 'OPENMOTOR-2306', quantity: 60}]).includes('qty=60'));
    assert.ok(cartAddUrl(add, [{sku: 'A', quantity: 0}]).includes('qty=1'));
    assert.equal(cartAddUrl(add, [{sku: '   '}]), `${add}?next=cart`);
    const many = Array.from({length: 25}, (_, i) => ({sku: `S${i}`}));
    const lines = new URL(cartAddUrl(add, many), 'https://opendrone.be').searchParams.get('lines');
    assert.equal(lines?.split(',').length, 20);
  });
});

describe('toProduct', () => {
  const product = toProduct(FIXTURE, byHandle(FIXTURE, 'openrx')!);

  it('maps prices as money strings', () => {
    const gemini = product.variants.nodes.find(
      (v) => v.sku === 'OPENRX-GEMINI',
    )!;
    assert.deepEqual(gemini.price, {amount: '39.99', currencyCode: 'EUR'});
    assert.deepEqual(gemini.compareAtPrice, {
      amount: '49.99',
      currencyCode: 'EUR',
    });
  });

  it('drops a compare price that is not higher than the price', () => {
    const lite = product.variants.nodes.find((v) => v.sku === 'OPENRX-LITE')!;
    assert.equal(lite.compareAtPrice, null);
  });

  it('maps availability onto availableForSale and keeps the ship promise', () => {
    const bySkuMap = Object.fromEntries(
      product.variants.nodes.map((v) => [v.sku, v]),
    );
    assert.equal(bySkuMap['OPENRX-GEMINI'].availableForSale, true);
    assert.equal(
      bySkuMap['OPENRX-GEMINI'].shipPromise,
      'ships from early October 2026',
    );
    assert.equal(bySkuMap['OPENRX-LITE'].availableForSale, true);
    assert.equal(bySkuMap['OPENRX-MONO'].availableForSale, false);
  });

  it('carries the ready-made hand-off link per variant', () => {
    assert.equal(
      product.variants.nodes[0].cartAddUrl,
      '/api/shopify/cart?sku=OPENRX-GEMINI&qty=1',
    );
  });

  it('falls back to the template image when a variant has none', () => {
    const gemini = product.variants.nodes.find(
      (v) => v.sku === 'OPENRX-GEMINI',
    )!;
    assert.ok(gemini.image?.url.endsWith('openrx-1.png'));
  });

  it('keeps the house brand without a Shopify vendor and the vendor otherwise', () => {
    assert.equal(product.vendor, 'OpenDrone');
    const openrx = byHandle(FIXTURE, 'openrx')!;
    assert.equal(toProduct(FIXTURE, {...openrx, vendor: 'HQProp'}).vendor, 'HQProp');
  });

  it('computes the price range across variants', () => {
    assert.equal(product.priceRange.minVariantPrice.amount, '24.99');
    assert.equal(product.priceRange.maxVariantPrice.amount, '39.99');
  });

  it('keeps a published rating and drops an empty one', () => {
    assert.deepEqual(product.rating, {average: 4.5, count: 2});
    assert.equal(
      toProduct(FIXTURE, byHandle(FIXTURE, 'openfc-lite')!).rating,
      null,
    );
  });
});

describe('variant selection', () => {
  const product = toProduct(FIXTURE, byHandle(FIXTURE, 'openrx')!);

  it('honours ?Model=, case-insensitively', () => {
    assert.equal(
      selectVariant(product.variants.nodes, [{name: 'model', value: 'gemini'}])
        ?.sku,
      'OPENRX-GEMINI',
    );
  });

  it('switches both motor options without leaving old spellings or losing page params', () => {
    const query = new URLSearchParams('model=1604&cELLS=6S&country=BE&ref=a&ref=b');
    setVariantOption(query, 'Model', '2306');
    setVariantOption(query, 'Cells', '4S');
    assert.equal(query.toString(), 'country=BE&ref=a&ref=b&Model=2306&Cells=4S');
  });

  it('clears every alias of the changed option and leaves the other axis alone', () => {
    const query = new URLSearchParams('Model=1604&cells=6S&CELLS=6S&Cells=6S');
    setVariantOption(query, 'Cells', '4S');
    assert.equal(query.toString(), 'Model=1604&Cells=4S');
  });

  it('ignores page params that are not options', () => {
    assert.equal(
      selectVariant(product.variants.nodes, [
        {name: 'Model', value: 'Gemini'},
        {name: 'image', value: '1'},
        {name: 'country', value: 'US'},
      ])?.sku,
      'OPENRX-GEMINI',
    );
  });

  it('falls back to the first buyable variant', () => {
    assert.equal(
      selectVariant(product.variants.nodes, [{name: 'Model', value: 'Ghost'}])
        ?.sku,
      'OPENRX-GEMINI',
    );
    assert.equal(selectVariant([], [])?.sku, undefined);
  });

  it('maps the option model the selectors read', () => {
    const selected = toProduct(FIXTURE, byHandle(FIXTURE, 'openrx')!, [
      {name: 'Model', value: 'Lite'},
    ]);
    const options = mapProductOptions(selected);
    assert.equal(options.length, 1);
    assert.equal(options[0].name, 'Model');
    const values = Object.fromEntries(
      options[0].optionValues.map((v) => [v.name, v]),
    );
    assert.equal(values.Lite.selected, true);
    assert.equal(values.Gemini.selected, false);
    assert.equal(values.Gemini.exists, true);
    assert.equal(values.Mono.available, false);
    assert.equal(values.Gemini.variantUriQuery, 'Model=Gemini');
  });
});

describe('mapProductOptions with two axes', () => {
  // Part x Size, where one part comes in a single size for both frames.
  const base = FIXTURE.products[1];
  const variant = (sku: string, part: string, size: string) => ({
    ...base.variants[0],
    sku,
    title: `${part} / ${size}`,
    options: {Part: part, Size: size},
  });
  const spares = {
    ...base,
    handle: 'spares',
    variants: [
      variant('ARM-3', 'Arm', '3"'),
      variant('ARM-5', 'Arm', '5"'),
      variant('MID-3', 'Middle plate', '3"'),
      variant('MID-5', 'Middle plate', '5"'),
      variant('PAD', 'Battery pad', '3" and 5"'),
    ],
  };
  const options = (sel: Array<{name: string; value: string}>) =>
    Object.fromEntries(
      mapProductOptions(toProduct(FIXTURE, spares, sel)).map((o) => [
        o.name,
        Object.fromEntries(o.optionValues.map((v) => [v.name, v])),
      ]),
    );

  it('offers only the sizes the selected part has', () => {
    const arm = options([{name: 'Part', value: 'Arm'}, {name: 'Size', value: '5"'}]);
    assert.equal(arm.Size['3"'].exists, true);
    assert.equal(arm.Size['3" and 5"'].exists, false);
    const pad = options([{name: 'Part', value: 'Battery pad'}]);
    assert.deepEqual(
      Object.values(pad.Size).filter((v) => v.exists).map((v) => v.name),
      ['3" and 5"'],
    );
  });

  it('keeps the size when the part has it, else takes the part\'s first', () => {
    const arm5 = options([{name: 'Part', value: 'Arm'}, {name: 'Size', value: '5"'}]);
    assert.equal(arm5.Part['Middle plate'].variantUriQuery, 'Part=Middle+plate&Size=5%22');
    assert.equal(arm5.Part['Battery pad'].variantUriQuery, 'Part=Battery+pad&Size=3%22+and+5%22');
    const pad = options([{name: 'Part', value: 'Battery pad'}]);
    assert.equal(pad.Part.Arm.variantUriQuery, 'Part=Arm&Size=3%22');
  });
});

describe('cards', () => {
  it('maps every product to a card', () => {
    assert.equal(toCards(FIXTURE).length, 2);
    const card = toCard(FIXTURE, byHandle(FIXTURE, 'openfc-lite')!);
    assert.equal(card.handle, 'openfc-lite');
    assert.equal(card.priceRange.minVariantPrice.amount, '44.99');
    assert.equal(card.variants.nodes.length, 2);
  });
});

describe('formatPrice', () => {
  it('formats euro amounts', () => {
    assert.equal(formatPrice('39.99', 'EUR'), '€39.99');
    assert.equal(formatPrice(5, 'EUR'), '€5.00');
  });

  it('is empty for a missing amount', () => {
    assert.equal(formatPrice(null, 'EUR'), '');
    assert.equal(formatPrice('', 'EUR'), '');
  });
});

describe('campaign pricing', () => {
  it('never shows a struck-through price on a campaign SKU; the higher price is the price after', () => {
    const campaign = {
      ordered: 0, batch: 1, batchUnits: 250, batchOrdered: 0, paidStock: false,
      target: 250, targetOrdered: 0, targetReached: false, shipPromise: 'x', earlyPrice: true, tierUpTo: 100, tierLeft: 100,
      tierOff: 0.2, price: 39.99, nextPrice: 49.99, batches: [],
    };
    const withCampaign: Catalog = {
      ...FIXTURE,
      products: FIXTURE.products.map((p) => ({
        ...p,
        variants: p.variants.map((v) => (v.sku === 'OPENRX-GEMINI' ? {...v, campaign} : v)),
      })),
    };
    const gemini = toProduct(withCampaign, byHandle(withCampaign, 'openrx')!).variants.nodes.find(
      (v) => v.sku === 'OPENRX-GEMINI',
    )!;
    assert.equal(gemini.compareAtPrice, null);
    assert.equal(gemini.priceAfter?.amount, '49.99');
    const plain = toProduct(FIXTURE, byHandle(FIXTURE, 'openrx')!).variants.nodes.find(
      (v) => v.sku === 'OPENRX-GEMINI',
    )!;
    assert.equal(plain.compareAtPrice?.amount, '49.99');
    assert.equal(plain.priceAfter, null);
  });
});

describe('closed campaign SKUs', () => {
  const config = parseCampaignConfig({
    countFrom: '2026-09-21', endsOn: '2026-12-15', shipsBy: '2027-03-31',
    priceTiers: [{upTo: 100, off: 0.2}],
    pendingShips: 'ships by 31 March 2027 if the target is reached by 15 December 2026',
    skus: {'OPENRX-GEMINI': {batches: [{units: 250}]}},
    shipsWith: {'OPENRX-LITE': {sku: 'OPENRX-GEMINI'}},
  });
  const gemini = (catalog: Catalog) =>
    toProduct(catalog, byHandle(catalog, 'openrx')!).variants.nodes.filter((v) => v.sku === 'OPENRX-GEMINI' || v.sku === 'OPENRX-LITE');
  const preorder: Catalog = {
    ...FIXTURE,
    products: FIXTURE.products.map((p) => ({...p, variants: p.variants.map((v) => ({...v, availability: 'preorder' as const}))})),
  };

  it('shows no compare-at price for a listed SKU closed by unreadable counts or by endsOn', () => {
    for (const closed of [
      applyCampaign(preorder, config, null),
      applyCampaign(preorder, config, {}, new Date('2026-12-16T12:00:00Z')),
    ]) {
      const variants = gemini(closed);
      assert.ok(variants.length > 0);
      for (const v of variants) {
        assert.equal(v.campaign, null);
        assert.equal(v.compareAtPrice, null);
      }
    }
  });

  it('shows no compare-at price for a listed SKU applyCampaign left untouched', () => {
    const untouched = {...FIXTURE, campaign_skus: campaignSkus(config)};
    assert.ok(gemini(untouched).every((v) => v.compareAtPrice === null));
    // An unlisted SKU keeps a real compare-at price.
    assert.equal(gemini(FIXTURE).find((v) => v.sku === 'OPENRX-GEMINI')?.compareAtPrice?.amount, '49.99');
  });
});

describe('thirdPartyBrand', () => {
  it('names a third-party vendor and never the house brand', () => {
    assert.equal(thirdPartyBrand('HQProp'), 'HQProp');
    assert.equal(thirdPartyBrand(' Rubycon '), 'Rubycon');
    assert.equal(thirdPartyBrand('OpenDrone'), null);
    assert.equal(thirdPartyBrand('opendrone'), null);
    assert.equal(thirdPartyBrand(''), null);
    assert.equal(thirdPartyBrand(null), null);
  });
});

