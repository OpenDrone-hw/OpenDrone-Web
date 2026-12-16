/**
 * A review link, /review/<token> and what hangs under it. The token in the
 * path is the buyer's only key, so the path never reaches a log line, an
 * analytics event, a cache or a Referer header. /reviews is the public list
 * and is not one. Bundler-free: the Worker entry, the browser and node:test
 * all load it.
 */
const LINK = /^\/+review\/+[^/]/i;
/** A token wherever it stands in a text, whatever the path around it looks like. */
const TOKEN = /r1\.[\w-]{1,64}\.[\w-]{20,}/gi;

/** Decoded and in any case, as React Router matches a path: /Review/x and /%72eview/x are the same page. */
export function isReviewLinkPath(pathname: string): boolean {
  if (LINK.test(pathname)) return true;
  try {
    return LINK.test(decodeURIComponent(pathname));
  } catch {
    return LINK.test(pathname.replace(/%([0-7][0-9a-f])/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16))));
  }
}

/** `value` (a path or a URL) without the token of a review link and whatever follows it. */
export function redactReviewPath(value: string): string {
  const [, origin = '', rest = ''] = /^([a-z][a-z\d+.-]*:\/\/[^/?#]+)?([\s\S]*)$/i.exec(value) ?? [];
  return isReviewLinkPath(rest.split(/[?#]/, 1)[0]!) ? `${origin}/review` : value;
}

/**
 * What to log for an error: the error itself, unless the request was for a
 * review link or a token stands in the text (React Router names the path in
 * its own errors); then its text without path and token.
 */
export function loggableError(error: unknown, requestUrl: string): unknown {
  const inner = (error as {error?: unknown} | null)?.error ?? error;
  const text = inner instanceof Error ? (inner.stack ?? inner.message) : typeof inner === 'string' ? inner : JSON.stringify(inner);
  const url = new URL(requestUrl);
  const link = isReviewLinkPath(url.pathname);
  const clean = (link ? (text ?? '').replaceAll(url.pathname, '/review') : (text ?? '')).replace(TOKEN, '[token]');
  return link || clean !== text ? clean : inner;
}

/** Set on every answer under a review link (server.ts). */
export const REVIEW_LINK_HEADERS: Readonly<Record<string, string>> = {
  'Cache-Control': 'private, no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Robots-Tag': 'noindex, nofollow',
};

/**
 * Under `Referrer-Policy: no-referrer` a browser sends `Origin: null` with a
 * form POST, which React Router's cross-site check and ours both refuse. On a
 * review link put the real origin back, unless the browser says the POST came
 * from another site (Sec-Fetch-Site, which no page can set).
 *
 * Safari before 16.4 sends no Sec-Fetch-Site; its POST is let through. That
 * gives a forger nothing: a review link uses no cookie or sign-in, so whoever
 * can aim a POST at it already holds the token, and with the token can post
 * from anywhere. Any other path and any named foreign origin stay refused.
 */
export function withReviewOrigin(request: Request): Request {
  const url = new URL(request.url);
  if (request.method !== 'POST' || !isReviewLinkPath(url.pathname) || request.headers.get('Origin') !== 'null') return request;
  const site = request.headers.get('Sec-Fetch-Site');
  if (site !== null && site !== 'same-origin') return request;
  const headers = new Headers(request.headers);
  headers.set('Origin', url.origin);
  return new Request(request, {headers});
}
