/**
 * /changes and /api/known-issues.json: issues labelled `known-issue` (a problem in
 * something people already have) or `next-revision` (a planned change) on each public
 * product repo. A known issue stays listed after it is closed: the fix is then in a
 * newer revision, and whoever has the older one still needs to know what to do.
 * One GitHub search (GITHUB_STATUS_TOKEN, read-only) answers for every repo, so
 * the page is never part live and part old: the read works for all or for none.
 * Kept 10 minutes per isolate and per location (Cache API). A failed read shows
 * the last good list, else the committed snapshot (npm run sync:changes), and
 * the page names its date; the next read is tried after 2 minutes.
 *
 * A milestone is a revision (`rev3.4`). An issue closes when its check passed;
 * the milestone closes when that revision is on sale.
 */
import {CHANGE_REPOS} from './change-repos.ts';

export const CHANGE_LABEL = 'next-revision';
export const KNOWN_LABEL = 'known-issue';

export {CHANGE_REPOS};

/** `revision`: the milestone, only when it says something true (see toProductChanges). */
export type ChangeIssue = {number: number; title: string; url: string; revision: string | null};
/** What the issue says after its bold lead-ins, first paragraph, as plain words. */
export type IssueFacts = {affected: string | null; workaround: string | null; fix: string | null};
/** `fixed`: closed because a newer revision or image solves it. A closed issue that is not fixed stays as it is. */
export type KnownIssue = ChangeIssue & IssueFacts & {open: boolean; fixed: boolean};
export type ProductChanges = {
  repo: string;
  name: string;
  href: string;
  issuesUrl: string;
  /** Problems owners can have today, open or closed, worst first. Not repeated in the lists below. */
  known: KnownIssue[];
  /** Open issues. */
  planned: ChangeIssue[];
  /** Closed, the revision is not on sale yet (or none is named). */
  fixed: ChangeIssue[];
  /** Closed, and the revision is on sale. */
  released: ChangeIssue[];
};

export type RawIssue = {
  number: number;
  title: string;
  html_url: string;
  state: string;
  state_reason?: string | null;
  labels?: {name: string}[];
  milestone?: {title: string; state: string} | null;
  pull_request?: unknown;
  body?: string | null;
  /** Read from `body` for a known issue; the body itself is not kept. */
  facts?: IssueFacts;
};
export type ChangeList = {at: number; issues: RawIssue[]};

const repoOf = (i: RawIssue) => i.html_url.split('/')[4];
const has = (i: RawIssue, label: string) => (i.labels ?? []).some((l) => l.name === label);
/** S1 (safety) to S4; an issue without a grade comes last. */
const severity = (i: RawIssue) => Number((i.labels ?? []).find((l) => /^S[1-4]$/.test(l.name))?.name[1] ?? 9);

