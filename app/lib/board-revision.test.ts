import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {boardRevision, type PreorderRuns, type RevisionMap} from './board-revision.ts';

const PREORDERS = JSON.parse(fs.readFileSync('content/preorders.json', 'utf8')) as PreorderRuns & {cancelled?: string[]};
const REVISIONS = JSON.parse(fs.readFileSync('content/revisions.json', 'utf8')) as RevisionMap;

test('in-stock boards are batch 1, pre-orders batch 2', () => {
  for (const sku of ['OPENFC-LITE-2020', 'OPENFC-LITE-3030', 'OPENESC-2020', 'OPENESC-3030']) {
    assert.equal(boardRevision(PREORDERS, REVISIONS, sku, 'stock'), REVISIONS.skus[sku]['Batch 1']);
    assert.equal(boardRevision(PREORDERS, REVISIONS, sku, 'preorder'), REVISIONS.skus[sku]['Batch 2']);
  }
});

test('a receiver has no stock lane, its pre-order is batch 2', () => {
  assert.equal(boardRevision(PREORDERS, REVISIONS, 'OPENRX-MONO', 'stock'), null);
  assert.equal(boardRevision(PREORDERS, REVISIONS, 'OPENRX-MONO', 'preorder'), REVISIONS.skus['OPENRX-MONO']['Batch 2']);
});

test('every batch names its run, and every run of a SKU in the revision map has a revision', () => {
  for (const [sku, {batches}] of Object.entries(PREORDERS.skus)) {
    for (const batch of batches) {
      assert.match(batch.run ?? '', /^Batch [1-9][0-9]*$/, `${sku}: batch without run`);
      if (REVISIONS.skus[sku]) assert.ok(REVISIONS.skus[sku][batch.run!], `${sku}: no revision for ${batch.run}`);
    }
  }
  for (const [sku, runs] of Object.entries(REVISIONS.skus)) {
    assert.ok(PREORDERS.skus[sku], `${sku}: in revisions.json but not a campaign SKU`);
    for (const revision of Object.values(runs)) assert.match(revision, /^rev[0-9]+(\.[0-9]+)*$/);
  }
});

test('unknown SKU or run gives no revision', () => {
  assert.equal(boardRevision(PREORDERS, REVISIONS, 'OPENMOTOR-2306', 'preorder'), null);
  assert.equal(boardRevision(PREORDERS, REVISIONS, null, 'stock'), null);
});
