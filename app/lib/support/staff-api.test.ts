import assert from 'node:assert/strict';
import {beforeEach, describe, it} from 'node:test';
import {createDraftStore} from './ai-drafts.ts';
import {routeTicket} from './community.ts';
import {STAFF_BASE, handleStaff} from './staff-api.ts';
import {createStore} from './store.ts';
import {addCustomerReply, cleanupExpired, createTicket, parseNewTicket, publicMessage, runScheduled, RETENTION_MS, type Deps, type NewTicketInput, type SupportEnv} from './tickets.ts';
import {fakeDiscord, fakeR2, fakeShopify, seedDraft, testD1} from './testing.ts';

const skip = (await testD1()) ? false : 'node:sqlite unavailable';

const TOKEN = 'staff-token-1234567890';
const ENV: SupportEnv & {SUPPORT_STAFF_API_TOKEN: string} = {
  DISCORD_BOT_TOKEN: 'bot',
  DISCORD_SUPPORT_CHANNEL_ID: '42',
  DISCORD_GUILD_ID: '7',
  DISCORD_HELP_CHANNEL_ID: '99',
  SUPPORT_SESSION_SECRET: 'test-secret',
  SUPPORT_CRM_API: '1',
  SUPPORT_COMMUNITY_ROUTE: '1',
  SUPPORT_STAFF_API_TOKEN: TOKEN,
  SUPPORT_EMAIL_NOTIFY_ENABLED: '1',
  RESEND_API_KEY: 're_test',
  SUPPORT_FROM_EMAIL: 'OpenDrone <support@opendrone.test>',
  SHOPIFY_STORE_DOMAIN: 'opendrone-test.myshopify.com',
  SHOPIFY_ADMIN_API_TOKEN: 'shpat_test',
};

const JAN_ORDER = {
  name: '#1042',
  email: 'jan@example.com',
  customer: {id: 'gid://shopify/Customer/1'},
  createdAt: '2026-08-02T10:00:00Z',
  displayFinancialStatus: 'PAID',
  displayFulfillmentStatus: 'UNFULFILLED',
  tags: ['preorder', 'batch:OD-FC-F4:2'],
  lineItems: {nodes: [{sku: 'OD-FC-F4', title: 'OpenFC F4', quantity: 1}]},
};
const STAFF_JAN = {
  displayName: 'Jan Peeters',
  email: 'jan@example.com',
  defaultPhoneNumber: {phoneNumber: '+32 470 12 34 56'},
  defaultAddress: {formatted: ['Jan Peeters', 'Kerkstraat 1', '9000 Gent', 'Belgium']},
  orders: {
    nodes: [
      {
        name: '#1042',
        currentTotalPriceSet: {shopMoney: {amount: '89.00', currencyCode: 'EUR'}},
        shippingAddress: {formatted: ['Jan Peeters', 'Kerkstraat 1', '9000 Gent', 'Belgium'], phone: '+32 470 12 34 56'},
        fulfillments: [{trackingInfo: [{number: 'BPOST123'}]}],
      },
    ],
  },
};
const SCRIPT = {customers: [{id: 'gid://shopify/Customer/1', email: 'jan@example.com', numberOfOrders: 1, orders: [JAN_ORDER]}], orders: [JAN_ORDER], staff: {'gid://shopify/Customer/1': STAFF_JAN}};

let clock = Date.parse('2026-10-12T09:00:00Z');

async function setup(env: Partial<typeof ENV> = {}) {
  const db = (await testD1())!;
  const discord = fakeDiscord({now: () => clock});
  const shopify = fakeShopify(SCRIPT);
  const r2 = fakeR2();
  const drafts = createDraftStore(db);
  const sent: Array<{to: string; body: string}> = [];
  const fetcher = (async (url: string, init: RequestInit) => {
    if (String(url).includes('resend')) {
      sent.push({to: String(url), body: String(init.body)});
      return new Response('{}', {status: 200});
    }
    return shopify.fetcher(url, init);
  }) as unknown as typeof fetch;
  const merged = {...ENV, ...env};
  const deps: Deps = {
    env: merged,
    store: createStore(db),
    discord: discord.client,
    files: r2.bucket,
    drafts,
    fetcher,
    now: () => clock,
    origin: 'https://opendrone.test',
  };
  const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const isForm = body instanceof FormData;
    const res = await handleStaff(
      new Request(`https://opendrone.test${STAFF_BASE}${path}`, {
        method,
        headers: {Authorization: `Bearer ${TOKEN}`, 'X-Staff-Login': 'stan', ...(body && !isForm ? {'Content-Type': 'application/json'} : {}), ...headers},
        body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
      }),
      merged,
      {origin: 'https://opendrone.test', deps},
    );
    const type = res.headers.get('Content-Type') ?? '';
    return {status: res.status, json: type.includes('json') ? ((await res.json()) as any) : null, res};
  };
  return {db, deps, discord, r2, drafts, sent, call};
}

const input = (over: Partial<NewTicketInput> = {}): NewTicketInput => ({
  topic: 'order',
  name: 'Jan Peeters',
  email: 'jan@example.com',
  orderNumber: '#1042',
  product: null,
  firmware: null,
  message: 'My preorder shows batch 2. When does it ship?',
  ...over,
});

