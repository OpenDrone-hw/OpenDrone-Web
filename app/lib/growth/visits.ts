/**
 * Browser half of the shop's own visit statistics (docs/growth-architecture.md
 * "Own visit statistics"): page views, time on page, scroll depth, outbound
 * links, file downloads and the funnel events `trackEvent` passes on, sent in
 * small batches to POST /api/visit.
 *
 * One visit is one random id in `sessionStorage` (`od-visit`), replaced after
 * 30 minutes without activity. No cookie, nothing that outlives the tab. With
 * `od-no-stats` = 1 in localStorage (the switch on /cookie-settings) nothing is
 * kept or sent. Until `startVisits` runs, events wait in memory; with the flag
 * off they are thrown away and this module does nothing at all.
 *
 * Every entry point swallows its own errors: statistics never break a page.
 */
import {contentValue, referrerHost, refSlug} from './attribution.ts';
import {randomId, VISIT_FIELD, VISIT_ID} from './visit-shared.ts';

const ENDPOINT = '/api/visit';
const VISIT_KEY = 'od-visit';
/** Both are written by app/routes/cookie-settings.tsx, which imports nothing from here: that would split this
 *  module into a chunk of its own, one more request for every page. A test holds the two together. */
const OPT_OUT_KEY = 'od-no-stats';
const OPT_OUT_EVENT = 'od:visit-stats';
const IDLE_MS = 30 * 60 * 1000;
/** How often activity on the page may refresh the stored time. */
const TOUCH_MS = 15_000;
/** Events of one moment (page view and product view) share a request. */
const BATCH_MS = 1000;
const MAX_EVENTS = 20;
const MAX_BYTES = 7500;
const MAX_QUEUE = 100;
/** Waits between attempts while the endpoint cannot be reached; then it is left alone (a blocker). */
const RETRY_MS = [3000, 15_000, 60_000];
/** The page may be gone a moment after these: they do not wait for a batch. */
const URGENT = new Set(['Add to Cart', 'Checkout Click', 'Buy Now', 'Outbound Link: Click', 'File Download']);
const FILES = /\.(pdf|zip|7z|rar|gz|csv|xlsx?|docx?|pptx?|txt|rtf|dmg|pkg|exe|mp3|mp4|mov|wav|step|stp|stl|uf2|hex|bin)$/i;

type Touch = {r?: string; q?: Record<string, string>};
type VisitEvent = Touch & {
  id: string;
  n: string;
  p: string;
  props?: Record<string, string | number | boolean>;
  rev?: {amount: number; currency: string};
  eng?: {ms: number; scroll: number};
  pv?: string;
};
type Queued = {visit: string; ts: number; event: VisitEvent};
type EventOptions = {props?: VisitEvent['props']; revenue?: VisitEvent['rev']};

let state: 'waiting' | 'on' | 'off' = 'waiting';
/** Events fired before hydration finished, replayed or dropped by `startVisits`. */
let early: Array<[name: string, opts: EventOptions | undefined, path: string]> = [];
let queue: Queued[] = [];
let timer: ReturnType<typeof setTimeout> | undefined;
let sending = false;
let refused = false;
let failures = 0;
/** The endpoint cannot be reached although the network is there. The visit id still goes with the cart. */
let blocked = false;
/** The visit of a browser that blocks sessionStorage, and the last known one. */
let memory: {id: string; at: number} | null = null;
/** The visit whose first event still has to carry where it came from. */
let untouched: string | null = null;

/** The page view on screen. `ms` is the visible time before `since`. */
let view: {pv: string; visit: string; path: string; ms: number; since: number | null; scroll: number; sentMs: number; sentScroll: number} | null = null;
let scrollTimer: ReturnType<typeof setTimeout> | undefined;

/** The visitor switched the statistics off in this browser. */
function optedOut(): boolean {
  try {
    return refused || window.localStorage.getItem(OPT_OUT_KEY) === '1';
  } catch {
    return refused;
  }
}

