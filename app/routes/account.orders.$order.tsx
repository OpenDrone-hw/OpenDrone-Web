import {useEffect, useState} from 'react';
import {data, Form, Link, redirect, useActionData, useLoaderData, useNavigation, type ShouldRevalidateFunctionArgs} from 'react-router';
import type {Route} from './+types/account.orders.$order';
import {accountHeaders, accountsEnabled, redirectTo, sameOrigin} from '~/lib/accounts/config';
import {clearSessionCookie, hasSessionCookie, readSession} from '~/lib/accounts/sessions';
import {legacyAccountResponse} from '~/lib/accounts/legacy';
import {appCommerceEnabled} from '~/lib/commerce/app-api';
import {sessionEmail} from '~/lib/commerce/customer-invoices';
import {readCustomerAccount} from '~/lib/accounts/customer-shopify';
import {CAMPAIGN} from '~/lib/catalog-client';
import {preorderView, catalogHasPreorders} from '~/lib/catalog';
import {checkoutOpen, isBuyNowOnly} from '~/lib/shopify-cart-action';
import {CartAddError, postCart} from '~/lib/cart-client';
import {
  KIND_LABEL,
  REQUEST_KINDS,
  RETURN_STEPS_PARTS,
  STATUS_TEXT,
  TICKET_FAILED,
  canWithdraw,
  doneBanner,
  orderNumber,
  payloadFrom,
  needsTicket,
  orderShipped,
  orderState,
  sendRequest,
  ticketFor,
  updateRequest,
  viewOrder,
  type OrderView,
  type RequestKind,
} from '~/lib/orders/self-service';
import {supportDeps, supportReady} from '~/lib/support/server';
import {ACCEPT, MAX_FILES, extractAttachments} from '~/lib/support/uploads';
import '../styles/routes/account.css';

/**
 * /account/orders/<order number>: one order of the signed-in customer with what they can change themselves
 * (docs/accounts.md "Order self-service"). Shopify-account mode: the incutec app checks the order is this customer's,
 * says what is allowed and makes every change (customer API); this route only shows and forwards. Without the app
 * the page says changes are not available online. App mode keeps its own order page.
 */

type Offered = Array<{sku: string; title: string; price: number; currency: string}>;
/**
 * `notice`: why there is no view the customer may read (not imported yet, too many calls). `offered`: what "Order more"
 * can put in the cart.
 */
type Loaded = {view: OrderView | null; number: string; offered: Offered; notice: string | null};

async function load(request: Request, context: Route.LoaderArgs['context'], param: string) {
  const {env, catalog} = context;
  if (appCommerceEnabled(env)) throw redirect('/shop/order', 301);
  if (!accountsEnabled(env)) throw legacyAccountResponse(`orders/${param}`, env);
  const session = await readSession(env.SUPPORT_DB, request);
  if (!session) {
    const headers = new Headers({'Cache-Control': 'no-store'});
    if (hasSessionCookie(request)) headers.append('Set-Cookie', clearSessionCookie());
    throw redirect(`/account/login?return_to=${encodeURIComponent(`/account/orders/${param}`)}`, {headers});
  }
  const notFound = () => new Response('Not found', {status: 404, headers: accountHeaders()});
  const number = orderNumber(param);
  if (!number) throw notFound();
  const email = await sessionEmail(request, env);
  if (!email) throw redirect(`/account/login?return_to=${encodeURIComponent(`/account/orders/${number}`)}`);
  // The customer's own Shopify order list (the 5 newest): the order's id for the app.
  const account = await readCustomerAccount(env, session.shopifyGid, CAMPAIGN).catch(() => null);
  const orderId = account?.orders.find((o) => orderNumber(o.name) === number)?.id ?? '';
  const out = await viewOrder(env, email, number, fetch, orderId);
  // Unknown and foreign orders answer the same 404; an app that cannot be reached shows the page without actions.
  if (!out.ok && out.code === 'not_found') throw notFound();
  const view = out.ok ? out.data : null;
  // Not imported yet, or too many calls: the app's own words. Anything else: the page without actions.
  const notice = !out.ok && (out.code === 'not_ready' || out.code === 'rate_limited') ? out.message : null;
  const reason = out.ok ? '' : out.message;
  // "Order more": while the order has not shipped and the shop takes orders. What the cart's add takes: no sold-out
  // variant, and no buy-now-only board while preorders run.
  let offered: Offered = [];
  if (view?.allowed.address && checkoutOpen(env)) {
    const c = await catalog.forBuyer().catch(() => null);
    const preorders = c ? catalogHasPreorders(c) : false;
    offered = (c?.products ?? []).flatMap((p) =>
      p.variants
        .filter((v) => v.availability !== 'sold_out' && v.sku && !(preorders && isBuyNowOnly(preorderView(v) ?? v)))
        .map((v) => ({sku: v.sku, title: v.title && v.title !== 'Default Title' ? `${p.title}, ${v.title}` : p.title, price: v.price, currency: v.currency})),
    );
  }
  return {session, email, reason, orderId, loaded: {view, number, offered, notice} satisfies Loaded};
}