beforeEach(() => {
  clock = Date.parse('2026-10-12T09:00:00Z');
});

describe('tickets with the CRM on', {skip}, () => {
  it('opens no Discord thread and keeps attachments in R2', async () => {
    const { deps, discord, r2 } = await setup({DISCORD_STAFF_METADATA_CHANNEL_ID: '55'});
    const file = {name: 'gyro log.png', type: 'image/png', data: new Uint8Array([137, 80, 78, 71])};
    const t = await createTicket(deps, input(), [file]);
    assert.equal(t.threadId, '');
    assert.equal(discord.threads.size, 0);
    assert.equal(discord.channelPosts.length, 0, 'no staff metadata post either');
    const [m] = await deps.store.messages(t.ref);
    assert.equal(m!.attachments.length, 1);
    assert.match(m!.attachments[0]!.id, /^r2_[a-f0-9]{20}$/);
    assert.deepEqual([...r2.objects.keys()], [`${t.ref}/${m!.attachments[0]!.id}`]);
    assert.equal(publicMessage(m!).attachments[0]!.href, `/api/support/tickets/${t.ref}/files/r2/${m!.attachments[0]!.id}`);
  });

  it('keeps form firmware with the first question and out of previews and mail', async () => {
    const {db, deps, call, sent} = await setup();
    const form = new FormData();
    const message = 'The version is missing on my display.'.padEnd(4000, 'x');
    const firmware = 'Betaflight 2026.6.3'.padEnd(60, 'y');
    for (const [k, v] of Object.entries({topic: 'product', name: 'Sam', email: 'sam@example.com', product: 'Controller', message, firmware})) form.set(k, v);
    const parsed = parseNewTicket(form);
    assert.ok(parsed.ok);
    const t = await createTicket(deps, parsed.input);
    assert.equal(t.subject, 'Controller');
    assert.equal(t.preview, message.slice(0, 79) + '…');
    assert.equal(sent.length, 1);
    assert.ok(!sent[0]!.body.includes(firmware));
    const first = `${message}\n\nFirmware: ${firmware}`;
    const detail = await call('GET', `/tickets/${t.ref}`);
    assert.equal(first.length, 4072);
    // Even an older Worker posting the stored question to the forum must not see the form field.
    const raw = await db.prepare('SELECT body FROM support_messages WHERE ref = ?').bind(t.ref).first<{body: string}>();
    assert.equal(raw?.body, message);
    assert.equal(detail.json.messages[0].body, first);
    assert.equal(detail.json.messages[0].role, 'customer');
    assert.equal(publicMessage((await deps.store.messages(t.ref))[0]!).body, first);
    const correction = 'I updated.\n\nFirmware: newer';
    await addCustomerReply(deps, t, correction);
    assert.deepEqual((await deps.store.messages(t.ref)).map((m) => publicMessage(m).body), [first, correction]);
  });

  it('takes a customer reply without a thread and reopens', async () => {
    const { deps, discord } = await setup();
    let t = await createTicket(deps, input());
    t = (await deps.store.getTicket(t.ref))!;
    await deps.store.updateTicket(t.ref, {status: 'closed', closedAt: clock});
    const r = await addCustomerReply(deps, (await deps.store.getTicket(t.ref))!, 'Still the same problem here, thanks.');
    assert.ok(r.ok);
    assert.equal(r.ok && r.ticket.status, 'open');
    assert.equal(discord.threads.size, 0);
  });

  it('deletes the stored files with the ticket after 24 months', async () => {
    const { deps, r2 } = await setup();
    const t = await createTicket(deps, input(), [{name: 'a.png', type: 'image/png', data: new Uint8Array([1, 2, 3])}]);
    await deps.store.updateTicket(t.ref, {status: 'closed', closedAt: clock});
    clock += RETENTION_MS + 1000;
    assert.deepEqual(await cleanupExpired(deps), [t.ref]);
    assert.equal(r2.objects.size, 0);
    assert.equal(await deps.store.getTicket(t.ref), null);
  });

  it('cron: a ticket without a thread does not block the sync queue and still mails the customer', async () => {
    const { deps, call, sent } = await setup();
    const t = await createTicket(deps, input());
    clock += 60_000;
    await call('POST', `/tickets/${t.ref}/reply`, {body: 'Batch 2 ships in November.'});
    clock += 11 * 60_000;
    const report = await runScheduled(deps);
    assert.equal(report.synced, 1);
    assert.equal(report.notified, 1);
    assert.equal(sent.length, 2, 'the ticket confirmation, then the reply notice');
  });
});

describe('staff API access', {skip}, () => {
  it('is a 404 while SUPPORT_CRM_API is off', async () => {
    const { call } = await setup({SUPPORT_CRM_API: '0'});
    assert.equal((await call('GET', '/tickets')).status, 404);
  });

  it('refuses a missing or wrong token, and a write without a staff login', async () => {
    const { call } = await setup();
    assert.equal((await call('GET', '/tickets', undefined, {Authorization: ''})).status, 401);
    assert.equal((await call('GET', '/tickets', undefined, {Authorization: 'Bearer nope'})).status, 401);
    const noLogin = await call('PATCH', '/tickets/OD-XXXXXX', {priority: 'high'}, {'X-Staff-Login': ''});
    assert.equal(noLogin.status, 400);
    assert.equal(noLogin.json.error, 'staff_login_required');
    assert.equal((await call('GET', '/status')).json.communityRoute, true);
  });
});

