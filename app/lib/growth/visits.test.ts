import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {afterEach, beforeEach, describe, it, mock} from 'node:test';

type Visits = typeof import('./visits.ts');
type Sent = {visit: string; events: Array<Record<string, unknown> & {id: string; n: string; p: string; t: number; pv?: string; eng?: {ms: number; scroll: number}}>; via: 'fetch' | 'beacon'};

const T0 = Date.UTC(2026, 11, 1, 12);
const names = ['window', 'document', 'navigator', 'fetch', 'performance'] as const;
const originals = names.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const);

let sent: Sent[];
let network: 'up' | 'down';
let session: Map<string, string>;
let local: Map<string, string>;
let win: EventTarget & Record<string, unknown>;
let doc: EventTarget & Record<string, unknown>;
let nav: Record<string, unknown>;
let copy = 0;

/** A page load: fresh module state, the same tab storage. */
async function load(): Promise<Visits> {
  win = Object.assign(new EventTarget(), win, {scrollY: 0, innerHeight: 800});
  doc = Object.assign(new EventTarget(), {visibilityState: 'visible', referrer: doc?.referrer ?? '', documentElement: {scrollHeight: 4000}}) as unknown as typeof doc;
  setGlobals();
  const path = `./visits.ts?copy=${copy++}`;
  return (await import(path)) as Visits;
}

function setGlobals() {
  const values = {window: win, document: doc, navigator: nav, fetch: fakeFetch, performance: {now: () => Date.now()}};
  for (const name of names) Object.defineProperty(globalThis, name, {value: values[name], configurable: true, writable: true});
}

async function fakeFetch(_url: string, init: {body: string}) {
  if (network === 'down') throw new TypeError('Failed to fetch');
  sent.push({...(JSON.parse(init.body) as Sent), via: 'fetch'});
  return new Response(null, {status: 204});
}

const store = (map: Map<string, string>) => ({
  getItem: (k: string) => map.get(k) ?? null,
  setItem: (k: string, v: string) => void map.set(k, v),
  removeItem: (k: string) => void map.delete(k),
});

function at(path: string, search = '') {
  win.location = {pathname: path, search, hostname: 'opendrone.be', host: 'opendrone.be', href: `https://opendrone.be${path}${search}`};
}

const settle = () => new Promise((resolve) => setImmediate(resolve));
async function wait(ms: number) {
  mock.timers.tick(ms);
  await settle();
}
const all = () => sent.flatMap((s) => s.events);
const byName = (n: string) => all().filter((e) => e.n === n);
function hide() {
  doc.visibilityState = 'hidden';
  doc.dispatchEvent(new Event('visibilitychange'));
}
function show() {
  doc.visibilityState = 'visible';
  doc.dispatchEvent(new Event('visibilitychange'));
}

/** The switch on /cookie-settings. */
const flip = (counted: boolean) => win.dispatchEvent(new CustomEvent('od:visit-stats', {detail: {counted}}));

beforeEach(() => {
  mock.timers.enable({apis: ['setTimeout', 'Date'], now: T0});
  sent = [];
  network = 'up';
  session = new Map();
  local = new Map();
  nav = {onLine: true, sendBeacon: (_url: string, body: string) => (network === 'up' ? (sent.push({...(JSON.parse(body) as Sent), via: 'beacon'}), true) : true)};
  win = Object.assign(new EventTarget(), {sessionStorage: store(session), localStorage: store(local)}) as unknown as typeof win;
  doc = undefined as never;
  at('/');
});
afterEach(() => {
  mock.timers.reset();
  for (const [name, descriptor] of originals) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else delete (globalThis as Record<string, unknown>)[name];
  }
});

