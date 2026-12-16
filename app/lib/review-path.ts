/**
 * A review link, /review/<token> and what hangs under it. The token in the
 * path is the buyer's only key, so the path never reaches a log line, an
 * analytics event, a cache or a Referer header. /reviews is the public list
 * and is not one. Bundler-free: the Worker entry, the browser and node:test
 * all load it.
 */
const LINK = /^\/review\/[^/]/;

export function isReviewLinkPath(pathname: string): boolean {
  return LINK.test(pathname);
}

/** `value` (a path or a URL) without the token of a review link and whatever follows it. */
export function redactReviewPath(value: string): string {
  return value.replace(/^([a-z]+:\/\/[^/]+)?\/review\/.+$/i, '$1/review');
}

/** Set on every answer under a review link (server.ts). */
export const REVIEW_LINK_HEADERS: Readonly<Record<string, string>> = {
  'Cache-Control': 'private, no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Robots-Tag': 'noindex, nofollow',
};

/**
 * Under `Referrer-Policy: no-referrer` a browser sends `Origin: null` with a
 * plain form POST, which React Router's cross-site check and ours both refuse.
 * On a review link, and only when the browser itself says the POST is
 * same-origin (Sec-Fetch-Site, which no page can set), put the real origin
 * back. Any other request passes through untouched and is still refused.
 */
export function withReviewOrigin(request: Request): Request {
  const url = new URL(request.url);
  if (request.method !== 'POST' || !isReviewLinkPath(url.pathname)) return request;
  if (request.headers.get('Origin') !== 'null' || request.headers.get('Sec-Fetch-Site') !== 'same-origin') return request;
  const headers = new Headers(request.headers);
  headers.set('Origin', url.origin);
  return new Request(request, {headers});
}
