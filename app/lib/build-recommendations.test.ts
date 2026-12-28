import assert from 'node:assert/strict';
import fs from 'node:fs';
import {describe, it} from 'node:test';
import {
  buildOf,
  buildSuggestionSpecs,
  cartBuild,
  cartSuggestionSpecs,
  extraSuggestionSpecs,
  fitsBuild,
  parseBuilds,
  resolveBuildSuggestions,
} from './build-recommendations.ts';
import {COMPAT_PARTS} from './cart-compat-data.ts';
import {findConflicts} from './cart-compat.ts';
import type {ProductCardFragment, ProductVariantFragment} from './product-shapes.ts';

const BUILDS = parseBuilds(
  JSON.parse(fs.readFileSync(new URL('../../content/builds.json', import.meta.url), 'utf8')),
);

describe('build of a SKU', () => {
  it('reads the size from sized parts only', () => {
    assert.equal(buildOf(BUILDS, 'OPENFC-LITE-2020'), '3-inch');
    assert.equal(buildOf(BUILDS, 'OPENFRAME-5'), '5-inch');
    assert.equal(buildOf(BUILDS, 'OPENMOTOR-1604'), '3-inch');
    assert.equal(buildOf(BUILDS, 'OPENMOTOR-1604-4S'), '3-inch');
    assert.equal(buildOf(BUILDS, 'OPENMOTOR-2306-4S'), '5-inch');
    assert.equal(buildOf(BUILDS, 'OPENRX-GEMINI'), null);
    assert.equal(buildOf(BUILDS, 'OPENRX-MONO'), null);
  });

  it('reads the build of a cart from its sized parts, none when they are of two sizes', () => {
    assert.equal(cartBuild(BUILDS, ['OPENRX-MONO', 'OPENESC-3030']), '5-inch');
    assert.equal(cartBuild(BUILDS, ['OPENRX-MONO', null]), null);
    assert.equal(cartBuild(BUILDS, ['OPENESC-2020', 'OPENFRAME-5']), null);
  });
});

describe('fitsBuild', () => {
  it('gives propellers and straps their size, and nothing that goes with both', () => {
    const fits = (sku: string) => fitsBuild(BUILDS, sku);
    assert.deepEqual(['ACC-PROP-5-HQ-J37', 'ACC-STRAP-20X220', 'OPENESC-3030'].map(fits), ['5-inch', '5-inch', '5-inch']);
    assert.deepEqual(['ACC-PROP-3-HQ-T3X2X3-DUR', 'ACC-STRAP-15X200', 'OPENMOTOR-1604-4S'].map(fits), ['3-inch', '3-inch', '3-inch']);
    assert.deepEqual(['OPENRX-LITE-UFL', 'ACC-ANT-T', 'ACC-CAP-470UF-50V'].map(fits), [null, null, null]);
  });
});

describe('cartSuggestionSpecs', () => {
  const offered = (...skus: string[]) =>
    cartSuggestionSpecs(BUILDS, skus.map((sku) => ({sku, handle: ''}))).map((p) => p.sku);

  it('offers the board that bolts to the one in the cart, whatever the frame or motors', () => {
    assert.deepEqual(offered('OPENFC-LITE-2020', 'OPENFRAME-5'), ['OPENESC-2020', 'OPENMOTOR-2306', 'OPENRX-MONO', 'ACC-PROP-5-HQ-5X43X3-V2S']);
    assert.deepEqual(offered('OPENMOTOR-2306', 'OPENESC-2020').slice(0, 2), ['OPENFC-LITE-2020', 'OPENFRAME-5']);
    assert.deepEqual(offered('OPENESC-3030', 'OPENMOTOR-2306').slice(0, 2), ['OPENFC-LITE-3030', 'OPENFRAME-5']);
  });

  it('offers no board or frame that does not fit: the 3F takes no 30x30 stack', () => {
    assert.deepEqual(offered('OPENFC-LITE-3030', 'OPENFRAME-3'), ['OPENMOTOR-1604-4S', 'OPENRX-LITE-UFL', 'ACC-PROP-3-HQ-T3X3X3']);
    assert.deepEqual(offered('OPENESC-3030', 'OPENMOTOR-1604'), ['OPENFC-LITE-3030', 'OPENRX-LITE-UFL', 'ACC-PROP-3-HQ-T3X3X3']);
  });

  it('never makes the cart warn about a part it offered', () => {
    const skus = Object.keys(COMPAT_PARTS);
    for (const a of skus) {
      for (const b of skus) {
        const parts = offered(a, b);
        const warned = findConflicts([a, b, ...parts], 'BE').filter((c) => parts.includes(c.a) || parts.includes(c.b));
        assert.deepEqual(warned, [], `${a} + ${b} offers ${parts.join(', ')}`);
      }
    }
  });

  it('completes one build from either half', () => {
    assert.deepEqual(offered('OPENFRAME-3').slice(0, 3), ['OPENFC-LITE-2020', 'OPENESC-2020', 'OPENMOTOR-1604-4S']);
    assert.deepEqual(offered('OPENESC-3030').slice(0, 3), ['OPENFC-LITE-3030', 'OPENFRAME-5', 'OPENMOTOR-2306']);
  });

  it('offers no board to a cart with boards of two sizes', () => {
    assert.deepEqual(offered('OPENFC-LITE-2020', 'OPENFC-LITE-3030'), []);
    assert.equal(offered('OPENFC-LITE-2020', 'OPENFC-LITE-3030', 'OPENFRAME-5').some((sku) => sku.startsWith('OPENESC')), false);
  });
});

