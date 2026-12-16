/**
 * The path stored with a visit event. Only the public pages of the site keep
 * their path (`PAGES`, `LISTS`); private ones keep the part before the
 * reference (`PRIVATE`, `/support/t/:id`); every other path, a 404 or a page
 * this list does not know yet, is `/:other`. So a new page must be added here
 * before it shows by name, and nothing unexpected is ever stored.
 *
 * The router ignores case and decodes the path, so this does too.
 */
const MAX_PATH = 128;

const PAGES = new Set(
  `/ /products /cart /preorder /search /support /support/find /support/resume
  /account /account/addresses /account/callback /account/chatfpv-history /account/invoices /account/login /account/logout /account/orders
  /account/preferences /account/privacy /account/profile /account/reorder /account/verify
  /open-source /production /visit /owners /owners/discord /owners/discord/callback /roadmap /timeline /testing /firmware-partners /early-bird /contribute /contributing
  /newsletter /newsletter/confirm /newsletter/unsubscribe /wholesale /wholesale/approve /markets /changes /reviews /contact /incutec
  /blog /blogs /releases /policies /doc /guides /flash
  /shop /shop/cart /shop/order /shop/news`.split(/\s+/),
);

/** The legal pages (app/lib/legal-slugs.ts) and the flasher, with or without a language in front. */
const LEGAL = /^(?:\/(?:en|nl|fr))?\/(?:algemene-voorwaarden|privacy|cookies|herroepingsrecht|shipping|warranty|recycling|security|end-use|legal|cookie-settings|terms|flash)$/;

/** Everything after these is a reference. */
const PRIVATE = /^\/(?:support\/(?:t|resume|find)|account\/[a-z-]+|account|cart|discount|newsletter\/(?:confirm|unsubscribe)|shop\/(?:order|invoice|cart)|wholesale\/approve)(?=\/)/;

/** Public pages named by a handle. */
const LISTS = /^\/(?:products|blog|blogs|newsletter|releases|guides|doc|policies|pages|collections|shop|shop\/news|v)(?:\/[a-z0-9][a-z0-9._-]{0,79}){1,2}$/;

/** A path segment that identifies something: an order number, a phone number, a token. */
function isReference(segment: string): boolean {
  if (!/^[\p{L}\p{N} ._~+()-]+$/u.test(segment)) return true; // @, =, %, quotes, control characters
  if (/\d{5,}/.test(segment.replace(/[ .()+-]/g, '')) && !/[a-z]/i.test(segment)) return true;
  if (/\d{7,}/.test(segment)) return true;
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(segment)) return true; // UUID
  if (/^OD-[A-Z0-9]{4}-/i.test(segment)) return true; // ticket reference
  // A long run with no word breaks that mixes digits and letters, or the mixed case of base64.
  if (segment.split(/[ .~+()-]/).some((word) => word.length >= 16 && /\d/.test(word) && /[a-z]/i.test(word))) return true;
  return segment.length >= 20 && /[a-z]/.test(segment) && /[A-Z]/.test(segment) && /\d/.test(segment);
}

/** Decoded, without query, hash, double or closing slashes. Null when it is not a path. */
function plainPath(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw.startsWith('/') || raw.length > 2048) return null;
  let path = raw.split(/[?#]/, 1)[0] ?? '';
  try {
    path = decodeURIComponent(path);
  } catch {
    return '/%';
  }
  return path.split(/[?#]/, 1)[0]!.replace(/\/{2,}/g, '/').replace(/(.)\/$/, '$1');
}

/** The page to store, or null when the input is not a path. */
export function templatePath(raw: unknown): string | null {
  const given = plainPath(raw);
  if (given === null) return null;
  const path = given.toLowerCase();
  if (PAGES.has(path) || LEGAL.test(path)) return path;
  const hidden = PRIVATE.exec(path);
  if (hidden) return PAGES.has(hidden[0]) || !hidden[0].startsWith('/account/') ? `${hidden[0]}/:id` : '/account/:id';
  if (path.startsWith('/account/')) return '/account/:id';
  return LISTS.test(path) && !given.split('/').some((segment) => segment && isReference(segment)) ? path.slice(0, MAX_PATH) : '/:other';
}

/** The path of a link to a file or to another site: kept, with `:id` for what identifies something. */
export function templateLink(raw: unknown): string | null {
  const path = plainPath(raw);
  return path && path.split('/').map((segment) => (segment && isReference(segment) ? ':id' : segment)).join('/').slice(0, MAX_PATH);
}

/** Pages where even the address of a link can say who the visitor is. */
export const isPrivatePage = (path: string): boolean => /^\/(?:support|account)(?:\/|$)/.test(path);
