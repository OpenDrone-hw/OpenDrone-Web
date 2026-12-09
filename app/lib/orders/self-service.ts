/**
 * Order self-service in Shopify-account mode (docs/accounts.md "Order self-service"): the customer signs in through
 * Shopify, and every check and every change is the incutec app's. The Worker asks the app's customer API
 * (customer.order_view, customer.order_request, customer.order_request_update, customer.order_links,
 * customer.order_link_start, customer.order_link_finish) with the email of the signed-in customer, server side only;
 * the app checks the order is that customer's (or linked to them) and answers not_found otherwise.
 *
 * Graceful by design: without the app's settings, or when the app does not answer or lacks the operations, the account
 * shows no self-service actions. A warranty claim and a withdrawal also open a support ticket here (the photos stay
 * with the ticket); the ticket's reference is recorded on the app's request.
 */
import {shopifyInvoicesEnabled, type CustomerInvoiceEnv} from '../commerce/customer-invoices.ts';
import {appOp, AppUnavailable, READ_TIMEOUT_MS, WRITE_TIMEOUT_MS} from '../commerce/app-api.ts';
import {accountAllowed} from '../support/limits.ts';
import type {SupportStore} from '../support/store.ts';
import {createTicket, type Deps as SupportDeps} from '../support/tickets.ts';
import {newTicketRef} from '../support/tokens.ts';
import type {OutboundFile} from '../support/discord.ts';

export type OrdersEnv = CustomerInvoiceEnv;

export const REQUEST_KINDS = ['address', 'swap', 'cancel', 'withdrawal', 'warranty'] as const;
export type RequestKind = (typeof REQUEST_KINDS)[number];
export type RequestStatus = 'requested' | 'applied' | 'rejected' | 'failed' | 'withdrawn';

export type OrderLine = {id: string; variant_id: string; title: string; variant: string; sku: string; quantity: number; unit_minor: number};
export type ShipTo = {
  first_name: string;
  last_name: string;
  company: string;
  address1: string;
  address2: string;
  zip: string;
  city: string;
  province: string;
  country: string;
  phone: string;
};
export type ViewOrder = {
  number: string;
  id: string;
  created: string;
  cancelled: boolean;
  preorder: boolean;
  total_minor: number;
  currency: string;
  payment_method: string;
  linked: boolean;
  lines: OrderLine[];
  ship_to: ShipTo;
};
export type OrderRequest = {
  id: string;
  kind: RequestKind;
  status: RequestStatus;
  note: string;
  ticket: string;
  at: string;
  updated_at: string;
  /** False while the change is being made, has reached the shop, or a person handles it. Absent from an older app. */
  can_withdraw?: boolean;
};

/** Whether "Take this request back" is offered: the app's can_withdraw, or (older app, no field) while requested. */
export const canWithdraw = (r: Pick<OrderRequest, 'status' | 'can_withdraw'>) => (typeof r.can_withdraw === 'boolean' ? r.can_withdraw : r.status === 'requested');
export type OrderView = {
  order: ViewOrder;
  allowed: Record<RequestKind, boolean>;
  requests: OrderRequest[];
  swap: Record<string, Array<{id: string; title: string}>>;
};

export const KIND_LABEL: Record<RequestKind, string> = {
  address: 'Change the shipping address',
  swap: 'Swap a version',
  cancel: 'Cancel this preorder',
  withdrawal: 'Return within 14 days',
  warranty: 'Warranty claim',
};

export const STATUS_TEXT: Record<RequestStatus, string> = {
  requested: 'Received',
  applied: 'Done',
  rejected: 'Not possible',
  failed: 'Did not work',
  withdrawn: 'Taken back',
};

/** What to do after a return (withdrawal) is sent: on the banner and on the request while it is open. */
export const RETURN_STEPS =
  'Pack the items, send them to the return address in our terms, and keep the proof of shipping. We refund within 14 days of receiving the parcel or that proof.';

/** RETURN_STEPS around its one "terms", so the page links that word instead of naming the terms a second time. */
export const RETURN_STEPS_PARTS = RETURN_STEPS.split('terms') as [string, string];

/** What "we have it" means per kind, while the request waits on the team (status requested). */
const REQUESTED_TEXT: Record<RequestKind, string> = {
  cancel: 'We have your cancellation. We check it, then refund the way you paid. This page shows the outcome.',
  address: 'We have your new address.',
  swap: 'We have your swap request. We check stock; this page shows the outcome.',
  withdrawal: `We have your return. ${RETURN_STEPS}`,
  warranty: 'We have your warranty claim. We answer on the support ticket we opened for you.',
};

