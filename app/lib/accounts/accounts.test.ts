import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {describe, it} from 'node:test';
import {testD1} from '../support/testing.ts';
import {accountHeaders, safeReturnTo, testIdpActive, type AccountsEnv} from './config.ts';
import {b64url, pkceChallenge, randomToken, seal, unseal} from './crypto.ts';
import {identityProvider, type IdentityProvider} from './idp.ts';
import {createSession, readSession, SESSION_COOKIE, upsertAccount} from './sessions.ts';
import {customerGid, shopifyIdentityProvider, shopifyScope} from './shopify-idp.ts';
import {finishLogin, finishLogout, logout, OAUTH_COOKIE, startLogin} from './signin.ts';
import {issueTestCode, testIdentityProvider} from './test-idp.ts';

const STAGING = 'https://abc-opendrone-web-preview.sales-ee0.workers.dev';
const GID = 'gid://shopify/Customer/test-1';

async function env(extra: Partial<AccountsEnv> = {}): Promise<AccountsEnv> {
  const db = await testD1();
  assert.ok(db, 'node:sqlite required');
  return {
    ACCOUNTS_ENABLED: '1',
    SESSION_SECRET: 'session-secret',
    SESSION_ENC_KEY: 'enc-key',
    SUPPORT_DB: db,
    ...extra,
  };
}

/** A signed-in browser: account + session, returns the Cookie header. */
async function signedIn(e: AccountsEnv, gid = GID, idToken = ''): Promise<{cookie: string; sid: string}> {
  const accountId = await upsertAccount(e.SUPPORT_DB!, gid);
  const {cookieValue, sid} = await createSession(e.SUPPORT_DB!, e, accountId, idToken);
  return {cookie: `${SESSION_COOKIE}=${cookieValue}`, sid};
}

const verifier = () => randomToken(48);

describe('shopify scope', () => {
  it('asks for the minimal scope; the override accepts only known scopes with openid', () => {
    assert.equal(shopifyScope({}), 'openid email');
    assert.equal(shopifyScope({SHOPIFY_CUSTOMER_ACCOUNT_SCOPE: 'openid'}), 'openid');
    assert.equal(shopifyScope({SHOPIFY_CUSTOMER_ACCOUNT_SCOPE: ' openid  email customer-account-api:full '}), 'openid email customer-account-api:full');
    assert.equal(shopifyScope({SHOPIFY_CUSTOMER_ACCOUNT_SCOPE: 'email'}), 'openid email');
    assert.equal(shopifyScope({SHOPIFY_CUSTOMER_ACCOUNT_SCOPE: 'openid write_orders'}), 'openid email');
  });
});