describe('staff API tickets', {skip}, () => {
  it('lists and filters, newest activity first, with a cursor', async () => {
    const { deps, call } = await setup();
    const a = await createTicket(deps, input({topic: 'product', orderNumber: null, product: 'OpenFC F4', message: 'First question about tuning the filters.'}));
    clock += 60_000;
    const b = await createTicket(deps, input({email: 'eva@example.com', name: 'Eva', orderNumber: null, topic: 'other', message: 'Second general question about stock.'}));
    await call('PATCH', `/tickets/${a.ref}`, {assignee: 'stan', priority: 'high', tags: ['Tuning', 'tuning']});
    const all = await call('GET', '/tickets');
    assert.deepEqual(all.json.tickets.map((t: any) => t.ref), [b.ref, a.ref]);
    assert.deepEqual((await call('GET', '/tickets?assignee=stan')).json.tickets.map((t: any) => t.ref), [a.ref]);
    assert.deepEqual((await call('GET', '/tickets?assignee=none')).json.tickets.map((t: any) => t.ref), [b.ref]);
    assert.deepEqual((await call('GET', '/tickets?priority=high&tag=tuning')).json.tickets.map((t: any) => t.ref), [a.ref]);
    assert.deepEqual((await call('GET', '/tickets?topic=other&q=stock')).json.tickets.map((t: any) => t.ref), [b.ref]);
    assert.deepEqual((await call('GET', '/tickets?q=eva@example')).json.tickets.map((t: any) => t.ref), [b.ref]);
    assert.equal((await call('GET', '/tickets?route=community')).json.tickets.length, 0);
    assert.deepEqual(all.json.tickets.map((t: any) => t.routeHint.route), ['team', 'team']);
    const page = await call('GET', '/tickets?limit=1');
    assert.equal(page.json.tickets.length, 1);
    assert.ok(page.json.next);
    assert.equal((await call('GET', `/tickets?limit=1&before=${page.json.next}`)).json.tickets.length, 1);
    assert.equal((await call('GET', '/tickets?q=%25')).json.tickets.length, 0, 'LIKE wildcards are escaped');
  });

  it('shows the full conversation, notes, stored drafts and audit', async () => {
    const { db, deps, call } = await setup();
    const t = await createTicket(deps, input({topic: 'product', orderNumber: null, product: 'OpenFC F4', message: 'The gyro drifts after a power cycle. Help?'}));
    await seedDraft(db, 'dr_1', t.ref, null, clock);
    await call('POST', `/tickets/${t.ref}/notes`, {body: 'Looks like a calibration issue.'});
    const d = await call('GET', `/tickets/${t.ref}`);
    assert.equal(d.status, 200);
    assert.equal(d.json.ticket.email, 'jan@example.com');
    assert.deepEqual(d.json.messages.map((m: any) => m.role), ['customer']);
    assert.equal(d.json.notes[0].author, 'stan');
    assert.deepEqual(Object.keys(d.json.drafts[0]), ['draftId', 'body', 'text', 'citations', 'createdAt'], 'the shape the internal app reads');
    assert.equal(d.json.drafts[0].draftId, 'dr_1');
    assert.equal((await call('GET', '/status')).json.drafts, true);
    assert.ok(d.json.drafts[0].text.includes('drafted with AI'));
    assert.equal(d.json.audit[0].action, 'note');
    assert.deepEqual(d.json.ticket.routeHint, {route: 'team', reason: 'no_consent'});
    assert.equal(d.json.ticket.communityPostId, null);
    assert.equal((await call('GET', `/tickets/${t.ref}/draft`)).json.draft.draftId, 'dr_1');
    assert.equal((await call('GET', '/tickets/OD-ZZZZZZ')).status, 404);
  });

  it('changes status, assignee, priority and tags, and audits it', async () => {
    const { deps, call } = await setup();
    const t = await createTicket(deps, input());
    const r = await call('PATCH', `/tickets/${t.ref}`, {status: 'waiting', assignee: 'eva', priority: 'urgent', tags: ['preorder']});
    assert.equal(r.status, 200);
    assert.deepEqual([r.json.ticket.status, r.json.ticket.assignee, r.json.ticket.priority, r.json.ticket.tags], ['waiting', 'eva', 'urgent', ['preorder']]);
    const closed = await call('PATCH', `/tickets/${t.ref}`, {status: 'closed'});
    assert.equal(closed.json.ticket.status, 'closed');
    const reopened = await call('PATCH', `/tickets/${t.ref}`, {status: 'open', assignee: null});
    assert.equal(reopened.json.ticket.assignee, null);
    const msgs = (await deps.store.messages(t.ref)).map((m) => m.body);
    assert.ok(msgs.includes('closed_by_team') && msgs.includes('reopened_by_team'));
    for (const bad of [{priority: 'now'}, {status: 'done'}, {assignee: 'a b'}, {tags: ['UPPER CASE!!']}, {tags: new Array(11).fill('x')}, {}]) {
      assert.equal((await call('PATCH', `/tickets/${t.ref}`, bad)).status, 400, JSON.stringify(bad));
    }
    const audit = await deps.store.auditFor(t.ref);
    assert.ok(audit.filter((a) => a.actor !== 'system').every((a) => a.actor === 'stan'));
    assert.equal(audit.filter((a) => a.action === 'update').length, 3);
  });

  it('runs saved replies CRUD', async () => {
    const { call } = await setup();
    const c = await call('POST', '/saved-replies', {title: 'Calibrate gyro', body: 'Hold the board still, then run calibrate.'});
    assert.equal(c.status, 201);
    const id = c.json.reply.id;
    assert.equal((await call('PUT', `/saved-replies/${id}`, {title: 'Calibrate', body: 'Updated text'})).json.reply.body, 'Updated text');
    assert.equal((await call('GET', '/saved-replies')).json.replies.length, 1);
    assert.equal((await call('POST', '/saved-replies', {title: '', body: 'x'})).status, 400);
    assert.equal((await call('DELETE', `/saved-replies/${id}`)).status, 200);
    assert.equal((await call('DELETE', `/saved-replies/${id}`)).status, 404);
  });
});

