/**
 * Support tickets: the rules in one place. Routes parse requests and render;
 * this module creates tickets, relays both ways between the site and the
 * ticket's Discord thread, moves status, finds tickets, and runs the
 * scheduled sync, notification, auto-close and retention jobs.
 *
 * Status:
 *   open      waiting on the team (new ticket, or the customer wrote last)
 *   answered  the team replied
 *   waiting   the team needs something from the customer (`!waiting`)
 *   closed    solved: by the customer, by `!close`, by locking the thread
 *             (locked: no more replies), after 30 days without an answer to
 *             a reply, or after 90 days without any activity
 *
 * Staff work in the thread: every message is relayed to the customer after
 * the scrubber (and the moderation gate when enabled), except messages that
 * start with `//` (internal notes) and the commands `!waiting`, `!answered`,
 * `!close` and `!open`. Messages are processed in thread order, once: a
 * reply held by the moderation gate holds everything after it too.
 *
 * Identity: the email on a ticket is unverified. Only an order number that
 * Shopify confirms for that email links the ticket to the Shopify customer,
 * shows staff the order history and writes to Shopify, and only such an
 * order number (or the ticket's own reference) finds tickets again.
 */
import {
  DiscordError,
  chunkMessage,
  cleanText,
  compareSnowflakes,
  escapeDiscord,
  customerBody,
  threadName,
  threadUrl,
  type DiscordClient,
  type DiscordEnv,
  type DiscordMessage,
  type OutboundFile,
} from './discord.ts';
import {
  SYSTEM_DECIDER,
  draftDelivered,
  draftsRejected,
  draftsReplaced,
  requestDraft,
  reviewDrafts,
  sweepDrafts,
  type ChatFpvDeps,
} from './ai-drafts.ts';
import {appCommerceEnabled, appOrderMatch, type AppEnv} from '../commerce/app-api.ts';
import {invoicesLive} from '../commerce/customer-invoices.ts';
import {approveEmoji, decide, resolveMode, type ModerationEnv} from './moderation.ts';
import {sendReplyNotice, sendTicketReceived} from './notify.ts';
import {extractFirstName, scrubForDiscord, scrubForPublic} from './scrubber.ts';
import {
  customerAdminUrl,
  isEmail,
  lookupCustomer,
  normalizeOrderNumber,
  ownedOrder,
  appOrderSummary,
  recordOnCustomer,
  shopifyWritesEnabled,
  type CustomerContext,
  type OrderSummary,
  type ShopifyEnv,
} from './shopify.ts';
import type {StoredAttachment, SupportStore, Ticket, TicketMessage, TicketStatus, TicketTopic} from './store.ts';
import {newTicketRef, parseTicketRef, resumeUrl, signResumeToken} from './tokens.ts';
import {FIND_MISS_CAPACITY, FIND_MISS_DRAIN_MS, orderGuessAllowed, recordOrderMiss} from './limits.ts';
import {ALL_TOPICS, LIMITS, TOPIC_FIELDS, TOPICS, normalizeText} from './form.ts';
import {communityEnabled, crmEnabled, hasThread, type CrmFlagEnv} from './flags.ts';
import {deleteTicketFiles, fileLine, isR2Attachment, storeFiles} from './files.ts';
import {COMMUNITY_TOPICS, syncCommunity} from './community.ts';

export {ALL_TOPICS, LIMITS, TOPIC_FIELDS, TOPICS, normalizeText};

export type SupportEnv = DiscordEnv &
  CrmFlagEnv &
  ModerationEnv &
  ShopifyEnv &
  Partial<AppEnv> & {
    SUPPORT_SESSION_SECRET?: string;
    SESSION_SECRET?: string;
    SUPPORT_EMAIL_NOTIFY_ENABLED?: string;
    RESEND_API_KEY?: string;
    SUPPORT_FROM_EMAIL?: string;
    PUBLIC_COMPANY_TEL?: string;
  };

export type Deps = {
  env: SupportEnv;
  store: SupportStore;
  discord: DiscordClient;
  /** The R2 bucket for attachments while SUPPORT_CRM_API is on (SUPPORT_FILES). */
  files?: R2Bucket;
  /** Shopify and Resend calls; Discord has its own client. */
  fetcher?: typeof fetch;
  now?: () => number;
  /** Public origin, for links written to Discord, Shopify and email. */
  origin: string;
  /** Background work (waitUntil); awaited inline when absent. */
  defer?: (p: Promise<unknown>) => void;
  /** ChatFPV ticket drafts (ai-drafts.ts); wired only while CHATFPV_DRAFTS_ENABLED is "1". */
  chatfpv?: ChatFpvDeps;
};

const TOPIC_LABEL: Record<TicketTopic, string> = {
  order: 'Order or preorder',
  product: 'Product or technical',
  warranty: 'Warranty or return',
  withdrawal: 'Return within 14 days',
  other: 'Other',
};

const DAY = 24 * 60 * 60 * 1000;
export const RETENTION_MS = 730 * DAY;
export const AUTO_CLOSE_MS = 30 * DAY;
export const IDLE_CLOSE_MS = 90 * DAY;
const NOTIFY_DELAY_MS = 10 * 60 * 1000;
const SYNC_THROTTLE_MS = 4000;

// --------------------------------------------------------------------------
// Input
// --------------------------------------------------------------------------

export type NewTicketInput = {
  topic: TicketTopic;
  name: string;
  email: string;
  orderNumber: string | null;
  product: string | null;
  firmware: string | null;
  message: string;
  /** The form's "let the community help" box. Used only while the community route is on. */
  communityConsent?: boolean;
  /**
   * Opened from the signed-in account (order self-service): the email is the Shopify customer account's, verified at
   * sign-in, and the app confirmed the order is this customer's own or linked to it with a code.
   */
  account?: {orderConfirmed: boolean};
};

export type FieldError = 'required' | 'invalid' | 'too_short' | 'too_long' | 'filtered';

