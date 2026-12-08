import assert from 'node:assert/strict';
import {describe, it} from 'node:test';
import {
  doneBanner,
  finishLink,
  linkedOrders,
  orderNumber,
  payloadFrom,
  selfServiceEnabled,
  sendRequest,
  startLink,
  timeoutFor,
  updateRequest,
  viewOrder,
  type OrderView,
  type OrdersEnv,
} from './self-service.ts';

const ENV = {
  ACCOUNTS_ENABLED: '1',
  APP_API_URL: 'https://app.example',
  APP_PROJECT: 'opendrone',
  APP_STOREFRONT_TOKEN: 'storefront-token',
} as unknown as OrdersEnv;

type Call = {op: string; body: Record<string, unknown>; auth: string};

/** The app's customer API: `answer` per operation; every call is recorded. */
function app(answer: (op: string, body: Record<string, unknown>) => unknown, calls: Call[] = []): typeof fetch {
  return (async (url: string, init: RequestInit) => {
    const op = decodeURIComponent(String(url).split('/api/ops/')[1] ?? '');
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    calls.push({op, body, auth: String((init.headers as Record<string, string>).authorization)});
    return new Response(JSON.stringify(answer(op, body)), {headers: {'content-type': 'application/json'}});
  }) as typeof fetch;
}

const VIEW: OrderView = {
  order: {
    number: '#1432',
    id: 'gid://shopify/Order/100',
    created: '2026-10-20T10:00:00Z',
    cancelled: false,
    preorder: true,
    total_minor: 5190,
    currency: 'EUR',
    payment_method: 'Shopify Payments',
    linked: false,
    lines: [{id: 'L1', variant_id: 'V1', title: 'OpenRX', variant: 'Mono', sku: 'OPENRX-MONO', quantity: 2, unit_minor: 1680}],
    ship_to: {first_name: 'Jane', last_name: 'Doe', company: '', address1: 'Main Street 1', address2: '', zip: '3000', city: 'Leuven', province: '', country: 'BE', phone: ''},
  },
  allowed: {address: true, add: true, swap: false, cancel: true, withdrawal: false, warranty: false},
  requests: [],
  swap: {},
};

