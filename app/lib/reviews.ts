/**
 * Published reviews. Two sources, picked by REVIEWS_SOURCE: unset or
 * `judgeme` reads Judge.me's copies in Shopify, `app` our own reviews from the
 * incutec app (`reviews.published`), `both` the two together.
 *
 * Judge.me's copies in Shopify: the shop metafield `judgeme.reviews_grid` (every review, store reviews included) and
 * each product's `judgeme.review_widget_data`. Judge.me writes only published
 * reviews there, so nothing hidden can reach a page. One Admin API read gives
 * the whole set; it is kept at the edge for ten minutes and, when Shopify does
 * not answer, the last good copy is served for a day.
 *
 * The page never loads a Judge.me script and never renders review HTML: only
 * the plain-text body, which React escapes.
 */
import {appOp, type AppEnv} from './commerce/app-api.ts';
import {adminGraphql, type AdminEnv} from './preorder-fulfilment.ts';

export type Review = {
  id: string;
  rating: number;
  title: string;
  body: string;
  /** "Pablo C.", or null when the reviewer chose to stay anonymous. */
  name: string | null;
  verified: boolean;
  date: string;
  /** Product handle, or null for a review of the shop. */
  handle: string | null;
  variant: string | null;
  reply: string | null;
  photos: string[];
  /** The rest comes with a review of the app source only. */
  tags?: ReviewTags;
  replyDate?: string | null;
  /** The issue this review was filed under is closed, in `revision` when known. */
  fixed?: {issueUrl: string; revision: string | null} | null;
};

/** The buyer's optional answers, and the board revision that was shipped. */
export type ReviewTags = {
  experience?: 'first' | 'some' | 'veteran';
  use?: 'freestyle' | 'racing' | 'longrange' | 'cinewhoop' | 'other';
  flown?: 'yes' | 'no';
  firmware?: string;
  revision?: string;
};

export const EXPERIENCE = ['first', 'some', 'veteran'] as const;
export const USE = ['freestyle', 'racing', 'longrange', 'cinewhoop', 'other'] as const;
export const FLOWN = ['yes', 'no'] as const;

export type ReviewSummary = {value: number; count: number};

/** `holdDays` is set when the app source is on: how long every review waits before it is published. */
export type ReviewSet = {reviews: Review[]; holdDays?: number};

export type ReviewsEnv = AdminEnv & AppEnv & {REVIEWS_SOURCE?: string};

/** Where reviews come from. Anything but `both` or `app` is Judge.me, as before our own reviews existed. */
export function reviewsSource(env: {REVIEWS_SOURCE?: string}): 'judgeme' | 'both' | 'app' {
  const v = env.REVIEWS_SOURCE?.trim();
  return v === 'both' || v === 'app' ? v : 'judgeme';
}

export const REVIEWS_QUERY = `#graphql
  query OpenDroneReviews {
    shop { metafield(namespace: "judgeme", key: "reviews_grid") { value } }
    products(first: 100, query: "status:active") {
      nodes { handle metafield(namespace: "judgeme", key: "review_widget_data") { value } }
    }
  }
`;

type RawReview = {
  uuid?: string;
  rating?: number;
  title?: string | null;
  body?: string | null;
  reviewer_name?: string | null;
  is_anonymous_reviewer?: boolean;
  verified_buyer?: boolean;
  created_at?: string;
  is_shop_review?: boolean;
  product_url?: string | null;
  product_variant_title?: string | null;
  reply_content?: string | null;
  pictures_urls?: Array<string | {original?: string; huge?: string}> | null;
};

/** "Pablo Carracedo García" as "Pablo C.": the first name and the initial of the first family name. */
export function shortName(name: string | null | undefined, anonymous = false): string | null {
  const parts = (name ?? '').trim().split(/\s+/).filter(Boolean);
  if (anonymous || !parts.length || /^anonymous$/i.test(parts[0]!)) return null;
  return parts.length === 1 ? parts[0]! : `${parts[0]} ${parts[1]![0]!.toUpperCase()}.`;
}

/**
 * Judge.me's reply is HTML; keep its text only. A `<br>` takes the line end
 * written beside it in the source along, or every line would break twice.
 */
