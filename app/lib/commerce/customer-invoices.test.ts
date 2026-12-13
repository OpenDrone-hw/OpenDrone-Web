import assert from 'node:assert/strict';
import {describe, it} from 'node:test';
import {testD1} from '../support/testing.ts';
import {createSession, SESSION_COOKIE, upsertAccount} from '../accounts/sessions.ts';
import {customerApiLive, customerBillingRoute, customerInvoiceRoute, invoicesLive, readOrderInvoices, shopifyInvoicesEnabled, type CustomerInvoiceEnv} from './customer-invoices.ts';

const GID = 'gid://shopify/Customer/7001';
const PDF = btoa('%PDF-1.7 test');
const KEY = 'assertion-key-for-tests-only-0123456789';

async function env(extra: Partial<CustomerInvoiceEnv & Record<string, string>> = {}): Promise<CustomerInvoiceEnv & Record<string, unknown>> {
  const db = await testD1();
  assert.ok(db, 'node:sqlite required');
  return {
    ACCOUNTS_ENABLED: '1',
    SESSION_SECRET: 'session-secret',
    SESSION_ENC_KEY: 'enc-key',
    SUPPORT_DB: db,
    SHOPIFY_STORE_DOMAIN: 'opendrone-test.myshopify.com',
    SHOPIFY_ADMIN_API_TOKEN: 'shpat_test',
    APP_API_URL: 'https://app.example',
    APP_PROJECT: 'opendrone',
    APP_STOREFRONT_TOKEN: 'storefront-token',
    APP_ACCESS_CLIENT_ID: 'id',
    APP_ACCESS_CLIENT_SECRET: 'secret',
    CUSTOMER_ASSERTION_KEY: KEY,
    ...extra,
  } as CustomerInvoiceEnv & Record<string, unknown>;
}

/** A browser signed in through Shopify customer accounts (the production account mode): its Cookie header. */
async function signedIn(e: CustomerInvoiceEnv & Record<string, unknown>): Promise<string> {
  const accountId = await upsertAccount(e.SUPPORT_DB!, GID);
  const {cookieValue} = await createSession(e.SUPPORT_DB!, e as never, accountId, '');
  return `${SESSION_COOKIE}=${cookieValue}`;
}

type Call = {url: string; body: Record<string, unknown>};

/** Shopify answers the session customer's email; the app answers per operation with `app`. */
function fake(app: (op: string, body: Record<string, unknown>) => unknown, calls: Call[] = []): typeof fetch {
  return (async (url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    calls.push({url, body});
    if (url.includes('myshopify.com')) {
      return new Response(JSON.stringify({data: {customer: {email: 'Jane@Example.com'}}}), {headers: {'content-type': 'application/json'}});
    }
    const op = decodeURIComponent(url.split('/api/ops/')[1] ?? '');
    return new Response(JSON.stringify(app(op, body)), {headers: {'content-type': 'application/json'}});
  }) as unknown as typeof fetch;
}