/** The switch on /cookie-settings (OPT_OUT_EVENT): it holds for this page even when the browser kept nothing. */
function onSwitch(e: Event): void {
  refused = (e as CustomEvent<{counted: boolean}>).detail?.counted === false;
  if (refused) forget();
}

function forget(): void {
  queue = [];
  view = null;
  memory = null;
  untouched = null;
  clearTimeout(timer);
  timer = undefined;
  try {
    window.sessionStorage.removeItem(VISIT_KEY);
  } catch {
    // Nothing was kept.
  }
}

function active(): boolean {
  if (state !== 'on') return false;
  if (!optedOut()) return true;
  if (queue.length || view || memory) forget();
  return false;
}

function readVisit(): {id: string; at: number} | null {
  try {
    const kept = JSON.parse(window.sessionStorage.getItem(VISIT_KEY) ?? 'null') as {id?: unknown; at?: unknown} | null;
    if (kept && typeof kept.id === 'string' && VISIT_ID.test(kept.id) && typeof kept.at === 'number') return {id: kept.id, at: kept.at};
  } catch {
    // Blocked or damaged: the copy in memory decides.
  }
  return memory;
}

function keepVisit(id: string, at: number): void {
  memory = {id, at};
  try {
    window.sessionStorage.setItem(VISIT_KEY, JSON.stringify(memory));
  } catch {
    // Blocked: the visit lasts as long as this page.
  }
}

/** The running visit, or null when the last one ended. A clock that went back never ends a visit. */
function runningVisit(now: number): {id: string; at: number} | null {
  const kept = readVisit();
  return kept && now - kept.at < IDLE_MS ? kept : null;
}

/** The visit this moment belongs to, started when there is none. */
function currentVisit(): string {
  const now = Date.now();
  const id = runningVisit(now)?.id ?? (untouched = randomId());
  keepVisit(id, now);
  return id;
}

/** Someone is using the page: the visit goes on. An ended visit stays ended, the next event starts a new one. */
function touch(): void {
  if (!active()) return;
  const now = Date.now();
  const kept = runningVisit(now);
  if (kept && Math.abs(now - kept.at) > TOUCH_MS) keepVisit(kept.id, now);
}

/** Where this visit came from, as the page shows it when the visit starts. */
function firstTouch(): Touch {
  const params = new URLSearchParams(window.location.search);
  const q: Record<string, string> = {};
  const put = (key: string, value: string | null | undefined) => {
    const v = value?.trim().slice(0, 64);
    if (v) q[key] = v;
  };
  put('source', params.get('utm_source'));
  put('medium', params.get('utm_medium'));
  put('campaign', params.get('utm_campaign'));
  put('content', contentValue(params.get('utm_content')));
  put('ref', refSlug(params.get('ref')));
  const r = referrerHost(document.referrer, window.location.hostname);
  return {...(r ? {r} : {}), ...(Object.keys(q).length ? {q} : {})};
}

function enqueue(event: VisitEvent, visit: string): void {
  if (blocked) return;
  if (untouched === visit) {
    Object.assign(event, firstTouch());
    untouched = null;
  }
  // A full queue means nothing gets out: the first events say the most about a visit.
  if (queue.length >= MAX_QUEUE) return;
  queue.push({visit, ts: Date.now(), event});
  if (failures) return; // the retry sends everything
  if (queue.length >= MAX_EVENTS || URGENT.has(event.n)) void flush();
  else timer ??= setTimeout(() => void flush(), BATCH_MS);
}

/** One request body: the oldest events of one visit, within the limits of the endpoint. */
function takeBatch(now: number): {body: string; items: Queued[]} | null {
  const visit = queue[0]?.visit;
  if (!visit) return null;
  const items: Queued[] = [];
  const events: string[] = [];
  let bytes = 80;
  for (const item of queue) {
    if (item.visit !== visit || items.length >= MAX_EVENTS) break;
    const text = JSON.stringify({...item.event, t: Math.max(0, now - item.ts)});
    bytes += new TextEncoder().encode(text).length + 1;
    if (items.length && bytes > MAX_BYTES) break;
    items.push(item);
    events.push(text);
  }
  queue = queue.slice(items.length);
  return {body: `{"v":1,"visit":"${visit}","events":[${events.join(',')}]}`, items};
}