describe('staff reply idempotency', {skip}, () => {
  const headers = {'Idempotency-Key': 'reply-test-1'};
  const body = {body: 'Please check the cable.', status: 'waiting', authorName: 'Support'};

  for (const initialAssignee of ['agent-a', null]) {
    for (const assignee of ['agent-b', null]) {
      it(`preserves assignment changes from ${initialAssignee} to ${assignee} during a keyed reply`, async () => {
        const {db, deps, call} = await setup();
        const t = await createTicket(deps, input());
        await deps.store.updateTicket(t.ref, {assignee: initialAssignee});
        const commit = deps.store.commitReply;
        deps.store.commitReply = async (...args) => {
          await createStore(db).updateTicket(t.ref, {assignee});
          return commit(...args);
        };
        const path = `/tickets/${t.ref}/reply`;
        const first = await call('POST', path, body, headers);
        deps.store.commitReply = commit;
        assert.equal(first.status, 201);
        const expected = initialAssignee === null && assignee === null ? 'stan' : assignee;
        assert.equal((await deps.store.getTicket(t.ref))!.assignee, expected);
        const retry = await call('POST', path, body, headers);
        assert.equal(retry.status, 201);
        assert.deepEqual(retry.json, first.json);
        assert.equal((await deps.store.getTicket(t.ref))!.assignee, expected);
        assert.equal((await deps.store.messages(t.ref)).filter((m) => m.role === 'staff').length, 1);
      });
    }
  }

  it('replays the original result after 25 hours and a store restart without another notice', async () => {
    const {db, deps, call, sent} = await setup();
    const t = await createTicket(deps, input());
    clock += 60_000;
    const path = `/tickets/${t.ref}/reply`;
    const first = await call('POST', path, body, headers);
    assert.equal(first.status, 201);
    clock += 11 * 60_000;
    await runScheduled(deps);
    assert.equal(sent.length, 2);
    await deps.store.updateTicket(t.ref, {status: 'closed', locked: true, closedAt: clock});
    clock += 25 * 60 * 60_000;
    deps.store = createStore(db);
    const retry = await call('POST', path, {authorName: body.authorName, status: body.status, body: body.body}, headers);
    assert.equal(retry.status, 201);
    assert.deepEqual(retry.json, first.json);
    assert.equal(retry.res.headers.get('Cache-Control'), 'no-store');
    assert.equal((await deps.store.getTicket(t.ref))!.status, 'closed');
    assert.equal((await deps.store.messages(t.ref)).filter((m) => m.role === 'staff').length, 1);
    assert.equal((await deps.store.auditFor(t.ref)).filter((a) => a.action === 'reply').length, 1);
    await runScheduled(deps);
    assert.equal(sent.length, 2);
    clock += RETENTION_MS;
    await cleanupExpired(deps);
    assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM support_reply_idempotency').first<{n: number}>())!.n, 0);
  });

  it('refuses changed content, staff identity or ticket with the same key', async () => {
    const {deps, call} = await setup();
    const t = await createTicket(deps, input());
    const other = await createTicket(deps, input({message: 'A separate support question.'}));
    const path = `/tickets/${t.ref}/reply`;
    assert.equal((await call('POST', path, body, headers)).status, 201);
    for (const change of [{body: 'Changed reply.'}, {status: 'answered'}, {authorName: 'Other'}, {draftId: 'different'}]) {
      const response = await call('POST', path, {...body, ...change}, headers);
      assert.equal(response.status, 409);
      assert.equal(response.json.error, 'idempotency_conflict');
    }
    assert.equal((await call('POST', path, body, {...headers, 'X-Staff-Login': 'other'})).status, 409);
    assert.equal((await call('POST', `/tickets/${other.ref}/reply`, body, headers)).status, 409);
    assert.equal((await call('POST', path, body, {...headers, Authorization: 'Bearer invalid'})).status, 401);
    assert.equal((await call('POST', path, body, {'Idempotency-Key': 'reply-test-2'})).status, 201);
  });

  for (const conflicting of [false, true]) {
    it(`serializes concurrent ${conflicting ? 'conflicting' : 'identical'} replies across stores`, async () => {
      const {db, deps, call} = await setup();
      const t = await createTicket(deps, input());
      await deps.store.updateTicket(t.ref, {status: 'closed', closedAt: clock});
      let arrived = 0;
      let release!: () => void;
      const ready = new Promise<void>((resolve) => { release = resolve; });
      const commit = deps.store.commitReply;
      deps.store.commitReply = async (...args) => {
        if (++arrived === 2) release();
        await ready;
        return createStore(db).commitReply(...args);
      };
      const path = `/tickets/${t.ref}/reply`;
      const replies = await Promise.all([
        call('POST', path, body, headers),
        call('POST', path, conflicting ? {...body, body: 'A different reply.'} : body, headers),
      ]);
      deps.store.commitReply = commit;
      assert.deepEqual(replies.map((r) => r.status).sort(), conflicting ? [201, 409] : [201, 201]);
      if (!conflicting) assert.deepEqual(replies[0]!.json, replies[1]!.json);
      const messages = await deps.store.messages(t.ref);
      assert.equal(messages.filter((m) => m.role === 'staff').length, 1);
      assert.equal(messages.filter((m) => m.body === 'reopened_by_team').length, 1);
      assert.equal((await deps.store.auditFor(t.ref)).filter((a) => a.action === 'reply').length, 1);
    });
  }

  it('rolls back the message, ticket and key if any statement fails, allowing a safe retry', async () => {
    const {db, deps, call} = await setup();
    const t = await createTicket(deps, input());
    const before = await deps.store.getTicket(t.ref);
    await db.prepare("CREATE TRIGGER fail_reply BEFORE INSERT ON support_audit WHEN NEW.action = 'reply' BEGIN SELECT RAISE(ABORT, 'test failure'); END").run();
    const path = `/tickets/${t.ref}/reply`;
    await assert.rejects(call('POST', path, body, headers), /test failure/);
    assert.deepEqual(await deps.store.getTicket(t.ref), before);
    assert.equal((await deps.store.messages(t.ref)).filter((m) => m.role === 'staff').length, 0);
    assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM support_reply_idempotency').first<{n: number}>())!.n, 0);
    await db.prepare('DROP TRIGGER fail_reply').run();
    assert.equal((await call('POST', path, body, headers)).status, 201);
  });

  it('recovers a committed result when D1 loses its acknowledgement', async () => {
    const {db, deps, call} = await setup();
    const t = await createTicket(deps, input());
    const batch = db.batch;
    db.batch = async (statements) => {
      await batch(statements);
      throw new Error('test connection lost after commit');
    };
    const first = await call('POST', `/tickets/${t.ref}/reply`, body, headers);
    db.batch = batch;
    assert.equal(first.status, 201);
    const retry = await call('POST', `/tickets/${t.ref}/reply`, body, headers);
    assert.deepEqual(retry.json, first.json);
    assert.equal((await deps.store.messages(t.ref)).filter((m) => m.role === 'staff').length, 1);
  });

  it('replays after an interruption between the commit and the HTTP response', async () => {
    const {deps, call} = await setup();
    const t = await createTicket(deps, input());
    const pending = deps.drafts!.pending;
    deps.drafts!.pending = async () => { throw new Error('test interruption'); };
    await assert.rejects(call('POST', `/tickets/${t.ref}/reply`, body, headers), /test interruption/);
    deps.drafts!.pending = pending;
    const retry = await call('POST', `/tickets/${t.ref}/reply`, body, headers);
    assert.equal(retry.status, 201);
    assert.equal(retry.json.message.seq, (await deps.store.lastMessage(t.ref))!.seq);
    assert.equal((await deps.store.messages(t.ref)).filter((m) => m.role === 'staff').length, 1);
  });

  it('hashes multipart content independently of boundaries and detects changed attachment bytes and metadata', async () => {
    const {deps, call, r2} = await setup();
    const t = await createTicket(deps, input());
    const form = (content = 'log one', name = 'test.txt', type = 'text/plain') => {
      const f = new FormData();
      f.set('body', body.body);
      f.append('files', new File([content], name, {type}));
      return f;
    };
    const path = `/tickets/${t.ref}/reply`;
    const first = await call('POST', path, form(), headers);
    const retry = await call('POST', path, form(), headers);
    assert.equal(first.status, 201);
    assert.deepEqual(retry.json, first.json);
    for (const changed of [form('log two'), form('log one', 'other.txt'), form('log one', 'test.txt', 'text/csv')]) {
      assert.equal((await call('POST', path, changed, headers)).status, 409);
    }
    assert.equal(r2.objects.size, 1);
  });

  it('settles drafts and mirrors legacy threads only once', async () => {
    const {db, deps, call, discord, drafts} = await setup();
    const t = await createTicket({...deps, env: {...deps.env, SUPPORT_CRM_API: '0'}}, input({topic: 'product', orderNumber: null}));
    await seedDraft(db, 'dr_1', t.ref, null);
    const path = `/tickets/${t.ref}/reply`;
    const first = await call('POST', path, body, headers);
    const settled = await drafts.get('dr_1');
    assert.equal(settled!.status, 'replaced');
    assert.deepEqual((await call('POST', path, body, headers)).json, first.json);
    assert.deepEqual(await drafts.get('dr_1'), settled);
    assert.equal(discord.threads.get(t.threadId)!.messages.filter((m) => m.content.includes('staff (CRM)')).length, 1);
  });

  it('validates keys, leaves failed validation retryable and preserves calls without a key', async () => {
    const {deps, call} = await setup();
    const t = await createTicket(deps, input());
    const path = `/tickets/${t.ref}/reply`;
    for (const key of ['', 'with space', 'x'.repeat(256)]) {
      assert.equal((await call('POST', path, body, {'Idempotency-Key': key})).status, 400);
    }
    assert.equal((await call('POST', path, {body: ''}, headers)).status, 422);
    assert.equal((await call('POST', path, body, headers)).status, 201);
    assert.equal((await call('POST', path, body)).status, 201);
    assert.equal((await call('POST', path, body)).status, 201);
    assert.equal((await deps.store.messages(t.ref)).filter((m) => m.role === 'staff').length, 3);
  });
});

