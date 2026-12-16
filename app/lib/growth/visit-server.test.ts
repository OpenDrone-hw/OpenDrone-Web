import assert from 'node:assert/strict';
import {readdirSync, readFileSync} from 'node:fs';
import {describe, it} from 'node:test';
import {testD1} from '../support/testing.ts';
import {
  _forgetFull,
  brusselsDay,
  CHECKOUT_START,
  daySalt,
  EVENT_NAMES,
  handleStaffVisits,
  handleVisit,
  ipPrefix,
  LIMITS,
  looksPersonal,
  parseVisitBody,
  PROP_KEYS,
  purgeVisits,
  recordCheckoutStart,
} from './visit-server.ts';
import {templateLink, templatePath} from './visit-path.ts';
import {LEGAL_SLUGS} from '../legal-slugs.ts';
import {fixedSitemapPaths} from '../sitemap-paths.ts';
import {isMachine, parseAgent} from './visit-ua.ts';
import {randomId, VISIT_ID} from './visit-shared.ts';

const UA = {
  chrome: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36',
  iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1',
};
const TOKEN = 'a-long-enough-test-token';
const ON = {VISIT_STATS_ENABLED: '1', SUPPORT_STAFF_API_TOKEN: TOKEN};
const NOW = Date.UTC(2026, 11, 1, 12);
const VISIT = 'V'.repeat(22);

const event = (over: Record<string, unknown> = {}) => ({id: randomId(), n: 'pageview', t: 0, p: '/products/openrx', ...over});
const payload = (events: unknown[], over: Record<string, unknown> = {}) => JSON.stringify({v: 1, visit: VISIT, events, ...over});

function post(body: string | null, headers: Record<string, string> = {}, cf?: unknown): Request {
  const request = new Request('https://opendrone.be/api/visit', {
    method: 'POST',
    headers: {
      Origin: 'https://opendrone.be', 'User-Agent': UA.chrome, 'Accept-Language': 'nl', 'CF-Connecting-IP': '203.0.113.7', 'CF-IPCountry': 'BE', 'Content-Type': 'text/plain', ...headers,
    },
    body,
  });
  if (cf) Object.defineProperty(request, 'cf', {value: cf});
  return request;
}

type Row = Record<string, unknown> & {id: string; name: string; visitor: string};
async function setup() {
  _forgetFull();
  const db = (await testD1())!;
  const env = {...ON, SUPPORT_DB: db};
  const send = async (request: Request, now = NOW, e: Record<string, unknown> = env) => {
    const work: Promise<unknown>[] = [];
    const res = await handleVisit(request, e, (p) => void work.push(p), now);
    await Promise.all(work);
    assert.equal(res.status, 204);
    assert.equal(res.headers.get('Cache-Control'), 'no-store');
    assert.equal(res.headers.get('Set-Cookie'), null);
    assert.equal(await res.text(), '');
  };
  const rows = async () => (await db.prepare('SELECT * FROM visit_events ORDER BY seq').all<Row>()).results;
  const staff = async (query = '', headers: Record<string, string> = {Authorization: `Bearer ${TOKEN}`}, e: Record<string, unknown> = env) =>
    handleStaffVisits(new Request(`https://opendrone.be/api/staff/visits${query}`, {headers}), e);
  return {db, env, send, rows, staff};
}