describe('visit statistics, browser half', () => {
  it('does nothing at all with the flag off', async () => {
    const v = await load();
    v.visitEvent('PDP View');
    v.startVisits(false);
    v.visitPage('/products');
    v.visitEvent('Add to Cart');
    hide();
    win.dispatchEvent(new Event('pagehide'));
    await wait(120_000);
    assert.deepEqual([sent, [...session], [...local], v.visitFields()], [[], [], [], []]);
  });

  it('sends the landing with its source once, and one view per pathname', async () => {
    at('/products/openrx', '?ref=Alice&utm_source=youtube&utm_content=dQw4w9WgXcQ&Model=Lite');
    const v = await load();
    doc.referrer = 'https://www.youtube.com/watch?v=x';
    v.visitEvent('PDP View', {props: {product: 'openrx'}}); // a child effect, before hydration finished
    v.startVisits(true);
    v.startVisits(true);
    v.visitPage('/products/openrx'); // StrictMode, a variant in the query
    await wait(1000);
    assert.equal(sent.length, 1);
    assert.deepEqual(all().map((e) => e.n), ['pageview', 'PDP View']);
    assert.deepEqual([all()[0].r, all()[0].q], ['www.youtube.com', {source: 'youtube', content: 'dQw4w9WgXcQ', ref: 'alice'}]);
    assert.equal(all()[1].q, undefined);
    at('/cart');
    v.visitEvent('PDP View'); // an effect of the new page, before the root's
    v.visitPage('/cart');
    at('/products/openrx');
    v.visitPage('/products/openrx'); // back button
    await wait(1000);
    assert.deepEqual(byName('pageview').map((e) => e.p), ['/products/openrx', '/cart', '/products/openrx']);
    assert.ok(all().findIndex((e) => e.p === '/cart' && e.n === 'pageview') < all().findIndex((e) => e.p === '/cart' && e.n === 'PDP View'));
    assert.equal(new Set(sent.map((s) => s.visit)).size, 1);
    assert.equal(new Set(all().map((e) => e.id)).size, all().length);
  });

  it('keeps the visit over a reload and starts another after 30 idle minutes', async () => {
    at('/', '?ref=alice');
    (await load()).startVisits(true);
    await wait(1000);
    const v = await load();
    v.startVisits(true);
    await wait(1000);
    assert.equal(sent[0].visit, sent[1].visit);
    assert.equal(sent[1].events[0].q, undefined, 'a reload is not a new source');
    await wait(31 * 60_000);
    at('/products', '');
    v.visitPage('/products');
    await wait(1000);
    const last = sent.at(-1)!;
    assert.notEqual(last.visit, sent[0].visit);
    // The time on the old page belongs to the old visit.
    const engagement = sent.find((s) => s.events.some((e) => e.n === 'engagement'))!;
    assert.equal(engagement.visit, sent[0].visit);
  });

  it('keeps a visit alive while the page is used, and never revives an ended one', async () => {
    const v = await load();
    v.startVisits(true);
    for (let i = 0; i < 4; i++) {
      await wait(20 * 60_000);
      win.dispatchEvent(new Event('pointerdown'));
    }
    v.visitEvent('Add to Cart');
    await settle();
    assert.equal(new Set(sent.map((s) => s.visit)).size, 1);
    await wait(31 * 60_000);
    win.dispatchEvent(new Event('scroll'));
    v.visitEvent('Add to Cart');
    await settle();
    assert.equal(new Set(sent.map((s) => s.visit)).size, 2);
  });

  it('survives a device clock that jumps back', async () => {
    const v = await load();
    v.startVisits(true);
    session.set('od-visit', JSON.stringify({id: 'A'.repeat(22), at: T0 + 9e9}));
    v.visitEvent('Buy Now');
    await settle();
    assert.equal(sent.at(-1)!.visit.length, 22);
    assert.ok(all().every((e) => e.t >= 0));
  });

  it('measures visible time and the deepest scroll, the total growing per report', async () => {
    const v = await load();
    v.startVisits(true);
    await wait(5000);
    win.scrollY = 1600;
    win.dispatchEvent(new Event('scroll'));
    win.scrollY = 1200;
    await wait(5000);
    hide();
    await wait(60_000);
    show();
    await wait(3000);
    win.dispatchEvent(new Event('pagehide'));
    const [first, second, ...rest] = byName('engagement');
    assert.deepEqual([first.eng?.ms, second.eng?.ms, rest.length], [10_000, 13_000, 0]);
    assert.equal(first.eng?.scroll, 50);
    assert.equal(first.pv, byName('pageview')[0].id);
    assert.equal(sent.at(-1)!.via, 'beacon');
  });

  it('counts a page opened in the background without time, and a bfcache restore as a view', async () => {
    const v = await load();
    doc.visibilityState = 'hidden';
    v.startVisits(true);
    await wait(10_000);
    win.dispatchEvent(new Event('pagehide'));
    assert.deepEqual(all().map((e) => e.n), ['pageview']);
    doc.visibilityState = 'visible';
    win.dispatchEvent(Object.assign(new Event('pageshow'), {persisted: false}));
    win.dispatchEvent(Object.assign(new Event('pageshow'), {persisted: true}));
    await wait(1000);
    assert.equal(byName('pageview').length, 2);
  });

  it('waits for a prerendered page to be opened', async () => {
    const v = await load();
    doc.prerendering = true;
    v.visitEvent('PDP View');
    v.startVisits(true);
    await wait(5000);
    assert.deepEqual([sent, [...session]], [[], []]);
    doc.prerendering = false;
    doc.dispatchEvent(new Event('prerenderingchange'));
    await wait(1000);
    assert.deepEqual(all().map((e) => e.n), ['pageview', 'PDP View']);
  });

  it('does not count an automated browser', async () => {
    nav.webdriver = true;
    const v = await load();
    v.startVisits(true);
    await wait(5000);
    assert.deepEqual([sent, v.visitFields()], [[], []]);
  });

  it('works without storage: one visit per page load', async () => {
    const blocked = {get: () => { throw new Error('SecurityError'); }};
    Object.defineProperty(win, 'sessionStorage', {...blocked, enumerable: false});
    Object.defineProperty(win, 'localStorage', {...blocked, enumerable: false});
    const page = win;
    const v = await load();
    for (const key of ['sessionStorage', 'localStorage']) Object.defineProperty(win, key, Object.getOwnPropertyDescriptor(page, key)!);
    v.startVisits(true);
    v.visitEvent('Add to Cart');
    v.visitPage('/cart');
    await wait(1000);
    assert.equal(new Set(sent.map((s) => s.visit)).size, 1);
    assert.equal(v.visitFields()[0][1], sent[0].visit);
    flip(false); // holds for this page although nothing could be kept
    const before = sent.length;
    v.visitEvent('Add to Cart');
    await wait(5000);
    assert.equal(sent.length, before);
  });

  it('retries with the same ids and then leaves a blocked endpoint alone', async () => {
    network = 'down';
    const v = await load();
    v.startVisits(true);
    await wait(1000);
    v.visitEvent('Add to Cart');
    network = 'up';
    await wait(3000);
    assert.deepEqual(all().map((e) => e.n), ['pageview', 'Add to Cart']);
    assert.ok(all()[0].t >= 4000, 'the age counts from when it happened');
    network = 'down';
    let tries = 0;
    (globalThis as {fetch: unknown}).fetch = async () => { tries++; throw new TypeError('blocked'); };
    v.visitEvent('Buy Now');
    for (let i = 0; i < 20; i++) await wait(60_000);
    v.visitEvent('Buy Now');
    await wait(60_000);
    assert.equal(tries, 4);
    assert.equal(v.visitFields().length, 1, 'the cart still names the visit');
  });

  it('keeps events while offline and sends them when the network is back', async () => {
    network = 'down';
    nav.onLine = false;
    const v = await load();
    v.startVisits(true);
    await wait(1000);
    hide(); // must not hand the events to a beacon that goes nowhere
    show();
    for (let i = 0; i < 30; i++) v.visitEvent('PDP View', {props: {product: 'x'.repeat(60)}});
    await wait(600_000);
    assert.equal(sent.length, 0);
    network = 'up';
    nav.onLine = true;
    win.dispatchEvent(new Event('online'));
    for (let i = 0; i < 5; i++) await settle();
    assert.equal(byName('PDP View').length, 30);
    assert.ok(sent.every((s) => s.events.length <= 20 && JSON.stringify(s).length < 8192));
    assert.equal(all()[0].n, 'pageview');
  });

  it('never grows without end', async () => {
    nav.onLine = false;
    network = 'down';
    const v = await load();
    v.startVisits(true);
    for (let i = 0; i < 1000; i++) v.visitEvent('PDP View');
    await settle();
    network = 'up';
    nav.onLine = true;
    win.dispatchEvent(new Event('online'));
    for (let i = 0; i < 10; i++) await settle();
    assert.equal(all().length, 100);
  });

  it('opt-out forgets the visit and stops, also when another tab set it', async () => {
    const v = await load();
    v.startVisits(true);
    local.set('od-no-stats', '1');
    flip(false);
    assert.deepEqual([[...session], [...local]], [[], [['od-no-stats', '1']]]);
    v.visitEvent('Add to Cart');
    v.visitPage('/cart');
    hide();
    await wait(5000);
    assert.deepEqual([sent, v.visitFields(), [...session]], [[], [], []]);
    show();
    local.delete('od-no-stats');
    flip(true);
    v.visitPage('/products');
    await wait(1000);
    assert.equal(sent.length, 1);
    local.set('od-no-stats', '1');
    v.visitEvent('Add to Cart');
    await wait(5000);
    assert.equal(sent.length, 1);
    assert.deepEqual([...session], []);
  });

  it('reads the key and the event the cookie settings page writes', () => {
    const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8');
    for (const name of ["'od-no-stats'", "'od:visit-stats'"]) {
      assert.ok(read('./visits.ts').includes(name) && read('../../routes/cookie-settings.tsx').includes(name), name);
    }
  });

  it('reports outbound links and files without their query', async () => {
    const v = await load();
    v.startVisits(true);
    const click = (href: string | null, over: Record<string, unknown> = {}) => {
      const event = new Event(String(over.type ?? 'click'));
      const target = {closest: () => (href === null ? null : {getAttribute: () => href})};
      for (const [key, value] of Object.entries({target, button: 0, defaultPrevented: false, ...over})) Object.defineProperty(event, key, {value});
      doc.dispatchEvent(event);
    };
    click('https://github.com/OpenDrone-hw/OpenFC?token=secret#x');
    click('https://github.com/a', {type: 'auxclick', button: 1});
    click('https://github.com/b', {type: 'auxclick', button: 2});
    click('/build-guides/openframe.pdf?x=1');
    click('/products');
    click('mailto:jan@example.com');
    click('https://youtube.com/x', {defaultPrevented: true});
    click('http://[bad');
    click(null);
    await wait(1000);
    assert.deepEqual(all().filter((e) => e.n !== 'pageview').map((e) => [e.n, (e.props as {url: string}).url]), [
      ['Outbound Link: Click', 'github.com/OpenDrone-hw/OpenFC'],
      ['Outbound Link: Click', 'github.com/a'],
      ['File Download', '/build-guides/openframe.pdf'],
    ]);
  });
});
