/**
 * /changes: issues labelled `next-revision` on each public product repo.
 * Read live from the GitHub API (GITHUB_STATUS_TOKEN, read-only): one request
 * per repo, cached 10 minutes per repo and isolate. A failed request keeps the
 * last good list, else the committed snapshot (npm run sync:changes); retries after 2 min.
 */
export const CHANGE_LABEL = 'next-revision';

export const CHANGE_REPOS = [
  {repo: 'OpenFrame-5F', name: 'OpenFrame 5″', href: '/products/openframe'},
  {repo: 'OpenFrame-3F', name: 'OpenFrame 3″', href: '/products/openframe'},
  {repo: 'OpenFC-Lite', name: 'OpenFC Lite 30×30', href: '/products/openfc-lite'},
  {repo: 'OpenFC-Lite-Mini', name: 'OpenFC Lite 20×20', href: '/products/openfc-lite'},
  {repo: 'OpenESC-30x30', name: 'OpenESC 30×30', href: '/products/openesc'},
  {repo: 'OpenESC-20x20', name: 'OpenESC 20×20', href: '/products/openesc'},
  {repo: 'OpenRX-Mono', name: 'OpenRX Mono', href: '/products/openrx'},
  {repo: 'OpenRX-Gemini', name: 'OpenRX Gemini', href: '/products/openrx'},
  {repo: 'OpenRX-Lite', name: 'OpenRX Lite', href: '/products/openrx'},
  {repo: 'OpenRX-Lite-UFL', name: 'OpenRX Lite U.FL', href: '/products/openrx'},
] as const;

export type ChangeIssue = {number: number; title: string; url: string; open: boolean};
export type ProductChanges = {
  repo: string;
  name: string;
  href: string;
  issuesUrl: string;
  planned: ChangeIssue[];
  done: ChangeIssue[];
  loaded: boolean;
};

type RawIssue = {
  number: number;
  title: string;
  html_url: string;
  state: string;
  labels?: {name: string}[];
  pull_request?: unknown;
};

/** Pure: shape one repo's API answer (null when it failed to load). */
export function toProductChanges(
  r: (typeof CHANGE_REPOS)[number],
  raw: RawIssue[] | null,
): ProductChanges {
  const issues = (raw ?? [])
    .filter((i) => !i.pull_request && (i.labels ?? []).some((l) => l.name === CHANGE_LABEL))
    .map((i) => ({number: i.number, title: i.title, url: i.html_url, open: i.state === 'open'}))
    .sort((a, b) => a.number - b.number);
  return {
    ...r,
    issuesUrl: `https://github.com/OpenDrone-hw/${r.repo}/issues?q=label%3A${CHANGE_LABEL}`,
    planned: issues.filter((i) => i.open),
    done: issues.filter((i) => !i.open),
    loaded: raw !== null,
  };
}

type Snapshot = Record<string, RawIssue[]>;

/** content/changes-snapshot.json, read the way build-discount.ts reads its file, so Vite and node:test agree. */
function loadSnapshot(): Snapshot {
  if (import.meta.env) {
    const files = import.meta.glob<{default: Snapshot}>('/content/changes-snapshot.json', {eager: true});
    const file = Object.values(files)[0]?.default;
    if (file) return file;
  }
  const fs = (
    globalThis as {process?: {getBuiltinModule?: (id: string) => unknown}}
  ).process?.getBuiltinModule?.('node:fs') as {readFileSync: (url: URL, encoding: string) => string} | undefined;
  if (!fs) return {};
  return JSON.parse(fs.readFileSync(new URL(['..', '..', 'content', 'changes-snapshot.json'].join('/'), import.meta.url), 'utf8')) as Snapshot;
}

const SNAPSHOT = loadSnapshot();

// Per repo: last good answer, when it was fetched, and when a failure may retry.
const cache = new Map<string, {at: number; raw: RawIssue[] | null}>();
const OK_TTL = 600_000;
const FAIL_RETRY = 120_000;

async function fetchRepo(repo: string, token?: string): Promise<RawIssue[] | null> {
  try {
    const res = await fetch(
      `https://api.github.com/repos/OpenDrone-hw/${repo}/issues?labels=${CHANGE_LABEL}&state=all&per_page=100`,
      {
        headers: {
          'User-Agent': 'opendrone-store-changes',
          Accept: 'application/vnd.github+json',
          ...(token ? {Authorization: `Bearer ${token}`} : {}),
        },
        signal: AbortSignal.timeout(3500),
      },
    );
    return res.ok ? ((await res.json()) as RawIssue[]) : null;
  } catch {
    return null;
  }
}

export async function fetchChanges(token?: string): Promise<ProductChanges[]> {
  const now = Date.now();
  return Promise.all(
    CHANGE_REPOS.map(async (r) => {
      const hit = cache.get(r.repo);
      const fresh = hit && now - hit.at < (hit.raw ? OK_TTL : FAIL_RETRY);
      if (fresh) return toProductChanges(r, hit.raw);
      const raw = await fetchRepo(r.repo, token);
      if (raw) cache.set(r.repo, {at: now, raw});
      // A failure keeps the last good list; with none, retry after FAIL_RETRY.
      else if (!hit?.raw) cache.set(r.repo, {at: now, raw: null});
      const fallback = SNAPSHOT[r.repo] ?? null;
      return toProductChanges(r, raw ?? hit?.raw ?? fallback);
    }),
  );
}