describe('staff replies', {skip}, () => {
  it('writes the reply for the customer page, scrubs it, settles the draft and audits it', async () => {
    const { db, deps, call, drafts } = await setup();
    const t = await createTicket(deps, input({topic: 'product', orderNumber: null, product: 'OpenFC F4', message: 'The gyro drifts after a power cycle. Help?'}));
    await seedDraft(db, 'dr_1', t.ref, null);
    const draft = (await call('GET', `/tickets/${t.ref}/draft`)).json.draft;
    const sentDraft = await call('POST', `/tickets/${t.ref}/reply`, {body: draft.text, draftId: draft.draftId, authorName: 'Stan'});
    assert.equal(sentDraft.status, 201);
    assert.equal(sentDraft.json.ticket.status, 'answered');
    assert.equal(sentDraft.json.ticket.assignee, 'stan');
    const row = (await deps.store.getTicket(t.ref))!;
    assert.equal(row.lastStaffAt, clock);
    const staff = (await deps.store.messages(t.ref)).find((m) => m.role === 'staff')!;
    assert.equal(staff.author, 'Stan');
    const approved = (await drafts.get('dr_1'))!;
    assert.deepEqual([approved.status, approved.decidedBy], ['approved', 'stan']);
    assert.equal((await call('GET', `/tickets/${t.ref}/draft`)).json.draft, null, 'a sent draft is no longer offered');
    assert.ok((await deps.store.auditFor(t.ref)).some((a) => a.action === 'reply' && a.detail.includes(`draft=${draft.draftId}`)));

    // An edited text is a replacement; contact details are kept (staff may write them), card numbers are not; empty and oversized are refused.
    const second = await createTicket(deps, input({topic: 'product', orderNumber: null, email: 'eva@example.com', message: 'The motor stutters on throttle punch outs.'}));
    await seedDraft(db, 'dr_2', second.ref, null);
    const edited = await call('POST', `/tickets/${second.ref}/reply`, {body: 'Mail us at someone@example.com, call +32 9 123 45 67 or try a lower gain.', draftId: 'dr_2', status: 'waiting'});
    assert.equal(edited.json.ticket.status, 'waiting');
    assert.ok(edited.json.message.body.includes('someone@example.com') && edited.json.message.body.includes('+32 9 123 45 67'));
    assert.equal((await drafts.get('dr_2'))!.status, 'replaced');
    assert.equal((await call('POST', `/tickets/${second.ref}/reply`, {body: '  '})).status, 422);
    assert.equal((await call('POST', `/tickets/${second.ref}/reply`, {body: 'x'.repeat(8001)})).status, 422);
  });

  it('sends the ticket confirmation again on a person\'s request and audits it', async () => {
    const { deps, call, sent } = await setup();
    const t = await createTicket(deps, input());
    sent.length = 0;
    const r = await call('POST', `/tickets/${t.ref}/resend-confirmation`);
    assert.equal(r.status, 200);
    assert.equal(sent.length, 1);
    assert.ok(sent[0]!.body.includes('jan@example.com') && sent[0]!.body.includes('We received your OpenDrone ticket'));
    const audit = await deps.store.auditFor(t.ref);
    assert.ok(audit.some((a) => a.actor === 'stan' && a.action === 'confirmation_sent'));
  });

  it('mails the customer through the existing reply notice', async () => {
    const { deps, call, sent } = await setup();
    const t = await createTicket(deps, input());
    clock += 60_000;
    await call('POST', `/tickets/${t.ref}/reply`, {body: 'Batch 2 ships in November.'});
    clock += 11 * 60_000;
    await runScheduled(deps);
    assert.equal(sent.length, 2, 'the ticket confirmation, then the reply notice');
    assert.ok(sent[1]!.body.includes('jan@example.com'));
    assert.ok(sent[1]!.body.includes('new reply'));
    assert.ok(!sent[1]!.body.includes('Batch 2 ships'), 'the notice carries no message content');
  });

  it('stores staff attachments in R2 and streams them back', async () => {
    const { deps, call, r2 } = await setup();
    const t = await createTicket(deps, input());
    const form = new FormData();
    form.set('body', 'Photo of the right wiring attached.');
    form.append('files', new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])], 'wiring.png', {type: 'image/png'}));
    const r = await call('POST', `/tickets/${t.ref}/reply`, form);
    assert.equal(r.status, 201);
    const att = r.json.message.attachments[0];
    assert.equal(att.filename, 'wiring.png');
    assert.equal(r2.objects.size, 1);
    const file = await call('GET', att.href.replace(STAFF_BASE, ''));
    assert.equal(file.status, 200);
    assert.equal(file.res.headers.get('Content-Disposition'), 'attachment; filename="wiring.png"');
    assert.equal(file.res.headers.get('X-Content-Type-Options'), 'nosniff');
    assert.equal((await call('GET', `/tickets/${t.ref}/files/r2_00000000000000000000`)).status, 404);
  });

  it('mirrors the reply into a thread that predates the CRM, text only', async () => {
    const { deps, call, discord } = await setup();
    const t = await createTicket({...deps, env: {...deps.env, SUPPORT_CRM_API: '0'}}, input());
    assert.ok(t.threadId);
    const r = await call('POST', `/tickets/${t.ref}/reply`, {body: 'We will look into it.'}); 
    assert.equal(r.status, 201);
    const posts = discord.threads.get(t.threadId)!.messages.map((m) => m.content);
    assert.ok(posts.some((p) => p.includes('staff (CRM)') && p.includes('We will look into it.')));
  });

  it('refuses a reply on a locked ticket', async () => {
    const { deps, call } = await setup();
    const t = await createTicket(deps, input());
    await deps.store.updateTicket(t.ref, {locked: true});
    assert.equal((await call('POST', `/tickets/${t.ref}/reply`, {body: 'Hello there'})).status, 409);
  });
});

