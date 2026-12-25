/** The public product repositories whose issues /changes and /api/known-issues.json show. */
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

/** Where /changes shows a repository, from its GitHub URL; null when it is not listed. */
export function changesHref(repoUrl: string): string | null {
  const repo = repoUrl.replace(/\/+$/, '').split('/').pop();
  return CHANGE_REPOS.some((r) => r.repo === repo) ? `/changes#ch-${repo}` : null;
}
