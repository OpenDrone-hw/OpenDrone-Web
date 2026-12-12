import assert from 'node:assert/strict';
import {test} from 'node:test';
import {CHANGE_REPOS, fetchChanges, toProductChanges} from './changes-data.ts';

test('keeps next-revision issues, splits open and closed, drops pull requests', () => {
  const p = toProductChanges(CHANGE_REPOS[0], [
    {number: 3, title: 'b', html_url: 'u3', state: 'closed', labels: [{name: 'next-revision'}]},
    {number: 1, title: 'a', html_url: 'u1', state: 'open', labels: [{name: 'next-revision'}]},
    {number: 4, title: 'question', html_url: 'u4', state: 'open', labels: [{name: 'question'}]},
    {number: 2, title: 'pr', html_url: 'u2', state: 'open', labels: [{name: 'next-revision'}], pull_request: {}},
  ]);
  assert.deepEqual(p.planned.map((i) => i.number), [1]);
  assert.deepEqual(p.done.map((i) => i.number), [3]);
  assert.equal(p.loaded, true);
});

test('a failed repo is marked unavailable', () => {
  const p = toProductChanges(CHANGE_REPOS[0], null);
  assert.equal(p.loaded, false);
  assert.equal(p.planned.length, 0);
});

test('OpenFC-Core is never listed', () => {
  assert.ok(!CHANGE_REPOS.some((r) => /core/i.test(r.repo)));
});

test('GitHub down: every request, not only the first, falls back to the snapshot', async () => {
  const real = globalThis.fetch;
  globalThis.fetch = async () => {
    throw new Error('offline');
  };
  try {
    for (let i = 0; i < 3; i++) {
      const all = await fetchChanges();
      assert.ok(all.every((p) => p.loaded), `request ${i + 1}`);
    }
  } finally {
    globalThis.fetch = real;
  }
});
