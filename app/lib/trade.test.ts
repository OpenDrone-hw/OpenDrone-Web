import assert from 'node:assert/strict';
import {describe, it} from 'node:test';
import {TRADE_COUNTRIES, euro, orderTotal, priceListPercent, shopPrice, shownOffer, tradeProducts, validateTradeApplication as validate, submitTradeApplication, type TradeApplication} from './trade.ts';

const CATALOG = {products: [
  {title: 'OpenFC Lite', variants: [{sku: 'OPENFC-LITE-3030', title: '30×30 / Buy now', price: 39}, {sku: 'OPENFC-LITE-3030', title: '30×30 / Pre-order', price: 39}, {sku: 'OPENFC-LITE-2020', title: '20×20', price: 29}]},
  {title: 'OpenESC', variants: [{sku: 'OPENESC-3030', title: '30×30', price: 59}]},
  {title: 'OpenFrame', variants: [{sku: 'OPENFRAME-5', title: 'Default Title', price: 49}]},
  {title: 'HQProp 5x4.3', variants: [{sku: 'HQ-5043', title: 'Default Title', price: 2.9}]},
]};
/** Made-up terms; the real ones are typed in Shopify. */
const OFF = 40;
const MINIMUM = 300;
const PRODUCTS = tradeProducts(CATALOG, OFF);
const validateTradeApplication = (posted: FormData, products: typeof PRODUCTS) => validate(posted, products, MINIMUM);

const ENV = {TRADE_MAIL_ENABLED: '1', RESEND_API_KEY: 'test-key'};
const fields: Record<string, string> = {company: 'Test shop', contactName: 'Test Buyer', email: 'buyer@example.com', country: 'NL', note: 'Interested in frames.', taxId: 'nl 1234.567.89b01', 'qty_OPENFC-LITE-3030': '20', 'qty_OPENESC-3030': '10', 'qty_OPENFC-LITE-2020': '', 'qty_OPENFRAME-5': '0'};
function form(values = fields) { const f = new FormData(); for (const [key, value] of Object.entries(values)) f.set(key, value); return f; }
function application(): TradeApplication { const result = validateTradeApplication(form(), PRODUCTS); if (!result.ok) throw new Error('Invalid fixture'); return result.application; }