describe('sign-in', () => {
  it('login sets a state cookie and returns to a safe path; callback creates a session', async () => {
    const e = await env({ACCOUNTS_TEST_IDP: '1'});
    const req = new Request(`${STAGING}/account/login?return_to=${encodeURIComponent('/products/openfc-lite')}`);
    const idp = identityProvider(e, req);
    const start = await startLogin(req, e, idp);
    assert.equal(start.status, 302);
    const auth = new URL(start.headers.get('Location')!);
    assert.equal(auth.pathname, '/account/test-idp/authorize');
    const stateCookie = start.headers.getSetCookie().find((c) => c.startsWith(`${OAUTH_COOKIE}=`))!;
    assert.match(stateCookie, /HttpOnly; Secure; SameSite=Lax/);
    const cookie = stateCookie.split(';')[0];
    const code = await issueTestCode(e, STAGING, {
      gid: GID,
      nonce: auth.searchParams.get('nonce')!,
      challenge: auth.searchParams.get('code_challenge')!,
      redirectUri: auth.searchParams.get('redirect_uri')!,
    });
    const cb = new Request(`${STAGING}/account/callback?code=${code}&state=${auth.searchParams.get('state')}`, {headers: {Cookie: cookie}});
    const done = await finishLogin(cb, e, idp);
    assert.equal(done.status, 302);
    assert.equal(done.headers.get('Location'), '/products/openfc-lite');
    const sid = done.headers.getSetCookie().find((c) => c.startsWith(`${SESSION_COOKIE}=`))!;
    assert.match(sid, /^__Host-od_sid=[A-Za-z0-9_-]{43}; Path=\/; Max-Age=2592000; HttpOnly; Secure; SameSite=Lax$/);
    const session = await readSession(e.SUPPORT_DB, new Request(STAGING, {headers: {Cookie: sid.split(';')[0]}}));
    assert.equal(session?.shopifyGid, GID);
  });

  it('refuses a foreign state', async () => {
    const e = await env({ACCOUNTS_TEST_IDP: '1'});
    const req = new Request(`${STAGING}/account/login`);
    const idp = identityProvider(e, req);
    const start = await startLogin(req, e, idp);
    const cookie = start.headers.getSetCookie()[0].split(';')[0];
    const res = await finishLogin(new Request(`${STAGING}/account/callback?code=x&state=${randomToken()}`, {headers: {Cookie: cookie}}), e, idp);
    assert.equal(res.status, 400);
    const none = await finishLogin(new Request(`${STAGING}/account/callback?code=x&state=y`), e, idp);
    assert.equal(none.status, 400);
  });

  it('return_to refuses //evil, https://evil and backslash tricks', () => {
    for (const bad of ['//evil.example', 'https://evil.example', '/\\evil.example', '\\\\evil', 'javascript:alert(1)', '/%0a//evil', '']) {
      const got = safeReturnTo(bad);
      assert.ok(got === '/' || (got.startsWith('/') && !got.startsWith('//')), bad);
      assert.ok(!got.includes('evil.example') || got.startsWith('/%'), bad);
    }
    assert.equal(safeReturnTo('//evil.example'), '/');
    assert.equal(safeReturnTo('https://evil.example'), '/');
    assert.equal(safeReturnTo('/products/openfc-lite?variant=1#x'), '/products/openfc-lite?variant=1#x');
  });

  it('test IdP code checks PKCE and nonce', async () => {
    const e = await env();
    const idp = testIdentityProvider(e, STAGING);
    const v = verifier();
    const redirectUri = `${STAGING}/account/callback`;
    const code = await issueTestCode(e, STAGING, {gid: GID, nonce: 'n1', challenge: await pkceChallenge(v), redirectUri});
    await assert.rejects(idp.exchangeCode({code, codeVerifier: verifier(), redirectUri, nonce: 'n1'}), /PKCE/);
    await assert.rejects(idp.exchangeCode({code, codeVerifier: v, redirectUri, nonce: 'n2'}), /nonce/);
    assert.deepEqual(await idp.exchangeCode({code, codeVerifier: v, redirectUri, nonce: 'n1'}), {subject: GID, idToken: ''});
    await assert.rejects(issueTestCode(e, STAGING, {gid: GID, nonce: 'n', challenge: await pkceChallenge(v), redirectUri: 'https://evil.example/account/callback'}));
    await assert.rejects(issueTestCode(e, STAGING, {gid: 'gid://shopify/Customer/7012345678901', nonce: 'n', challenge: await pkceChallenge(v), redirectUri}), /test customers only/);
  });
});

describe('test IdP rule', () => {
  it('is refused on opendrone.be and www.opendrone.be even with ACCOUNTS_TEST_IDP=1', () => {
    const e: AccountsEnv = {ACCOUNTS_ENABLED: '1', ACCOUNTS_TEST_IDP: '1'};
    assert.equal(testIdpActive(e, 'https://opendrone.be/account/login'), false);
    assert.equal(testIdpActive(e, 'https://www.opendrone.be/account/login'), false);
    assert.equal(testIdpActive(e, 'https://OPENDRONE.BE./x'), false);
    assert.equal(testIdpActive(e, `${STAGING}/account/login`), true);
    // The production Worker's own workers.dev and version-preview hosts, and any other host, are refused too.
    assert.equal(testIdpActive(e, 'https://opendrone-web.sales-ee0.workers.dev/account/login'), false);
    assert.equal(testIdpActive(e, 'https://abc12345-opendrone-web.sales-ee0.workers.dev/x'), false);
    assert.equal(testIdpActive(e, 'https://opendrone-web-preview.sales-ee0.workers.dev.evil.example/x'), false);
    assert.equal(testIdpActive(e, 'https://evil-opendrone-web-preview.example/x'), false);
    assert.equal(testIdpActive(e, 'https://opendrone-web-preview.sales-ee0.workers.dev/x'), true);
    assert.equal(testIdpActive({...e, ACCOUNTS_TEST_IDP: '0'}, `${STAGING}/x`), false);
    assert.equal(testIdpActive({...e, ACCOUNTS_ENABLED: '0'}, `${STAGING}/x`), false);
    // On opendrone.be the provider is Shopify (null here: not configured), never the test form.
    assert.equal(identityProvider(e, new Request('https://opendrone.be/account/login')), null);
  });

  it('wrangler.production.toml never sets ACCOUNTS_TEST_IDP and turns ACCOUNTS_ENABLED on', () => {
    const toml = readFileSync(new URL('../../../wrangler.production.toml', import.meta.url), 'utf8');
    const active = toml.split('\n').filter((l) => !l.trim().startsWith('#'));
    assert.ok(!active.some((l) => /ACCOUNTS_TEST_IDP/.test(l)));
    assert.ok(active.some((l) => /^ACCOUNTS_ENABLED\s*=\s*"1"\s*$/.test(l.trim())));
  });
});

