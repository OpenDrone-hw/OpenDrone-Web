import {describe, it} from 'node:test';
import assert from 'node:assert/strict';
import {helpText, searchCards, searchTextFor, termRelevance, termWords} from './catalog-search.ts';
import {PRODUCT_CONTENT} from './product-content.ts';

// Run with:
//   node --experimental-strip-types --test app/lib/catalog-search.test.ts

describe('termWords', () => {
  it('reads Dutch motor words as motor', () => {
    assert.deepEqual(termWords('motoren'), ['motor']);
  });
  it('reads French motor words as motor', () => {
    assert.deepEqual(termWords('moteurs'), ['motor']);
    assert.deepEqual(termWords('moteur'), ['motor']);
  });
  it('reads Dutch receiver words as receiver', () => {
    assert.deepEqual(termWords('ontvanger'), ['receiver']);
    assert.deepEqual(termWords('ELRS ontvanger'), ['elrs', 'receiver']);
  });
  it('reads French receiver words, with or without accents', () => {
    assert.deepEqual(termWords('récepteur'), ['receiver']);
    assert.deepEqual(termWords('recepteurs'), ['receiver']);
  });
  it('reads châssis as frame', () => {
    assert.deepEqual(termWords('châssis'), ['frame']);
  });
  it('reads the Dutch and French flight controller words', () => {
    assert.deepEqual(termWords('vluchtcontroller'), ['flight', 'controller']);
    assert.deepEqual(termWords('contrôleur de vol'), ['flight', 'controller']);
  });
  it('reads regelaar and variateur as ESC', () => {
    assert.deepEqual(termWords('regelaar'), ['esc']);
    assert.deepEqual(termWords('variateur'), ['esc']);
  });
  it('keeps sizes, mount patterns and radio bands', () => {
    assert.deepEqual(termWords('5 inch motoren'), ['5inch', 'motor']);
    assert.deepEqual(termWords('5″ motor 2550KV'), ['5inch', 'motor', '2550kv']);
    assert.deepEqual(termWords('KV3800'), ['3800kv']);
    assert.deepEqual(termWords('20 x 20'), ['20x20']);
    assert.deepEqual(termWords('915 MHz'), ['sub-ghz']);
  });
});

describe('helpText', () => {
  it('translates before the help patterns see the term', () => {
    assert.equal(helpText('Vluchtcontroller'), 'flight controller');
    assert.equal(helpText('7 inch'), '7inch');
  });
});

describe('searchCards', () => {
  const card = (handle: string, title: string, productType: string, value?: string, name = title) => {
    const product = {handle, title, productType};
    return {title: name, product, aliases: value ? PRODUCT_CONTENT[handle].variants![value].aliases : undefined, searchText: searchTextFor(product, value)};
  };
  const cards = [
    card('openframe', 'OpenFrame', 'Frame', '5F', 'OpenFrame 5F'),
    card('openframe', 'OpenFrame', 'Frame', '3F', 'OpenFrame 3F'),
    card('openesc', 'OpenESC', 'ESC', '30×30', 'OpenESC 30x30'),
    card('hqprop-5x4-3x3-v2s-propeller-set-5-inch', 'HQProp 5x4.3x3 V2S propeller set, 5 inch', 'Propeller'),
    card('hqprop-t3x3x3-propeller-set-3-inch-t-mount', 'HQProp T3x3x3 propeller set, 3 inch T-mount', 'Propeller'),
  ];
  const found = (term: string) => searchCards(cards, term).map((c) => c.title);

  it('keeps the frame beside the propellers that carry the size in their name', () => {
    for (const term of ['5-inch', '5 inch', '5"']) {
      assert.deepEqual(found(term), ['OpenFrame 5F', 'HQProp 5x4.3x3 V2S propeller set, 5 inch'], term);
    }
    for (const term of ['3-inch', '3 inch', '3"']) {
      assert.deepEqual(found(term), ['OpenFrame 3F', 'HQProp T3x3x3 propeller set, 3 inch T-mount'], term);
    }
    assert.equal(termRelevance(cards[0], '5 inch'), 1);
  });
  it('finds a frame by its new and old name, and a family word still narrows', () => {
    assert.deepEqual(found('5F frame'), ['OpenFrame 5F']);
    assert.deepEqual(found('3" Freestyle'), ['OpenFrame 3F']);
    assert.deepEqual(found('5 inch propeller'), ['HQProp 5x4.3x3 V2S propeller set, 5 inch']);
  });
});
