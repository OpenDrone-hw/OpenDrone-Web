/**
 * Customer accounts in app mode (COMMERCE_SOURCE=app and ACCOUNTS_ENABLED=1): the email is the account: a mailed code and link, no password.
 * The incutec app owns the customer (`storefront.account*`); this file only keeps the opaque session token in a
 * signed HttpOnly cookie and passes it on. The Shopify and ChatFPV account code (app/lib/accounts) is not used here.
 */
import {createCookie} from 'react-router';
import {safeReturnTo} from '../accounts/config.ts';
import {type AppEnv, appCommerceEnabled, appOp, AppUnavailable, cleanLines, readCart, returnOrigin, writeCart} from './app-api.ts';

export type AccountEnv = AppEnv & {ACCOUNTS_ENABLED?: string};

export function appAccountsEnabled(env: Partial<AccountEnv>): boolean {
  return appCommerceEnabled(env) && env.ACCOUNTS_ENABLED === '1';
}

/** 404 for the account pages while app accounts are off. */
export function requireAppAccounts(env: Partial<AccountEnv>): void {
  if (!appAccountsEnabled(env)) throw new Response('Not found', {status: 404});
}

export type AccountAddress = {
  id: string;
  saved: boolean;
  name: string;
  line1: string;
  line2: string;
  postal_code: string;
  city: string;
  country: string;
  phone: string;
};
/** A billing address the customer gave for the invoice. */
export type BillingAddress = {name?: string; address1?: string; address2?: string; zip?: string; city?: string; country?: string};
export type AccountOrder = {
  number: string;
  created: string;
  rail: string;
  payment_mode?: string;
  state: {payment: string; fulfilment: string};
  canceled: boolean;
  /** The total always; the rest is what the app sent for this order (test orders carry the full quote). */
  quote: {
    total_minor: number;
    currency: string;
    subtotal_minor?: number | null;
    shipping_minor?: number | null;
    discount?: {code?: string; minor: number} | null;
    vat_included_minor?: number | null;
    vat_label?: string | null;
    pickup?: boolean | null;
  };
  lines: Array<{title: string; variant_title: string; qty: number; total_minor: number}>;
  ship_address: Omit<AccountAddress, 'id' | 'saved'> | null;
  shipment?: {carrier?: string; tracking_number?: string; tracking_url?: string; eta?: string};
  invoice: {number: string; issued_at: string} | null;
  /**
   * Credit notes on this order, oldest first; [] when none (an older app may leave it out). reason: refund or
   * correction; a correction's then: correct (a corrected invoice follows, `corrected` once issued) or cancel.
   */
  credit_notes?: Array<{number: string; issued_at: string; reason?: 'refund' | 'correction'; then?: 'correct' | 'cancel'; corrected?: string}>;
  /**
   * When the invoice comes: once paid (a sale with VAT) or once shipped (a sale without VAT); none: no invoice is issued
   * for this order (no_invoice_reason says why); null when unknown.
   */
  invoice_expected?: 'paid' | 'shipped' | 'none' | null;
  /** Why an order gets no invoice, with invoice_expected none; null otherwise (an older app leaves it out). */
  no_invoice_reason?: 'test' | 'cancelled' | 'refunded' | 'free' | 'elsewhere' | 'before_invoicing' | null;
  /** The customer's latest change of the billing details of an invoiced order, decided by a person. */
  billing_request?: {
    /** closed: another credit note cancelled the invoice before the change was decided. */
    status: 'requested' | 'approved' | 'rejected' | 'closed';
    at: string;
    invoice_number: string;
    reason?: string;
    /** Approved, then left credited: no corrected invoice follows. */
    left_credited?: boolean;
    /** The corrected invoice, once issued. */
    corrected?: string;
  } | null;
  /** The company, VAT number and billing address the customer gave for the invoice (an older app sends no address). */
  billing_details?: {company: string; vat_number: string; address?: BillingAddress | null} | null;
  reorder: {country: string; lines: Array<{variant: string; qty: number; title: string; variant_title: string; available: boolean; unit_minor: number | null}>};
};
export type Marketing = {granted: boolean; at: string | null; source: string | null};
export type Account = {
  email: string;
  since: string;
  orders: AccountOrder[];
  addresses: AccountAddress[];
  /** The profile name, empty when not set. */
  name: string;
  /** Opaque and stable across an email change; what other systems (ChatFPV) key on. Empty until the account is next signed in. */
  customer_id: string;
  marketing: Marketing;
  /** Addresses the account used before; their orders stay in the order list. */
  aliases: string[];
  /** Set once the customer asked to have their data deleted. */
  erasure: {requested_at: string} | null;
};

