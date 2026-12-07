import assert from 'node:assert/strict';
import {test} from 'node:test';
import {buyState, buyStateWords, type BuyStateInput} from './buy-state.ts';

const base: BuyStateInput = {status: 'live', paused: false, notDirect: false, available: true, campaign: null, geoInStock: false};

test('in stock sells as an order', () => {
  assert.deepEqual(buyState(base), {kind: 'order'});
});

test('a campaign with a ship date is a pre-order with that date', () => {
  assert.deepEqual(buyState({...base, status: 'preorder', campaign: {latestShip: '31 March 2027'}}), {kind: 'preorder', date: '31 March 2027'});
});

test('batch stock in the stock region sells as an order', () => {
  assert.deepEqual(buyState({...base, status: 'preorder', campaign: {latestShip: '31 March 2027'}, geoInStock: true}), {kind: 'order'});
  assert.deepEqual(buyState({...base, status: 'preorder', campaign: {inStock: true}}), {kind: 'order'});
});

test('everything that cannot be ordered now is later, most specific reason first', () => {
  assert.deepEqual(buyState({...base, status: 'idea'}), {kind: 'later', reason: 'idea'});
  assert.deepEqual(buyState({...base, status: 'development'}), {kind: 'later', reason: 'soon'});
  assert.deepEqual(buyState({...base, paused: true, available: false}), {kind: 'later', reason: 'paused'});
  assert.deepEqual(buyState({...base, notDirect: true}), {kind: 'later', reason: 'not_direct'});
  assert.deepEqual(buyState({...base, available: false}), {kind: 'later', reason: 'sold_out'});
  assert.deepEqual(buyState({...base, available: false, campaign: {latestShip: 'x'}}), {kind: 'later', reason: 'sold_out'});
});

test('words: one short label per state, a detail only where it adds something', () => {
  assert.equal(buyStateWords({kind: 'order'}).label, 'In stock');
  assert.equal(buyStateWords({kind: 'preorder', date: '31 March 2027'}).detail, 'Ships by 31 Mar 2027');
  assert.equal(buyStateWords({kind: 'later', reason: 'paused'}).label, 'Not in production');
  assert.equal(buyStateWords({kind: 'later', reason: 'paused'}).detail, null);
  assert.equal(buyStateWords({kind: 'later', reason: 'not_direct'}, 'Not available in Russia').label, 'Not available in Russia');
});
