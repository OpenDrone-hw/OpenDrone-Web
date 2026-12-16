#!/usr/bin/env node
// The own visit statistics and the order attribution in real browsers, against the built Worker.
//
//   npm run build && npm run e2e:visits                      all browsers Playwright has installed
//   BROWSERS=chromium ONLY=opt npm run e2e:visits            one browser, the cases whose name contains "opt"
//   LATENCY=300 npm run e2e:visits                           every Shopify call takes 300 ms; NO_LIMITER=1 leaves the rate limit binding out
//   npm run e2e:visits -- serve [--port 8799] [--off] [--keep]   only the stack, until stopped (--keep: with the rows of the last run)
//
// The stack is the production build in Miniflare with a local D1 of its own
// (.wrangler/e2e, migrated here, emptied before each run) and the flags of
// wrangler.production.toml. Every request the Worker sends out ends in this
// script: a Storefront stand-in keeps the carts in memory, the Admin API says
// nothing was sold, anything else answers 404. Nothing can reach Shopify,
// and checkout is a blank page of this script. `serve` prints the staff token (a
// fixed local one) and where the carts with their attributes can be read.
import {execFileSync} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {existsSync, mkdtempSync, readdirSync, readFileSync, rmSync} from 'node:fs';
import https from 'node:https';
import {createRequire} from 'node:module';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import * as playwright from 'playwright';

const root = resolve(import.meta.dirname, '..');
const {Miniflare, Response: WorkerResponse, convertV4MiniflareOptions = (options) => options} = createRequire(createRequire(import.meta.url).resolve('wrangler'))('miniflare');
const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : fallback;
};
const DIST = resolve(root, process.env.DIST ?? 'dist');
const STATE = join(root, '.wrangler/e2e');
const STORE = 'e2e-standin.myshopify.com';
/** host:port of the checkout page, set when it listens. */
let CHECKOUT_HOST = '';
const STAFF_TOKEN = 'local-e2e-staff-token';
const log = (line) => process.stdout.write(`${line}\n`);

// ---------------------------------------------------------------- stand-in

const option = (o) => Object.entries(o).map(([name, value]) => ({name, value}));
/** handle, title, [sku, options, price, has a Buy now twin] */
const PRODUCTS = [
  ['openfc-lite', 'OpenFC Lite', [['OPENFC-LITE-2020', {Model: '20×20'}, 29, true], ['OPENFC-LITE-3030', {Model: '30×30'}, 39, true]]],
  ['openesc', 'OpenESC', [['OPENESC-2020', {Model: '20×20'}, 49, true], ['OPENESC-3030', {Model: '30×30'}, 59, true]]],
  ['openframe', 'OpenFrame', [['OPENFRAME-3', {Model: '3" Freestyle'}, 39], ['OPENFRAME-5', {Model: '5" Freestyle'}, 49]]],
  ['openrx', 'OpenRX', [['OPENRX-LITE', {Model: 'Lite'}, 21], ['OPENRX-LITE-UFL', {Model: 'Lite-UFL'}, 21], ['OPENRX-MONO', {Model: 'Mono'}, 27], ['OPENRX-GEMINI', {Model: 'Gemini'}, 36]]],
];
const euros = (n) => ({amount: n.toFixed(2), currencyCode: 'EUR'});
const variants = new Map();
let nextVariant = 1;
const catalog = {
  products: {
    pageInfo: {hasNextPage: false},
    nodes: PRODUCTS.map(([handle, title, skus]) => ({
      handle, title, description: '', productType: 'Board', vendor: 'OpenDrone', featuredImage: null, images: {nodes: []}, rating: null, ratingCount: null,
      variants: {
        pageInfo: {hasNextPage: false},
        nodes: skus.flatMap(([sku, options, price, stock]) =>
          (stock ? ['Pre-order', 'Buy now'] : [null]).map((batch) => {
            const variant = {
              id: `gid://shopify/ProductVariant/${nextVariant++}`, sku, availableForSale: true, image: null, price: euros(price), compareAtPrice: null,
              title: [...Object.values(options), ...(batch ? [batch] : [])].join(' / '), selectedOptions: option({...options, ...(batch ? {Batch: batch} : {})}),
            };
            variants.set(variant.id, {...variant, product: {handle, title}});
            return variant;
          }),
        ),
      },
    })),
  },
};