const str = (form: FormData, key: string, max: number) => String(form.get(key) ?? '').trim().slice(0, max);

export function parseNewTicket(
  form: FormData,
): {ok: true; input: NewTicketInput} | {ok: false; errors: Partial<Record<keyof NewTicketInput, FieldError>>} {
  const errors: Partial<Record<keyof NewTicketInput, FieldError>> = {};
  const topic = String(form.get('topic') ?? '') as TicketTopic;
  if (!TOPICS.includes(topic)) errors.topic = 'required';
  const fields = TOPIC_FIELDS[topic] ?? TOPIC_FIELDS.other;

  const name = cleanText(str(form, 'name', LIMITS.name));
  if (name.length < 1) errors.name = 'required';
  const email = str(form, 'email', 254).toLowerCase();
  if (!email) errors.email = 'required';
  else if (!isEmail(email)) errors.email = 'invalid';

  const rawOrder = str(form, 'order', 20);
  let orderNumber: string | null = null;
  if (fields.order) {
    orderNumber = normalizeOrderNumber(rawOrder);
    if (!rawOrder && fields.order === 'required') errors.orderNumber = 'required';
    else if (rawOrder && !orderNumber) errors.orderNumber = 'invalid';
  }
  let product: string | null = null;
  if (fields.product) {
    product = cleanText(str(form, 'product', LIMITS.product)) || null;
    if (!product && fields.product === 'required') errors.product = 'required';
  }
  const firmware = fields.firmware ? cleanText(str(form, 'firmware', LIMITS.firmware)) || null : null;

  const rawMessage = normalizeText(String(form.get('message') ?? ''));
  let message = '';
  if (rawMessage.length < LIMITS.minMessage) errors.message = rawMessage ? 'too_short' : 'required';
  else if (rawMessage.length > LIMITS.message) errors.message = 'too_long';
  else {
    const scrubbed = scrubForDiscord(rawMessage);
    if (scrubbed.blocked) errors.message = 'filtered';
    else message = scrubbed.content;
  }
  if (Object.keys(errors).length) return {ok: false, errors};
  const communityConsent = ['on', '1', 'true'].includes(String(form.get('community') ?? '').toLowerCase());
  return {ok: true, input: {topic, name, email, orderNumber, product, firmware, message, communityConsent}};
}

/** A short subject from the form, for lists and the page title. */
export function subjectFor(input: Pick<NewTicketInput, 'topic' | 'orderNumber' | 'product'>): string {
  const order = input.orderNumber ? `order ${input.orderNumber}` : null;
  const subject =
    input.topic === 'order'
      ? `Order ${input.orderNumber ?? ''}`.trim()
      : input.topic === 'warranty'
        ? `Warranty: ${[input.product, order].filter(Boolean).join(', ')}`
        : input.topic === 'product'
          ? [input.product, order].filter(Boolean).join(', ')
          : order
            ? `Question about ${order}`
            : 'General question';
  return (subject || TOPIC_LABEL[input.topic]).slice(0, 140);
}

export function firstName(name: string): string {
  return extractFirstName([name]).replace(/^Helper$/, 'Customer');
}

// --------------------------------------------------------------------------
// Discord text
// --------------------------------------------------------------------------

/** "batch:OD-FC-F4:2" reads as "batch 2 of OD-FC-F4". */
export function humanTag(tag: string): string {
  const m = tag.match(/^batch:(.+):(\d+)$/i);
  return m ? `batch ${m[2]} of ${m[1]}` : tag;
}

function orderLine(o: OrderSummary): string {
  const bits = [
    o.name,
    o.createdAt.slice(0, 10),
    o.financial ?? '',
    o.fulfillment ?? '',
    ...o.batchTags.map(humanTag),
    o.items.map((i) => `${i.quantity}x ${i.title}${i.sku ? ` (${i.sku})` : ''}`).join(', '),
  ].filter(Boolean);
  return escapeDiscord(bits.join(', ')).slice(0, 400);
}

function identityLine(customer: CustomerContext, verifiedBy: string | null, signedIn = false): string {
  if (signedIn) {
    const who = customer.match === 'matched' ? `Shopify customer, ${customer.ordersCount} order${customer.ordersCount === 1 ? '' : 's'}` : 'Shopify customer account';
    return `signed in, email verified by the customer account${verifiedBy ? `, order ${verifiedBy} confirmed for this account` : ''} (${who})`;
  }
  if (verifiedBy) {
    const who =
      customer.match === 'matched'
        ? `Shopify customer, ${customer.ordersCount} order${customer.ordersCount === 1 ? '' : 's'}`
        : customer.match === 'multiple'
          ? 'several Shopify customers share this email: not linked'
          : 'no Shopify customer account (guest order)';
    // Order numbers are sequential and printed on shipping labels: a match
    // is a strong hint, not proof that the writer owns the mailbox.
    return `email and order ${verifiedBy} match (not proof of identity), ${who}`;
  }
  if (customer.match === 'unverified') {
    return '**email not verified**: a Shopify customer uses this email, but no order of it was given. Ask for the order number before sharing any order details.';
  }
  if (customer.match === 'multiple') return 'email not verified: several Shopify customers share this email';
  if (customer.match === 'none') return 'email not verified: no Shopify customer with this email';
  return 'email not verified: Shopify not checked';
}