describe('sign-out', () => {
  const shopify = {logoutUrl: async (p: {idTokenHint: string; postLogoutRedirectUri: string}) => `https://shopify.example/logout?hint=${p.idTokenHint}&back=${p.postLogoutRedirectUri}`} as IdentityProvider;
  const post = (cookie: string, origin = 'https://opendrone.be') =>
    new Request('https://opendrone.be/account/logout', {method: 'POST', headers: {Cookie: cookie, Origin: origin}});
  const live = async (e: AccountsEnv, cookie: string) => readSession(e.SUPPORT_DB, new Request('https://opendrone.be/', {headers: {Cookie: cookie}}));

  it('revokes the session and goes through Shopify when it holds an id_token', async () => {
    const e = await env();
    const {cookie} = await signedIn(e, GID, 'tok');
    const res = await logout(post(cookie), e, shopify);
    assert.equal(res.status, 303);
    assert.equal(res.headers.get('Location'), 'https://shopify.example/logout?hint=tok&back=https://opendrone.be/oauth/logout');
    assert.match(res.headers.getSetCookie().join('\n'), /^__Host-od_sid=; Path=\/; Max-Age=0;/m);
    assert.equal(await live(e, cookie), null);
  });

  it('refuses a foreign Origin and leaves the session alone', async () => {
    const e = await env();
    const {cookie} = await signedIn(e);
    assert.equal((await logout(post(cookie, 'https://evil.example'), e, null)).status, 403);
    assert.ok(await live(e, cookie));
  });

  it('/oauth/logout, where Shopify sends the browser back, lands on / whatever the query says', async () => {
    const e = await env();
    const res = await finishLogout(new Request('https://opendrone.be/oauth/logout?post_logout_redirect_uri=https%3A%2F%2Fevil.example%2F'), e);
    assert.equal(res.status, 302);
    assert.equal(res.headers.get('Location'), '/');
    assert.equal(res.headers.get('Cache-Control'), 'no-store');
  });

  it('/oauth/logout ends a live session, not only its cookie', async () => {
    const e = await env();
    const {cookie} = await signedIn(e);
    const res = await finishLogout(new Request('https://opendrone.be/oauth/logout', {headers: {Cookie: cookie}}), e);
    assert.equal(res.headers.get('Location'), '/');
    assert.match(res.headers.getSetCookie().join('\n'), /^__Host-od_sid=; Path=\/; Max-Age=0;/m);
    assert.equal(await live(e, cookie), null);
  });

  it('/oauth/logout is 404 with ACCOUNTS_ENABLED off', async () => {
    const e = await env({ACCOUNTS_ENABLED: '0'});
    assert.equal((await finishLogout(new Request('https://opendrone.be/oauth/logout'), e)).status, 404);
  });
});