function plain(html: string | null | undefined): string {
  return (html ?? '')
    .replace(/(?:\r?\n)?[ \t]*<br\s*\/?>[ \t]*(?:\r?\n)?/gi, '\n')
    .replace(/<\/p>\s*<p[^>]*>/gi, '\n\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .trim();
}

function handleOf(raw: RawReview, fallback: string | null): string | null {
  if (raw.is_shop_review) return null;
  const m = /\/products\/([^/?#]+)/.exec(raw.product_url ?? '');
  return m ? decodeURIComponent(m[1]!) : fallback;
}

function toReview(raw: RawReview, handle: string | null): Review | null {
  const rating = Number(raw.rating);
  if (!raw.uuid || !Number.isFinite(rating) || rating < 1 || rating > 5 || !raw.created_at) return null;
  return {
    id: raw.uuid,
    rating,
    title: (raw.title ?? '').trim(),
    body: (raw.body ?? '').trim(),
    name: shortName(raw.reviewer_name, raw.is_anonymous_reviewer),
    verified: raw.verified_buyer === true,
    date: raw.created_at,
    handle: handleOf(raw, handle),
    variant: raw.product_variant_title?.trim() || null,
    reply: plain(raw.reply_content) || null,
    photos: (raw.pictures_urls ?? [])
      .map((p) => (typeof p === 'string' ? p : (p.huge ?? p.original ?? '')))
      .filter((url) => url.startsWith('https://')),
  };
}

function parse(value: string | null | undefined): Record<string, unknown> | null {
  if (!value) return null;
  try {
    return JSON.parse(value) as Record<string, unknown>;
  } catch {
    return null;
  }
}

/** Every review the two metafields hold, newest first, each once. */
export function reviewsFromMetafields(
  grid: string | null | undefined,
  products: ReadonlyArray<{handle: string; value: string | null | undefined}>,
): Review[] {
  const byId = new Map<string, Review>();
  const add = (list: unknown, handle: string | null) => {
    if (!Array.isArray(list)) return;
    for (const raw of list as RawReview[]) {
      const review = toReview(raw, handle);
      if (review && !byId.has(review.id)) byId.set(review.id, review);
    }
  };
  // Products first: the shop list can leave out the link of a product Judge.me
  // calls out-of-store (ours are: none is on Shopify's Online Store).
  for (const p of products) add(parse(p.value)?.reviews, p.handle);
  const g = parse(grid);
  add((g?.all_reviews as {reviews?: unknown} | undefined)?.reviews, null);
  add((g?.store_reviews as {reviews?: unknown} | undefined)?.reviews, null);
  return [...byId.values()].sort((a, b) => b.date.localeCompare(a.date));
}

/** Average and count of the given reviews, or null when there are none. */
export function summarize(reviews: readonly Review[]): ReviewSummary | null {
  if (!reviews.length) return null;
  const total = reviews.reduce((sum, r) => sum + r.rating, 0);
  return {value: Math.round((total / reviews.length) * 100) / 100, count: reviews.length};
}

/** The reviews of one product. */
export function productReviews(set: ReviewSet, handle: string): Review[] {
  return set.reviews.filter((r) => r.handle === handle);
}

const EMPTY: ReviewSet = {reviews: []};
const CACHE_KEY = 'https://reviews.invalid/v1';
const FRESH_SECONDS = 600;
const STALE_SECONDS = 86400;
let memo: {at: number; value: ReviewSet} | null = null;

/** Test hook. */
export function resetReviewsMemo(): void {
  memo = null;
  appMemo = null;
}

type CachedSet = ReviewSet & {at: number};

/**
 * Judge.me's published reviews. Never throws: without Shopify access or any
 * copy the set is empty, and a page shows no review section rather than an error.
 */
async function loadJudgeMe(
  env: Partial<AdminEnv>,
  cache: Cache | null = (globalThis as {caches?: {default?: Cache}}).caches?.default ?? null,
  fetcher: typeof fetch = fetch,
  now = Date.now(),
): Promise<ReviewSet> {
  if (memo && now - memo.at < FRESH_SECONDS * 1000) return memo.value;
  const key = new Request(CACHE_KEY);
  const hit = cache ? ((await cache.match(key).then((r) => r?.json()).catch(() => null)) as CachedSet | null) : null;
  if (hit && now - hit.at < FRESH_SECONDS * 1000) {
    memo = {at: hit.at, value: {reviews: hit.reviews}};
    return memo.value;
  }
  if (!env.SHOPIFY_STORE_DOMAIN?.trim() || !env.SHOPIFY_ADMIN_API_TOKEN?.trim()) return hit ? {reviews: hit.reviews} : EMPTY;
  try {
    const data = await adminGraphql<{
      shop: {metafield: {value: string} | null};
      products: {nodes: Array<{handle: string; metafield: {value: string} | null}>};
    }>(env as AdminEnv, REVIEWS_QUERY, {}, fetcher);
    const value: ReviewSet = {
      reviews: reviewsFromMetafields(
        data.shop.metafield?.value,
        data.products.nodes.map((p) => ({handle: p.handle, value: p.metafield?.value})),
      ),
    };
    memo = {at: now, value};
    if (cache) {
      const body: CachedSet = {...value, at: now};
      await cache
        .put(key, new Response(JSON.stringify(body), {headers: {'content-type': 'application/json', 'cache-control': `max-age=${STALE_SECONDS}`}}))
        .catch(() => {});
    }
    return value;
  } catch (error) {
    console.error('[reviews]', error instanceof Error ? error.message : 'error');
    if (hit) {
      memo = {at: now, value: {reviews: hit.reviews}};
      return memo.value;
    }
    return memo?.value ?? EMPTY;
  }
}

// ---- Our own reviews, from the app ----

/** The hold every review gets in the app when its answer does not say. */
export const DEFAULT_HOLD_DAYS = 3;
const APP_CACHE_KEY = 'https://reviews.invalid/app/v1';
/** Short: a review that is removed or erased in the app leaves the site within a minute. */
const APP_FRESH_SECONDS = 60;
/** A product page waits on this call, so a stalled app is given up on early. */
const APP_TIMEOUT_MS = 3000;

type AppReview = Review & {externalId?: string; imported: boolean};
type AppSet = {reviews: AppReview[]; holdDays: number};
/** `at`: when the app was last asked. `since`: when it gave `value`, which serves for a day at most. */
let appMemo: {at: number; since: number; value: AppSet | null} | null = null;

const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const oneOf = <T extends string>(v: unknown, list: readonly T[]): T | undefined => list.find((x) => x === v);

/** The known tags of an app answer; anything unknown is dropped. */
export function cleanTags(raw: unknown): ReviewTags {
  const t = (raw ?? {}) as Record<string, unknown>;
  const tags: ReviewTags = {
    experience: oneOf(t.experience, EXPERIENCE),
    use: oneOf(t.use, USE),
    flown: oneOf(t.flown, FLOWN),
    firmware: text(t.firmware) || undefined,
    revision: text(t.revision) || undefined,
  };
  return Object.fromEntries(Object.entries(tags).filter(([, v]) => v !== undefined)) as ReviewTags;
}

/** The answer of `reviews.published` as reviews, newest first. Broken entries are skipped. */
export function reviewsFromApp(data: unknown): AppSet {
  const d = (data ?? {}) as {hold_days?: unknown; reviews?: unknown};
  const reviews: AppReview[] = [];
  for (const raw of Array.isArray(d.reviews) ? (d.reviews as Array<Record<string, unknown> | null>) : []) {
    if (!raw) continue;
    const rating = Number(raw.rating);
    const id = raw.id === null || raw.id === undefined ? '' : String(raw.id);
    const date = text(raw.date);
    if (!id || !Number.isInteger(rating) || rating < 1 || rating > 5 || Number.isNaN(Date.parse(date))) continue;
    const imported = raw.source === 'judgeme';
    const fixed = raw.fixed as {issue_url?: unknown; revision?: unknown} | null | undefined;
    const issueUrl = text(fixed?.issue_url);
    reviews.push({
      id,
      rating,
      title: text(raw.title),
      body: text(raw.body),
      // Our own form publishes the name as typed; an imported one can be a full name.
      name: imported ? shortName(text(raw.name)) : text(raw.name) || null,
      verified: raw.verified === true,
      date,
      handle: text(raw.handle) || null,
      variant: text(raw.variant) || null,
      reply: text(raw.reply) || null,
      replyDate: text(raw.reply_date) || null,
      photos: (Array.isArray(raw.photos) ? raw.photos : []).filter((u): u is string => typeof u === 'string' && u.startsWith('https://')),
      tags: cleanTags(raw.tags),
      fixed: issueUrl.startsWith('https://github.com/') ? {issueUrl, revision: text(fixed?.revision) || null} : null,
      imported,
      ...(text(raw.external_id) ? {externalId: text(raw.external_id)} : {}),
    });
  }
  const hold = Number(d.hold_days);
  return {
    reviews: reviews.sort((a, b) => Date.parse(b.date) - Date.parse(a.date)),
    holdDays: Number.isInteger(hold) && hold > 0 ? hold : DEFAULT_HOLD_DAYS,
  };
}

/** Same day, stars and words: one review, whatever id it carries. */
const fingerprint = (r: Review) => [Math.floor(Date.parse(r.date) / 86_400_000), r.rating, r.body.replace(/\s+/g, ' ').trim()].join('|');

/**
 * The app's reviews plus those of Judge.me the app has not imported. The app's
 * copy wins: it holds the reply and the fix. An import that names no product
 * takes it from Judge.me's copy, or it would leave its product page.
 */
export function mergeReviews(own: readonly AppReview[], judgeme: readonly Review[]): Review[] {
  const left = new Map(judgeme.map((r) => [r.id, r]));
  const merged = own.map((r) => {
    const same =
      left.get(r.externalId ?? r.id) ??
      (r.imported ? [...left.values()].find((j) => fingerprint(j) === fingerprint(r) && (r.handle === null || r.handle === j.handle)) : undefined);
    if (!same) return publicReview(r);
    left.delete(same.id);
    return r.handle === null ? {...publicReview(r), handle: same.handle, variant: r.variant ?? same.variant} : publicReview(r);
  });
  return [...merged, ...left.values()].sort((a, b) => Date.parse(b.date) - Date.parse(a.date));
}

function publicReview({externalId: _externalId, imported: _imported, ...review}: AppReview): Review {
  return review;
}

/** The app's published reviews, or null when the app does not answer and no copy is left. Never throws. */
async function loadApp(env: Partial<ReviewsEnv>, cache: Cache | null, fetcher: typeof fetch, now: number): Promise<AppSet | null> {
  if (appMemo && now - appMemo.at < APP_FRESH_SECONDS * 1000) return appMemo.value;
  if (!env.APP_API_URL?.trim()) return null;
  const key = new Request(`${APP_CACHE_KEY}/${encodeURIComponent(env.APP_PROJECT ?? '')}`);
  const hit = cache ? ((await cache.match(key).then((r) => r?.json()).catch(() => null)) as (AppSet & {at: number}) | null) : null;
  if (hit && now - hit.at < APP_FRESH_SECONDS * 1000) {
    appMemo = {at: hit.at, since: hit.at, value: {reviews: hit.reviews, holdDays: hit.holdDays}};
    return appMemo.value;
  }
  try {
    const quick = ((url: string, init?: RequestInit) => fetcher(url, {...init, signal: AbortSignal.timeout(APP_TIMEOUT_MS)})) as typeof fetch;
    const out = await appOp<unknown>(env as AppEnv, 'reviews.published', {}, quick);
    if (!out.ok || !out.data) throw new Error(`reviews.published: ${out.error?.code ?? 'no data'}`);
    const value = reviewsFromApp(out.data);
    appMemo = {at: now, since: now, value};
    await cache
      ?.put(key, new Response(JSON.stringify({...value, at: now}), {headers: {'content-type': 'application/json', 'cache-control': `max-age=${STALE_SECONDS}`}}))
      .catch(() => {});
    return value;
  } catch (error) {
    console.error('[reviews]', error instanceof Error ? error.message : 'error');
    // Kept for a minute too, so an app that is down does not slow every page.
    const last = hit ? {since: hit.at, value: {reviews: hit.reviews, holdDays: hit.holdDays}} : appMemo;
    const value = last && now - last.since < STALE_SECONDS * 1000 ? last.value : null;
    appMemo = {at: now, since: last?.since ?? now, value};
    return value;
  }
}

/**
 * The published reviews of the configured source. Never throws: a source that
 * does not answer serves its last copy, and without one it adds nothing.
 */
export async function loadReviews(
  env: Partial<ReviewsEnv>,
  cache: Cache | null = (globalThis as {caches?: {default?: Cache}}).caches?.default ?? null,
  fetcher: typeof fetch = fetch,
  now = Date.now(),
): Promise<ReviewSet> {
  const source = reviewsSource(env);
  if (source === 'judgeme') return loadJudgeMe(env, cache, fetcher, now);
  const [own, judgeme] = await Promise.all([
    loadApp(env, cache, fetcher, now),
    source === 'both' ? loadJudgeMe(env, cache, fetcher, now) : EMPTY,
  ]);
  return {reviews: mergeReviews(own?.reviews ?? [], judgeme.reviews), holdDays: own?.holdDays ?? DEFAULT_HOLD_DAYS};
}