export function staffCard(opts: {
  env: SupportEnv;
  ref: string;
  input: NewTicketInput;
  customer: CustomerContext;
  order: OrderSummary | null;
  earlier?: Array<Pick<Ticket, 'ref' | 'status' | 'threadId' | 'orderVerified'>>;
}): string {
  const {env, ref, input, customer, order, earlier = []} = opts;
  const role = env.SUPPORT_MOD_ROLE_ID ? ` <@&${env.SUPPORT_MOD_ROLE_ID}>` : '';
  const lines = [
    `**${ref}**, ${TOPIC_LABEL[input.topic]}${role}`,
    `From **${escapeDiscord(firstName(input.name))}**, ${identityLine(customer, order ? order.name : null, Boolean(input.account))}`,
  ];
  if (!env.DISCORD_STAFF_METADATA_CHANNEL_ID) lines.push(`Email: ${escapeDiscord(input.email)}`);
  if (input.orderNumber) {
    lines.push(order ? `Order: ${orderLine(order)}` : `Order ${input.orderNumber}: not found for this email (typed by the customer, details withheld)`);
  }
  if (input.product) lines.push(`Product: ${escapeDiscord(input.product)}`);
  if (input.firmware) lines.push(`Firmware: ${escapeDiscord(input.firmware)}`);
  if (order && customer.match === 'matched') {
    const recent = customer.orders.filter((o) => o.name !== order.name).slice(0, 3);
    if (recent.length) lines.push('Recent orders:', ...recent.map((o) => `- ${orderLine(o)}`));
  }
  const others = earlier.filter((t) => t.ref !== ref).slice(0, 3);
  if (order && others.length) {
    // A ticket without a matching order could have been opened by anyone
    // typing this email: marked, so its words are not read as the customer's.
    lines.push(
      `Earlier tickets: ${others
        .map((t) => `[${t.ref}](<${threadUrl(env, t.threadId)}>) ${t.status}${t.orderVerified ? '' : ' (email not verified)'}`)
        .join(', ')}`,
    );
  }
  if (order) {
    lines.push('Do not change the address or refund on this ticket alone: wait for a reply from the email on the Shopify order.');
  }
  lines.push('', 'Reply in this thread to answer. `// note` stays internal. `!waiting` asks the customer, `!answered`, `!close` closes, `!open` reopens.');
  if (resolveMode(env) === 'enforce') {
    lines.push(`Replies reach the customer after a moderator reacts ${approveEmoji(env)}. ⏳ marks a held reply; later messages and commands wait behind it.`);
  }
  return lines.join('\n');
}

/**
 * A customer message as posted in the thread: an escaped name header, then
 * the text in a block quote with masked links shown as their real target,
 * so it can never pass for a staff message or hide a link.
 */
export function customerPost(name: string, text: string): string[] {
  const body = customerBody(text) || '(attachment)';
  return chunkMessage(body, 1800).map((chunk, i) => `${i === 0 ? `**${escapeDiscord(firstName(name))}, customer**\n` : ''}>>> ${chunk}`);
}

// --------------------------------------------------------------------------
// Create, reply, close
// --------------------------------------------------------------------------

function run(deps: Deps, job: () => Promise<unknown>): Promise<unknown> | void {
  const p = job().catch((err) => console.warn('[support] background job failed', err instanceof Error ? err.message : 'error'));
  if (deps.defer) deps.defer(p);
  else return p;
}

async function postCustomerText(deps: Deps, threadId: string, name: string, text: string, files: OutboundFile[]) {
  const posts = customerPost(name, text);
  let last = '';
  for (let i = 0; i < posts.length; i++) {
    last = await deps.discord.post(threadId, posts[i]!, i === posts.length - 1 ? files : []);
  }
  return last;
}

/** Attachment metadata as Discord stored it (ids are needed to fetch them later). */
async function attachmentsOf(deps: Deps, threadId: string, messageId: string, files: OutboundFile[]) {
  if (!files.length) return [];
  try {
    const m = await deps.discord.message(threadId, messageId);
    return m.attachments.map((a) => ({id: a.id, filename: a.filename, size: a.size}));
  } catch {
    return files.map((f, i) => ({id: `local-${i}`, filename: f.name, size: f.data.byteLength}));
  }
}

function shopifyEntry(deps: Deps, t: Pick<Ticket, 'ref' | 'topic' | 'status' | 'createdAt' | 'threadId'>) {
  return {
    ref: t.ref,
    topic: t.topic,
    status: t.status,
    opened: new Date(t.createdAt).toISOString().slice(0, 10),
    link: threadUrl(deps.env, t.threadId),
  };
}

function preview(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > 80 ? `${flat.slice(0, 79).trimEnd()}…` : flat;
}

/**
 * The order a ticket names when the email proves it. In app mode (COMMERCE_SOURCE=app) the app answers; otherwise Shopify.
 * Null when there is no such order for this email, or the source cannot answer.
 */
async function verifiedOrder(deps: Deps, orderNumber: string, email: string, fetcher: typeof fetch): Promise<OrderSummary | null> {
  if (!appCommerceEnabled(deps.env)) return ownedOrder(deps.env, orderNumber, email, null, fetcher);
  const name = normalizeOrderNumber(orderNumber);
  if (!name) return null;
  return (await appOrderMatch(deps.env as AppEnv, name, email, fetcher)) ? appOrderSummary(name) : null;
}

