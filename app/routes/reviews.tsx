import {Link, useSearchParams} from 'react-router';
import type {Route} from './+types/reviews';
import {buildSeoMeta, SITE_ORIGIN} from '~/lib/seo';
import {copyText} from '~/lib/copy';
import {loadReviews, summarize} from '~/lib/reviews';
import type {AdminEnv} from '~/lib/preorder-fulfilment';
import {ReviewItems, ReviewPolicy, ReviewStars} from '~/components/ProductReviews';
import '../styles/routes/guides.css';

/** /reviews: every published review, products and shop alike (app/lib/reviews.ts). */
export const meta: Route.MetaFunction = () =>
  buildSeoMeta({
    title: copyText('reviews.meta_title') ?? 'Reviews',
    description: copyText('reviews.meta_description') ?? '',
    canonical: `${SITE_ORIGIN}/reviews`,
  });

export async function loader({context}: Route.LoaderArgs) {
  const {reviews} = await loadReviews(context.env as unknown as Partial<AdminEnv>);
  const catalog = await context.catalog.forBuyer().catch(() => null);
  const productNames = Object.fromEntries((catalog?.products ?? []).map((p) => [p.handle, p.title]));
  return {reviews, productNames};
}

export default function Reviews({loaderData}: Route.ComponentProps) {
  const {reviews, productNames} = loaderData;
  const [params] = useSearchParams();
  const low = params.get('sort') === 'low';
  const shown = low ? [...reviews].sort((a, b) => a.rating - b.rating || b.date.localeCompare(a.date)) : reviews;
  const total = summarize(reviews);
  return (
    <article className="page-shell guide-page">
      <div className="gd-column">
        <header className="page-header">
          <p className="page-eyebrow">{copyText('reviews.eyebrow') ?? 'Buyers'}</p>
          <h1 className="page-title">{copyText('reviews.title') ?? 'Reviews'}</h1>
          {total ? (
            <p className="gd-lead">
              <ReviewStars rating={total.value} />{' '}
              {(copyText('reviews.lead') ?? '')
                .replace('{average}', total.value.toFixed(2))
                .replace('{count}', String(total.count))
                .replace('{ratings}', (total.count === 1 ? copyText('reviews.rating_one') : copyText('reviews.rating_many')) ?? '')}
            </p>
          ) : null}
          <ReviewPolicy />
        </header>
        {reviews.length ? (
          <>
            <p className="review-sort">
              <Link to="/reviews" aria-current={low ? undefined : 'page'} preventScrollReset>{copyText('reviews.sort_newest') ?? 'Newest first'}</Link>
              <Link to="/reviews?sort=low" aria-current={low ? 'page' : undefined} preventScrollReset>{copyText('reviews.sort_low') ?? 'Lowest first'}</Link>
            </p>
            <ReviewItems reviews={shown} productNames={productNames} />
          </>
        ) : (
          <p className="gd-note">{copyText('reviews.none') ?? 'No reviews yet.'}</p>
        )}
      </div>
    </article>
  );
}
