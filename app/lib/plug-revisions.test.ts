import {describe, it} from 'node:test';
import assert from 'node:assert/strict';
import type {RevisionMap} from './board-revision.ts';
import {plugChoices, plugsOf} from './plug-revisions.ts';
import {PRODUCT_CONTENT} from './product-content.ts';
import {readFileSync} from 'node:fs';

const revisions = JSON.parse(readFileSync('content/revisions.json', 'utf8')) as RevisionMap;

const fc = PRODUCT_CONTENT['openfc-lite']!;
const small = fc.variants!['20×20']!;
const pins = (name: string, set: ReturnType<typeof plugsOf>) =>
  set.find(({plug}) => plug.name === name)?.plug.pins?.map((p) => p.label).join(' ');

describe('plugs per board revision', () => {
  it('shows the board someone has: REV3.3 has a 6-pin GPS plug and 5 V on the serial plug', () => {
    const now = plugsOf(fc, '', 'rev3.4');
    const before = plugsOf(fc, '', 'rev3.3');
    assert.equal(pins('GPS plug', now), '4.5V GND RX TX');
    assert.equal(pins('GPS plug', before), '4.5V GND RX TX SDA SCL');
    assert.equal(pins('Serial plug', now), '4.5V GND RX TX');
    assert.equal(pins('Serial plug', before), '5V GND RX TX');
    // The rest stays, in the same order.
    assert.deepEqual(before.map(({plug}) => plug.name), now.map(({plug}) => plug.name));
    assert.deepEqual(before[0], now[0]);
  });

  it('points the studio at the words it shows', () => {
    const at = (path: string) => path.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown>)[k], fc);
    for (const rev of ['rev3.4', 'rev3.3']) {
      for (const {plug, base} of plugsOf(fc, '', rev)) assert.equal(at(base), plug, `${rev} ${base}`);
    }
    assert.ok(plugsOf(small, 'variants.20×20.', 'rev3.3').some(({base}) => base === 'variants.20×20.plugRevisions.before.0.plugs.0'));
  });

  it('shows the current plugs for a revision it does not know', () => {
    assert.deepEqual(plugsOf(fc, '', 'rev9.9'), plugsOf(fc, '', 'rev3.4'));
    assert.deepEqual(plugsOf({plugs: fc.plugs}, '', null).map(({plug}) => plug), fc.plugs);
  });

  it('names the batches of each revision, and offers no choice when there is one', () => {
    assert.deepEqual(plugChoices(fc, revisions, 'OPENFC-LITE-3030'), [
      {revision: 'rev3.4', runs: ['Batch 2']},
      {revision: 'rev3.3', runs: ['Batch 1']},
    ]);
    assert.deepEqual(plugChoices(small, revisions, null).map((c) => c.runs), [[], []]);
    assert.deepEqual(plugChoices({plugs: fc.plugs}, revisions, 'OPENFC-LITE-3030'), []);
  });

  it('the current plugs are those of the newest batch', () => {
    assert.equal(fc.plugRevisions?.current, revisions.skus['OPENFC-LITE-3030']['Batch 2']);
    assert.equal(small.plugRevisions?.current, revisions.skus['OPENFC-LITE-2020']['Batch 2']);
  });
});
