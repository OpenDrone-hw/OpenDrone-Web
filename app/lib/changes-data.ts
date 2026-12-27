/**
 * /changes: one entry per GitHub issue that has a revision milestone (`rev3.4`),
 * on each public product repo. Title, state and revision come from GitHub, no
 * label is read. The only thing added by hand is an optional picture:
 * app/assets/changes/<repo>-<issue number>.webp, square.
 *
 * One GitHub search (GITHUB_STATUS_TOKEN, read-only) answers for every repo, so
 * the page is never part live and part old: the read works for all or for none.
 * Kept 10 minutes per isolate and per location (Cache API). A failed read shows
 * the last good list, else the committed snapshot (npm run sync:changes), and
 * the page names its date; the next read is tried after 2 minutes.
 *
 * An issue closes when its check passed; the milestone closes when that
 * revision is on sale.
 */
/** Only these repos are listed, whatever the token can read. `sku` is the shop photo an entry without its own picture shows. */
export const CHANGE_REPOS = [
  {repo: 'OpenFrame-5F', name: 'OpenFrame 5F', part: 'openframe', sku: 'OPENFRAME-5'},
  {repo: 'OpenFrame-3F', name: 'OpenFrame 3F', part: 'openframe', sku: 'OPENFRAME-3'},
  {repo: 'OpenFC-Lite', name: 'OpenFC Lite 30×30', part: 'openfc-lite', sku: 'OPENFC-LITE-3030'},
  {repo: 'OpenFC-Lite-Mini', name: 'OpenFC Lite 20×20', part: 'openfc-lite', sku: 'OPENFC-LITE-2020'},
  {repo: 'OpenESC-30x30', name: 'OpenESC 30×30', part: 'openesc', sku: 'OPENESC-3030'},
  {repo: 'OpenESC-20x20', name: 'OpenESC 20×20', part: 'openesc', sku: 'OPENESC-2020'},
  {repo: 'OpenMotor', name: 'OpenMotor', part: 'openmotor', sku: 'OPENMOTOR-2306'},
  {repo: 'OpenRX-Mono', name: 'OpenRX Mono', part: 'openrx', sku: 'OPENRX-MONO'},
  {repo: 'OpenRX-Gemini', name: 'OpenRX Gemini', part: 'openrx', sku: 'OPENRX-GEMINI'},
  {repo: 'OpenRX-Lite', name: 'OpenRX Lite', part: 'openrx', sku: 'OPENRX-LITE'},
  {repo: 'OpenRX-Lite-UFL', name: 'OpenRX Lite U.FL', part: 'openrx', sku: 'OPENRX-LITE-UFL'},
] as const;

/** `planned`: the issue is open. `fixed`: closed, its revision is not on sale yet. `released`: closed, and it is. */
export type ChangeState = 'planned' | 'fixed' | 'released';
export type Change = {
  /** `OpenFC-Lite-72`: the issue, and the name of its picture. */
  id: string;
  number: number;
  title: string;
  url: string;
  state: ChangeState;
  name: string;
  part: string;
  sku: string;
  image: string | null;
};

export type RawIssue = {
  number: number;
  title: string;
  html_url: string;
  state: string;
  state_reason?: string | null;
  milestone?: {title: string; state: string} | null;
  pull_request?: unknown;
};
export type ChangeList = {at: number; issues: RawIssue[]};

/** Picture per issue, by file name. Empty under node:test, which has no bundler. */
const PICTURES: Record<string, string> = import.meta.env
  ? Object.fromEntries(
      Object.entries(import.meta.glob<string>('../assets/changes/*.webp', {eager: true, query: '?url', import: 'default'})).map(([file, url]) => [
        file.slice(file.lastIndexOf('/') + 1, -'.webp'.length),
        url,
      ]),
    )
  : {};

const STATE_ORDER: ChangeState[] = ['fixed', 'planned', 'released'];
const REVISION = /^rev\d/i;

const repoOf = (i: RawIssue) => i.html_url.split('/')[4];

/** Pure: one entry per issue with a revision, in the order of the page. Issues closed as not planned or duplicate changed nothing. */
export function toChanges(raw: RawIssue[], pictures: Record<string, string> = PICTURES): Change[] {
  const changes = CHANGE_REPOS.flatMap(({repo, name, part, sku}) =>
    raw
      .filter((i) => repoOf(i) === repo && !i.pull_request && REVISION.test(i.milestone?.title ?? ''))
      .filter((i) => i.state === 'open' || (i.state_reason !== 'not_planned' && i.state_reason !== 'duplicate'))
      .sort((a, b) => a.number - b.number)
      .map((i): Change => {
        const id = `${repo}-${i.number}`;
        const state = i.state === 'open' ? 'planned' : i.milestone?.state === 'closed' ? 'released' : 'fixed';
        return {id, number: i.number, title: i.title, url: i.html_url, state, name, part, sku, image: pictures[id] ?? null};
      }),
  );
  return changes.sort((a, b) => STATE_ORDER.indexOf(a.state) - STATE_ORDER.indexOf(b.state));
}