/** `ref`: a reference fixed by the caller (an idempotency key: a second ticket with it fails on insert). */
export async function createTicket(deps: Deps, input: NewTicketInput, files: OutboundFile[] = [], ref: string = newTicketRef()): Promise<Ticket> {
  const now = (deps.now ?? Date.now)();
  const fetcher = deps.fetcher ?? fetch;
  // The email is only a claim. An order Shopify confirms for it is the proof
  // that links the Shopify customer and shows staff the order history.
  // From the signed-in account the app already confirmed the order (an order linked with a code has another email, so
  // Shopify's email match would miss it): the order counts as verified, with what Shopify gives for it.
  const confirmed = input.account?.orderConfirmed ? normalizeOrderNumber(input.orderNumber ?? '') : null;
  const order = input.orderNumber
    ? ((await verifiedOrder(deps, input.orderNumber, input.email, fetcher)) ?? (confirmed ? appOrderSummary(confirmed) : null))
    : null;
  // App mode has no Shopify customer to link: the app's crm.customer holds the customer and its orders.
  const lookup: CustomerContext = appCommerceEnabled(deps.env) ? {match: 'unchecked'} : await lookupCustomer(deps.env, input.email, fetcher);
  // A signed-in customer's email is verified: never downgraded to "unverified".
  const customer: CustomerContext = lookup.match === 'matched' && !order && !input.account ? {match: 'unverified'} : lookup;
  const customerId = customer.match === 'matched' ? customer.customerId : null;
  const earlier = order ? await deps.store.ticketsByEmail(input.email, 4) : [];

  // With the CRM on, the team works the ticket in the internal app: no staff
  // thread, attachments in R2 (a Discord thread is kept only behind the flag).
  // Until the R2 bucket exists, a ticket with files keeps the Discord thread path (files in the thread) instead of failing.
  const crm = crmEnabled(deps.env) && (files.length === 0 || Boolean(deps.files));
  let threadId = '';
  let firstId: string | null = null;
  let attachments: StoredAttachment[];
  if (crm) {
    attachments = files.length ? await storeFiles(deps.files!, ref, files) : [];
  } else {
    threadId = await deps.discord.createThread({
      name: `${ref} ${input.topic} ${threadName(firstName(input.name))}`,
      card: staffCard({env: deps.env, ref, input, customer, order, earlier}),
    });
    firstId = await postCustomerText(deps, threadId, input.name, input.message, files);
    attachments = await attachmentsOf(deps, threadId, firstId, files);
  }

  const ticket: Ticket = {
    ref,
    topic: input.topic,
    subject: subjectFor(input),
    status: 'open',
    name: input.name,
    email: input.email,
    orderNumber: input.orderNumber,
    orderVerified: Boolean(order),
    locked: false,
    metaMessageId: null,
    preview: preview(input.message),
    product: input.product,
    threadId,
    cursor: firstId,
    customerId,
    customerMatch: customer.match,
    linkVersion: 1,
    createdAt: now,
    updatedAt: now,
    lastCustomerAt: now,
    lastStaffAt: null,
    customerSeenAt: now,
    notifiedAt: null,
    syncedAt: now,
    closedAt: null,
    assignee: null,
    priority: 'normal',
    route: 'team',
    tags: [],
    communityConsent: Boolean(input.communityConsent) && communityEnabled(deps.env) && COMMUNITY_TOPICS.has(input.topic),
    communityPostId: null,
    communityCursor: null,
    communitySyncedAt: null,
    lastCommunityAt: null,
  };
  await deps.store.insertTicket(ticket);
  await deps.store.addMessage({ref, discordId: firstId, role: 'customer', author: firstName(input.name), body: input.message, attachments, createdAt: now});

  const metaChannel = crm ? undefined : deps.env.DISCORD_STAFF_METADATA_CHANNEL_ID;
  if (metaChannel) {
    await run(deps, async () => {
      const id = await deps.discord.postToChannel(
        metaChannel,
        [
          `**${ref}**, ${TOPIC_LABEL[input.topic]}`,
          `${escapeDiscord(cleanText(input.name))} <${escapeDiscord(input.email)}>, ${input.account ? 'signed in, email verified' : order ? `email and order ${order.name} match (not proof of identity)` : 'email not verified'}`,
          customerId ? `Shopify: ${customerAdminUrl(deps.env, customerId) ?? customerId}` : `Shopify: ${customer.match}`,
          `Thread: ${threadUrl(deps.env, threadId)}`,
        ].join('\n'),
      );
      await deps.store.updateTicket(ref, {metaMessageId: id});
    });
  }
  if (customerId) {
    await run(deps, () => recordOnCustomer(deps.env, customerId, shopifyEntry(deps, ticket), {tag: true}, fetcher));
  }
  await run(deps, () => sendConfirmation(deps, ticket));
  if (deps.chatfpv) await run(deps, () => requestDraft(deps, ticket, input.firmware));
  return ticket;
}

/**
 * The "we have your ticket" mail. The outcome is a support_audit row (actor
 * `system`, action `confirmation_sent` or `confirmation_failed`, never the
 * address), so a missing mail is visible in the CRM audit trail and in the
 * ticket's detail. Returns whether the provider accepted it.
 */
export async function sendConfirmation(deps: Deps, ticket: Ticket, actor = 'system'): Promise<boolean> {
  // An order ticket's mail points to the invoice in the account only while the account has the invoices.
  const invoices = ticket.topic === 'order' && (await invoicesLive(deps.env, {fetcher: deps.fetcher, defer: deps.defer}).catch(() => false));
  const sent = await sendTicketReceived(deps.env, ticket.email, ticket.ref, await freshResumeUrl(deps, ticket), deps.fetcher ?? fetch, ticket.topic, invoices);
  await deps.store.audit(actor, sent ? 'confirmation_sent' : 'confirmation_failed', ticket.ref, '', (deps.now ?? Date.now)()).catch(() => {});
  return sent;
}

export type ReplyError = 'too_short' | 'too_long' | 'filtered' | 'locked';
export type ReplyResult = {ok: true; ticket: Ticket} | {ok: false; error: ReplyError};

async function markLocked(deps: Deps, ticket: Ticket, now: number): Promise<Ticket> {
  const patch = {locked: true, status: 'closed' as TicketStatus, closedAt: ticket.closedAt ?? now, updatedAt: now};
  await deps.store.updateTicket(ticket.ref, patch);
  if (!ticket.locked) {
    await deps.store.addMessage({ref: ticket.ref, discordId: null, role: 'system', author: '', body: 'locked_by_team', attachments: [], createdAt: now});
  }
  return {...ticket, ...patch};
}

