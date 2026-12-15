import assert from 'node:assert/strict';
import {beforeEach, describe, it} from 'node:test';
import {_resetModCache} from './moderation.ts';
import {createStore} from './store.ts';
import {
  AUTO_CLOSE_MS,
  RETENTION_MS,
  addCustomerReply,
  cleanupExpired,
  closeTicket,
  createTicket,
  findTickets,
  parseNewTicket,
  publicMessage,
  publicTicket,
  resetLink,
  runScheduled,
  syncOrStored,
  staffCard,
  subjectFor,
  syncTicket,
  type Deps,
  type NewTicketInput,
  type SupportEnv,
} from './tickets.ts';
import {isEmail, normalizeOrderNumber} from './shopify.ts';
import {FIND_MISS_CAPACITY, FIND_MISS_DRAIN_MS} from './limits.ts';
import {createDraftStore} from './ai-drafts.ts';
import {fakeChatFpv, fakeDiscord, fakeShopify, testD1, type ShopifyScript} from './testing.ts';

const probe = await testD1();
const skip = probe ? false : 'node:sqlite unavailable';

const ENV: SupportEnv = {
  DISCORD_BOT_TOKEN: 'bot',
  DISCORD_SUPPORT_CHANNEL_ID: '42',
  DISCORD_GUILD_ID: '7',
  SUPPORT_MODERATION_MODE: 'off',
  SUPPORT_SESSION_SECRET: 'test-secret',
  SHOPIFY_STORE_DOMAIN: 'opendrone-test.myshopify.com',
  SHOPIFY_ADMIN_API_TOKEN: 'shpat_test',
  SUPPORT_SHOPIFY_WRITE_ENABLED: '1',
};

const JAN_ORDER = {
  name: '#1042',
  email: 'jan@example.com',
  customer: {id: 'gid://shopify/Customer/1'},
  createdAt: '2026-08-02T10:00:00Z',
  displayFinancialStatus: 'PAID',
  displayFulfillmentStatus: 'UNFULFILLED',
  tags: ['preorder', 'batch:OD-FC-F4:2', 'vip'],
  lineItems: {nodes: [{sku: 'OD-FC-F4', title: 'OpenFC F4', quantity: 1}]},
};
const EVA_ORDER = {...JAN_ORDER, name: '#1077', email: 'eva@example.com', customer: {id: 'gid://shopify/Customer/2'}};

const SCRIPT: ShopifyScript = {
  customers: [
    {id: 'gid://shopify/Customer/1', email: 'jan@example.com', numberOfOrders: 2, orders: [JAN_ORDER]},
    {id: 'gid://shopify/Customer/2', email: 'eva@example.com', numberOfOrders: 1, orders: [EVA_ORDER]},
    // A fuzzy search hit that is not an exact email match.
    {id: 'gid://shopify/Customer/3', email: 'jan@example.company', numberOfOrders: 0},
  ],
  orders: [JAN_ORDER, EVA_ORDER],
};

let clock = Date.parse('2026-09-01T09:00:00Z');

async function setup(opts: {env?: Partial<SupportEnv>; script?: ShopifyScript; failCreate?: boolean} = {}) {
  const db = (await testD1())!;
  const discord = fakeDiscord({failCreate: opts.failCreate, now: () => clock});
  const shopify = fakeShopify(opts.script ?? SCRIPT);
  const deps: Deps = {
    env: {...ENV, ...opts.env},
    store: createStore(db),
    discord: discord.client,
    fetcher: shopify.fetcher,
    now: () => clock,
    origin: 'https://opendrone.test',
  };
  return {deps, discord, shopify};
}

function input(over: Partial<NewTicketInput> = {}): NewTicketInput {
  return {
    topic: 'order',
    name: 'Jan Peeters',
    email: 'jan@example.com',
    orderNumber: '#1042',
    product: null,
    firmware: null,
    message: 'My preorder shows batch 2. When does it ship?',
    ...over,
  };
}

function form(fields: Record<string, string>): FormData {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
}

beforeEach(() => {
  clock = Date.parse('2026-09-01T09:00:00Z');
  _resetModCache();
});

/** Discord text without markdown escapes, as staff read it. */
const plain = (s: string) => s.replace(/\\(.)/g, '$1');

describe('parseNewTicket', () => {
  it('accepts an order ticket and normalises the order number', () => {
    const r = parseNewTicket(form({topic: 'order', name: 'Jan', email: 'JAN@Example.com', order: '1042', message: 'Where is my parcel please?'}));
    assert.ok(r.ok);
    assert.equal(r.input.email, 'jan@example.com');
    assert.equal(r.input.orderNumber, '#1042');
    assert.equal(r.input.product, null);
  });

  it('asks for the fields each topic needs', () => {
    const r = parseNewTicket(form({topic: 'warranty', name: 'Jan', email: 'jan@example.com', message: 'The ESC smoked on first plug.'}));
    assert.ok(!r.ok);
    assert.equal(r.errors.orderNumber, undefined);
    assert.equal(r.errors.product, 'required');
  });

  it('opens a ticket on every topic without an order number', () => {
    for (const topic of ['order', 'product', 'warranty', 'other']) {
      const r = parseNewTicket(form({topic, name: 'Jan', email: 'jan@example.com', product: 'Frame X', message: 'My question is long enough.'}));
      assert.ok(r.ok, topic);
      assert.equal(r.input.orderNumber, null);
    }
  });

  it('still checks the format of an order number that is given', () => {
    const r = parseNewTicket(form({topic: 'order', name: 'Jan', email: 'jan@example.com', order: 'abc', message: 'My question is long enough.'}));
    assert.ok(!r.ok);
    assert.equal(r.errors.orderNumber, 'invalid');
  });

  it('rejects an unknown topic, a bad email, a bad order number and a short message', () => {
    const r = parseNewTicket(form({topic: 'refund', name: '', email: 'nope', order: 'abc', message: 'hi'}));
    assert.ok(!r.ok);
    assert.deepEqual(Object.keys(r.errors).sort(), ['email', 'message', 'name', 'orderNumber', 'topic']);
  });

  it('refuses a message the inbound scrubber blocks', () => {
    const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U ';
    const r = parseNewTicket(form({topic: 'other', name: 'Jan', email: 'jan@example.com', message: jwt.repeat(12)}));
    assert.ok(!r.ok);
    assert.equal(r.errors.message, 'filtered');
  });

  it('redacts a card number before it can reach Discord', () => {
    const r = parseNewTicket(form({topic: 'other', name: 'Jan', email: 'jan@example.com', message: 'charged twice on 4111 1111 1111 1111 yesterday'}));
    assert.ok(r.ok);
    assert.match(r.input.message, /\[card redacted\]/);
  });
});