describe('community tickets in the staff API', {skip}, () => {
  it('marks member replies, takes a ticket over and shows the replies as community', async () => {
    const db = (await testD1())!;
    const s = await setup();
    s.deps.store = createStore(db);
    s.deps.drafts = createDraftStore(db);
    const t = await createTicket(s.deps, input({topic: 'product', orderNumber: null, product: 'OpenFC F4', communityConsent: true, message: 'The gyro drifts after a power cycle. How do I recalibrate?'}));
    await routeTicket(s.deps, t, 'community');
    const row = (await s.deps.store.getTicket(t.ref))!;
    assert.equal(row.route, 'community');
    s.discord.member(row.communityPostId!, 'Keep the quad still for five seconds, then run the calibration.');
    clock += 60_000;
    const detail = await s.call('GET', `/tickets/${t.ref}`);
    const reply = detail.json.messages.find((m: any) => m.role === 'community');
    assert.ok(reply, 'detail syncs the forum post');
    assert.equal((await s.call('GET', '/tickets?route=community')).json.tickets.length, 1);

    const marked = await s.call('POST', `/tickets/${t.ref}/messages/${reply.seq}/answer`);
    assert.equal(marked.status, 200);
    assert.equal(marked.json.ticket.status, 'answered');
    assert.equal((await s.deps.store.messageBySeq(t.ref, reply.seq))!.answer, true);
    assert.equal((await s.call('POST', `/tickets/${t.ref}/messages/1/answer`)).json.error, 'not_a_community_reply');
    assert.equal(publicMessage((await s.deps.store.messageBySeq(t.ref, reply.seq))!).answer, true);
    assert.equal((await s.call('DELETE', `/tickets/${t.ref}/messages/${reply.seq}/answer`)).status, 200);

    const taken = await s.call('POST', `/tickets/${t.ref}/takeover`);
    assert.equal(taken.json.ticket.route, 'team');
    assert.equal(taken.json.ticket.assignee, 'stan');
    assert.equal((await s.call('POST', `/tickets/${t.ref}/takeover`)).status, 409);
    const actions = (await s.deps.store.auditFor(t.ref)).map((a) => a.action);
    assert.ok(['takeover', 'mark_answer', 'unmark_answer', 'route_decision'].every((a) => actions.includes(a)));
  });
});