describe('order self-service through the app', () => {
  it('is off without the app settings, and then never calls anything', async () => {
    const calls: Call[] = [];
    const env = {ACCOUNTS_ENABLED: '1'} as unknown as OrdersEnv;
    assert.equal(selfServiceEnabled(env), false);
    const out = await viewOrder(env, 'jane@example.org', '1432', app(() => ({}), calls));
    assert.deepEqual([out.ok, !out.ok && out.code], [false, 'unavailable']);
    assert.equal(await linkedOrders(env, 'jane@example.org', app(() => ({}), calls)), null);
    assert.equal(calls.length, 0);
  });

  it('asks with the signed-in email and the storefront token; a foreign order is not_found', async () => {
    const calls: Call[] = [];
    const fetcher = app((op, body) => (body.number === '1432' ? {ok: true, data: VIEW} : {ok: false, error: {code: 'not_found', detail: 'no such order'}}), calls);
    const mine = await viewOrder(ENV, 'jane@example.org', '1432', fetcher);
    assert.ok(mine.ok && mine.data.order.number === '#1432');
    const theirs = await viewOrder(ENV, 'jane@example.org', '1433', fetcher);
    assert.deepEqual([theirs.ok, !theirs.ok && theirs.code], [false, 'not_found']);
    assert.deepEqual(calls[0], {op: 'customer.order_view', body: {project: 'opendrone', email: 'jane@example.org', number: '1432'}, auth: 'Bearer storefront-token'});
  });

  it('passes the app\'s customer message on, and hides anything else behind one plain message', async () => {
    const refusal = await sendRequest(
      ENV,
      'jane@example.org',
      '1432',
      'address',
      {},
      app(() => ({ok: false, error: {code: 'invalid', detail: 'The new address has to be in the same country. For another country, open a support ticket.', field: 'country'}})),
    );
    assert.ok(!refusal.ok && refusal.code === 'invalid' && refusal.field === 'country' && refusal.message.startsWith('The new address'));
    const internal = await sendRequest(ENV, 'jane@example.org', '1432', 'address', {}, app(() => ({ok: false, error: {code: 'internal', detail: 'pgx: boom'}})));
    assert.ok(!internal.ok && !internal.message.includes('pgx'));
    const down = await updateRequest(ENV, 'jane@example.org', 'osr-1', 'withdraw', '', (async () => {
      throw new TypeError('network');
    }) as unknown as typeof fetch);
    assert.ok(!down.ok && down.code === 'unavailable');
  });

  it('turns each form into the app payload', () => {
    const f = new FormData();
    f.set('name', 'Jane van Doe');
    f.set('address1', 'New Street 2');
    f.set('zip', '1050');
    f.set('city', 'Brussels');
    const address = payloadFrom('address', f, VIEW, []);
    assert.deepEqual([address?.first_name, address?.last_name, address?.country], ['Jane', 'van Doe', 'BE']);
    const add = new FormData();
    add.set('qty:ESC', '2');
    add.set('qty:STRAP', '0');
    add.set('qty:NOT-OFFERED', '5');
    assert.deepEqual(payloadFrom('add', add, VIEW, ['ESC', 'STRAP']), {items: [{sku: 'ESC', quantity: 2}]});
    const swap = new FormData();
    swap.set('swapChoice', 'L1::V2');
    assert.deepEqual(payloadFrom('swap', swap, VIEW, []), {line: 'L1', variant: 'V2'});
    const back = new FormData();
    back.append('lineIds', 'L1');
    back.append('lineIds', 'NOT-MINE');
    assert.deepEqual(payloadFrom('withdrawal', back, VIEW, [])?.lines, [{line: 'L1', quantity: 2}]);
  });

  it('links an order with the code; the order number is checked first', async () => {
    assert.equal(orderNumber('#1432'), '1432');
    assert.equal(orderNumber('14x2'), null);
    const calls: Call[] = [];
    const out = await finishLink(ENV, 'jane@example.org', '1388', '123456', app(() => ({ok: true, data: {number: '#1388'}}), calls));
    assert.ok(out.ok);
    assert.deepEqual(calls[0].body, {project: 'opendrone', email: 'jane@example.org', number: '1388', code: '123456'});
  });

  it('waits 30 s for a write and 10 s for a read', async () => {
    for (const op of ['customer.order_request', 'customer.order_request_update', 'customer.order_link_start', 'customer.order_link_finish']) assert.equal(timeoutFor(op), 30_000, op);
    for (const op of ['customer.order_view', 'customer.order_links']) assert.equal(timeoutFor(op), 10_000, op);
    const signals: Array<AbortSignal | null | undefined> = [];
    const fetcher = (async (_url: string, init: RequestInit) => {
      signals.push(init.signal);
      return new Response(JSON.stringify({ok: true, data: {sent: true}}), {headers: {'content-type': 'application/json'}});
    }) as unknown as typeof fetch;
    assert.ok((await startLink(ENV, 'jane@example.org', '1388', fetcher)).ok);
    assert.ok(signals[0] instanceof AbortSignal);
  });

  it('shows the app\'s not_ready detail instead of a 404 or the general error', async () => {
    const detail = 'This order is not in our system yet. Try again in a few minutes.';
    const out = await viewOrder(ENV, 'jane@example.org', '1600', app(() => ({ok: false, error: {code: 'not_ready', detail}})));
    assert.ok(!out.ok && out.code === 'not_ready' && out.message === detail);
    const bare = await sendRequest(ENV, 'jane@example.org', '1600', 'address', {}, app(() => ({ok: false, error: {code: 'not_ready'}})));
    assert.ok(!bare.ok && bare.code === 'not_ready' && bare.message.includes('not in our system yet'));
  });

  it('says what really happened after a form: the request status and note, not the kind alone', () => {
    assert.equal(doneBanner('address', 'applied', false), 'Your new address is saved.');
    assert.match(doneBanner('address', 'requested', false) ?? '', /^We have your new address/);
    const failed = doneBanner('address', 'applied', false, {status: 'failed', note: 'Shopify did not take the address. Try again later.'});
    assert.equal(failed, 'Your request did not go through. Shopify did not take the address. Try again later.');
    assert.equal(doneBanner('cancel', 'rejected', false, {status: 'rejected', note: 'This order has shipped.'}), 'This is not possible. This order has shipped.');
    assert.match(doneBanner('swap', 'failed', false) ?? '', /did not go through\. Try again/);
    assert.equal(doneBanner('add', 'withdrawn', false), 'This request is taken back.');
    assert.equal(doneBanner('address', 'requested', true, {status: 'applied', note: ''}), 'You already sent this request. Status: Done.');
    assert.equal(doneBanner('cancel', 'rejected', true, {status: 'rejected', note: 'Already shipped.'}), 'You already sent this request. Status: Not possible. Already shipped.');
    // The query only picks copy: nonsense gives the plain text or nothing.
    assert.match(doneBanner('address', 'bogus', false) ?? '', /^We have your new address/);
    assert.equal(doneBanner('<script>', 'applied', false), null);
    assert.equal(doneBanner('linked', null, false), 'This order is now in your account.');
    assert.equal(doneBanner(null, 'applied', false), null);
  });
});
