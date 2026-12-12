import assert from 'node:assert/strict';
import {describe, it} from 'node:test';
import {appAccountsEnabled, billingRoute, codeAction, invoiceHref, invoiceRoute, orderBreakdown, orderStatus, readAccount, reorderRoute, requestLink, sessionCookie, verifyCode, verifyLink, verifyUrl, type AccountEnv} from './app-account.ts';

const ENV: AccountEnv = {
  COMMERCE_SOURCE: 'app',
  APP_API_URL: 'https://app.example',
  APP_STOREFRONT_TOKEN: 'b',
  SESSION_SECRET: 'secret',
  ACCOUNTS_ENABLED: '1',
};
const json = (body: unknown) => new Response(JSON.stringify(body), {headers: {'content-type': 'application/json'}});

describe('app accounts', () => {
  it('need the app source and ACCOUNTS_ENABLED exactly 1', () => {
    assert.equal(appAccountsEnabled(ENV), true);
    assert.equal(appAccountsEnabled({...ENV, ACCOUNTS_ENABLED: '0'}), false);
    assert.equal(appAccountsEnabled({ACCOUNTS_ENABLED: '1'}), false);
  });

  it('read the account with the session of the signed cookie, and flag a stale one', async () => {
    const calls: Array<{url: string; body: Record<string, unknown>}> = [];
    const cookie = (await sessionCookie(ENV).serialize('s'.repeat(43))).split(';')[0];
    const reply = (body: unknown) => (async (url: string, init: RequestInit) => {
      calls.push({url, body: JSON.parse(String(init.body)) as Record<string, unknown>});
      return json(body);
    }) as unknown as typeof fetch;
    const req = new Request('https://shop.example/account', {headers: {Cookie: cookie}});
    const ok = await readAccount(req, ENV, reply({ok: true, data: {email: 'a@b.co', orders: [], addresses: [], since: ''}}));
    assert.equal(ok.account?.email, 'a@b.co');
    assert.equal(calls[0].url, 'https://app.example/api/ops/storefront.account');
    assert.equal(calls[0].body.session, 's'.repeat(43));
    const stale = await readAccount(req, ENV, reply({ok: false, error: {code: 'unauthenticated', detail: ''}}));
    assert.deepEqual([stale.account, stale.clear], [null, true]);
    const none = await readAccount(new Request('https://shop.example/account'), ENV, reply({}));
    assert.deepEqual([none.account, none.clear, calls.length], [null, false, 2]);
  });

  it('name the verify page with a safe return path, and report an app that is down', async () => {
    const req = new Request('https://shop.example/account/login');
    assert.equal(verifyUrl(req, '/shop/cart'), 'https://shop.example/account/verify?return_to=%2Fshop%2Fcart');
    assert.equal(verifyUrl(req, '//evil.example'), 'https://shop.example/account/verify?return_to=%2F');
    const down = (async () => { throw new Error('x'); }) as unknown as typeof fetch;
    assert.equal(await requestLink(ENV, {email: 'a@b.co'}, 'https://shop.example/account/verify', down), false);
    assert.equal(await verifyLink(ENV, 't'.repeat(40), (async () => json({ok: false})) as unknown as typeof fetch), null);
  });

  it('show the breakdown an order carries and nothing more', () => {
    const q = {total_minor: 1050, currency: 'EUR'};
    assert.deepEqual(orderBreakdown(q), []);
    const full = {...q, subtotal_minor: 200, shipping_minor: 850, discount: {code: 'HI', minor: 0}};
    assert.deepEqual(orderBreakdown(full).map((r) => [r.label, r.value]), [['Subtotal', 200], ['Shipping', 850]]);
    const more = {...full, shipping_minor: 0, discount: {code: 'HI', minor: 50}};
    assert.deepEqual(orderBreakdown(more).map((r) => [r.label, r.value, !!r.minus]), [['Subtotal', 200, false], ['Discount (HI)', 50, true], ['Shipping', 'Free', false]]);
  });

  it('say one status word per order', () => {
    const base = {state: {payment: 'paid', fulfilment: 'unfulfilled'}, canceled: false};
    assert.equal(orderStatus(base), 'Paid');
    assert.equal(orderStatus({...base, shipment: {tracking_number: 'Z1'}}), 'Shipped');
    assert.equal(orderStatus({...base, payment_mode: 'none'}), 'Test order, not paid');
    assert.equal(orderStatus({...base, canceled: true}), 'Canceled');
  });
});

