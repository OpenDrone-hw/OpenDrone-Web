import assert from 'node:assert/strict';
import {readdirSync} from 'node:fs';
import {afterEach, beforeEach, test} from 'node:test';
import {CHANGE_REPOS, fetchChanges, resetChangesMemo, toChanges, type RawIssue} from './changes-data.ts';

const REPO = CHANGE_REPOS[0].repo;
const rev = (state: string) => ({title: 'rev3.4', state});
const issue = (number: number, over: Partial<RawIssue> = {}, repo: string = REPO): RawIssue => ({
  number,
  title: `t${number}`,
  html_url: `https://github.com/OpenDrone-hw/${repo}/issues/${number}`,
  state: 'open',
  milestone: rev('open'),
  ...over,
});
const answer = (items: RawIssue[], over = {}) => Response.json({total_count: items.length, incomplete_results: false, items, ...over});

const real = globalThis.fetch;
beforeEach(resetChangesMemo);
afterEach(() => {
  globalThis.fetch = real;
});

test('one entry per issue with a revision milestone, with the title of the issue', () => {
  const list = toChanges([
    issue(3),
    issue(1),
    issue(4, {milestone: null}),
    issue(6, {milestone: {title: 'later', state: 'open'}}),
    issue(2, {pull_request: {}}),
    issue(5, {}, 'Other'),
  ]);
  assert.deepEqual(list.map((c) => [c.id, c.title, c.name]), [
    [`${REPO}-1`, 't1', CHANGE_REPOS[0].name],
    [`${REPO}-3`, 't3', CHANGE_REPOS[0].name],
  ]);
});

test('the state is what GitHub says: open, closed, or closed on a revision that is on sale', () => {
  const closed = {state: 'closed', state_reason: 'completed'};
  const list = toChanges([
    issue(1),
    issue(2, {milestone: rev('closed')}),
    issue(3, {...closed, milestone: rev('closed')}),
    issue(4, closed),
    issue(5, {state: 'closed', state_reason: 'not_planned'}),
    issue(6, {state: 'closed', state_reason: 'duplicate'}),
  ]);
  assert.deepEqual(list.map((c) => [c.number, c.state]), [
    [4, 'fixed'],
    [1, 'planned'],
    [2, 'planned'],
    [3, 'released'],
  ]);
});

test('an entry has a picture when a file carries the name of its issue', () => {
  const list = toChanges([issue(1), issue(2)], {[`${REPO}-2`]: '/assets/x.webp'});
  assert.deepEqual(list.map((c) => c.image), [null, '/assets/x.webp']);
});

test('every picture is named <repo>-<issue number> of a repo on the page', () => {
  for (const file of readdirSync(new URL('../assets/changes/', import.meta.url))) {
    const [, repo] = /^(.+)-\d+\.webp$/.exec(file) ?? [];
    assert.ok(CHANGE_REPOS.some((r) => r.repo === repo), file);
  }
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
  assert.deepEqual(a.changes?.map((c) => c.number), [1]);
});

test('GitHub down: every request shows the snapshot with its date', async () => {
  globalThis.fetch = async () => {
    throw new Error('offline');
  };
  for (let i = 0; i < 3; i++) {
    const r = await fetchChanges();
    assert.match(r.asOf ?? '', /^\d+ \w+ 20\d\d$/);
    assert.ok(r.changes?.length);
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
  assert.deepEqual(r.changes?.map((c) => c.number), [99]);
});