export async function addCustomerReply(deps: Deps, ticket: Ticket, rawText: string, files: OutboundFile[] = []): Promise<ReplyResult> {
  if (ticket.locked) return {ok: false, error: 'locked'};
  const text = normalizeText(rawText);
  if (!text && !files.length) return {ok: false, error: 'too_short'};
  if (text.length > LIMITS.message) return {ok: false, error: 'too_long'};
  const scrubbed = scrubForDiscord(text);
  if (scrubbed.blocked) return {ok: false, error: 'filtered'};
  const now = (deps.now ?? Date.now)();

  const reopening = ticket.status === 'closed';
  const toR2 = crmEnabled(deps.env) && (Boolean(deps.files) || !hasThread(ticket));
  let id: string | null = null;
  let attachments: StoredAttachment[] = [];
  try {
    if (toR2) {
      attachments = files.length ? await storeFiles(deps.files!, ticket.ref, files) : [];
      if (hasThread(ticket)) {
        // A thread from before the CRM: text and a file line, never the files.
        if (reopening) await deps.discord.post(ticket.threadId, `*${ticket.ref}: the customer reopened this ticket.*`);
        const note = fileLine(attachments);
        id = await postCustomerText(deps, ticket.threadId, ticket.name, `${scrubbed.content}${note ? `\n${escapeDiscord(note)}` : ''}`, []);
      }
    } else {
      if (reopening) await deps.discord.post(ticket.threadId, `*${ticket.ref}: the customer reopened this ticket.*`);
      id = await postCustomerText(deps, ticket.threadId, ticket.name, scrubbed.content, files);
    }
  } catch (err) {
    // The team locked or deleted the thread since the last sync.
    if (err instanceof DiscordError && (err.status === 403 || err.status === 404)) {
      await markLocked(deps, ticket, now);
      return {ok: false, error: 'locked'};
    }
    throw err;
  }
  if (!toR2) attachments = await attachmentsOf(deps, ticket.threadId, id!, files);
  if (reopening) {
    await deps.store.addMessage({ref: ticket.ref, discordId: null, role: 'system', author: '', body: 'reopened_by_you', attachments: [], createdAt: now});
  }
  await deps.store.addMessage({ref: ticket.ref, discordId: id, role: 'customer', author: firstName(ticket.name), body: scrubbed.content, attachments, createdAt: now});
  const patch = {status: 'open' as TicketStatus, closedAt: null, updatedAt: now, lastCustomerAt: now, customerSeenAt: now};
  await deps.store.updateTicket(ticket.ref, patch);
  const next = {...ticket, ...patch};
  if (reopening && ticket.customerId) {
    await run(deps, () => recordOnCustomer(deps.env, ticket.customerId!, shopifyEntry(deps, next), {}, deps.fetcher ?? fetch));
  }
  if (deps.chatfpv) await run(deps, () => requestDraft(deps, next));
  return {ok: true, ticket: next};
}

type CloseBy = 'you' | 'team' | 'auto' | 'idle';

const CLOSE_EVENT: Record<CloseBy, string> = {you: 'closed_by_you', team: 'closed_by_team', auto: 'auto_closed', idle: 'idle_closed'};
const CLOSE_NOTE: Record<Exclude<CloseBy, 'team'>, string> = {
  you: 'the customer marked it solved',
  auto: 'no answer from the customer for 30 days',
  idle: 'no activity for 90 days',
};

export async function closeTicket(deps: Deps, ticket: Ticket, by: CloseBy): Promise<Ticket> {
  if (ticket.status === 'closed') return ticket;
  const now = (deps.now ?? Date.now)();
  const patch = {status: 'closed' as TicketStatus, closedAt: now, updatedAt: now};
  await deps.store.updateTicket(ticket.ref, patch);
  await deps.store.addMessage({ref: ticket.ref, discordId: null, role: 'system', author: '', body: CLOSE_EVENT[by], attachments: [], createdAt: now});
  const next = {...ticket, ...patch};
  await run(deps, async () => {
    if (hasThread(ticket)) {
      if (by !== 'team') await deps.discord.post(ticket.threadId, `*${ticket.ref} closed: ${CLOSE_NOTE[by]}. A reply from the customer reopens it.*`);
      await deps.discord.setArchived(ticket.threadId, true);
    }
    if (ticket.communityPostId) await deps.discord.setArchived(ticket.communityPostId, true);
  });
  if (ticket.customerId) {
    await run(deps, () => recordOnCustomer(deps.env, ticket.customerId!, shopifyEntry(deps, next), {}, deps.fetcher ?? fetch));
  }
  return next;
}

/** New link version: every older resume link and cookie entry stops working. */
export async function resetLink(deps: Deps, ticket: Ticket): Promise<Ticket> {
  const linkVersion = ticket.linkVersion + 1;
  await deps.store.updateTicket(ticket.ref, {linkVersion});
  return {...ticket, linkVersion};
}

// --------------------------------------------------------------------------
// Discord -> site
// --------------------------------------------------------------------------

function companyPhones(env: SupportEnv): string[] {
  return env.PUBLIC_COMPANY_TEL ? [env.PUBLIC_COMPANY_TEL] : [];
}

const COMMAND_RE = /^!(close|closed|solved|waiting|wait|answered|open|reopen)\b/i;
const RECENT_WINDOW = 100;
const HELD_EMOJI = '⏳';

export type SyncResult = {ticket: Ticket; added: number; held: number};

/**
 * Read the ticket's thread and bring the ticket up to date. Throttled per
 * ticket unless `force`; a Discord failure leaves the ticket as it was.
 *
 * - New messages (after the cursor) are handled in thread order, exactly
 *   once: bot posts and `//` notes are skipped, commands set the status,
 *   replies are scrubbed and copied. A reply the moderation gate holds
 *   stops the pass there: the cursor stays before it, so it and everything
 *   after it are handled, in order, once it is approved.
 * - Replies already copied are re-checked against the latest messages: a
 *   deleted one is withdrawn, an edited one updated (in enforce mode an
 *   edit after approval withdraws it instead, for the team to repost).
 * - A locked or deleted thread closes the ticket for good.
 */
/**
 * Sync for a customer read. A Discord or Shopify failure shows the stored
 * conversation instead of an error page; the next read or cron pass retries.
 */