/** Every issue with a milestone in the listed repos, or null when GitHub did not give the whole list. */
export async function readIssues(token?: string): Promise<RawIssue[] | null> {
  const issues: RawIssue[] = [];
  const query = encodeURIComponent('org:OpenDrone-hw is:issue milestone:*');
  try {
    for (let page = 1; page <= 10; page++) {
      const res = await fetch(`https://api.github.com/search/issues?q=${query}&sort=created&order=asc&per_page=100&page=${page}`, {
        headers: {
          'User-Agent': 'opendrone-store-changes',
          Accept: 'application/vnd.github+json',
          ...(token ? {Authorization: `Bearer ${token}`} : {}),
        },
        signal: AbortSignal.timeout(3500),
      });
      if (!res.ok) {
        console.warn(`[changes] GitHub answered ${res.status}`);
        return null;
      }
      const data = (await res.json()) as {total_count: number; incomplete_results: boolean; items: RawIssue[]};
      if (data.incomplete_results) return null;
      issues.push(...data.items);
      if (issues.length >= data.total_count) {
        const listed = new Set<string>(CHANGE_REPOS.map((r) => r.repo));
        return issues.filter((i) => listed.has(repoOf(i))).map(slim);
      }
      if (!data.items.length) return null;
    }
  } catch (error) {
    console.warn('[changes] GitHub did not answer', error);
  }
  return null;
}

/** Only the fields this page reads. */
function slim(i: RawIssue): RawIssue {
  return {
    number: i.number,
    title: i.title,
    html_url: i.html_url,
    state: i.state,
    state_reason: i.state_reason ?? null,
    milestone: i.milestone ? {title: i.milestone.title, state: i.milestone.state} : null,
  };
}

type Snapshot = {taken: string; issues: RawIssue[]};

/** content/changes-snapshot.json, read the way build-discount.ts reads its file, so Vite and node:test agree. */
function readSnapshot(): Snapshot | null {
  if (import.meta.env) {
    const files = import.meta.glob<{default: unknown}>('/content/changes-snapshot.json', {eager: true});
    return (files['/content/changes-snapshot.json']?.default as Snapshot | undefined) ?? null;
  }
  const fs = (
    globalThis as {process?: {getBuiltinModule?: (id: string) => unknown}}
  ).process?.getBuiltinModule?.('node:fs') as {readFileSync: (url: URL, encoding: string) => string} | undefined;
  if (!fs) return null;
  return JSON.parse(fs.readFileSync(new URL(['..', '..', 'content', 'changes-snapshot.json'].join('/'), import.meta.url), 'utf8')) as Snapshot;
}

function loadSnapshot(): ChangeList | null {
  const file = readSnapshot();
  return file ? {at: Date.parse(file.taken), issues: file.issues} : null;
}

const SNAPSHOT = loadSnapshot();
const OK_TTL = 600_000;
const FAIL_RETRY = 120_000;
const KEEP_SECONDS = 30 * 86_400;
const SHARED_URL = 'https://changes.opendrone.internal/v2';

let last: ChangeList | null = null;
let retryAt = 0;
let inflight: Promise<ChangeList | null> | null = null;

/** Test seam: start as a new isolate would. */
export function resetChangesMemo(): void {
  last = null;
  retryAt = 0;
  inflight = null;
}

function sharedStore(): Cache | null {
  return (globalThis as {caches?: {default?: Cache}}).caches?.default ?? null;
}

async function readShared(): Promise<ChangeList | null> {
  try {
    const hit = await sharedStore()?.match(SHARED_URL);
    const kept = hit ? ((await hit.json()) as ChangeList) : null;
    return kept && typeof kept.at === 'number' && Array.isArray(kept.issues) ? kept : null;
  } catch {
    return null;
  }
}

const isFresh = (l: ChangeList | null): boolean => !!l && Date.now() - l.at < OK_TTL;

async function refresh(token?: string, waitUntil?: (p: Promise<unknown>) => void): Promise<ChangeList | null> {
  // Another isolate here may have read it, also when this one's own read failed.
  const shared = await readShared();
  if (shared && (!last || shared.at > last.at)) last = shared;
  if (isFresh(last) || Date.now() < retryAt) return last;
  const issues = await readIssues(token);
  if (!issues) {
    retryAt = Date.now() + FAIL_RETRY;
    return last;
  }
  last = {at: Date.now(), issues};
  const body = JSON.stringify(last);
  const share = Promise.resolve()
    .then(() => sharedStore()?.put(SHARED_URL, new Response(body, {headers: {'Cache-Control': `max-age=${KEEP_SECONDS}`}})))
    .catch(() => undefined);
  waitUntil?.(share);
  return last;
}

/** `asOf`: the day of the list when it is not a current read; null when it is. `changes` null: no list at all. */
export async function fetchChanges(
  token?: string,
  waitUntil?: (p: Promise<unknown>) => void,
): Promise<{changes: Change[] | null; asOf: string | null}> {
  if (!isFresh(last)) {
    inflight ??= refresh(token, waitUntil).finally(() => {
      inflight = null;
    });
    await inflight;
  }
  const list = last ?? SNAPSHOT;
  if (!list) return {changes: null, asOf: null};
  return {
    changes: toChanges(list.issues),
    // The snapshot is never a live read, however new it is.
    asOf: isFresh(last)
      ? null
      : new Intl.DateTimeFormat('en-GB', {day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Brussels'}).format(list.at),
  };
}
