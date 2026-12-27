import assert from 'node:assert/strict';
import {beforeEach, describe, it} from 'node:test';
import {APPROVED_SUFFIX, _resetDraftCache, approvedText, createDraftStore, type DraftStore} from './ai-drafts.ts';
import type {DiscordMessage} from './discord.ts';
import {_resetModCache} from './moderation.ts';
import {supportDeps} from './server.ts';
import {createStore} from './store.ts';
import {fakeDiscord, fakeShopify, seedDraft, testD1} from './testing.ts';
import {
  addCustomerReply,
  closeTicket,
  createTicket as openTicket,
  runScheduled,
  syncTicket,
  type Deps,
  type NewTicketInput,
  type SupportEnv,
} from './tickets.ts';

const probe = await testD1();
const skip = probe ? false : 'node:sqlite unavailable';

const ENV: SupportEnv = {
  DISCORD_BOT_TOKEN: 'bot',
  DISCORD_SUPPORT_CHANNEL_ID: '42',
  DISCORD_GUILD_ID: '7',
  SUPPORT_MOD_ROLE_ID: '99',
  SUPPORT_MODERATION_MODE: 'off',
  SUPPORT_SESSION_SECRET: 'test-secret',
};

let clock = Date.parse('2026-09-01T09:00:00Z');

async function setup(opts: {env?: Partial<SupportEnv>} = {}) {
  const db = (await testD1())!;
  const discord = fakeDiscord({now: () => clock});
  const drafts = createDraftStore(db);
  const deps: Deps = {
    env: {...ENV, ...opts.env},
    store: createStore(db),
    discord: discord.client,
    fetcher: fakeShopify({}).fetcher,
    now: () => clock,
    origin: 'https://opendrone.test',
    drafts,
  };
  discord.setRoleMembers(['mod1']);
  let n = 0;
  /** A ticket with a draft the retired assistant posted in its thread. */
  const createTicket = async (over: Partial<NewTicketInput> = {}) => {
    const ticket = await openTicket(deps, input(over));
    const post = await deps.discord.post(ticket.threadId, '**AI draft, not sent to the customer.** Flash the latest firmware.');
    await seedDraft(db, `dr_${++n}`, ticket.ref, post, clock);
    return ticket;
  };
  return {deps, discord, drafts, db, createTicket};
}

function input(over: Partial<NewTicketInput> = {}): NewTicketInput {
  return {
    topic: 'product',
    name: 'Jan Peeters',
    email: 'jan@example.com',
    orderNumber: '#1042',
    product: 'OpenFC F4',
    firmware: 'Betaflight 4.5',
    message: 'Hi, Jan Peeters here (jan@example.com, +32 470 12 34 56), order #1042. My OpenFC F4 gyro drifts after flashing.',
    ...over,
  };
}

function messageOf(discord: ReturnType<typeof fakeDiscord>, threadId: string, id: string): DiscordMessage {
  return discord.threads.get(threadId)!.messages.find((m) => m.id === id)!;
}

async function onlyDraft(drafts: DraftStore, ref: string) {
  const pending = await drafts.pending(ref);
  assert.equal(pending.length, 1);
  return pending[0]!;
}

async function customerView(deps: Deps, ref: string) {
  return (await deps.store.messages(ref)).filter((m) => m.role === 'staff');
}

beforeEach(() => {
  clock = Date.parse('2026-09-01T09:00:00Z');
  _resetModCache();
  _resetDraftCache();
});

