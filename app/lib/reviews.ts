/**
 * Published reviews, read from the copies Judge.me keeps in Shopify: the shop
 * metafield `judgeme.reviews_grid` (every review, store reviews included) and
 * each product's `judgeme.review_widget_data`. Judge.me writes only published
 * reviews there, so nothing hidden can reach a page. One Admin API read gives
 * the whole set; it is kept at the edge for ten minutes and, when Shopify does
 * not answer, the last good copy is served for a day.
 *
 * The page never loads a Judge.me script and never renders review HTML: only
 * the plain-text body, which React escapes.
 */
import {adminGraphql, type AdminEnv} from './preorder-fulfilment.ts';
import {currentVariantName} from './product-content.ts';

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
};

export type ReviewSummary = {value: number; count: number};

export type ReviewSet = {reviews: Review[]};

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
    // A lone full stop is no text: stars, name and date say it all.
    body: /[\p{L}\p{N}]/u.test(raw.body ?? '') ? raw.body!.trim() : '',
    name: shortName(raw.reviewer_name, raw.is_anonymous_reviewer),
    verified: raw.verified_buyer === true,
    date: raw.created_at,
    handle: handleOf(raw, handle),
    variant: currentVariantName(handleOf(raw, handle), raw.product_variant_title?.trim() ?? '') || null,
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
}

type CachedSet = ReviewSet & {at: number};

/**
 * The published reviews. Never throws: without Shopify access or any copy the
 * set is empty, and a page shows no review section rather than an error.
 */
export async function loadReviews(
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