describe('order request validation', () => {
  it('takes a shop outside the EU; the US and blocked countries are not on the form', () => {
    for (const country of ['US', 'RU', 'IR']) assert.equal(validateTradeApplication(form({...fields, country}), PRODUCTS).ok, false, country);
    for (const country of ['GB', 'CH', 'PH', 'CA', 'XK', 'ph']) assert.equal(validateTradeApplication(form({...fields, country}), PRODUCTS).ok, true, country);
  });
  it('needs a quantity above zero for at least one product', () => {
    const none = validateTradeApplication(form({...fields, 'qty_OPENFC-LITE-3030': '', 'qty_OPENESC-3030': '0'}), PRODUCTS);
    assert.equal(none.ok, false);
    assert.ok(!none.ok && none.errors.quantities);
  });
  it('keeps only products with a quantity, in catalogue order', () => {
    const result = validateTradeApplication(form(), PRODUCTS);
    assert.ok(result.ok);
    assert.deepEqual(result.application.quantities, [{sku: 'OPENFC-LITE-3030', name: 'OpenFC Lite 30x30', qty: 20, price: shopPrice(39, OFF)}, {sku: 'OPENESC-3030', name: 'OpenESC 30x30', qty: 10, price: shopPrice(59, OFF)}]);
    assert.equal(result.application.taxId, 'NL 1234.567.89B01');
  });
  it('lists each OpenDrone SKU once, grouped per product, without third-party products', () => {
    assert.deepEqual(PRODUCTS.map((g) => [g.product, g.items.map((i) => i.sku)]), [
      ['OpenFC Lite', ['OPENFC-LITE-3030', 'OPENFC-LITE-2020']], ['OpenESC', ['OPENESC-3030']], ['OpenFrame', ['OPENFRAME-5']],
    ]);
    assert.equal(PRODUCTS[2].items[0].variant, '');
  });
  it('takes the discount and the VAT off in one percentage of two decimals, as Shopify does', () => {
    assert.equal(priceListPercent(40), 50.41);
    assert.equal(priceListPercent(12.5), 27.69);
    // Read back from a Shopify price list at 50.41%.
    for (const [price, net] of [[1, 0.5], [2.5, 1.24], [27, 13.39], [29, 14.38], [39, 19.34], [49, 24.3], [59, 29.26]]) assert.equal(shopPrice(price, 40), net);
  });
  it('notices a price, a discount, a product or a smallest order that changed after the page was opened', () => {
    const at = (change: (catalog: typeof CATALOG) => void, off = OFF, minimum = MINIMUM) => {
      const catalog = structuredClone(CATALOG);
      change(catalog);
      return shownOffer(tradeProducts(catalog, off), minimum);
    };
    const shown = shownOffer(PRODUCTS, MINIMUM);
    assert.equal(at((c) => c.products.reverse()), shown);
    assert.notEqual(at((c) => (c.products[1].variants[0].price = 61)), shown);
    assert.notEqual(at((c) => c.products.splice(1, 1)), shown);
    assert.notEqual(at(() => {}, OFF - 5), shown);
    assert.notEqual(at(() => {}, OFF, MINIMUM + 50), shown);
  });
  it('refuses a list under the smallest order and says what it comes to', () => {
    const one = validateTradeApplication(form({...fields, 'qty_OPENFC-LITE-3030': '1', 'qty_OPENESC-3030': ''}), PRODUCTS);
    assert.ok(!one.ok);
    assert.ok(one.errors.quantities?.includes(euro(shopPrice(39, OFF))) && one.errors.quantities.includes(`€${MINIMUM}`));
    const enough = Math.ceil(MINIMUM / shopPrice(39, OFF));
    const at = (qty: number) => validateTradeApplication(form({...fields, 'qty_OPENFC-LITE-3030': String(qty), 'qty_OPENESC-3030': ''}), PRODUCTS).ok;
    assert.deepEqual([at(enough - 1), at(enough)], [false, true]);
  });
  it('ignores a posted SKU that is not in the catalog', () => {
    const result = validateTradeApplication(form({...fields, 'qty_OPENFC-LITE-3030': '', 'qty_OPENESC-3030': '', 'qty_HQ-5043': '5', 'qty_OPENFAKE': '5'}), PRODUCTS);
    assert.equal(result.ok, false);
  });
  it('lists every country once, named and sorted', () => {
    assert.equal(new Set(TRADE_COUNTRIES.map((c) => c.code)).size, TRADE_COUNTRIES.length);
    assert.ok(TRADE_COUNTRIES.length >= 240);
    assert.equal(TRADE_COUNTRIES.find((c) => c.code === 'CH')?.name, 'Switzerland');
    const names = TRADE_COUNTRIES.map((c) => c.name);
    assert.deepEqual(names, [...names].sort((a, b) => a.localeCompare(b, 'en')));
  });
  it('asks a VAT number of an EU shop only', () => {
    for (const country of ['CH', 'GB', 'PH']) assert.equal(validateTradeApplication(form({...fields, country, note: '', taxId: ''}), PRODUCTS).ok, true, country);
    for (const country of ['BE', 'DE', 'NL']) {
      const result = validateTradeApplication(form({...fields, country, taxId: ''}), PRODUCTS);
      assert.ok(!result.ok && result.errors.taxId, country);
      assert.equal(validateTradeApplication(form({...fields, country, taxId: 'DE123456789'}), PRODUCTS).ok, true, country);
    }
  });
  it('rejects unsupported destinations and malformed or overlong fields', () => {
    for (const [key, value] of [['taxId', '<script>'], ['qty_OPENESC-3030', '-1'], ['qty_OPENESC-3030', '2.5'], ['qty_OPENESC-3030', '100001'], ['country', 'ZZ'], ['country', ''], ['company', 'x'], ['company', 'shop\nother'], ['contactName', ''], ['email', 'wrong'], ['note', 'x'.repeat(2001)]]) {
      assert.equal(validateTradeApplication(form({...fields, [key]: value}), PRODUCTS).ok, false, key);
    }
  });
});

