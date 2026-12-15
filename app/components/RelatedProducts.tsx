import {Suspense, useCallback} from 'react';
import {Await, Link} from 'react-router';
import type {ProductCardFragment, ProductVariantFragment} from '~/lib/product-shapes';
import {relatedParts, type RelatedPart} from '~/lib/related-parts';
import type {BuildsConfig} from '~/lib/build-recommendations';
import {formatPrice} from '~/lib/catalog';
import {SmoothImage} from '~/components/SmoothImage';
import {AddToCartButton} from '~/components/AddToCartButton';
import {useGeoInStock} from '~/components/ShipChip';
import {plausibleRevenue} from '~/lib/growth/plausible';
import {
  useComingSoon,
  useProductStatus,
  useRoadmapStatusResolver,
} from '~/lib/coming-soon';
import {copyFill, copyText} from '~/lib/copy';
import {Txt} from '~/components/Txt';
import {EarlyBirdNote, anyEarlyPrice, RetailPrice, retailFor} from '~/components/EarlyPriceCue';
import {PRODUCT_CONTENT, hiddenWhileSoldOut, isConceptFor, variantDisplayName} from '~/lib/product-content';

/** The related strip renders catalog cards, same as every listing. */
export type RelatedProduct = ProductCardFragment;

/** First clause of a spec cell - "AT32F421G8U7, 120 MHz" → "AT32F421G8U7". */
const clause = (s: string) => s.split(/[,(]/)[0].trim();

/**
 * One-line spec for a related card, composed from the product's editorial
 * spec table (product-content.ts): firmware project + MCU/radio when the
 * board has them, else the first spec rows, else the product family.
 * Derived, never invented - every cell already ships on the PDP.
 */
function specLineOf(p: RelatedProduct, oneVariant = false): string | null {
  const c = PRODUCT_CONTENT[p.handle];
  // No editorial file → the eyebrow already shows the productType; a second
  // identical line under the title would just stutter.
  if (!c) return null;
  const rows = c.specs ?? [];
  const cell = (key: string) =>
    rows.find(([k]) => k.toLowerCase() === key)?.[1];
  const parts: string[] = [];
  const fw = c.firmware?.project;
  if (fw && fw !== '-') parts.push(fw);
  const chipKey = cell('mcu') !== undefined ? 'mcu' : 'radio';
  const baseChip = cell(chipKey);
  if (baseChip) {
    // The base table is one variant's; when variants name different chips
    // (the 20x20 FC runs an RP2354A, the 30x30 an RP2354B) the card names
    // what they share, so the "from" price and the chip always agree.
    const chips = new Set([clause(baseChip)]);
    for (const v of Object.values(c.variants ?? {})) {
      const own = v.specs?.find(([k]) => k.toLowerCase() === chipKey)?.[1];
      if (own) chips.add(clause(own));
    }
    parts.push(chips.size > 1 ? sharedStem([...chips]) || clause(baseChip) : clause(baseChip));
  }
  // The base table describes one variant; with several (3" and 5" frames)
  // its first rows would contradict the "from" price, so name the variants.
  const variantNames = Object.entries(c.variants ?? {}).map(([k, v]) => v.label ?? k);
  // A card for one variant already names it in its title.
  if (parts.length === 0 && variantNames.length > 1) return oneVariant ? null : variantNames.join(', ');
  if (parts.length === 0) {
    for (const [, v] of rows.slice(0, 2)) parts.push(clause(v));
  }
  // One sentence: a later clause that starts with a capitalised word (not an
  // acronym such as "ESP32") reads lower case, "AM32, one per motor".
  const sentence = parts.slice(0, 2).map((part, i) => (i > 0 && /^[A-Z][a-z]/.test(part) ? part[0].toLowerCase() + part.slice(1) : part));
  return sentence.join(', ') || null;
}

/** The common start of several chip names, "RP2354A" + "RP2354B" →
 *  "RP2354". Empty when they share fewer than three characters. */
function sharedStem(names: string[]): string {
  let stem = names[0];
  for (const n of names.slice(1)) {
    let i = 0;
    while (i < stem.length && i < n.length && stem[i] === n[i]) i++;
    stem = stem.slice(0, i);
  }
  stem = stem.replace(/[\s,·-]+$/, '');
  return stem.length >= 3 ? stem : '';
}

/** A card to show: the product, the exact variant when the part's size is
 *  known (the 20x20 ESC on the 20x20 FC page), and how many one quad takes. */
type RelatedPick = {product: RelatedProduct; variant: ProductVariantFragment | null; quantity: number};

/** The hand-off link with its `qty` field set, as the buy box builds it. */
function withQuantity(href: string, qty: number): string {
  if (!href || qty === 1) return href;
  const [path, query = ''] = href.split('?');
  const params = new URLSearchParams(query);
  if (!params.has('sku')) return href;
  params.set('qty', String(qty));
  return `${path}?${params.toString()}`;
}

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

function RelatedCard({
  product,
  variant,
  quantity,
}: {
  product: RelatedProduct;
  /** The exact variant to show and add; null shows the product's range. */
  variant: ProductVariantFragment | null;
  quantity: number;
}) {
  const comingSoon = useComingSoon(product.handle);
  const status = useProductStatus(product.handle);
  const priceUnit = PRODUCT_CONTENT[product.handle]?.priceUnit;
  const image = variant?.image ?? product.featuredImage;
  const min = product.priceRange.minVariantPrice;
  const max = product.priceRange.maxVariantPrice;
  const priced = parseFloat(min.amount) > 0;
  const fromPrice = priced && parseFloat(max.amount) > parseFloat(min.amount);
  const multi = product.variants.nodes.length > 1;
  const specLine = specLineOf(product, Boolean(variant && multi));
  const title =
    variant && multi && variant.title !== 'Default Title'
      ? `${product.title} ${variantDisplayName(product.handle, variant.title)}`
      : product.title;
  const options = variant && multi
    ? new URLSearchParams(variant.selectedOptions.map((o) => [o.name, o.value])).toString()
    : '';

  // Quick-add for a known variant (the part of this build) or a product
  // with exactly ONE variant - any other multi-model line (FC/ESC/RX) sends
  // the buyer to the PDP to pick a mount/model - and never while the
  // product is still gated coming-soon.
  const only = comingSoon
    ? null
    : (variant ?? (product.variants.nodes.length === 1 ? product.variants.nodes[0] : null));
  // Batch 1 stock in the EU is added to the cart, not pre-ordered (ShipChip `useGeoInStock`).
  const inStock = useGeoInStock(only?.campaign, only?.shipPromise);
  const ctaLabel =
    status === 'preorder' && !inStock
      ? (copyText('product-chrome.buy_cta_preorder') ?? 'Pre-order')
      : (copyText('product-chrome.card_add_to_cart') ?? 'Add to cart');

  // Spotlight hover - a gold radial that follows the pointer (CSS vars read
  // by .related-card::after). Mouse-only, mirroring .product-card: touch
  // taps fire pointermove too and would pin a phantom glow (the ::after is
  // also gated behind (hover: hover) in app.css). Keyboard focus keeps the
  // plain border cue.
  const onMove = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== 'mouse') return;
    const r = e.currentTarget.getBoundingClientRect();
    e.currentTarget.style.setProperty('--spot-x', `${e.clientX - r.left}px`);
    e.currentTarget.style.setProperty('--spot-y', `${e.clientY - r.top}px`);
  }, []);

  return (
    <div
      className={`related-card${only ? ' has-quickadd' : ''}`}
      onPointerMove={onMove}
    >
      <Link
        className="related-card-link"
        prefetch="intent"
        viewTransition
        to={`/products/${product.handle}${options ? `?${options}` : ''}`}
      >
        <div className={`related-card-media${image ? '' : ' is-empty'}`}>
          {image ? (
            <SmoothImage
              alt={image.altText || product.title}
              aspectRatio="1/1"
              data={image}
              loading="lazy"
              sizes="(min-width: 45em) 260px, 100vw"
              maxWidth={800}
            />
          ) : (
            <span className="product-card-media-ghost" aria-hidden="true">
              {product.productType || 'OpenDrone'}
            </span>
          )}
        </div>
        <div className="related-card-body">
          <h3 className="related-card-title">{title}</h3>
          {specLine ? <p className="related-card-spec">{specLine}</p> : null}
          {/* Price is gated on coming-soon exactly like ProductItem's
              showPrice - useComingSoon() is fail-closed (defaults locked
              when root data is missing), so a locked shop never leaks a
              number here. */}
          <p className="related-card-price">
            {variant && !comingSoon ? (
              <>
                {quantity > 1 ? <span className="related-card-from">{quantity} ×</span> : null}
                <span>{formatPrice(variant.price.amount, variant.price.currencyCode)}</span>
                <RetailPrice retail={variant.earlyPrice?.retail} />
                {priceUnit && quantity === 1 ? (
                  <span className="related-card-unit">{priceUnit}</span>
                ) : null}
              </>
            ) : priced && !comingSoon ? (
              <>
                {fromPrice ? (
                  <span className="related-card-from">
                    {copyText('product-chrome.card_price_from') ?? 'from'}
                  </span>
                ) : null}
                <span>{formatPrice(min.amount, min.currencyCode)}</span>
                <RetailPrice retail={retailFor(product.variants.nodes, min)} />
                {priceUnit ? (
                  <span className="related-card-unit">{priceUnit}</span>
                ) : null}
              </>
            ) : (
              <span>&nbsp;</span>
            )}
          </p>
        </div>
      </Link>
      {only ? (
        <div className="related-card-quickadd">
          <AddToCartButton
            className="product-card-quickadd-btn"
            compactError
            href={withQuantity(only.cartAddUrl, quantity)}
            product={product.handle}
            placement="related"
            revenue={plausibleRevenue(only.price, quantity)}
            disabled={!only.availableForSale}
          >
            {!only.availableForSale
              ? (copyText('product-chrome.buy_stock_out') ?? 'Sold out')
              : quantity > 1
                ? copyFill('product-chrome.related_add_quantity', '{cta} {quantity}', {cta: ctaLabel, quantity})
                : ctaLabel}
          </AddToCartButton>
        </div>
      ) : null}
    </div>
  );
}

const SKELETON_IDS = ['s1', 's2', 's3', 's4'];

function RelatedSkeleton() {
  return (
    <div className="related-grid" aria-hidden="true">
      {SKELETON_IDS.map((id) => (
        <div key={id} className="related-card related-card-skeleton">
          <div className="related-card-media animate-pulse" />
          <div className="related-card-body">
            <div className="h-3 w-1/2 bg-[var(--color-bg-elevated)] rounded animate-pulse" />
            <div className="h-4 w-3/4 bg-[var(--color-bg-elevated)] rounded animate-pulse" />
            <div className="h-3 w-1/3 bg-[var(--color-bg-elevated)] rounded animate-pulse" />
          </div>
        </div>
      ))}
    </div>
  );
}
