import assert from 'node:assert/strict';
import {test} from 'node:test';
import {BUILD_DISCOUNT_OFF, buildDiscountCodes, buildRowPrice, completeBuild, isBuildCode, missingForBuild} from './build-discount.ts';

const core3 = [
  {sku: 'OPENFC-LITE-2020', quantity: 1},
  {sku: 'OPENESC-2020', quantity: 1},
  {sku: 'OPENFRAME-3', quantity: 1},
  {sku: 'OPENMOTOR-1604-4S', quantity: 4},
];

test('10% off, for the flight controller, ESC, frame and four motors of one size', () => {
  assert.equal(BUILD_DISCOUNT_OFF, 0.1);
  assert.equal(completeBuild(core3), '3-inch');
  // Receiver and props are not needed.
  assert.equal(completeBuild([...core3, {sku: 'OPENRX-MONO', quantity: 1}]), '3-inch');
  assert.equal(completeBuild([
    {sku: 'OPENFC-LITE-3030', quantity: 1}, {sku: 'OPENESC-3030', quantity: 1}, {sku: 'OPENFRAME-5', quantity: 1}, {sku: 'OPENMOTOR-2306', quantity: 4},
  ]), '5-inch');
});

test('a row shows 10% off only for a discounted part of a whole build', () => {
  assert.equal(buildRowPrice('esc', 81, 1, true), 72.9);
  assert.equal(buildRowPrice('motors', 33, 4, true), 118.8);
  assert.equal(buildRowPrice('receiver', 37, 1, true), 37);
  assert.equal(buildRowPrice('esc', 81, 1, false), 81);
  // Shopify rounds each piece: 22.55 less 10% is 20.30.
  assert.equal(buildRowPrice('motors', 22.55, 4, true), 81.2);
});

test('either motor of the size counts, and four units may be mixed', () => {
  assert.equal(completeBuild([...core3.slice(0, 3), {sku: 'OPENMOTOR-1604', quantity: 4}]), '3-inch');
  assert.equal(completeBuild([...core3.slice(0, 3), {sku: 'OPENMOTOR-1604', quantity: 2}, {sku: 'OPENMOTOR-1604-4S', quantity: 2}]), '3-inch');
});

test('no build: a part missing, three motors, or parts of two sizes', () => {
  assert.equal(completeBuild(core3.slice(1)), null);
  assert.equal(completeBuild([...core3.slice(0, 3), {sku: 'OPENMOTOR-1604-4S', quantity: 3}]), null);
  assert.equal(completeBuild([{sku: 'OPENFC-LITE-3030', quantity: 1}, ...core3.slice(1)]), null);
  assert.equal(completeBuild([]), null);
});

test('the cart hint names what the nearest build still misses', () => {
  const near = missingForBuild(core3.slice(0, 2));
  assert.equal(near?.id, '3-inch');
  assert.deepEqual(near?.missing, [{sku: 'OPENFRAME-3', quantity: 1}, {sku: 'OPENMOTOR-1604-4S', quantity: 4}]);
  // Two of the four motors in the cart: two more of the same.
  assert.deepEqual(missingForBuild([...core3.slice(0, 3), {sku: 'OPENMOTOR-1604', quantity: 2}])?.missing, [{sku: 'OPENMOTOR-1604', quantity: 2}]);
  assert.equal(missingForBuild(core3), null);
  assert.equal(missingForBuild([{sku: 'OPENRX-MONO', quantity: 1}]), null);
});

test('the code is added for a whole build and taken out otherwise; never beside a retailer code; others kept', () => {
  const code = 'BUILD-X7Q';
  assert.deepEqual(buildDiscountCodes([], code, true, false), [code]);
  assert.deepEqual(buildDiscountCodes([{code: 'WELCOME5'}], code, true, false), ['WELCOME5', code]);
  assert.equal(buildDiscountCodes([{code: 'build-x7q'}], code, true, false), null);
  assert.deepEqual(buildDiscountCodes([{code: 'WELCOME5'}, {code}], code, false, false), ['WELCOME5']);
  assert.deepEqual(buildDiscountCodes([{code: 'WS25-SHOP'}, {code}], code, true, true), ['WS25-SHOP']);
  assert.equal(buildDiscountCodes([], code, false, false), null);
  // No secret: no build discount, the cart's codes are never touched.
  assert.equal(buildDiscountCodes([{code: 'WELCOME5'}], undefined, true, false), null);
  assert.ok(isBuildCode('build-x7q', code));
  assert.ok(!isBuildCode('WELCOME5', code));
});

test('the cart sync writes the codes only when they change, and survives a failed write', async () => {
  const {syncBuildDiscount} = await import('./shopify-cart-action.ts');
  const writes: string[][] = [];
  const set = async (_id: string, codes: string[]) => { writes.push(codes); };
  assert.equal(await syncBuildDiscount({id: 'c', lines: core3 as never, discountCodes: []}, 'BUILD-X', set), true);
  assert.deepEqual(writes, [['BUILD-X']]);
  assert.equal(await syncBuildDiscount({id: 'c', lines: core3 as never, discountCodes: [{code: 'BUILD-X', applicable: true}]}, 'BUILD-X', set), false);
  assert.equal(await syncBuildDiscount({id: 'c', lines: core3.slice(1) as never, discountCodes: [{code: 'BUILD-X', applicable: true}]}, 'BUILD-X', set), true);
  assert.deepEqual(writes[1], []);
  const errors: string[] = [];
  assert.equal(await syncBuildDiscount({id: 'c', lines: core3 as never, discountCodes: []}, 'BUILD-X', async () => { throw new Error('down'); }, (m) => errors.push(m)), false);
  assert.match(errors[0], /down/);
});