describe('shopify provider', () => {
  const discovery = {
    issuer: 'https://shopify.com/authentication/123',
    authorization_endpoint: 'https://shopify.com/authentication/123/oauth/authorize',
    token_endpoint: 'https://shopify.com/authentication/123/oauth/token',
    end_session_endpoint: 'https://shopify.com/authentication/123/logout',
  };
  const jwt = (claims: Record<string, unknown>) => `${b64url(new TextEncoder().encode('{"alg":"none"}'))}.${b64url(new TextEncoder().encode(JSON.stringify(claims)))}.sig`;

  it('uses discovery, PKCE S256, nonce, basic auth, and drops access/refresh tokens', async () => {
    let tokenCall: RequestInit | undefined;
    const fetcher = (async (url: string, init?: RequestInit) => {
      if (url.endsWith('/.well-known/openid-configuration')) return Response.json(discovery);
      tokenCall = init;
      return Response.json({
        access_token: 'AT',
        refresh_token: 'RT',
        id_token: jwt({iss: discovery.issuer, aud: 'cid', exp: Math.floor(Date.now() / 1000) + 600, nonce: 'n', sub: '42'}),
      });
    }) as unknown as typeof fetch;
    const e: AccountsEnv = {SHOPIFY_CUSTOMER_ACCOUNT_CLIENT_ID: 'cid', SHOPIFY_CUSTOMER_ACCOUNT_CLIENT_SECRET: 'cs', SHOPIFY_CUSTOMER_ACCOUNT_SHOP_ID: '123'};
    const idp = shopifyIdentityProvider(e, 'https://opendrone.be', fetcher)!;
    const auth = new URL(await idp.authorizeUrl({state: 's', nonce: 'n', codeChallenge: 'c'.repeat(43), redirectUri: 'https://opendrone.be/account/callback'}));
    assert.equal(auth.origin + auth.pathname, discovery.authorization_endpoint);
    assert.equal(auth.searchParams.get('code_challenge_method'), 'S256');
    assert.equal(auth.searchParams.get('scope'), 'openid email');
    const out = await idp.exchangeCode({code: 'c', codeVerifier: 'v', redirectUri: 'https://opendrone.be/account/callback', nonce: 'n'});
    assert.equal(out.subject, 'gid://shopify/Customer/42');
    assert.ok(!JSON.stringify(out).includes('AT') && !JSON.stringify(out).includes('RT'));
    assert.equal(new Headers(tokenCall?.headers).get('Authorization'), `Basic ${btoa('cid:cs')}`);
    await assert.rejects(idp.exchangeCode({code: 'c', codeVerifier: 'v', redirectUri: 'https://opendrone.be/account/callback', nonce: 'other'}), /nonce/);
    const logout = new URL((await idp.logoutUrl({idTokenHint: 'tok', postLogoutRedirectUri: 'https://opendrone.be/oauth/logout'}))!);
    assert.equal(logout.searchParams.get('id_token_hint'), 'tok');
  });

  it('signs in as a public client (Hydrogen channel) without a client secret', async () => {
    let tokenCall: RequestInit | undefined;
    let discoveryCall: RequestInit | undefined;
    const fetcher = (async (url: string, init?: RequestInit) => {
      if (url.endsWith('/.well-known/openid-configuration')) {
        discoveryCall = init;
        return Response.json(discovery);
      }
      tokenCall = init;
      return Response.json({id_token: jwt({iss: discovery.issuer, aud: 'cid', exp: Math.floor(Date.now() / 1000) + 600, nonce: 'n', sub: '42'})});
    }) as unknown as typeof fetch;
    // Its own shop id: discovery is cached per issuer across tests.
    const e: AccountsEnv = {SHOPIFY_CUSTOMER_ACCOUNT_CLIENT_ID: 'cid', SHOPIFY_CUSTOMER_ACCOUNT_SHOP_ID: '124'};
    const idp = shopifyIdentityProvider(e, 'https://opendrone.be', fetcher)!;
    assert.ok(idp);
    const out = await idp.exchangeCode({code: 'c', codeVerifier: 'v', redirectUri: 'https://opendrone.be/account/callback', nonce: 'n'});
    assert.equal(out.subject, 'gid://shopify/Customer/42');
    const h = new Headers(tokenCall?.headers);
    assert.equal(h.get('Authorization'), null);
    assert.equal(h.get('Origin'), 'https://opendrone.be');
    const body = new URLSearchParams(String(tokenCall?.body));
    assert.equal(body.get('client_id'), 'cid');
    assert.equal(body.get('code_verifier'), 'v');
    // Shopify answers 403 to a Worker discovery fetch without these.
    const dh = new Headers(discoveryCall?.headers);
    assert.equal(dh.get('Origin'), 'https://opendrone.be');
    assert.equal(dh.get('User-Agent'), 'opendrone-web');
    assert.equal(shopifyIdentityProvider({SHOPIFY_CUSTOMER_ACCOUNT_SHOP_ID: '123'}, 'https://opendrone.be', fetcher), null);
  });

  it('normalises the customer GID', () => {
    assert.equal(customerGid('42'), 'gid://shopify/Customer/42');
    assert.equal(customerGid('gid://shopify/Customer/42'), 'gid://shopify/Customer/42');
    assert.equal(customerGid('gid://shopify/Order/42'), null);
    // Shopify's Customer Account API id_token carries sub as a JSON number.
    assert.equal(customerGid(7123456789012), 'gid://shopify/Customer/7123456789012');
    assert.equal(customerGid(1.5), null);
    assert.equal(customerGid(2 ** 60), null);
  });
});

describe('crypto and headers', () => {
  it('seals the id_token with AES-GCM', async () => {
    const sealed = await seal('k', 'id-token');
    assert.ok(!sealed.includes('id-token'));
    assert.equal(await unseal('k', sealed), 'id-token');
    assert.equal(await unseal('other', sealed), null);
  });

  it('account responses are never framed or cached', () => {
    const h = accountHeaders();
    assert.equal(h.get('Content-Security-Policy'), "frame-ancestors 'none'");
    assert.equal(h.get('X-Frame-Options'), 'DENY');
    assert.equal(h.get('Cache-Control'), 'no-store');
  });
});