describe('buildSuggestionSpecs', () => {
  it('treats a sibling motor variant as filling the motor role', () => {
    const specs = buildSuggestionSpecs(BUILDS, '3-inch', [{sku: 'OPENMOTOR-1604', handle: 'openmotor', quantity: 4}]);
    assert.ok(!specs.some((p) => p.role === 'motors'));
  });

  it('suggests four matching motors and a size-appropriate receiver', () => {
    const specs = buildSuggestionSpecs(BUILDS, '3-inch', [{sku: 'OPENFC-LITE-2020', handle: 'openfc-lite'}]);
    assert.deepEqual(
      specs.map(({sku, quantity}) => [sku, quantity]),
      [['OPENESC-2020', 1], ['OPENFRAME-3', 1], ['OPENMOTOR-1604-4S', 4], ['OPENRX-LITE-UFL', 1], ['ACC-PROP-3-HQ-T3X3X3', 4]],
    );
  });

  it('suggests props for the size and no antenna: receivers ship with one', () => {
    const specs = buildSuggestionSpecs(BUILDS, '5-inch', [{sku: 'OPENMOTOR-2306', handle: 'openmotor'}]);
    const props = specs.find((s) => s.role === 'props');
    assert.equal(props?.sku, 'ACC-PROP-5-HQ-5X43X3-V2S');
    assert.equal(props?.handle, 'hqprop-5x4-3x3-v2s-propeller-set-5-inch');
    assert.equal(props?.quantity, 4);
    assert.equal(specs.some((s) => s.role === 'antenna'), false);
    const three = buildSuggestionSpecs(BUILDS, '3-inch', [{sku: 'OPENFRAME-3', handle: 'openframe'}]);
    assert.equal(three.some((s) => s.role === 'antenna'), false);
    assert.equal(buildOf(BUILDS, 'ACC-PROP-3-HQ-T3X3X3'), '3-inch');
  });

  it('matches the final 5-inch CAD receiver', () => {
    const specs = buildSuggestionSpecs(BUILDS, '5-inch', [{sku: 'OPENFC-LITE-3030', handle: 'openfc-lite'}]);
    assert.equal(specs.find((s) => s.role === 'receiver')?.sku, 'OPENRX-MONO');
  });

  it('never suggests a role the cart already fills, whatever its size', () => {
    const cart = [
      {sku: 'OPENESC-2020', handle: 'openesc', variantTitle: '20×20'},
      {sku: 'OPENRX-LITE', handle: 'openrx', variantTitle: 'Lite'},
      {sku: 'OPENFC-LITE-2020', handle: 'openfc-lite', variantTitle: '20×20'},
    ];
    const specs = buildSuggestionSpecs(BUILDS, '5-inch', cart);
    assert.equal(specs.some((s) => ['esc', 'receiver', 'flight-controller'].includes(s.role)), false);
    assert.ok(specs.some((s) => s.role === 'frame'));
  });

  it('lets Shopify rank compatible parts without adding incompatible ones', () => {
    const ranked = buildSuggestionSpecs(
      BUILDS,
      '3-inch',
      [{sku: 'OPENFC-LITE-2020', handle: 'openfc-lite'}],
      ['openrx', 'openmotor', 'elsewhere'],
    );
    assert.deepEqual(ranked.map(({handle}) => handle), [
      'openrx',
      'openmotor',
      'openesc',
      'openframe',
      'hqprop-t3x3x3-propeller-set-3-inch-t-mount',
    ]);
    assert.ok(ranked.every(({sku}) => !sku.endsWith('3030') && !sku.endsWith('2306')));
  });

  it('rejects a build that uses an unknown role', () => {
    assert.throws(
      () => parseBuilds({roles: {}, builds: [{id: 'x', label: 'x', parts: [{role: 'esc', sku: 'A', quantity: 1}]}]}),
      /unknown role/,
    );
  });
});