/** Carts in memory, and the faults a case can ask for. */
const carts = new Map();
const fault = {attributes: null};
let writes = 0;

function cartWire(cart) {
  const nodes = cart.lines.map((line) => {
    const {price, product, title, sku, selectedOptions} = variants.get(line.merchandiseId);
    const total = euros(Number(price.amount) * line.quantity);
    return {
      id: line.id, quantity: line.quantity, attributes: line.attributes, cost: {subtotalAmount: total, totalAmount: total},
      merchandise: {id: line.merchandiseId, title, sku, image: null, selectedOptions, product},
    };
  });
  const sum = euros(nodes.reduce((n, l) => n + Number(l.cost.totalAmount.amount), 0));
  return {
    id: cart.id, checkoutUrl: `https://${CHECKOUT_HOST}/cart/c/${cart.key}`, totalQuantity: cart.lines.reduce((n, l) => n + l.quantity, 0), attributes: cart.attributes,
    buyerIdentity: {countryCode: cart.country}, discountCodes: [], cost: {subtotalAmount: sum, totalAmount: sum}, lines: {pageInfo: {hasNextPage: false}, nodes},
  };
}

let lineId = 0;
function addLines(cart, lines) {
  for (const {merchandiseId, quantity, attributes = []} of lines) {
    const same = cart.lines.find((l) => l.merchandiseId === merchandiseId && JSON.stringify(l.attributes) === JSON.stringify(attributes));
    if (same) same.quantity += quantity;
    else cart.lines.push({id: `gid://shopify/CartLine/${++lineId}?cart=${cart.key}`, merchandiseId, quantity, attributes});
  }
}

async function storefront(query, v) {
  const name = /(?:query|mutation)\s+(\w+)/.exec(query)?.[1] ?? '';
  const done = (key, cart) => ({[key]: {cart: cart && cartWire(cart), userErrors: [], warnings: []}});
  const cart = carts.get(v.cartId ?? v.id);
  if (name.startsWith('OpenDroneCatalog')) return catalog;
  if (name === 'OpenDroneCartCreate') {
    const key = randomBytes(8).toString('hex');
    const made = {id: `gid://shopify/Cart/${key}`, key, lines: [], attributes: [], country: null};
    carts.set(made.id, made);
    addLines(made, v.input.lines ?? []);
    return done('cartCreate', made);
  }
  if (name === 'OpenDroneCart') return {cart: cart ? cartWire(cart) : null};
  if (!cart) return done('cart', null);
  if (name === 'OpenDroneCartLinesAdd') addLines(cart, v.lines);
  if (name === 'OpenDroneCartLinesUpdate') for (const change of v.lines) Object.assign(cart.lines.find((l) => l.id === change.id) ?? {}, change);
  if (name === 'OpenDroneCartLinesRemove') cart.lines = cart.lines.filter((l) => !v.lineIds.includes(l.id));
  if (name === 'OpenDroneCartBuyerIdentity') cart.country = v.buyerIdentity.countryCode;
  if (name === 'OpenDroneCartAttributesUpdate') {
    if (fault.attributes === 'fail') throw new Error('stand-in: attribute write refused');
    if (fault.attributes === 'slow') await new Promise((r) => setTimeout(r, 6000));
    writes++;
    cart.attributes = v.attributes; // the whole list, as Shopify does
  }
  const key = {OpenDroneCartLinesAdd: 'cartLinesAdd', OpenDroneCartLinesUpdate: 'cartLinesUpdate', OpenDroneCartLinesRemove: 'cartLinesRemove', OpenDroneCartBuyerIdentity: 'cartBuyerIdentityUpdate', OpenDroneCartAttributesUpdate: 'cartAttributesUpdate', OpenDroneCartDiscountCodesUpdate: 'cartDiscountCodesUpdate'}[name];
  return key ? done(key, cart) : {};
}