describe('app account sign-in by code', () => {
  const cookieOf = async (token: string) => (await sessionCookie(ENV).serialize(token)).split(';')[0];
  const post = (body: Record<string, string>) =>
    new Request('https://shop.example/account/login', {method: 'POST', headers: {Origin: 'https://shop.example'}, body: new URLSearchParams(body)});

  it('verifyCode sends the address and the code, and answers null for any refusal', async () => {
    const seen: Array<{url: string; body: Record<string, unknown>}> = [];
    const f = (async (url: string, init: RequestInit) => {
      seen.push({url, body: JSON.parse(String(init.body)) as Record<string, unknown>});
      return json({ok: false, error: {code: 'invalid_code', detail: 'x'}});
    }) as unknown as typeof fetch;
    assert.equal(await verifyCode(ENV, 'a@b.co', '123456', f), null);
    assert.equal(seen[0].url, 'https://app.example/api/ops/storefront.account_verify_code');
    assert.equal(seen[0].body.email, 'a@b.co');
    assert.equal(seen[0].body.code, '123456');
    const ok = (async () => json({ok: true, data: {session: 's'.repeat(43)}})) as unknown as typeof fetch;
    assert.equal(await verifyCode(ENV, 'a@b.co', '123456', ok), 's'.repeat(43));
  });

  it('codeAction refuses a bad shape and a foreign origin before calling the app', async () => {
    const short = await codeAction(post({email: 'a@b.co', code: '12345'}), ENV);
    assert.ok(!(short instanceof Response) && /6 digits/.test(short.problem ?? ''));
    const foreign = await codeAction(new Request('https://shop.example/account/login', {method: 'POST', headers: {Origin: 'https://evil.example'}, body: new URLSearchParams({email: 'a@b.co', code: '123456'})}), ENV);
    assert.ok(!(foreign instanceof Response) && foreign.problem);
  });

  it('invoiceRoute sends a signed-out visitor to sign-in and back, serves the PDF only through the app, never a probe', async () => {
    const out = await invoiceRoute(new Request('https://shop.example/account/invoices/1595'), ENV, '1595');
    assert.equal(out.status, 303);
    assert.equal(out.headers.get('Location'), '/account/login?return_to=%2Faccount%2Finvoices%2F1595');
    const hash = await invoiceRoute(new Request('https://shop.example/x'), ENV, '#1595');
    assert.equal(hash.headers.get('Location'), '/account/login?return_to=%2Faccount%2Finvoices%2F1595');
    for (const bad of ['../x', '.hidden', 'a/b', '1'.repeat(11), '12', '', 'T-1', 'OD2026-1', 'ODX2026-00001', 'od2026-00001', 'OD2026-00001.pdf']) {
      assert.equal((await invoiceRoute(new Request('https://shop.example/x'), ENV, bad)).status, 404, bad);
    }
    const cookie = await cookieOf('s'.repeat(43));
    const signed = () => new Request('https://shop.example/account/invoices/1595', {headers: {Cookie: cookie}});
    const calls: Array<{url: string; body: Record<string, unknown>}> = [];
    const reply = (body: unknown) => (async (url: string, init: RequestInit) => {
      calls.push({url, body: JSON.parse(String(init.body)) as Record<string, unknown>});
      return json(body);
    }) as unknown as typeof fetch;
    const pdf = btoa('%PDF-1.4\n% test\n%%EOF\n');
    const ok = await invoiceRoute(signed(), ENV, '1595', reply({ok: true, data: {number: 'OD2026-00001', filename: 'invoice-OD2026-00001.pdf', pdf_base64: pdf, html: null}}));
    assert.equal(ok.status, 200);
    assert.equal(ok.headers.get('Content-Type'), 'application/pdf');
    assert.equal(ok.headers.get('Content-Disposition'), 'inline; filename="invoice-OD2026-00001.pdf"');
    assert.equal(ok.headers.get('Cache-Control'), 'no-store');
    assert.equal(ok.headers.get('X-Content-Type-Options'), 'nosniff');
    // No CSP on the PDF: a sandbox or default-src 'none' can blank the browser's built-in viewer (review finding 18).
    assert.equal(ok.headers.get('Content-Security-Policy'), null);
    assert.equal(ok.headers.get('Cross-Origin-Resource-Policy'), 'same-origin');
    assert.equal(new TextDecoder().decode(await ok.arrayBuffer()).slice(0, 5), '%PDF-');
    assert.equal(calls[0].url, 'https://app.example/api/ops/storefront.account_invoice');
    assert.deepEqual([calls[0].body.session, calls[0].body.number], ['s'.repeat(43), '1595']);
    // Another customer's order or a made-up number: the app refuses, the shop answers the same 404.
    const missing = await invoiceRoute(signed(), ENV, '1595', reply({ok: false, error: {code: 'not_found', detail: 'no such invoice'}}));
    assert.equal(missing.status, 404);
    // A page with the way back, never a bare "Not found" in the tab the invoice link opened.
    assert.match(missing.headers.get('Content-Type') ?? '', /text\/html/);
    const page = await missing.text();
    assert.match(page, /href="\/account"/);
    assert.match(page, /href="\/support\?topic=order"/);
    assert.doesNotMatch(page, /\u2014/);
    // Not a PDF and no HTML: 404, never the raw payload.
    assert.equal((await invoiceRoute(signed(), ENV, '1595', reply({ok: true, data: {filename: 'x.pdf', pdf_base64: btoa('<html>'), html: null}}))).status, 404);
    // Older app invoice: the stored HTML page, sandboxed.
    const html = await invoiceRoute(signed(), ENV, '1595', reply({ok: true, data: {filename: 'invoice-1.html', html: '<p>x</p>'}}));
    assert.equal(html.headers.get('Content-Type'), 'text/html; charset=utf-8');
    assert.match(html.headers.get('Content-Security-Policy') ?? '', /sandbox/);
    // Invoice and credit note numbers go to the app as they are; a foreign credit note is the same 404.
    for (const doc of ['OD2026-00001', 'ODC2026-00001']) {
      const before = calls.length;
      const res = await invoiceRoute(signed(), ENV, doc, reply({ok: true, data: {number: doc, filename: `${doc}.pdf`, pdf_base64: pdf, html: null}}));
      assert.equal(res.status, 200, doc);
      assert.equal(res.headers.get('Content-Type'), 'application/pdf');
      assert.equal(calls[before].body.number, doc);
    }
    assert.equal((await invoiceRoute(signed(), ENV, 'ODC2026-00009', reply({ok: false, error: {code: 'not_found', detail: 'no such invoice'}}))).status, 404);
    const out2 = await invoiceRoute(new Request('https://shop.example/x'), ENV, 'ODC2026-00001');
    assert.equal(out2.headers.get('Location'), '/account/login?return_to=%2Faccount%2Finvoices%2FODC2026-00001');
    // Expired session: sign in again, the cookie is cleared, and the way back is this invoice.
    const stale = await invoiceRoute(signed(), ENV, '1595', reply({ok: false, error: {code: 'unauthenticated', detail: ''}}));
    assert.equal(stale.status, 303);
    assert.equal(stale.headers.get('Location'), '/account/login?return_to=%2Faccount%2Finvoices%2F1595');
    assert.match(stale.headers.get('Set-Cookie') ?? '', /Max-Age=0/i);
  });

  it('invoiceRoute and reorderRoute need a session; reorder skips lines that are gone and merges into the cart', async () => {
    assert.equal((await invoiceRoute(new Request('https://shop.example/account/invoices/1001'), ENV, '1001')).status, 303);
    assert.equal((await invoiceRoute(new Request('https://shop.example/x', {headers: {Cookie: await cookieOf('s'.repeat(43))}}), ENV, '../x')).status, 404);
    const order = {number: 'T-1', state: {payment: 'paid', fulfilment: 'x'}, canceled: false, reorder: {country: 'BE', lines: [
      {variant: 'v1', qty: 2, title: 'A', variant_title: '', available: true, unit_minor: 100},
      {variant: 'v2', qty: 1, title: 'B', variant_title: '', available: false, unit_minor: 100}]}};
    const real = globalThis.fetch;
    globalThis.fetch = (async () => json({ok: true, data: {email: 'a@b.co', since: '', orders: [order], addresses: []}})) as unknown as typeof fetch;
    try {
      const req = new Request('https://shop.example/account/reorder', {method: 'POST', headers: {Origin: 'https://shop.example', Cookie: await cookieOf('s'.repeat(43))}, body: new URLSearchParams({number: 'T-1'})});
      const res = await reorderRoute(req, ENV);
      assert.equal(res.status, 303);
      assert.equal(res.headers.get('Location'), '/shop/cart');
      assert.ok(res.headers.get('Set-Cookie')?.startsWith('od_app_cart='));
    } finally {
      globalThis.fetch = real;
    }
  });

  it('billingRoute sends the details to the app and says each refusal in words', async () => {
    const cookie = await cookieOf('s'.repeat(43));
    const post = (body: Record<string, string>, origin = 'https://shop.example') => new Request('https://shop.example/account/billing',
      {method: 'POST', headers: {Origin: origin, Cookie: cookie}, body: new URLSearchParams(body)});
    const calls: Array<{url: string; body: Record<string, unknown>}> = [];
    const reply = (body: unknown) => (async (url: string, init: RequestInit) => {
      calls.push({url, body: JSON.parse(String(init.body)) as Record<string, unknown>});
      return json(body);
    }) as unknown as typeof fetch;
    const saved = await billingRoute(post({number: '#1595', company: 'Example School VZW', vat_number: 'BE0123456749'}), ENV,
      reply({ok: true, data: {status: 'saved', order: '#1595'}}));
    assert.deepEqual(saved, {problem: null, status: 'saved'});
    assert.equal(calls[0].url, 'https://app.example/api/ops/storefront.account_billing_request');
    assert.deepEqual([calls[0].body.number, calls[0].body.company, calls[0].body.vat_number, calls[0].body.address], ['1595', 'Example School VZW', 'BE0123456749', undefined]);
    // A billing address only when its street is filled; the country upper case.
    await billingRoute(post({number: '1595', address1: 'School Street 9', zip: '8500', city: 'Kortrijk', country: 'be'}), ENV,
      reply({ok: true, data: {status: 'requested'}}));
    assert.deepEqual(calls[1].body.address, {name: '', address1: 'School Street 9', address2: '', zip: '8500', city: 'Kortrijk', country: 'BE'});
    // The app's words for a VAT number VIES does not know, and the field.
    const bad = await billingRoute(post({number: '1595', vat_number: 'BE0999999999'}), ENV,
      reply({ok: false, error: {code: 'invalid', field: 'vat_number', detail: 'The EU VAT check (VIES) does not know BE0999999999. Check the number.'}}));
    assert.deepEqual(bad, {problem: 'The EU VAT check (VIES) does not know BE0999999999. Check the number.', field: 'vat_number'});
    assert.equal((await billingRoute(post({number: '1595', company: 'X'}), ENV, reply({ok: false, error: {code: 'not_found', detail: ''}}))).problem,
      'We cannot find that order on your account.');
    assert.match(String((await billingRoute(post({number: '1595', company: 'X'}), ENV,
      reply({ok: false, error: {code: 'rate_limited', detail: 'Too many changes today. Try again tomorrow, or reply to your order mail'}}))).problem), /Too many changes.*order mail\.$/);
    // Another site's post, a bad order number, signed out: the app is never asked.
    const n = calls.length;
    assert.ok((await billingRoute(post({number: '1595'}, 'https://evil.example'), ENV, reply({}))).problem);
    assert.ok((await billingRoute(post({number: '../1'}), ENV, reply({}))).problem);
    const out = await billingRoute(new Request('https://shop.example/account/billing', {method: 'POST', headers: {Origin: 'https://shop.example'},
      body: new URLSearchParams({number: '1595'})}), ENV, reply({}));
    assert.equal(out.problem, 'You are signed out. Sign in again.');
    assert.equal(calls.length, n);
  });

  it('billingRoute: clearing, a slow VAT check, an app without the operation, and the app words for a conflict', async () => {
    const cookie = await cookieOf('s'.repeat(43));
    const post = (body: Record<string, string>) => new Request('https://shop.example/account/billing',
      {method: 'POST', headers: {Origin: 'https://shop.example', Cookie: cookie}, body: new URLSearchParams(body)});
    const calls: Array<Record<string, unknown>> = [];
    const reply = (body: unknown) => (async (_url: string, init: RequestInit) => {
      calls.push(JSON.parse(String(init.body)) as Record<string, unknown>);
      return json(body);
    }) as unknown as typeof fetch;
    // "Remove the company details": clear, and the company and VAT number fields are not sent.
    await billingRoute(post({number: '1595', clear: '1', company: 'Old BV', vat_number: 'BE0123456749'}), ENV, reply({ok: true, data: {status: 'saved'}}));
    assert.equal(calls[0].clear, true);
    assert.equal(calls[0].company, '');
    assert.equal(calls[0].vat_number, '');
    // VIES slow: the app's words, else a plain fallback.
    assert.equal((await billingRoute(post({number: '1595', vat_number: 'BE0123456749'}), ENV,
      reply({ok: false, error: {code: 'upstream_unreachable', detail: ''}}))).problem, 'The VAT check is slow right now. Try again in a minute.');
    // An older app without the operation: never "cannot find that order".
    const old = await billingRoute(post({number: '1595', company: 'X'}), ENV, reply({ok: false, error: {code: 'unknown_op', detail: 'Unknown operation.'}}));
    assert.doesNotMatch(String(old.problem), /cannot find/);
    assert.match(String(old.problem), /reply to your order mail/i);
    // A conflict carries the app's own words (cancelled order, a change already on its way).
    assert.equal((await billingRoute(post({number: '1595', company: 'X'}), ENV,
      reply({ok: false, error: {code: 'conflict', detail: 'Your last change is approved and on its way.'}}))).problem, 'Your last change is approved and on its way.');
  });

  it('invoiceHref links an invoice by its number, and a legacy invoice number by the order', () => {
    assert.equal(invoiceHref({number: 'OD2026-00001'}, '#1595'), '/account/invoices/OD2026-00001');
    assert.equal(invoiceHref({number: 'ODC2026-00002'}, '#1595'), '/account/invoices/ODC2026-00002');
    assert.equal(invoiceHref({number: 'INV-1595'}, '#1595'), '/account/invoices/1595');
    assert.equal(invoiceHref({number: '2025/0042'}, '#1595'), '/account/invoices/1595');
  });
});
