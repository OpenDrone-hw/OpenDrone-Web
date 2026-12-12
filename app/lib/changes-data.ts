/**
 * /changes: issues labelled `next-revision` on each public product repo.
 * Read live from the GitHub API (GITHUB_STATUS_TOKEN, read-only), cached
 * 10 minutes per isolate. A repo that fails to load shows as unavailable.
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

let cache: {at: number; data: ProductChanges[]} | null = null;

export async function fetchChanges(token?: string): Promise<ProductChanges[]> {
  if (cache && Date.now() - cache.at < 600_000) return cache.data;
  const data = await Promise.all(
    CHANGE_REPOS.map(async (r) => {
      try {
        // All issues, label filtered here: GitHub's labels= filter lags for new issues.
        const all: RawIssue[] = [];
        for (let page = 1; page <= 3; page++) {
          const res = await fetch(
            `https://api.github.com/repos/OpenDrone-hw/${r.repo}/issues?state=all&per_page=100&page=${page}`,
            {
              headers: {
                'User-Agent': 'opendrone-store-changes',
                Accept: 'application/vnd.github+json',
                ...(token ? {Authorization: `Bearer ${token}`} : {}),
              },
              signal: AbortSignal.timeout(3500),
            },
          );
          if (!res.ok) return toProductChanges(r, null);
          const batch = (await res.json()) as RawIssue[];
          all.push(...batch);
          if (batch.length < 100) break;
        }
        return toProductChanges(r, all);
      } catch {
        return toProductChanges(r, null);
      }
    }),
  );
  if (data.every((p) => p.loaded)) cache = {at: Date.now(), data};
  return data;
}