async function outbound(request) {
  const url = new URL(request.url);
  if (url.hostname !== STORE) return new WorkerResponse('Not found', {status: 404});
  const {query, variables} = await request.json();
  if (process.env.LATENCY) await new Promise((r) => setTimeout(r, Number(process.env.LATENCY)));
  if (url.pathname.startsWith('/admin/')) return WorkerResponse.json({data: {orders: {pageInfo: {hasNextPage: false, endCursor: null}, nodes: []}}});
  try {
    return WorkerResponse.json({data: await storefront(query, variables)});
  } catch (error) {
    return WorkerResponse.json({errors: [{message: error.message}]});
  }
}

// The checkout page: another origin over HTTPS, as the cart's checkout URL must be. GET /carts lists the carts.
async function checkoutPage() {
  const dir = mkdtempSync(join(tmpdir(), 'od-e2e-'));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost', '-keyout', join(dir, 'key.pem'), '-out', join(dir, 'cert.pem')], {stdio: 'ignore'});
  const server = https.createServer({key: readFileSync(join(dir, 'key.pem')), cert: readFileSync(join(dir, 'cert.pem'))}, (request, response) => {
    if (request.url === '/carts') {
      response.setHeader('Content-Type', 'application/json');
      response.end(JSON.stringify([...carts.values()], null, 2));
      return;
    }
    response.setHeader('Content-Type', 'text/html');
    response.end('<!doctype html><title>Checkout stand-in</title><p>Checkout stand-in. Nothing can be bought here.');
  });
  rmSync(dir, {recursive: true});
  await new Promise((r) => server.listen(0, 'localhost', r));
  CHECKOUT_HOST = `localhost:${server.address().port}`;
}

// ------------------------------------------------------------------- stack

function productionVars() {
  const toml = readFileSync(join(root, 'wrangler.production.toml'), 'utf8');
  const vars = toml.slice(toml.indexOf('\n[vars]'), toml.indexOf('\n[[d1_databases]]'));
  return Object.fromEntries([...vars.matchAll(/^([A-Z0-9_]+)\s*=\s*"([^"]*)"/gm)].map(([, k, v]) => [k, v]));
}

async function start({port = 0, on = true, https = false} = {}) {
  const toml = readFileSync(join(root, 'wrangler.toml'), 'utf8');
  const databaseId = /database_id\s*=\s*"([^"]+)"/.exec(toml)[1];
  const server = join(DIST, 'server');
  const modules = readdirSync(server, {recursive: true}).filter((f) => /\.m?js$/.test(f));
  modules.sort((a, b) => Number(b === 'index.js') - Number(a === 'index.js'));
  const campaign = JSON.parse(readFileSync(join(root, 'content/preorders.json'), 'utf8'));
  const policy = Object.fromEntries(PRODUCTS.flatMap(([, , skus]) => skus.map(([sku]) => [sku, {saleMode: campaign.skus[sku] ? 'preorder' : 'in_stock', shipPromise: null}])));
  const worker = new Miniflare(convertV4MiniflareOptions({
    port, https, host: '127.0.0.1',
    modulesRoot: server, modules: modules.map((path) => ({type: 'ESModule', path: join(server, path)})),
    compatibilityDate: '2025-04-01',
    assets: {directory: join(DIST, 'client'), binding: 'E2E_ASSETS', routerConfig: {has_user_worker: true}},
    d1Databases: {SUPPORT_DB: databaseId}, resourcePersistencePath: join(STATE, 'v3'),
    outboundService: outbound,
    ...(process.env.NO_LIMITER ? {} : {ratelimits: {VISIT_LIMITER: {namespace_id: '1', simple: {limit: 600, period: 60}}}}),
    bindings: {
      ...productionVars(),
      SESSION_SECRET: 'local-e2e-session-secret', SHOPIFY_STORE_DOMAIN: STORE, SHOPIFY_CHECKOUT_DOMAIN: CHECKOUT_HOST, SHOPIFY_STOREFRONT_TOKEN: 'x', SHOPIFY_ADMIN_API_TOKEN: 'x',
      SHOPIFY_PRICES_INCLUDE_VAT: '1', SHOPIFY_PREVIEW_POLICY_JSON: JSON.stringify(policy), SUPPORT_STAFF_API_TOKEN: STAFF_TOKEN, ACCOUNTS_ENABLED: '0',
      SUPPORT_MAIL_INTAKE_ENABLED: '0', SUPPORT_EMAIL_NOTIFY_ENABLED: '0', SUPPORT_SHOPIFY_WRITE_ENABLED: '0', WHOLESALE_SYNC_WRITE_ENABLED: '0', WHOLESALE_APPROVE_WRITE_ENABLED: '0', OPS_ALERTS_ENABLED: '0',
      CHATFPV_WIDGET_ENABLED: '0', CHATFPV_ASK_ENABLED: '0',
      VISIT_STATS_ENABLED: on ? '1' : '0',
    },
  }));
  const url = (await worker.ready).origin;
  return {worker, base: url, db: await worker.getD1Database('SUPPORT_DB')};
}

