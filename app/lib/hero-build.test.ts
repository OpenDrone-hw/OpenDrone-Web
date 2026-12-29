import assert from 'node:assert/strict';
import fs from 'node:fs';
import {describe, it} from 'node:test';
import {parseBuilds, partHandle} from './build-recommendations.ts';
import {bySku, type Catalog} from './catalog.ts';
import {
  buildForPart,
  buildPartOff,
  buildTotal,
  fullBuildHref,
  heroBuildSelection,
  heroStack,
  resolveHeroBuilds,
  withBuildMotor,
  type HeroBuild,
} from './hero-build.ts';
import {requestedLines} from './shopify-cart-input.ts';

const config = parseBuilds(
  JSON.parse(
    fs.readFileSync(
      new URL('../../content/builds.json', import.meta.url),
      'utf8',
    ),
  ),
);

function catalog(): Catalog {
  const result: Catalog = {
    schema: 1,
    generated_at: '',
    max_age: 60,
    currency: 'EUR',
    prices_include_vat: true,
    shop_url: 'https://shop.example',
    cart_url: '/cart',
    add_url: '/api/shopify/cart',
    products: [],
  };
  for (const build of config.builds)
    for (const part of build.parts) {
      const handle = partHandle(config, part);
      let product = result.products.find((item) => item.handle === handle);
      if (!product) {
        product = {
          handle,
          title: handle,
          family: null,
          description: null,
          url: `/products/${handle}`,
          images: [],
          rating: null,
          variants: [],
        };
        result.products.push(product);
      }
      product.variants.push({
        sku: part.sku,
        title: part.sku,
        model: null,
        options: {Size: build.id},
        price: part.role === 'motors' ? 19.2 : 10.1,
        compare_price: null,
        currency: 'EUR',
        availability: 'preorder',
        ship_promise: null,
        image: null,
        url: product.url,
        cart_add_url: result.add_url,
      });
    }
  return result;
}

const all = (build: HeroBuild) => new Set(build.parts.map((part) => part.sku));
const sellable = () => true;

