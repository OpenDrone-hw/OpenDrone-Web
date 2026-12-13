import {data, Form, Link, redirect, useActionData, useNavigation} from 'react-router';
import type {Route} from './+types/account.link-order';
import {accountHeaders, accountsEnabled, redirectTo, sameOrigin} from '~/lib/accounts/config';
import {readSession} from '~/lib/accounts/sessions';
import {legacyAccountResponse} from '~/lib/accounts/legacy';
import {appCommerceEnabled} from '~/lib/commerce/app-api';
import {sessionEmail} from '~/lib/commerce/customer-invoices';
import {LINK_LIMITED, finishLink, linkAllowed, orderNumber, selfServiceLive, startLink} from '~/lib/orders/self-service';
import {createStore} from '~/lib/support/store';
import '../styles/routes/account.css';

/**
 * /account/link-order: add an order placed with another email (PayPal checkout, a company mailbox) to the signed-in
 * account. A 6-digit code goes to the order's email; entering it proves the customer reads that mailbox
 * (docs/accounts.md "Order self-service"). The incutec app sends the code and stores the link (customer API); the
 * answer never says whether an order number exists. While the app's customer API is not live this page is not there (404).
 */
async function sessionOr(request: Request, context: Route.LoaderArgs['context']) {
  const {env} = context;
  if (appCommerceEnabled(env)) throw redirect('/account', 302);
  if (!accountsEnabled(env)) throw legacyAccountResponse('', env);
  // Only while the app's customer API is live (customer.status), not merely configured here.
  if (!(await selfServiceLive(env, {defer: context.waitUntil?.bind(context)}))) throw new Response('Not found', {status: 404, headers: accountHeaders()});
  const session = await readSession(env.SUPPORT_DB, request);
  const email = session ? await sessionEmail(request, env) : null;
  if (!session || !email) throw redirect('/account/login?return_to=%2Faccount%2Flink-order');
  return email;
}

export async function loader({request, context}: Route.LoaderArgs) {
  await sessionOr(request, context);
  return data({}, {headers: {'Cache-Control': 'no-store'}});
}

type Result = {step: 'code'; number: string} | {step: 'number' | 'code'; error: string; number?: string};

export async function action({request, context}: Route.ActionArgs) {
  if (request.method !== 'POST' || !sameOrigin(request)) return new Response('Forbidden', {status: 403, headers: accountHeaders()});
  const email = await sessionOr(request, context);
  const form = await request.formData();
  const number = orderNumber(String(form.get('order') ?? ''));
  if (!number) return data<Result>({step: 'number', error: 'Enter the order number, for example #1234.'}, {status: 400});
  const {env} = context;
  const store = env.SUPPORT_DB ? createStore(env.SUPPORT_DB) : null;
  const secret = env.SUPPORT_SESSION_SECRET || env.SESSION_SECRET;
  if (form.get('intent') === 'code') {
    if (!(await linkAllowed(store, secret, 'finish', email, number))) return data<Result>({step: 'code', number, error: LINK_LIMITED}, {status: 429});
    // "123 456" or a pasted "123-456" counts: only the digits go to the app.
    const out = await finishLink(context.env, email, number, String(form.get('code') ?? '').replace(/\D/g, ''));
    if (!out.ok) return data<Result>({step: 'code', number, error: out.message}, {status: 400});
    return redirectTo(`/account/orders/${number}?done=linked`, [], 303);
  }
  if (!(await linkAllowed(store, secret, 'start', email, number))) return data<Result>({step: 'number', error: LINK_LIMITED}, {status: 429});
  const out = await startLink(context.env, email, number);
  if (!out.ok) return data<Result>({step: 'number', error: out.message}, {status: out.code === 'rate_limited' ? 429 : 400});
  return data<Result>({step: 'code', number});
}

export function meta() {
  return [{title: 'Add an order to your account | OpenDrone'}, {name: 'robots', content: 'noindex'}];
}

export default function LinkOrder() {
  const result = useActionData<typeof action>() as Result | undefined;
  const busy = useNavigation().state !== 'idle';
  const codeStep = result?.step === 'code';
  return (
    <div className="page-shell sp-page account-hub order-ss">
      <p className="order-ss-back"><Link to="/account">Back to my account</Link></p>
      <h1 className="page-title account-hub-title">Add an order to your account</h1>
      {codeStep ? (
        <Form method="post" className="account-hub-block order-ss-form">
          <input type="hidden" name="intent" value="code" />
          <input type="hidden" name="order" value={result.number ?? ''} />
          <p>If order #{result.number} exists, we sent a 6-digit code to the email address it was placed with. The code works for 15 minutes.</p>
          <label>Code<input name="code" inputMode="numeric" maxLength={9} required autoComplete="one-time-code" /></label>
          <p className="order-ss-note">Never share this code. Anyone with it can see and change this order. Nobody from OpenDrone asks for it.</p>
          {'error' in result ? <p className="order-ss-error" role="alert">{result.error}</p> : null}
          <button type="submit" className="account-hub-btn" disabled={busy}>Add the order</button>
        </Form>
      ) : null}
      {codeStep ? (
        <Form method="post" className="account-hub-block order-ss-form">
          <input type="hidden" name="intent" value="number" />
          <input type="hidden" name="order" value={result.number ?? ''} />
          <p>No mail, or the code expired?</p>
          <button type="submit" className="account-dashboard-card-link" disabled={busy}>Send a new code</button>
          <p><Link to="/account/link-order">Use another order number</Link></p>
        </Form>
      ) : (
        <Form method="post" className="account-hub-block order-ss-form">
          <input type="hidden" name="intent" value="number" />
          <p>Paid with another email, for example through PayPal or a company mailbox? Enter the order number. We send a code to the email the order was placed with.</p>
          <label>Order number<input name="order" required placeholder="#1234" maxLength={12} /></label>
          {result && 'error' in result ? <p className="order-ss-error" role="alert">{result.error}</p> : null}
          <button type="submit" className="account-hub-btn" disabled={busy}>Send me a code</button>
        </Form>
      )}
    </div>
  );
}