export function sessionCookie(env: Pick<AppEnv, 'SESSION_SECRET'>) {
  return createCookie('od_app_acct', {
    httpOnly: true,
    path: '/',
    sameSite: 'lax',
    secure: true,
    secrets: [env.SESSION_SECRET],
    maxAge: 60 * 60 * 24 * 30,
  });
}

export async function readSessionToken(request: Request, env: Pick<AppEnv, 'SESSION_SECRET'>): Promise<string | null> {
  const v = await sessionCookie(env).parse(request.headers.get('Cookie'));
  return typeof v === 'string' && /^[A-Za-z0-9_-]{16,64}$/.test(v) ? v : null;
}

/** A cookie in the jar means "probably signed in": the header's label; the app decides on every read. */
export function hasSessionCookie(request: Request): boolean {
  return /(?:^|;\s*)od_app_acct=/.test(request.headers.get('Cookie') ?? '');
}

export const clearSession = (env: Pick<AppEnv, 'SESSION_SECRET'>) => sessionCookie(env).serialize('', {maxAge: 0});

export type Read = {account: Account | null; clear: boolean; down: boolean};

/** The signed-in customer, or none. `clear` says the cookie is stale (the app no longer knows the session). */
export async function readAccount(request: Request, env: AccountEnv, fetcher: typeof fetch = fetch): Promise<Read> {
  const token = await readSessionToken(request, env);
  if (!token) return {account: null, clear: hasSessionCookie(request), down: false};
  try {
    const out = await appOp<Account>(env, 'storefront.account', {session: token}, fetcher);
    if (out.ok && out.data) return {account: out.data, clear: false, down: false};
    return {account: null, clear: out.error?.code === 'unauthenticated', down: false};
  } catch (err) {
    if (err instanceof AppUnavailable) return {account: null, clear: false, down: true};
    throw err;
  }
}

/** The page the mailed link opens: /account/verify, which sends the browser on to `returnTo`. */
export function verifyUrl(request: Request, returnTo: string, dev = false): string {
  const origin = returnOrigin(new URL(request.url).origin, dev);
  return `${origin}/account/verify?return_to=${encodeURIComponent(safeReturnTo(returnTo))}`;
}

/** Ask for a link by address, or (the order status page) for the address of the buyer's own order. The app answers the
 *  same ok whether or not it sent anything. False: the app could not be reached or refused the request. */
export async function requestLink(
  env: AppEnv,
  who: {email: string} | {number: string; token: string},
  linkBase: string,
  fetcher: typeof fetch = fetch,
): Promise<boolean> {
  try {
    const out = await appOp(env, 'storefront.account_link', {...who, link_base: linkBase}, fetcher);
    return out.ok;
  } catch (err) {
    if (err instanceof AppUnavailable) return false;
    throw err;
  }
}

/** Spend a link: the session token, or null when the link is used up or expired. */
export async function verifyLink(env: AppEnv, token: string, fetcher: typeof fetch = fetch): Promise<string | null> {
  const out = await appOp<{session: string}>(env, 'storefront.account_verify', {token}, fetcher);
  return out.ok && out.data ? out.data.session : null;
}

/** Spend the six-digit code of a sign-in mail: the session token, or null for any wrong, expired or used-up code. */
export async function verifyCode(env: AppEnv, email: string, code: string, fetcher: typeof fetch = fetch): Promise<string | null> {
  const out = await appOp<{session: string}>(env, 'storefront.account_verify_code', {email, code}, fetcher);
  return out.ok && out.data ? out.data.session : null;
}

export const PAYMENT_WORDS: Record<string, string> = {
  none: 'Not paid',
  pending_async: 'Payment pending',
  paid: 'Paid',
  failed: 'Payment failed',
  partially_refunded: 'Partly refunded',
  refunded: 'Refunded',
};

export type OrderRow = {key: string; label: string; value: number | 'Free'; minus?: boolean};