if (!existsSync(join(DIST, 'server/index.js'))) {
  console.error('e2e:visits: no build; run npm run build first');
  process.exit(2);
}
if (!process.argv.includes('--keep')) rmSync(STATE, {recursive: true, force: true});
execFileSync('npx', ['wrangler', 'd1', 'migrations', 'apply', 'SUPPORT_DB', '--local', '--persist-to', STATE, '--config', 'wrangler.toml'], {cwd: root, stdio: ['ignore', 'ignore', 'inherit'], env: {...process.env, CI: '1'}});

await checkoutPage();
if (process.argv.includes('serve')) {
  const {base} = await start({port: Number(arg('port', '8799')), on: !process.argv.includes('--off')});
  log(`shop:   ${base}`);
  log(`staff:  curl -H 'Authorization: Bearer ${STAFF_TOKEN}' '${base}/api/staff/visits?after=0'`);
  log(`carts:  curl -k https://${CHECKOUT_HOST}/carts`);
} else {
  await run();
}

// ------------------------------------------------------------------- cases

async function run() {
  const on = await start({https: true});
  const off = await start({https: true, on: false});
  const VISIT = /^[A-Za-z0-9_-]{22}$/;
  const results = [];

  // Every browser asked for has to run: a missing one is a failure, not fewer cases.
  const engines = (process.env.BROWSERS ?? 'chromium,firefox,webkit').split(',').filter(Boolean);
  const missing = engines.filter((name) => !playwright[name] || !existsSync(playwright[name].executablePath()));
  if (!engines.length || missing.length) {
    console.error(`e2e:visits: no browser for ${missing.join(', ') || 'this run'}; run npx playwright install ${missing.join(' ')}`.trim());
    process.exit(2);
  }
  for (const engine of engines) {
    // Only Chromium names itself headless. Set for the whole browser: a context's User-Agent does not reach every request.
    const userAgent = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36';
    const browser = await playwright[engine].launch(engine === 'chromium' ? {args: [`--user-agent=${userAgent}`]} : {});
    log(`     ${engine} ${browser.version()} (${playwright[engine].executablePath().replace(/.*ms-playwright\//, '')})`);

    /** A visitor with a browser of their own. Automation is hidden, as the tracker leaves automated browsers out. */
    async function visitor({stack = on, blockStorage = false, javaScriptEnabled = true, address = `198.51.100.${1 + Math.floor(Math.random() * 250)}`} = {}) {
      const context = await browser.newContext({
        baseURL: stack.base, ignoreHTTPSErrors: true, javaScriptEnabled, locale: 'en-GB', viewport: {width: 1280, height: 900},
        extraHTTPHeaders: {'CF-IPCountry': 'BE', ...(address ? {'CF-Connecting-IP': address} : {})},
      });
      await context.addInitScript(() => Object.defineProperty(Navigator.prototype, 'webdriver', {get: () => false}));
      if (blockStorage) {
        await context.addInitScript(() => {
          for (const name of ['sessionStorage', 'localStorage']) Object.defineProperty(window, name, {get() { throw new DOMException('blocked', 'SecurityError'); }});
        });
      }
      const requests = [];
      context.on('request', (request) => requests.push(request));
      const checkouts = [];
      context.on('request', (request) => { if (request.isNavigationRequest() && request.url().includes(CHECKOUT_HOST)) checkouts.push(request.url()); });
      await context.route(/ytimg\.com|cdn\.shopify\.com|githubusercontent|challenges\.cloudflare/, (route) => route.abort());
      const page = await context.newPage();
      page.setDefaultTimeout(20_000);
      return {context, page, requests, checkouts};
    }
    /** The page is hydrated: React has attached its handlers. */
    const open = async (page, path) => {
      const response = await page.goto(path, {waitUntil: 'load'});
      await page.waitForFunction(() => Object.keys(document.querySelector('header') ?? document.body).some((k) => k.startsWith('__react')));
      await page.waitForTimeout(300);
      return response;
    };
    const rows = async (visit) => {
      const {results: found} = await on.db.prepare('SELECT * FROM visit_events WHERE visit = ? ORDER BY at, seq').bind(visit).all();
      return found;
    };
    const eventually = async (what, check) => {
      for (let i = 0; i < 50; i++) {
        const value = await check();
        if (value) return value;
        await new Promise((r) => setTimeout(r, 100));
      }
      throw new Error(`never: ${what}`);
    };
    const visitOf = (page) => page.evaluate(() => JSON.parse(sessionStorage.getItem('od-visit') ?? 'null')?.id ?? null);
    const names = async (visit) => (await rows(visit)).map((r) => r.name);
    const has = (visit, ...wanted) => eventually(`${wanted.join(', ')} in D1`, async () => {
      const got = await names(visit);
      return wanted.every((n) => got.includes(n)) && got;
    });
    const expect = (ok, message) => { if (!ok) throw new Error(message); };
    const same = (a, b, what) => expect(JSON.stringify(a) === JSON.stringify(b), `${what}: ${JSON.stringify(a)} is not ${JSON.stringify(b)}`);
    const attributes = (cart) => Object.fromEntries(cart.attributes.map(({key, value}) => [key, value]));
    const lastCart = () => [...carts.values()].at(-1);
    const addToCart = async (page) => {
      await page.locator('form.add-to-cart-form:not(.express-buy) button[type=submit]:visible').first().click();
      await page.locator('.cart-added-checkout').waitFor();
    };
    const buyNow = (page) => page.locator('form.express-buy button[type=submit]:visible').first();

    const box = (page) => page.locator('.rich-content input[type=checkbox]');

    const cases = {
      'landing with ?ref=, variant, add, checkout from the dialog': async () => {
        // This machine's own address: Playwright leaves made-up headers out of some form posts and beacons.
        const {context, page, checkouts} = await visitor({address: null});
        await open(page, '/?ref=alice-fpv');
        const visit = await visitOf(page);
        expect(VISIT.test(visit), 'a visit id in sessionStorage');
        await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight / 2));
        await page.waitForTimeout(1200);
        await page.locator('a[href^="/products/openframe"]:visible').first().click();
        await page.waitForURL('**/products/openframe*');
        await page.waitForTimeout(1200);
        await page.locator('[role=radio][aria-checked=false]:visible').first().click();
        await page.waitForTimeout(300);
        await addToCart(page);
        same(attributes(lastCart()), {_ref: 'alice-fpv', _landing: '/', _visit: visit}, 'attributes after the add');
        await page.locator('.cart-added-checkout').click();
        await page.waitForURL(`https://${CHECKOUT_HOST}/**`);
        expect(checkouts.length === 1, 'one checkout');
        same(attributes(lastCart()), {_ref: 'alice-fpv', _landing: '/', _visit: visit, _visit_checkout: visit}, 'attributes after checkout');
        await has(visit, 'pageview', 'PDP View', 'Variant Select', 'Add to Cart', 'Checkout Click', 'Checkout Start', 'engagement');
        const stored = await rows(visit);
        same(stored.filter((r) => r.name === 'pageview').map((r) => r.path), ['/', '/products/openframe'], 'page views');
        expect(stored.findIndex((r) => r.name === 'PDP View') > stored.findIndex((r) => r.path === '/products/openframe' && r.name === 'pageview'), 'the page view comes first');
        same(stored.filter((r) => r.ref).map((r) => [r.name, r.ref]), [['pageview', 'alice-fpv']], 'the source, once');
        // WebKit shortens the User-Agent of the beacons of a closing page: another visitor hash, the same visit.
        expect(stored.every((r) => r.name === 'engagement' || r.visitor === stored[0].visitor) && stored.every((r) => r.browser && r.os === 'Mac' && r.device === 'Desktop' && r.bot === 0), `one visitor, system, device: ${JSON.stringify(stored.map((r) => [r.name, r.os, r.device, r.bot, r.visitor]))}`);
        const start = stored.find((r) => r.name === 'Checkout Start');
        expect(start.revenue_minor >= 3900 && start.currency === 'EUR' && start.path === '/products/openframe', `checkout start ${JSON.stringify(start)}`);
        const home = stored.find((r) => r.name === 'engagement' && r.path === '/');
        expect(home.eng_ms > 1000 && home.eng_ms < 60_000 && home.scroll >= 40 && home.pv === stored[0].id, `engagement ${JSON.stringify(home)}`);
        await context.close();
      },
      'checkout from the cart page, then a second order in the same tab': async () => {
        const {context, page} = await visitor();
        await open(page, '/products/openframe');
        const visit = await visitOf(page);
        await addToCart(page);
        const first = lastCart();
        await open(page, '/cart');
        await page.locator('#cart-checkout button[type=submit]').click();
        await page.waitForURL(`https://${CHECKOUT_HOST}/**`);
        same(attributes(first), {_landing: '/products/openframe', _visit: visit, _visit_checkout: visit}, 'first order');
        carts.delete(first.id); // paid: Shopify no longer knows the cart
        await open(page, '/products/openframe');
        await addToCart(page);
        expect(lastCart() !== first, 'a new cart');
        same(attributes(lastCart()), {_landing: '/products/openframe', _visit: visit}, 'second order');
        await context.close();
      },
      'Buy now carries the source and the visit': async () => {
        const {context, page, checkouts} = await visitor();
        await open(page, '/products/openfc-lite?utm_source=youtube&utm_medium=video&utm_content=dQw4w9WgXcQ');
        const visit = await visitOf(page);
        await buyNow(page).click();
        await page.waitForURL(`https://${CHECKOUT_HOST}/**`);
        same(attributes(lastCart()), {_utm_source: 'youtube', _utm_medium: 'video', _utm_content: 'dQw4w9WgXcQ', _landing: '/products/openfc-lite', _visit: visit, _visit_checkout: visit}, 'attributes');
        await has(visit, 'Buy Now', 'Checkout Start');
        const start = (await rows(visit)).find((r) => r.name === 'Checkout Start');
        same([start.props, start.path], ['{"product":"openfc-lite","entry":"buy-now"}', '/products/openfc-lite'], 'checkout start');
        // Back from checkout: the same visit, one more view when the browser kept or reloaded the page.
        await page.goBack();
        await page.waitForTimeout(1500);
        same(await visitOf(page), visit, 'the visit after Back');
        expect((await rows(visit)).filter((r) => r.name === 'pageview').length === 2, 'Back is a page view');
        await buyNow(page).click();
        await page.waitForURL(`https://${CHECKOUT_HOST}/**`);
        expect(checkouts.length === 2, 'Buy now works again after Back');
        await context.close();
      },
      'Buy now without JavaScript and before hydration': async () => {
        const {context, page} = await visitor({javaScriptEnabled: false});
        await page.goto('/products/openfc-lite');
        await buyNow(page).click();
        await page.waitForURL(`https://${CHECKOUT_HOST}/**`);
        same(attributes(lastCart()), {}, 'no fields without JavaScript');
        await context.close();
        const early = await visitor();
        await early.context.route('**/assets/*.js', async (route) => { await new Promise((r) => setTimeout(r, 4000)); await route.continue().catch(() => undefined); });
        await early.page.goto('/products/openfc-lite', {waitUntil: 'commit'});
        await buyNow(early.page).click();
        await early.page.waitForURL(`https://${CHECKOUT_HOST}/**`);
        same(attributes(lastCart()), {}, 'no fields before hydration');
        await early.context.close();
      },
      'a refused or slow attribute write never stops a purchase, the next step repairs it': async () => {
        const {context, page} = await visitor();
        await open(page, '/products/openframe');
        const visit = await visitOf(page);
        fault.attributes = 'fail';
        try {
          await addToCart(page);
          same(attributes(lastCart()), {}, 'the write failed');
          fault.attributes = 'slow';
          const started = Date.now();
          await page.locator('.cart-added-checkout').click();
          await page.waitForURL(`https://${CHECKOUT_HOST}/**`);
          expect(Date.now() - started < 5000, `checkout waited ${Date.now() - started} ms`);
        } finally {
          fault.attributes = null;
        }
        await page.goBack();
        await page.waitForTimeout(1000);
        await open(page, '/cart');
        await page.locator('#cart-checkout button[type=submit]').click();
        await page.waitForURL(`https://${CHECKOUT_HOST}/**`);
        same([attributes(lastCart())._landing, attributes(lastCart())._visit_checkout], ['/products/openframe', visit], 'repaired at checkout');
        await context.close();
      },
      'reload, back, forward, hash and variant': async () => {
        const {context, page} = await visitor();
        await open(page, '/products/openframe?Model=x');
        const visit = await visitOf(page);
        await page.evaluate(() => { window.location.hash = 'specs'; });
        await page.reload();
        await page.waitForTimeout(1500);
        same(await visitOf(page), visit, 'the visit after a reload');
        await page.locator('a[href="/cart"]:visible, a[href="/products"]:visible').first().click();
        await page.waitForTimeout(1500);
        await page.goBack();
        await page.waitForTimeout(1500);
        await page.goForward();
        await page.waitForTimeout(1500);
        const paths = (await rows(visit)).filter((r) => r.name === 'pageview').map((r) => r.path);
        expect(paths.length === 5 && paths[0] === '/products/openframe' && paths[1] === '/products/openframe' && paths[3] === '/products/openframe' && paths[2] === paths[4], `views ${paths}`);
        await context.close();
      },
      'a second tab is a visit of its own by the same visitor': async () => {
        const {context, page} = await visitor();
        await open(page, '/');
        const second = await context.newPage();
        await open(second, '/products/openframe');
        const [a, b] = [await visitOf(page), await visitOf(second)];
        expect(a !== b, 'two visits');
        await has(a, 'pageview');
        await has(b, 'pageview');
        same((await rows(a))[0].visitor, (await rows(b))[0].visitor, 'one visitor');
        await context.close();
      },
      'an idle tab starts a new visit, a 404 and an outbound link count': async () => {
        const {context, page} = await visitor();
        await open(page, '/');
        const first = await visitOf(page);
        await page.evaluate(() => sessionStorage.setItem('od-visit', JSON.stringify({id: JSON.parse(sessionStorage.getItem('od-visit')).id, at: Date.now() - 31 * 60_000})));
        await open(page, '/no-such-page-here');
        const visit = await visitOf(page);
        expect(visit !== first, 'a new visit');
        await has(visit, 'pageview', '404');
        await context.route('https://github.com/**', (route) => route.fulfill({contentType: 'text/html', body: 'x'}));
        await open(page, '/');
        const popup = context.waitForEvent('page', {timeout: 5000}).catch(() => null);
        await page.locator('a[href^="https://github.com"]:visible').first().click();
        await popup;
        await has(visit, 'Outbound Link: Click');
        expect(/^\{"url":"github\.com[^?]*"\}$/.test((await rows(visit)).find((r) => r.name === 'Outbound Link: Click').props), 'host and path of the link');
        await context.close();
      },
      'blocked storage still sells and counts': async () => {
        const {context, page, requests} = await visitor({blockStorage: true});
        await open(page, '/products/openframe?ref=bob');
        await addToCart(page);
        const visit = attributes(lastCart())._visit;
        expect(VISIT.test(visit) && attributes(lastCart())._ref === 'bob', 'visit and source from memory');
        await page.locator('.cart-added-checkout').click();
        await page.waitForURL(`https://${CHECKOUT_HOST}/**`);
        await has(visit, 'pageview', 'PDP View', 'Add to Cart', 'Checkout Click', 'Checkout Start');
        expect(requests.some((r) => r.url().endsWith('/api/visit')), 'requests');
        await context.close();
      },
      'a blocked endpoint still sells and the order still names its visit': async () => {
        const {context, page} = await visitor();
        await context.route('**/api/visit', (route) => route.abort());
        await open(page, '/products/openframe');
        const visit = await visitOf(page);
        await addToCart(page);
        await page.locator('.cart-added-checkout').click();
        await page.waitForURL(`https://${CHECKOUT_HOST}/**`);
        same(attributes(lastCart())._visit_checkout, visit, 'the visit on the order');
        await has(visit, 'Checkout Start');
        await context.close();
      },
      'opt-out on /cookie-settings, in every language, survives clearing': async () => {
        const {context, page, requests} = await visitor();
        for (const [lang, label] of [['nl', 'Bezoekstatistieken'], ['fr', 'Statistiques de visite'], ['en', 'Visit statistics']]) {
          await open(page, `/${lang}/cookie-settings`).catch(() => undefined);
          const heading = page.getByRole('heading', {name: label});
          if (lang !== 'en' && !(await heading.count())) {
            await context.addCookies([{name: 'opendrone_lang', value: lang, url: on.base}]);
            await open(page, '/cookie-settings');
          }
          if (lang === 'en' && !(await heading.count())) {
            await context.addCookies([{name: 'opendrone_lang', value: 'en', url: on.base}]);
            await open(page, '/cookie-settings');
          }
          expect(await heading.count(), `${lang} heading`);
        }
        const before = await visitOf(page);
        await page.waitForTimeout(1200);
        await box(page).uncheck();
        same(await page.evaluate(() => [localStorage.getItem('od-no-stats'), localStorage.getItem('plausible_ignore'), sessionStorage.getItem('od-visit')]), ['1', 'true', null], 'storage');
        await page.waitForTimeout(500);
        const seen = requests.length;
        await page.locator('.rich-content button').click();
        same(await page.evaluate(() => [localStorage.getItem('od-no-stats'), localStorage.getItem('plausible_ignore')]), ['1', 'true'], 'kept after "clear all"');
        await open(page, '/products/openframe');
        await addToCart(page);
        await page.locator('.cart-added-checkout').click();
        await page.waitForURL(`https://${CHECKOUT_HOST}/**`);
        expect(!requests.slice(seen).some((r) => r.url().endsWith('/api/visit')), 'no request after the opt-out');
        same(Object.keys(attributes(lastCart())), ['_landing'], 'no visit on the cart');
        expect(!(await names(before)).includes('Checkout Start'), 'no checkout start');
        await open(page, '/cookie-settings');
        expect(!(await box(page).isChecked()), 'the box shows the choice');
        await box(page).check();
        same(await page.evaluate(() => [localStorage.getItem('od-no-stats'), localStorage.getItem('plausible_ignore')]), [null, null], 'both undone');
        await open(page, '/');
        expect(await visitOf(page), 'counting again');
        await context.close();
      },
      'flag off: no request, no storage key, no attribute, no switch': async () => {
        const {context, page, requests} = await visitor({stack: off});
        await open(page, '/cookie-settings');
        expect(!(await box(page).count()), 'no switch');
        await open(page, '/products/openframe?ref=alice');
        await addToCart(page);
        await page.locator('.cart-added-checkout').click();
        await page.waitForURL(`https://${CHECKOUT_HOST}/**`);
        same(Object.keys(attributes(lastCart())), ['_landing'], 'attributes');
        await page.goBack();
        same(await page.evaluate(() => [...Object.keys(sessionStorage), ...Object.keys(localStorage)].filter((k) => /visit|stats/.test(k))), [], 'storage keys');
        expect(!requests.some((r) => r.url().includes('/api/visit') || (r.postData() ?? '').includes('attr_visit')), 'no request, no field');
        const direct = await context.request.post('/api/visit', {data: '{}', headers: {Origin: off.base}});
        same([direct.status(), direct.headers()['cache-control'], direct.headers()['set-cookie']], [204, 'no-store', undefined], 'the endpoint');
        await context.close();
      },
    };

    for (const [name, test] of Object.entries(cases)) {
      if (!name.toLowerCase().includes((process.env.ONLY ?? '').toLowerCase())) continue;
      const started = Date.now();
      try {
        await test();
        results.push(true);
        log(`ok   ${engine}: ${name} (${Date.now() - started} ms)`);
      } catch (error) {
        results.push(false);
        log(`FAIL ${engine}: ${name}\n     ${String(error?.message ?? error).split('\n').slice(0, 6).join('\n     ')}`);
      }
    }
    await browser.close();
  }
  await Promise.all([on.worker.dispose(), off.worker.dispose()]);
  const failed = results.filter((ok) => !ok).length;
  log(`${results.length - failed} of ${results.length} passed in ${engines.join(', ')}; ${writes} attribute writes`);
  process.exit(failed || !results.length ? 1 : 0);
}
