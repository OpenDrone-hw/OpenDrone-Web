import assert from 'node:assert/strict';
import {afterEach, beforeEach, test} from 'node:test';
import {CHANGE_REPOS, fetchChanges, leadIn, resetChangesMemo, toProductChanges, type RawIssue} from './changes-data.ts';

const R = CHANGE_REPOS[0];
const issue = (number: number, over: Partial<RawIssue> = {}): RawIssue => ({
  number,
  title: `t${number}`,
  html_url: `https://github.com/OpenDrone-hw/${R.repo}/issues/${number}`,
  state: 'open',
  labels: [{name: 'next-revision'}],
  ...over,
});
const rev = (state: string) => ({title: 'rev3.4', state});
const answer = (items: RawIssue[], over = {}) => Response.json({total_count: items.length, incomplete_results: false, items, ...over});

const real = globalThis.fetch;
beforeEach(resetChangesMemo);
afterEach(() => {
  globalThis.fetch = real;
});

test('keeps next-revision issues of the repo, drops pull requests', () => {
  const p = toProductChanges(R, [
    issue(3),
    issue(1),
    issue(4, {labels: [{name: 'question'}]}),
    issue(2, {pull_request: {}}),
    issue(5, {html_url: 'https://github.com/OpenDrone-hw/Other/issues/5'}),
  ]);
  assert.deepEqual(p.planned.map((i) => i.number), [1, 3]);
});

test('an open issue names its revision, unless that revision is already on sale', () => {
  const p = toProductChanges(R, [issue(1, {milestone: rev('open')}), issue(2, {milestone: rev('closed')}), issue(3), issue(4, {milestone: {title: 'later', state: 'open'}})]);
  assert.deepEqual(p.planned.map((i) => i.revision), ['rev3.4', null, null, null]);
});

test('closed: on sale only when the milestone is closed, declined ones are not listed', () => {
  const closed = {state: 'closed', state_reason: 'completed'};
  const p = toProductChanges(R, [
    issue(1, {...closed, milestone: rev('open')}),
    issue(2, {...closed, milestone: rev('closed')}),
    issue(3, closed),
    issue(4, {state: 'closed', state_reason: 'not_planned', milestone: rev('closed')}),
    issue(5, {state: 'closed', state_reason: 'duplicate'}),
  ]);
  assert.deepEqual(p.planned, []);
  assert.deepEqual(p.fixed.map((i) => [i.number, i.revision]), [[1, 'rev3.4'], [3, null]]);
  assert.deepEqual(p.released.map((i) => [i.number, i.revision]), [[2, 'rev3.4']]);
});

const KNOWN = [{name: 'known-issue'}, {name: 'next-revision'}];

test('a known issue stays listed after the fix, and only in that list', () => {
  const closed = {state: 'closed', state_reason: 'completed', labels: KNOWN};
  const p = toProductChanges(R, [
    issue(1, {labels: [{name: 'known-issue'}]}),
    issue(2, {...closed, milestone: rev('open')}),
    issue(3, {...closed, milestone: rev('closed')}),
    issue(4, {...closed, state_reason: 'not_planned', milestone: rev('open')}),
    issue(5, {...closed, state_reason: 'duplicate'}),
    issue(6, {labels: KNOWN, milestone: rev('closed')}),
  ]);
  assert.deepEqual(
    p.known.map((i) => [i.number, i.open, i.fixed, i.revision]),
    [[1, true, false, null], [2, false, true, 'rev3.4'], [3, false, true, 'rev3.4'], [4, false, false, null], [6, true, false, null]],
  );
  assert.deepEqual([p.planned, p.fixed, p.released], [[], [], []]);
});

test('known issues are listed worst first', () => {
  const graded = (n: number, ...names: string[]) => issue(n, {labels: ['known-issue', ...names].map((name) => ({name}))});
  const p = toProductChanges(R, [graded(1), graded(2, 'S3'), graded(3, 'S1'), graded(4, 'S3'), graded(5, 'S2')]);
  assert.deepEqual(p.known.map((i) => i.number), [3, 5, 2, 4, 1]);
});

test('reads what to do from the issue text, as plain words', () => {
  const body = [
    '**Symptom:** the OSD is blank.',
    '',
    '**Affected:** boards before `rev3.4`, see [#119](https://example.com/119)',
    'and the 20x20.',
    '',
    '**Workaround (until rev3.4):**',
    '- solder to `TP0`',
    '- set the port',
    '',
    '**Fix:**',
    '',
    'Later.',
  ].join('\r\n');
  assert.equal(leadIn(body, 'Affected'), 'boards before rev3.4, see #119 and the 20x20.');
  assert.equal(leadIn(body, 'Workaround'), 'solder to TP0 set the port');
  assert.equal(leadIn(body, 'Cause'), null);
  assert.equal(leadIn(body, 'Fix'), null);
});

test('a live read keeps what to do, not the issue text', async () => {
  globalThis.fetch = async () => answer([issue(1, {labels: KNOWN, body: '**Workaround:** use TP0.'}), issue(2, {body: '**Workaround:** none'})]);
  const r = await fetchChanges();
  assert.equal(r.products?.[0].known[0].workaround, 'use TP0.');
  assert.ok(!JSON.stringify(r).includes('**'));
});

test('OpenFC-Core is never listed', () => {
  assert.ok(!CHANGE_REPOS.some((r) => /core/i.test(r.repo)));
});

test('a live read has no date and is one request for every repo', async () => {
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    return answer([issue(1)]);
  };
  const [a, b] = await Promise.all([fetchChanges(), fetchChanges()]);
  assert.equal(calls, 1);
  assert.equal(a.asOf, null);
  assert.deepEqual(a, b);
  assert.equal(a.products?.length, CHANGE_REPOS.length);
});

test('GitHub down: every request shows the snapshot with its date', async () => {
  globalThis.fetch = async () => {
    throw new Error('offline');
  };
  for (let i = 0; i < 3; i++) {
    const r = await fetchChanges();
    assert.match(r.asOf ?? '', /^\d+ \w+ 20\d\d$/);
    assert.ok(r.products?.some((p) => p.planned.length));
  }
});

test('an incomplete search answer is not shown as current', async () => {
  globalThis.fetch = async () => answer([issue(1)], {incomplete_results: true});
  assert.ok((await fetchChanges()).asOf);
});

test('a later failure keeps the last good list and dates it', async (t) => {
  t.mock.timers.enable({apis: ['Date'], now: Date.UTC(2030, 0, 2, 12)});
  globalThis.fetch = async () => answer([issue(99)]);
  assert.equal((await fetchChanges()).asOf, null);
  t.mock.timers.setTime(Date.UTC(2030, 0, 3, 12));
  globalThis.fetch = async () => new Response('', {status: 403});
  const r = await fetchChanges();
  assert.equal(r.asOf, '2 January 2030');
  assert.deepEqual(r.products?.[0].planned.map((i) => i.number), [99]);
});