/** The rows between the lines and the total of an order card, only from what the app sent: Subtotal, Discount, Shipping,
 *  and the VAT line (the order's own label). Nothing is invented: an order with only a total has no rows. */
export function orderBreakdown(q: AccountOrder['quote']): OrderRow[] {
  const rows: OrderRow[] = [];
  if (q.subtotal_minor == null) return rows;
  rows.push({key: 'subtotal', label: 'Subtotal', value: q.subtotal_minor});
  if (q.discount && q.discount.minor > 0) rows.push({key: 'discount', label: q.discount.code ? `Discount (${q.discount.code})` : 'Discount', value: q.discount.minor, minus: true});
  if (q.shipping_minor != null) rows.push({key: 'shipping', label: q.pickup ? 'Pickup at our Leuven office' : 'Shipping', value: q.shipping_minor === 0 ? 'Free' : q.shipping_minor});
  return rows;
}

/** The one status word of an order in the list. */
export function orderStatus(o: Pick<AccountOrder, 'state' | 'canceled' | 'payment_mode' | 'shipment'>): string {
  if (o.canceled) return 'Canceled';
  if (o.shipment?.tracking_number || o.state.fulfilment === 'fulfilled') return 'Shipped';
  if (o.payment_mode === 'none') return 'Test order, not paid';
  return PAYMENT_WORDS[o.state.payment] ?? o.state.payment;
}

// ---- Route logic (the /account pages) ----

const NO_STORE = {'Cache-Control': 'no-store'};

/** Same-origin browser POST; anything else is refused before the app is called. */
export function postOk(request: Request): boolean {
  return request.method === 'POST' && request.headers.get('Origin') === new URL(request.url).origin;
}

export type LoginResult = {sent: boolean; email: string; problem: string | null};

/** POST /account/login: mail a code and a link to the address in the form. Never says whether the address has orders. */
export async function sendLinkAction(request: Request, env: AccountEnv, dev = false): Promise<LoginResult> {
  const form = await request.formData();
  const email = String(form.get('email') ?? '').trim();
  if (!postOk(request)) return {sent: false, email, problem: 'Something went wrong. Reload the page and try again.'};
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || email.length > 254) return {sent: false, email, problem: 'Enter a valid email address.'};
  const ok = await requestLink(env, {email}, verifyUrl(request, String(form.get('return_to') ?? '/account'), dev));
  return ok ? {sent: true, email, problem: null} : {sent: false, email, problem: 'Sign-in is not available right now. Try again in a minute.'};
}

/** POST /account/login with intent=code: spend the six digits, set the session cookie, go on. A wrong code stays on the
 *  code step with one sentence; the app answers the same for every reason, so this does too. */
export async function codeAction(request: Request, env: AccountEnv): Promise<Response | LoginResult> {
  const form = await request.formData();
  const email = String(form.get('email') ?? '').trim();
  const code = String(form.get('code') ?? '').replace(/\s/g, '');
  if (!postOk(request)) return {sent: true, email, problem: 'Something went wrong. Reload the page and try again.'};
  if (!/^[0-9]{6}$/.test(code)) return {sent: true, email, problem: 'Enter the 6 digits from the mail.'};
  let session: string | null;
  try {
    session = await verifyCode(env, email, code);
  } catch (err) {
    if (err instanceof AppUnavailable) return {sent: true, email, problem: 'Sign-in is not available right now. Try again in a minute.'};
    throw err;
  }
  if (!session) return {sent: true, email, problem: 'That code did not work. It may have expired or been used. Check the latest mail, or go back and ask for a new one.'};
  const to = safeReturnTo(String(form.get('return_to') ?? '/account'));
  return new Response(null, {status: 303, headers: {...NO_STORE, Location: to, 'Set-Cookie': await sessionCookie(env).serialize(session)}});
}

/** The sign-in page that comes back to this invoice: a mail or QR link opened while signed out lands here. */
export const invoiceLogin = (number: string, clear: string | null) =>
  new Response(null, {
    status: 303,
    headers: {
      ...NO_STORE,
      Location: `/account/login?return_to=${encodeURIComponent(`/account/invoices/${encodeURIComponent(number)}`)}`,
      ...(clear ? {'Set-Cookie': clear} : {}),
    },
  });

