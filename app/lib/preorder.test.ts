import {describe, it} from 'node:test';
import assert from 'node:assert/strict';
import {
  preorderNote,
  sharedPreorderNote,
  shipPromiseFor,
  variantPreorderNote,
} from './preorder.ts';
import {PRODUCT_CONTENT} from './product-content.ts';

// Run with:
//   node --experimental-strip-types --test app/lib/preorder.test.ts

describe('preorderNote', () => {
  it("is the product's own statusNote when the content file carries one", () => {
    assert.equal(preorderNote('openesc'), 'in stock in Belgium, ships to EU addresses');
  });

  it('names the batch, no date, for a product without a note', () => {
    assert.equal(preorderNote('openrx'), 'ships with batch 2');
    PRODUCT_CONTENT['__test-nonote'] = {
      ...PRODUCT_CONTENT.openesc,
      statusNote: undefined,
    };
    try {
      assert.equal(preorderNote('__test-nonote'), 'ships with batch 2');
      assert.equal(preorderNote('no-such-product'), 'ships with batch 2');
    } finally {
      delete PRODUCT_CONTENT['__test-nonote'];
    }
  });
});

describe("the catalog ship promise", () => {
  it("wins over the content file's note, and names the batch in place of its date", () => {
    assert.equal(preorderNote('openesc', 'ships by 31 March 2027'), 'ships with batch 2');
    assert.equal(preorderNote('openrx', 'in stock in Belgium, ships to EU addresses'), 'in stock in Belgium, ships to EU addresses');
  });

  it('falls through when the catalog carries none', () => {
    assert.equal(preorderNote('openesc', null), 'in stock in Belgium, ships to EU addresses');
    assert.equal(preorderNote('openesc', ''), 'in stock in Belgium, ships to EU addresses');
  });
});

describe('shipPromiseFor', () => {
  it('honours a closed SKU whose policy withdrew the promise', () => {
    // SHOPIFY_PREVIEW_POLICY_JSON sets shipPromise: null on every sold_out
    // SKU. `??` used to coalesce that null and republish the content file's
    // dispatch date on a storefront with no checkout.
    assert.equal(shipPromiseFor(null, 'ships from early October 2026'), null);
  });

  it("uses the catalog's word when the variant carries one", () => {
    assert.equal(
      shipPromiseFor('ships from early October 2026', 'ships in about 10 weeks'),
      'ships from early October 2026',
    );
  });

  it('falls back to the content note only when the variant has no opinion', () => {
    assert.equal(
      shipPromiseFor(undefined, 'ships in about 10 weeks'),
      'ships in about 10 weeks',
    );
    assert.equal(shipPromiseFor(undefined, undefined), null);
  });

  it('prints no promise while the shop is closed, and keeps it when open', () => {
    const promise = 'ships about 10 weeks after its target is reached';
    assert.equal(shipPromiseFor(promise, 'ships in about 10 weeks', false), null);
    assert.equal(shipPromiseFor(undefined, 'ships in about 10 weeks', false), null);
    assert.equal(shipPromiseFor(promise, undefined, true), promise);
    assert.equal(shipPromiseFor(promise), promise);
  });
});

describe('per-variant pre-order note', () => {
  const batch1 = {shipPromise: 'in stock in Belgium, ships to EU addresses'};
  const march = {
    shipPromise: 'ships by 31 March 2027',
  };

  it('uses each variant own promise, not the first variant', () => {
    assert.equal(variantPreorderNote('openfc-lite', batch1), batch1.shipPromise);
    assert.equal(variantPreorderNote('openfc-lite', march), 'ships with batch 2');
  });

  it('has no shared note when variants sit on different batches', () => {
    assert.equal(sharedPreorderNote('openfc-lite', [batch1, march]), null);
  });

  it('has a shared note when every variant agrees', () => {
    assert.equal(
      sharedPreorderNote('openfc-lite', [march, {...march}]),
      'ships with batch 2',
    );
  });
});
