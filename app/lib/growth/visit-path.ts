/**
 * The path stored with a visit event: no query, no hash and nothing that
 * identifies a person or opens something. Account pages, tickets, orders,
 * carts, discount codes and token-like segments become `:id`.
 */
const MAX_PATH = 128;

/** Everything after these prefixes is a reference (after an optional /en, /nl or /fr). */
const PRIVATE = [/^(\/support\/t)\/./, /^(\/account\/[a-z-]+)\/./, /^(\/cart)\/./, /^(\/discount)\/./, /^(\/shop\/order)\/./, /^(\/wholesale\/approve)\/./, /^(\/(?:orders?|withdrawal|tickets?|unsubscribe))\/./];

/** The pages under /account: any other second segment is a reference as well. */
const ACCOUNT = /^\/account\/(?!(?:addresses|callback|chatfpv-history|invoices|login|logout|orders|preferences|privacy|profile|reorder|test-idp|verify)(?:\/|$))[^/]+/;

function isReference(segment: string): boolean {
  let s = segment;
  try {
    s = decodeURIComponent(segment);
  } catch {
    return true;
  }
  if (!/^[\p{L}\p{N} ._~+()-]+$/u.test(s)) return true; // @, =, %, quotes, control characters
  if (/\d{5,}/.test(s.replace(/[ .()+-]/g, '')) && !/[a-z]/i.test(s)) return true; // order numbers, phone numbers
  if (/\d{7,}/.test(s)) return true;
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(s)) return true; // UUID
  if (/^OD-[A-Z0-9]{4}-/i.test(s)) return true; // ticket reference
  // A long run with no word breaks that mixes digits and letters, or the mixed case of base64.
  const word = s.split(/[ .~+()-]/).reduce((a, b) => (b.length > a.length ? b : a), '');
  if (word.length >= 16 && /\d/.test(word) && /[a-z]/i.test(word)) return true;
  return s.length >= 20 && /[a-z]/.test(s) && /[A-Z]/.test(s) && /\d/.test(s);
}

/** The path to store, or null when the input is not a path. */
export function templatePath(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw.startsWith('/') || raw.length > 2048) return null;
  const clean = (raw.split(/[?#]/, 1)[0] ?? '').replace(/\/{2,}/g, '/').replace(/(.)\/$/, '$1');
  const [, locale = '', bare = ''] = /^(\/(?:en|nl|fr)(?=\/|$))?(.*)$/s.exec(clean) ?? [];
  let path = bare.replace(ACCOUNT, '/account/:id');
  for (const prefix of PRIVATE) {
    const hit = prefix.exec(path);
    if (hit) path = `${hit[1]}/:id`;
  }
  path = path
    .split('/')
    .map((segment) => (segment && segment !== ':id' && isReference(segment) ? ':id' : segment))
    .join('/');
  return (locale + path || '/').slice(0, MAX_PATH);
}
