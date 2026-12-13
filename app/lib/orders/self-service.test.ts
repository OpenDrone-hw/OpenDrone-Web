import assert from 'node:assert/strict';
import {describe, it} from 'node:test';
import {createStore} from '../support/store.ts';
import {fakeDiscord, testD1} from '../support/testing.ts';
import type {Deps as SupportDeps} from '../support/tickets.ts';
import {
  REQUEST_KINDS,
  canWithdraw,
  RETURN_STEPS,
  RETURN_STEPS_PARTS,
  doneBanner,
  linkAllowed,
  needsTicket,
  STATUS_WAIT_MS,
  selfServiceLive,
  finishLink,
  linkedOrders,
  orderNumber,
  payloadFrom,
  orderState,
  orderShipped,
  selfServiceEnabled,
  sendRequest,
  startLink,
  TICKET_FAILED,
  ticketFor,
  timeoutFor,
  updateRequest,
  viewOrder,
  type OrderRequest,
  type OrderView,
  type OrdersEnv,
} from './self-service.ts';

const sqlite = (await testD1()) ? false : 'node:sqlite unavailable';

const ENV = {
  ACCOUNTS_ENABLED: '1',
  APP_API_URL: 'https://app.example',
  APP_PROJECT: 'opendrone',
  APP_STOREFRONT_TOKEN: 'storefront-token',
  CUSTOMER_ASSERTION_KEY: 'assertion-key-for-tests-only-0123456789',
} as unknown as OrdersEnv;

type Call = {op: string; body: Record<string, unknown>; auth: string};

