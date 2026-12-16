/**
 * Review UI for product pages and /reviews. The reviews come from
 * app/lib/reviews.ts (Judge.me's copies in Shopify); no third-party script.
 *
 * Engineering-document styling: hairline rows, JetBrains Mono numerals,
 * tokens only (see the "PDP reviews" section in app/styles/app.css).
 */

import {copyFill, copyText} from '~/lib/copy';
import type {Review} from '~/lib/reviews';

export type ReviewAggregate = {value: number; count: number};

const STARS_FILLED = '★★★★★';
const STARS_EMPTY = '☆☆☆☆☆';

/** The catalog's rating as the aggregate, or null when nobody rated. */
export function toReviewAggregate(
  rating: {average: number; count: number} | null | undefined,
): ReviewAggregate | null {
  if (!rating || !rating.count) return null;
  return {value: rating.average, count: rating.count};
}

/** Five mono star glyphs, filled to the rounded rating. */
export function ReviewStars({rating}: {rating: number}) {
  const filled = Math.min(5, Math.max(0, Math.round(rating)));
  return (
    <span
      className="review-stars"
      role="img"
      aria-label={copyFill('product-chrome.reviews_stars_aria', 'Rated {rating} out of 5', {rating})}
    >
      <span aria-hidden="true">
        {STARS_FILLED.slice(0, filled)}
        {STARS_EMPTY.slice(0, 5 - filled)}
      </span>
    </span>
  );
}

/**
 * Buy-area aggregate line: stars, average, count. Links to the reviews
 * chapter further down the page. Renders nothing without an aggregate,
 * so a product with zero reviews shows no trace of the feature.
 */
export function ReviewAggregateLine({
  aggregate,
}: {
  aggregate: ReviewAggregate | null;
}) {
  if (!aggregate) return null;
  return (
    <a className="product-buy-reviews" href="#reviews">
      <ReviewStars rating={aggregate.value} />
      <span className="product-buy-reviews-count">
        {aggregate.value.toFixed(1)} ({aggregate.count}{' '}
        {aggregate.count === 1
          ? (copyText('product-chrome.reviews_word_one') ?? 'review')
          : (copyText('product-chrome.reviews_word_many') ?? 'reviews')})
      </span>
    </a>
  );
}

/** Review dates in one format on every page: "16 Dec 2026". */
function reviewDate(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-GB', {day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC'});
}

/**
 * Every published review in full, newest first: no histogram, no summary,
 * no cut-off. `productNames` labels a review with its product on /reviews.
 */
export function ReviewItems({reviews, productNames}: {reviews: readonly Review[]; productNames?: Record<string, string>}) {
  return (
    <ul className="review-list">
      {reviews.map((r) => (
        <li key={r.id} className="review-item">
          <div className="review-head">
            <ReviewStars rating={r.rating} />
            <span className="review-name">{r.name ?? copyText('product-chrome.reviews_anonymous') ?? 'Anonymous'}</span>
            {r.verified ? (
              <span className="review-verified">{copyText('product-chrome.reviews_verified') ?? 'Verified buyer'}</span>
            ) : null}
            <time className="review-date" dateTime={r.date}>{reviewDate(r.date)}</time>
          </div>
          {productNames ? (
            <p className="review-product">
              {r.handle ? (
                <a href={`/products/${r.handle}`}>{productNames[r.handle] ?? r.handle}</a>
              ) : (
                copyText('product-chrome.reviews_of_shop') ?? 'About the shop'
              )}
              {r.variant ? ` · ${r.variant}` : ''}
            </p>
          ) : r.variant ? (
            <p className="review-product">{r.variant}</p>
          ) : null}
          {r.title ? <p className="review-title">{r.title}</p> : null}
          {r.body ? <p className="review-body">{r.body}</p> : null}
          {r.photos.length ? (
            <div className="review-photos">
              {r.photos.map((src) => (
                <a key={src} href={src} target="_blank" rel="noopener noreferrer">
                  <img src={src} alt="" loading="lazy" decoding="async" width={96} height={96} />
                </a>
              ))}
            </div>
          ) : null}
          {r.reply ? (
            <div className="review-reply">
              <p className="review-reply-name">{copyText('product-chrome.reviews_reply_by') ?? 'OpenDrone replied'}</p>
              <p className="review-body">{r.reply}</p>
            </div>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

/**
 * How reviews get here, beside every list of them: EU consumer law makes
 * whether and how reviews are checked material information.
 */
export function ReviewPolicy() {
  return <p className="review-policy">{copyText('product-chrome.reviews_policy')}</p>;
}
