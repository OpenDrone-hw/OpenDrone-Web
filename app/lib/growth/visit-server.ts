/**
 * Worker half of the shop's own visit statistics (docs/growth-architecture.md
 * "Own visit statistics"): checks what a browser posts to /api/visit, writes
 * it to the D1 buffer `visit_events`, serves that buffer to the internal app
 * and purges it.
 *
 * The request gives a country, a region and the kind of browser. Its IP
 * address and User-Agent are only read: they go into `visitor`, a hash with a
 * random salt that changes every Europe/Brussels day and is deleted after 48
 * hours. Neither is stored or logged, and no log line here carries request data.
 */
import {bindingRateLimit, checkRateLimit, type WorkersRateLimiter} from '../rate-limit.ts';
import {authenticateStaff, type StaffAuthEnv} from '../support/staff-auth.ts';
import {contentValue, refSlug} from './attribution.ts';
import {isPrivatePage, templateLink, templatePath} from './visit-path.ts';
import {randomId, VISIT_ID, visitStatsOn} from './visit-shared.ts';
import {isMachine, parseAgent} from './visit-ua.ts';

export type VisitEnv = {VISIT_STATS_ENABLED?: string; SUPPORT_DB?: D1Database; VISIT_LIMITER?: WorkersRateLimiter};

/** Every name the shop fires; anything else is dropped. A test compares it with the `trackEvent` calls. */
export const EVENT_NAMES: ReadonlySet<string> = new Set([
  'pageview',
  'engagement',
  'PDP View',
  'Variant Select',
  'Stack Toggle',
  'Add to Cart',
  'Recommendation Add',
  'Checkout Click',
  'Buy Now',
  'Notify Signup',
  'Discord click',
  'chatfpv_widget_open',
  'chatfpv_ask_submit',
  'chatfpv_ask_result',
  'chatfpv_ticket_after_ask',
  '404',
  'Outbound Link: Click',
  'File Download',
]);
/** Written by the Worker itself, so a browser may not send it. */
export const CHECKOUT_START = 'Checkout Start';

export const PROP_KEYS = [
  'product', 'variant', 'sku', 'placement', 'partner', 'surface', 'entry', 'source', 'ref', 'source_product', 'role', 'strategy', 'outcome', 'url',
] as const;

const MAX_BODY = 8192;
const MAX_EVENTS = 20;
const MAX_VALUE = 64;
const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const KEEP_EVENTS_MS = 14 * DAY_MS;
const KEEP_SALTS_MS = 2 * DAY_MS;
/**
 * Events: per address in a minute (the `VISIT_LIMITER` binding in the wrangler
 * files, the same number; a mobile network shares one address between many
 * people), per visitor hash in a minute, and everyone together in a rolling
 * hour and day. `requestsPerMinute` counts requests per address in one isolate,
 * when the binding is missing.
 */
export const LIMITS = {addressPerMinute: 600, requestsPerMinute: 300, visitorPerMinute: 120, perHour: 30_000, perDay: 250_000};
/** After a full hour or day this isolate leaves the database alone for a while. */
const FULL_MS = 5 * MINUTE_MS;
let fullUntil = 0;
/** For tests: what one isolate remembers. */
export const _forgetFull = (): void => void (fullUntil = 0);

/** Networks of hosting companies: a browser there is usually a script, sometimes a VPN. Stored, marked as suspect. */
const HOSTING = new Set([
  8075, 14061, 14618, 16276, 16509, 20473, 24940, 31898, 37963, 45090, 45102, 51167, 60781, 63949, 132203, 136907, 212238, 396982,
]);

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const own = (o: Json, key: string): unknown => (Object.hasOwn(o, key) ? o[key] : undefined);

