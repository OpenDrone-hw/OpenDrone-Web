/**
 * Invoices in Shopify-account mode (ACCOUNTS_ENABLED=1 without COMMERCE_SOURCE=app): the customer signs in through
 * Shopify's customer accounts and their orders come from Shopify, but the invoices, credit notes and the company
 * details for the invoice are the incutec app's. The Worker asks the app's customer API (customer.invoices,
 * customer.invoice_pdf, customer.billing_request) with the email of the signed-in Shopify customer, server side
 * only; the app checks every order and document belongs to that email.
 *
 * Every customer.* call carries the signed customer assertion (customer-assertion.ts, CUSTOMER_ASSERTION_KEY).
 *
 * Graceful by design: without APP_API_URL, the storefront token or the assertion key, while the app's customer API is
 * off (customer.status, customerApiLive), or when the app does not answer or does not have the operations
 * (unknown_op, not_enabled, forbidden), the account page just shows no invoice features. Never an error page.
 */
import {accountsEnabled} from '../accounts/config.ts';
import {readSession} from '../accounts/sessions.ts';
import {adminGraphql, type AdminEnv} from '../preorder-fulfilment.ts';
import {type AppEnv, appOp, AppUnavailable, READ_TIMEOUT_MS} from './app-api.ts';
import {assertionKeyOk} from './customer-assertion.ts';
import {
  type AccountOrder,
  appAccountsEnabled,
  billingSend,
  type BillingResult,
  documentResponse,
  INVOICE_DOC,
  type InvoiceDocument,
  invoiceLogin,
  postOk,
} from './app-account.ts';

export type CustomerInvoiceEnv = AppEnv & AdminEnv & {ACCOUNTS_ENABLED?: string; SUPPORT_DB?: D1Database};

/** The invoice parts of an order the app knows, keyed by the Shopify order name ("#1595"). */
export type OrderInvoice = Pick<AccountOrder, 'number' | 'invoice' | 'credit_notes' | 'invoice_expected' | 'billing_request' | 'billing_details' | 'canceled'>;

const NO_STORE = {'Cache-Control': 'no-store'};

/** Shopify-account mode with the app's customer API configured: the app's address, its token and the assertion key. */
export function shopifyInvoicesEnabled(env: Partial<CustomerInvoiceEnv>): boolean {
  return (
    accountsEnabled(env) &&
    !appAccountsEnabled(env) &&
    Boolean(env.APP_API_URL?.trim()) &&
    Boolean(env.APP_STOREFRONT_TOKEN?.trim()) &&
    assertionKeyOk(env.CUSTOMER_ASSERTION_KEY)
  );
}

/** How long the account page waits for one of its customer API reads before it shows the page without that part. */
export const ACCOUNT_READ_TIMEOUT_MS = 4_000;

/** How long a customer.status answer counts as fresh before the app is asked again. */
const STATUS_FRESH_MS = 60 * 1000;
/** How long the last good answer stands in for a failed ask. */
const STATUS_GOOD_MS = 5 * 60 * 1000;
/** How long a failed ask (error, refusal, timeout) is remembered before the app is asked again. */
const STATUS_FAIL_MS = 30 * 1000;
/** The longest a page waits for customer.status; the ask itself may run on. */
export const STATUS_WAIT_MS = 1500;

type StatusMemo = {good?: {enabled: boolean; at: number}; failedUntil?: number; pending?: Promise<boolean | null>};
const statusMemo = new Map<string, StatusMemo>();

export type LiveOpts = {fetcher?: typeof fetch; now?: () => number; waitMs?: number; defer?: (p: Promise<unknown>) => void};

/**
 * Whether the app's customer API is live at both ends: this site has the app's settings and the assertion key
 * (shopifyInvoicesEnabled) and the app's [customer_api] is enabled with its key (customer.status). Per isolate: a good
 * answer is used for a minute, then asked again; a failed ask is remembered for 30 s, and meanwhile the last good
 * answer stands if it is at most 5 minutes old, else it is off. The caller waits at most `waitMs` (1.5 s); a slower
 * app gets the same fallback, and its answer is kept for the next request once it comes (`defer` keeps the Worker
 * alive for it).
 */