describe('order request mail', () => {
  type MailCall = {url: string; headers: Record<string, string>; body: {from: string; to: string[]; reply_to: string; subject: string; text: string}};
  function recorder(status = 200) {
    const calls: MailCall[] = [];
    const api = (async (url, init) => {
      calls.push({url: String(url), headers: init?.headers as Record<string, string>, body: JSON.parse(String(init?.body)) as MailCall['body']});
      return new Response('{}', {status});
    }) as typeof fetch;
    return {calls, api};
  }

  it('fails closed without the explicit switch or the Resend key', async () => {
    const never = (async () => { throw new Error('must not call Resend'); }) as typeof fetch;
    assert.deepEqual(await submitTradeApplication({...ENV, TRADE_MAIL_ENABLED: '0'}, application(), never), {ok: false, reason: 'not_configured'});
    assert.deepEqual(await submitTradeApplication({...ENV, RESEND_API_KEY: ''}, application(), never), {ok: false, reason: 'not_configured'});
  });
  it('mails the company inbox only, with reply-to the applicant and every field', async () => {
    const {calls, api} = recorder();
    assert.deepEqual(await submitTradeApplication(ENV, application(), api), {ok: true});
    assert.equal(calls.length, 1);
    const [{url, body}] = calls;
    assert.equal(url, 'https://api.resend.com/emails');
    assert.deepEqual(body.to, ['contact@opendrone.be']);
    assert.equal(body.reply_to, 'buyer@example.com');
    const lines = application().quantities;
    assert.equal(body.subject, `Shop order: Test shop (NL, ${euro(orderTotal(lines))} without VAT)`);
    for (const part of ['Test Buyer', 'buyer@example.com', 'Netherlands (NL)', 'Interested in frames.', 'VAT / tax ID: NL 1234.567.89B01', `20 x OpenFC Lite 30x30 (OPENFC-LITE-3030) at ${euro(shopPrice(39, OFF))}`, `10 x OpenESC 30x30 (OPENESC-3030) at ${euro(shopPrice(59, OFF))}`, `Total without VAT and shipping: ${euro(orderTotal(lines))}`, 'ship-orders.md']) assert.ok(body.text.includes(part), part);
  });
  it('uses one idempotency key for a repeated application and a new one for a changed application', async () => {
    const {calls, api} = recorder();
    await submitTradeApplication(ENV, application(), api);
    await submitTradeApplication(ENV, application(), api);
    const changed = validateTradeApplication(form({...fields, note: 'Updated message'}), PRODUCTS);
    assert.ok(changed.ok);
    await submitTradeApplication(ENV, changed.application, api);
    assert.match(calls[0].headers['Idempotency-Key'], /^wholesale-[0-9a-f]{64}$/);
    assert.equal(calls[0].headers['Idempotency-Key'], calls[1].headers['Idempotency-Key']);
    assert.notEqual(calls[0].headers['Idempotency-Key'], calls[2].headers['Idempotency-Key']);
  });
  it('confirms a repeat that Resend answers 409 (already sent)', async () => {
    assert.deepEqual(await submitTradeApplication(ENV, application(), recorder(409).api), {ok: true});
  });
  it('never confirms an application Resend rejected or did not answer', async () => {
    assert.deepEqual(await submitTradeApplication(ENV, application(), recorder(422).api), {ok: false, reason: 'unavailable'});
    const down = (async () => { throw new Error('timeout'); }) as typeof fetch;
    assert.deepEqual(await submitTradeApplication(ENV, application(), down), {ok: false, reason: 'unavailable'});
  });
});