export async function syncOrStored(deps: Deps, ticket: Ticket): Promise<Ticket> {
  let current = ticket;
  try {
    current = (await syncTicket(deps, ticket)).ticket;
  } catch (err) {
    console.warn('[support] sync failed', ticket.ref, err instanceof Error ? err.message : 'error');
  }
  return syncCommunity(deps, current);
}

export async function syncTicket(deps: Deps, ticket: Ticket, opts: {force?: boolean} = {}): Promise<SyncResult> {
  const now = (deps.now ?? Date.now)();
  // A ticket without a staff thread (CRM) has nothing to read from Discord.
  if (!hasThread(ticket)) return {ticket, added: 0, held: 0};
  if (!opts.force && ticket.syncedAt && now - ticket.syncedAt < SYNC_THROTTLE_MS) return {ticket, added: 0, held: 0};

  let thread;
  let recent: DiscordMessage[] = [];
  let fresh: DiscordMessage[] = [];
  try {
    thread = await deps.discord.thread(ticket.threadId);
    if (thread) {
      recent = await deps.discord.messagesAfter(ticket.threadId, null, RECENT_WINDOW);
      const covered = !ticket.cursor || recent.length < RECENT_WINDOW || compareSnowflakes(recent[0]!.id, ticket.cursor) <= 0;
      fresh = covered
        ? recent.filter((m) => !ticket.cursor || compareSnowflakes(m.id, ticket.cursor) > 0)
        : await deps.discord.messagesAfter(ticket.threadId, ticket.cursor, RECENT_WINDOW);
    }
  } catch (err) {
    console.warn('[support] sync read failed', ticket.ref, err instanceof Error ? err.message : 'error');
    return {ticket, added: 0, held: 0};
  }

  // A deleted thread has nothing left to read: closed and locked.
  if (!thread) {
    const locked = ticket.locked ? ticket : await markLocked(deps, ticket, now);
    await deps.store.updateTicket(ticket.ref, {syncedAt: now});
    if (!ticket.locked && ticket.customerId) {
      await run(deps, () => recordOnCustomer(deps.env, ticket.customerId!, shopifyEntry(deps, locked), {}, deps.fetcher ?? fetch));
    }
    return {ticket: {...locked, syncedAt: now}, added: 0, held: 0};
  }

  let status = ticket.status;
  let lastStaffAt = ticket.lastStaffAt;
  let closedAt = ticket.closedAt;
  let cursor = ticket.cursor;
  let added = 0;
  let held = 0;
  const events: Array<{body: string; at: number}> = [];

  // ChatFPV drafts (ai-drafts.ts): a draft approved by a support-role
  // reaction goes out as an OpenDrone reply, whatever the moderation mode.
  // Draft posts are bot messages, so the loop below skips them.
  const review = deps.chatfpv ? await reviewDrafts(deps, ticket, recent) : null;
  let pendingDrafts = review?.pending ?? [];
  let closedBy: string = SYSTEM_DECIDER;
  for (const a of review?.approved ?? []) {
    const inserted = await deps.store.addMessage({
      ref: ticket.ref,
      discordId: a.draft.discordMessageId,
      role: 'staff',
      author: 'OpenDrone',
      body: a.body,
      attachments: [],
      createdAt: now,
    });
    if (inserted) added++;
    status = status === 'waiting' ? 'waiting' : 'answered';
    lastStaffAt = Math.max(lastStaffAt ?? 0, now);
    await draftDelivered(deps, ticket, a);
  }

  for (const m of fresh) {
    const text = m.content.trim();
    const at = Date.parse(m.createdAt) || now;
    const command = m.author.bot || text.startsWith('//') ? undefined : text.match(COMMAND_RE)?.[1]?.toLowerCase();
    if (!m.author.bot && !text.startsWith('//') && !command) {
      const decision = await decide(deps.env, deps.discord, ticket.threadId, m);
      if (!decision.approved) {
        held = fresh.filter((x) => !x.author.bot && compareSnowflakes(x.id, m.id) >= 0).length;
        if (!m.reactions.some((r) => r.emoji === HELD_EMOJI && r.me)) {
          deps.discord.react(ticket.threadId, m.id, HELD_EMOJI).catch(() => {});
        }
        break;
      }
      const scrubbed = scrubForPublic(text, {keepPhones: companyPhones(deps.env)});
      if (scrubbed.blocked) {
        console.warn('[support] reply blocked by scrubber', ticket.ref, m.id, scrubbed.reasons.join(','));
      } else if (scrubbed.content || m.attachments.length) {
        const inserted = await deps.store.addMessage({
          ref: ticket.ref,
          discordId: m.id,
          role: 'staff',
          author: extractFirstName([m.author.globalName, m.author.username]).replace(/^Helper$/, 'OpenDrone'),
          body: scrubbed.content,
          attachments: m.attachments.map((a) => ({id: a.id, filename: a.filename, size: a.size})),
          createdAt: at,
        });
        if (inserted) added++;
        if (pendingDrafts.length && scrubbed.content) pendingDrafts = await draftsReplaced(deps, ticket, pendingDrafts, m, scrubbed.content);
        if (status === 'closed') events.push({body: 'reopened_by_team', at});
        status = status === 'waiting' ? 'waiting' : 'answered';
        closedAt = null;
        lastStaffAt = Math.max(lastStaffAt ?? 0, at);
      }
    } else if (command) {
      const wasClosed = status === 'closed';
      if (command.startsWith('clos') || command === 'solved') {
        if (!wasClosed) {
          status = 'closed';
          closedAt = at;
          closedBy = m.author.id;
          events.push({body: 'closed_by_team', at});
        }
      } else {
        status = command.startsWith('wait') ? 'waiting' : command === 'answered' ? 'answered' : 'open';
        closedAt = null;
        if (wasClosed) events.push({body: 'reopened_by_team', at});
      }
      deps.discord.react(ticket.threadId, m.id, '👍').catch(() => {});
    }
    cursor = m.id;
  }

  // Edits and deletions of replies already copied, within the recent window.
  if (recent.length) {
    const byId = new Map(recent.map((m) => [m.id, m]));
    const enforce = resolveMode(deps.env) === 'enforce';
    for (const stored of await deps.store.staffMessagesSince(ticket.ref, recent[0]!.id)) {
      const live = byId.get(stored.discordId!);
      // An approved ChatFPV draft: the stored body is what was sent, never the bot post's text.
      if (live?.author.bot) continue;
      if (!live) {
        await deps.store.deleteMessage(stored.seq);
        events.push({body: 'reply_withdrawn', at: now});
        continue;
      }
      if (!live.editedAt) continue;
      const scrubbed = scrubForPublic(live.content.trim(), {keepPhones: companyPhones(deps.env)});
      if (scrubbed.content === stored.body) continue;
      if (enforce || scrubbed.blocked) {
        await deps.store.deleteMessage(stored.seq);
        events.push({body: 'reply_withdrawn', at: now});
        deps.discord
          .post(ticket.threadId, `*${ticket.ref}: a reply edited after it was sent was withdrawn from the customer's page. Post it again to send it.*`)
          .catch(() => {});
      } else {
        await deps.store.updateMessageBody(stored.seq, scrubbed.content);
      }
    }
  }

  // Locked in Discord: what was said before the lock is copied above, then
  // the ticket closes for good. Unlocked again: replies are possible again.
  const lockedNow = thread.locked;
  if (lockedNow && !ticket.locked) {
    if (status !== 'closed') closedAt = now;
    status = 'closed';
    events.push({body: 'locked_by_team', at: now});
  }
  for (const e of events) {
    await deps.store.addMessage({ref: ticket.ref, discordId: null, role: 'system', author: '', body: e.body, attachments: [], createdAt: e.at});
  }
  if (status === 'closed' && pendingDrafts.length) await draftsRejected(deps, pendingDrafts, closedBy);
  if (deps.chatfpv && opts.force) await sweepDrafts(deps);
  const changed = status !== ticket.status || added > 0 || events.length > 0;
  const patch = {cursor, syncedAt: now, status, closedAt, lastStaffAt, locked: lockedNow, ...(changed ? {updatedAt: now} : {})};
  await deps.store.updateTicket(ticket.ref, patch);
  const next = {...ticket, ...patch};
  if (status !== ticket.status && ticket.customerId) {
    await run(deps, () => recordOnCustomer(deps.env, ticket.customerId!, shopifyEntry(deps, next), {}, deps.fetcher ?? fetch));
  }
  if (status === 'closed' && ticket.status !== 'closed') {
    await run(deps, () => deps.discord.setArchived(ticket.threadId, true));
  }
  return {ticket: next, added, held};
}