describe('approval', {skip}, () => {
  for (const mode of ['enforce', 'log', 'off']) {
    it(`needs a support-role reaction in ${mode} mode; another reaction relays nothing`, async () => {
      const {deps, discord, drafts, createTicket} = await setup({env: {SUPPORT_MODERATION_MODE: mode}});
      const ticket = await createTicket();
      const draft = await onlyDraft(drafts, ticket.ref);
      const post = messageOf(discord, ticket.threadId, draft.discordMessageId!);

      discord.approve(post, 'stranger');
      clock += 10_000;
      await syncTicket(deps, (await deps.store.getTicket(ticket.ref))!, {force: true});
      assert.equal((await customerView(deps, ticket.ref)).length, 0, 'a non-holder reaction relays nothing');
      assert.equal((await drafts.pending(ticket.ref)).length, 1);

      // What the thread shows is not what is sent: the stored body is.
      discord.edit(ticket.threadId, post.id, 'tampered text');
      discord.approve(post, 'mod1');
      clock += 10_000;
      const {ticket: after} = await syncTicket(deps, (await deps.store.getTicket(ticket.ref))!, {force: true});
      const sent = await customerView(deps, ticket.ref);
      assert.equal(sent.length, 1);
      assert.equal(sent[0]!.author, 'OpenDrone');
      assert.match(sent[0]!.body, /^Flash the latest firmware, then recalibrate the gyro \[1\]\./);
      assert.ok(sent[0]!.body.includes(APPROVED_SUFFIX));
      assert.match(sent[0]!.body, /\[1\] Flashing: https:\/\/docs\.opendrone\.be\/flash/);
      assert.ok(!sent[0]!.body.includes('tampered'));
      assert.equal(after.status, 'answered');

      const settled = (await drafts.get('dr_1'))!;
      assert.deepEqual([settled.status, settled.decidedBy], ['approved', 'mod1']);

      // Once only, whatever syncs follow.
      clock += 10_000;
      await syncTicket(deps, (await deps.store.getTicket(ticket.ref))!, {force: true});
      assert.equal((await customerView(deps, ticket.ref)).length, 1);
    });
  }

  it('a support-role reaction that replaced another reaction still approves', async () => {
    const {deps, discord, drafts, createTicket} = await setup({env: {SUPPORT_MODERATION_MODE: 'enforce'}});
    const ticket = await createTicket();
    const draft = await onlyDraft(drafts, ticket.ref);
    const post = messageOf(discord, ticket.threadId, draft.discordMessageId!);
    discord.approve(post, 'stranger');
    clock += 10_000;
    await syncTicket(deps, (await deps.store.getTicket(ticket.ref))!, {force: true});
    assert.equal((await customerView(deps, ticket.ref)).length, 0);
    // The stranger's reaction goes, a moderator's comes: the count stays 1.
    discord.approve(post, 'mod1');
    post.reactions.find((r) => r.emoji === '✅')!.count = 1;
    const realNow = Date.now;
    Date.now = () => realNow() + 10 * 60_000;
    try {
      clock += 10_000;
      await syncTicket(deps, (await deps.store.getTicket(ticket.ref))!, {force: true});
    } finally {
      Date.now = realNow;
    }
    assert.equal((await customerView(deps, ticket.ref)).length, 1);
  });

  for (const mode of ['enforce', 'log', 'off']) {
    it(`a bot-only approve reaction never sends the draft (${mode} mode)`, async () => {
      const {deps, discord, drafts, createTicket} = await setup({env: {SUPPORT_MODERATION_MODE: mode}});
      // The support bot and another bot both hold the support role.
      discord.setRoleMembers(['mod1', 'bot', 'otherbot']);
      const ticket = await createTicket();
      const draft = await onlyDraft(drafts, ticket.ref);
      const post = messageOf(discord, ticket.threadId, draft.discordMessageId!);

      discord.approve(post, 'bot', '✅', {self: true});
      clock += 10_000;
      await syncTicket(deps, (await deps.store.getTicket(ticket.ref))!, {force: true});
      assert.equal(discord.lookups.reactors, 0, "the bot's own reaction needs no lookup");
      assert.equal((await customerView(deps, ticket.ref)).length, 0);

      discord.approve(post, 'otherbot', '✅', {bot: true});
      clock += 10_000;
      await syncTicket(deps, (await deps.store.getTicket(ticket.ref))!, {force: true});
      assert.equal((await customerView(deps, ticket.ref)).length, 0, 'a bot holding the support role approves nothing');
      assert.equal((await drafts.pending(ticket.ref)).length, 1);
    });
  }

  it('never approves without SUPPORT_MOD_ROLE_ID', async () => {
    const {deps, discord, drafts, createTicket} = await setup({env: {SUPPORT_MOD_ROLE_ID: undefined, SUPPORT_MODERATION_MODE: 'off'}});
    const ticket = await createTicket();
    const draft = await onlyDraft(drafts, ticket.ref);
    discord.approve(messageOf(discord, ticket.threadId, draft.discordMessageId!), 'mod1');
    await syncTicket(deps, (await deps.store.getTicket(ticket.ref))!, {force: true});
    assert.equal((await customerView(deps, ticket.ref)).length, 0);
  });

  it('does not stall the moderation cursor on the draft post', async () => {
    const {deps, discord, createTicket} = await setup({env: {SUPPORT_MODERATION_MODE: 'enforce'}});
    const ticket = await createTicket();
    const reply = discord.staff(ticket.threadId, 'Try a lower gyro filter first.');
    discord.approve(reply, 'mod1');
    clock += 10_000;
    const {ticket: after} = await syncTicket(deps, (await deps.store.getTicket(ticket.ref))!, {force: true});
    assert.equal(after.cursor, reply.id);
    assert.deepEqual((await customerView(deps, ticket.ref)).map((m) => m.body), ['Try a lower gyro filter first.']);
  });

  it('rejects a draft whose post was deleted', async () => {
    const {deps, discord, drafts, createTicket} = await setup();
    const ticket = await createTicket();
    const draft = await onlyDraft(drafts, ticket.ref);
    discord.remove(ticket.threadId, draft.discordMessageId!);
    await syncTicket(deps, (await deps.store.getTicket(ticket.ref))!, {force: true});
    assert.equal((await drafts.get('dr_1'))!.status, 'rejected');
  });
});