describe('hero build shopping guide', () => {
  it('links each motor winding to its own frame size', () => {
    const builds = resolveHeroBuilds(config, catalog());
    // A named alternative must not rely on its size coming first.
    const reversed = {...config, builds: [...config.builds].reverse()};
    for (const sku of ['OPENMOTOR-1604', 'OPENMOTOR-1604-4S']) {
      assert.equal(buildForPart(reversed, builds, sku, 'openmotor')?.size, '3');
    }
    for (const sku of ['OPENMOTOR-2306', 'OPENMOTOR-2306-4S']) {
      assert.equal(buildForPart(reversed, builds, sku, 'openmotor')?.size, '5');
    }
  });

  it('keeps the chosen winding, price and four motors from the product to the full build', () => {
    for (const [size, model, cells, primary, sku] of [
      ['3', '1604', '6S', 'OPENMOTOR-1604-4S', 'OPENMOTOR-1604'],
      ['5', '2306', '4S', 'OPENMOTOR-2306', 'OPENMOTOR-2306-4S'],
    ]) {
      const source = catalog();
      const {product, variant} = bySku(source, primary)!;
      product.variants.push({...variant, sku, title: cells, options: {Model: model, Cells: cells}, price: 20});
      const recipes = resolveHeroBuilds(config, source);
      const builds = withBuildMotor(recipes, sku);
      const build = builds.find((b) => b.size === size)!;
      const selection = heroBuildSelection(build, all(build), sellable);
      const motor = selection.parts.find((part) => part.role === 'motors')!;
      assert.equal(motor.url, `/products/openmotor?Model=${model}&Cells=${cells}`);
      assert.equal(selection.available, true);
      assert.equal(selection.total, 160.8);
      assert.deepEqual(buildTotal(selection.parts, 1, true), {now: 149.77, was: 160.8});
      assert.deepEqual(buildTotal(selection.parts, 1, false), {now: 160.8, was: 160.8});
      const lines = new URL(selection.href, 'https://example.com').searchParams.get('lines')!.split(',');
      assert.deepEqual(lines.filter((line) => line.startsWith('OPENMOTOR')), [`${sku}:4`]);
      const link = new URL(fullBuildHref(build.size, build.motorSku), 'https://example.com');
      assert.deepEqual(withBuildMotor(recipes, link.searchParams.get('motor')), builds);
      assert.equal(builds.find((b) => b.size !== size), recipes.find((b) => b.size !== size));
      assert.ok(recipes.some((b) => b.parts.some((part) => part.sku === primary)));
    }
  });

  it('prices several builds as the cart does: the better of quantity step and build discount', () => {
    const steps = {
      ...Object.fromEntries(['openfc-lite', 'openesc', 'openframe', 'openrx'].map((h) => [h, [{from: 10, off: 10, skus: null}, {from: 15, off: 15, skus: null}]])),
      openmotor: [{from: 40, off: 10, skus: null}, {from: 60, off: 15, skus: null}],
    };
    const {parts} = resolveHeroBuilds(config, catalog(), false, steps).find((b) => b.size === '5')!;
    const off = (role: string, quantity: number, discount = true) =>
      buildPartOff(parts.find((p) => p.role === role)!, parts, quantity, discount);
    // Nine builds: the build discount, not on receiver and propellers.
    assert.deepEqual([off('esc', 9), off('motors', 9), off('receiver', 9), off('props', 9)], [10, 10, 0, 0]);
    // Ten: the receiver has its own step. Fifteen: every step beats the build discount, no stacking.
    assert.deepEqual([off('esc', 10), off('receiver', 10), off('props', 10)], [10, 10, 0]);
    assert.deepEqual([off('esc', 15), off('motors', 15), off('receiver', 15), off('props', 15)], [15, 15, 15, 0]);
    assert.equal(off('esc', 1, false), 0);
    // Four boards at 10.10, motors 4 x 19.20, props 4 x 10.10.
    assert.deepEqual(buildTotal(parts, 10, true), {now: 1458.8, was: 1576});
  });

  it('blocks an unavailable chosen winding and ignores unlisted motor parameters', () => {
    const source = catalog();
    const sku = 'OPENMOTOR-2306-4S';
    const {product, variant} = bySku(source, 'OPENMOTOR-2306')!;
    for (const missing of [true, false]) {
      if (!missing) product.variants.push({...variant, sku, availability: 'sold_out'});
      const recipes = resolveHeroBuilds(config, source);
      const build = withBuildMotor(recipes, sku).find((b) => b.size === '5')!;
      assert.equal(build.parts.find((part) => part.role === 'motors')?.sku, sku);
      assert.equal(heroBuildSelection(build, all(build), sellable).available, false);
      assert.deepEqual(withBuildMotor(recipes, 'OPENMOTOR-2306-unknown'), recipes);
    }
  });

  it('selects matching frame, stack and receiver SKUs for each size', () => {
    const builds = resolveHeroBuilds(config, catalog());
    const three = builds.find((build) => build.size === '3')!;
    const five = builds.find((build) => build.size === '5')!;
    assert.deepEqual(
      three.parts.slice(0, 5).map((part) => [part.sku, part.quantity]),
      [
        ['OPENFC-LITE-2020', 1],
        ['OPENESC-2020', 1],
        ['OPENFRAME-3', 1],
        ['OPENMOTOR-1604-4S', 4],
        ['OPENRX-LITE-UFL', 1],
      ],
    );
    assert.deepEqual(
      five.parts.slice(0, 5).map((part) => [part.sku, part.quantity]),
      [
        ['OPENFC-LITE-3030', 1],
        ['OPENESC-3030', 1],
        ['OPENFRAME-5', 1],
        ['OPENMOTOR-2306', 4],
        ['OPENRX-MONO', 1],
      ],
    );
    assert.equal(
      three.parts.find((part) => part.role === 'props')?.sku,
      'ACC-PROP-3-HQ-T3X3X3',
    );
    // Receivers ship with their antenna: no build lists a separate one.
    assert.equal(
      [...three.parts, ...five.parts].some((part) => part.role === 'antenna'),
      false,
    );
    assert.match(five.parts[2].url, /Size=5-inch/);
  });

  it('submits all build lines through the existing cart input with four motors and an exact total', () => {
    const five = resolveHeroBuilds(config, catalog()).find(
      (build) => build.size === '5',
    )!;
    const selection = heroBuildSelection(five, all(five), sellable);
    const form = new FormData();
    new URL(selection.href, 'https://example.com').searchParams.forEach(
      (value, key) => form.append(key, value),
    );
    assert.deepEqual(requestedLines(form), [
      {sku: 'OPENFC-LITE-3030', quantity: 1},
      {sku: 'OPENESC-3030', quantity: 1},
      {sku: 'OPENFRAME-5', quantity: 1},
      {sku: 'OPENMOTOR-2306', quantity: 4},
      {sku: 'OPENRX-MONO', quantity: 1},
      {sku: 'ACC-PROP-5-HQ-5X43X3-V2S', quantity: 4},
    ]);
    assert.equal(selection.total, 157.6);
    assert.equal(selection.available, true);
    assert.equal(selection.complete, true);
    assert.equal(selection.showPrices, true);
    assert.equal(selection.notify, false);
  });

  it('shows no price or cart action while the shop is coming soon', () => {
    const five = resolveHeroBuilds(config, catalog()).find(
      (build) => build.size === '5',
    )!;
    const selection = heroBuildSelection(five, all(five), sellable, true);
    assert.equal(selection.total, null);
    assert.equal(selection.showPrices, false);
    assert.equal(selection.available, false);
    assert.equal(selection.notify, true);
    const open = heroBuildSelection(five, all(five), sellable, false);
    assert.equal(open.total, 157.6);
    assert.equal(open.notify, false);
  });

  it('keeps a missing receiver visible and blocks a complete build instead of substituting another receiver', () => {
    const source = catalog();
    const receiver = bySku(source, 'OPENRX-MONO')!.product;
    receiver.variants = receiver.variants.filter(
      (variant) => variant.sku !== 'OPENRX-MONO',
    );
    const build = resolveHeroBuilds(config, source).find(
      (item) => item.size === '5',
    )!;
    assert.equal(build.parts.length, 6);
    assert.equal(
      build.parts.find((part) => part.role === 'receiver')?.available,
      false,
    );
    const selection = heroBuildSelection(build, all(build), sellable);
    assert.equal(selection.available, false);
    assert.equal(selection.total, null);
  });

  it('honors sold-out variants and product status, allowing a subset only after explicit deselection', () => {
    const source = catalog();
    bySku(source, 'OPENFRAME-5')!.variant.availability = 'sold_out';
    const build = resolveHeroBuilds(config, source).find(
      (item) => item.size === '5',
    )!;
    const included = all(build);
    const allowed = (handle: string) => handle !== 'openmotor';
    assert.equal(heroBuildSelection(build, included, allowed).available, false);
    included.delete('OPENFRAME-5');
    assert.equal(heroBuildSelection(build, included, allowed).available, false);
    included.delete('OPENMOTOR-2306');
    const selection = heroBuildSelection(build, included, allowed);
    assert.equal(selection.available, true);
    assert.equal(selection.complete, false);
    assert.equal(selection.total, 70.7);
    assert.doesNotMatch(selection.href, /OPENFRAME|OPENMOTOR/);
  });

  it('does not offer an empty or mixed-currency selection', () => {
    const build = resolveHeroBuilds(config, catalog())[0];
    assert.equal(
      heroBuildSelection(build, new Set(), sellable).available,
      false,
    );
    build.parts[0].currency = 'USD';
    const selection = heroBuildSelection(build, all(build), sellable);
    assert.equal(selection.available, false);
    assert.equal(selection.total, null);
  });
});

