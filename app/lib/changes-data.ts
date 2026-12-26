/**
 * /changes: issues labelled `next-revision` on each public product repo.
 * One GitHub search (GITHUB_STATUS_TOKEN, read-only) answers for every repo, so
 * the page is never part live and part old: the read works for all or for none.
 * Kept 10 minutes per isolate and per location (Cache API). A failed read shows
 * the last good list, else the committed snapshot (npm run sync:changes), and
 * the page names its date; the next read is tried after 2 minutes.
 *
 * A milestone is a revision (`rev3.4`). An issue closes when its check passed;
 * the milestone closes when that revision is on sale.
 */
export const CHANGE_LABEL = 'next-revision';

export const CHANGE_REPOS = [
  {repo: 'OpenFrame-5F', name: 'OpenFrame 5F', href: '/products/openframe'},
  {repo: 'OpenFrame-3F', name: 'OpenFrame 3F', href: '/products/openframe'},
  {repo: 'OpenFC-Lite', name: 'OpenFC Lite 30×30', href: '/products/openfc-lite'},
  {repo: 'OpenFC-Lite-Mini', name: 'OpenFC Lite 20×20', href: '/products/openfc-lite'},
  {repo: 'OpenESC-30x30', name: 'OpenESC 30×30', href: '/products/openesc'},
  {repo: 'OpenESC-20x20', name: 'OpenESC 20×20', href: '/products/openesc'},
  {repo: 'OpenMotor', name: 'OpenMotor', href: '/products/openmotor'},
  {repo: 'OpenRX-Mono', name: 'OpenRX Mono', href: '/products/openrx'},
  {repo: 'OpenRX-Gemini', name: 'OpenRX Gemini', href: '/products/openrx'},
  {repo: 'OpenRX-Lite', name: 'OpenRX Lite', href: '/products/openrx'},
  {repo: 'OpenRX-Lite-UFL', name: 'OpenRX Lite U.FL', href: '/products/openrx'},
] as const;

/** `revision`: the milestone, only when it says something true (see toProductChanges). */
export type ChangeIssue = {number: number; title: string; url: string; revision: string | null};
export type ProductChanges = {
  repo: string;
  name: string;
  href: string;
  issuesUrl: string;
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
};
export type ChangeList = {at: number; issues: RawIssue[]};

const repoOf = (i: RawIssue) => i.html_url.split('/')[4];

/** Pure: one repo's part of the list. */
export function toProductChanges(r: (typeof CHANGE_REPOS)[number], raw: RawIssue[]): ProductChanges {
  const planned: ChangeIssue[] = [];
  const fixed: ChangeIssue[] = [];
  const released: ChangeIssue[] = [];
  const mine = raw
    .filter((i) => repoOf(i) === r.repo && !i.pull_request && (i.labels ?? []).some((l) => l.name === CHANGE_LABEL))
    .sort((a, b) => a.number - b.number);
  for (const i of mine) {
    const milestone = i.milestone && /^rev\d/i.test(i.milestone.title) ? i.milestone : null;
    const onSale = milestone?.state === 'closed';
    const item = {number: i.number, title: i.title, url: i.html_url, revision: milestone?.title ?? null};
    if (i.state === 'open') {
      // Still open on a revision that is already on sale: it missed that one.
      planned.push(onSale ? {...item, revision: null} : item);
    } else if (i.state_reason !== 'not_planned' && i.state_reason !== 'duplicate') {
      (onSale ? released : fixed).push(item);
    }
  }
  return {
    ...r,
    issuesUrl: `https://github.com/OpenDrone-hw/${r.repo}/issues?q=label%3A${CHANGE_LABEL}`,
    planned,
    fixed,
    released,
  };
}

/** Every labelled issue of the listed repos, or null when GitHub did not give the whole list. */
export async function readIssues(token?: string): Promise<RawIssue[] | null> {
  const issues: RawIssue[] = [];
  const query = encodeURIComponent(`org:OpenDrone-hw is:issue label:${CHANGE_LABEL}`);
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
  };
}

type Snapshot = {taken: string; issues: RawIssue[]};

/** A file of content/, read the way build-discount.ts reads its file, so Vite and node:test agree. */
function loadContent<T>(name: 'changes' | 'changes-snapshot'): T | null {
  if (import.meta.env) {
    const files = import.meta.glob<{default: unknown}>(['/content/changes.json', '/content/changes-snapshot.json'], {eager: true});
    const file = files[`/content/${name}.json`]?.default;
    if (file) return file as T;
  }
  const fs = (
    globalThis as {process?: {getBuiltinModule?: (id: string) => unknown}}
  ).process?.getBuiltinModule?.('node:fs') as {readFileSync: (url: URL, encoding: string) => string} | undefined;
  if (!fs) return null;
  return JSON.parse(fs.readFileSync(new URL(['..', '..', 'content', `${name}.json`].join('/'), import.meta.url), 'utf8')) as T;
}

function loadSnapshot(): ChangeList | null {
  const file = loadContent<Snapshot>('changes-snapshot');
  return file ? {at: Date.parse(file.taken), issues: file.issues} : null;
}

const SNAPSHOT = loadSnapshot();
const OK_TTL = 600_000;
const FAIL_RETRY = 120_000;
const KEEP_SECONDS = 30 * 86_400;
const SHARED_URL = 'https://changes.opendrone.internal/v1';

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

/** content/changes.json: what a change means for a pilot, in one line and a picture. */
export type ChangeText = {part: string; issues: string[]; name: string; text: string; image: string};
export type ChangeTexts = {cards: ChangeText[]; hidden: string[]};
export type ChangeState = 'planned' | 'fixed' | 'released';
export type ChangeCard = {key: string; part: string; name: string; text: string; image: string | null; state: ChangeState; url: string};

export const CHANGE_TEXTS: ChangeTexts = loadContent<ChangeTexts>('changes') ?? {cards: [], hidden: []};

const STATE_ORDER: ChangeState[] = ['fixed', 'planned', 'released'];

/** One card per change: the state from GitHub, the words from content/changes.json. A change without words keeps its GitHub title. */
export function changeCards(products: ProductChanges[], texts: ChangeTexts = CHANGE_TEXTS): ChangeCard[] {
  const live = new Map<string, {state: ChangeState; issue: ChangeIssue; product: ProductChanges}>();
  for (const product of products) {
    for (const state of STATE_ORDER) for (const issue of product[state]) live.set(`${product.repo}#${issue.number}`, {state, issue, product});
  }
  const named = new Set([...texts.hidden, ...texts.cards.flatMap((c) => c.issues)]);
  const cards: ChangeCard[] = [];
  for (const {issues, ...card} of texts.cards) {
    const found = issues.flatMap((id) => live.get(id) ?? []);
    if (!found.length) continue;
    // Still being worked on while one of its issues is; in the shop once all of them are.
    const state = (['planned', 'fixed', 'released'] as const).find((s) => found.some((f) => f.state === s)) ?? 'planned';
    cards.push({...card, key: issues[0], state, url: found[0].issue.url});
  }
  for (const [key, {state, issue, product}] of live) {
    if (!named.has(key)) cards.push({key, part: product.href.split('/').pop() ?? '', name: product.name, text: issue.title, image: null, state, url: issue.url});
  }
  return cards.sort((a, b) => STATE_ORDER.indexOf(a.state) - STATE_ORDER.indexOf(b.state));
}