describe('createTicket in app mode', {skip}, () => {
  const APP = {COMMERCE_SOURCE: 'app', APP_API_URL: 'https://app.example', APP_STOREFRONT_TOKEN: 't', APP_PROJECT: 'opendrone'};
  const appFetcher = (calls: string[], matched: boolean) =>
    (async (url: string, init: RequestInit) => {
      calls.push(String(url));
      if (String(url).startsWith('https://app.example/api/ops/storefront.order_match')) {
        const args = JSON.parse(String(init.body)) as {number: string; email: string};
        return new Response(JSON.stringify({ok: true, data: {matched: matched && args.email === 'jan@example.com', order: args.number}}), {headers: {'content-type': 'application/json'}});
      }
      return new Response('{}', {status: 500});
    }) as unknown as typeof fetch;

  it('verifies the order through the app and never calls Shopify', async () => {
    const calls: string[] = [];
    const {deps} = await setup({env: APP});
    deps.fetcher = appFetcher(calls, true);
    const t = await createTicket(deps, input());
    assert.equal(t.orderVerified, true);
    assert.equal(t.customerId, null);
    assert.deepEqual(calls, ['https://app.example/api/ops/storefront.order_match']);
  });

  it('leaves the order unverified when the app says no match', async () => {
    const calls: string[] = [];
    const {deps} = await setup({env: APP});
    deps.fetcher = appFetcher(calls, true);
    const t = await createTicket(deps, input({email: 'someone@example.com'}));
    assert.equal(t.orderVerified, false);
  });

  it('leaves the order unverified when the app does not answer', async () => {
    const {deps} = await setup({env: APP});
    deps.fetcher = (async () => {
      throw new Error('down');
    }) as unknown as typeof fetch;
    assert.equal((await createTicket(deps, input())).orderVerified, false);
  });
});

