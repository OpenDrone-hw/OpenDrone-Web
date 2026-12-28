import {Suspense} from 'react';
import {Await} from 'react-router';
import type {ProductCardFragment, ProductVariantFragment} from '~/lib/product-shapes';
import {relatedParts, type RelatedPart} from '~/lib/related-parts';
import type {BuildsConfig} from '~/lib/build-recommendations';
import {ProductItem} from '~/components/ProductItem';
import {useRoadmapStatusResolver} from '~/lib/coming-soon';
import {copyText} from '~/lib/copy';
import {Txt} from '~/components/Txt';
import {EarlyBirdNote, anyEarlyPrice} from '~/components/EarlyPriceCue';
import {hiddenWhileSoldOut, isConceptFor, variantDisplayName} from '~/lib/product-content';

/** The related strip renders catalog cards, same as every listing. */
export type RelatedProduct = ProductCardFragment;

/** A card to show: the product, the exact variant when the part's size is
 *  known (the 20x20 ESC on the 20x20 FC page), and how many one quad takes. */
type RelatedPick = {product: RelatedProduct; variant: ProductVariantFragment | null; quantity: number};

/** The related parts resolved against the catalog cards, in order. A part
 *  whose variant the catalog does not carry is left out. */
function resolvePicks(cards: readonly RelatedProduct[], parts: readonly RelatedPart[]): RelatedPick[] {
  return parts.flatMap((part): RelatedPick[] => {
    const product = cards.find((p) => p.handle === part.handle);
    if (!product) return [];
    if (!part.sku) return [{product, variant: null, quantity: part.quantity}];
    const variant = product.variants.nodes.find((v) => v.sku === part.sku);
    return variant ? [{product, variant, quantity: part.quantity}] : [];
  });
}

/**
 * "Goes with it": the parts that complete this one (the ESC of the FC's
 * mount, a frame's four motors and its stack), then accessories, from
 * `relatedParts` (app/lib/related-parts.ts).
 */
export function RelatedProducts({
  recommendations,
  builds,
  page,
}: {
  /** Every other catalog product as a card, in catalog order. */
  recommendations: Promise<RelatedProduct[] | null>;
  /** `content/builds.json`, parsed. */
  builds: BuildsConfig;
  /** The product page and its selected variant. */
  page: {handle: string; sku: string | null | undefined};
}) {
  const roadmapStatus = useRoadmapStatusResolver();
  return (
    <section
      className="related-products"
      aria-label={copyText('product-chrome.related_aria') ?? 'Related products'}
    >
      {/* The same heading as every chapter above it. */}
      <Txt id="product-chrome.related_heading" as="h2" className="chapter-title related-products-title" fallback="Goes with it" />
      <Suspense fallback={<RelatedSkeleton />}>
        <Await resolve={recommendations} errorElement={null}>
          {(items) => {
            // Concept products (planned / in-progress) never list.
            // Resold parts that cannot be bought yet are left out, and
            // what can be bought now comes before what is sold out.
            const cards = items ?? [];
            const parts = relatedParts(builds, page, cards.map((p) => p.handle));
            const listed = resolvePicks(cards, parts)
              .filter(
                ({product: p}) =>
                  !isConceptFor(p.handle, roadmapStatus(p.handle)) &&
                  !hiddenWhileSoldOut(p),
              )
              .map((pick, i) => ({
                pick,
                i,
                open: pick.variant
                  ? pick.variant.availableForSale
                  : pick.product.variants.nodes.some((v) => v.availableForSale),
              }))
              .sort((a, b) => Number(b.open) - Number(a.open) || a.i - b.i)
              .map(({pick}) => pick);
            if (listed.length === 0) return null;
            const shown = listed.slice(0, 4);
            return (
              <>
                <div className="related-grid">
                  {shown.map((pick) => (
                    <RelatedCard
                      key={`${pick.product.id}:${pick.variant?.id ?? ''}`}
                      product={pick.product}
                      variant={pick.variant}
                      quantity={pick.quantity}
                    />
                  ))}
                </div>
                <EarlyBirdNote
                  show={shown.some((pick) =>
                    pick.variant ? Boolean(pick.variant.earlyPrice) : anyEarlyPrice([pick.product]),
                  )}
                  className="related-early-note"
                />
              </>
            );
          }}
        </Await>
      </Suspense>
    </section>
  );
}

/** A part as a catalog card: the exact variant it shows and adds, or the product's range. */
function RelatedCard({product, variant, quantity}: RelatedPick) {
  const multi = product.variants.nodes.length > 1;
  const named = variant && multi && variant.title !== 'Default Title' ? variant : null;
  const only = variant ?? (multi ? null : product.variants.nodes[0]);
  return (
    <ProductItem
      product={product}
      heading="h3"
      placement="related"
      imageSizes="(min-width: 45em) 260px, 50vw"
      loading="lazy"
      title={named ? `${product.title} ${variantDisplayName(product.handle, named.title)}` : undefined}
      to={named ? `/products/${product.handle}?${new URLSearchParams(named.selectedOptions.map((o) => [o.name, o.value]))}` : undefined}
      priceOverride={variant?.price}
      imageOverride={variant?.image}
      quickAdd={only ? {href: only.cartAddUrl, available: only.availableForSale, quantity} : undefined}
    />
  );
}

const SKELETON_IDS = ['s1', 's2', 's3', 's4'];

function RelatedSkeleton() {
  return (
    <div className="related-grid" aria-hidden="true">
      {SKELETON_IDS.map((id) => (
        <div key={id} className="product-card">
          <div className="product-card-media animate-pulse" />
          <div className="product-card-body">
            <div className="h-4 w-3/4 bg-[var(--color-bg-elevated)] rounded animate-pulse" />
            <div className="h-3 w-1/3 bg-[var(--color-bg-elevated)] rounded animate-pulse" />
          </div>
        </div>
      ))}
    </div>
  );
}