describe('POST /api/visit', () => {
  it('stores the fields of the contract and nothing that names a person', async () => {
    const {send, rows} = await setup();
    const pv = randomId();
    await send(post(payload([
      event({id: pv, t: 1500, p: '/products/openrx?email=jan@example.com', r: 'WWW.Google.com', q: {source: 'YouTube', medium: 'video', campaign: 'launch', content: 'dQw4w9WgXcQ', ref: 'Alice'}}),
      event({n: 'Add to Cart', props: {product: 'openrx', sku: 'OPENRX-LITE', secret: 'x', placement: 'jan@example.com'}, rev: {amount: 24.99, currency: 'EUR'}}),
      event({n: 'engagement', pv, eng: {ms: 12345.6, scroll: 80}}),
      event({n: 'Outbound Link: Click', props: {url: 'https://wa.me/32470123456?text=hi'}}),
    ]), {}, {region: 'Flanders', city: 'Leuven', asn: 6848}));
    const [view, add, engagement, link] = await rows();
    assert.deepEqual({...view, visitor: VISIT_ID.test(view.visitor)}, {
      seq: 1, id: pv, received_at: NOW, at: NOW - 1500, visit: VISIT, visitor: true, name: 'pageview', path: '/products/openrx',
      ref_host: 'www.google.com', utm_source: 'youtube', utm_medium: 'video', utm_campaign: 'launch', utm_content: 'dQw4w9WgXcQ', ref: 'alice',
      country: 'BE', region: 'Flanders', device: 'Desktop', browser: 'Chrome', os: 'Windows', props: null, revenue_minor: null, currency: null,
      eng_ms: null, scroll: null, pv: null, bot: 0,
    });
    assert.deepEqual([add.props, add.revenue_minor, add.currency], ['{"product":"openrx","sku":"OPENRX-LITE"}', 2499, 'EUR']);
    assert.deepEqual([engagement.eng_ms, engagement.scroll, engagement.pv], [12346, 80, pv]);
    assert.equal(link.props, '{"url":"wa.me/:id"}');
    assert.doesNotMatch(JSON.stringify(await rows()), /203\.0\.113|Mozilla|Leuven|jan@|32470/);
  });

  it('answers 204 and stores nothing when off, cross-site, a machine or a prefetch', async () => {
    const {send, rows, db} = await setup();
    const body = payload([event()]);
    await send(post(body), NOW, {SUPPORT_DB: db});
    await send(post(body), NOW, {...ON, VISIT_STATS_ENABLED: 'true', SUPPORT_DB: db});
    await send(post(body), NOW, ON);
    await send(post(body, {Origin: 'https://evil.example'}));
    for (const ua of ['', 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)', UA.chrome.replace('Chrome/', 'HeadlessChrome/'), 'curl/8.7.1', 'python-requests/2.32']) {
      await send(post(body, {'User-Agent': ua}));
    }
    await send(post(body, {'Sec-Purpose': 'prefetch;prerender'}));
    await send(post(body, {Purpose: 'prefetch'}));
    assert.deepEqual(await rows(), []);
    assert.deepEqual((await db.prepare('SELECT * FROM visit_salts').all()).results, []);
  });

  it('marks a doubtful browser instead of dropping it', async () => {
    const {send, rows} = await setup();
    const beacon = post(payload([event()])); // a header a browser may leave out
    beacon.headers.delete('Accept-Language');
    await send(beacon);
    await send(post(payload([event()]), {}, {asn: 16509}));
    await send(post(payload([event()]), {'User-Agent': 'SomethingElse/1.0'}));
    await send(post(payload([event()]), {}, {asn: 13335}));
    assert.deepEqual((await rows()).map((r) => r.bot), [0, 1, 1, 0]);
  });

  it('takes hostile bodies without an error or a row', async () => {
    const {send, rows} = await setup();
    const bad = [
      null, '', '{', 'null', '[]', '"x"', '1', payload([]), payload([event()], {v: 2}), payload([event()], {visit: 'short'}), payload([event()], {visit: {toString: 'x'}}),
      payload(Array.from({length: 21}, () => event())), payload([event()]) + ' '.repeat(8192), '['.repeat(8000),
      `{"v":1,"visit":"${VISIT}","events":${'['.repeat(3000)}${']'.repeat(3000)}}`, `{"v":1,"visit":"${VISIT}","events":[null,1,"x",[],{}]}`,
      payload([event({n: 'DROP TABLE'}), event({n: CHECKOUT_START}), event({n: 'constructor'}), event({p: 'products'}), event({p: 7}), event({id: 'x'}), event({p: `/${'x'.repeat(3000)}`})]),
      payload([event({n: 'engagement'}), event({n: 'engagement', pv: VISIT}), event({n: 'engagement', pv: VISIT, eng: {ms: 'x'}})]),
    ];
    for (const body of bad) await send(post(body));
    // A chunked body says nothing about its length.
    const stream = new ReadableStream({pull: (c) => c.enqueue(new Uint8Array(4096).fill(32))});
    await send(new Request('https://opendrone.be/api/visit', {method: 'POST', body: stream, duplex: 'half', headers: {Origin: 'https://opendrone.be', 'User-Agent': UA.chrome}} as RequestInit));
    assert.deepEqual(await rows(), []);
  });

  it('keeps the good part of an event with bad parts, SQL and markup as plain text', async () => {
    const {send, rows} = await setup();
    await send(post(`{"v":1,"visit":"${VISIT}","events":[{"id":"${'a'.repeat(22)}","n":"PDP View","t":-5,"p":"/products/x","r":"https://evil/","q":{"source":["x"],"medium":"<b>","campaign":"0470 12 34 56","content":"<x>","ref":"../x"},"props":{"__proto__":{"product":"p"},"product":"'); DROP TABLE visit_events;--","variant":"\\ud800 \\u0000\\u202ehé 日本","sku":{"a":1},"source":"${'é'.repeat(500)}"},"rev":{"amount":1e99,"currency":"EUR"}}]}`));
    const [row] = await rows();
    assert.deepEqual([row.at, row.ref_host, row.utm_source, row.utm_medium, row.utm_campaign, row.utm_content, row.ref, row.revenue_minor], [NOW, null, null, null, null, null, null, null]);
    assert.deepEqual(JSON.parse(String(row.props)), {product: "'); DROP TABLE visit_events;--", variant: 'hé 日本', source: 'é'.repeat(64)});
  });

  it('counts a repeated request once and clamps times', async () => {
    const {send, rows} = await setup();
    const body = payload([event({t: 9e15}), event({t: -1e9}), event({t: 'x'}), event({n: 'engagement', pv: VISIT, eng: {ms: 9e15, scroll: 900}})]);
    await send(post(body));
    await send(post(body), NOW + 5000);
    const stored = await rows();
    assert.equal(stored.length, 4);
    assert.deepEqual(stored.map((r) => NOW - Number(r.at)), [86_400_000, 0, 0, 0]);
    assert.deepEqual([stored[3].eng_ms, stored[3].scroll], [86_400_000, 100]);
  });

  it('cuts a list of SKUs at a whole entry', () => {
    const skus = ['OPENFC-LITE-2020', 'OPENESC-2020', 'OPENRX-LITE', 'OPENFRAME-3-INCH', 'OPENMOTOR-1604'].join('+');
    const parsed = parseVisitBody(payload([event({n: 'Add to Cart', props: {sku: skus}})]))!;
    assert.deepEqual(JSON.parse(parsed.events[0].props!), {sku: 'OPENFC-LITE-2020+OPENESC-2020+OPENRX-LITE+OPENFRAME-3-INCH'});
  });

  it('gives a visitor another hash per day, browser and network, the same within the day', async () => {
    const {send, rows} = await setup();
    const hash = async (headers: Record<string, string>, now: number) => {
      await send(post(payload([event()]), headers), now);
      return (await rows()).at(-1)!.visitor;
    };
    const evening = Date.UTC(2026, 11, 1, 22, 59); // 23:59 in Brussels
    const base = await hash({}, evening);
    assert.equal(await hash({}, NOW), base);
    assert.notEqual(await hash({}, evening + 120_000), base, 'after midnight in Brussels');
    assert.notEqual(await hash({'CF-Connecting-IP': '203.0.113.8'}, NOW), base);
    assert.notEqual(await hash({'User-Agent': UA.iphone}, NOW), base);
    const v6 = await hash({'CF-Connecting-IP': '2001:db8:1:2:aaaa::1'}, NOW);
    assert.equal(await hash({'CF-Connecting-IP': '2001:db8:1:2:bbbb::9'}, NOW), v6);
  });

  it('makes one salt per day when many requests arrive at once', async () => {
    const {db} = await setup();
    const salts = await Promise.all(Array.from({length: 20}, () => daySalt(db, NOW)));
    assert.equal(new Set(salts).size, 1);
    assert.equal(salts[0].length, 43);
  });

  it('drops what is over the limit of a visitor hash', async () => {
    const {send, rows} = await setup();
    const batch = () => payload(Array.from({length: 20}, () => event()));
    for (let i = 0; i < 8; i++) await send(post(batch()));
    assert.equal((await rows()).length, LIMITS.visitorPerMinute);
    await send(post(batch(), {'CF-Connecting-IP': '203.0.113.8'}));
    await send(post(batch()), NOW + 61_000);
    assert.equal((await rows()).length, LIMITS.visitorPerMinute + 40);
  });

  it('asks the limiter per address before the database, whatever the User-Agent', async () => {
    const {rows, db, send} = await setup();
    let touched = 0;
    const counted = {prepare: (sql: string) => { touched++; return db.prepare(sql); }, batch: (list: D1PreparedStatement[]) => db.batch(list)} as D1Database;
    const asked: Array<{key: string; delta?: number}> = [];
    let left = 40;
    const limiter = {limit: async (o: {key: string; delta?: number}) => { asked.push(o); left -= o.delta ?? 1; return {success: left >= 0}; }};
    for (let i = 0; i < 10; i++) {
      const before = touched;
      await send(post(payload(Array.from({length: 20}, () => event())), {'User-Agent': `${UA.chrome} Edg/${i}`, 'CF-Connecting-IP': `2001:db8:1:2::${i}`}), NOW, {...ON, SUPPORT_DB: counted, VISIT_LIMITER: limiter});
      if (i >= 2) assert.equal(touched, before, 'no read for a refused request');
    }
    assert.equal((await rows()).length, 40);
    assert.deepEqual([...new Set(asked.map((o) => `${o.key} ${o.delta}`))], ['visit:2001:db8:1:2 20']);
  });

  it('counts requests per address itself when the binding is missing or broken', async (t) => {
    t.mock.method(console, 'warn', () => undefined);
    const {rows, send, env} = await setup();
    const limiter = {limit: async () => { throw new Error('down'); }};
    for (let i = 0; i < LIMITS.requestsPerMinute + 20; i++) {
      await send(post(payload([event()]), {'User-Agent': `${UA.chrome} Edg/${i}`, 'CF-Connecting-IP': '203.0.113.99'}), NOW, i % 2 ? env : {...env, VISIT_LIMITER: limiter});
    }
    assert.equal((await rows()).length, LIMITS.requestsPerMinute);
  });

  it('closes for the hour when it is full, leaves the database alone, and still writes Checkout Start', async () => {
    const {send, rows, db, env} = await setup();
    let touched = 0;
    const counted = {prepare: (sql: string) => { touched++; return db.prepare(sql); }, batch: (list: D1PreparedStatement[]) => db.batch(list)} as D1Database;
    await send(post(payload([event()])));
    await db.prepare('UPDATE sqlite_sequence SET seq = ?').bind(LIMITS.perHour).run();
    await send(post(payload([event()])), NOW + 1000); // fills the hour
    const one = (now: number) => send(post(payload([event()])), now, {...env, SUPPORT_DB: counted});
    await one(NOW + 2000); // finds it full
    const before = touched;
    assert.ok(before > 0);
    await one(NOW + 3000);
    await one(NOW + 200_000);
    assert.equal(touched, before, 'not asked again');
    assert.equal((await rows()).length, 2);
    await recordCheckoutStart(new Request('https://opendrone.be/api/shopify/cart', {headers: {'User-Agent': UA.chrome}}), env, {visit: VISIT, entry: 'cart', product: 'x', value: {amount: '1', currencyCode: 'EUR'}}, undefined, NOW + 3000);
    assert.equal((await rows()).length, 3);
    await one(NOW + 62 * 60_000);
    assert.equal((await rows()).length, 4, 'open again an hour later');
  });

  it('keeps only the host of a link on support and account pages', async () => {
    const {send, rows} = await setup();
    const link = (p: string, url: string) => event({n: 'Outbound Link: Click', p, props: {url}});
    await send(post(payload([link('/support/t/OD-7K3M-9QXZ', 'https://track.example/jan/123'), link('/Account', 'x.example/jan'), link('/support', '/files/secret.pdf'), link('/products/openrx', 'github.com/OpenDrone-hw/OpenRX')])));
    assert.deepEqual((await rows()).map((r) => [r.path, r.props]), [
      ['/support/t/:id', '{"url":"track.example"}'], ['/account', '{"url":"x.example"}'], ['/support', '{"url":"/:id"}'], ['/products/openrx', '{"url":"github.com/OpenDrone-hw/OpenRX"}'],
    ]);
  });

  it('answers 204 when the database is gone', async (t) => {
    const logged = t.mock.method(console, 'error', () => undefined);
    const {send} = await setup();
    const broken = {prepare: () => { throw new Error('D1_ERROR'); }, batch: async () => []} as unknown as D1Database;
    await send(post(payload([event()])), NOW, {...ON, SUPPORT_DB: broken});
    assert.equal(logged.mock.callCount(), 1);
    assert.doesNotMatch(JSON.stringify(logged.mock.calls[0].arguments), /203|Mozilla|openrx/);
  });
});