export async function loader({request, context, params}: Route.LoaderArgs) {
  const {session, loaded} = await load(request, context, params.order);
  const headers = new Headers({'Cache-Control': 'no-store'});
  if (session.refreshCookie) headers.append('Set-Cookie', session.refreshCookie);
  const q = new URL(request.url).searchParams;
  // Copy only: the banner reads the request's real status and note from the app's view when it has the id.
  const done = {kind: q.get('done'), status: q.get('status'), repeat: q.get('repeat') === '1', id: q.get('req')};
  return data({...loaded, done}, {headers});
}

/** `values`: what the customer typed, so a refused form comes back filled in (with JavaScript off the page reloads). */
type ActionResult = {intent: string; error: string; values?: Record<string, string>};

/** The text fields of a sent form, to fill it in again after a refusal (never the photos). */
const typed = (form: FormData) => Object.fromEntries([...form.entries()].filter((e): e is [string, string] => typeof e[1] === 'string' && e[0] !== 'intent'));

/**
 * After a refused form the page reads the order again when the app said the order changed meanwhile (409: another tab,
 * a request taken back, the order shipped), so it shows what is possible now. React Router skips that by default.
 */
export function shouldRevalidate({actionStatus, defaultShouldRevalidate}: ShouldRevalidateFunctionArgs) {
  return actionStatus === 409 ? true : defaultShouldRevalidate;
}

const httpStatus = (code: string) => (code === 'invalid' ? 400 : code === 'not_found' ? 404 : code === 'rate_limited' ? 429 : code === 'conflict' ? 409 : 503);

export async function action({request, context, params}: Route.ActionArgs) {
  const {env} = context;
  if (request.method !== 'POST' || !sameOrigin(request)) return new Response('Forbidden', {status: 403, headers: accountHeaders()});
  const {email, reason, orderId, loaded} = await load(request, context, params.order);
  const {view, number} = loaded;
  const back = (done: string, request?: {id: string; status: string}, repeat = false) => {
    const q = new URLSearchParams({done});
    if (request) {
      q.set('req', request.id);
      q.set('status', request.status);
    }
    if (repeat) q.set('repeat', '1');
    return redirectTo(`/account/orders/${number}?${q}`, [], 303);
  };
  if (!view) return data<ActionResult>({intent: 'form', error: reason}, {status: 503});
  const form = await request.formData();
  const intent = String(form.get('intent') ?? '');
  if (intent === 'withdraw-request') {
    const out = await updateRequest(env, email, String(form.get('id') ?? ''), 'withdraw');
    if (out.ok) return back('withdrawn');
    // The app's words: already being worked on, or closed meanwhile; the page then reads the request again.
    return data<ActionResult>({intent: 'form', error: out.message}, {status: httpStatus(out.code)});
  }
  if (!(REQUEST_KINDS as readonly string[]).includes(intent)) return new Response('Bad Request', {status: 400, headers: accountHeaders()});
  const kind = intent as RequestKind;
  const payload = payloadFrom(kind, form, view)!;
  let files: Awaited<ReturnType<typeof extractAttachments>> | null = null;
  if (kind === 'warranty') {
    files = await extractAttachments(form, 'photos');
    if (!files.ok) return data<ActionResult>({intent, error: `Photo ${files.file ?? ''} could not be used (${files.problem}).`.replace('  ', ' '), values: typed(form)}, {status: 400});
    payload.photos = files.files.length;
  }
  const out = await sendRequest(env, email, number, kind, payload, fetch, orderId);
  if (!out.ok) {
    return data<ActionResult>({intent, error: out.message, values: typed(form)}, {status: httpStatus(out.code)});
  }
  // The request the app answered, a repeat included: a warranty claim or return still without its ticket gets it now.
  if (needsTicket(out.data.request)) {
    const support = supportReady(env) ? supportDeps(env, new URL(request.url).origin, context.waitUntil?.bind(context)) : undefined;
    const opened = await ticketFor(env, support, email, view, out.data.request, payload, files?.ok ? files.files : []);
    if (!opened) return data<ActionResult>({intent, error: TICKET_FAILED, values: typed(form)}, {status: 502});
  }
  return back(kind, out.data.request, out.data.repeat);
}