/** The app's customer API: `answer` per operation; every call is recorded. */
function app(answer: (op: string, body: Record<string, unknown>) => unknown, calls: Call[] = []): typeof fetch {
  return (async (url: string, init: RequestInit) => {
    const op = decodeURIComponent(String(url).split('/api/ops/')[1] ?? '');
    const {assertion, ...body} = JSON.parse(String(init.body)) as Record<string, unknown>;
    // Every customer call but customer.status carries the signed assertion (customer-assertion.test.ts checks its mac).
    assert.equal(/^v1\.\d+\.[A-Za-z0-9_-]{24}\.[0-9a-f]{64}$/.test(String(assertion)), op !== 'customer.status', op);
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
  allowed: {address: true, swap: false, cancel: true, withdrawal: false, warranty: false},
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
    // The same warranty claim sent again while it is open: the app's conflict message, as it is.
    const open = 'This claim is already open. Add to it on ticket OD-AB12-CD34.';
    const conflict = await sendRequest(ENV, 'jane@example.org', '1432', 'warranty', {}, app(() => ({ok: false, error: {code: 'conflict', detail: open}})));
    assert.ok(!conflict.ok && conflict.code === 'conflict' && conflict.message === open);
    const internal = await sendRequest(ENV, 'jane@example.org', '1432', 'address', {}, app(() => ({ok: false, error: {code: 'internal', detail: 'pgx: boom'}})));
    assert.ok(!internal.ok && !internal.message.includes('pgx'));
    const down = await updateRequest(ENV, 'jane@example.org', 'osr-1', 'withdraw', '', (async () => {
      throw new TypeError('network');
    }) as unknown as typeof fetch);
    assert.ok(!down.ok && down.code === 'unavailable');
    // An app that does not answer says so, never "too late" or "already being handled".
    assert.equal(!down.ok && down.message, 'Our order system cannot be reached right now. Try again in a minute.');
    const limited = await viewOrder(ENV, 'jane@example.org', '1432', app(() => ({ok: false, error: {code: 'rate_limited', detail: 'Too many requests. Try again in a minute.'}})));
    assert.ok(!limited.ok && limited.code === 'rate_limited' && limited.message === 'Too many requests. Try again in a minute.');
  });

  it('turns each form into the app payload', () => {
    const f = new FormData();
    f.set('name', 'Jane van Doe');
    f.set('address1', 'New Street 2');
    f.set('zip', '1050');
    f.set('city', 'Brussels');
    const address = payloadFrom('address', f, VIEW);
    assert.deepEqual([address?.first_name, address?.last_name, address?.country], ['Jane', 'van Doe', 'BE']);
    const swap = new FormData();
    swap.set('swapChoice', 'L1::V2');
    assert.deepEqual(payloadFrom('swap', swap, VIEW), {line: 'L1', variant: 'V2'});
    const back = new FormData();
    back.append('lineIds', 'L1');
    back.append('lineIds', 'NOT-MINE');
    assert.deepEqual(payloadFrom('withdrawal', back, VIEW)?.lines, [{line: 'L1', quantity: 2}]);
    // One of two: the line's quantity field, kept between 1 and what was ordered.
    back.set('qty-L1', '1');
    assert.deepEqual(payloadFrom('withdrawal', back, VIEW)?.lines, [{line: 'L1', quantity: 1}]);
    back.set('qty-L1', '9');
    assert.deepEqual(payloadFrom('withdrawal', back, VIEW)?.lines, [{line: 'L1', quantity: 2}]);
  });

  it('says where the order stands in plain words', () => {
    const o = {cancelled: false, preorder: false};
    assert.equal(orderState({...o, fulfillment: 'UNFULFILLED', financial: 'PAID'}), 'Not shipped yet');
    assert.equal(orderState({...o, preorder: true, fulfillment: 'UNFULFILLED', financial: 'PARTIALLY_REFUNDED'}), 'Preorder, not shipped yet, partly refunded');
    assert.equal(orderState({...o, fulfillment: 'FULFILLED', financial: 'PAID'}), 'Shipped');
    assert.equal(orderState({...o, cancelled: true, fulfillment: 'FULFILLED'}), 'Cancelled');
    assert.equal(orderState(o), '');
    assert.equal(orderShipped({fulfillment: 'PARTIALLY_FULFILLED'}), true);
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
    const limited = await sendRequest(ENV, 'jane@example.org', '1600', 'address', {}, app(() => ({ok: false, error: {code: 'rate_limited'}})));
    assert.ok(!limited.ok && limited.message === 'Too many requests. Wait a minute and try again.');
  });

  it('says what really happened after a form: the request status and note, not the kind alone', () => {
    assert.equal(doneBanner('address', 'applied', false), 'Your new address is saved.');
    assert.match(doneBanner('address', 'requested', false) ?? '', /^We have your new address/);
    // The app's note is the truth: shown as it is, whatever the status.
    const failed = doneBanner('address', 'applied', false, {status: 'failed', note: 'Shopify did not take the address. Try again later.'});
    assert.equal(failed, 'Shopify did not take the address. Try again later.');
    assert.equal(doneBanner('cancel', 'rejected', false, {status: 'rejected', note: 'This order has shipped.'}), 'This order has shipped.');
    const declined = 'Not possible: the order is already packed.';
    assert.equal(doneBanner('swap', 'rejected', false, {status: 'rejected', note: declined}), declined);
    // Ship together and add are gone: no banner.
    assert.equal(doneBanner('together', 'requested', false), null);
    assert.equal(doneBanner('add', 'requested', false), null);
    // No text without a note promises a mail: the page shows the outcome.
    for (const kind of REQUEST_KINDS) {
      for (const status of ['requested', 'applied', 'failed', 'rejected', 'withdrawn']) {
        assert.doesNotMatch(doneBanner(kind, status, false) ?? '', /mail/i, `${kind} ${status}`);
      }
    }
    // After a return is sent the instructions stay on the banner.
    assert.equal(doneBanner('withdrawal', 'requested', false), `We have your return. ${RETURN_STEPS}`);
    assert.match(doneBanner('swap', 'failed', false) ?? '', /did not go through\. Try again/);
    assert.equal(doneBanner('swap', 'withdrawn', false), 'This request is taken back.');
    assert.equal(doneBanner('address', 'requested', true, {status: 'applied', note: ''}), 'You already sent this request. Status: Done.');
    assert.equal(doneBanner('cancel', 'rejected', true, {status: 'rejected', note: 'Already shipped.'}), 'You already sent this request. Status: Not possible. Already shipped.');
    // The query only picks copy: nonsense gives the plain text or nothing.
    assert.match(doneBanner('address', 'bogus', false) ?? '', /^We have your new address/);
    assert.equal(doneBanner('<script>', 'applied', false), null);
    assert.equal(doneBanner('linked', null, false), 'This order is now in your account.');
    assert.equal(doneBanner(null, 'applied', false), null);
  });

  it('opens one support ticket per request, however often the request comes back', {skip: sqlite}, async () => {
    const db = (await testD1())!;
    const discord = fakeDiscord();
    let clock = Date.parse('2026-12-01T10:00:00Z');
    const support: SupportDeps = {
      env: {DISCORD_BOT_TOKEN: 'bot', DISCORD_SUPPORT_CHANNEL_ID: '42', DISCORD_GUILD_ID: '7', SUPPORT_MODERATION_MODE: 'off', SUPPORT_SESSION_SECRET: 's'},
      store: createStore(db),
      discord: discord.client,
      now: () => clock,
      origin: 'https://opendrone.test',
    };
    const tickets = async () => (await db.prepare('SELECT COUNT(*) AS n FROM support_tickets').first<{n: number}>())!.n;
    const recorded: string[] = [];
    let recordFails = true;
    const fetcher = app((op, body) => {
      if (op !== 'customer.order_request_update') return {ok: false, error: {code: 'internal'}};
      if (recordFails) return {ok: false, error: {code: 'internal', detail: 'boom'}};
      recorded.push(String(body.ticket));
      return {ok: true, data: {request: {}}};
    });
    const request: OrderRequest = {id: 'osr-7', kind: 'warranty', status: 'requested', note: '', ticket: '', at: '', updated_at: ''};
    const payload = {line: 'L1', problem: 'The receiver does not bind any more after a crash.', since: '2026-11-30', tried: ''};
    // First submit: the ticket opens, recording it on the app fails.
    await ticketFor(ENV, support, 'jane@example.org', VIEW, request, payload, [], fetcher);
    assert.equal(await tickets(), 1);
    // Retry (repeat:true, ticket still empty on the app): no second ticket, the same ref is recorded.
    recordFails = false;
    clock += 60_000;
    await ticketFor(ENV, support, 'jane@example.org', VIEW, request, payload, [], fetcher);
    assert.equal(await tickets(), 1);
    const ref = (await db.prepare('SELECT ref FROM support_tickets').first<{ref: string}>())!.ref;
    assert.deepEqual(recorded, [ref]);
    // The mapping goes with the ticket.
    const store = createStore(db);
    await store.deleteTicket(ref);
    assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM order_request_tickets WHERE ref = ?').bind(ref).first<{n: number}>())!.n, 0);
  });

  it('opens one ticket when a second submit arrives while the first is still opening it', {skip: sqlite}, async () => {
    const db = (await testD1())!;
    const discord = fakeDiscord();
    let clock = Date.parse('2026-12-01T10:00:00Z');
    // The first submit's Discord thread hangs until `release`; later ones go through.
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let threads = 0;
    const support: SupportDeps = {
      env: {DISCORD_BOT_TOKEN: 'bot', DISCORD_SUPPORT_CHANNEL_ID: '42', DISCORD_GUILD_ID: '7', SUPPORT_MODERATION_MODE: 'off', SUPPORT_SESSION_SECRET: 's'},
      store: createStore(db),
      discord: {
        ...discord.client,
        createThread: async (t) => {
          if (threads++ === 0) await gate;
          return discord.client.createThread(t);
        },
      },
      now: () => clock,
      origin: 'https://opendrone.test',
    };
    const recorded: string[] = [];
    const fetcher = app((op, body) => {
      recorded.push(String(body.ticket));
      return {ok: true, data: {request: {}}};
    });
    const request: OrderRequest = {id: 'osr-9', kind: 'warranty', status: 'requested', note: '', ticket: '', at: '', updated_at: ''};
    const payload = {line: 'L1', problem: 'The receiver does not bind any more after a crash.', since: '2026-11-30', tried: ''};
    const first = ticketFor(ENV, support, 'jane@example.org', VIEW, request, payload, [], fetcher);
    await new Promise((r) => setTimeout(r, 10));
    // A double submit while the first is opening the ticket: it leaves it to the first.
    await ticketFor(ENV, support, 'jane@example.org', VIEW, request, payload, [], fetcher);
    assert.equal(threads, 1);
    // Past the window the first still hangs; a retry takes over and opens the ticket.
    clock += 10 * 60_000;
    await ticketFor(ENV, support, 'jane@example.org', VIEW, request, payload, [], fetcher);
    // Now the first finishes: its insert meets the same ref and it reuses that ticket.
    release();
    await first;
    const rows = (await db.prepare('SELECT ref FROM support_tickets').all<{ref: string}>()).results;
    assert.equal(rows.length, 1);
    assert.deepEqual(recorded, [rows[0]!.ref, rows[0]!.ref]);
  });

  it('limits order links: 5 codes and 10 tries an hour per customer and per order number', {skip: sqlite}, async () => {
    const store = createStore((await testD1())!);
    const now = Date.parse('2026-12-01T10:00:00Z');
    const starts = async (email: string, number: string, n: number) => {
      const out: boolean[] = [];
      for (let i = 0; i < n; i++) out.push(await linkAllowed(store, 's', 'start', email, number, now));
      return out;
    };
    assert.deepEqual(await starts('limit-a@example.org', '2001', 6), [true, true, true, true, true, false]);
    // The same customer is out for every order; another customer is not.
    assert.deepEqual(await starts('LIMIT-A@example.org', '2002', 1), [false]);
    // Per order across customers: five customers use up order 2003, a sixth is refused there and not elsewhere.
    for (const who of ['b', 'c', 'd', 'e', 'f']) assert.deepEqual(await starts(`limit-${who}@example.org`, '2003', 1), [true]);
    assert.deepEqual(await starts('limit-g@example.org', '2003', 1), [false]);
    assert.deepEqual(await starts('limit-g@example.org', '2006', 1), [true]);
    // A blocked customer does not use up the order's count: A was refused on 2002, which still has 5.
    assert.deepEqual(await starts('limit-b@example.org', '2002', 4), [true, true, true, true]);
    const tries: boolean[] = [];
    for (let i = 0; i < 11; i++) tries.push(await linkAllowed(store, 's', 'finish', 'limit-t@example.org', '2004', now));
    assert.deepEqual([tries.filter(Boolean).length, tries.at(-1)], [10, false]);
    // An hour later the window is fresh (D1 counter; the isolate counter is keyed separately per test email).
    assert.equal(await linkAllowed(store, 's', 'finish', 'limit-h@example.org', '2005', now + 3_600_001), true);
  });


  it('sends the Shopify order id when the page has it', async () => {
    const calls: Call[] = [];
    const fetcher = app(() => ({ok: true, data: VIEW}), calls);
    await viewOrder(ENV, 'jane@example.org', '1432', fetcher, 'gid://shopify/Order/100');
    await viewOrder(ENV, 'jane@example.org', '1432', fetcher);
    await sendRequest(ENV, 'jane@example.org', '1432', 'cancel', {reason: ''}, fetcher, 'gid://shopify/Order/100');
    assert.equal(calls[0]!.body.order_id, 'gid://shopify/Order/100');
    assert.equal('order_id' in calls[1]!.body, false);
    assert.deepEqual(calls[2]!.body, {project: 'opendrone', email: 'jane@example.org', number: '1432', kind: 'cancel', payload: {reason: ''}, order_id: 'gid://shopify/Order/100'});
  });

  it('says so when the support ticket cannot be opened, and opens it for the same request on a retry', {skip: sqlite}, async () => {
    const db = (await testD1())!;
    const discord = fakeDiscord();
    let down = true;
    const support: SupportDeps = {
      env: {DISCORD_BOT_TOKEN: 'bot', DISCORD_SUPPORT_CHANNEL_ID: '42', DISCORD_GUILD_ID: '7', SUPPORT_MODERATION_MODE: 'off', SUPPORT_SESSION_SECRET: 's'},
      store: createStore(db),
      discord: {
        ...discord.client,
        createThread: async (t) => {
          if (down) throw new Error('discord createThread 500');
          return discord.client.createThread(t);
        },
      },
      now: () => Date.parse('2026-12-01T10:00:00Z'),
      origin: 'https://opendrone.test',
    };
    const recorded: string[] = [];
    const fetcher = app((_op, body) => {
      recorded.push(String(body.ticket));
      return {ok: true, data: {request: {}}};
    });
    const request: OrderRequest = {id: 'osr-12', kind: 'withdrawal', status: 'requested', note: '', ticket: '', at: '', updated_at: ''};
    const payload = {lines: [{line: 'L1', quantity: 1}], remarks: ''};
    assert.equal(await ticketFor(ENV, support, 'jane@example.org', VIEW, request, payload, [], fetcher), false);
    assert.equal(TICKET_FAILED.startsWith('We could not open your support ticket.'), true);
    assert.deepEqual(recorded, []);
    // No support store at all is a failure too, never a silent success.
    assert.equal(await ticketFor(ENV, undefined, 'jane@example.org', VIEW, request, payload, [], fetcher), false);
    // The retry (the app answers repeat with the same request) opens it right away.
    down = false;
    assert.equal(await ticketFor(ENV, support, 'jane@example.org', VIEW, request, payload, [], fetcher), true);
    const rows = (await db.prepare('SELECT ref, order_verified, topic FROM support_tickets').all<{ref: string; order_verified: number; topic: string}>()).results;
    assert.equal(rows.length, 1);
    assert.deepEqual(recorded, [rows[0]!.ref]);
    // A return gets the withdrawal topic, not warranty.
    assert.equal(rows[0]!.topic, 'withdrawal');
    // Opened from the signed-in account: verified email and order, even for an order linked from another email.
    assert.equal(rows[0]!.order_verified, 1);
    const card = [...discord.threads.values()][0]!.messages[0]!.content;
    assert.match(card, /signed in, email verified/);
    assert.doesNotMatch(card, /email not verified|not found for this email/);
    // The card's header lines carry no middle dots.
    assert.doesNotMatch(card.split('\n').slice(0, 2).join('\n'), /\u00b7/);
  });

  it('follows the app\'s own switch for the self-service FAQ: a good answer for a minute, a failure for 30 s', async () => {
    let calls = 0;
    let answer: unknown = {ok: true, data: {enabled: true}};
    const fetcher = (async (url: string) => {
      calls++;
      assert.match(String(url), /\/api\/ops\/customer\.status$/);
      if (answer === 'down') throw new TypeError('network');
      return new Response(JSON.stringify(answer), {headers: {'content-type': 'application/json'}});
    }) as unknown as typeof fetch;
    let clock = Date.parse('2026-12-09T10:00:00Z');
    const opts = {fetcher, now: () => clock};
    // Each case its own app URL: the memo is per app and project.
    const env = (n: string) => ({...ENV, APP_API_URL: `https://app-${n}.example`}) as unknown as OrdersEnv;
    assert.equal(await selfServiceLive(env('a'), opts), true);
    clock += 30_000;
    assert.equal(await selfServiceLive(env('a'), opts), true);
    assert.equal(calls, 1);
    // The app explicitly off: a good answer, off.
    answer = {ok: true, data: {enabled: false}};
    clock += 40_000;
    assert.equal(await selfServiceLive(env('a'), opts), false);
    assert.equal(calls, 2);
    // A failure within 5 minutes of the last good answer keeps that answer; it is remembered for 30 s only.
    answer = {ok: true, data: {enabled: true}};
    clock += 61_000;
    assert.equal(await selfServiceLive(env('a'), opts), true);
    answer = 'down';
    clock += 61_000;
    assert.equal(await selfServiceLive(env('a'), opts), true, 'last good answer (61 s old) stands');
    const afterFail = calls;
    clock += 20_000;
    assert.equal(await selfServiceLive(env('a'), opts), true);
    assert.equal(calls, afterFail, 'failure remembered: no new ask within 30 s');
    clock += 15_000;
    await selfServiceLive(env('a'), opts);
    assert.equal(calls, afterFail + 1, 'asked again after 30 s');
    // More than 5 minutes after the last good answer a failure is off.
    clock += 5 * 60_000;
    assert.equal(await selfServiceLive(env('a'), opts), false);
    // A refusal is a failure; no settings means no ask at all.
    answer = {ok: false, error: {code: 'forbidden', detail: 'no grant'}};
    assert.equal(await selfServiceLive(env('refused'), opts), false);
    const before = calls;
    assert.equal(await selfServiceLive({ACCOUNTS_ENABLED: '1'} as unknown as OrdersEnv, opts), false);
    assert.equal(calls, before);
  });

  it('waits at most 1.5 s for customer.status, then uses the last good answer or off', async () => {
    let release!: (r: Response) => void;
    let slow = false;
    const fetcher = (async () => {
      if (slow) return new Promise<Response>((r) => (release = r));
      return new Response(JSON.stringify({ok: true, data: {enabled: true}}), {headers: {'content-type': 'application/json'}});
    }) as unknown as typeof fetch;
    let clock = Date.parse('2026-12-09T10:00:00Z');
    const env = {...ENV, APP_API_URL: 'https://app-slow.example'} as unknown as OrdersEnv;
    const deferred: Array<Promise<unknown>> = [];
    const opts = {fetcher, now: () => clock, waitMs: 20, defer: (p: Promise<unknown>) => deferred.push(p)};
    assert.equal(STATUS_WAIT_MS, 1500);
    // Never answered: off after the wait.
    slow = true;
    const coldEnv = {...ENV, APP_API_URL: 'https://app-cold.example'} as unknown as OrdersEnv;
    const started = Date.now();
    assert.equal(await selfServiceLive(coldEnv, opts), false);
    assert.ok(Date.now() - started < 1000);
    release(new Response(JSON.stringify({ok: true, data: {enabled: true}}), {headers: {'content-type': 'application/json'}}));
    await Promise.all(deferred);
    // The late answer is kept for the next request.
    assert.equal(await selfServiceLive(coldEnv, opts), true);
    // A slow app after a good answer: the last good answer stands.
    slow = false;
    assert.equal(await selfServiceLive(env, opts), true);
    slow = true;
    clock += 90_000;
    assert.equal(await selfServiceLive(env, opts), true);
    release(new Response(JSON.stringify({ok: true, data: {enabled: false}}), {headers: {'content-type': 'application/json'}}));
    await Promise.all(deferred);
  });

  it('opens the ticket for a repeated warranty claim whose ticket failed before', {skip: sqlite}, async () => {
    const db = (await testD1())!;
    const discord = fakeDiscord();
    const support: SupportDeps = {
      env: {DISCORD_BOT_TOKEN: 'bot', DISCORD_SUPPORT_CHANNEL_ID: '42', DISCORD_GUILD_ID: '7', SUPPORT_MODERATION_MODE: 'off', SUPPORT_SESSION_SECRET: 's'},
      store: createStore(db),
      discord: discord.client,
      now: () => Date.parse('2026-12-09T10:00:00Z'),
      origin: 'https://opendrone.test',
    };
    const earlier: OrderRequest = {id: 'osr-20', kind: 'warranty', status: 'requested', note: '', ticket: '', at: '', updated_at: ''};
    const recorded: string[] = [];
    const fetcher = app((op, body) => {
      if (op === 'customer.order_request') return {ok: true, data: {request: earlier, repeat: true}};
      recorded.push(String(body.ticket));
      return {ok: true, data: {request: {}}};
    });
    const payload = {line: 'L1', problem: 'The receiver does not bind any more after a crash.', since: '2026-12-01', tried: ''};
    const out = await sendRequest(ENV, 'jane@example.org', '1432', 'warranty', payload, fetcher);
    assert.ok(out.ok && out.data.repeat);
    // The app returned the earlier open claim without a ticket: it still needs one, and gets it.
    assert.equal(needsTicket(out.data.request), true);
    assert.equal(await ticketFor(ENV, support, 'jane@example.org', VIEW, out.data.request, payload, [], fetcher), true);
    const rows = (await db.prepare('SELECT ref FROM support_tickets').all<{ref: string}>()).results;
    assert.equal(rows.length, 1);
    assert.deepEqual(recorded, [rows[0]!.ref]);
    // A request that has its ticket, or another kind, needs none.
    assert.equal(needsTicket({kind: 'warranty', ticket: 'OD-AAAA-BBBB'}), false);
    assert.equal(needsTicket({kind: 'address', ticket: ''}), false);
    assert.equal(needsTicket({kind: 'withdrawal', ticket: ''}), true);
  });

  it('opens a ticket for each open warranty claim on one order', {skip: sqlite}, async () => {
    const db = (await testD1())!;
    const discord = fakeDiscord();
    const support: SupportDeps = {
      env: {DISCORD_BOT_TOKEN: 'bot', DISCORD_SUPPORT_CHANNEL_ID: '42', DISCORD_GUILD_ID: '7', SUPPORT_MODERATION_MODE: 'off', SUPPORT_SESSION_SECRET: 's'},
      store: createStore(db),
      discord: discord.client,
      now: () => Date.parse('2026-12-09T10:00:00Z'),
      origin: 'https://opendrone.test',
    };
    const recorded: Array<[string, string]> = [];
    const fetcher = app((_op, body) => {
      recorded.push([String(body.id), String(body.ticket)]);
      return {ok: true, data: {request: {}}};
    });
    const claim = (id: string): OrderRequest => ({id, kind: 'warranty', status: 'requested', note: '', ticket: '', at: '', updated_at: ''});
    const first = {line: 'L1', problem: 'The receiver does not bind any more after a crash.', since: '2026-12-01', tried: ''};
    const second = {line: 'L1', problem: 'The antenna connector came loose on the second unit.', since: '2026-12-05', tried: ''};
    assert.equal(await ticketFor(ENV, support, 'jane@example.org', VIEW, claim('osr-30'), first, [], fetcher), true);
    assert.equal(await ticketFor(ENV, support, 'jane@example.org', VIEW, claim('osr-31'), second, [], fetcher), true);
    const rows = (await db.prepare('SELECT ref FROM support_tickets ORDER BY created_at, ref').all<{ref: string}>()).results;
    assert.equal(rows.length, 2);
    assert.deepEqual(recorded.map(([id]) => id), ['osr-30', 'osr-31']);
    assert.notEqual(recorded[0]![1], recorded[1]![1]);
    // Both open claims are listed, and the claim form stays while the app allows it.
    const view: OrderView = {...VIEW, allowed: {...VIEW.allowed, warranty: true}, requests: [claim('osr-30'), claim('osr-31')]};
    assert.equal(view.requests.filter((r) => r.kind === 'warranty').length, 2);
    assert.equal(doneBanner('warranty', 'requested', false, view.requests.find((r) => r.id === 'osr-31')), 'We have your warranty claim. We answer on the support ticket we opened for you.');
  });

  it('offers to take a request back only when the app allows it', () => {
    assert.equal(canWithdraw({status: 'requested', can_withdraw: true}), true);
    assert.equal(canWithdraw({status: 'requested', can_withdraw: false}), false);
    // An older app without the field: while the request is requested, as before.
    assert.equal(canWithdraw({status: 'requested'}), true);
    assert.equal(canWithdraw({status: 'applied'}), false);
  });
});

it('names the return address terms once: the page links the one "terms" of the steps', () => {
  assert.equal(RETURN_STEPS_PARTS.length, 2);
  assert.equal(RETURN_STEPS_PARTS.join('terms'), RETURN_STEPS);
  assert.equal(RETURN_STEPS.match(/terms/g)?.length, 1);
});