describe('days, addresses and names', () => {
  it('follows Brussels time over both clock changes', () => {
    assert.equal(brusselsDay(Date.UTC(2026, 2, 28, 22, 59)), '2026-03-28'); // CET
    assert.equal(brusselsDay(Date.UTC(2026, 2, 28, 23, 0)), '2026-03-29'); // the 23-hour day
    assert.equal(brusselsDay(Date.UTC(2026, 2, 29, 21, 59)), '2026-03-29'); // CEST
    assert.equal(brusselsDay(Date.UTC(2026, 2, 29, 22, 0)), '2026-03-30');
    assert.equal(brusselsDay(Date.UTC(2026, 9, 24, 22, 0)), '2026-10-25'); // the 25-hour day
    assert.equal(brusselsDay(Date.UTC(2026, 9, 25, 22, 59)), '2026-10-25');
    assert.equal(brusselsDay(Date.UTC(2026, 9, 25, 23, 0)), '2026-10-26');
  });

  it('cuts IPv6 to its /64', () => {
    assert.equal(ipPrefix('203.0.113.7'), '203.0.113.7');
    assert.equal(ipPrefix('::ffff:203.0.113.7'), '203.0.113.7');
    assert.equal(ipPrefix('2001:0DB8:0001:0002:aaaa:bbbb:cccc:dddd'), '2001:db8:1:2');
    assert.equal(ipPrefix('2001:db8::1'), '2001:db8:0:0');
    assert.equal(ipPrefix('::1'), '0:0:0:0');
    assert.equal(ipPrefix('fe80::1%en0'), 'fe80:0:0:0');
    assert.equal(ipPrefix(''), '');
  });

  it('knows addresses and phone numbers', () => {
    for (const v of ['jan@example.com', 'jan%40example.com', '+32 470 12 34 56', '016 12 34 56 7', '(0470) 12-34-56', 'jan 0470 12 34 56 x', 'bel +32(0)470/12.34.56', '０４７０１２３４５６', 'jan (at) example.com', 'jan[AT]example', 'jan at example dot com', 'jan+at+example.com']) assert.equal(looksPersonal(v), true, v);
    for (const v of ['OPENFC-LITE-2020', '3-inch / 20x20', '2026-12-01', 'launch-20261201', '42', 'OPENFC-LITE-2020+OPENESC-2020', 'look at this', 'dQw4w9WgXcQ', '2306 6S 1700KV']) assert.equal(looksPersonal(v), false, v);
  });

  it('keeps the public pages and hides everything else', () => {
    const pages = [...fixedSitemapPaths(), ...LEGAL_SLUGS.flatMap((slug) => [`/${slug}`, `/nl/${slug}`]), '/cart', '/support', '/support/find', '/account', '/account/invoices', '/doc/openfc-lite-2020', '/products/openfc-lite', '/blog/openfc-first-flight-2026', '/shop/news/batch-2'];
    for (const path of pages) assert.equal(templatePath(path), path);
    const changed: Array<[string, string | null]> = [
      ['/Products/OpenRX/?Model=Lite#specs', '/products/openrx'],
      ['//products//openrx', '/products/openrx'],
      ['/doc/OPENFC-LITE-2020', '/doc/openfc-lite-2020'],
      ['/ACCOUNT/invoices/F2026-0012', '/account/invoices/:id'],
      ['/account//Invoices//F2026-0012', '/account/invoices/:id'],
      ['/%61ccount/invoices/F2026-0012', '/account/invoices/:id'],
      ['/account%2Finvoices%2FF2026-0012', '/account/invoices/:id'],
      ['/account%252Finvoices%252FF2026-0012', '/:other'],
      ['/account/orders/1042/edit', '/account/orders/:id'],
      ['/account/jan-peeters', '/account/:id'],
      ['/account/jan-peeters/x', '/account/:id'],
      ['/Cart/c/hWN3xyz?key=x', '/cart/:id'],
      ['/cart/c/abc', '/cart/:id'],
      ['/support/t/OD-7K3M-9QXZ', '/support/t/:id'],
      ['/support/resume/token', '/support/resume/:id'],
      ['/support/resume?t=token', '/support/resume'],
      ['/newsletter/confirm/token', '/newsletter/confirm/:id'],
      ['/newsletter/unsubscribe/token', '/newsletter/unsubscribe/:id'],
      ['/shop/invoice/123', '/shop/invoice/:id'],
      ['/shop/order/123', '/shop/order/:id'],
      ['/DISCOUNT/JAN-10', '/discount/:id'],
      ['/nl/account/jan', '/:other'],
      ['/jan-peeters', '/:other'],
      ['/no-such-page', '/:other'],
      ['/products/a/b/c', '/:other'],
      ['/products/jan@example.com', '/:other'],
      ['/products/0470-12-34-56', '/:other'],
      ['/blog/6f9619ff-8b86-d011-b42d-00c04fc964ff', '/:other'],
      ['/blog/Zx81QwErTyUiOpAsDf12', '/:other'],
      ['/products/%E0%A4%A', '/:other'],
      ['/products/<script>', '/:other'],
      ['/products/x%3Fmail=jan', '/products/x'],
      ['https://evil.example', null],
      ['', null],
    ];
    for (const [path, want] of changed) assert.equal(templatePath(path), want, path);
    assert.equal(templateLink('/Build-guides/openframe.pdf?x=1'), '/Build-guides/openframe.pdf');
    assert.equal(templateLink('/32470123456/x'), '/:id/x');
  });

  it('names browsers, systems and devices as Plausible does', () => {
    const ios = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)';
    const android = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko)';
    const cases: Array<[string, string | null, string | null, string]> = [
      [UA.chrome, 'Chrome', 'Windows', 'Desktop'],
      [`${UA.chrome} Edg/142.0.0.0`, 'Microsoft Edge', 'Windows', 'Desktop'],
      [`${UA.chrome} OPR/125.0.0.0`, 'Opera', 'Windows', 'Desktop'],
      ['Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15', 'Safari', 'Mac', 'Desktop'],
      ['Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)', 'Safari', 'Mac', 'Desktop'],
      ['Mozilla/5.0 (X11; Linux x86_64; rv:145.0) Gecko/20100101 Firefox/145.0', 'Firefox', 'GNU/Linux', 'Desktop'],
      ['Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36', 'Chrome', 'Chrome OS', 'Desktop'],
      [UA.iphone, 'Safari', 'iOS', 'Mobile'],
      [`${ios} CriOS/142.0 Mobile/15E148 Safari/604.1`, 'Chrome', 'iOS', 'Mobile'],
      [`${ios} FxiOS/145.0 Mobile/15E148 Safari/605.1.15`, 'Firefox', 'iOS', 'Mobile'],
      [`${ios} Mobile/15E148`, 'Mobile App', 'iOS', 'Mobile'],
      [`${ios} Mobile/15E148 Instagram 400.0`, 'Mobile App', 'iOS', 'Mobile'],
      ['Mozilla/5.0 (iPad; CPU OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1', 'Safari', 'iPadOS', 'Tablet'],
      [`${android} Chrome/142.0.0.0 Mobile Safari/537.36`, 'Chrome', 'Android', 'Mobile'],
      [`${android} Chrome/142.0.0.0 Safari/537.36`, 'Chrome', 'Android', 'Tablet'],
      [`${android} SamsungBrowser/28.0 Chrome/130.0.0.0 Mobile Safari/537.36`, 'Samsung Browser', 'Android', 'Mobile'],
      ['Mozilla/5.0 (Linux; Android 14; SM-S911B; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/142.0.0.0 Mobile Safari/537.36', 'Mobile App', 'Android', 'Mobile'],
      ['Mozilla/5.0 (Android 14; Mobile; rv:145.0) Gecko/145.0 Firefox/145.0', 'Firefox', 'Android', 'Mobile'],
      ['x', null, null, 'Desktop'],
    ];
    for (const [ua, browser, os, device] of cases) assert.deepEqual(parseAgent(ua), {browser, os, device}, ua);
    for (const ua of ['Mozilla/5.0 (Linux; Android 11; CUBOT NOTE 20) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Mobile Safari/537.36', ...cases.slice(0, -1).map(([ua]) => ua)]) assert.equal(isMachine(ua), false, ua);
    for (const ua of ['Discordbot/2.0', 'facebookexternalhit/1.1', 'Mozilla/5.0 (compatible; AhrefsBot/7.0)', 'GPTBot/1.2', 'WhatsApp/2.23', 'Chrome-Lighthouse', 'bingbot', 'Mozilla/5.0 (compatible; bingbot/2.0)', null]) assert.equal(isMachine(ua), true, String(ua));
  });

  it('allows exactly the events and props the shop fires', () => {
    const app = new URL('../../', import.meta.url);
    const fired = new Set<string>(['pageview', 'engagement', 'Outbound Link: Click', 'File Download']);
    for (const file of readdirSync(app, {recursive: true, encoding: 'utf8'})) {
      if (!/\.tsx?$/.test(file) || /\.test\.ts$/.test(file)) continue;
      for (const [, name] of readFileSync(new URL(file, app), 'utf8').matchAll(/trackEvent\(\s*'([^']+)'/g)) fired.add(name);
    }
    assert.deepEqual([...EVENT_NAMES].sort(), [...fired].sort());
    const parsed = parseVisitBody(payload([event({n: 'PDP View', props: Object.fromEntries(PROP_KEYS.map((k) => [k, 'x.be/a']))})]));
    assert.equal(Object.keys(JSON.parse(parsed!.events[0].props!) as object).length, PROP_KEYS.length);
  });
});

