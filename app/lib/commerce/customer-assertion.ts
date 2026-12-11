/**
 * The customer assertion: the Worker's proof to the incutec app that it signed this email in (incutec-app
 * internal/ops/shop/storefront/assertion.go). Every customer.* call except customer.status carries `assertion`,
 * "v1.<exp>.<nonce>.<mac>":
 *
 *   exp    unix seconds the assertion stops being valid; the app refuses one valid for more than 5 minutes
 *   nonce  16 to 64 characters of [A-Za-z0-9_-], fresh per assertion
 *   mac    lower-case hex HMAC-SHA256 over "customer-assertion-v1\n" + email + "\n" + exp + "\n" + nonce, keyed with
 *          CUSTOMER_ASSERTION_KEY (a Worker secret, the same value as the app's credential), the email normalised
 *          as the app does (commerce.Normalize: whitespace runs squashed, lower case)
 *
 * Server side only: the key never reaches a browser, and the email is the one the Worker read from Shopify for the
 * session. A key shorter than 32 bytes counts as no key (the app refuses it too).
 */

/** How long an assertion is valid: well inside the app's 5 minutes, with room for its 30 s of clock skew. */
export const ASSERTION_TTL_S = 120;
const MIN_KEY_BYTES = 32;
const NONCE = /^[A-Za-z0-9_-]{16,64}$/;

const enc = new TextEncoder();

/** Whether the key is usable: at least 32 bytes, as the app requires. */
export function assertionKeyOk(key: string | undefined | null): key is string {
  return typeof key === 'string' && enc.encode(key).length >= MIN_KEY_BYTES;
}

/** The email as the app normalises it (commerce.Normalize: Python-style split on whitespace, joined by one space, lower case). */
export function normalizeEmail(email: string): string {
  return email.split(/\s+/).filter(Boolean).join(' ').toLowerCase();
}

/** The operations that carry an assertion: every customer.* call except customer.status. */
export const signedOp = (name: string) => name.startsWith('customer.') && name !== 'customer.status';

/** The mac of an assertion (the app's AssertionMAC); `email` already normalised. */
export async function assertionMac(key: string, email: string, exp: number, nonce: string): Promise<string> {
  const k = await crypto.subtle.importKey('raw', enc.encode(key), {name: 'HMAC', hash: 'SHA-256'}, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', k, enc.encode(`customer-assertion-v1\n${email}\n${exp}\n${nonce}`)));
  return Array.from(sig, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** 24 characters of [A-Za-z0-9_-] from 18 random bytes. */
export function newNonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(18));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_');
}

/** The assertion for `email`, or null without a usable key or email. */
export async function customerAssertion(
  key: string | undefined,
  email: string,
  now: number = Date.now(),
  nonce: string = newNonce(),
): Promise<string | null> {
  const who = normalizeEmail(email);
  if (!assertionKeyOk(key) || !who || !NONCE.test(nonce)) return null;
  const exp = Math.floor(now / 1000) + ASSERTION_TTL_S;
  return `v1.${exp}.${nonce}.${await assertionMac(key, who, exp, nonce)}`;
}