describe('hero build ship mix', () => {
  const dated = 'ships early November 2026';
  const target = 'ships by 31 March 2027 if the target is reached by 15 December 2026';
  const withPromises = (map: (role: string) => string | null): HeroBuild => {
    const build = resolveHeroBuilds(config, catalog())[0];
    return {...build, parts: build.parts.map((part) => ({...part, shipPromise: map(part.role)}))};
  };
  it('flags a build that mixes a dated batch with funding targets', () => {
    const build = withPromises((role) => (role === 'flight-controller' || role === 'esc' ? dated : target));
    assert.equal(heroBuildSelection(build, all(build), sellable).shipMix, 'mixed');
  });
  it('names a build that only waits for targets, or only ships on a date', () => {
    const targets = withPromises(() => target);
    assert.equal(heroBuildSelection(targets, all(targets), sellable).shipMix, 'target');
    const dates = withPromises(() => dated);
    assert.equal(heroBuildSelection(dates, all(dates), sellable).shipMix, 'date');
  });
  it('judges only the ticked parts', () => {
    const build = withPromises((role) => (role === 'flight-controller' ? dated : target));
    const withoutFc = new Set(build.parts.filter((part) => part.role !== 'flight-controller').map((part) => part.sku));
    assert.equal(heroBuildSelection(build, withoutFc, sellable).shipMix, 'target');
  });

  it('offers the FC + ESC as a stack only while both ship on a dated promise', () => {
    const dated = (promise: string | null) => {
      const c = catalog();
      for (const product of c.products)
        for (const variant of product.variants) variant.ship_promise = promise;
      return resolveHeroBuilds(config, c).find((build) => build.size === '5')!;
    };
    const stack = heroStack(dated('ships early November 2026'))!;
    assert.deepEqual(stack.parts.map((part) => part.sku), ['OPENFC-LITE-3030', 'OPENESC-3030']);
    assert.equal(heroBuildSelection(stack, all(stack), sellable).total, 20.2);
    assert.equal(heroStack(dated('ships by 31 March 2027 if the target is reached by 30 November 2026')), null);
    assert.equal(heroStack(dated(null)), null);
    const soldOut = dated('ships early November 2026');
    soldOut.parts[1].available = false;
    assert.equal(heroStack(soldOut), null);
  });
});
