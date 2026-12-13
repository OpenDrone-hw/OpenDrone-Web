import assert from 'node:assert/strict';
import {describe, it} from 'node:test';
import {appOp, type AppEnv} from './app-api.ts';
import {ASSERTION_TTL_S, assertionKeyOk, assertionMac, customerAssertion, newNonce, normalizeEmail, signedOp} from './customer-assertion.ts';

// The contract with the app: this vector was computed by the app's own AssertionMAC (incutec-app
// internal/ops/shop/storefront/assertion.go) for commerce.Normalize("  Jane.Doe@Example.COM "). Test values only.
const KEY = '0123456789abcdef0123456789abcdef-test-only';
const VECTOR = {
  email: 'jane.doe@example.com',
  exp: 1767225600,
  nonce: 'AbCdEf0123456789_-xy',
  mac: '940e5f32129c1cad52c99ae5055a54448728255bcfc7830f4062353cfa2b0eaf',
};

describe('customer assertion (the app\'s assertion.go)', () => {
  it('reproduces the app\'s mac for a known vector', async () => {
    assert.equal(normalizeEmail('  Jane.Doe@Example.COM '), VECTOR.email);
    assert.equal(await assertionMac(KEY, VECTOR.email, VECTOR.exp, VECTOR.nonce), VECTOR.mac);
  });

  it('builds v1.<exp>.<nonce>.<mac> for the normalised email, valid for two minutes', async () => {
    const now = (VECTOR.exp - ASSERTION_TTL_S) * 1000 + 999;
    const a = await customerAssertion(KEY, '  Jane.Doe@Example.COM ', now, VECTOR.nonce);
    assert.equal(a, `v1.${VECTOR.exp}.${VECTOR.nonce}.${VECTOR.mac}`);
    assert.ok(ASSERTION_TTL_S < 5 * 60 - 30, 'inside the app\'s 5 minutes less its 30 s skew');
  });

  it('makes a fresh nonce the app accepts each time', () => {
    const a = newNonce();
    assert.match(a, /^[A-Za-z0-9_-]{16,64}$/);
    assert.notEqual(a, newNonce());
  });

  it('refuses a key under 32 bytes, an empty email or a bad nonce', async () => {
    assert.equal(assertionKeyOk(undefined), false);
    assert.equal(assertionKeyOk('x'.repeat(31)), false);
    assert.equal(assertionKeyOk('x'.repeat(32)), true);
    assert.equal(await customerAssertion('x'.repeat(31), 'a@b.co'), null);
    assert.equal(await customerAssertion(KEY, '   '), null);
    assert.equal(await customerAssertion(KEY, 'a@b.co', Date.now(), 'short'), null);
  });

  it('signs every customer.* call but customer.status', () => {
    for (const op of ['customer.invoices', 'customer.invoice_pdf', 'customer.billing_request', 'customer.order_view']) assert.equal(signedOp(op), true, op);
    for (const op of ['customer.status', 'storefront.account', 'storefront.catalog']) assert.equal(signedOp(op), false, op);
  });
});

describe('appOp and the assertion', () => {
  const env = (key?: string) =>
    ({APP_API_URL: 'https://app.example', APP_PROJECT: 'opendrone', APP_STOREFRONT_TOKEN: 't', CUSTOMER_ASSERTION_KEY: key}) as unknown as AppEnv;
  const record = (bodies: Array<Record<string, unknown>>) =>
    (async (_url: string, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)) as Record<string, unknown>);
      return new Response(JSON.stringify({ok: true, data: {}}), {headers: {'content-type': 'application/json'}});
    }) as unknown as typeof fetch;

  it('adds a valid assertion for the call\'s email', async () => {
    const bodies: Array<Record<string, unknown>> = [];
    await appOp(env(KEY), 'customer.invoices', {email: 'Jane.Doe@Example.com'}, record(bodies));
    const [v, exp, nonce, mac] = String(bodies[0]!.assertion).split('.');
    assert.equal(v, 'v1');
    assert.equal(bodies[0]!.email, 'Jane.Doe@Example.com');
    assert.equal(mac, await assertionMac(KEY, 'jane.doe@example.com', Number(exp), nonce!));
    const left = Number(exp) - Date.now() / 1000;
    assert.ok(left > 0 && left <= ASSERTION_TTL_S, String(left));
  });

  it('sends customer.status and other ops without one', async () => {
    const bodies: Array<Record<string, unknown>> = [];
    await appOp(env(KEY), 'customer.status', {}, record(bodies));
    await appOp(env(KEY), 'storefront.account', {session: 's'}, record(bodies));
    assert.deepEqual(bodies.map((b) => 'assertion' in b), [false, false]);
  });

  it('answers not_enabled without calling the app when the key is missing or short', async () => {
    for (const key of [undefined, 'short']) {
      const bodies: Array<Record<string, unknown>> = [];
      const out = await appOp(env(key), 'customer.invoices', {email: 'a@b.co'}, record(bodies));
      assert.equal(out.ok, false);
      assert.equal(out.error?.code, 'not_enabled');
      assert.equal(bodies.length, 0);
    }
  });
});