function post(body: string): Promise<Response> {
  return fetch(ENDPOINT, {method: 'POST', body, keepalive: true, credentials: 'same-origin', headers: {'Content-Type': 'text/plain'}});
}

/** Send what waits and keep it for another try when the network fails. The same ids go again, so a request that did arrive counts once. */
async function flush(): Promise<void> {
  clearTimeout(timer);
  timer = undefined;
  if (sending) return;
  sending = true;
  try {
    for (let batch = takeBatch(Date.now()); batch; batch = takeBatch(Date.now())) {
      try {
        await post(batch.body);
        failures = 0;
      } catch {
        queue = [...batch.items, ...queue].slice(0, MAX_QUEUE);
        retryLater();
        return;
      }
    }
  } finally {
    sending = false;
  }
}

function retryLater(): void {
  if (navigator.onLine === false) {
    failures ||= 1; // the `online` event sends
    return;
  }
  const wait = RETRY_MS[failures++];
  if (wait === undefined) {
    // Blocked: stop asking for the rest of this page.
    queue = [];
    blocked = true;
    return;
  }
  clearTimeout(timer);
  timer = setTimeout(() => void flush(), wait);
}

/** The page may not come back: hand everything to the browser now. */
function flushNow(): void {
  clearTimeout(timer);
  timer = undefined;
  if (navigator.onLine === false) return;
  for (let batch = takeBatch(Date.now()); batch; batch = takeBatch(Date.now())) {
    const {body, items} = batch;
    let sent = false;
    try {
      sent = navigator.sendBeacon(ENDPOINT, body);
    } catch {
      // No sendBeacon: fetch below.
    }
    if (!sent) {
      post(body).catch(() => {
        queue = [...items, ...queue].slice(0, MAX_QUEUE);
      });
    }
  }
}

function measureScroll(): void {
  if (!view) return;
  const height = document.documentElement.scrollHeight;
  const seen = height > 0 ? Math.round(((window.scrollY + window.innerHeight) / height) * 100) : 0;
  view.scroll = Math.max(view.scroll, Math.min(100, Math.max(0, seen)));
}

function onScroll(): void {
  touch();
  scrollTimer ??= setTimeout(() => {
    scrollTimer = undefined;
    measureScroll();
  }, 200);
}

/** Stop the clock of the page on screen and report its total so far, when it grew. */
function report(): void {
  if (!view) return;
  if (view.since !== null) {
    view.ms += performance.now() - view.since;
    view.since = null;
  }
  const ms = Math.round(view.ms);
  if (!ms) return; // opened in the background and never looked at
  if (view.sentMs >= 0 && ms - view.sentMs < 1000 && view.scroll <= view.sentScroll) return;
  view.sentMs = ms;
  view.sentScroll = view.scroll;
  enqueue({id: randomId(), n: 'engagement', p: view.path, pv: view.pv, eng: {ms, scroll: view.scroll}}, view.visit);
}

const visible = () => document.visibilityState !== 'hidden';

/**
 * A page is on screen. The same pathname again (a variant in the query, a
 * hash, a double effect) is the same page; `again` counts it once more (a
 * page the browser brought back from its cache).
 */
export function visitPage(path: string, again = false): void {
  try {
    if (!active() || (view?.path === path && !again)) return;
    report();
    clearTimeout(scrollTimer);
    const visit = currentVisit();
    const pv = randomId();
    view = {pv, visit, path, ms: 0, since: visible() ? performance.now() : null, scroll: 0, sentMs: -1, sentScroll: 0};
    // The new page is laid out and scrolled into place by then; a short one is seen whole.
    scrollTimer = setTimeout(() => {
      scrollTimer = undefined;
      measureScroll();
    }, 200);
    enqueue({id: pv, n: 'pageview', p: path.slice(0, 512)}, visit);
  } catch {
    // Not worth a broken page.
  }
}