// --------------------------------------------------------------------------
// Find my ticket
// --------------------------------------------------------------------------

/**
 * Tickets for an email plus one proof:
 * - the ticket's reference: that one ticket, when it was opened with this
 *   email (a reference is random, 40 bits, and shown only to its customer
 *   and the team);
 * - an order number Shopify confirms for this email: the tickets filed with
 *   that order. An order number typed into a ticket proves nothing.
 * Shopify is asked on every order-number attempt, so the answer time does
 * not reveal whether the email has tickets. Order numbers Shopify does not
 * confirm count against the email across all IPs (limits.ts
 * `orderGuessAllowed`); past that, only the ticket number finds a ticket.
 */
export async function findTickets(deps: Deps, email: string, key: string): Promise<Ticket[]> {
  const mail = email.trim().toLowerCase();
  if (!isEmail(mail)) return [];
  const ref = parseTicketRef(key);
  if (ref) {
    const t = await deps.store.getTicket(ref);
    return t && t.email === mail ? [t] : [];
  }
  const order = normalizeOrderNumber(key);
  if (!order) return [];
  const now = (deps.now ?? Date.now)();
  const secret = deps.env.SUPPORT_SESSION_SECRET || deps.env.SESSION_SECRET || '';
  if (!(await orderGuessAllowed(deps.store, secret, mail, now))) return [];
  const [owned, all] = await Promise.all([
    verifiedOrder(deps, order, mail, deps.fetcher ?? fetch),
    deps.store.ticketsByEmail(mail, 50),
  ]);
  if (!owned) {
    await recordOrderMiss(deps.store, secret, mail, now);
    return [];
  }
  return all.filter((t) => t.orderNumber === order);
}

// --------------------------------------------------------------------------
// Scheduled jobs
// --------------------------------------------------------------------------

export async function freshResumeUrl(deps: Deps, ticket: Ticket): Promise<string> {
  const token = await signResumeToken(deps.env, ticket.ref, ticket.linkVersion, (deps.now ?? Date.now)());
  return resumeUrl(deps.origin, token);
}

/**
 * Delete tickets closed more than 24 months ago: the Shopify entry first,
 * then the Discord thread and the staff-metadata post, then the rows. A
 * ticket whose Shopify entry could not be removed stays for the next run.
 */
export async function cleanupExpired(deps: Deps, opts: {dryRun?: boolean; limit?: number} = {}): Promise<string[]> {
  const now = (deps.now ?? Date.now)();
  const expired = await deps.store.expiredTickets(now - RETENTION_MS, opts.limit ?? 25);
  if (opts.dryRun) return expired.map((t) => t.ref);
  const done: string[] = [];
  for (const t of expired) {
    try {
      if (t.customerId && shopifyWritesEnabled(deps.env)) {
        const removed = await recordOnCustomer(deps.env, t.customerId, shopifyEntry(deps, t), {remove: true}, deps.fetcher ?? fetch);
        if (!removed) {
          // Ticket reference only: no email, name or Shopify id in logs.
          console.warn('[support] cleanup kept for retry', t.ref, 'shopify entry not removed');
          continue;
        }
      }
      if (hasThread(t)) await deps.discord.deleteThread(t.threadId);
      if (t.communityPostId) await deps.discord.deleteThread(t.communityPostId);
      if (deps.files) await deleteTicketFiles(deps.files, t.ref);
      const meta = deps.env.DISCORD_STAFF_METADATA_CHANNEL_ID;
      if (t.metaMessageId && meta) await deps.discord.deleteMessage(meta, t.metaMessageId);
      await deps.store.deleteTicket(t.ref);
      done.push(t.ref);
    } catch (err) {
      console.warn('[support] cleanup failed', t.ref, err instanceof Error ? err.message : 'error');
    }
  }
  return done;
}