/** Pure: the first paragraph (or list) after "**Affected:**" in the issue text, without Markdown. */
export function leadIn(body: string, name: string): string | null {
  const m = new RegExp(`^\\*\\*${name}\\b[^*\\n]*\\*\\*:?[ \\t]*\\n?((?:[^\\n]*\\S[^\\n]*(?:\\n|$))+)`, 'm').exec(body.replace(/\r/g, ''));
  if (!m) return null;
  const text = m[1]
    .split('\n')
    .map((line) => line.replace(/^\s*(?:[-*]|\d+\.)\s+/, '').trim())
    .filter(Boolean)
    .join(' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[`*]/g, '')
    .trim();
  return text || null;
}

const factsOf = (body: string): IssueFacts => ({
  affected: leadIn(body, 'Affected'),
  workaround: leadIn(body, 'Workaround'),
  fix: leadIn(body, 'Fix'),
});

/** Pure: one repo's part of the list. */
export function toProductChanges(r: (typeof CHANGE_REPOS)[number], raw: RawIssue[]): ProductChanges {
  const planned: ChangeIssue[] = [];
  const fixed: ChangeIssue[] = [];
  const released: ChangeIssue[] = [];
  const known: KnownIssue[] = [];
  const mine = raw
    .filter((i) => repoOf(i) === r.repo && !i.pull_request && (has(i, CHANGE_LABEL) || has(i, KNOWN_LABEL)))
    .sort((a, b) => a.number - b.number);
  const bySeverity = mine.filter((i) => has(i, KNOWN_LABEL)).sort((a, b) => severity(a) - severity(b));
  for (const i of [...bySeverity, ...mine.filter((m) => !has(m, KNOWN_LABEL))]) {
    const milestone = i.milestone && /^rev\d/i.test(i.milestone.title) ? i.milestone : null;
    const onSale = milestone?.state === 'closed';
    const item = {number: i.number, title: i.title, url: i.html_url, revision: milestone?.title ?? null};
    if (has(i, KNOWN_LABEL)) {
      if (i.state_reason === 'duplicate') continue;
      const facts = i.facts ?? {affected: null, workaround: null, fix: null};
      const open = i.state === 'open';
      const solved = !open && i.state_reason !== 'not_planned';
      // The revision that fixes it: not one it missed, and none when no fix is planned.
      known.push({...item, ...facts, revision: (open ? !onSale : solved) ? item.revision : null, open, fixed: solved});
    } else if (i.state === 'open') {
      // Still open on a revision that is already on sale: it missed that one.
      planned.push(onSale ? {...item, revision: null} : item);
    } else if (i.state_reason !== 'not_planned' && i.state_reason !== 'duplicate') {
      (onSale ? released : fixed).push(item);
    }
  }
  return {
    ...r,
    issuesUrl: `https://github.com/OpenDrone-hw/${r.repo}/issues?q=label%3A${KNOWN_LABEL}%2C${CHANGE_LABEL}`,
    known,
    planned,
    fixed,
    released,
  };
}

/** Every labelled issue of the listed repos, or null when GitHub did not give the whole list. */
export async function readIssues(token?: string): Promise<RawIssue[] | null> {
  const issues: RawIssue[] = [];
  const query = encodeURIComponent(`org:OpenDrone-hw is:issue label:${CHANGE_LABEL},${KNOWN_LABEL}`);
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
    labels: (i.labels ?? []).map((l) => ({name: l.name})),
    milestone: i.milestone ? {title: i.milestone.title, state: i.milestone.state} : null,
    ...(has(i, KNOWN_LABEL) ? {facts: factsOf(i.body ?? '')} : {}),
  };
}

type Snapshot = {taken: string; issues: RawIssue[]};

/** content/changes-snapshot.json, read the way build-discount.ts reads its file, so Vite and node:test agree. */
function loadSnapshot(): ChangeList | null {
  let file: Snapshot | undefined;
  if (import.meta.env) {
    const files = import.meta.glob<{default: Snapshot}>('/content/changes-snapshot.json', {eager: true});
    file = Object.values(files)[0]?.default;
  }
  if (!file) {
    const fs = (
      globalThis as {process?: {getBuiltinModule?: (id: string) => unknown}}
    ).process?.getBuiltinModule?.('node:fs') as {readFileSync: (url: URL, encoding: string) => string} | undefined;
    if (!fs) return null;
    file = JSON.parse(fs.readFileSync(new URL(['..', '..', 'content', 'changes-snapshot.json'].join('/'), import.meta.url), 'utf8')) as Snapshot;
  }
  return {at: Date.parse(file.taken), issues: file.issues};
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

/** `asOf`: the day of the list when it is not a current read; null when it is. `products` null: no list at all. */
export async function fetchChanges(
  token?: string,
  waitUntil?: (p: Promise<unknown>) => void,
): Promise<{products: ProductChanges[] | null; asOf: string | null}> {
  if (!isFresh(last)) {
    inflight ??= refresh(token, waitUntil).finally(() => {
      inflight = null;
    });
    await inflight;
  }
  const list = last ?? SNAPSHOT;
  if (!list) return {products: null, asOf: null};
  return {
    products: CHANGE_REPOS.map((r) => toProductChanges(r, list.issues)),
    // The snapshot is never a live read, however new it is.
    asOf: isFresh(last)
      ? null
      : new Intl.DateTimeFormat('en-GB', {day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Brussels'}).format(list.at),
  };
}