/** A named event: every `trackEvent` call ends here too. */
export function visitEvent(name: string, opts?: EventOptions): void {
  try {
    if (state === 'waiting') {
      if (early.length < MAX_EVENTS) early.push([name, opts, window.location.pathname]);
      return;
    }
    if (!active()) return;
    // The effects of a new page run before the root's: its page view comes first.
    visitPage(window.location.pathname);
    namedEvent(name, opts, window.location.pathname);
  } catch {
    // Not worth a broken page.
  }
}

function namedEvent(name: string, opts: EventOptions | undefined, path: string): void {
  enqueue(
    {
      id: randomId(),
      n: name,
      p: path.slice(0, 512),
      ...(opts?.props ? {props: opts.props} : {}),
      ...(opts?.revenue ? {rev: opts.revenue} : {}),
    },
    currentVisit(),
  );
}

/** The visit as a cart form field, empty while the statistics are off. */
export function visitFields(): Array<[string, string]> {
  try {
    return active() ? [[VISIT_FIELD, currentVisit()]] : [];
  } catch {
    return [];
  }
}

/** Links that leave the site and files, under the names Plausible uses. Registered on `document` after
 *  React's own listeners, so a link a component handled itself is known. */
function onClick(e: MouseEvent): void {
  try {
    if (e.defaultPrevented || (e.type === 'auxclick' && e.button !== 1) || !active()) return;
    const link = (e.target as Element | null)?.closest?.('a[href]');
    if (!link) return;
    const url = new URL(link.getAttribute('href') ?? '', window.location.href);
    if (!/^https?:$/.test(url.protocol)) return;
    const own = url.host === window.location.host;
    const file = FILES.test(url.pathname);
    if (own && !file) return;
    // Host and path only: a query can carry anything.
    visitEvent(file ? 'File Download' : 'Outbound Link: Click', {props: {url: own ? url.pathname : url.host + url.pathname}});
  } catch {
    // A malformed link.
  }
}

function listen(): void {
  document.addEventListener('visibilitychange', () => {
    if (!active()) return;
    if (visible()) {
      touch();
      if (view) view.since ??= performance.now();
    } else {
      measureScroll();
      report();
      flushNow();
    }
  });
  window.addEventListener('pagehide', () => {
    if (!active()) return;
    report();
    flushNow();
  });
  window.addEventListener('pageshow', (e) => {
    if (e.persisted) visitPage(window.location.pathname, true);
  });
  window.addEventListener('online', () => {
    failures = 0;
    if (active()) void flush();
  });
  window.addEventListener('scroll', onScroll, {passive: true});
  window.addEventListener('pointerdown', touch, {passive: true});
  window.addEventListener('keydown', touch, {passive: true});
  window.addEventListener(OPT_OUT_EVENT, onSwitch);
  document.addEventListener('click', onClick);
  document.addEventListener('auxclick', onClick);
}

/**
 * Called once the page is hydrated, with the flag as the server rendered it.
 * On: the page view, then the events that waited. Off: nothing, ever. A
 * prerendered page counts when the visitor opens it; an automated browser
 * does not count.
 */
export function startVisits(on: boolean): void {
  try {
    if (state !== 'waiting') return;
    if (!on || navigator.webdriver) {
      state = 'off';
      early = [];
      return;
    }
    const doc = document as Document & {prerendering?: boolean};
    if (doc.prerendering) {
      doc.addEventListener('prerenderingchange', () => startVisits(on), {once: true});
      return;
    }
    state = 'on';
    listen();
    visitPage(window.location.pathname);
    const waited = early;
    early = [];
    if (active()) for (const args of waited) namedEvent(...args);
  } catch {
    state = 'off';
  }
}