export function meta() {
  return [{title: 'Your order | OpenDrone'}, {name: 'robots', content: 'noindex'}];
}

const REGION = typeof Intl !== 'undefined' && 'DisplayNames' in Intl ? new Intl.DisplayNames(['en'], {type: 'region'}) : null;
/** "BE" -> "Belgium"; the code itself when the name is unknown. */
const countryName = (code: string) => {
  try {
    return (code && REGION?.of(code)) || code;
  } catch {
    return code;
  }
};
const day = (iso: string) => (iso ? new Date(iso).toLocaleDateString('en-GB', {day: 'numeric', month: 'long', year: 'numeric'}) : '');
/** Today and the order's day as YYYY-MM-DD, the bounds of the warranty claim's date. */
const ymd = (d: Date) => d.toISOString().slice(0, 10);

const money = (minor: number, currency: string) =>
  currency ? new Intl.NumberFormat('en-IE', {style: 'currency', currency}).format(minor / 100) : '';

function FormError({result, intent}: {result?: ActionResult; intent: string}) {
  return result?.intent === intent ? (
    <p className="order-ss-error" role="alert">
      {result.error}
    </p>
  ) : null;
}

/** What "Order more" says when the cart did not take the items and gave no reason the customer may read. */
const ORDER_MORE_FAILED = 'We could not add these to your cart. Try again in a minute.';

/**
 * "Order more": a new order of its own through the shop's cart, with its own payment and shipping. Support can put
 * both orders in one parcel when the customer asks. With JavaScript the add runs in the background and a refusal
 * (sold out, a buy-now board while preorders run) shows here in the cart's own words, instead of a bare error page;
 * on success the cart opens.
 */
function OrderMore({offered, supportLink}: {offered: Offered; supportLink: string}) {
  const [qty, setQty] = useState<Record<string, number>>({});
  // The cart add runs in the page's script: with JavaScript off the form says so instead of a button that stays grey.
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const lines = Object.entries(qty)
    .filter(([, q]) => q > 0)
    .map(([sku, q]) => `${sku}:${q}`)
    .join(',');
  return (
    <details className="details-toggle order-ss-action">
      <summary className="details-toggle-summary">Order more</summary>
      <form
        method="post"
        action="/api/shopify/cart"
        className="details-toggle-body order-ss-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (adding || !lines) return;
          setAdding(true);
          setError(null);
          postCart('/api/shopify/cart', [
            ['intent', 'add'],
            ['lines', lines],
          ])
            .then(() => window.location.assign('/cart'))
            .catch((caught: unknown) => {
              setAdding(false);
              const refused = caught instanceof CartAddError && (caught.status === 400 || caught.status === 409) && caught.message.length > 0 && caught.message.length < 400;
              setError(refused ? caught.message : ORDER_MORE_FAILED);
            });
        }}
      >
        <input type="hidden" name="intent" value="add" />
        <input type="hidden" name="lines" value={lines} />
        <p>This is a new order with its own payment and shipping.</p>
        <ul className="order-ss-add">
          {offered.map((o) => (
            <li key={o.sku}>
              <label>
                <span>{o.title}</span>
                <span className="order-ss-price">{new Intl.NumberFormat('en-IE', {style: 'currency', currency: o.currency}).format(o.price)}</span>
                <input
                  type="number"
                  min={0}
                  max={10}
                  defaultValue={0}
                  inputMode="numeric"
                  aria-label={`Quantity of ${o.title}`}
                  onChange={(e) => setQty((q) => ({...q, [o.sku]: Math.max(0, Math.min(10, Math.trunc(Number(e.target.value) || 0)))}))}
                />
              </label>
            </li>
          ))}
        </ul>
        {error ? (
          <p className="order-ss-error" role="alert">
            {error}
          </p>
        ) : null}
        {ready ? (
          <button type="submit" className="account-hub-btn" disabled={!lines || adding}>
            Go to the cart
          </button>
        ) : (
          <noscript>
            <p className="order-ss-note">
              Ordering from here needs JavaScript. Turn it on, or order in the <Link to="/products">shop</Link>.
            </p>
          </noscript>
        )}
        <p className="order-ss-note">
          Want it in one parcel with this order? <Link to={supportLink}>Ask us through support</Link>.
        </p>
      </form>
    </details>
  );
}

