import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {batchOnePromises, geoShipText} from './geo-availability.ts';

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const preorders = JSON.parse(read('../../content/preorders.json')) as Parameters<typeof batchOnePromises>[0];
const offer = read('../components/HeroStackOffer.tsx');

/** What useGeoShipText gives the stack card for a promise and a region; null leaves it to the ship chip's words. */
function stackTag(promise: string, region: 'eu' | 'intl' | 'fallback'): string | null {
  return batchOnePromises(preorders).has(promise) ? geoShipText(region, 'en') : null;
}

test('the stack card reads its ship text from useGeoShipText, the same source as the availability bar', () => {
  assert.match(offer, /import \{shipChipText, useGeoShipText\} from '~\/components\/ShipChip';/);
  const hook = offer.indexOf('const geoShips = useGeoShipText(stack?.parts[0]?.shipPromise);');
  const early = offer.indexOf('if (!stack) return null;');
  assert.ok(hook > 0 && hook < early, 'hook runs before the early return (rules of hooks)');
  assert.match(offer, /const ships = geoShips \?\? shipChipText\(stack\.parts\[0\]\.shipPromise\)\?\.text;/);
  assert.doesNotMatch(offer, /useEffect|useState/, 'no client-only state: the server render is the final text');
});

test('EU visitors see the in-stock line, non-EU the pre-order line, unknown country the ship chip', () => {
  const batch1 = 'in stock in Belgium, ships to EU addresses';
  assert.ok(batchOnePromises(preorders).has(batch1), 'the boards of the stack are batch 1 stock');
  assert.ok(batchOnePromises(preorders).has('ships late November 2026'), 'and so is a line sold under the earlier wording');
  assert.equal(stackTag(batch1, 'eu'), 'In stock in Belgium.');
  assert.equal(stackTag(batch1, 'intl'), 'Pre-order, ships with batch 2.');
  assert.equal(stackTag(batch1, 'fallback'), null);
});

test('a promise outside batch 1 takes the ship chip in every region', () => {
  const other = 'ships late January 2027';
  for (const region of ['eu', 'intl', 'fallback'] as const) assert.equal(stackTag(other, region), null);
});

test('the longer region line may wrap instead of overflowing the card', () => {
  assert.match(offer, /data-geo=\{geoShips \? '' : undefined\}/);
  assert.match(read('../styles/site-ui.css'), /\.hero-stack-ships\[data-geo\] \{[^}]*white-space: normal;/);
});