describe('invoices in Shopify-account mode', () => {
  it('is on only with Shopify accounts, without app accounts, and with the app and the assertion key configured', () => {
    assert.equal(shopifyInvoicesEnabled({ACCOUNTS_ENABLED: '1', APP_API_URL: 'https://app.example', APP_STOREFRONT_TOKEN: 't', CUSTOMER_ASSERTION_KEY: KEY}), true);
    assert.equal(shopifyInvoicesEnabled({ACCOUNTS_ENABLED: '1', APP_API_URL: 'https://app.example', APP_STOREFRONT_TOKEN: 't'}), false);
    assert.equal(shopifyInvoicesEnabled({ACCOUNTS_ENABLED: '1', APP_API_URL: 'https://app.example', APP_STOREFRONT_TOKEN: 't', CUSTOMER_ASSERTION_KEY: 'short'}), false);
    assert.equal(shopifyInvoicesEnabled({ACCOUNTS_ENABLED: '1', APP_STOREFRONT_TOKEN: 't'}), false);
    assert.equal(shopifyInvoicesEnabled({ACCOUNTS_ENABLED: '1', APP_API_URL: 'https://app.example'}), false);
    assert.equal(shopifyInvoicesEnabled({ACCOUNTS_ENABLED: '0', APP_API_URL: 'https://app.example', APP_STOREFRONT_TOKEN: 't'}), false);
    assert.equal(shopifyInvoicesEnabled({ACCOUNTS_ENABLED: '1', COMMERCE_SOURCE: 'app', APP_API_URL: 'https://app.example', APP_STOREFRONT_TOKEN: 't'}), false);
  });

  it('serves the signed-in customer\'s own invoice and 404s a foreign one, asking the app with the session\'s email', async () => {
    const e = await env();
    const cookie = await signedIn(e);
    const calls: Call[] = [];
    const app = (op: string, body: Record<string, unknown>) =>
      op === 'customer.invoice_pdf' && body.number === 'OD2026-00001'
        ? {ok: true, data: {number: 'OD2026-00001', filename: 'Invoice-OD2026-00001.pdf', pdf_base64: PDF}}
        : {ok: false, error: {code: 'not_found', detail: 'no such invoice'}};
    const get = (doc: string) => customerInvoiceRoute(new Request(`https://shop.example/account/invoices/${doc}`, {headers: {Cookie: cookie}}), e, doc, fake(app, calls));
    const own = await get('OD2026-00001');
    assert.equal(own.status, 200);
    assert.equal(own.headers.get('content-type'), 'application/pdf');
    const appCall = calls.find((c) => c.url.endsWith('/api/ops/customer.invoice_pdf'));
    assert.equal(appCall?.body.email, 'Jane@Example.com');
    assert.equal(appCall?.body.project, 'opendrone');
    assert.match(String(appCall?.body.assertion), /^v1\.\d+\.[A-Za-z0-9_-]{24}\.[0-9a-f]{64}$/);
    // Another customer's document, another customer's order number: the app refuses, the page is a plain 404.
    for (const doc of ['OD2026-00002', '3302', '%233302']) assert.equal((await get(doc)).status, 404, doc);
  });

  it('sends a signed-out visitor to sign in, and 404s without calling anyone when it is off or the number is bad', async () => {
    const e = await env();
    const calls: Call[] = [];
    const out = await customerInvoiceRoute(new Request('https://shop.example/account/invoices/OD2026-00001'), e, 'OD2026-00001', fake(() => ({}), calls));
    assert.equal(out.status, 303);
    assert.match(out.headers.get('Location') ?? '', /^\/account\/login\?return_to=%2Faccount%2Finvoices%2FOD2026-00001$/);
    assert.equal((await customerInvoiceRoute(new Request('https://shop.example/x'), e, '../etc', fake(() => ({}), calls))).status, 404);
    const off = await env({APP_API_URL: ''});
    assert.equal((await customerInvoiceRoute(new Request('https://shop.example/x'), off, 'OD2026-00001', fake(() => ({}), calls))).status, 404);
    assert.equal(calls.length, 0);
  });

  it('hides the invoice features when the app does not have them, never an error', async () => {
    const e = await env();
    for (const answer of [{ok: false, error: {code: 'unknown_op', detail: 'Unknown operation.'}}, {ok: false, error: {code: 'not_enabled', detail: ''}},
      {ok: false, error: {code: 'forbidden', detail: ''}}, {ok: true, data: {}}]) {
      assert.equal(await readOrderInvoices(e, 'jane@example.com', fake(() => answer)), null);
    }
    const down = (async () => {
      throw new TypeError('network');
    }) as unknown as typeof fetch;
    assert.equal(await readOrderInvoices(e, 'jane@example.com', down), null);
    assert.equal(await readOrderInvoices(await env({APP_API_URL: ''}), 'jane@example.com', fake(() => ({}))), null);
    const got = await readOrderInvoices(e, 'jane@example.com', fake(() => ({ok: true, data: {orders: [
      {number: '#3301', invoice: {number: 'OD2026-00001', issued_at: '2026-12-01T10:00:00Z'}, credit_notes: [], invoice_expected: 'paid', canceled: false},
    ]}})));
    assert.equal(got?.['#3301']?.invoice?.number, 'OD2026-00001');
  });

  it('sends the billing form with the session\'s email, never one from the form', async () => {
    const e = await env();
    const cookie = await signedIn(e);
    const calls: Call[] = [];
    const post = (body: Record<string, string>, origin = 'https://shop.example') => new Request('https://shop.example/account/billing',
      {method: 'POST', headers: {Origin: origin, Cookie: cookie}, body: new URLSearchParams(body)});
    const out = await customerBillingRoute(post({number: '3301', company: 'Example School VZW', email: 'attacker@example.com'}), e,
      fake(() => ({ok: true, data: {status: 'saved'}}), calls));
    assert.deepEqual(out, {problem: null, status: 'saved'});
    const appCall = calls.find((c) => c.url.endsWith('/api/ops/customer.billing_request'));
    assert.equal(appCall?.body.email, 'Jane@Example.com');
    assert.equal(appCall?.body.number, '3301');
    // A foreign order: the app's not_found in words; another site's post never reaches the app.
    assert.equal((await customerBillingRoute(post({number: '3302', company: 'X'}), e, fake(() => ({ok: false, error: {code: 'not_found'}})))).problem,
      'We cannot find that order on your account.');
    const n = calls.length;
    assert.ok((await customerBillingRoute(post({number: '3301'}, 'https://evil.example'), e, fake(() => ({}), calls))).problem);
    assert.equal(calls.length, n);
  });
});