describe('Checkout Start', () => {
  const submit = (headers: Record<string, string> = {}) =>
    new Request('https://opendrone.be/api/shopify/cart', {
      method: 'POST', headers: {'User-Agent': UA.iphone, 'Accept-Language': 'nl', 'CF-Connecting-IP': '203.0.113.7', 'CF-IPCountry': 'BE', Referer: 'https://opendrone.be/products/openfc-lite?x=1', ...headers},
    });
  const start = {visit: VISIT, entry: 'buy-now', product: 'openfc-lite+openesc', value: {amount: '89.90', currencyCode: 'EUR'}} as const;

  it('is written by the Worker with the visit, the product and the value', async () => {
    const {env, rows} = await setup();
    await recordCheckoutStart(submit(), env, start, {region: 'Flanders'}, NOW);
    const [row] = await rows();
    assert.deepEqual([row.name, row.visit, row.path, row.props, row.revenue_minor, row.currency, row.region, row.device, row.bot], [
      CHECKOUT_START, VISIT, '/products/openfc-lite', '{"product":"openfc-lite+openesc","entry":"buy-now"}', 8990, 'EUR', 'Flanders', 'Mobile', 0,
    ]);
  });

  it('is silent when off, for a machine, for a bad visit and when the database is gone', async (t) => {
    t.mock.method(console, 'error', () => undefined);
    const {env, rows, db} = await setup();
    await recordCheckoutStart(submit(), {SUPPORT_DB: db}, start);
    await recordCheckoutStart(submit({'User-Agent': 'curl/8'}), env, start);
    await recordCheckoutStart(submit(), env, {...start, visit: 'x'});
    await recordCheckoutStart(submit(), {...env, SUPPORT_DB: {} as D1Database}, start);
    assert.deepEqual(await rows(), []);
  });
});