function card(handle: string, sku: string, availableForSale = true): ProductCardFragment {
  const variant = {sku, availableForSale} as ProductVariantFragment;
  return {handle, variants: {nodes: [variant]}} as ProductCardFragment;
}

describe('resolveBuildSuggestions', () => {
  it('keeps only variants that exist, are for sale and pass the status gate', () => {
    const products = [card('openesc', 'OPENESC-2020'), card('openframe', 'OPENFRAME-3', false), card('openmotor', 'OPENMOTOR-1604')];
    const specs = buildSuggestionSpecs(BUILDS, '3-inch', [{sku: 'OPENFC-LITE-2020', handle: 'openfc-lite'}]);
    const out = resolveBuildSuggestions(products, specs, (handle) => handle !== 'openmotor');
    assert.deepEqual(out.map(({sku}) => sku), ['OPENESC-2020']);
  });
});

describe('extraSuggestionSpecs', () => {
  const skus = (cart: string[], exclude: string[] = []) =>
    extraSuggestionSpecs(BUILDS, cart.map((sku) => ({sku, handle: ''})), exclude).map((e) => e.sku);

  it('offers the spares of the size in the cart only', () => {
    assert.deepEqual(skus(['OPENFRAME-3']), ['ACC-STRAP-15X200', 'ACC-PROP-3-HQ-T3X2X3-DUR', 'ACC-FRM-ARM-3']);
    assert.deepEqual(skus(['OPENESC-3030']), ['ACC-STRAP-20X220']);
  });

  it('follows the frame or motors, not the board, when the two are of another size', () => {
    assert.deepEqual(skus(['OPENFC-LITE-3030', 'OPENFRAME-3']), ['ACC-STRAP-15X200', 'ACC-PROP-3-HQ-T3X2X3-DUR', 'ACC-FRM-ARM-3']);
    assert.deepEqual(skus(['OPENESC-3030', 'OPENMOTOR-1604']), ['ACC-STRAP-15X200', 'ACC-PROP-3-HQ-T3X2X3-DUR']);
    assert.deepEqual(skus(['OPENFC-LITE-2020', 'OPENMOTOR-2306']), ['ACC-STRAP-20X220', 'ACC-PROP-5-HQ-5X43X3-V2S']);
  });

  it('offers the spare antenna that matches the receiver', () => {
    assert.deepEqual(skus(['OPENRX-LITE-UFL']), ['ACC-ANT-T']);
    assert.deepEqual(skus(['OPENRX-MONO']), ['ACC-STRAP-20X220', 'ACC-ANT-DUAL-T']);
  });

  it('offers nothing around a receiver that is not in production', () => {
    assert.deepEqual(skus(['OPENRX-GEMINI']), []);
    assert.deepEqual(skus(['OPENRX-LITE']), []);
  });

  it('offers one strap per quad, never one per motor', () => {
    const strap = (cart: Array<[string, number]>) =>
      extraSuggestionSpecs(BUILDS, cart.map(([sku, quantity]) => ({sku, handle: '', quantity}))).find((e) =>
        e.sku.startsWith('ACC-STRAP'),
      )?.quantity;
    assert.equal(strap([['OPENFC-LITE-2020', 4]]), 4);
    assert.equal(strap([['OPENMOTOR-1604', 4]]), 1);
    assert.equal(strap([['OPENFRAME-5', 2], ['OPENMOTOR-2306', 8]]), 2);
    assert.equal(strap([['OPENFC-LITE-3030', 50]]), 10);
  });

  it('leaves out what the cart holds and what the build parts already offer', () => {
    assert.deepEqual(skus(['OPENFRAME-5', 'ACC-STRAP-20X220'], ['ACC-PROP-5-HQ-5X43X3-V2S']), ['ACC-FRM-ARM-5']);
  });
});