describe('replaced and closed', {skip}, () => {
  it('a staff reply in the thread replaces the pending draft', async () => {
    const {deps, discord, drafts, createTicket} = await setup();
    const ticket = await createTicket();
    discord.staff(ticket.threadId, 'Hi Jan, for order #1042: reflash with 4.5.1.', {id: 'staff7', username: 'eva', globalName: 'Eva'});
    clock += 10_000;
    await syncTicket(deps, (await deps.store.getTicket(ticket.ref))!, {force: true});
    const settled = (await drafts.get('dr_1'))!;
    assert.deepEqual([settled.status, settled.decidedBy], ['replaced', 'staff7']);
    assert.deepEqual((await customerView(deps, ticket.ref)).map((m) => m.body), ['Hi Jan, for order #1042: reflash with 4.5.1.']);
  });

  it('a customer follow-up leaves the stored draft for the team', async () => {
    const {deps, drafts, createTicket} = await setup();
    const ticket = await createTicket();
    clock += 60_000;
    assert.ok((await addCustomerReply(deps, ticket, 'Still drifting after the recalibration.')).ok);
    assert.equal((await onlyDraft(drafts, ticket.ref)).draftId, 'dr_1');
  });

  it('closing the ticket rejects the pending draft: by command, and by the customer', async () => {
    const {deps, discord, drafts, createTicket} = await setup();
    const ticket = await createTicket();
    discord.staff(ticket.threadId, '!close', {id: 'staff7', username: 'eva', globalName: 'Eva'});
    clock += 10_000;
    await syncTicket(deps, (await deps.store.getTicket(ticket.ref))!, {force: true});
    assert.equal((await drafts.get('dr_1'))!.status, 'rejected');
    assert.equal((await drafts.get('dr_1'))!.decidedBy, 'staff7');

    const other = await createTicket();
    const closed = await closeTicket(deps, other, 'you');
    const draft = await onlyDraft(drafts, other.ref);
    // An approve reaction after the close sends nothing; the next sync rejects it.
    discord.approve(messageOf(discord, other.threadId, draft.discordMessageId!), 'mod1');
    clock += 10_000;
    await syncTicket(deps, closed, {force: true});
    assert.equal((await customerView(deps, other.ref)).length, 0);
    assert.equal((await drafts.get(draft.draftId))!.status, 'rejected');
  });
});

describe('stored drafts', {skip}, () => {
  it('list a source once when the draft carries its own Sources block', () => {
    const body = 'Recalibrate the gyro [1].\n\nSources:\n[1] Flashing: https://docs.opendrone.be/flash';
    const text = approvedText({body, citations: [{n: 1, title: 'Flashing', url: 'https://docs.opendrone.be/flash', source: 'x', kind: 'doc'}]});
    assert.equal(text.split('https://docs.opendrone.be/flash').length - 1, 1);
    assert.equal(text.split('Sources:').length - 1, 1);
  });

  it('are swept by the cron: rejected on a closed ticket, deleted with a deleted one', async () => {
    const {deps, drafts, db, createTicket} = await setup();
    const open = await createTicket();
    const closed = await createTicket();
    const gone = await createTicket();
    await deps.store.updateTicket(closed.ref, {status: 'closed', closedAt: clock});
    await deps.store.deleteTicket(gone.ref);
    await seedDraft(db, 'dr_crm', open.ref, null);
    clock += 10 * 60_000;
    await runScheduled(deps);
    assert.deepEqual((await drafts.pending(open.ref)).map((d) => d.draftId).sort(), ['dr_1', 'dr_crm']);
    assert.equal((await drafts.get('dr_2'))!.status, 'rejected');
    assert.equal(await drafts.get('dr_3'), null);
  });

  it('are wired without any setting, and a new ticket asks nobody for one', async () => {
    const db = (await testD1())!;
    const realFetch = globalThis.fetch;
    const seen: string[] = [];
    globalThis.fetch = (async (url: string) => {
      seen.push(String(url));
      return new Response('{}', {status: 200});
    }) as unknown as typeof fetch;
    try {
      const deps = supportDeps({...ENV, SUPPORT_DB: db}, 'https://opendrone.test');
      assert.ok(deps.drafts);
      const off: Deps = {...deps, discord: fakeDiscord({now: () => clock}).client, fetcher: fakeShopify({}).fetcher, now: () => clock};
      const ticket = await openTicket(off, input());
      await addCustomerReply(off, ticket, 'More detail.');
      assert.deepEqual(await deps.drafts!.pending(ticket.ref), []);
      assert.deepEqual(seen, []);
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});