describe('customerApiLive: the customer API is on at both ends', () => {
  const status = (answer: unknown, calls: string[] = []) =>
    (async (url: string) => {
      calls.push(url);
      if (answer instanceof Error) throw answer;
      return new Response(JSON.stringify(answer), {headers: {'content-type': 'application/json'}});
    }) as unknown as typeof fetch;

  it('is off without asking the app while this site lacks a setting or the key', async () => {
    const calls: string[] = [];
    for (const extra of [{APP_API_URL: ''}, {CUSTOMER_ASSERTION_KEY: ''}, {ACCOUNTS_ENABLED: '0'}]) {
      assert.equal(await customerApiLive(await env({...extra, APP_PROJECT: 'live-off'}), {fetcher: status({ok: true, data: {enabled: true}}, calls)}), false);
    }
    assert.equal(calls.length, 0);
  });

  it('follows customer.status, keeps a good answer for a minute and treats a refusal as off', async () => {
    let t = 1_000_000;
    const now = () => t;
    const calls: string[] = [];
    const e = await env({APP_PROJECT: 'live-a'});
    assert.equal(await customerApiLive(e, {now, fetcher: status({ok: true, data: {enabled: true}}, calls)}), true);
    assert.equal(await customerApiLive(e, {now, fetcher: status({ok: true, data: {enabled: false}}, calls)}), true, 'fresh for a minute');
    assert.equal(calls.length, 1);
    t += 61_000;
    assert.equal(await customerApiLive(e, {now, fetcher: status({ok: true, data: {enabled: false}}, calls)}), false);
    const refused = await env({APP_PROJECT: 'live-b'});
    assert.equal(await customerApiLive(refused, {now, fetcher: status({ok: false, error: {code: 'forbidden'}})}), false);
    assert.equal(await customerApiLive(await env({APP_PROJECT: 'live-c'}), {now, fetcher: status(new TypeError('down'))}), false);
  });

  it('counts app accounts as having the invoices, without asking', async () => {
    const calls: string[] = [];
    assert.equal(await invoicesLive({COMMERCE_SOURCE: 'app', APP_API_URL: 'https://app.example', ACCOUNTS_ENABLED: '1'}, {fetcher: status({}, calls)}), true);
    assert.equal(await invoicesLive({}, {fetcher: status({}, calls)}), false);
    assert.equal(calls.length, 0);
  });
});