const APPLIED_TEXT: Record<RequestKind, string> = {
  cancel: 'Your preorder is cancelled. The refund goes back the way you paid.',
  address: 'Your new address is saved.',
  swap: 'Your swap is done.',
  withdrawal: 'Your return is done.',
  warranty: 'Your warranty claim is done.',
};

const OTHER_DONE: Record<string, string> = {
  withdrawn: 'Your request is taken back.',
  linked: 'This order is now in your account.',
  'too-late': 'This request is already being handled. It can no longer be taken back.',
};

const isKind = (v: string): v is RequestKind => (REQUEST_KINDS as readonly string[]).includes(v);
const isStatus = (v: string): v is RequestStatus => v in STATUS_TEXT;

/**
 * The banner after a form on the order page. `kind` and `status` come from the redirect's query and only pick the
 * copy; the request itself (status and note, read from the app) wins when the page has it. The app's note is the
 * truth and is shown as it is; the kind's text is only for a request without a note. A repeat says so and shows
 * where the earlier request stands. Unknown values give no banner.
 */
export function doneBanner(done: string | null, status: string | null, repeat: boolean, request?: Pick<OrderRequest, 'status' | 'note'>): string | null {
  if (!done) return null;
  if (!isKind(done)) return OTHER_DONE[done] ?? null;
  const st = request?.status ?? (status && isStatus(status) ? status : 'requested');
  const note = request?.note?.trim() ?? '';
  if (repeat) return `You already sent this request. Status: ${STATUS_TEXT[st]}.${note ? ` ${note}` : ''}`;
  if (note) return note;
  switch (st) {
    case 'applied':
      return APPLIED_TEXT[done];
    case 'requested':
      return REQUESTED_TEXT[done];
    case 'failed':
      return 'Your request did not go through. Try again in a few minutes, or open a support ticket.';
    case 'rejected':
      return 'This is not possible. Open a support ticket if you need help.';
    case 'withdrawn':
      return 'This request is taken back.';
  }
}

/** Order self-service is on: Shopify-account mode with the app's customer API configured. */
export const selfServiceEnabled = (env: Partial<OrdersEnv>) => shopifyInvoicesEnabled(env);

