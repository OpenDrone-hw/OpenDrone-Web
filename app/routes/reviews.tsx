import {Link, useSearchParams} from 'react-router';
import type {Route} from './+types/reviews';
import {buildSeoMeta, SITE_ORIGIN} from '~/lib/seo';
import {copyText} from '~/lib/copy';
import {loadReviews, summarize} from '~/lib/reviews';
import type {AdminEnv} from '~/lib/preorder-fulfilment';
import {ReviewItems, ReviewPolicy, ReviewScore, type ReviewedProduct} from '~/components/ProductReviews';

/** /reviews: every published review, products and shop alike (app/lib/reviews.ts). */
export const meta: Route.MetaFunction = () =>
  buildSeoMeta({
    title: copyText('reviews.meta_title') ?? 'Reviews',
    description: copyText('reviews.meta_description') ?? '',
    canonical: `${SITE_ORIGIN}/reviews`,
  });

/** The photos beside the reviews: product and variant. One the catalog does not have is left out. */
const PHOTOS = [['openfc-lite', '30x30'], ['openmotor', '2306']] as const;

function photoAt(url: string | null | undefined, width: number): string | null {
  return url ? `${url.split('?')[0]}?width=${width}` : null;
}

export async function loader({context}: Route.LoaderArgs) {
  const {reviews} = await loadReviews(context.env as unknown as Partial<AdminEnv>);
  const catalog = await context.catalog.forBuyer().catch(() => null);
  const catalogProducts = catalog?.products ?? [];
  const reviewed = new Set(reviews.map((r) => r.handle));
  const products: Record<string, ReviewedProduct> = Object.fromEntries(
    catalogProducts
      .filter((p) => reviewed.has(p.handle))
      .map((p) => [p.handle, {title: p.title, image: photoAt(p.images[0], 120)}]),
  );
  const photos = PHOTOS.flatMap(([handle, variant]) => {
    const product = catalogProducts.find((p) => p.handle === handle);
    const hit = product?.variants.find((v) => v.image && `${v.title} ${Object.values(v.options).join(' ')}`.replace(/×/g, 'x').includes(variant));
    return product && hit?.image ? [{src: hit.image, name: `${product.title} ${variant}`, href: `/products/${handle}`}] : [];
  });
  return {reviews, products, photos};
}

/** Sorting is of no use before a list is long enough to scroll. */
const SORT_FROM = 8;

export default function Reviews({loaderData}: Route.ComponentProps) {
  const {reviews, products, photos} = loaderData;
  const [params] = useSearchParams();
  const low = params.get('sort') === 'low';
  const shown = low ? [...reviews].sort((a, b) => a.rating - b.rating || b.date.localeCompare(a.date)) : reviews;
  const total = summarize(reviews);
  return (
    <article className="page-shell reviews-page">
      <header className="reviews-head">
        <div>
          <h1 className="page-title">{copyText('reviews.title') ?? 'Reviews'}</h1>
          <ReviewPolicy />
        </div>
        {total ? <ReviewScore {...total} /> : null}
      </header>
      <div className="reviews-body">
        <div>
          {reviews.length >= SORT_FROM ? (
            <p className="review-sort">
              <Link to="/reviews" aria-current={low ? undefined : 'page'} preventScrollReset>{copyText('reviews.sort_newest') ?? 'Newest'}</Link>
              <Link to="/reviews?sort=low" aria-current={low ? 'page' : undefined} preventScrollReset>{copyText('reviews.sort_low') ?? 'Lowest rating'}</Link>
            </p>
          ) : null}
          {reviews.length ? <ReviewItems reviews={shown} products={products} /> : <p>{copyText('reviews.none') ?? 'No reviews yet.'}</p>}
          <p className="review-more"><Link to="/changes" prefetch="intent" className="text-link">{copyText('reviews.link_feedback') ?? 'Something not right? Tell us'}</Link></p>
        </div>
        {photos.length ? (
          <aside className="reviews-parts" aria-label={copyText('reviews.parts_label') ?? 'Our parts'}>
            {photos.map(({src, name, href}) => (
              <Link key={src} to={href} prefetch="intent">
                <img src={photoAt(src, 800)!} alt="" decoding="async" />
                <span>{name}</span>
              </Link>
            ))}
          </aside>
        ) : null}
      </div>
    </article>
  );
}