const INVOICE_HEADERS = {...NO_STORE, 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer'};
/** The PDF: no CSP, because a browser's built-in viewer (pdf.js in Firefox, the viewer in Chrome) runs under the
 * document's CSP and a sandbox or default-src 'none' can leave it blank. nosniff keeps it a PDF; CORP keeps other
 * sites from embedding it. */
const PDF_HEADERS = {...INVOICE_HEADERS, 'Content-Type': 'application/pdf', 'Cross-Origin-Resource-Policy': 'same-origin'};
/** The stored HTML page of an older app invoice: locked down, it is rendered as a page. */
const HTML_HEADERS = {
  ...INVOICE_HEADERS,
  'Content-Type': 'text/html; charset=utf-8',
  'Content-Security-Policy': "default-src 'none'; img-src https: data:; style-src 'unsafe-inline'; sandbox",
};

/** The PDF bytes of a base64 field, or null when it is not a PDF. */
function pdfBytes(b64: unknown): ArrayBuffer | null {
  if (typeof b64 !== 'string' || !b64) return null;
  let raw: string;
  try {
    raw = atob(b64);
  } catch {
    return null;
  }
  if (!raw.startsWith('%PDF-')) return null;
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out.buffer;
}

/**
 * The page a customer sees when an invoice link cannot be served: a short page in the shop's colours with the way back
 * to the account and to support, never a bare "Not found" in a new tab. 404: not a document of this account (a number
 * cannot be probed, so it never says more). 503: the app did not answer.
 */
export function invoiceProblem(status: 404 | 503): Response {
  const [title, text] =
    status === 404
      ? ['Invoice not found', 'This invoice is not in the account you are signed in with. If you ordered with another email address, sign in with that one, or ask us through support with your order number.']
      : ['Invoice not available right now', 'Your invoice cannot be shown right now. Try again in a few minutes.'];
  const html =
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">` +
    `<meta name="robots" content="noindex"><title>${title} | OpenDrone</title><style>` +
    `body{margin:0;background:#0b0b0d;color:#e8e6e1;font:16px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif}` +
    `main{max-width:34rem;margin:15vh auto;padding:0 1.5rem}h1{font-size:1.75rem;line-height:1.2;margin:0 0 1rem}` +
    `a{color:#f5b301}p.links{display:flex;gap:1.5rem;flex-wrap:wrap}</style></head><body><main><h1>${title}</h1><p>${text}</p>` +
    `<p class="links"><a href="/account">Back to my account</a><a href="/support?topic=order">Ask us through support</a></p></main></body></html>`;
  return new Response(html, {
    status,
    headers: {...INVOICE_HEADERS, 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"},
  });
}

export type InvoiceDocument = {filename?: string; pdf_base64?: string | null; html?: string | null};

/** The response for a document the app sent: its PDF, or the stored HTML page of an older app invoice; else a 404. */
export function documentResponse(doc: InvoiceDocument): Response {
  const name = String(doc.filename ?? 'invoice').replace(/[^A-Za-z0-9._-]/g, '_');
  const pdf = pdfBytes(doc.pdf_base64);
  if (pdf) return new Response(pdf, {headers: {...PDF_HEADERS, 'Content-Disposition': `inline; filename="${name}"`}});
  if (typeof doc.html === 'string' && doc.html) {
    return new Response(doc.html, {headers: {...HTML_HEADERS, 'Content-Disposition': `inline; filename="${name}"`}});
  }
  return invoiceProblem(404);
}

/** What /account/invoices/<doc> accepts: an order number (with or without '#'), an invoice (OD...) or a credit note (ODC...). */
export const INVOICE_DOC = /^(#?\d{3,10}|ODC?\d{4}-\d{5})$/;

/**
 * GET /account/invoices/<doc>: an invoice or credit note of one of the signed-in customer's own orders, as the PDF the
 * app issued (or the stored HTML page of an older app invoice). <doc> is an order number (its invoice), an invoice
 * number or a credit note number. Signed out or with an expired session: sign in, then back here. The app answers only
 * for a document of the session's email; anything else is the same 404, so a number cannot be probed.
 */
export async function invoiceRoute(request: Request, env: AccountEnv, number: string, fetcher: typeof fetch = fetch): Promise<Response> {
  if (!INVOICE_DOC.test(number)) return invoiceProblem(404);
  const order = number.replace(/^#/, '');
  const token = await readSessionToken(request, env);
  if (!token) return invoiceLogin(order, hasSessionCookie(request) ? await clearSession(env) : null);
  try {
    const out = await appOp<InvoiceDocument>(
      env, 'storefront.account_invoice', {session: token, number: order}, fetcher);
    if (!out.ok || !out.data) {
      if (out.error?.code === 'unauthenticated') return invoiceLogin(order, await clearSession(env));
      return invoiceProblem(404);
    }
    return documentResponse(out.data);
  } catch (err) {
    if (err instanceof AppUnavailable) return invoiceProblem(503);
    throw err;
  }
}

/** POST /account/reorder: add the available lines of one past order to the cart, then show the cart. */
export async function reorderRoute(request: Request, env: AccountEnv): Promise<Response> {
  if (!postOk(request)) return new Response('Forbidden', {status: 403, headers: NO_STORE});
  const form = await request.formData();
  const number = String(form.get('number') ?? '');
  const {account} = await readAccount(request, env);
  const order = account?.orders.find((o) => o.number === number);
  if (!order) return new Response(null, {status: 303, headers: {...NO_STORE, Location: '/account'}});
  const add = order.reorder.lines.filter((l) => l.available).map((l) => ({variant: l.variant, qty: l.qty}));
  const lines = cleanLines([...(await readCart(request, env)), ...add]);
  return new Response(null, {status: 303, headers: {...NO_STORE, Location: '/shop/cart', 'Set-Cookie': await writeCart(lines, env)}});
}

/** GET /account/verify?token&return_to: spend the link, set the session cookie, go on. */
export async function verifyRoute(request: Request, env: AccountEnv): Promise<Response | {expired: true}> {
  const url = new URL(request.url);
  const token = url.searchParams.get('token') ?? '';
  const to = safeReturnTo(url.searchParams.get('return_to') ?? '/account');
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(token)) return {expired: true};
  let session: string | null;
  try {
    session = await verifyLink(env, token);
  } catch (err) {
    if (err instanceof AppUnavailable) return {expired: true};
    throw err;
  }
  if (!session) return {expired: true};
  return new Response(null, {status: 303, headers: {...NO_STORE, Location: to, 'Set-Cookie': await sessionCookie(env).serialize(session)}});
}

/** POST /account/logout: revoke at the app, drop the cookie, return to `return_to` (same-origin path) or the home page. */
export async function logoutRoute(request: Request, env: AccountEnv): Promise<Response> {
  if (!postOk(request)) return new Response('Forbidden', {status: 403, headers: NO_STORE});
  const form = await request.formData().catch(() => new FormData());
  const token = await readSessionToken(request, env);
  if (token) {
    try {
      await appOp(env, 'storefront.account_signout', {session: token});
    } catch (err) {
      if (!(err instanceof AppUnavailable)) throw err;
    }
  }
  return new Response(null, {status: 303, headers: {...NO_STORE, Location: safeReturnTo(String(form.get('return_to') ?? '/')), 'Set-Cookie': await clearSession(env)}});
}

/** POST /account/addresses: save, replace or remove one address. */
export async function addressRoute(request: Request, env: AccountEnv): Promise<{problem: string | null}> {
  if (!postOk(request)) return {problem: 'Something went wrong. Reload the page and try again.'};
  const token = await readSessionToken(request, env);
  if (!token) return {problem: 'You are signed out. Sign in again.'};
  const form = await request.formData();
  const f = (k: string) => String(form.get(k) ?? '').trim();
  const remove = f('intent') === 'remove';
  const address = {name: f('name'), line1: f('line1'), line2: f('line2'), postal_code: f('postal_code'), city: f('city'), country: f('country').toUpperCase(), phone: f('phone')};
  try {
    const out = await appOp(env, 'storefront.account_address', {session: token, id: f('id'), remove, ...(remove ? {} : {address})});
    if (out.ok) return {problem: null};
    return {problem: out.error?.code === 'bad_args' ? 'Check the address and phone number, then try again.' : out.error?.detail || 'We could not save the address.'};
  } catch (err) {
    if (err instanceof AppUnavailable) return {problem: 'Your account cannot be reached right now. Try again in a minute.'};
    throw err;
  }
}

export type BillingResult = {problem: string | null; field?: string; status?: 'saved' | 'requested'};

const BILLING_PROBLEMS: Record<string, string> = {
  not_found: 'We cannot find that order on your account.',
  conflict: 'This order cannot be changed right now.',
  bad_args: 'Check the details and try again.',
  upstream_unreachable: 'The VAT check is slow right now. Try again in a minute.',
  // An app that does not have the operation yet (it answers unknown_op): the order is there, the form is not.
  unknown_op: 'Company details cannot be changed here yet. Reply to your order mail and we will do it.',
  not_enabled: 'Company details cannot be changed here yet. Reply to your order mail and we will do it.',
  forbidden: 'Company details cannot be changed here yet. Reply to your order mail and we will do it.',
};

/** Invoice and credit note numbers the account can open by number; any other (a legacy number) opens by the order. */
const DOCUMENT_NUMBER = /^ODC?\d{4}-\d{5}$/;

/** The account link of an order's invoice: by its number, or by the order's number for a legacy invoice number. */
export function invoiceHref(doc: {number: string}, order: string): string {
  const ref = DOCUMENT_NUMBER.test(doc.number) ? doc.number : order.replace(/^#/, '');
  return `/account/invoices/${encodeURIComponent(ref)}`;
}

/**
 * POST /account/billing: the company, VAT number or billing address for the invoice of one of the customer's orders.
 * Before the invoice they go on it; after, they become a change request the shop checks. The app checks the VAT number
 * in the EU VAT register (VIES) and owns every refusal; this only says it in words.
 */
export async function billingRoute(request: Request, env: AccountEnv, fetcher: typeof fetch = fetch): Promise<BillingResult> {
  if (!postOk(request)) return {problem: 'Something went wrong. Reload the page and try again.'};
  const token = await readSessionToken(request, env);
  if (!token) return {problem: 'You are signed out. Sign in again.'};
  return billingSend(await request.formData(), env, 'storefront.account_billing_request', {session: token}, fetcher);
}

/** The app's refusal as a sentence: some of its texts come without the closing full stop. */
export const sentence = (text: string) => (/[.!?]$/.test(text.trim()) ? text.trim() : `${text.trim()}.`);

/**
 * The billing form sent to the app: `op` and `identity` are the account session's (storefront.account_billing_request,
 * {session}) or the Shopify-account site's (customer.billing_request, {email}). The app owns every refusal; this
 * says it in words.
 */
export async function billingSend(form: FormData, env: AppEnv, op: string, identity: Record<string, string>,
  fetcher: typeof fetch = fetch): Promise<BillingResult> {
  const f = (k: string) => String(form.get(k) ?? '').trim();
  const number = f('number').replace(/^#/, '');
  if (!/^\d{3,10}$/.test(number)) return {problem: BILLING_PROBLEMS.not_found};
  const clear = f('clear') !== '';
  const args: Record<string, unknown> = {...identity, number, company: clear ? '' : f('company'), vat_number: clear ? '' : f('vat_number')};
  if (clear) args.clear = true;
  if (f('address1')) {
    args.address = {name: f('name'), address1: f('address1'), address2: f('address2'), zip: f('zip'), city: f('city'), country: f('country').toUpperCase()};
  }
  try {
    const out = await appOp<{status: 'saved' | 'requested'}>(env, op, args, fetcher);
    if (out.ok && out.data) return {problem: null, status: out.data.status};
    const code = out.error?.code ?? '';
    if (code === 'unauthenticated') return {problem: 'You are signed out. Sign in again.'};
    const field = typeof (out.error as {field?: unknown} | undefined)?.field === 'string' ? String((out.error as {field?: string}).field) : undefined;
    if (code === 'invalid' || code === 'rate_limited' || code === 'upstream_unreachable' || code === 'conflict') {
      return {problem: sentence(out.error?.detail || BILLING_PROBLEMS[code] || BILLING_PROBLEMS.bad_args), field};
    }
    return {problem: BILLING_PROBLEMS[code] ?? 'We could not save the details. Try again in a minute.'};
  } catch (err) {
    if (err instanceof AppUnavailable) return {problem: 'Your account cannot be reached right now. Try again in a minute.'};
    throw err;
  }
}