/** Mail the customer about a reply they have not seen, once it is NOTIFY_DELAY_MS old. */
async function notifyUnseenReply(deps: Deps, ticket: Ticket, now: number): Promise<boolean> {
  const seen = Math.max(ticket.customerSeenAt ?? 0, ticket.notifiedAt ?? 0);
  const lastReply = Math.max(ticket.lastStaffAt ?? 0, ticket.lastCommunityAt ?? 0);
  if (lastReply <= seen || now - lastReply < NOTIFY_DELAY_MS) return false;
  const sent = await sendReplyNotice(deps.env, ticket.email, ticket.ref, await freshResumeUrl(deps, ticket), deps.fetcher ?? fetch);
  if (sent) await deps.store.updateTicket(ticket.ref, {notifiedAt: now});
  return sent;
}

export type JobReport = {synced: number; notified: number; autoClosed: string[]; deleted: string[]};

export async function runScheduled(deps: Deps): Promise<JobReport> {
  const now = (deps.now ?? Date.now)();
  const report: JobReport = {synced: 0, notified: 0, autoClosed: [], deleted: []};

  for (const t of await deps.store.ticketsToSync(now - 60 * DAY, 20)) {
    let ticket: Ticket;
    try {
      ({ticket} = await syncTicket(deps, t, {force: true}));
      if (!hasThread(t)) {
        // Rotate: a ticket without a thread must not hold its place in the sync queue.
        await deps.store.updateTicket(t.ref, {syncedAt: now});
        ticket = {...t, syncedAt: now};
      }
      ticket = await syncCommunity(deps, ticket, {force: true});
    } catch (err) {
      // One failing thread must not stop the other tickets' sync.
      console.warn('[support] scheduled sync failed', t.ref, err instanceof Error ? err.message : 'error');
      continue;
    }
    report.synced++;
    if (ticket.status !== 'closed' && (await notifyUnseenReply(deps, ticket, now))) report.notified++;
  }
  // A reply followed by a close within NOTIFY_DELAY_MS drops the ticket out of
  // the sync queue above; its customer still gets the reply notice.
  for (const t of await deps.store.closedWithUnseenReply(now - DAY, 20)) {
    if (await notifyUnseenReply(deps, t, now)) report.notified++;
  }

  for (const t of await deps.store.staleTickets(now - AUTO_CLOSE_MS, 20)) {
    await closeTicket(deps, t, 'auto');
    report.autoClosed.push(t.ref);
  }
  // Anything else untouched for 90 days (an unanswered ticket included)
  // closes too, so every ticket reaches the 24-month deletion.
  for (const t of await deps.store.idleTickets(now - IDLE_CLOSE_MS, 20)) {
    await closeTicket(deps, t, 'idle');
    report.autoClosed.push(t.ref);
  }

  // Threadless (CRM) tickets never reach syncTicket's own sweep.
  if (deps.chatfpv) await sweepDrafts(deps);
  report.deleted = await cleanupExpired(deps, {limit: 10});
  await deps.store.pruneRate(now - DAY, now - FIND_MISS_CAPACITY * FIND_MISS_DRAIN_MS).catch(() => {});
  await deps.store.pruneAudit(now - RETENTION_MS).catch(() => {});
  return report;
}

// --------------------------------------------------------------------------
// What the browser sees
// --------------------------------------------------------------------------

export type PublicMessage = {
  seq: number;
  role: TicketMessage['role'];
  author: string;
  body: string;
  attachments: Array<{id: string; filename: string; size: number; href: string | null}>;
  at: number;
  /** A community reply a person marked as the answer. */
  answer: boolean;
};

export type PublicTicket = {
  ref: string;
  topic: TicketTopic;
  subject: string;
  preview: string;
  status: TicketStatus;
  locked: boolean;
  name: string;
  orderNumber: string | null;
  product: string | null;
  createdAt: number;
  updatedAt: number;
};

/** The ticket without email, Discord or Shopify identifiers. */
export function publicTicket(t: Ticket): PublicTicket {
  return {
    ref: t.ref,
    topic: t.topic,
    subject: t.subject,
    preview: t.preview,
    status: t.status,
    locked: t.locked,
    name: firstName(t.name),
    orderNumber: t.orderNumber,
    product: t.product,
    createdAt: t.createdAt,
    updatedAt: t.updatedAt,
  };
}

export function publicMessage(m: TicketMessage): PublicMessage {
  return {
    seq: m.seq,
    role: m.role,
    author: m.author,
    body: m.body,
    attachments: m.attachments.map((a) => ({
      id: a.id,
      filename: a.filename,
      size: a.size,
      href: isR2Attachment(a)
        ? `/api/support/tickets/${m.ref}/files/r2/${a.id}`
        : m.discordId && /^\d+$/.test(a.id)
          ? `/api/support/tickets/${m.ref}/files/${m.discordId}/${a.id}`
          : null,
    })),
    at: m.createdAt,
    answer: m.answer,
  };
}

/** Conversation order: by time, then by arrival. */
export function byTime(a: Pick<PublicMessage, 'at' | 'seq'>, b: Pick<PublicMessage, 'at' | 'seq'>): number {
  return a.at - b.at || a.seq - b.seq;
}