describe('GET /api/staff/visits', () => {
  type Answer = {events: Array<Record<string, unknown> & {seq: number}>; head: number; more: boolean; enabled: boolean};

  it('needs the staff token', async () => {
    const {staff, db} = await setup();
    assert.equal((await staff('', {})).status, 401);
    assert.equal((await staff('', {Authorization: 'Bearer wrong'})).status, 401);
    assert.equal((await staff('', {Authorization: 'Bearer x'}, {SUPPORT_DB: db})).status, 503);
    assert.equal((await staff('', undefined, ON)).status, 503);
    for (const query of ['?after=-1', '?after=x', '?limit=0', '?limit=1001', "?after=1'--"]) assert.equal((await staff(query)).status, 400, query);
  });

  it('pages by seq and keeps answering while off', async () => {
    const {send, staff, db} = await setup();
    assert.deepEqual(await (await staff()).json(), {events: [], head: 0, more: false, enabled: true});
    await send(post(payload([event({n: 'PDP View', props: {product: 'openrx'}}), event(), event()])));
    const first = (await (await staff('?limit=2')).json()) as Answer;
    assert.deepEqual([first.events.map((e) => e.seq), first.head, first.more], [[1, 2], 3, true]);
    assert.deepEqual(first.events[0].props, {product: 'openrx'});
    assert.deepEqual(Object.keys(first.events[0]).sort(), [
      'at', 'bot', 'browser', 'country', 'currency', 'device', 'eng_ms', 'id', 'name', 'os', 'path', 'props', 'pv', 'received_at', 'ref', 'ref_host', 'region',
      'revenue_minor', 'scroll', 'seq', 'utm_campaign', 'utm_content', 'utm_medium', 'utm_source', 'visit', 'visitor',
    ]);
    const off = (await (await staff('?after=2', undefined, {SUPPORT_STAFF_API_TOKEN: TOKEN, SUPPORT_DB: db})).json()) as Answer;
    assert.deepEqual([off.events.map((e) => e.seq), off.more, off.enabled], [[3], false, false]);
  });

  it('purges old rows and salts and never hands out a seq twice', async () => {
    const {send, staff, rows, db} = await setup();
    await send(post(payload([event(), event()])));
    await purgeVisits(db, NOW + 13 * 86_400_000);
    assert.equal((await rows()).length, 2);
    assert.equal((await db.prepare('SELECT * FROM visit_salts').all()).results.length, 0);
    await purgeVisits(db, NOW + 15 * 86_400_000);
    assert.equal((await rows()).length, 0);
    assert.equal(((await (await staff()).json()) as Answer).head, 2, 'an empty buffer still says how far it got');
    await send(post(payload([event()])), NOW + 15 * 86_400_000);
    assert.deepEqual((await rows()).map((r) => r.seq), [3]);
  });
});