/** One event as stored, without what the request adds. */
export type VisitRow = {
  id: string;
  name: string;
  path: string;
  /** ms before the request arrived. */
  ago: number;
  ref_host: string | null;
  utm_source: string | null;
  utm_medium: string | null;
  utm_campaign: string | null;
  utm_content: string | null;
  ref: string | null;
  props: string | null;
  revenue_minor: number | null;
  currency: string | null;
  eng_ms: number | null;
  scroll: number | null;
  pv: string | null;
};

/** An e-mail address, also written as "name (at) site" or "name at site dot com", or a phone number: nine digits
 *  and more with only spaces and the marks of a phone number between them, anywhere in the text. */
export function looksPersonal(value: string): boolean {
  const v = value.normalize('NFKC').replace(/%40/g, '@').replace(/%20|\+(?=[\p{L}(])/gu, ' ');
  if (/@|[([{<]\s*(?:at|apenstaartje|arobase)\s*[)\]}>]/i.test(v)) return true;
  if (/[\p{L}\p{N}]\s+at\s+[\p{L}\p{N}-]+\s*(?:\.|[([{]?\s*(?:dot|punt|point)\s*[)\]}]?)\s*[a-z]{2,}/iu.test(v)) return true;
  return /(?<![\p{L}\p{N}])\(?\d(?:[\s().\/+-]*\d){8,}(?![\p{L}\p{N}])/u.test(v);
}

/** Plain text of at most 64 characters, or null. */
function text(value: unknown): string | null {
  if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean') return null;
  const v = String(value).slice(0, 512).replace(/[\p{C}\p{Z}]+/gu, ' ').trim();
  if (!v || looksPersonal(v)) return null;
  return v.slice(0, MAX_VALUE).replace(/\p{Cs}/gu, '');
}

/** A utm value: lowercase, no URL, markup or address. */
function utm(value: unknown): string | null {
  const v = typeof value === 'string' ? text(value.toLowerCase()) : null;
  return v && /^[\p{L}\p{N} ._~%+:|()-]+$/u.test(v) ? v : null;
}

const host = (value: unknown): string | null => (typeof value === 'string' && /^[a-z0-9.-]{1,64}$/i.test(value) ? value.toLowerCase() : null);

/** A link target: host and path, or the path alone on this site. On a private page only the host. */
function linkTarget(value: unknown, hostOnly: boolean): string | null {
  if (typeof value !== 'string' || value.length > 2048) return null;
  const bare = value.replace(/^https?:\/\//i, '').split(/[?#]/, 1)[0] ?? '';
  const slash = bare.indexOf('/');
  const site = slash < 0 ? bare : bare.slice(0, slash);
  const path = slash < 0 ? '' : templateLink(bare.slice(slash));
  if (path === null || (site && !/^[a-z0-9.-]{1,64}(:\d{1,5})?$/i.test(site)) || !(site || path)) return null;
  if (hostOnly) return site.toLowerCase() || '/:id';
  return (site.toLowerCase() + path).slice(0, MAX_VALUE);
}

function cleanProps(value: unknown, page: string): string | null {
  if (!isObject(value)) return null;
  const out: Record<string, string> = {};
  for (const key of PROP_KEYS) {
    const raw = own(value, key);
    const v = key === 'url' ? linkTarget(raw, isPrivatePage(page)) : text(raw);
    // A list of products or SKUs too long to keep loses whole entries, never half of one.
    const cut = v && typeof raw === 'string' && raw.length > MAX_VALUE ? v.replace(/[+,][^+,]*$/, '') : v;
    if (cut) out[key] = cut;
  }
  return Object.keys(out).length ? JSON.stringify(out) : null;
}

/** Amount in cents (hundredths, whatever the currency) with its currency, or nulls. */
function revenue(value: unknown): {revenue_minor: number | null; currency: string | null} {
  const none = {revenue_minor: null, currency: null};
  if (!isObject(value)) return none;
  const amount = own(value, 'amount');
  const currency = own(value, 'currency');
  if (typeof amount !== 'number' || !(amount > 0 && amount < 1e7) || typeof currency !== 'string' || !/^[A-Z]{3}$/.test(currency)) return none;
  return {revenue_minor: Math.round(amount * 100), currency};
}

const clamp = (value: unknown, max: number): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? Math.round(Math.min(max, Math.max(0, value))) : null;

function cleanEvent(raw: unknown): VisitRow | null {
  if (!isObject(raw)) return null;
  const id = own(raw, 'id');
  const name = own(raw, 'n');
  const path = templatePath(own(raw, 'p'));
  if (typeof id !== 'string' || !VISIT_ID.test(id) || typeof name !== 'string' || !EVENT_NAMES.has(name) || !path) return null;
  const q = own(raw, 'q');
  const from = isObject(q) ? q : {};
  const content = own(from, 'content');
  const ref = own(from, 'ref');
  const cleanContent = typeof content === 'string' ? contentValue(content) : undefined;
  const cleanRef = typeof ref === 'string' ? refSlug(ref) : undefined;
  const row: VisitRow = {
    id,
    name,
    path,
    ago: clamp(own(raw, 't'), DAY_MS) ?? 0,
    ref_host: host(own(raw, 'r')),
    utm_source: utm(own(from, 'source')),
    utm_medium: utm(own(from, 'medium')),
    utm_campaign: utm(own(from, 'campaign')),
    utm_content: cleanContent && !looksPersonal(cleanContent) ? cleanContent : null,
    ref: cleanRef && !looksPersonal(cleanRef) ? cleanRef : null,
    props: null,
    revenue_minor: null,
    currency: null,
    eng_ms: null,
    scroll: null,
    pv: null,
  };
  if (name !== 'engagement') return {...row, props: cleanProps(own(raw, 'props'), path), ...revenue(own(raw, 'rev'))};
  const pv = own(raw, 'pv');
  const eng = own(raw, 'eng');
  const ms = isObject(eng) ? clamp(own(eng, 'ms'), DAY_MS) : null;
  if (typeof pv !== 'string' || !VISIT_ID.test(pv) || ms === null) return null;
  return {...row, pv, eng_ms: ms, scroll: clamp(own(eng as Json, 'scroll'), 100)};
}

/** The visit and the usable events of a request body, or null. Never throws. */
export function parseVisitBody(body: string): {visit: string; events: VisitRow[]} | null {
  let raw: unknown;
  try {
    raw = JSON.parse(body);
  } catch {
    return null;
  }
  if (!isObject(raw) || own(raw, 'v') !== 1) return null;
  const visit = own(raw, 'visit');
  const events = own(raw, 'events');
  if (typeof visit !== 'string' || !VISIT_ID.test(visit) || !Array.isArray(events) || !events.length || events.length > MAX_EVENTS) return null;
  const rows = events.map(cleanEvent).filter((row): row is VisitRow => row !== null);
  return rows.length ? {visit, events: rows} : null;
}

/** An address cut to what one household or office shares: IPv4 whole, IPv6 its /64. */
export function ipPrefix(ip: string): string {
  const address = ip.trim().toLowerCase().split('%', 1)[0] ?? '';
  const v4 = /(?:^|:)(\d{1,3}(?:\.\d{1,3}){3})$/.exec(address)?.[1];
  if (v4) return v4;
  if (!address.includes(':')) return address;
  const [head = '', tail] = address.split('::', 2);
  const left = head.split(':').filter(Boolean);
  const right = (tail ?? '').split(':').filter(Boolean);
  const groups = tail === undefined ? left : [...left, ...Array<string>(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right];
  return groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, '')).join(':');
}

const BRUSSELS_DAY = new Intl.DateTimeFormat('en-CA', {timeZone: 'Europe/Brussels', year: 'numeric', month: '2-digit', day: '2-digit'});
/** The calendar day in Brussels, daylight saving included. */
export const brusselsDay = (ms: number): string => BRUSSELS_DAY.format(ms);

function base64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** The salt of the day. Two requests that both find none insert both; the first one stays and both read it. */
export async function daySalt(db: D1Database, now: number): Promise<string> {
  const day = brusselsDay(now);
  const read = () => db.prepare('SELECT salt FROM visit_salts WHERE day = ?').bind(day).first<{salt: string}>();
  const kept = await read();
  if (kept) return kept.salt;
  const salt = base64url(crypto.getRandomValues(new Uint8Array(32)));
  await db.batch([
    db.prepare('INSERT OR IGNORE INTO visit_salts (day, salt, created_at) VALUES (?, ?, ?)').bind(day, salt, now),
    db.prepare('DELETE FROM visit_salts WHERE created_at < ?').bind(now - KEEP_SALTS_MS),
  ]);
  const stored = await read();
  if (!stored) throw new Error('no salt');
  return stored.salt;
}

/** What the request says about the visitor. Null for a machine, a prefetch or a prerender. */
type Visitor = {ip: string; userAgent: string; host: string; country: string | null; region: string | null; device: string; browser: string | null; os: string | null; bot: 0 | 1};

/** `cf` is Cloudflare's view of the request; React Router hands its actions a copy of the request without it. */
export function visitorOf(request: Request, cf: unknown = (request as Request & {cf?: unknown}).cf): Visitor | null {
  const h = request.headers;
  const userAgent = h.get('User-Agent') ?? '';
  if (isMachine(userAgent)) return null;
  if (/prefetch|prerender/i.test(`${h.get('Sec-Purpose') ?? ''} ${h.get('Purpose') ?? ''} ${h.get('X-Moz') ?? ''}`)) return null;
  const edge: Json = isObject(cf) ? cf : {};
  const country = String(h.get('CF-IPCountry') ?? edge.country ?? '').toUpperCase();
  const agent = parseAgent(userAgent);
  // Missing headers say nothing: browsers leave some out of the beacon of a closing page.
  const suspect = !agent.browser || !agent.os || HOSTING.has(Number(edge.asn));
  return {
    ip: h.get('CF-Connecting-IP') ?? '',
    userAgent,
    host: new URL(request.url).host,
    country: /^[A-Z]{2}$/.test(country) && country !== 'XX' ? country : null,
    region: text(edge.region),
    ...agent,
    bot: suspect ? 1 : 0,
  };
}

async function visitorHash(visitor: Visitor, salt: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(salt), {name: 'HMAC', hash: 'SHA-256'}, false, ['sign']);
  const mac = await crypto.subtle.sign('HMAC', key, enc.encode(`${ipPrefix(visitor.ip)}|${visitor.userAgent}|${visitor.host}`));
  return base64url(new Uint8Array(mac)).slice(0, 22);
}

const COLUMNS = [
  'id', 'received_at', 'at', 'visit', 'visitor', 'name', 'path', 'ref_host', 'utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'ref',
  'country', 'region', 'device', 'browser', 'os', 'props', 'revenue_minor', 'currency', 'eng_ms', 'scroll', 'pv', 'bot',
] as const;
const INSERT = `INSERT OR IGNORE INTO visit_events (${COLUMNS.join(', ')}) VALUES (${COLUMNS.map(() => '?').join(', ')})`;

/** Whether this address may store more. Asked before the database is touched; the address is only the limiter's key. */
async function addressAllowed(env: VisitEnv, visitor: Visitor, events: number): Promise<boolean> {
  const key = `visit:${ipPrefix(visitor.ip)}`;
  const shared = await bindingRateLimit(env.VISIT_LIMITER, key, events);
  return (shared ?? checkRateLimit(key, LIMITS.requestsPerMinute, MINUTE_MS)).allowed;
}

/** Write the events of one visit, unless the visitor or the whole shop is over its limit. Throws on a database error. */
async function storeVisitEvents(db: D1Database, visitor: Visitor, visit: string, events: VisitRow[], now: number): Promise<void> {
  const hash = await visitorHash(visitor, await daySalt(db, now));
  // The last hour and day by seq: index lookups, whatever the size of the table.
  const since = `COALESCE((SELECT seq FROM visit_events WHERE received_at < ? ORDER BY received_at DESC LIMIT 1), (SELECT MIN(seq) - 1 FROM visit_events), 0)`;
  const used = await db
    .prepare(
      `SELECT (SELECT COUNT(*) FROM visit_events WHERE visitor = ? AND received_at > ?) AS minute,
        COALESCE((SELECT MAX(seq) FROM visit_events), 0) AS last, ${since} AS beforeHour, ${since} AS beforeDay`,
    )
    .bind(hash, now - MINUTE_MS, now - HOUR_MS, now - DAY_MS)
    .first<{minute: number; last: number; beforeHour: number; beforeDay: number}>();
  if (!used) return;
  if (used.last - used.beforeHour + events.length > LIMITS.perHour || used.last - used.beforeDay + events.length > LIMITS.perDay) {
    fullUntil = now + FULL_MS;
    return;
  }
  if (used.minute + events.length > LIMITS.visitorPerMinute) return;
  await insertEvents(db, visitor, hash, visit, events, now);
}

async function insertEvents(db: D1Database, visitor: Visitor, hash: string, visit: string, events: VisitRow[], now: number): Promise<void> {
  const {country, region, device, browser, os, bot} = visitor;
  await db.batch(
    events.map(({ago, ...event}) => {
      const row = {...event, received_at: now, at: now - ago, visit, visitor: hash, country, region, device, browser, os, bot};
      return db.prepare(INSERT).bind(...COLUMNS.map((column) => row[column]));
    }),
  );
}

async function readBody(request: Request): Promise<string | null> {
  if (Number(request.headers.get('Content-Length') ?? 0) > MAX_BODY || !request.body) return null;
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let body = '';
  for (;;) {
    const {done, value} = await reader.read();
    if (done) return body + decoder.decode();
    size += value.byteLength;
    if (size > MAX_BODY) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    body += decoder.decode(value, {stream: true});
  }
}

const logFailure = (what: string) => (error: unknown) => console.error(`[visits] ${what} failed`, error instanceof Error ? error.message : 'error');

/**
 * POST /api/visit. The answer is 204 whatever happens, so a page never sees
 * an error and a script learns nothing; the write runs after the answer.
 */
export async function handleVisit(request: Request, env: VisitEnv, waitUntil: (p: Promise<unknown>) => void, now = Date.now()): Promise<Response> {
  const answer = new Response(null, {status: 204, headers: {'Cache-Control': 'no-store'}});
  try {
    const db = env.SUPPORT_DB;
    if (!visitStatsOn(env) || !db || request.headers.get('Origin') !== new URL(request.url).origin) return answer;
    if (now < fullUntil) return answer;
    const visitor = visitorOf(request);
    if (!visitor) return answer;
    const body = await readBody(request);
    const parsed = body ? parseVisitBody(body) : null;
    if (!parsed) return answer;
    const store = async () => {
      if (await addressAllowed(env, visitor, parsed.events.length)) await storeVisitEvents(db, visitor, parsed.visit, parsed.events, now);
    };
    waitUntil(store().catch(logFailure('write')));
  } catch (error) {
    logFailure('request')(error);
  }
  return answer;
}

export type CheckoutStart = {
  /** The visit the form carried. */
  visit: string;
  entry: 'cart' | 'buy-now';
  /** Product handles, `+` between them. */
  product: string;
  value: {amount: string; currencyCode: string};
};

/** `Checkout Start`: the Worker sends this buyer to Shopify's checkout now. Outside the limits: no browser can
 *  send it, and it matters most when a flood has filled the hour. Never throws. */
export async function recordCheckoutStart(request: Request, env: VisitEnv, start: CheckoutStart, cf?: unknown, now = Date.now()): Promise<void> {
  try {
    const visitor = visitorOf(request, cf);
    if (!visitStatsOn(env) || !env.SUPPORT_DB || !visitor || !VISIT_ID.test(start.visit)) return;
    const referer = request.headers.get('Referer');
    const page = referer && URL.canParse(referer) ? templatePath(new URL(referer).pathname) : null;
    const row: VisitRow = {
      id: randomId(),
      name: CHECKOUT_START,
      path: page ?? '/cart',
      ago: 0,
      ref_host: null,
      utm_source: null,
      utm_medium: null,
      utm_campaign: null,
      utm_content: null,
      ref: null,
      props: cleanProps({entry: start.entry, product: start.product}, '/cart'),
      ...revenue({amount: Number(start.value.amount), currency: start.value.currencyCode}),
      eng_ms: null,
      scroll: null,
      pv: null,
    };
    await insertEvents(env.SUPPORT_DB, visitor, await visitorHash(visitor, await daySalt(env.SUPPORT_DB, now)), start.visit, [row], now);
  } catch (error) {
    logFailure('checkout start')(error);
  }
}

const STAFF_COLUMNS = ['seq', ...COLUMNS].join(', ');

/** GET /api/staff/visits?after=<seq>&limit=<1..1000>: the buffer for the internal app, oldest first. */
export async function handleStaffVisits(request: Request, env: VisitEnv & StaffAuthEnv): Promise<Response> {
  const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
    Response.json(body, {status, headers: {'Cache-Control': 'no-store', ...headers}});
  const auth = await authenticateStaff(request, env);
  if (!auth.ok) return json({ok: false, error: auth.error}, auth.status, auth.status === 401 ? {'WWW-Authenticate': 'Bearer'} : {});
  const db = env.SUPPORT_DB;
  if (!db) return json({ok: false, error: 'not_configured'}, 503);
  const params = new URL(request.url).searchParams;
  const after = params.get('after') ?? '0';
  const limit = params.get('limit') ?? '500';
  if (!/^\d{1,15}$/.test(after) || !/^\d{1,4}$/.test(limit) || Number(limit) < 1 || Number(limit) > 1000) return json({ok: false, error: 'invalid_range'}, 400);
  try {
    const [{results}, sequence] = await Promise.all([
      db.prepare(`SELECT ${STAFF_COLUMNS} FROM visit_events WHERE seq > ? ORDER BY seq LIMIT ?`).bind(Number(after), Number(limit) + 1).all<{seq: number; props: string | null}>(),
      db.prepare("SELECT seq FROM sqlite_sequence WHERE name = 'visit_events'").first<{seq: number}>(),
    ]);
    const events = results.slice(0, Number(limit)).map((row) => ({...row, props: row.props ? (JSON.parse(row.props) as unknown) : null}));
    // Rows can arrive between the two reads: the head is never behind what is handed out.
    return json({events, head: Math.max(sequence?.seq ?? 0, events.at(-1)?.seq ?? 0), more: results.length > events.length, enabled: visitStatsOn(env)});
  } catch (error) {
    logFailure('read')(error);
    return json({ok: false, error: 'unreadable'}, 503);
  }
}

/** Cron: delete events after 14 days (5,000 a run) and salts after 48 hours, whatever the flag says. */
export async function purgeVisits(db: D1Database, now = Date.now()): Promise<void> {
  await db.batch([
    db.prepare('DELETE FROM visit_salts WHERE created_at < ?').bind(now - KEEP_SALTS_MS),
    db.prepare('DELETE FROM visit_events WHERE seq IN (SELECT seq FROM visit_events WHERE received_at < ? ORDER BY received_at LIMIT 5000)').bind(now - KEEP_EVENTS_MS),
  ]);
}