describe('createTicket', {skip}, () => {
  it('opens a thread with the staff card, relays the message and stores the ticket', async () => {
    const {deps, discord} = await setup();
    const t = await createTicket(deps, input());
    assert.match(t.ref, /^OD-[0-9A-Z]{4}-[0-9A-Z]{4}$/);
    assert.equal(t.status, 'open');
    assert.equal(t.customerMatch, 'matched');
    assert.equal(t.customerId, 'gid://shopify/Customer/1');
    const thread = discord.threads.get(t.threadId)!;
    assert.match(thread.messages[0]!.content, new RegExp(t.ref));
    assert.match(plain(thread.messages[0]!.content), /email and order #1042 match \(not proof of identity\)/);
    assert.match(plain(thread.messages[0]!.content), /Do not change the address or refund on this ticket alone/);
    assert.match(plain(thread.messages[0]!.content), /#1042, 2026-08-02, PAID, UNFULFILLED, preorder, batch 2 of OD-FC-F4/);
    assert.doesNotMatch(thread.messages[0]!.content, /vip/);
    assert.match(thread.messages[1]!.content, /^\*\*Jan · customer\*\*\n>>> My preorder/);
    const msgs = await deps.store.messages(t.ref);
    assert.equal(msgs.length, 1);
    assert.equal(msgs[0]!.role, 'customer');
  });

  it('shows a changed count on the staff thread without guessing why', async () => {
    const order = {...JAN_ORDER, lineItems: {nodes: [
      {sku: 'M4', title: 'OpenMotor', variantTitle: '2306 / 4S', quantity: 4, currentQuantity: 0},
    ]}};
    const {deps, discord} = await setup({script: {...SCRIPT, orders: [order]}});
    const t = await createTicket(deps, input());
    const card = plain(discord.threads.get(t.threadId)!.messages[0]!.content);
    assert.ok(card.includes('0x OpenMotor 2306 / 4S (M4) (was 4)'));
  });

  it('matches the buyer\'s order when another buyer\'s order has the same number', async () => {
    const other = {...EVA_ORDER, name: '#1042'};
    const {deps} = await setup({script: {...SCRIPT, orders: [JAN_ORDER, other]}});
    const t = await createTicket(deps, input());
    assert.equal(t.orderVerified, true);
  });

  it('keeps the refund warning when the order details fill the card', async () => {
    const items = Array.from({length: 25}, (_, i) => ({sku: `SKU-${i}`, title: 'Long product name '.repeat(3), quantity: 1}));
    const orders = Array.from({length: 4}, (_, i) => ({...JAN_ORDER, name: `#${1042 - i}`, lineItems: {nodes: items}}));
    const script = {...SCRIPT, orders, customers: [{...SCRIPT.customers![0]!, orders}, ...SCRIPT.customers!.slice(1)]};
    const {deps, discord} = await setup({script});
    const long = {topic: 'product' as const, product: 'P'.repeat(80), firmware: 'F'.repeat(60)};
    for (let i = 0; i < 3; i++) await createTicket(deps, input(long));
    const t = await createTicket(deps, input(long));
    const card = discord.threads.get(t.threadId)!.messages[0]!.content;
    // The Discord client sends only the first 1990 characters (discord.ts).
    assert.ok(card.length > 1990);
    assert.match(plain(card.slice(0, 1990)), /Do not change the address or refund on this ticket alone/);
  });

  it('ends a long order before the first incomplete item', async () => {
    const order = {...JAN_ORDER, lineItems: {nodes: [
      ...JAN_ORDER.lineItems.nodes,
      {sku: 'M4', title: 'Long item ' + 'x'.repeat(360), quantity: 1},
    ]}};
    const {deps, discord} = await setup({script: {...SCRIPT, orders: [order]}});
    const t = await createTicket(deps, input());
    const card = plain(discord.threads.get(t.threadId)!.messages[0]!.content);
    assert.ok(card.includes('1x OpenFC F4 (OD-FC-F4), …'));
    assert.doesNotMatch(card, /Long item/);
  });

  it('marks a partial list even if all the displayed items fit', async () => {
    const order = {...JAN_ORDER, lineItems: {...JAN_ORDER.lineItems, pageInfo: {hasNextPage: true}}};
    const {deps, discord} = await setup({script: {...SCRIPT, orders: [order]}});
    const t = await createTicket(deps, input());
    assert.match(plain(discord.threads.get(t.threadId)!.messages[0]!.content), /OD-FC-F4\), …/);
  });

  it('records the ticket on the matched Shopify customer: tag and metafield', async () => {
    const {deps, shopify} = await setup();
    const t = await createTicket(deps, input());
    assert.deepEqual(shopify.writes.map((w) => w.op), ['metafieldsSet', 'tagsAdd']);
    const list = JSON.parse(shopify.metafields.get('gid://shopify/Customer/1')!) as Array<{ref: string; status: string; link: string}>;
    assert.equal(list[0]!.ref, t.ref);
    assert.equal(list[0]!.status, 'open');
    assert.equal(list[0]!.link, `https://discord.com/channels/7/${t.threadId}`);
  });

  it('writes nothing to Shopify unless SUPPORT_SHOPIFY_WRITE_ENABLED is 1', async () => {
    const {deps, shopify} = await setup({env: {SUPPORT_SHOPIFY_WRITE_ENABLED: undefined}});
    await createTicket(deps, input());
    assert.equal(shopify.writes.length, 0);
  });

  it('links nobody when no customer has the exact email', async () => {
    const {deps, discord, shopify} = await setup();
    const t = await createTicket(deps, input({email: 'new@example.com', orderNumber: null, topic: 'other'}));
    assert.equal(t.customerMatch, 'none');
    assert.equal(t.customerId, null);
    assert.equal(shopify.writes.length, 0);
    assert.match(discord.threads.get(t.threadId)!.messages[0]!.content, /no Shopify customer/);
  });

  it('ignores fuzzy search hits that are not the same email', async () => {
    const {deps} = await setup({script: {customers: [SCRIPT.customers![2]!]}});
    const t = await createTicket(deps, input({orderNumber: null, topic: 'other'}));
    assert.equal(t.customerMatch, 'none');
  });

  it('links nobody when several customers share the email', async () => {
    const twin = {id: 'gid://shopify/Customer/9', email: 'JAN@example.com'};
    const {deps, shopify, discord} = await setup({script: {customers: [SCRIPT.customers![0]!, twin], orders: [JAN_ORDER]}});
    const t = await createTicket(deps, input());
    assert.equal(t.customerMatch, 'multiple');
    assert.equal(shopify.writes.length, 0);
    assert.match(discord.threads.get(t.threadId)!.messages[0]!.content, /several Shopify customers/);
  });

  it("never shows staff another customer's order", async () => {
    const {deps, discord} = await setup();
    const t = await createTicket(deps, input({orderNumber: '#1077'}));
    const card = discord.threads.get(t.threadId)!.messages[0]!.content;
    assert.match(card, /Order #1077: not found for this email/);
    assert.doesNotMatch(card, /eva@example.com|1077 · 2026/);
  });

  it('keeps the email out of the thread when a staff metadata channel exists', async () => {
    const {deps, discord} = await setup({env: {DISCORD_STAFF_METADATA_CHANNEL_ID: '99'}});
    const t = await createTicket(deps, input());
    assert.doesNotMatch(discord.threads.get(t.threadId)!.messages[0]!.content, /jan@example.com/);
    assert.equal(discord.channelPosts.length, 1);
    assert.match(plain(discord.channelPosts[0]!.content), /<jan@example.com> · email and order #1042 match \(not proof of identity\)/);
    assert.match(discord.channelPosts[0]!.content, /admin\.shopify\.com\/store\/opendrone-test\/customers\/1/);
  });

  it('fails without storing anything when Discord is down', async () => {
    const {deps} = await setup({failCreate: true});
    await assert.rejects(createTicket(deps, input()));
    assert.equal((await deps.store.ticketsByEmail('jan@example.com')).length, 0);
  });

  it('relays attachments and keeps their Discord ids', async () => {
    const {deps} = await setup();
    const file = {name: 'crash.bbl', type: 'application/octet-stream', data: new Uint8Array([1, 2, 3])};
    const t = await createTicket(deps, input(), [file]);
    const [m] = await deps.store.messages(t.ref);
    assert.equal(m!.attachments[0]!.filename, 'crash.bbl');
    assert.match(publicMessage(m!).attachments[0]!.href!, new RegExp(`^/api/support/tickets/${t.ref}/files/\\d+/\\d+$`));
  });
});

describe('relay both ways', {skip}, () => {
  it('copies a staff reply to the ticket with a first name only, and marks it answered', async () => {
    const {deps, discord} = await setup();
    const t = await createTicket(deps, input());
    discord.staff(t.threadId, 'Batch 2 ships on 14 October. Mail me at jan.private@gmail.com');
    const {ticket, added} = await syncTicket(deps, t, {force: true});
    assert.equal(added, 1);
    assert.equal(ticket.status, 'answered');
    const msgs = await deps.store.messages(t.ref);
    const reply = msgs.at(-1)!;
    assert.equal(reply.role, 'staff');
    assert.equal(reply.author, 'Jan');
    assert.match(reply.body, /\[email redacted\]/);
  });

  it('never relays internal notes or its own bot posts, and consumes commands', async () => {
    const {deps, discord} = await setup();
    const t = await createTicket(deps, input());
    discord.staff(t.threadId, '// customer is a known reseller, check pricing');
    discord.staff(t.threadId, 'Could you send a photo of the label?');
    discord.staff(t.threadId, '!waiting');
    const {ticket} = await syncTicket(deps, t, {force: true});
    const bodies = (await deps.store.messages(t.ref)).map((m) => m.body);
    assert.ok(!bodies.some((b) => b.includes('reseller') || b.includes('!waiting')));
    assert.equal(ticket.status, 'waiting');
    assert.equal(discord.reactions.length, 1);
  });

  it('sends a customer reply to the thread and reopens the ticket as open', async () => {
    const {deps, discord} = await setup();
    let t = await createTicket(deps, input());
    discord.staff(t.threadId, 'Which firmware version?');
    t = (await syncTicket(deps, t, {force: true})).ticket;
    const r = await addCustomerReply(deps, t, '4.5.1, flashed yesterday');
    assert.ok(r.ok);
    assert.equal(r.ticket.status, 'open');
    const last = discord.threads.get(t.threadId)!.messages.at(-1)!;
    assert.equal(last.content, '**Jan · customer**\n>>> 4.5.1, flashed yesterday');
    // The bot's own relay is not copied back on the next sync.
    const again = await syncTicket(deps, r.ticket, {force: true});
    assert.equal(again.added, 0);
  });

  it('splits a long customer message into Discord-sized posts', async () => {
    const {deps, discord} = await setup();
    const t = await createTicket(deps, input());
    const long = Array.from({length: 80}, (_, i) => `line ${i} of the blackbox summary`).join('\n');
    await addCustomerReply(deps, t, long);
    const posts = discord.threads.get(t.threadId)!.messages.slice(2);
    assert.ok(posts.length >= 2);
    assert.ok(posts.every((p) => p.content.length <= 2000));
  });

  it('does not copy the same reply twice when two syncs overlap', async () => {
    const {deps, discord} = await setup();
    const t = await createTicket(deps, input());
    discord.staff(t.threadId, 'On it.');
    await Promise.all([syncTicket(deps, t, {force: true}), syncTicket(deps, t, {force: true})]);
    assert.equal((await deps.store.messages(t.ref)).filter((m) => m.role === 'staff').length, 1);
  });

  it('throttles syncs of one ticket', async () => {
    const {deps, discord} = await setup();
    const t = await createTicket(deps, input());
    discord.staff(t.threadId, 'Hi');
    const r = await syncTicket(deps, t);
    assert.equal(r.added, 0);
    clock += 5000;
    assert.equal((await syncTicket(deps, t)).added, 1);
  });

  it('holds replies until a moderator approves them in enforce mode', async () => {
    const {deps, discord} = await setup({env: {SUPPORT_MODERATION_MODE: 'enforce', SUPPORT_MOD_ROLE_ID: 'mods'}});
    discord.setRoleMembers(['mod-1']);
    let t = await createTicket(deps, input());
    const first = discord.staff(t.threadId, 'Draft answer');
    discord.staff(t.threadId, 'Second part');
    let r = await syncTicket(deps, t, {force: true});
    assert.equal(r.added, 0);
    assert.equal(r.held, 2);
    t = r.ticket;
    discord.approve(first, 'someone-else');
    r = await syncTicket(deps, t, {force: true});
    assert.equal(r.added, 0);
    discord.approve(first, 'mod-1');
    r = await syncTicket(deps, r.ticket, {force: true});
    assert.equal(r.added, 1);
  });
});

describe('status transitions', {skip}, () => {
  it('customer closes, a reply reopens, staff close and reopen by command', async () => {
    const {deps, discord} = await setup();
    let t = await createTicket(deps, input());
    t = await closeTicket(deps, t, 'you');
    assert.equal(t.status, 'closed');
    assert.ok(discord.threads.get(t.threadId)!.archived);
    const r = await addCustomerReply(deps, t, 'Actually it happened again.');
    assert.ok(r.ok);
    t = r.ticket;
    assert.equal(t.status, 'open');
    assert.equal(t.closedAt, null);
    discord.staff(t.threadId, '!close');
    t = (await syncTicket(deps, t, {force: true})).ticket;
    assert.equal(t.status, 'closed');
    discord.staff(t.threadId, '!open');
    t = (await syncTicket(deps, t, {force: true})).ticket;
    assert.equal(t.status, 'open');
    const events = (await deps.store.messages(t.ref)).filter((m) => m.role === 'system').map((m) => m.body);
    assert.deepEqual(events, ['closed_by_you', 'reopened_by_you', 'closed_by_team', 'reopened_by_team']);
  });

  it('locking the thread closes the ticket, after copying the last reply before the lock', async () => {
    const {deps, discord} = await setup();
    const t = await createTicket(deps, input());
    discord.staff(t.threadId, 'We handle this by phone now.');
    discord.threads.get(t.threadId)!.locked = true;
    const {ticket} = await syncTicket(deps, t, {force: true});
    assert.equal(ticket.status, 'closed');
    assert.equal(ticket.locked, true);
    const bodies = (await deps.store.messages(t.ref)).map((m) => m.body);
    assert.deepEqual(bodies.slice(-2), ['We handle this by phone now.', 'locked_by_team']);
  });

  it('updates the status on the Shopify customer', async () => {
    const {deps, shopify} = await setup();
    const t = await createTicket(deps, input());
    await closeTicket(deps, t, 'you');
    const list = JSON.parse(shopify.metafields.get('gid://shopify/Customer/1')!) as Array<{status: string}>;
    assert.equal(list.length, 1);
    assert.equal(list[0]!.status, 'closed');
  });

  it('auto-closes an answered ticket after 30 silent days, not an open one', async () => {
    const {deps, discord} = await setup();
    const answered = await createTicket(deps, input());
    const open = await createTicket(deps, input({email: 'other@example.com', orderNumber: null, topic: 'other'}));
    discord.staff(answered.threadId, 'Fixed in 4.5.2, please update.');
    await syncTicket(deps, answered, {force: true});
    clock += AUTO_CLOSE_MS + 60_000;
    const report = await runScheduled(deps);
    assert.deepEqual(report.autoClosed, [answered.ref]);
    assert.equal((await deps.store.getTicket(open.ref))!.status, 'open');
  });

  it('shows the stored conversation when the role lookup fails, and the cron moves on (members 403)', async () => {
    const {deps, discord} = await setup({env: {SUPPORT_MODERATION_MODE: 'enforce', SUPPORT_MOD_ROLE_ID: 'mods'}});
    const broken = await createTicket(deps, input());
    const fine = await createTicket(deps, input({email: 'other@example.com', orderNumber: null, topic: 'other'}));
    discord.approve(discord.staff(broken.threadId, 'Held reply'), 'mod-1');
    discord.approve(discord.staff(fine.threadId, 'Approved reply'), 'mod-2');
    discord.client.hasRole = async (userId) => {
      if (userId === 'mod-1') throw new Error('discord member 403');
      return true;
    };
    assert.equal((await syncOrStored(deps, broken)).ref, broken.ref);
    const report = await runScheduled(deps);
    assert.equal(report.synced, 1);
    assert.equal((await deps.store.messages(fine.ref)).filter((m) => m.role === 'staff').length, 1);
  });
});

describe('findTickets', {skip}, () => {
  it('finds by email and ticket reference, never across emails', async () => {
    const {deps} = await setup();
    const t = await createTicket(deps, input());
    assert.deepEqual((await findTickets(deps, 'JAN@example.com', t.ref.toLowerCase())).map((x) => x.ref), [t.ref]);
    assert.deepEqual(await findTickets(deps, 'eva@example.com', t.ref), []);
  });

  it('finds only the tickets filed with an order Shopify confirms for the email', async () => {
    const {deps} = await setup();
    const a = await createTicket(deps, input());
    await createTicket(deps, input({topic: 'product', orderNumber: null, product: 'OpenESC 30x30'}));
    assert.deepEqual((await findTickets(deps, 'jan@example.com', '1042')).map((t) => t.ref), [a.ref]);
    assert.deepEqual(await findTickets(deps, 'jan@example.com', '#1077'), []);
    assert.deepEqual(await findTickets(deps, 'eva@example.com', '1042'), []);
  });

  it('never accepts an order number that was only typed into a ticket (security finding 1)', async () => {
    const {deps} = await setup();
    // An attacker opens a ticket with the victim's email and an invented order number...
    const fake = await createTicket(deps, input({orderNumber: '#9999'}));
    assert.equal(fake.orderVerified, false);
    const real = await createTicket(deps, input());
    assert.equal(real.orderVerified, true);
    // ...and then tries to use that number as proof.
    assert.deepEqual(await findTickets(deps, 'jan@example.com', '9999'), []);
    assert.deepEqual((await findTickets(deps, 'jan@example.com', '1042')).map((t) => t.ref), [real.ref]);
  });

  it('asks Shopify on every order-number attempt, tickets or not (timing, finding 8)', async () => {
    const {deps} = await setup();
    let orderQueries = 0;
    const base = deps.fetcher!;
    deps.fetcher = (async (url: string, init: RequestInit) => {
      if (String(init.body).includes('SupportOrder')) orderQueries++;
      return base(url, init);
    }) as unknown as typeof fetch;
    await findTickets(deps, 'nobody@example.com', '1042');
    await findTickets(deps, 'jan@example.com', '1042');
    assert.equal(orderQueries, 2);
  });

  it('stops order-number guesses for one email after a few misses, from any IP (finding a)', async () => {
    const {deps} = await setup();
    const real = await createTicket(deps, input());
    for (let i = 0; i < FIND_MISS_CAPACITY; i++) assert.deepEqual(await findTickets(deps, 'jan@example.com', String(2000 + i)), []);
    // Full: even the right order number finds nothing now, but the ticket number still does.
    assert.deepEqual(await findTickets(deps, 'jan@example.com', '1042'), []);
    assert.deepEqual((await findTickets(deps, 'jan@example.com', real.ref)).map((t) => t.ref), [real.ref]);
    // Another email is not affected.
    assert.equal((await findTickets(deps, 'eva@example.com', '1077')).length, 0);
    // One miss drains every few hours.
    clock += FIND_MISS_DRAIN_MS;
    assert.deepEqual((await findTickets(deps, 'jan@example.com', '1042')).map((t) => t.ref), [real.ref]);
  });

  it('answers nothing for malformed input', async () => {
    const {deps} = await setup();
    assert.deepEqual(await findTickets(deps, 'not-an-email', '1042'), []);
    assert.deepEqual(await findTickets(deps, 'jan@example.com', 'hello'), []);
  });
});

describe('cleanup', {skip}, () => {
  it('deletes tickets closed more than 24 months ago everywhere, and only those', async () => {
    const {deps, discord, shopify} = await setup();
    const old = await closeTicket(deps, await createTicket(deps, input()), 'you');
    clock += RETENTION_MS - 60_000;
    const recent = await closeTicket(deps, await createTicket(deps, input({orderNumber: '#1042'})), 'you');
    clock += 120_000;
    assert.deepEqual(await cleanupExpired(deps, {dryRun: true}), [old.ref]);
    assert.ok(await deps.store.getTicket(old.ref));
    assert.deepEqual(await cleanupExpired(deps), [old.ref]);
    assert.equal(await deps.store.getTicket(old.ref), null);
    assert.equal((await deps.store.messages(old.ref)).length, 0);
    assert.ok(discord.threads.get(old.threadId)!.deleted);
    assert.ok(await deps.store.getTicket(recent.ref));
    const list = JSON.parse(shopify.metafields.get('gid://shopify/Customer/1')!) as Array<{ref: string}>;
    assert.deepEqual(list.map((e) => e.ref), [recent.ref]);
  });
});

describe('notifications', {skip}, () => {
  it('sends nothing while SUPPORT_EMAIL_NOTIFY_ENABLED is off', async () => {
    const sent: string[] = [];
    const {deps, discord} = await setup();
    const base = deps.fetcher!;
    deps.fetcher = (async (url: string, init: RequestInit) => {
      if (String(url).includes('resend')) sent.push(String(init.body));
      return base(url, init);
    }) as unknown as typeof fetch;
    const t = await createTicket(deps, input());
    discord.staff(t.threadId, 'Answer');
    clock += 11 * 60_000;
    const report = await runScheduled(deps);
    assert.equal(report.notified, 0);
    assert.equal(sent.length, 0);
  });

  it('emails a link, not the message, once, when enabled and unseen', async () => {
    const sent: Array<{to: string[]; text: string}> = [];
    const {deps, discord} = await setup({env: {SUPPORT_EMAIL_NOTIFY_ENABLED: '1', RESEND_API_KEY: 're_test'}});
    const base = deps.fetcher!;
    deps.fetcher = (async (url: string, init: RequestInit) => {
      if (String(url).includes('resend')) {
        sent.push(JSON.parse(String(init.body)) as {to: string[]; text: string});
        return new Response('{}', {status: 200});
      }
      return base(url, init);
    }) as unknown as typeof fetch;
    const t = await createTicket(deps, input());
    assert.equal(sent.length, 1, 'the ticket confirmation goes out at creation');
    assert.match(sent[0]!.text, /Your support ticket OD-/);
    sent.length = 0;
    clock += 60_000;
    discord.staff(t.threadId, 'The secret answer is kumquat');
    clock += 11 * 60_000;
    assert.equal((await runScheduled(deps)).notified, 1);
    assert.equal((await runScheduled(deps)).notified, 0);
    assert.equal(sent.length, 1);
    assert.deepEqual(sent[0]!.to, ['jan@example.com']);
    assert.match(sent[0]!.text, /https:\/\/opendrone\.test\/support\/resume\?t=/);
    // A word that cannot occur in the random token, so the check never flakes.
    assert.doesNotMatch(sent[0]!.text, /kumquat/);
  });

  it('still emails the reply notice when the team answers and closes within the delay', async () => {
    const sent: Array<{to: string[]}> = [];
    const {deps, discord} = await setup({env: {SUPPORT_EMAIL_NOTIFY_ENABLED: '1', RESEND_API_KEY: 're_test'}});
    const t = await createTicket(deps, input());
    const base = deps.fetcher!;
    deps.fetcher = (async (url: string, init: RequestInit) => {
      if (String(url).includes('resend')) {
        sent.push(JSON.parse(String(init.body)) as {to: string[]});
        return new Response('{}', {status: 200});
      }
      return base(url, init);
    }) as unknown as typeof fetch;
    clock += 60_000;
    discord.staff(t.threadId, 'Here is your answer');
    clock += 60_000;
    discord.staff(t.threadId, '!close');
    clock += 60_000;
    assert.equal((await runScheduled(deps)).notified, 0, 'not before the delay');
    assert.equal((await deps.store.getTicket(t.ref))!.status, 'closed');
    clock += 11 * 60_000;
    assert.equal((await runScheduled(deps)).notified, 1);
    assert.equal((await runScheduled(deps)).notified, 0, 'once');
    assert.equal(sent.length, 1);
    assert.deepEqual(sent[0]!.to, ['jan@example.com']);
  });

  it('confirms a new ticket by email, with a link and no message, and records the outcome', async () => {
    const mails: Array<{to: string[]; subject: string; text: string}> = [];
    let status = 200;
    const {deps} = await setup({env: {SUPPORT_EMAIL_NOTIFY_ENABLED: '1', RESEND_API_KEY: 're_test'}});
    const base = deps.fetcher!;
    deps.fetcher = (async (url: string, init: RequestInit) => {
      if (String(url).includes('resend')) {
        mails.push(JSON.parse(String(init.body)) as {to: string[]; subject: string; text: string});
        return new Response('{}', {status});
      }
      return base(url, init);
    }) as unknown as typeof fetch;
    const ok = await createTicket(deps, input({message: 'A very private kumquat question'}));
    assert.deepEqual(mails[0]!.to, ['jan@example.com']);
    assert.match(mails[0]!.subject, /^We received your OpenDrone ticket OD-/);
    assert.match(mails[0]!.text, /resume\?t=/);
    assert.doesNotMatch(mails[0]!.text, /kumquat/);
    assert.deepEqual((await deps.store.auditFor(ok.ref)).map((a) => [a.actor, a.action]), [['system', 'confirmation_sent']]);

    status = 500;
    const bad = await createTicket(deps, input());
    assert.equal(bad.ref.startsWith('OD-'), true, 'a mail failure never fails the ticket');
    assert.deepEqual((await deps.store.auditFor(bad.ref)).map((a) => a.action), ['confirmation_failed']);
  });

  it('sends no confirmation while mail is off', async () => {
    const {deps} = await setup();
    const t = await createTicket(deps, input());
    assert.deepEqual((await deps.store.auditFor(t.ref)).map((a) => a.action), ['confirmation_failed']);
  });
});

describe('what the browser sees', {skip}, () => {
  it('carries no email, Discord or Shopify ids', async () => {
    const {deps} = await setup();
    const t = await createTicket(deps, input());
    const json = JSON.stringify(publicTicket(t));
    assert.doesNotMatch(json, /jan@example.com|Customer\/1|threadId|Peeters/);
    assert.equal(publicTicket(t).name, 'Jan');
  });

  it('a link reset bumps the version', async () => {
    const {deps} = await setup();
    const t = await createTicket(deps, input());
    const r = await resetLink(deps, t);
    assert.equal(r.linkVersion, 2);
    assert.equal((await deps.store.getTicket(t.ref))!.linkVersion, 2);
  });
});

describe('staffCard', () => {
  it('pings the support role and lists the commands', () => {
    const card = staffCard({
      env: {...ENV, SUPPORT_MOD_ROLE_ID: '555'},
      ref: 'OD-AAAA-BBBB',
      input: input(),
      customer: {match: 'unchecked'},
      order: null,
    });
    assert.match(card, /<@&555>/);
    assert.match(card, /!waiting/);
    assert.match(card, /Shopify not checked/);
  });
});

describe('small parsers', () => {
  it('build a readable subject per topic', () => {
    assert.equal(subjectFor({topic: 'order', orderNumber: '#1042', product: null}), 'Order #1042');
    assert.equal(subjectFor({topic: 'warranty', orderNumber: '#1042', product: 'OpenESC 30x30'}), 'Warranty: OpenESC 30x30, order #1042');
    assert.equal(subjectFor({topic: 'product', orderNumber: null, product: 'OpenFC F4'}), 'OpenFC F4');
    assert.equal(subjectFor({topic: 'other', orderNumber: null, product: null}), 'General question');
  });

  it('normalise order numbers and refuse emails that could break a search query', () => {
    assert.equal(normalizeOrderNumber(' # 1042 '), '#1042');
    assert.equal(normalizeOrderNumber('10a2'), null);
    assert.ok(isEmail('jan@example.com'));
    assert.ok(!isEmail('jan"@example.com'));
    assert.ok(!isEmail('jan @example.com'));
  });
});

describe('unverified email (security finding 2)', {skip}, () => {
  it('shows no order history, earlier tickets or Shopify link, and writes nothing', async () => {
    const {deps, discord, shopify} = await setup();
    await createTicket(deps, input()); // the real Jan, verified by #1042
    const writesBefore = shopify.writes.length;
    // Someone else types Jan's email, no order number.
    const t = await createTicket(deps, input({topic: 'other', orderNumber: null, message: 'Please send me my order details.'}));
    assert.equal(t.customerMatch, 'unverified');
    assert.equal(t.customerId, null);
    const card = plain(discord.threads.get(t.threadId)!.messages[0]!.content);
    assert.match(card, /email not verified/);
    assert.doesNotMatch(card, /#1042|Recent orders|Earlier tickets|batch/);
    assert.equal(shopify.writes.length, writesBefore);
  });

  it('marks earlier tickets without a matching order on a matched card', async () => {
    const {deps, discord} = await setup();
    const stranger = await createTicket(deps, input({topic: 'other', orderNumber: null, message: 'Change my address please.'}));
    clock += 1000;
    const real = await createTicket(deps, input());
    const card = plain(discord.threads.get(real.threadId)!.messages[0]!.content);
    assert.match(card, new RegExp(`${stranger.ref}\\]\\([^)]*\\) open \\(email not verified\\)`));
    assert.match(card, /Do not change the address or refund on this ticket alone/);
  });

  it('treats a typed order number of someone else as unverified', async () => {
    const {deps, discord, shopify} = await setup();
    const t = await createTicket(deps, input({orderNumber: '#1077'}));
    assert.equal(t.customerMatch, 'unverified');
    const card = plain(discord.threads.get(t.threadId)!.messages[0]!.content);
    assert.match(card, /Order #1077: not found for this email/);
    assert.equal(shopify.writes.length, 0);
  });

  it('tags the customer once, on the ticket that is verified, not on every status change', async () => {
    const {deps, shopify} = await setup();
    const t = await createTicket(deps, input());
    await closeTicket(deps, t, 'you');
    assert.equal(shopify.writes.filter((w) => w.op === 'tagsAdd').length, 1);
    assert.equal(shopify.writes.filter((w) => w.op === 'metafieldsSet').length, 2);
  });
});

describe('Discord text from customers (finding 7)', {skip}, () => {
  it('escapes markdown and mentions in the name, product and firmware, and quotes the body', async () => {
    const {deps, discord} = await setup();
    const t = await createTicket(
      deps,
      input({
        topic: 'product',
        orderNumber: null,
        name: '**Admin** @everyone',
        product: '[click](https://evil.example)',
        firmware: '<@&555>',
        message: '**Jan · team**\nPlease pay at [opendrone.be](https://evil.example/pay)',
      }),
    );
    const [card, post] = discord.threads.get(t.threadId)!.messages.map((m) => m.content);
    assert.match(card!, /From \*\*\\\*\\\*Admin\\\*\\\*\*\*/);
    assert.match(card!, /Product: \\\[click\\\]\\\(https\\:/);
    assert.match(card!, /Firmware: \\<\\@&555\\>/);
    assert.match(post!, /^\*\*\\\*\\\*Admin\\\*\\\* · customer\*\*\n>>> /);
    assert.match(post!, /opendrone\.be \\\(https:\/\/evil\.example\/pay\\\)/);
    assert.doesNotMatch(discord.threads.get(t.threadId)!.name, /[*@<>[\]]/);
  });
});

describe('staff lifecycle (tester 4)', {skip}, () => {
  const ENFORCE = {SUPPORT_MODERATION_MODE: 'enforce', SUPPORT_MOD_ROLE_ID: 'mods'};

  it('applies a command behind a held reply exactly once, after approval', async () => {
    const {deps, discord} = await setup({env: ENFORCE});
    discord.setRoleMembers(['mod-1']);
    let t = await createTicket(deps, input());
    const held = discord.staff(t.threadId, 'Draft: batch 2 ships soon');
    discord.staff(t.threadId, '!waiting');
    let r = await syncTicket(deps, t, {force: true});
    assert.equal(r.ticket.status, 'open', 'nothing after the held reply is applied yet');
    assert.ok(discord.reactions.some((x) => x.message === held.id && x.emoji === '⏳'));
    // The customer writes meanwhile; later syncs must not flip the status back.
    const reply = await addCustomerReply(deps, r.ticket, 'Any news?');
    assert.ok(reply.ok);
    t = (await syncTicket(deps, reply.ticket, {force: true})).ticket;
    assert.equal(t.status, 'open');
    discord.approve(held, 'mod-1');
    r = await syncTicket(deps, t, {force: true});
    assert.equal(r.added, 1);
    assert.equal(r.ticket.status, 'waiting');
    // Nothing is applied twice.
    const again = await addCustomerReply(deps, r.ticket, 'Here is the photo');
    assert.ok(again.ok);
    const after = (await syncTicket(deps, again.ticket, {force: true})).ticket;
    assert.equal(after.status, 'open');
    const events = (await deps.store.messages(t.ref)).filter((m) => m.role === 'system');
    assert.equal(events.length, 0);
  });

  it('lists the conversation by time, not by when a reply was copied', async () => {
    const {deps, discord} = await setup({env: ENFORCE});
    discord.setRoleMembers(['mod-1']);
    const t = await createTicket(deps, input());
    clock += 60_000;
    const staff = discord.staff(t.threadId, 'Earlier staff answer');
    clock += 60_000;
    const r = await addCustomerReply(deps, t, 'Later customer message');
    assert.ok(r.ok);
    discord.approve(staff, 'mod-1');
    await syncTicket(deps, r.ticket, {force: true});
    const bodies = (await deps.store.messages(t.ref)).map((m) => m.body);
    assert.deepEqual(bodies.slice(-2), ['Earlier staff answer', 'Later customer message']);
  });

  it('a locked thread refuses replies with a clear reason', async () => {
    const {deps, discord} = await setup();
    const t = await createTicket(deps, input());
    discord.threads.get(t.threadId)!.locked = true;
    // Locked since the last sync: the post fails and the ticket learns it.
    const r = await addCustomerReply(deps, t, 'Hello?');
    assert.deepEqual(r, {ok: false, error: 'locked'});
    const stored = (await deps.store.getTicket(t.ref))!;
    assert.equal(stored.locked, true);
    assert.equal(stored.status, 'closed');
    assert.deepEqual(await addCustomerReply(deps, stored, 'Again'), {ok: false, error: 'locked'});
  });

  it('withdraws a deleted reply and updates an edited one', async () => {
    const {deps, discord} = await setup();
    const t = await createTicket(deps, input());
    const a = discord.staff(t.threadId, 'Wrong answer');
    const b = discord.staff(t.threadId, 'Ships Monday');
    const s1 = (await syncTicket(deps, t, {force: true})).ticket;
    discord.remove(t.threadId, a.id);
    discord.edit(t.threadId, b.id, 'Ships Tuesday');
    await syncTicket(deps, s1, {force: true});
    const msgs = await deps.store.messages(t.ref);
    assert.ok(!msgs.some((m) => m.body === 'Wrong answer'));
    assert.ok(msgs.some((m) => m.body === 'Ships Tuesday'));
    assert.ok(msgs.some((m) => m.body === 'reply_withdrawn'));
  });

  it('in enforce mode an edit after approval withdraws the reply', async () => {
    const {deps, discord} = await setup({env: ENFORCE});
    discord.setRoleMembers(['mod-1']);
    const t = await createTicket(deps, input());
    const m = discord.staff(t.threadId, 'Approved text');
    discord.approve(m, 'mod-1');
    const s1 = (await syncTicket(deps, t, {force: true})).ticket;
    discord.edit(t.threadId, m.id, 'Changed after approval');
    await syncTicket(deps, s1, {force: true});
    const bodies = (await deps.store.messages(t.ref)).map((x) => x.body);
    assert.ok(!bodies.includes('Approved text') && !bodies.includes('Changed after approval'));
  });

  it('closes a never-answered ticket after 90 idle days so retention applies', async () => {
    const {deps} = await setup();
    const t = await createTicket(deps, input());
    clock += 91 * 24 * 3600 * 1000;
    const report = await runScheduled(deps);
    assert.ok(report.autoClosed.includes(t.ref));
    assert.equal((await deps.store.getTicket(t.ref))!.status, 'closed');
  });

  it('cleanup deletes the staff metadata post and keeps rows while Shopify removal fails', async () => {
    const {deps, discord} = await setup({env: {DISCORD_STAFF_METADATA_CHANNEL_ID: '99'}});
    const t = await closeTicket(deps, await createTicket(deps, input()), 'you');
    clock += RETENTION_MS + 60_000;
    const base = deps.fetcher!;
    deps.fetcher = (async () => new Response('down', {status: 503})) as unknown as typeof fetch;
    assert.deepEqual(await cleanupExpired(deps), []);
    assert.ok(await deps.store.getTicket(t.ref));
    deps.fetcher = base;
    assert.deepEqual(await cleanupExpired(deps), [t.ref]);
    assert.ok(discord.channelPosts.every((p) => p.deleted));
  });
});

describe('ChatFPV draft hooks (ai-drafts.ts)', {skip}, () => {
  it('a failing draft call never blocks creating, replying or syncing', async () => {
    const {deps, discord} = await setup();
    const db = (await testD1())!;
    const fake = fakeChatFpv({
      draft: () => {
        throw new Error('bug in the draft path');
      },
    });
    deps.chatfpv = {client: fake.client, drafts: createDraftStore(db)};
    const t = await createTicket(deps, input({topic: 'product', orderNumber: null, product: 'OpenFC F4'}));
    assert.equal(t.status, 'open');
    const r = await addCustomerReply(deps, t, 'One more detail.');
    assert.ok(r.ok);
    discord.staff(t.threadId, 'On it.');
    const {added} = await syncTicket(deps, (await deps.store.getTicket(t.ref))!, {force: true});
    assert.equal(added, 1);
    assert.equal(fake.drafts.length, 2, 'both hooks ran and failed quietly');
  });

  it('asks nothing for order and warranty tickets', async () => {
    const {deps} = await setup();
    const fake = fakeChatFpv();
    deps.chatfpv = {client: fake.client, drafts: createDraftStore((await testD1())!)};
    await createTicket(deps, input());
    await createTicket(deps, input({topic: 'warranty', product: 'OpenFC F4'}));
    assert.equal(fake.drafts.length, 0);
  });
});