describe('customer card', {skip}, () => {
  it('never pairs a duplicate number with another order’s payment or tracking', async () => {
    const {deps, call} = await setup({SUPPORT_EMAIL_NOTIFY_ENABLED: '0'});
    const both = [JAN_ORDER, {...JAN_ORDER, displayFinancialStatus: 'REFUNDED'}];
    deps.fetcher = fakeShopify({...SCRIPT, orders: both, customers: [{...SCRIPT.customers[0]!, orders: both}]}).fetcher;
    const ambiguous = await createTicket(deps, input());
    assert.equal(ambiguous.orderVerified, false);
    const card = (await call('GET', '/tickets/' + ambiguous.ref + '/customer')).json.customer;
    assert.deepEqual(card.orders, []);

    const row = STAFF_JAN.orders.nodes[0]!;
    const staff = {...STAFF_JAN, orders: {nodes: [row, {...row, fulfillments: []}]}};
    deps.fetcher = fakeShopify({...SCRIPT, staff: {[JAN_ORDER.customer.id]: staff}}).fetcher;
    const matched = await createTicket(deps, input());
    const detail = (await call('GET', '/tickets/' + matched.ref + '/customer')).json.customer;
    assert.equal(detail.orders[0].name, '#1042');
    assert.equal(detail.orders[0].total, null);
    assert.deepEqual(detail.orders[0].trackingNumbers, []);
  });

  it('distinguishes windings and keeps both order counts, including zero and older responses', async () => {
    const {deps, call} = await setup({SUPPORT_EMAIL_NOTIFY_ENABLED: '0'});
    const order = {...JAN_ORDER, lineItems: {pageInfo: {hasNextPage: true}, nodes: [
      {sku: 'M4', title: 'OpenMotor', variantTitle: '2306 / 4S', quantity: 4, currentQuantity: 0},
      {sku: 'M6', title: 'OpenMotor', variantTitle: '2306 / 6S', quantity: 4, currentQuantity: 2},
      {sku: null, title: 'Strap', variantTitle: 'Default Title', quantity: 1, currentQuantity: 1},
      {sku: 'P', title: 'Pad', quantity: 2},
      {sku: null, title: 'OpenFrame', variantTitle: '5" Freestyle', quantity: 1},
    ]}};
    const shop = fakeShopify({customers: [{...SCRIPT.customers[0]!, orders: [order]}], orders: [order]});
    const queries: string[] = [];
    deps.fetcher = async (url, init) => {
      const {query} = JSON.parse(String(init?.body)) as {query: string};
      if (/query Support(Customer|Order)\b/.test(query)) queries.push(query);
      return shop.fetcher(url, init);
    };
    const ticket = await createTicket(deps, input());
    const card = (await call('GET', `/tickets/${ticket.ref}/customer`)).json.customer;
    assert.equal(card.orders[0].itemsTruncated, true);
    assert.deepEqual(card.orders[0].items, [
      {sku: 'M4', title: 'OpenMotor 2306 / 4S', quantity: 0, originalQuantity: 4},
      {sku: 'M6', title: 'OpenMotor 2306 / 6S', quantity: 2, originalQuantity: 4},
      {sku: null, title: 'Strap', quantity: 1, originalQuantity: 1},
      {sku: 'P', title: 'Pad', quantity: 2},
      {sku: null, title: 'OpenFrame 5F', quantity: 1},
    ]);
    assert.ok(queries.some((q) => q.includes('SupportOrder')) && queries.some((q) => q.includes('SupportCustomer')));
    for (const q of queries) {
      assert.match(q, /\bcurrentQuantity\b/);
      assert.match(q, /\bvariantTitle\b/);
      assert.match(q, /lineItems\(first: 25\).*hasNextPage/);
    }
  });

  it('shows orders, the preorder batch and the unmasked contact and shipping details', async () => {
    const { deps, call } = await setup();
    const matched = await createTicket(deps, input());
    const card = (await call('GET', `/tickets/${matched.ref}/customer`)).json.customer;
    assert.equal(card.orderMatched, true);
    assert.equal(card.orders[0].name, '#1042');
    assert.deepEqual(card.orders[0].preorderBatches, ['batch 2 of OD-FC-F4']);
    assert.equal(card.contact.phone, '+32 470 12 34 56');
    assert.deepEqual(card.orders[0].shippingAddress, ['Jan Peeters', 'Kerkstraat 1', '9000 Gent', 'Belgium']);
    assert.deepEqual([card.orders[0].total, card.orders[0].trackingNumbers], ['89.00 EUR', ['BPOST123']]);

    const unverified = await createTicket(deps, input({orderNumber: '#9999'}));
    const bare = (await call('GET', `/tickets/${unverified.ref}/customer`)).json.customer;
    assert.equal(bare.orderMatched, false, 'flagged: the order number did not match');
    assert.ok(bare.earlierTickets.some((t: any) => t.ref === matched.ref));
  });
});

describe('customer card in app mode', {skip}, () => {
  it('returns contact, match flags and earlier tickets, and calls Shopify for nothing', async () => {
    const { deps, call } = await setup({COMMERCE_SOURCE: 'app', APP_API_URL: 'https://app.example', APP_STOREFRONT_TOKEN: 't'} as never);
    const urls: string[] = [];
    deps.fetcher = (async (url: string) => {
      urls.push(String(url));
      return new Response(JSON.stringify({ok: true, data: {matched: true}}), {headers: {'content-type': 'application/json'}});
    }) as unknown as typeof fetch;
    const first = await createTicket(deps, input());
    const second = await createTicket(deps, input());
    urls.length = 0;
    const card = (await call('GET', `/tickets/${second.ref}/customer`)).json.customer;
    assert.deepEqual(urls, []);
    assert.equal(card.orderMatched, true);
    assert.deepEqual(card.orders, []);
    assert.equal(card.contact, null);
    assert.ok(card.earlierTickets.some((t: any) => t.ref === first.ref));
  });
});