export async function customerApiLive(env: CustomerInvoiceEnv, opts: LiveOpts = {}): Promise<boolean> {
  if (!shopifyInvoicesEnabled(env)) return false;
  const now = opts.now ?? Date.now;
  const key = `${env.APP_API_URL ?? ''}|${env.APP_PROJECT ?? ''}`;
  const memo = statusMemo.get(key) ?? {};
  statusMemo.set(key, memo);
  const fallback = () => (memo.good && now() - memo.good.at <= STATUS_GOOD_MS ? memo.good.enabled : false);
  if (memo.good && now() - memo.good.at < STATUS_FRESH_MS) return memo.good.enabled;
  if (memo.failedUntil && memo.failedUntil > now()) return fallback();
  if (!memo.pending) {
    memo.pending = (async () => {
      try {
        const out = await appOp<{enabled?: boolean}>(env, 'customer.status', {}, opts.fetcher ?? fetch, READ_TIMEOUT_MS);
        // A refusal (no grant, an error envelope) is a failure; only a real answer is a good one.
        if (!out.ok || typeof out.data?.enabled !== 'boolean') throw new Error(out.error?.code ?? 'no answer');
        memo.good = {enabled: out.data.enabled, at: now()};
        memo.failedUntil = undefined;
        return out.data.enabled;
      } catch {
        memo.failedUntil = now() + STATUS_FAIL_MS;
        return null;
      } finally {
        memo.pending = undefined;
      }
    })();
    opts.defer?.(memo.pending);
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const waited = await Promise.race([
    memo.pending,
    new Promise<'late'>((resolve) => (timer = setTimeout(() => resolve('late'), opts.waitMs ?? STATUS_WAIT_MS))),
  ]);
  clearTimeout(timer);
  return typeof waited === 'boolean' ? waited : fallback();
}

/**
 * Whether the customer finds their invoices in the account right now: app accounts (the test shop: the app's own
 * account pages), or Shopify accounts with the app's customer API live. What points customers to the account for an
 * invoice (the support link, the Ask answer, the order ticket's mail) follows this; while it is off they get a ticket.
 */
export async function invoicesLive(env: Partial<CustomerInvoiceEnv>, opts: LiveOpts = {}): Promise<boolean> {
  if (appAccountsEnabled(env)) return true;
  return customerApiLive(env as CustomerInvoiceEnv, opts);
}

const EMAIL_QUERY = `#graphql
  query OpenDroneCustomerEmail($id: ID!) {
    customer(id: $id) { email }
  }`;

/**
 * The emails of the dev server's test customers (the test IdP's picker), the same as the account page's mock
 * (account._index devMockAccount): a local run never reads the shared Shopify store.
 */
export const DEV_CUSTOMER_EMAILS: Record<string, string> = {
  'gid://shopify/Customer/test-1': 'jane@example.com',
  'gid://shopify/Customer/test-2': 'sam@example.com',
};

/** The email of the signed-in Shopify customer (read live from Shopify by the session's customer), or null. */
export async function sessionEmail(request: Request, env: CustomerInvoiceEnv, fetcher: typeof fetch = fetch): Promise<string | null> {
  const session = await readSession(env.SUPPORT_DB, request);
  if (!session) return null;
  // Dev server only (folded to false in a build): the mock customer's email, as the account page shows it.
  if (typeof import.meta.env !== 'undefined' && import.meta.env.DEV) return DEV_CUSTOMER_EMAILS[session.shopifyGid] ?? null;
  try {
    const out = await adminGraphql<{customer: {email: string | null} | null}>(env, EMAIL_QUERY, {id: session.shopifyGid}, fetcher);
    const email = out.customer?.email?.trim();
    return email ? email : null;
  } catch {
    return null;
  }
}

/** The app's invoice view of the customer's orders, by order name; null when it is not available (features hidden). */
export async function readOrderInvoices(
  env: CustomerInvoiceEnv,
  email: string,
  fetcher: typeof fetch = fetch,
  timeoutMs: number = READ_TIMEOUT_MS,
): Promise<Record<string, OrderInvoice> | null> {
  if (!shopifyInvoicesEnabled(env)) return null;
  try {
    const out = await appOp<{orders: OrderInvoice[]}>(env, 'customer.invoices', {email}, fetcher, timeoutMs);
    if (!out.ok || !out.data || !Array.isArray(out.data.orders)) return null;
    const byName: Record<string, OrderInvoice> = {};
    for (const o of out.data.orders) {
      if (o && typeof o.number === 'string') byName[o.number] = o;
    }
    return byName;
  } catch {
    return null;
  }
}

/**
 * GET /account/invoices/<doc> in Shopify-account mode: the document from the app for the signed-in customer's email.
 * Signed out: sign in, then back here. Anything the app does not serve for this email is the same 404.
 */
export async function customerInvoiceRoute(request: Request, env: CustomerInvoiceEnv, number: string, fetcher: typeof fetch = fetch): Promise<Response> {
  if (!shopifyInvoicesEnabled(env) || !INVOICE_DOC.test(number)) return new Response('Not found', {status: 404, headers: NO_STORE});
  const doc = number.replace(/^#/, '');
  const email = await sessionEmail(request, env, fetcher);
  if (!email) return invoiceLogin(doc, null);
  try {
    const out = await appOp<InvoiceDocument>(env, 'customer.invoice_pdf', {email, number: doc}, fetcher);
    if (!out.ok || !out.data) return new Response('Not found', {status: 404, headers: NO_STORE});
    return documentResponse(out.data);
  } catch (err) {
    if (err instanceof AppUnavailable) return new Response('The invoice cannot be reached right now.', {status: 503, headers: NO_STORE});
    throw err;
  }
}

/** POST /account/billing in Shopify-account mode: the billing form, for the signed-in customer's email. */
export async function customerBillingRoute(request: Request, env: CustomerInvoiceEnv, fetcher: typeof fetch = fetch): Promise<BillingResult> {
  if (!postOk(request)) return {problem: 'Something went wrong. Reload the page and try again.'};
  if (!shopifyInvoicesEnabled(env)) return {problem: 'Company details cannot be changed here yet. Reply to your order mail and we will do it.'};
  const email = await sessionEmail(request, env, fetcher);
  if (!email) return {problem: 'You are signed out. Sign in again.'};
  return billingSend(await request.formData(), env, 'customer.billing_request', {email}, fetcher);
}
