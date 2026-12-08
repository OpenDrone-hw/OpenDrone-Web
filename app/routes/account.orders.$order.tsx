import {data, Form, Link, redirect, useActionData, useLoaderData, useNavigation} from 'react-router';
import type {Route} from './+types/account.orders.$order';
import {accountHeaders, accountsEnabled, redirectTo, sameOrigin} from '~/lib/accounts/config';
import {clearSessionCookie, hasSessionCookie, readSession} from '~/lib/accounts/sessions';
import {legacyAccountResponse} from '~/lib/accounts/legacy';
import {appCommerceEnabled} from '~/lib/commerce/app-api';
import {sessionEmail} from '~/lib/commerce/customer-invoices';
import {
  KIND_LABEL,
  REQUEST_KINDS,
  STATUS_TEXT,
  doneBanner,
  orderNumber,
  shipsTogether,
  payloadFrom,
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
/** `notice`: why there is no view the customer may read (the app has not imported the order yet). */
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
  const out = await viewOrder(env, email, number);
  // Unknown and foreign orders answer the same 404; an app that cannot be reached shows the page without actions.
  if (!out.ok && out.code === 'not_found') throw notFound();
  const view = out.ok ? out.data : null;
  const notice = !out.ok && out.code === 'not_ready' ? out.message : null;
  let offered: Offered = [];
  if (view?.allowed.add) {
    const c = await catalog.forBuyer().catch(() => null);
    offered = (c?.products ?? []).flatMap((p) =>
      p.variants
        .filter((v) => v.availability !== 'sold_out' && v.sku)
        .map((v) => ({sku: v.sku, title: v.title && v.title !== 'Default Title' ? `${p.title}, ${v.title}` : p.title, price: v.price, currency: v.currency})),
    );
  }
  return {session, email, loaded: {view, number, offered, notice} satisfies Loaded};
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

type ActionResult = {intent: string; error: string};

export async function action({request, context, params}: Route.ActionArgs) {
  const {env} = context;
  if (request.method !== 'POST' || !sameOrigin(request)) return new Response('Forbidden', {status: 403, headers: accountHeaders()});
  const {email, loaded} = await load(request, context, params.order);
  const {view, number, offered, notice} = loaded;
  const back = (done: string, request?: {id: string; status: string}, repeat = false) => {
    const q = new URLSearchParams({done});
    if (request) {
      q.set('req', request.id);
      q.set('status', request.status);
    }
    if (repeat) q.set('repeat', '1');
    return redirectTo(`/account/orders/${number}?${q}`, [], 303);
  };
  if (!view) return data<ActionResult>({intent: 'form', error: notice ?? 'This cannot be done online right now. Try again in a minute, or open a support ticket.'}, {status: 503});
  const form = await request.formData();
  const intent = String(form.get('intent') ?? '');
  if (intent === 'withdraw-request') {
    const out = await updateRequest(env, email, String(form.get('id') ?? ''), 'withdraw');
    return back(out.ok ? 'withdrawn' : 'too-late');
  }
  if (!(REQUEST_KINDS as readonly string[]).includes(intent)) return new Response('Bad Request', {status: 400, headers: accountHeaders()});
  const kind = intent as RequestKind;
  const payload = payloadFrom(kind, form, view, offered.map((o) => o.sku))!;
  let files: Awaited<ReturnType<typeof extractAttachments>> | null = null;
  if (kind === 'warranty') {
    files = await extractAttachments(form, 'photos');
    if (!files.ok) return data<ActionResult>({intent, error: `Photo ${files.file ?? ''} could not be used (${files.problem}).`.replace('  ', ' ')}, {status: 400});
    payload.photos = files.files.length;
  }
  const out = await sendRequest(env, email, number, kind, payload);
  if (!out.ok) {
    const status = out.code === 'invalid' ? 400 : out.code === 'rate_limited' ? 429 : out.code === 'conflict' ? 409 : 503;
    return data<ActionResult>({intent, error: out.message}, {status});
  }
  if (kind === 'warranty' || kind === 'withdrawal') {
    const support = supportReady(env) ? supportDeps(env, new URL(request.url).origin, context.waitUntil?.bind(context)) : undefined;
    await ticketFor(env, support, email, view, out.data.request, payload, files?.ok ? files.files : []);
  }
  return back(kind, out.data.request, out.data.repeat);
}

export function meta() {
  return [{title: 'Your order | OpenDrone'}, {name: 'robots', content: 'noindex'}];
}

const money = (minor: number, currency: string) =>
  currency ? new Intl.NumberFormat('en-IE', {style: 'currency', currency}).format(minor / 100) : '';

function FormError({result, intent}: {result?: ActionResult; intent: string}) {
  return result?.intent === intent ? (
    <p className="order-ss-error" role="alert">
      {result.error}
    </p>
  ) : null;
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
              Changes to this order cannot be made online right now. Try again later, or <Link to={ticketLink}>open a support ticket</Link>.
            </p>
          )}
        </section>
      </div>
    );
  }
  const {order, allowed, requests, swap} = view;
  const a = order.ship_to;
  const kinds = REQUEST_KINDS.filter((k) => allowed[k]);
  const together = shipsTogether(order);
  const banner = doneBanner(done.kind, done.status, done.repeat, done.id ? requests.find((r) => r.id === done.id) : undefined);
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
      <FormError result={result} intent="form" />

      <section className="account-hub-block">
        <ul className="order-ss-lines">
          {order.lines.map((l) => (
            <li key={l.id}>{lineText(l)}</li>
          ))}
        </ul>
        <p className="order-ss-total">Total {money(order.total_minor, order.currency)}</p>
        {a.address1 ? (
          <p className="order-ss-address">
            Ships to {[a.first_name, a.last_name].filter(Boolean).join(' ')}, {a.address1}
            {a.address2 ? `, ${a.address2}` : ''}, {a.zip} {a.city}, {a.country}
          </p>
        ) : null}
        {together.shipsWith ? (
          <p className="order-ss-note">
            These items ship with <Link to={`/account/orders/${together.shipsWith}`}>order #{together.shipsWith}</Link>. Make changes on that order.
          </p>
        ) : null}
        {together.addOns.length ? (
          <p className="order-ss-note">
            Ships with this order:{' '}
            {together.addOns.map((n, i) => (
              <span key={n}>
                {i ? ', ' : ''}
                <Link to={`/account/orders/${n}`}>#{n}</Link>
              </span>
            ))}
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
                {r.ticket ? <Link to="/support/find">Ticket {r.ticket}</Link> : null}
                {r.status === 'requested' ? (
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
        {kinds.length === 0 && !together.shipsWith ? (
          <p className="account-dashboard-card-lede">
            Nothing can be changed on this order here right now. For anything else, <Link to={ticketLink}>open a support ticket</Link>.
          </p>
        ) : null}

        {allowed.address ? (
          <details className="details-toggle order-ss-action">
            <summary className="details-toggle-summary">{KIND_LABEL.address}</summary>
            <Form method="post" className="details-toggle-body order-ss-form">
              <input type="hidden" name="intent" value="address" />
              <p>The new address has to be in the same country, so price, shipping and VAT stay the same.</p>
              <label>
                Full name
                <input name="name" required maxLength={120} defaultValue={[a.first_name, a.last_name].filter(Boolean).join(' ')} autoComplete="name" />
              </label>
              <label>
                Company (optional)
                <input name="company" maxLength={80} defaultValue={a.company} autoComplete="organization" />
              </label>
              <label>
                Address
                <input name="address1" required maxLength={100} defaultValue={a.address1} autoComplete="address-line1" />
              </label>
              <label>
                Address line 2 (optional)
                <input name="address2" maxLength={100} defaultValue={a.address2} autoComplete="address-line2" />
              </label>
              <label>
                Postal code
                <input name="zip" required maxLength={12} defaultValue={a.zip} autoComplete="postal-code" />
              </label>
              <label>
                City
                <input name="city" required maxLength={60} defaultValue={a.city} autoComplete="address-level2" />
              </label>
              <label>
                Phone (optional)
                <input name="phone" maxLength={20} defaultValue={a.phone} autoComplete="tel" />
              </label>
              <FormError result={result} intent="address" />
              <button type="submit" className="account-hub-btn" disabled={busy}>
                Save the new address
              </button>
            </Form>
          </details>
        ) : null}

        {allowed.add && offered.length ? (
          <details className="details-toggle order-ss-action">
            <summary className="details-toggle-summary">{KIND_LABEL.add}</summary>
            <Form method="post" className="details-toggle-body order-ss-form">
              <input type="hidden" name="intent" value="add" />
              <p>
                The extra items become a second order that ships together with this one, at today&rsquo;s price and without extra shipping. You get a
                payment link by mail.
              </p>
              <ul className="order-ss-add">
                {offered.map((o) => (
                  <li key={o.sku}>
                    <label>
                      <span>{o.title}</span>
                      <span className="order-ss-price">{new Intl.NumberFormat('en-IE', {style: 'currency', currency: o.currency}).format(o.price)}</span>
                      <input type="number" name={`qty:${o.sku}`} min={0} max={10} defaultValue={0} inputMode="numeric" aria-label={`Quantity of ${o.title}`} />
                    </label>
                  </li>
                ))}
              </ul>
              <FormError result={result} intent="add" />
              <button type="submit" className="account-hub-btn" disabled={busy}>
                Add to my order
              </button>
            </Form>
          </details>
        ) : null}

        {allowed.swap ? (
          <details className="details-toggle order-ss-action">
            <summary className="details-toggle-summary">{KIND_LABEL.swap}</summary>
            <Form method="post" className="details-toggle-body order-ss-form">
              <input type="hidden" name="intent" value="swap" />
              <p>We check stock and batch first and confirm by mail. Only versions at the same price are shown.</p>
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
          <details className="details-toggle order-ss-action">
            <summary className="details-toggle-summary">{KIND_LABEL.cancel}</summary>
            <Form method="post" className="details-toggle-body order-ss-form">
              <input type="hidden" name="intent" value="cancel" />
              <p>
                We cancel the order and refund {money(order.total_minor, order.currency)} to {order.payment_method || 'the way you paid'}. Our team checks
                the refund first; it usually arrives within a few working days.
              </p>
              <label>
                Reason (optional)
                <textarea name="reason" maxLength={500} rows={3} />
              </label>
              <FormError result={result} intent="cancel" />
              <button type="submit" className="account-hub-btn order-ss-danger" disabled={busy}>
                Cancel my preorder
              </button>
            </Form>
          </details>
        ) : null}

        {allowed.withdrawal ? (
          <details className="details-toggle order-ss-action">
            <summary className="details-toggle-summary">{KIND_LABEL.withdrawal}</summary>
            <Form method="post" className="details-toggle-body order-ss-form">
              <input type="hidden" name="intent" value="withdrawal" />
              <p>You can return items within 14 days of delivery without a reason. Choose what you send back.</p>
              {order.lines.map((l) => (
                <label key={l.id} className="order-ss-radio">
                  <input type="checkbox" name="lineIds" value={l.id} />
                  {lineText(l)}
                </label>
              ))}
              <label>
                Remarks (optional)
                <textarea name="remarks" maxLength={1000} rows={3} />
              </label>
              <p className="order-ss-note">
                After you send this: pack the items, send them to the return address in the <Link to="/en/algemene-voorwaarden">terms</Link> and keep the
                proof of shipping. We refund within 14 days of getting the parcel or that proof.
              </p>
              <FormError result={result} intent="withdrawal" />
              <button type="submit" className="account-hub-btn" disabled={busy}>
                Send my withdrawal
              </button>
            </Form>
          </details>
        ) : null}

        {allowed.warranty ? (
          <details className="details-toggle order-ss-action">
            <summary className="details-toggle-summary">{KIND_LABEL.warranty}</summary>
            <Form method="post" encType="multipart/form-data" className="details-toggle-body order-ss-form">
              <input type="hidden" name="intent" value="warranty" />
              <label>
                Item
                <select name="lineId" required defaultValue="">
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
                <textarea name="problem" required minLength={20} maxLength={2000} rows={5} />
              </label>
              <label>
                When did it start
                <input type="date" name="since" required />
              </label>
              <label>
                What did you try (optional)
                <textarea name="tried" maxLength={1000} rows={3} />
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
      </section>
    </div>
  );
}
