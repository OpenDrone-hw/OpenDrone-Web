import {data, Link, redirect, useActionData, useLoaderData} from 'react-router';
import type {Route} from './+types/account.login';
import {accountsEnabled, safeReturnTo} from '~/lib/accounts/config';
import {identityProvider} from '~/lib/accounts/idp';
import {legacyAccountResponse} from '~/lib/accounts/legacy';
import {startLogin} from '~/lib/accounts/signin';
import {supportHeaders} from '~/lib/support/server';
import {appAccountsEnabled, codeAction, readAccount, sendLinkAction} from '~/lib/commerce/app-account';
import {SignInForm} from '~/components/commerce/account/AccountPages';
import '../styles/routes/account.css';

/**
 * GET /account/login?return_to=<path>: a notice first (signing in creates a
 * Shopify customer account holding the email address), then
 * `?go=1&return_to=` starts Shopify (or test IdP) sign-in. Legacy redirect
 * while ACCOUNTS_ENABLED is off.
 */
export const headers = supportHeaders;

export const meta: Route.MetaFunction = () => [{title: 'Sign in | OpenDrone'}, {name: 'robots', content: 'noindex, nofollow'}];

/** POST (app mode): `intent=code` spends the six digits, anything else mails a code and a link. The checkout posts here too. */
export async function action({request, context}: Route.ActionArgs) {
  if (!appAccountsEnabled(context.env)) throw new Response('Not found', {status: 404});
  if ((await request.clone().formData()).get('intent') === 'code') return codeAction(request, context.env);
  return sendLinkAction(request, context.env, import.meta.env.DEV);
}

export async function loader({request, context}: Route.LoaderArgs) {
  const {env} = context;
  if (appAccountsEnabled(env)) {
    const returnTo = safeReturnTo(new URL(request.url).searchParams.get('return_to') ?? '/account');
    if ((await readAccount(request, env)).account) throw redirect(returnTo);
    return data({appReturnTo: returnTo}, {headers: {'Cache-Control': 'no-store'}});
  }
  if (!accountsEnabled(env)) return legacyAccountResponse('login', env);
  const url = new URL(request.url);
  if (url.searchParams.get('go') === '1') return startLogin(request, env, identityProvider(env, request));
  const returnTo = safeReturnTo(url.searchParams.get('return_to'));
  return data(
    {continueUrl: `/account/login?go=1&return_to=${encodeURIComponent(returnTo)}`, chatfpv: returnTo.startsWith('/oauth/')},
    {headers: {'Cache-Control': 'no-store'}},
  );
}

export default function AccountLoginRoute() {
  // startLogin answers with plain text when sign-in is off or its server is down.
  const loaded = useLoaderData<typeof loader>() as ReturnType<typeof useLoaderData<typeof loader>> | string;
  const done = useActionData<typeof action>();
  if (typeof loaded === 'string') {
    return (
      <div className="page-shell sp-page">
        <header className="page-header">
          <h1 className="page-title">Sign in with your OpenDrone account</h1>
          <p className="page-description" role="alert">{loaded} You can always <Link to="/support">open a support ticket</Link>.</p>
        </header>
      </div>
    );
  }
  if ('appReturnTo' in loaded) {
    return <SignInForm returnTo={loaded.appReturnTo} sent={Boolean(done && 'sent' in done && done.sent)} email={done?.email ?? ''} problem={done?.problem ?? null} />;
  }
  const {continueUrl, chatfpv} = loaded;
  return (
    <div className="page-shell sp-page">
      <header className="page-header">
        <h1 className="page-title">Sign in with your OpenDrone account</h1>
        <p className="page-description">
          {chatfpv ? 'chatfpv.com asked you to sign in. ' : ''}One account for opendrone.be and chatfpv.com.
        </p>
      </header>
      <div className="sp-narrow account-login">
        <section className="account-login-cta">
          <a href={continueUrl} className="btn-primary account-login-submit">
            Continue to sign in
          </a>
        </section>

        <details className="details-toggle">
          <summary className="details-toggle-summary">How sign-in and your data work</summary>
          <div className="details-toggle-body">
            <p>
              Shopify, which runs our shop, signs you in with a one-time code sent to your email address. If you have no customer account yet,
              signing in creates a Shopify customer account that holds your email address. We add nothing else to it: no newsletter or marketing
              consent, and no ChatFPV conversations.
            </p>
            <p>
              chatfpv.com receives a separate account id, never your name, email address or Shopify customer id. While you are signed in, your
              ChatFPV conversations are kept for 12 months after the last message; you can export or delete them on your account page at any time.
            </p>
            <p>
              Details: <a href="/privacy">privacy policy</a>.
            </p>
          </div>
        </details>
      </div>
    </div>
  );
}