export default function AccountOrder() {
  const {view, number, offered, done, notice} = useLoaderData<typeof loader>();
  const result = useActionData<typeof action>() as ActionResult | undefined;
  const busy = useNavigation().state !== 'idle';
  const ticketLink = `/support?topic=order&order=${encodeURIComponent(`#${number}`)}`;

  if (!view) {
    return (
      <div className="page-shell sp-page account-hub order-ss">
        <p className="order-ss-back">
          <Link to="/account">Back to my account</Link>
        </p>
        <h1 className="page-title account-hub-title">Order #{number}</h1>
        <section className="account-hub-block">
          {notice ? (
            <p className="account-dashboard-card-lede" role="status">
              {notice}
            </p>
          ) : (
            <p className="account-dashboard-card-lede">
              You cannot change this order online right now. Try again later, or <Link to={ticketLink}>open a support ticket</Link>.
            </p>
          )}
        </section>
      </div>
    );
  }
  const {order, allowed, requests, swap} = view;
  const a = order.ship_to;
  const kinds = REQUEST_KINDS.filter((k) => allowed[k]);
  const banner = doneBanner(done.kind, done.status, done.repeat, done.id ? requests.find((r) => r.id === done.id) : undefined);
  // A refused form opens again with what was typed; a refusal for a form that is gone now (the order changed) shows on top.
  const failed = (k: string) => result?.intent === k || undefined;
  const v = (k: string, fallback = '') => (result?.values && k in result.values ? result.values[k] : fallback);
  const topError = result && (result.intent === 'form' || !kinds.includes(result.intent as RequestKind)) ? {...result, intent: 'form'} : undefined;
  const state = orderState(order);
  const lineText = (l: (typeof order.lines)[number]) => `${l.quantity} x ${l.title}${l.variant ? `, ${l.variant}` : ''}`;

  return (
    <div className="page-shell sp-page account-hub order-ss">
      <p className="order-ss-back">
        <Link to="/account">Back to my account</Link>
      </p>
      <h1 className="page-title account-hub-title">Order {order.number}</h1>
      {banner ? (
        <p className="order-ss-done" role="status">
          {banner}
        </p>
      ) : null}
      <FormError result={topError} intent="form" />

      <section className="account-hub-block">
        <p className="order-ss-address order-ss-state">
          {[day(order.created) ? `Placed ${day(order.created)}` : '', state].filter(Boolean).join('. ')}
        </p>
        <ul className="order-ss-lines">
          {order.lines.map((l) => (
            <li key={l.id}>{lineText(l)}</li>
          ))}
        </ul>
        <p className="order-ss-total">Total {money(order.total_minor, order.currency)}</p>
        {a.address1 ? (
          <p className="order-ss-address">
            {orderShipped(order) ? 'Shipped to' : 'Ships to'} {[a.first_name, a.last_name].filter(Boolean).join(' ')}, {a.address1}
            {a.address2 ? `, ${a.address2}` : ''}, {a.zip} {a.city}, {countryName(a.country)}
          </p>
        ) : null}

      </section>

      {requests.length ? (
        <section className="account-hub-block">
          <h2 className="account-hub-panel-title">Your requests</h2>
          <ul className="order-ss-requests">
            {requests.map((r) => (
              <li key={r.id}>
                <strong>{KIND_LABEL[r.kind] ?? r.kind}</strong>
                <span className="account-hub-status">{STATUS_TEXT[r.status] ?? r.status}</span>
                {r.note ? <span className="order-ss-note">{r.note}</span> : null}
                {r.kind === 'withdrawal' && r.status === 'requested' ? (
                  <span className="order-ss-note">
                    {RETURN_STEPS_PARTS[0]}<Link to="/en/algemene-voorwaarden">terms</Link>{RETURN_STEPS_PARTS[1]}
                  </span>
                ) : null}
                {r.ticket ? <Link to="/support/find">Ticket {r.ticket}</Link> : null}
                {canWithdraw(r) ? (
                  <Form method="post" className="order-ss-inline">
                    <input type="hidden" name="intent" value="withdraw-request" />
                    <input type="hidden" name="id" value={r.id} />
                    <button type="submit" className="account-dashboard-card-link" disabled={busy}>
                      Take this request back
                    </button>
                  </Form>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section className="account-hub-block">
        <h2 className="account-hub-panel-title">Change this order</h2>
        {kinds.length === 0 ? <p className="account-dashboard-card-lede">Nothing on this order can be changed here right now.</p> : null}

        {allowed.address ? (
          <details className="details-toggle order-ss-action" open={failed('address')}>
            <summary className="details-toggle-summary">{KIND_LABEL.address}</summary>
            <Form method="post" className="details-toggle-body order-ss-form">
              <input type="hidden" name="intent" value="address" />
              <p>The new address must be in the same country. Price, shipping and VAT stay the same.</p>
              <label>
                Full name
                <input name="name" required maxLength={120} defaultValue={v('name', [a.first_name, a.last_name].filter(Boolean).join(' '))} autoComplete="name" />
              </label>
              <label>
                Company (optional)
                <input name="company" maxLength={80} defaultValue={v('company', a.company)} autoComplete="organization" />
              </label>
              <label>
                Address
                <input name="address1" required maxLength={100} defaultValue={v('address1', a.address1)} autoComplete="address-line1" />
              </label>
              <label>
                Address line 2 (optional)
                <input name="address2" maxLength={100} defaultValue={v('address2', a.address2)} autoComplete="address-line2" />
              </label>
              <label>
                Postal code
                <input name="zip" required maxLength={12} defaultValue={v('zip', a.zip)} autoComplete="postal-code" />
              </label>
              <label>
                City
                <input name="city" required maxLength={60} defaultValue={v('city', a.city)} autoComplete="address-level2" />
              </label>
              <label>
                Phone (optional)
                <input name="phone" type="tel" maxLength={20} defaultValue={v('phone', a.phone)} autoComplete="tel" />
              </label>
              <FormError result={result} intent="address" />
              <button type="submit" className="account-hub-btn" disabled={busy}>
                Save the new address
              </button>
            </Form>
          </details>
        ) : null}

        {offered.length ? <OrderMore offered={offered} supportLink={ticketLink} /> : null}

        {allowed.swap ? (
          <details className="details-toggle order-ss-action" open={failed('swap')}>
            <summary className="details-toggle-summary">{KIND_LABEL.swap}</summary>
            <Form method="post" className="details-toggle-body order-ss-form">
              <input type="hidden" name="intent" value="swap" />
              <p>Only versions at the same price are shown. We check stock first; this page shows the outcome.</p>
              {order.lines
                .filter((l) => (swap[l.id] ?? []).length)
                .map((l) => (
                  <fieldset key={l.id}>
                    <legend>
                      {l.title}
                      {l.variant ? `, now ${l.variant}` : ''}
                    </legend>
                    {(swap[l.id] ?? []).map((o) => (
                      <label key={o.id} className="order-ss-radio">
                        <input type="radio" name="swapChoice" value={`${l.id}::${o.id}`} required />
                        {o.title}
                      </label>
                    ))}
                  </fieldset>
                ))}
              <FormError result={result} intent="swap" />
              <button type="submit" className="account-hub-btn" disabled={busy}>
                Ask for the swap
              </button>
            </Form>
          </details>
        ) : null}

        {allowed.cancel ? (
          <details className="details-toggle order-ss-action" open={failed('cancel')}>
            <summary className="details-toggle-summary">{KIND_LABEL.cancel}</summary>
            <Form method="post" className="details-toggle-body order-ss-form">
              <input type="hidden" name="intent" value="cancel" />
              <p>
                We cancel the order and refund {money(order.total_minor, order.currency)} to {order.payment_method || 'the way you paid'}. We check the
                refund first. It usually arrives within a few working days.
              </p>
              <label>
                Reason (optional)
                <textarea name="reason" maxLength={500} rows={3} defaultValue={v('reason')} />
              </label>
              <FormError result={result} intent="cancel" />
              <button type="submit" className="account-hub-btn order-ss-danger" disabled={busy}>
                Cancel my preorder
              </button>
            </Form>
          </details>
        ) : null}

        {allowed.withdrawal ? (
          <details className="details-toggle order-ss-action" open={failed('withdrawal')}>
            <summary className="details-toggle-summary">{KIND_LABEL.withdrawal}</summary>
            <Form method="post" className="details-toggle-body order-ss-form">
              <input type="hidden" name="intent" value="withdrawal" />
              <p>You can return items within 14 days of delivery without a reason. Choose what you send back.</p>
              {order.lines.map((l) => (
                <div key={l.id} className="order-ss-return-line">
                  <label className="order-ss-radio">
                    <input type="checkbox" name="lineIds" value={l.id} />
                    {lineText(l)}
                  </label>
                  {l.quantity > 1 ? (
                    <label className="order-ss-qty">
                      How many
                      <select name={`qty-${l.id}`} defaultValue={String(l.quantity)}>
                        {Array.from({length: l.quantity}, (_, i) => i + 1).map((n) => (
                          <option key={n} value={n}>
                            {n}
                          </option>
                        ))}
                      </select>
                    </label>
                  ) : null}
                </div>
              ))}
              <label>
                Anything to add (optional)
                <textarea name="remarks" maxLength={1000} rows={3} defaultValue={v('remarks')} />
              </label>
              <p className="order-ss-note">
                Then pack the items, send them to the return address in the <Link to="/en/algemene-voorwaarden">terms</Link>, and keep the proof of
                shipping. We refund within 14 days of receiving the parcel or that proof.
              </p>
              <FormError result={result} intent="withdrawal" />
              <button type="submit" className="account-hub-btn" disabled={busy}>
                Send my return
              </button>
            </Form>
          </details>
        ) : null}

        {allowed.warranty ? (
          <details className="details-toggle order-ss-action" open={failed('warranty')}>
            <summary className="details-toggle-summary">{KIND_LABEL.warranty}</summary>
            <Form method="post" encType="multipart/form-data" className="details-toggle-body order-ss-form">
              <input type="hidden" name="intent" value="warranty" />
              <label>
                Item
                <select name="lineId" required defaultValue={v('lineId')}>
                  <option value="" disabled>
                    Choose the item
                  </option>
                  {order.lines.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.title}
                      {l.variant ? `, ${l.variant}` : ''}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                What goes wrong
                <textarea name="problem" required minLength={20} maxLength={2000} rows={5} defaultValue={v('problem')} />
              </label>
              <label>
                When did it start
                <input type="date" name="since" required min={order.created.slice(0, 10)} max={ymd(new Date())} defaultValue={v('since')} />
              </label>
              <label>
                What did you try (optional)
                <textarea name="tried" maxLength={1000} rows={3} defaultValue={v('tried')} />
              </label>
              <label>
                Photos (up to {MAX_FILES})
                <input type="file" name="photos" multiple accept={ACCEPT} />
              </label>
              <FormError result={result} intent="warranty" />
              <button type="submit" className="account-hub-btn" disabled={busy}>
                Send my claim
              </button>
            </Form>
          </details>
        ) : null}
        <p className="order-ss-note">
          Something else, or an option you expected is not here? <Link to={ticketLink}>Open a support ticket</Link>.
        </p>
      </section>
    </div>
  );
}