/** "#1432", "1432" -> "1432"; anything else null. */
export function orderNumber(raw: string | null | undefined): string | null {
  const n = String(raw ?? '').trim().replace(/^#/, '');
  return /^\d{3,10}$/.test(n) ? n : null;
}

/** The answer of an app call: data, a refusal the customer may read, or unavailable (features hidden). */
export type AppAnswer<T> = {ok: true; data: T} | {ok: false; code: string; message: string; field?: string};

/** Refusals whose detail the customer may read. not_ready: the app has not imported the order yet. */
const CUSTOMER_CODES = new Set(['invalid', 'conflict', 'rate_limited', 'not_ready']);
const UNAVAILABLE = 'This cannot be done online right now. Try again in a minute, or open a support ticket.';
/** The app did not answer (network, timeout, an error page). */
export const UNREACHABLE = 'The app cannot be reached right now. Try again in a minute.';
export const RATE_LIMITED = 'Too many requests. Wait a minute and try again.';
export const NOT_READY = 'This order is not in our system yet. Try again in a few minutes.';

/** The operations that change something: the app writes them to Shopify, which can take longer than a read. */
export const WRITE_OPS = new Set(['customer.order_request', 'customer.order_request_update', 'customer.order_link_start', 'customer.order_link_finish']);
export const timeoutFor = (op: string) => (WRITE_OPS.has(op) ? WRITE_TIMEOUT_MS : READ_TIMEOUT_MS);

async function call<T>(env: OrdersEnv, op: string, args: Record<string, unknown>, fetcher: typeof fetch): Promise<AppAnswer<T>> {
  if (!selfServiceEnabled(env)) return {ok: false, code: 'unavailable', message: UNAVAILABLE};
  try {
    const out = await appOp<T>(env, op, args, fetcher, timeoutFor(op));
    if (out.ok && out.data !== undefined) return {ok: true, data: out.data};
    const err = (out.error ?? {}) as {code?: string; detail?: string; field?: string};
    const code = err.code ?? 'error';
    if (code === 'not_found') return {ok: false, code, message: 'Not found'};
    if (CUSTOMER_CODES.has(code)) return {ok: false, code, message: err.detail || (code === 'not_ready' ? NOT_READY : code === 'rate_limited' ? RATE_LIMITED : UNAVAILABLE), field: err.field};
    return {ok: false, code, message: UNAVAILABLE};
  } catch (err) {
    if (err instanceof AppUnavailable) return {ok: false, code: 'unavailable', message: UNREACHABLE};
    throw err;
  }
}

/** `orderId`: the Shopify order GID from the customer's own order list, when the page has it. The app reads an order
 *  it has not imported yet by that id (no search lag) and answers not_ready to its owner. */
const withId = (orderId: string) => (orderId ? {order_id: orderId} : {});

export const viewOrder = (env: OrdersEnv, email: string, number: string, fetcher: typeof fetch = fetch, orderId = '') =>
  call<OrderView>(env, 'customer.order_view', {email, number, ...withId(orderId)}, fetcher);

export const sendRequest = (
  env: OrdersEnv,
  email: string,
  number: string,
  kind: RequestKind,
  payload: Record<string, unknown>,
  fetcher: typeof fetch = fetch,
  orderId = '',
) => call<{request: OrderRequest; repeat: boolean}>(env, 'customer.order_request', {email, number, kind, payload, ...withId(orderId)}, fetcher);

export const updateRequest = (env: OrdersEnv, email: string, id: string, action: 'withdraw' | 'ticket', ticket = '', fetcher: typeof fetch = fetch) =>
  call<{request: OrderRequest}>(env, 'customer.order_request_update', {email, id, action, ...(ticket ? {ticket} : {})}, fetcher);

/** The orders linked from another email; null when the app is not available (the link section is hidden). */
export async function linkedOrders(env: OrdersEnv, email: string, fetcher: typeof fetch = fetch): Promise<Array<{number: string}> | null> {
  const out = await call<{orders: Array<{number: string}>}>(env, 'customer.order_links', {email}, fetcher);
  return out.ok ? out.data.orders : null;
}

export const startLink = (env: OrdersEnv, email: string, number: string, fetcher: typeof fetch = fetch) =>
  call<{sent: boolean}>(env, 'customer.order_link_start', {email, number}, fetcher);

export const finishLink = (env: OrdersEnv, email: string, number: string, code: string, fetcher: typeof fetch = fetch) =>
  call<{number: string}>(env, 'customer.order_link_finish', {email, number, code}, fetcher);

export const LINK_LIMITED = 'Too many tries. Try again in an hour.';

/**
 * Whether this customer may start (send a code) or finish (try a code) linking this order: 5 starts and 10 tries an
 * hour per customer and per order number, on top of the app's own limits. Per customer first, so a customer over
 * the limit does not use up the order's count.
 */
export function linkAllowed(store: SupportStore | null, secret: string, step: 'start' | 'finish', email: string, number: string, now = Date.now()) {
  const who = `email:${email.trim().toLowerCase()}`;
  const order = `order:${number}`;
  return step === 'start'
    ? accountAllowed(store, secret, [['linkStartPerCustomer', who], ['linkStartPerOrder', order]], now)
    : accountAllowed(store, secret, [['linkFinishPerCustomer', who], ['linkFinishPerOrder', order]], now);
}

// ---- the form of each kind, as the app's payload

const text = (v: FormDataEntryValue | null) => (typeof v === 'string' ? v : '');

/** The payload of a request kind from the order page's form; null for an unknown kind. */
export function payloadFrom(kind: RequestKind, form: FormData, view: OrderView): Record<string, unknown> | null {
  switch (kind) {
    case 'address': {
      const [first, ...rest] = text(form.get('name')).trim().split(/\s+/);
      return {
        first_name: rest.length ? first : '',
        last_name: rest.length ? rest.join(' ') : first ?? '',
        company: text(form.get('company')),
        address1: text(form.get('address1')),
        address2: text(form.get('address2')),
        zip: text(form.get('zip')),
        city: text(form.get('city')),
        province: view.order.ship_to.province,
        country: view.order.ship_to.country,
        phone: text(form.get('phone')),
      };
    }
    case 'swap': {
      const [line = '', variant = ''] = text(form.get('swapChoice')).split('::');
      return {line, variant};
    }
    case 'cancel':
      return {reason: text(form.get('reason'))};
    case 'withdrawal': {
      const ids = form.getAll('lineIds').map(String);
      return {lines: view.order.lines.filter((l) => ids.includes(l.id)).map((l) => ({line: l.id, quantity: l.quantity})), remarks: text(form.get('remarks'))};
    }
    case 'warranty':
      return {line: text(form.get('lineId')), problem: text(form.get('problem')), since: text(form.get('since')), tried: text(form.get('tried'))};
  }
  return null;
}

const lineLabel = (o: ViewOrder, id: string) => {
  const l = o.lines.find((x) => x.id === id);
  return l ? `${l.title}${l.variant ? ` (${l.variant})` : ''}` : 'an item';
};

/**
 * A submit still opening the request's ticket after this long is taken to have died, and a retry opens it. Safe even
 * when the first is still running: both use the same ref, and only one ticket row can have it. The window only spares
 * a spare Discord thread in the common double submit.
 */
const TICKET_CLAIM_STALE_MS = 2 * 60 * 1000;

/**
 * The support ticket of a warranty claim or a withdrawal (the team's work item and the customer's thread; the photos
 * go with it), recorded on the app's request. One ticket per request id: order_request_tickets fixes the ticket's ref
 * for the request, so a double submit, a repeat before the ticket was recorded, or a failed record reuses the ticket
 * and only records it on the app again. Opened as the signed-in customer's: the email is verified and the app
 * confirmed the order. Answers false when the ticket could not be opened: the request stays with the app, and the
 * customer sees an error and can send it again, which opens the ticket for the same request.
 */
export async function ticketFor(
  env: OrdersEnv,
  support: SupportDeps | undefined,
  email: string,
  view: OrderView,
  request: OrderRequest,
  payload: Record<string, unknown>,
  files: OutboundFile[] = [],
  fetcher: typeof fetch = fetch,
): Promise<boolean> {
  if (request.ticket) return true;
  if (!support) {
    console.warn('[orders] ticket not opened: support not configured', request.id);
    return false;
  }
  const o = view.order;
  const name = [o.ship_to.first_name, o.ship_to.last_name].filter(Boolean).join(' ') || 'OpenDrone customer';
  let message: string;
  let product: string | null = null;
  if (request.kind === 'warranty') {
    product = lineLabel(o, String(payload.line));
    message = [
      `Warranty claim on #${o.number.replace(/^#/, '')}: ${product}.`,
      `Started on: ${payload.since}`,
      '',
      `Problem: ${payload.problem}`,
      payload.tried ? `\nWhat was tried: ${payload.tried}` : '',
    ].join('\n');
  } else if (request.kind === 'withdrawal') {
    const lines = (payload.lines as Array<{line: string; quantity: number}>).map((l) => `${l.quantity} x ${lineLabel(o, l.line)}`).join(', ');
    message = `Withdrawal (14 days) on ${o.number}, asked in the account.\nItems: ${lines}${payload.remarks ? `\n\nRemarks: ${payload.remarks}` : ''}\n\nThe refund waits for approval in the app once the return is received.`;
  } else {
    return true;
  }
  let ref: string;
  try {
    const claim = await support.store.claimOrderTicket(request.id, newTicketRef(), (support.now ?? Date.now)(), TICKET_CLAIM_STALE_MS);
    // Another submit of the same request is opening the ticket and records it on the app.
    if (claim.state === 'busy') return true;
    ref = claim.ref;
    if (claim.state === 'mine') {
      try {
        await createTicket(support, {topic: request.kind === 'withdrawal' ? 'withdrawal' : 'warranty', product, firmware: null, message, name, email, orderNumber: o.number, account: {orderConfirmed: true}}, files, ref);
      } catch (err) {
        // Another submit opened the ticket with this ref first: reuse it.
        if (!(await support.store.getTicket(ref))) {
          await support.store.releaseOrderTicket(request.id).catch(() => undefined);
          throw err;
        }
      }
    }
  } catch (err) {
    console.warn('[orders] ticket not opened', request.id, err instanceof Error ? err.message : err);
    return false;
  }
  const out = await updateRequest(env, email, request.id, 'ticket', ref, fetcher).catch(() => null);
  if (!out?.ok) console.warn('[orders] ticket not recorded on the app', request.id, out?.code ?? 'error');
  return true;
}

/**
 * Whether the request the app answered still needs its support ticket: a warranty claim or a return without one. That
 * includes a repeat (the app returns the customer's earlier open request) whose ticket failed to open before, so a
 * second send opens it for that same request.
 */
export const needsTicket = (request: Pick<OrderRequest, 'kind' | 'ticket'>) => (request.kind === 'warranty' || request.kind === 'withdrawal') && !request.ticket;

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

/**
 * Whether self-service is on at both ends: this site has the app's settings (selfServiceEnabled) and the app's
 * [customer_api] is enabled (customer.status). Per isolate: a good answer is used for a minute, then asked again; a
 * failed ask is remembered for 30 s, and meanwhile the last good answer stands if it is at most 5 minutes old, else
 * it is off. The caller waits at most `waitMs` (1.5 s); a slower app gets the same fallback, and its answer is kept
 * for the next request once it comes (`defer` keeps the Worker alive for it).
 */
export async function selfServiceLive(
  env: OrdersEnv,
  opts: {fetcher?: typeof fetch; now?: () => number; waitMs?: number; defer?: (p: Promise<unknown>) => void} = {},
): Promise<boolean> {
  if (!selfServiceEnabled(env)) return false;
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

export const TICKET_FAILED = 'We could not open your support ticket. Your request is saved. Send it again, or contact us through the support page.';
