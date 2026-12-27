/**
 * Review UI for product pages and /reviews. The reviews come from
 * app/lib/reviews.ts (Judge.me's copies in Shopify); no third-party script.
 *
 * Styles: the "Reviews" section in app/styles/app.css.
 */

import type {CSSProperties} from 'react';
import {copyFill, copyText} from '~/lib/copy';
import type {Review} from '~/lib/reviews';

export type ReviewAggregate = {value: number; count: number};
export type ReviewedProduct = {title: string; image: string | null};

/** The catalog's rating as the aggregate, or null when nobody rated. */
export function toReviewAggregate(
  rating: {average: number; count: number} | null | undefined,
): ReviewAggregate | null {
  if (!rating || !rating.count) return null;
  return {value: rating.average, count: rating.count};
}

/** Five stars, filled to the exact rating (4.75 fills three quarters of the fifth). */
export function ReviewStars({rating}: {rating: number}) {
  const fill = (Math.min(5, Math.max(0, rating)) / 5) * 100;
  return (
    <span
      className="review-stars"
      role="img"
      aria-label={copyFill('product-chrome.reviews_stars_aria', 'Rated {rating} out of 5', {rating})}
      style={{'--fill': `${fill}%`} as CSSProperties}
    />
  );
}

/** The score beside a list of reviews: the number, its stars and how many rated. */
export function ReviewScore({value, count}: ReviewAggregate) {
  return (
    <div className="review-score">
      <p className="review-score-value">{value.toFixed(2).replace(/0$/, '')}</p>
      <ReviewStars rating={value} />
      <p className="review-score-count">
        {count} {count === 1 ? (copyText('product-chrome.reviews_word_one') ?? 'review') : (copyText('product-chrome.reviews_word_many') ?? 'reviews')}
      </p>
    </div>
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

/** A link as people read it: "OpenFC-Lite #80" for an issue, else the address without its scheme. */
function linkText(url: string): string {
  const issue = /^https:\/\/github\.com\/[^/]+\/([^/]+)\/issues\/(\d+)$/.exec(url);
  if (issue) return `${issue[1]} #${issue[2]}`;
  const folder = /^https:\/\/github\.com\/[^/]+\/([^/]+)\/tree\/[^/]+\/(.+)$/.exec(url);
  if (folder) return `${folder[1]} ${folder[2]}`;
  return url.replace(/^https:\/\/(www\.)?/, '').replace(/\/$/, '');
}

/**
 * Our reply as paragraphs. Lines that were wrapped by hand run on again, https links become links and
 * `code` becomes code. React escapes the rest.
 */
function ReplyText({text}: {text: string}) {
  return text.split(/\n{2,}/).map((paragraph) => (
    <p key={paragraph}>
      {paragraph
        .replace(/\n/g, ' ')
        .split(/(https:\/\/[^\s<>"]*[^\s<>".,;:!?)]|`[^`]+`)/g)
        .map((part, i) =>
          i % 2 === 0 ? part : part.startsWith('`') ? (
            <code key={i}>{part.slice(1, -1)}</code>
          ) : (
            <a key={i} href={part} target="_blank" rel="noopener noreferrer">{linkText(part)}</a>
          ),
        )}
    </p>
  ));
}

/** A short review is set large, as a quote; a long one as reading text. */
export const isLong = (r: Review): boolean => (r.title + r.body).length > 220 || Boolean(r.reply);

/** One review: the words lead, who wrote them follows. A review of the shop itself carries no product. */
export function ReviewEntry({review: r, product}: {review: Review; product?: ReviewedProduct}) {
  return (
    <>
      <div className="review-words">
        {product && r.handle ? (
          <a className="review-product" href={`/products/${r.handle}`}>
            {product.image ? <img src={product.image} alt="" loading="lazy" decoding="async" width={40} height={40} /> : null}
            <span>{product.title}{r.variant ? ` ${r.variant}` : ''}</span>
          </a>
        ) : null}
        {r.title ? <p className="review-title">{r.title}</p> : null}
        {r.body ? <p className={isLong(r) ? 'review-body' : 'review-body review-body-short'}>{r.body}</p> : null}
        {r.photos.length ? (
          <div className="review-photos">
            {r.photos.map((src) => (
              <a key={src} href={src} target="_blank" rel="noopener noreferrer">
                <img src={src} alt="" loading="lazy" decoding="async" width={120} height={120} />
              </a>
            ))}
          </div>
        ) : null}
        <p className="review-by">
          <ReviewStars rating={r.rating} />
          <span className="review-name">{r.name ?? copyText('product-chrome.reviews_anonymous') ?? 'Anonymous'}</span>
          {!product && r.handle && r.variant ? <span>{r.variant}</span> : null}
          <time dateTime={r.date}>{reviewDate(r.date)}</time>
          {r.verified ? null : <span>{copyText('product-chrome.reviews_unverified') ?? 'Purchase not verified'}</span>}
        </p>
      </div>
      {r.reply ? (
        <div className="review-reply">
          <p className="review-reply-name">{copyText('product-chrome.reviews_reply_by') ?? 'OpenDrone'}</p>
          <ReplyText text={r.reply} />
        </div>
      ) : null}
    </>
  );
}

/**
 * Every published review in full, in the order given, as cards: short ones side by side, a long one (or a
 * short one without a neighbour) across. `products` names a review's product on /reviews.
 */
export function ReviewItems({reviews, products}: {reviews: readonly Review[]; products?: Record<string, ReviewedProduct>}) {
  let half = false;
  return (
    <ul className="review-list">
      {reviews.map((r, i) => {
        const next = reviews[i + 1];
        const pairs = !isLong(r) && (half || (next !== undefined && !isLong(next)));
        half = pairs && !half;
        return (
          <li key={r.id} className={pairs ? 'review-card' : 'review-card review-card-wide'}>
            <ReviewEntry review={r} product={r.handle ? products?.[r.handle] : undefined} />
          </li>
        );
      })}
    </ul>
  );
}

/**
 * How reviews get here, on /reviews, which every product's list links to: EU consumer law makes whether
 * and how reviews are checked material information. The short line is always visible, the rest opens.
 */
export function ReviewPolicy() {
  return (
    <details className="review-policy">
      <summary>{copyText('product-chrome.reviews_policy_short')}</summary>
      <p>{copyText('product-chrome.reviews_policy')}</p>
    </details>
  );
}
