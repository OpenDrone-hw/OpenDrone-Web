/**
 * Review UI for product pages and /reviews. The reviews come from
 * app/lib/reviews.ts (the app or Judge.me's copies in Shopify); no third-party script.
 *
 * Engineering-document styling: hairline rows, JetBrains Mono numerals,
 * tokens only (see the "PDP reviews" section in app/styles/app.css).
 */

import {copyFill, copyText} from '~/lib/copy';
import type {Review, ReviewTags} from '~/lib/reviews';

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

/** The buyer's answers as short words, in one order everywhere. An "other" use says nothing, so it is left out. */
function tagWords(tags: ReviewTags | undefined): string[] {
  if (!tags) return [];
  return [
    tags.experience ? copyText(`product-chrome.reviews_tag_${tags.experience}`) : null,
    tags.use && tags.use !== 'other' ? copyText(`product-chrome.reviews_tag_${tags.use}`) : null,
    tags.flown ? copyText(`product-chrome.reviews_tag_flown_${tags.flown}`) : null,
    tags.firmware ? copyFill('product-chrome.reviews_tag_firmware', 'Firmware {value}', {value: tags.firmware}) : null,
    tags.revision ? copyFill('product-chrome.reviews_tag_revision', 'Board {value}', {value: tags.revision}) : null,
  ].filter((w): w is string => Boolean(w));
}

function ReviewTagList({tags}: {tags: ReviewTags | undefined}) {
  const words = tagWords(tags);
  if (!words.length) return null;
  return (
    <ul className="review-tags">
      {words.map((w) => (
        <li key={w}>{w}</li>
      ))}
    </ul>
  );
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
          <ReviewTagList tags={r.tags} />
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
              <p className="review-reply-name">
                {copyText('product-chrome.reviews_reply_by') ?? 'OpenDrone replied'}
                {r.replyDate ? <time className="review-reply-date" dateTime={r.replyDate}>{reviewDate(r.replyDate)}</time> : null}
              </p>
              <p className="review-body">{r.reply}</p>
            </div>
          ) : null}
          {r.fixed ? (
            <p className="review-fixed">
              <a href={r.fixed.issueUrl} target="_blank" rel="noopener noreferrer">
                {r.fixed.revision
                  ? copyFill('product-chrome.reviews_fixed_in', 'Fixed in {revision}', {revision: r.fixed.revision})
                  : (copyText('product-chrome.reviews_fixed') ?? 'Fixed')}
              </a>
            </p>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

/**
 * How reviews get here, beside every list of them: EU consumer law makes
 * whether and how reviews are checked material information. `holdDays` is set
 * when our own reviews are on (ReviewSet): the text then names that wait.
 */
export function ReviewPolicy({holdDays}: {holdDays?: number}) {
  if (holdDays === undefined) return <p className="review-policy">{copyText('product-chrome.reviews_policy')}</p>;
  const days = copyFill(holdDays === 1 ? 'product-chrome.reviews_day_one' : 'product-chrome.reviews_day_many', '{n} days', {n: holdDays});
  return <p className="review-policy">{copyFill('product-chrome.reviews_policy_own', '', {days})}</p>;
}
