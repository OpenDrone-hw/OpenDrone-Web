import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {afterEach, beforeEach, test} from 'node:test';
import {CHANGE_REPOS, CHANGE_TEXTS, changeCards, fetchChanges, resetChangesMemo, toProductChanges, type ProductChanges, type RawIssue} from './changes-data.ts';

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

const product = (over: Partial<ProductChanges>): ProductChanges => ({repo: 'A', name: 'OpenESC 30x30', href: '/products/openesc', issuesUrl: '', planned: [], fixed: [], released: [], ...over});
const shown = (n: number) => ({number: n, title: `GitHub title ${n}`, url: `https://github.com/OpenDrone-hw/A/issues/${n}`, revision: null});

test('a card is fixed once all its issues are, and says it in the words of content/changes.json', () => {
  const texts = {cards: [{part: 'openesc', issues: ['A#1', 'B#2'], name: 'OpenESC', text: 'Bigger solder pads', image: 'pads'}], hidden: []};
  const half = changeCards([product({fixed: [shown(1)]}), product({repo: 'B', planned: [shown(2)]})], texts);
  assert.deepEqual(half.map((c) => [c.text, c.state, c.image]), [['Bigger solder pads', 'planned', 'pads']]);
  const both = changeCards([product({fixed: [shown(1)]}), product({repo: 'B', fixed: [shown(2)]})], texts);
  assert.deepEqual(both.map((c) => c.state), ['fixed']);
  assert.deepEqual(changeCards([], texts), []);
});

test('a change without words keeps its GitHub title, a hidden one gets no card, fixed ones come first', () => {
  const cards = changeCards([product({planned: [shown(1)], fixed: [shown(2), shown(3)]})], {cards: [], hidden: ['A#3']});
  assert.deepEqual(cards.map((c) => [c.text, c.state, c.part, c.image]), [
    ['GitHub title 2', 'fixed', 'openesc', null],
    ['GitHub title 1', 'planned', 'openesc', null],
  ]);
});

test('content/changes.json: each issue stands once, in a repository on the page, and each picture exists', () => {
  const ids = [...CHANGE_TEXTS.cards.flatMap((c) => c.issues), ...CHANGE_TEXTS.hidden];
  assert.ok(CHANGE_TEXTS.cards.length > 0);
  assert.equal(new Set(ids).size, ids.length);
  for (const id of ids) assert.ok(CHANGE_REPOS.some((r) => r.repo === id.split('#')[0]), id);
  for (const c of CHANGE_TEXTS.cards) assert.ok(existsSync(new URL(`../../public/changes/${c.image}.webp`, import.meta.url)), c.image);
});
