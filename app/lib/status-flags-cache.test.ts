import assert from 'node:assert/strict';
import {afterEach, describe, it} from 'node:test';
import {fetchStatusFlags, resetStatusFlagsMemo} from './roadmap-data.ts';

const realFetch = globalThis.fetch;
const realCaches = (globalThis as {caches?: unknown}).caches;

/** A location's Cache API: one map shared by every "isolate" in the test. */
function locationCache() {
  const kept = new Map<string, string>();
  const store = {
    async match(url: string) {
      const body = kept.get(url);
      return body === undefined ? undefined : new Response(body);
    },
    async put(url: string, res: Response) {
      kept.set(url, await res.text());
    },
  };
  (globalThis as {caches?: unknown}).caches = {default: store};
  return kept;
}

function github(failRepo?: string) {
  let calls = 0;
  globalThis.fetch = (async (input: string | URL | Request) => {
    calls += 1;
    const url = String(input);
    if (failRepo && url.includes(`/${failRepo}/`)) return new Response('', {status: 502});
    return Response.json({names: ['status-beta']});
  }) as typeof fetch;
  return () => calls;
}

afterEach(() => {
  globalThis.fetch = realFetch;
  (globalThis as {caches?: unknown}).caches = realCaches;
  resetStatusFlagsMemo();
});

describe('status flags location cache', () => {
  it('a new isolate answers from the copy another isolate shared', async () => {
    locationCache();
    const calls = github();
    const first = await fetchStatusFlags();
    const fanOut = calls();
    assert.ok(fanOut > 0);
    resetStatusFlagsMemo();
    assert.deepEqual(await fetchStatusFlags(), first);
    assert.equal(calls(), fanOut, 'no second GitHub fan-out');
  });

  it('does not share a fan-out where a repo did not answer', async () => {
    const kept = locationCache();
    github('OpenESC-20x20');
    const flags = await fetchStatusFlags();
    assert.ok(Object.keys(flags).length > 0, 'the other repos still answered');
    assert.equal(kept.size, 0);
  });
});
