import {Download} from 'lucide-react';
import {ChooseCountryLine} from '~/components/CountryPicker';
import {imageTier} from '~/lib/gallery-tier';
import {BOARD_ART_VERSION} from '~/data/board-art-version';
import {ChatFpvWidget} from '~/components/ChatFpvWidget';
import {ChatFpvInlineLink} from '~/components/ChatFpvEntry';
import {chatFpvWidgetSrc, chatFpvWidgetSrcWithProduct} from '~/lib/support/chatfpv';
import {handoffEnabled} from '~/lib/accounts/handoff';
import {getProductCards} from '~/lib/testing/data.server';
import {matchesSelection} from '~/lib/testing/select';
import {ProductCard} from '~/components/testing/ProductCard';
import {Fragment, Suspense, useEffect, useMemo, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import {useAside} from '~/components/Aside';
import {
  Await,
  Link,
  redirect,
  useLoaderData,
  useNavigate,
  useRouteLoaderData,
  useSearchParams,
  type ShouldRevalidateFunctionArgs,
} from 'react-router';
import type {RootLoader} from '~/root';
import type {Route} from './+types/products.$handle';
import {
  byHandle,
  bySku,
  mapProductOptions,
  resolveVariant,
  setVariantOption,
  selectedOptionsFromRequest,
  formatPrice,
  thirdPartyBrand,
  toCard,
  toProduct,
} from '~/lib/catalog';
import {AddonRow} from '~/components/OfferChoice';
import {BuyStatus} from '~/components/BuyStatus';
import {boardRevision} from '~/lib/board-revision';
import revisionsJson from '../../content/revisions.json';
import {buyState, buyStateWords} from '~/lib/buy-state';
import {BUILD_DISCOUNT_OFF} from '~/lib/build-discount';
import {buyUrl, commerceHandoff} from '~/lib/shop-links';
import {Txt} from '~/components/Txt';
import {ConceptPlate} from '~/components/ConceptPlate';
import {ProductDiscordRow} from '~/components/Discord';
import {ProductPrice} from '~/components/ProductPrice';
import {RetailPrice} from '~/components/EarlyPriceCue';
import {ProductGallery} from '~/components/ProductGallery';
import {ProductSilhouette} from '~/components/ProductSilhouette';
import {ProductForm} from '~/components/ProductForm';
import {RelatedProducts} from '~/components/RelatedProducts';
import {BuildWithThis} from '~/components/BuildWithThis';
import {CartPlacementProvider, notSoldNote} from '~/components/AddToCartButton';
import {parseBuilds} from '~/lib/build-recommendations';
import {batchChoiceOn} from '~/lib/shopify-storefront';
import {boardExpressLines, buildAddonTotal, buildAddonUrl, buildForPart, fullBuildHref, partnerBoard, resolveHeroBuilds, stackOffer, withBuildMotor} from '~/lib/hero-build';
import {ExpressBuy, useExpressRefusal} from '~/components/ExpressBuy';
import buildsJson from '../../content/builds.json';
import {FirmwareSupport} from '~/components/FirmwareSupport';
import {OptionChips} from '~/components/OptionChips';
import {FlatVariantPicker, flatChoices} from '~/components/FlatVariantPicker';
import {VariantLadder} from '~/components/VariantLadder';
import {PlugDiagrams} from '~/components/PlugDiagrams';
import {BoardArt} from '~/components/BoardArt';
import {SchematicViewer} from '~/components/SchematicViewer';
import type {FrameViewerProps} from '~/components/FrameViewer';
import type {EscThermalProps} from '~/components/EscThermal';
import {THERMAL_BOARDS} from '~/data/esc-thermal';
import {ratedAmps, ratedMaxCells, thermalBoard} from '~/lib/esc-thermal-board';
import {SceneErrorBoundary} from '~/components/SceneErrorBoundary';
import {ProvenanceCard} from '~/components/ProvenanceCard';
import {InTheBox} from '~/components/InTheBoxImage';
import {WatchCard} from '~/components/WatchCard';
import {OshwaMark} from '~/components/OshwaMark';
import {ContributorGrid, ContributorGridSkeleton} from '~/components/Contributors';
import {fetchContributors} from '~/lib/github';
import {orderByCredits, snapshotContributors} from '~/lib/contributors-snapshot';
import {CONTRIBUTING_URL} from '~/lib/company';
import {redirectIfHandleIsLocalized} from '~/lib/redirect';
import {variantRedirect} from '~/lib/legacy-urls';
import {copy, copyText, editAttrs} from '~/lib/copy';
import {fillSalesTokens} from '~/lib/sales-model';
import {
  resolveChapters,
  type ChapterEntry,
  type ChapterType,
} from '~/lib/chapters';
import {buildSeoMeta, buildProductJsonLd,
  buildBreadcrumbJsonLd, SITE_ORIGIN} from '~/lib/seo';
import {
  ReviewAggregateLine,
  ReviewItems,
  ReviewPolicy,
  toReviewAggregate,
} from '~/components/ProductReviews';
import {useNoHover, useIsMobile} from '~/lib/use-media-query';
import {GpsrBlock, safetyKind} from '~/components/GpsrBlock';
import {
  PRODUCT_CONTENT,
  WHAT_IS_THIS_ID,
  pageContent,
  specSheet,
  columnSpecs,
  isPlaceholderSpec,
  isConceptFor,
  isInternalSku,
  imagesAreRenders,
  isPurchasableStatus,
  variantDisplayName,
  canonicalOptionValue,
  ACCESSORY_SPECS,
} from '~/lib/product-content';
import {useProductStatus} from '~/lib/coming-soon';
import {StagingBenchText} from '~/lib/flasher/ui/status';
import {flashBoardKey, tierFirmwarePublished} from '~/lib/flasher/published';
import {shipPromiseFor} from '~/lib/preorder';
import {fetchStatusFlagsFast, statusForHandle} from '~/lib/roadmap-data';
import {parseCampaignConfig, priceLadder, promiseBatchMonth, tiersFor} from '~/lib/preorder-campaign';
import {reachableSteps, stepBarView} from '~/lib/preorder-meter';
import {paysEuVat} from '~/lib/visitor-country';
import {offerShippingDetails} from '~/lib/offer-policies';
import {hasPublicRepo, pageDescription} from '~/lib/product-summary';
import {geoOfferAvailability, geoShipText, hasBatchOne, offerAvailability, offerRegionRestriction} from '~/lib/geo-availability';
import {isInternationalQuote, notSoldDirect, shippingQuote} from '~/lib/shipping-rates';
import {registrationNumbers} from '~/lib/registrations';
import preorders from '../../content/preorders.json';
import {trackEvent} from '~/lib/growth/plausible';
import {attributionProps} from '~/lib/growth/attribution';
import {NewsletterSignup} from '~/components/NewsletterSignup';
import {pausedAccessory, pausedNotifyHandle} from '~/lib/product-content';
import {ProductGhostTile} from '~/components/ProductGhostTile';
import {StepBar} from '~/components/PreorderMeter';
import {Availability, preorderWords} from '~/components/Availability';
import {batchPhrase, currentBatch} from '~/lib/availability';
import {useGeoDutiesNote, useGeoInStock} from '~/components/ShipChip';
import {CART_COUNTRY_ACTION} from '~/lib/cart-client';
import type {
  ChapterPin,
  DownloadAsset,
} from '~/lib/product-content';
import {loadReviews, productReviews, summarize} from '~/lib/reviews';
import type {AdminEnv} from '~/lib/preorder-fulfilment';
import '../styles/routes/pdp.css';

/** The new-tab notice for links whose ::after is taken (app.css excludes them
 *  from the generic a[target=_blank]::after notice). */
const NEW_TAB_NOTE = ' (opens in a new tab)';

/** The campaign (content/preorders.json): each SKU's price steps. */
const CAMPAIGN_CONFIG = parseCampaignConfig(preorders);
/** The builds (content/builds.json): the "Build with this" card and the
 *  related parts read them. */
const BUILDS = parseBuilds(buildsJson);

/** Fill `{name}` slots in a copy template. */
function fill(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    name in vars ? String(vars[name]) : match,
  );
}

/** Copy with a readable fallback while a key is missing from the copy file. */
function say(id: string, fallback: string, vars: Record<string, string | number> = {}): string {
  return fill(fillSalesTokens(copyText(id) ?? fallback), vars);
}

/** Largest quantity one add may ask for: the cart action's per-line cap. */
const MAX_LINE_QUANTITY = 50;

export const meta: Route.MetaFunction = ({data, location}) =>
  buildSeoMeta({
    title: data?.product?.seo?.title || data?.product?.title || 'Product',
    description: pageDescription(
      data?.product?.handle,
      data?.product?.seo?.description || data?.product?.description,
    ),
    image: data?.product?.selectedOrFirstAvailableVariant?.image?.url,
    type: 'product',
    // Canonical without the ?Model= query so variant links don't splinter.
    url: `${SITE_ORIGIN}${location.pathname}`,
    // Planned / in-progress products render the concept plate, which is a
    // placeholder, not content worth indexing.
    robots: isConceptFor(data?.product?.handle, data?.roadmapStatus)
      ? 'noindex, follow'
      : undefined,
  });

/**
 * Selecting a SKU only mutates this PDP's option query params (e.g. ?Model=…).
 * Skip the loader on those same-path navigations: re-running it means a
 * catalog round-trip plus a full PDP re-render (3D viewer, chapters) on every
 * click - the source of the variant-switch lag. The
 * variant is resolved client-side from the already-loaded data instead.
 */
export function shouldRevalidate({
  currentUrl,
  nextUrl,
  formAction,
  defaultShouldRevalidate,
}: ShouldRevalidateFunctionArgs) {
  // A destination switch (cart, added-to-cart dialog) changes the market:
  // the page prices and promises again for the new country.
  if (formAction === CART_COUNTRY_ACTION) return defaultShouldRevalidate;
  // An explicit revalidation of the same URL (the header region switch while
  // the shop is closed) reads the loader again for the new market.
  if (currentUrl.href === nextUrl.href) return defaultShouldRevalidate;
  if (currentUrl.pathname === nextUrl.pathname) return false;
  return defaultShouldRevalidate;
}

export async function loader(args: Route.LoaderArgs) {
  // Start fetching non-critical data without blocking time to first byte
  const deferredData = loadDeferredData(args);

  // Await the critical data required to render initial state of the page
  const criticalData = await loadCriticalData(args);

  return {
    ...deferredData,
    ...criticalData,
    // ChatFPV widget iframe address; null unless CHATFPV_WIDGET_ENABLED is "1".
    chatfpvWidget: chatFpvWidgetSrc(args.context.env, 'product', args.params.handle),
    // "1": a `#cfh` ticket from ChatFPV opens the widget on its conversation.
    chatfpvHandoff: handoffEnabled(args.context.env),
    // Featured bench figures for this product, drawn as static SVG cards.
    testingCards: getProductCards(args.params.handle ?? ''),
  };
}

/**
 * Load data necessary for rendering content above the fold. This is the critical data
 * needed to render the page. If it's unavailable, the whole page should 400 or 500 error.
 */
async function loadCriticalData({context, params, request}: Route.LoaderArgs) {
  const {handle} = params;

  if (!handle) {
    throw new Error('Expected product handle to be defined');
  }

  // OpenStack is no longer a product: the stack is bought from the FC/ESC
  // pages via the stack builder. Old links land on the FC.
  if (handle === 'openstack') {
    throw redirect('/products/openfc-lite', 301);
  }

  // The hardware kit (screws, nuts, standoffs) was a Shopify accessory and is
  // sold with the frame; old cart links land on the frame page.
  if (handle === 'hardware-kit') {
    throw redirect('/products/openframe', 301);
  }

  // A link that names a version by its label or another spelling
  // (?Model=5" or the retired ?Model=2207 for the 2306 value) lands on the catalog value instead of
  // silently falling back to the first version.
  const axis = PRODUCT_CONTENT[handle]?.optionAxis;
  if (axis) {
    const url = new URL(request.url);
    // Every spelling of the axis (?model=, repeated ?Model=) must agree on
    // one model; conflicting values are left for the buyer to choose.
    const raw = [...url.searchParams]
      .filter(([key, value]) => value && key.trim().toLowerCase() === axis.toLowerCase())
      .map(([, value]) => value);
    const values = [...new Set(raw.map((v) => canonicalOptionValue(handle, v) ?? v))];
    const canonical = values.length === 1 && raw.some((v) => v !== values[0]) && values[0];
    if (canonical) {
      setVariantOption(url.searchParams, axis, canonical);
      throw redirect(`${url.pathname}?${url.searchParams.toString()}${url.hash}`, 301);
    }
  }

  // Bundle products render from their own product but add the *component*
  // variants to cart. They come out of the same catalog document as the
  // product itself, so resolving them costs nothing extra.
  const bundleHandles =
    PRODUCT_CONTENT[handle]?.bundle?.components.map((c) => c.handle) ?? [];

  // Roadmap status for the concept plate. The 600ms fast fetch races
  // the GitHub topic lookup against the static ROADMAP fallback, so a cold
  // cache or an API failure degrades to the checked-in status, never a 500.
  const statusFlagsPromise = fetchStatusFlagsFast(
    context.env.GITHUB_STATUS_TOKEN,
    undefined,
    context.waitUntil,
  );

  // Published reviews: memory or edge copy, so this rarely waits on Shopify.
  const reviewsPromise = loadReviews(context.env as unknown as Partial<AdminEnv>);
  const catalog = await context.catalog.forBuyer();
  const entry = byHandle(catalog, handle);

  if (!entry) {
    throw new Response(null, {status: 404});
  }

  // An old Shopify link, /products/<handle>?variant=<id>: the id becomes this site's option parameters.
  const url = new URL(request.url);
  const chosen = variantRedirect(url.pathname, url.search, entry.variants);
  if (chosen) throw redirect(`${chosen}${url.hash}`, 301);

  const product = toProduct(
    catalog,
    entry,
    selectedOptionsFromRequest(request),
  );

  // Component products for the bundle lines, from the same catalog: no
  // second round-trip, no second source of prices.
  const bundleProducts = bundleHandles
    .map((h) => byHandle(catalog, h))
    .filter((p): p is NonNullable<typeof p> => Boolean(p))
    .map((p) => toProduct(catalog, p));

  // Shopify's compare-at price per SKU is the retail price a campaign SKU
  // steps up to. The PDP variant shape drops it for campaign SKUs (no
  // struck-through price, EU art. 6a), so the price ladder reads it here.
  const retailBySku: Record<string, number | null> = Object.fromEntries(
    // A USD variant (US buyer) has no EUR retail here: its ladder comes
    // ready-made in `campaign.usLadder`.
    entry.variants.map((v) => [v.sku, v.currency === 'USD' || v.campaign?.internationalPrice ? null : (v.preorder_offer?.compare_price ?? v.compare_price ?? null)]),
  );

  // The builds this product is part of, priced from the same catalog read
  // as the homepage build card.
  const builds = resolveHeroBuilds(BUILDS, catalog, batchChoiceOn(context.env)).filter((build) =>
    build.parts.some((part) => part.handle === handle),
  );

  return {
    product,
    bundleProducts,
    builds,
    retailBySku,
    commerceHandoff: commerceHandoff(catalog),
    // The roadmap status this page's boards carry (beta, alpha, ...): a
    // concept renders the concept plate. Undefined for products off the
    // roadmap (accessories).
    roadmapStatus: statusForHandle(handle, await statusFlagsPromise),
    reviews: productReviews(await reviewsPromise, handle),
  };
}

/**
 * Load data for rendering content below the fold. This data is deferred and will be
 * fetched after the initial page load. If it's unavailable, the page should still 200.
 * Make sure to not throw any errors here, as it will cause the page to 500.
 */
function loadDeferredData({context, params}: Route.LoaderArgs) {
  const {handle} = params;

  if (!handle) {
    return {
      recommendations: Promise.resolve(null),
      contributors: Promise.resolve([]),
    };
  }

  const content = PRODUCT_CONTENT[handle];
  // Optional GITHUB_TOKEN lifts the API ceiling from 60 to 5000 calls an
  // hour; unset, the contributor fetch degrades to its empty state.
  const ghToken = context.env.GITHUB_TOKEN;

  // Contributor grid: every repo in the line (tier repos included) so the
  // section credits people whichever mount they worked on. Same
  // unauthenticated GitHub budget as the commit fetch; edge-cached 1 h in
  // fetchContributors, and the chapter renders its invitation state when
  // the list comes back empty.
  const contributorRepoUrls: string[] = [];
  if (content) {
    if (content.bundle) {
      for (const c of content.bundle.components) {
        const sub = PRODUCT_CONTENT[c.handle];
        if (sub?.repoUrl) contributorRepoUrls.push(sub.repoUrl);
      }
    } else {
      if (content.repoUrl) contributorRepoUrls.push(content.repoUrl);
      for (const v of Object.values(content.variants ?? {})) {
        if (v.repoUrl) contributorRepoUrls.push(v.repoUrl);
      }
    }
  }
  // Oxygen's egress IP is shared, so the unauthenticated GitHub budget is
  // usually spent before a visitor arrives and the fetch 403s. The committed
  // roster (content/contributors.json, weekly sync) is the floor under that:
  // live data still wins, an empty or failed fetch falls back to it instead
  // of leaving the wall with nothing but its invitation tile.
  const recorded = snapshotContributors(handle);
  const contributors = fetchContributors(contributorRepoUrls, 12, ghToken)
    .then((list) => (list.length ? list : recorded))
    .catch(() => recorded);

  // "Goes with it": every other product in the catalog, in catalog order.
  // The page picks the parts that complete this one for the selected
  // variant (`relatedParts`), then accessories, then the rest.
  const recommendations = context.catalog
    .forBuyer()
    .then((catalog) =>
      catalog.products
        .filter((p) => p.handle !== handle)
        .map((p) => toCard(catalog, p)),
    )
    .catch(() => null);

  return {recommendations, contributors};
}

/** The selected design's files, under the open-source cards. When the
 *  in-stock and pre-order batches are different revisions, each file names
 *  its revision. */
function DownloadLinks({downloads}: {downloads: DownloadAsset[]}) {
  if (downloads.length === 0) return null;
  const revisions = new Set(downloads.map((d) => d.revision).filter(Boolean));
  return (
    <ul className="download-links">
      {downloads.map((d) => (
        <li key={d.href}>
          <a href={d.href} target="_blank" rel="noopener noreferrer">
            <Download size={16} aria-hidden="true" />
            {copyText(`product-chrome.download_${d.kind}`) ?? d.label}
            {revisions.size > 1 && d.revision ? <span className="download-rev">{d.revision}</span> : null}
            {d.size ? <span className="download-size">{d.size}</span> : null}
          </a>
        </li>
      ))}
    </ul>
  );
}

/**
 * The chapters with the buying facts first: after the beginner chapter,
 * Specs and In the box come before the open-source cards, the teardown and
 * the rest. Numbers follow the new order.
 */
function buyingOrder<T extends {type: string; number: string}>(chapters: T[]): T[] {
  const facts = (c: T) => c.type === 'specs' || c.type === 'inTheBox';
  const intro = chapters.filter((c) => c.type === 'whatIsThis');
  const ordered = [
    ...intro,
    ...chapters.filter(facts),
    ...chapters.filter((c) => !facts(c) && c.type !== 'whatIsThis'),
  ];
  return ordered.map((c, i) => ({...c, number: String(i + 1).padStart(2, '0')}));
}

/** DOM ids of the spec and box chapters. */
const SPECS_ID = 'specs';
const IN_THE_BOX_ID = 'in-the-box';

/**
 * Client-only loader for the exploded 3D frame viewer. The viewer pulls in
 * three.js + @react-three/fiber, so - like the homepage's HeroScene - we
 * code-split it and import it in the browser only, keeping the r3f runtime
 * out of the server render and the PDP's initial chunk.
 */
function ClientFrameViewer(props: FrameViewerProps) {
  const [Viewer, setViewer] = useState<React.ComponentType<FrameViewerProps> | null>(
    null,
  );
  // The drawing sits far down the page: fetch three.js and the models only
  // once its slot comes within 300 px of the viewport (on a phone
  // they were half the page's bytes, loaded for buyers who never scroll).
  const probe = useRef<HTMLSpanElement>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    const slot = probe.current?.parentElement;
    if (!slot || typeof IntersectionObserver === 'undefined') {
      setNear(true);
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setNear(true);
          io.disconnect();
        }
      },
      {rootMargin: '300px 0px'},
    );
    io.observe(slot);
    return () => io.disconnect();
  }, []);
  useEffect(() => {
    if (!near) return;
    let alive = true;
    void import('~/components/FrameViewer').then((m) => {
      if (alive) setViewer(() => m.FrameViewer);
    });
    return () => {
      alive = false;
    };
  }, [near]);
  if (!Viewer) return <span ref={probe} hidden />;
  return <Viewer {...props} />;
}

/**
 * Client-only loader for the OpenESC thermal section (its tables, chart and
 * controls). Until the section comes within 600 px of the viewport the page
 * carries only this placeholder: the board art at its final size, so nothing
 * moves when the section arrives. three.js loads later still, from inside
 * the section (components/EscThermal.tsx).
 */
function ClientEscThermal(props: EscThermalProps) {
  const [Section, setSection] = useState<React.ComponentType<EscThermalProps> | null>(null);
  const [failed, setFailed] = useState(false);
  const probe = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    const slot = probe.current;
    if (!slot || typeof IntersectionObserver === 'undefined') {
      setNear(true);
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setNear(true);
          io.disconnect();
        }
      },
      {rootMargin: '600px 0px'},
    );
    io.observe(slot);
    return () => io.disconnect();
  }, []);
  useEffect(() => {
    if (!near) return;
    let alive = true;
    import('~/components/EscThermal')
      .then((m) => {
        if (alive) setSection(() => m.EscThermal);
      })
      .catch((error: unknown) => {
        console.warn('[EscThermal] section failed to load', error);
        if (alive) setFailed(true);
      });
    return () => {
      alive = false;
    };
  }, [near]);
  if (Section) return <Section {...props} />;
  return (
    <div ref={probe} className={`esc-thermal${failed ? ' esc-thermal--failed' : ' esc-thermal--pending'}`} aria-busy={!failed}>
      <div className="esc-thermal-view">
        <div className="esc-thermal-stage">
          <div className="esc-thermal-flat">
            <img src={props.images.front} alt="" width={1024} height={1024} loading="lazy" decoding="async" />
          </div>
        </div>
      </div>
      <div className="esc-thermal-panel">
        {failed ? <p className="esc-thermal-note">The estimate could not load. Reload the page to try again.</p> : null}
      </div>
    </div>
  );
}

/** Placeholder media slot. Renders a soft card with a geometric icon
 *  picked from `kind` until real images are wired in. */
function ChapterMediaPlaceholder({kind}: {kind: string}) {
  return (
    <div className="chapter-media-frame" aria-hidden="true">
      <svg
        viewBox="0 0 120 120"
        className="chapter-media-glyph"
        xmlns="http://www.w3.org/2000/svg"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {kind === '01' ? (
          <>
            <rect x="22" y="22" width="76" height="76" rx="6" />
            <circle cx="36" cy="36" r="3" />
            <circle cx="84" cy="36" r="3" />
            <circle cx="36" cy="84" r="3" />
            <circle cx="84" cy="84" r="3" />
            <path d="M44 60h32M60 44v32" />
          </>
        ) : kind === '02' ? (
          <>
            <path d="M30 32h60v56H30z" />
            <path d="M30 32l30 18 30-18" />
            <path d="M60 50v38" />
          </>
        ) : kind === '03' ? (
          <>
            <path d="M24 38l36-14 36 14v44L60 96 24 82z" />
            <path d="M24 38l36 14 36-14" />
            <path d="M60 52v44" />
          </>
        ) : kind === '04' ? (
          <>
            <circle cx="60" cy="60" r="34" />
            <path d="M50 50h20M50 70h20M55 50v20M65 50v20" />
          </>
        ) : kind === '05' ? (
          <>
            <rect x="26" y="26" width="68" height="68" rx="4" />
            <path d="M26 46h68M26 66h68M26 86h68" />
            <path d="M46 26v68M66 26v68" />
          </>
        ) : (
          <>
            <path d="M30 32h60v56H30z" />
            <path d="M40 56l12 12 28-28" />
          </>
        )}
      </svg>
    </div>
  );
}

function Chapter({
  number,
  title,
  titleId,
  children,
  media,
  backdrop,
  wideMedia,
  noMedia,
  centered,
  textReveal,
  id,
  wide,
  repoScope,
}: {
  number: string;
  label: string;
  /** Optional anchor id so in-page links (buy-area stars) can target it. */
  id?: string;
  /** Full-width slot rendered below the body + media columns (the teardown's
   *  schematic viewer). Plain flow on mobile, spans both tracks on desktop. */
  wide?: React.ReactNode;
  /** When set, the chapter draws the repo-scope outline around everything it
   *  contains - the visual claim (together with the lead line from the
   *  GitHub-repo card above) that the whole chapter is the contents of the
   *  product's repo. */
  repoScope?: boolean;
  /**
   * The designed title, as a copy id. Rendered straight into the `<h2>` so the
   * heading carries its own studio annotation and its inline `*emphasis*`
   * without an extra wrapper element. `title` (the per-product override from
   * `content/chapters.json`) wins when set.
   */
  titleId?: string;
  title?: React.ReactNode;
  children: React.ReactNode;
  /** When defined, gate the body text's slide-in on this flag (false = held off
   *  to the left, hidden). Used by the teardown so the copy slides in only after
   *  the board layers have flown in. Undefined = no gating (normal reveal). */
  textReveal?: boolean;
  /** Optional live media node - when omitted, the chapter renders the
   *  geometric placeholder glyph for this chapter number. */
  media?: React.ReactNode;
  /** Optional full-bleed, non-interactive layer rendered behind the chapter
   *  content (the exploded frame viewer). When set, the right-hand media
   *  slot is dropped and the text sits on top of this layer. */
  backdrop?: React.ReactNode;
  /** Let the media span the full chapter width below the copy - used for the
   *  wide schematic viewer. */
  wideMedia?: boolean;
  /** Leave the media slot empty for chapters whose content (e.g. the spec
   *  table) needs no image. The grid tracks stay put, so the body column
   *  keeps the same width and left edge as every other chapter. */
  noMedia?: boolean;
  /** The body spans the chapter as one block (the Specs chapter's table),
   *  on the same left edge as the other chapters. */
  centered?: boolean;
}) {
  return (
    <section
      id={id}
      className="chapter"
      data-chapter={number}
      data-centered={centered ? '' : undefined}
      data-backdrop={backdrop ? '' : undefined}
      data-wide-media={wideMedia ? '' : undefined}
      data-no-media={noMedia ? '' : undefined}
      data-repo-scope={repoScope ? '' : undefined}
      data-text-pending={textReveal === false ? '' : undefined}
    >
      {backdrop ? <div className="chapter-backdrop">{backdrop}</div> : null}
      {repoScope ? (
        <Txt
          id="product-chrome.teardown_scope_tag"
          as="span"
          className="chapter-scope-tag"
          aria-hidden="true"
        />
      ) : null}
      <div className="chapter-body-col">
        {title ? (
          <h2 className="chapter-title">{title}</h2>
        ) : titleId ? (
          <Txt id={titleId} as="h2" className="chapter-title" />
        ) : null}
        {children}
      </div>
      {backdrop || noMedia ? null : (
        <div className="chapter-media">
          {media ? (
            <div className="chapter-media-frame chapter-media-frame--live">
              {media}
            </div>
          ) : (
            <ChapterMediaPlaceholder kind={number} />
          )}
        </div>
      )}
      {wide ? <div className="chapter-wide">{wide}</div> : null}
    </section>
  );
}

/** Keep every chapter readable before hydration and after a failed script load. */
function useChapterReveal(key: string) {
  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined' || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const chapters = document.querySelectorAll('.chapter');
    const io = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        entry.target.classList.add('is-entering');
        io.unobserve(entry.target);
      }
    });
    for (const el of chapters) {
      if (el.getBoundingClientRect().top >= window.innerHeight) io.observe(el);
    }
    return () => {
      io.disconnect();
      chapters.forEach((el) => el.classList.remove('is-entering'));
    };
  }, [key]);
}

export default function Product() {
  const {product, roadmapStatus, chatfpvWidget, chatfpvHandoff} = useLoaderData<typeof loader>();
  // Nothing about a planned or in-progress product is settled, so it gets
  // the concept plate instead of a product page (docs/product-status.md),
  // unless its content file says it sells (pre-order frame).
  if (roadmapStatus && isConceptFor(product.handle, roadmapStatus)) {
    return (
      <>
        <ConceptPlate title={product.title} status={roadmapStatus} />
        <ChatFpvWidget src={chatfpvWidget} handoff={chatfpvHandoff} />
      </>
    );
  }
  return <ProductPage />;
}

/** Document-space layout box via the offsetParent chain: unaffected by CSS
 *  transforms, unlike getBoundingClientRect. */
function layoutBox(el: HTMLElement) {
  let top = 0;
  let left = 0;
  for (let n: HTMLElement | null = el; n; n = n.offsetParent as HTMLElement | null) {
    top += n.offsetTop;
    left += n.offsetLeft;
  }
  return {top, left, width: el.offsetWidth, height: el.offsetHeight};
}

function ProductPage() {
  const specsRef = useRef<HTMLDivElement>(null);
  const {
    product,
    bundleProducts,
    builds: recipes,
    retailBySku,
    recommendations,
    contributors,
    commerceHandoff,
    chatfpvWidget,
    chatfpvHandoff,
    testingCards,
    reviews,
  } = useLoaderData<typeof loader>();
  useChapterReveal(product.handle);

  // Lead line: ties the GitHub-repo study card to the repo-scope outline in
  // the chapter below it (maintainer, 2026-08-12). Measured rather than pure CSS
  // because the card's column shifts with which cards a product shows, and
  // the card clips its own pseudo-elements (overflow: hidden). Written as
  // CSS vars on the scope chapter; the ::before there draws the line.
  // Re-measured on resize and once the scope scrolls into view (the reveal
  // translate shifts boxes ~16px until chapters settle).
  useEffect(() => {
    const measure = () => {
      const scope = document.querySelector<HTMLElement>(
        '.chapter[data-repo-scope]',
      );
      const card = document.querySelector<HTMLElement>(
        '.open-source-card--github',
      );
      if (!scope) return;
      // Layout boxes, not getBoundingClientRect: the chapter reveal
      // translates both the card's chapter and the scope, and a rect read
      // mid-transition left the line short or long depending on when the
      // measure ran. offsetTop/offsetLeft ignore transforms entirely, so
      // the timing of the reveal no longer matters.
      const s = layoutBox(scope);
      const c = card ? layoutBox(card) : null;
      const x = c ? c.left + c.width / 2 - s.left : -1;
      const h = c ? s.top - (c.top + c.height) : 0;
      if (c && h > 8 && h < 400 && x > 0 && x < s.width) {
        scope.style.setProperty('--repo-lead-x', `${Math.round(x)}px`);
        scope.style.setProperty('--repo-lead-h', `${Math.round(h)}px`);
        // The "Open source at OpenDrone" link sits in the line's path: break
        // the line around the link text instead of striking through it.
        const link = document.querySelector<HTMLElement>('.open-source-story-link a');
        const l = link ? layoutBox(link) : null;
        const lineX = s.left + x;
        const lineTop = c.top + c.height;
        if (l && lineX >= l.left - 12 && lineX <= l.left + l.width + 12) {
          const pad = 12;
          scope.style.setProperty('--repo-gap-a', `${Math.max(0, Math.round(l.top - lineTop - pad))}px`);
          scope.style.setProperty('--repo-gap-b', `${Math.round(l.top + l.height - lineTop + pad)}px`);
        } else {
          scope.style.removeProperty('--repo-gap-a');
          scope.style.removeProperty('--repo-gap-b');
        }
      } else {
        scope.style.removeProperty('--repo-lead-x');
        scope.style.removeProperty('--repo-lead-h');
        scope.style.removeProperty('--repo-gap-a');
        scope.style.removeProperty('--repo-gap-b');
      }
    };
    const t = setTimeout(measure, 900);
    const scope = document.querySelector('.chapter[data-repo-scope]');
    const timers: ReturnType<typeof setTimeout>[] = [];
    let io: IntersectionObserver | undefined;
    if (scope && typeof IntersectionObserver !== 'undefined') {
      io = new IntersectionObserver(([e]) => {
        // Twice: once as the reveal transform is ending and once well after,
        // because a rect measured mid-translate leaves the line short or
        // long (transforms move rects without resizing anything, so the
        // ResizeObserver below cannot see them).
        if (e.isIntersecting) {
          timers.push(setTimeout(measure, 700), setTimeout(measure, 1500));
        }
      });
      io.observe(scope);
    }
    // One-shot timers miss late layout: images decoding, fonts swapping,
    // fetched sections filling in. All of those change an element's height
    // somewhere above the scope, which shifts the card/scope distance, so a
    // body-size observer catches them; the card observer catches the card
    // itself rewrapping.
    let ro: ResizeObserver | undefined;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => measure());
      ro.observe(document.body);
      const card = document.querySelector('.open-source-card--github');
      if (card) ro.observe(card);
    }
    window.addEventListener('resize', measure);
    return () => {
      clearTimeout(t);
      timers.forEach(clearTimeout);
      io?.disconnect();
      ro?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [product.handle]);

  // Funnel step 1: one `PDP View` per product per navigation, carrying the
  // product handle + first-touch channel props that aggregate pageviews
  // lack (Plausible pageviews cannot join page path to a custom source
  // prop, so the per-channel funnel needs its own event). Ref guard on
  // the handle: StrictMode's double effect run and unrelated re-renders
  // cannot double-fire; navigating away and back is a fresh view again
  // because the ref updates with the handle.
  const pdpViewTracked = useRef<string | null>(null);
  useEffect(() => {
    if (pdpViewTracked.current === product.handle) return;
    pdpViewTracked.current = product.handle;
    trackEvent('PDP View', {
      props: {product: product.handle, ...attributionProps()},
    });
  }, [product.handle]);

  // Resolve the selected variant client-side from the URL options. Paired with
  // `shouldRevalidate` (above), switching SKUs is instant: no loader
  // round-trip, no full-page revalidation. The candidate list already carries
  // every tier's price/stock for a line product, so we match the URL against it
  // and fall back to the server's default variant when no options are set.
  const [searchParams] = useSearchParams();
  const searchKey = searchParams.toString();
  const {variant: pickedVariant, alternatives, preview} = useMemo(() => {
    const params = new URLSearchParams(searchKey);
    const wanted = [...params].map(([name, value]) => ({name, value}));
    // A flattened picker (two option axes as one row of cards) opens on its
    // first card, whichever variant the catalog lists first.
    const flat = pageContent(product.handle);
    if (flat.flatPicker && flat.optionAxis && flat.secondAxis) {
      const optionNames = [flat.optionAxis, flat.secondAxis].map((n) => n.trim().toLowerCase());
      if (!wanted.some((o) => o.value && optionNames.includes(o.name.trim().toLowerCase()))) {
        const first = flatChoices(flat, product.variants.nodes)[0]?.variant;
        if (first) return {variant: first};
      }
    }
    return resolveVariant(product.variants.nodes, wanted);
  }, [searchKey, product]);
  // A board with both offers is sold from stock: the buyer is not asked to
  // choose, Buy now wins while it is available. Pre-order is the lane only
  // when nothing is in stock (`soloPreorder`).
  const offerChoice = pickedVariant?.preorderOffer ? {buyNow: pickedVariant, preorder: pickedVariant.preorderOffer} : null;
  const selectedVariant = pickedVariant;
  const builds = useMemo(() => withBuildMotor(recipes, pickedVariant?.sku), [recipes, pickedVariant?.sku]);
  // The Buy now lane sells this board. The stack (this board and its
  // partner of the same size) is an optional add-on, unticked by default,
  // offered only while both are in stock for this buyer. Either way it is
  // an express checkout, never the cart.
  const stack = useMemo(() => {
    if (!offerChoice?.buyNow || !pickedVariant?.sku) return null;
    const build = builds.find((b) => b.parts.some((part) => part.sku === pickedVariant.sku && (part.role === 'flight-controller' || part.role === 'esc')));
    return build ? stackOffer(build) : null;
  }, [offerChoice?.buyNow, pickedVariant?.sku, builds]);
  const [withStack, setWithStack] = useState(false);
  // The build this part belongs to (the home block's), for the partner
  // board's tick row and the "See the full build" link.
  const build = useMemo(() => buildForPart(BUILDS, builds, pickedVariant?.sku, product.handle), [builds, pickedVariant?.sku, product.handle]);
  // A new size starts on this part alone.
  useEffect(() => {
    setWithStack(false);
  }, [pickedVariant?.id]);
  // The stack is bought only from Buy now, with the box ticked.
  const stackOn = Boolean(withStack && stack && offerChoice);
  const expressRefusal = useExpressRefusal();
  // Buy now or pre-order on (BATCH_CHOICE): one page for every region.
  const choiceOn = Boolean(useRouteLoaderData<RootLoader>('root')?.batchChoice);

  // Coming-soon state: no prices, no add-to-cart - the buy module becomes a
  // notify-at-launch signup. Root data feeds the Turnstile key.
  const rootData = useRouteLoaderData<RootLoader>('root');
  // Lifecycle status drives the buy module: 'idea' and 'development' are
  // both not-purchasable (`soon`), but render different plates; 'preorder'
  // buys like 'live' with the ship promise on the stock line.
  const status = useProductStatus(product.handle);
  const soon = !isPurchasableStatus(status);
  const preorder = status === 'preorder';

  // Get the product options array
  const productOptions = useMemo(
    () =>
      mapProductOptions({
        ...product,
        selectedOrFirstAvailableVariant: selectedVariant,
      }),
    [product, selectedVariant],
  );

  const {title} = product;

  const content = pageContent(product.handle);
  // Star aggregate from the product's published reviews (Shopify's standard
  // rating when Judge.me fills it). Null without reviews, so a product
  // without any shows no trace of the feature.
  const reviewAggregate = toReviewAggregate(product.rating) ?? summarize(reviews);

  // Comparison-ladder state for product lines (OpenRX/OpenESC). The
  // editorial `variants` map is the tier source of truth; the active tier
  // drives the spec/in-the-box preview and, once Shopify carries the
  // matching option, the buy module follows via the selected variant.
  const variantKeys = content.variants ? Object.keys(content.variants) : [];
  const hasLadder = Boolean(content.optionAxis && variantKeys.length > 0);

  // Compact buy bar (main's): once the top fold's buy module has scrolled
  // under the header, a copy of the variant chips, price and Pre-order pins
  // to the top (a bottom bar under 960px), so a buyer can switch variants
  // from anywhere on the page. Driven by a zero-height sentinel below the
  // in-hero buy module; it steps aside while the footer is on screen.
  // A state ref: the hero can mount after this effect's first run (the
  // phone layout re-renders), and the observer must follow the element.
  const [railSentinel, setRailSentinel] = useState<HTMLDivElement | null>(null);
  const [railPinned, setRailPinned] = useState(false);
  const [footerInView, setFooterInView] = useState(false);
  const [railBox, setRailBox] = useState<{right: number} | null>(null);
  const [railMobile, setRailMobile] = useState(false);
  const {type: asideType} = useAside();
  useEffect(() => {
    if (!hasLadder) return;
    const sentinel = railSentinel;
    const section = sentinel?.closest('.product-hero');
    if (!sentinel || !section) return;
    const HEADER = 56; // --header-height
    const measure = () => {
      // Line the pinned bar's right edge up with the header pill's.
      const headerEl = document.querySelector('.site-header-main');
      const refRight = (headerEl ?? section).getBoundingClientRect().right;
      setRailBox({right: Math.round(document.documentElement.clientWidth - refRight)});
      setRailMobile(!window.matchMedia('(min-width: 960px)').matches);
    };
    measure();
    const io = new IntersectionObserver(
      ([entry]) => setRailPinned(!entry.isIntersecting && entry.boundingClientRect.top < HEADER),
      // Everything below the header line counts as in view, so a jump past
      // the buy module (a phone fling, an anchor link) still flips the state.
      {rootMargin: `-${HEADER}px 0px 100000px 0px`, threshold: 0},
    );
    io.observe(sentinel);
    const footer = document.querySelector('footer');
    const footerIo = footer
      ? new IntersectionObserver(([entry]) => setFooterInView(entry.isIntersecting), {threshold: 0})
      : null;
    if (footer) footerIo?.observe(footer);
    window.addEventListener('resize', measure);
    return () => {
      io.disconnect();
      footerIo?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [railSentinel, hasLadder]);
  const matchKey = (val?: string) =>
    val
      ? variantKeys.find(
          (k) => k.trim().toLowerCase() === val.trim().toLowerCase(),
        )
      : undefined;
  // A retired combination (alternatives) keeps the requested model's specs
  // on screen; only editorial keys match, so a typo shows the default.
  const requested = (name?: string) => {
    if (!alternatives || !name) return undefined;
    const axisName = name.trim().toLowerCase();
    return [...new URLSearchParams(searchKey)].find(([k, v]) => v && k.trim().toLowerCase() === axisName)?.[1];
  };
  const catalogAxisValue = content.optionAxis
    ? selectedVariant?.selectedOptions?.find(
        (o) =>
          o.name.trim().toLowerCase() ===
          content.optionAxis!.trim().toLowerCase(),
      )?.value ?? preview ?? requested(content.optionAxis)
    : undefined;
  const [activeTier, setActiveTier] = useState(
    matchKey(catalogAxisValue) ?? variantKeys[0] ?? '',
  );
  // Re-sync if the catalog resolves a different variant (deep-link with
  // ?Model=Mono, or the optimistic variant settling on another tier).
  useEffect(() => {
    const k = matchKey(catalogAxisValue);
    if (k && k !== activeTier) setActiveTier(k);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [catalogAxisValue]);
  const activeVariant = content.variants?.[activeTier];
  // A version not in production (OpenRX Lite, Gemini) or a resold part no
  // longer sold (a Gemfan prop set): readable, not for sale.
  const retired = pausedAccessory(product.handle);
  const pausedTier = Boolean(activeVariant?.paused) || retired !== null;
  // ChatFPV's widget context: the product title plus the selected variant
  // (e.g. "OpenESC 30x30"), so an answer about specs matches the size the
  // visitor is actually looking at instead of the bare handle. Computed
  // client-side because the selected variant itself is (see
  // `shouldRevalidate` above); overrides `product` on the loader's src,
  // which is null while the widget flag is off.
  const chatfpvProduct = catalogAxisValue ? `${product.title} ${variantDisplayName(product.handle, catalogAxisValue)}`.trim() : product.title;
  const chatfpvWidgetSrcVariant = useMemo(() => chatFpvWidgetSrcWithProduct(chatfpvWidget, chatfpvProduct), [chatfpvWidget, chatfpvProduct]);
  // The SKU a buyer may see: none when the variant's SKU names a spec that
  // is not final. It stays the internal ID everywhere else.
  const shownSku = isInternalSku(product.handle, catalogAxisValue)
    ? null
    : (selectedVariant?.sku ?? null);

  // Gallery: dedupe by URL and, on tiered products, hide images whose
  // filename OR alt text names a DIFFERENT tier (openesc-20x20-back.png, or
  // alt "OpenRX Mono, top", has no business in another tier's deck).
  // Normalizes '20×20' → '20x20' for the match; images naming no tier
  // (lifestyle shots) always stay, and the selected variant's own featured
  // image always stays. Shopify links at most ONE image per variant, so
  // tagging the rest is a data job: name the file or set the alt text with
  // the tier key on the product in Shopify.
  const galleryImages = useMemo(() => {
    const nodes = product.images?.nodes?.length
      ? product.images.nodes
      : selectedVariant?.image
        ? [selectedVariant.image]
        : [];
    const seen = new Set<string>();
    const deduped = nodes.filter((img) => {
      const key = img.url.split('?')[0];
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    // The catalog lists a product's first images only; a variant whose own
    // image falls outside them still shows it.
    const own = selectedVariant?.image;
    if (own && !seen.has(own.url.split('?')[0])) deduped.push(own);
    const tierKeys = content.variants ? Object.keys(content.variants) : [];
    if (tierKeys.length < 2) return deduped;
    // Tier names are the variant keys plus their aliases ("5", "5in"); see
    // imageTier for the matching rules (whole-token match for short names).
    const tiers = Object.fromEntries(
      Object.entries(content.variants ?? {}).map(([k, v]) => [k, v.aliases ?? []]),
    );
    const featuredUrl = selectedVariant?.image?.url.split('?')[0] ?? null;
    return deduped.filter((img) => {
      if (featuredUrl && img.url.split('?')[0] === featuredUrl) return true;
      const tier = imageTier(img.url, img.altText, tiers);
      return !tier || tier === activeTier;
    });
  }, [product.images, selectedVariant?.image, content.variants, activeTier]);
  // The selected variant's own image, matched by URL: the catalog numbers
  // product images by position, so a variant image carries a different id
  // than the same image in the product list.
  const activeImageId = useMemo(() => {
    const url = selectedVariant?.image?.url.split('?')[0];
    return url
      ? (galleryImages.find((img) => img.url.split('?')[0] === url)?.id ?? null)
      : null;
  }, [galleryImages, selectedVariant?.image]);

  // GitHub links (repo card / issues / latest commit) follow the selected tier:
  // split-repo lines (OpenFC-Lite ↔ OpenFC-Lite-Mini, OpenESC-20x20 ↔
  // OpenESC-30x30) point at the tier's repo, others at the product default.
  const activeRepoUrl = activeVariant?.repoUrl ?? content.repoUrl;
  // Open hardware whose design files are public. A product whose repo is
  // still private (the frames) carries an empty repoUrl: no Open Source
  // chip, no repo or licence cards and no contributor wall, because every
  // one of those would point a buyer at a 404.
  const hasPublicSource = hasPublicRepo(product.handle);
  // OSHWA certification follows the selected tier - each certified board has its
  // own UID, so the chip links to the directory page for the active variant.
  const activeOshwaUid = activeVariant?.oshwaUid ?? content.oshwaUid;
  // The spec-sheet line under the name follows the selected version.
  // A second option axis (OpenMotor's Cells) narrows the tier further: its
  // selected value's rows and subtitle win over the tier's.
  const secondName = content.secondAxis?.trim().toLowerCase();
  const secondValue = secondName
    ? (selectedVariant?.selectedOptions?.find((o) => o.name.trim().toLowerCase() === secondName)?.value ??
      requested(content.secondAxis))
    : undefined;
  const secondKey = secondValue
    ? Object.values(content.variants ?? {})
        .flatMap((v) => Object.keys(v.bySecond ?? {}))
        .find((k) => k.trim().toLowerCase() === secondValue.trim().toLowerCase())
    : undefined;
  const activeSecond = secondKey ? activeVariant?.bySecond?.[secondKey] : undefined;
  const subtitle = activeSecond?.subtitle ?? activeVariant?.subtitle ?? content.subtitle ?? null;
  const sheet = specSheet(content, secondKey);
  const secondOption = secondName
    ? productOptions.find((o) => o.name.trim().toLowerCase() === secondName)
    : undefined;
  // Under each second-axis pill: what that value changes for the selected
  // tier, its KV ("est." while the value is a placeholder).
  const secondHints =
    content.secondAxis && activeVariant?.bySecond
      ? {
          [content.secondAxis]: Object.fromEntries(
            Object.keys(activeVariant.bySecond).flatMap((k) => {
              const kv = columnSpecs(content, activeTier, k).find(([name]) => name === 'KV')?.[1];
              return kv
                ? [[k, `${kv} KV${isPlaceholderSpec(content, activeTier, 'KV', k) ? ' est.' : ''}`]]
                : [];
            }),
          ),
        }
      : undefined;
  const mergedBox = [...content.inTheBox, ...(activeVariant?.inTheBox ?? [])];
  // The tier's own box render wins over the product's.
  const boxImage = activeVariant?.inTheBoxImage ?? content.inTheBoxImage;
  // Plug drawings: the tier's own list wins over the product's.
  const activePlugs = activeVariant?.plugs ?? content.plugs ?? [];
  const plugsEditBase = activeVariant?.plugs ? `variants.${activeTier}.plugs` : 'plugs';
  // Printed circuit boards: the provenance card (designed in Leuven,
  // assembled in Shenzhen) describes these and nothing else.
  const isBoard =
    Boolean(content.teardown?.boardArt) ||
    Object.values(content.variants ?? {}).some((v) => Boolean(v.boardArt));

  // Studio click-to-edit for per-product strings. Copy files get their
  // `data-edit` tag from `<Txt>`/`editAttrs`, but everything rendered out of
  // `content/products/<handle>.json` was untagged, so clicking it in the
  // studio preview did nothing. The id's page segment is the handle; the
  // studio matches it to `products/<handle>` by suffix, and the rest is the
  // leaf path inside that file.
  const prodEdit = (path: string) => editAttrs(`${product.handle}.${path}`);
  // Accessory rows come from content/accessories.json, not a product file
  // the studio can write, so only editorial files get spec edit tags.
  const specsEditable = Boolean(PRODUCT_CONTENT[product.handle]);

  // Bundle (OpenStack): resolve each component's variant for the active size,
  // so add-to-cart drops the real FC + ESC lines and the buy module shows the
  // combined price. The size axis is matched by name ("Model") + the active
  // tier key; a component with no matching variant falls back to its first.
  const bundleComponents = content.bundle?.components ?? [];
  const bundleVariants = bundleComponents.map((c) => {
    const bp = bundleProducts?.find((p) => p?.handle === c.handle);
    const nodes = bp?.variants.nodes ?? [];
    const match = nodes.find((n) =>
      n.selectedOptions?.some(
        (o) =>
          o.name.trim().toLowerCase() === 'model' &&
          o.value.trim().toLowerCase() === activeTier.trim().toLowerCase(),
      ),
    );
    return match ?? nodes[0] ?? null;
  });
  const bundleReady =
    Boolean(content.bundle) && bundleVariants.every((v) => v != null);
  // One multi-line hand-off link for the whole bundle: the shop puts both
  // component SKUs in the cart in a single GET.
  const bundleBuyUrl = bundleReady
    ? buyUrl(
        commerceHandoff,
        bundleVariants.map((v) => ({sku: v!.sku ?? '', quantity: 1})),
      )
    : undefined;
  const bundleAvailable =
    bundleReady && bundleVariants.every((v) => v!.availableForSale);
  const bundlePrice = bundleReady
    ? {
        amount: bundleVariants
          .reduce((s, v) => s + parseFloat(v!.price.amount), 0)
          .toFixed(2),
        currencyCode: bundleVariants[0]!.price.currencyCode,
      }
    : undefined;

  // The teardown board art follows the selected tier: a variant's own
  // `boardArt` wins, otherwise the shared `teardown.boardArt` (the default
  // board) is shown. Lines without per-tier art just keep the default.
  const activeBoardArt = activeVariant?.boardArt ?? content.teardown?.boardArt;
  // The thermal estimate follows the selected Model: OpenESC boards with a
  // table synced from OpenDrone-Tools (scripts/sync-esc-thermal.mjs).
  const thermalName = product.handle === 'openesc' ? thermalBoard(activeTier) : null;
  const thermal = thermalName && THERMAL_BOARDS.includes(thermalName) && activeBoardArt?.src
    ? (() => {
        const art = activeBoardArt.src.replace(/\/[^/]*$/, '');
        const v = BOARD_ART_VERSION ? `?v=${BOARD_ART_VERSION}` : '';
        const spec = (k: string) => columnSpecs(content, activeTier).find(([name]) => name === k)?.[1];
        return {
          board: thermalName,
          name: `${product.title} ${variantDisplayName(product.handle, activeTier)}`.trim(),
          maxCells: ratedMaxCells(spec('Input')),
          ratedAmps: ratedAmps(spec('Continuous')),
          images: {front: `${art}/front-w1024.webp${v}`, back: `${art}/back-w1024.webp${v}`},
        };
      })()
    : null;
  const silhouetteImage = selectedVariant?.image?.url ?? galleryImages[0]?.url;
  // The teardown pin list follows the tier the same way the board art does:
  // each board in a line has its own refdes layout, so a tier's own `pins`
  // win over the shared `teardown.pins` default. Keeps the hover-highlight
  // refdes matched to the board currently shown.
  // Memoised so its reference is stable per tier - the deferred-swap effect below
  // keys on it and calls setState, so a fresh `?? []` array every render would
  // loop it.
  const activePins = useMemo(
    () => activeVariant?.pins ?? content.teardown?.pins ?? [],
    [activeVariant, content.teardown],
  );
  // Group the teardown pins by board side - Top (front) first, then Bottom
  // (back) - reading each refdes's side from the board's components.json. Done
  // at runtime so it stays accurate per tier with no manual side tagging.
  // Versioned like the board art: /boards/* is cached as immutable.
  const componentsSrc = activeBoardArt?.src.replace(
    /board\.svg$/,
    `components.json${BOARD_ART_VERSION ? `?v=${BOARD_ART_VERSION}` : ''}`,
  );
  const [pinSides, setPinSides] = useState<Map<string, 'F' | 'B'>>(new Map());
  useEffect(() => {
    if (!componentsSrc) return;
    let alive = true;
    fetch(componentsSrc)
      .then((r) => r.json())
      .then((d) => {
        if (!alive) return;
        const comps =
          (d as {components?: Array<{ref?: string; layer?: string}>})
            ?.components ?? [];
        const m = new Map<string, 'F' | 'B'>();
        for (const c of comps) {
          if (c.ref && (c.layer === 'F' || c.layer === 'B')) m.set(c.ref, c.layer);
        }
        setPinSides(m);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [componentsSrc]);
  // The teardown list lags a tier swap on purpose. When the board animates a
  // variant change its layers fly across the copy column (the intro cadence),
  // briefly covering the part list - so we hold the OLD pins and switch to the
  // new ones mid-flight, behind the flying boards, instead of snapping the list
  // the instant the tier changes. Reduced-motion (or mobile, where the swap is a
  // quick block slide with no cover) swaps immediately.
  const [displayedPins, setDisplayedPins] = useState(activePins);
  const [pinsSwapping, setPinsSwapping] = useState(false);
  // The component table crossfades on its OWN clock when the pins change - NOT
  // slaved to the board swap. (Tying it to onSwapSettle made the content switch
  // land ~1.1s in, after the dip had already faded back to opacity 1, so the new
  // rows snapped in visibly.) Now: fade out → switch the rows while fully hidden
  // (mid-dip) → fade in. activePins is a memo that only changes identity on a real
  // tier change, so the ref compare fires exactly once per switch.
  const prevPinsRef = useRef(activePins);
  useEffect(() => {
    if (prevPinsRef.current === activePins) return;
    prevPinsRef.current = activePins;
    const reduce =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduce) {
      setDisplayedPins(activePins);
      return;
    }
    setPinsSwapping(true);
    // Switch the rows at the dip's hidden trough (44–56% of 0.52s = 229–291ms),
    // then let the dip fade the new rows back in - no visible row snap.
    const tSwap = setTimeout(() => setDisplayedPins(activePins), 235);
    const tDone = setTimeout(() => setPinsSwapping(false), 520);
    return () => {
      clearTimeout(tSwap);
      clearTimeout(tDone);
    };
  }, [activePins]);
  // Studio tag base for the pin list on screen. The displayed list is, by
  // reference, either the shared `teardown.pins` or one tier's own list, so
  // the file path is recovered by identity rather than guessed from the
  // active tier (the list deliberately lags a tier swap).
  const pinEditBase = useMemo(() => {
    if (content.teardown?.pins === displayedPins) return 'teardown.pins';
    for (const [tier, v] of Object.entries(content.variants ?? {})) {
      if (v.pins === displayedPins) return `variants.${tier}.pins`;
    }
    return null;
  }, [displayedPins, content.teardown, content.variants]);
  // Partition pins by the dominant side of their refs. Until the map loads (or
  // for pins with no resolvable side) pins fall into `other`, rendered flat.
  const groupedPins = useMemo(() => {
    const top: ChapterPin[] = [];
    const bottom: ChapterPin[] = [];
    const other: ChapterPin[] = [];
    for (const pin of displayedPins) {
      if (!pin.refs?.length || pinSides.size === 0) {
        other.push(pin);
        continue;
      }
      let f = 0;
      let b = 0;
      for (const r of pin.refs) {
        const s = pinSides.get(r);
        if (s === 'F') f++;
        else if (s === 'B') b++;
      }
      if (f === 0 && b === 0) other.push(pin);
      else if (f >= b) top.push(pin);
      else bottom.push(pin);
    }
    return {top, bottom, other};
  }, [displayedPins, pinSides]);
  // Flat tour order for the mobile "swipe the board sideways to step through the
  // parts" gesture - front parts top→bottom, then back, then any unsided. Each
  // carries its full highlight spec (the same one its table row uses). Chip rows
  // (I/O pads) expand to one stop per chip.
  type TourPart = {
    refs: string[];
    union: boolean;
    groups?: string[][];
    name: string;
    cost?: string;
  };
  // Split the tour into a top-side row and a bottom-side row (mobile shows them
  // as two chip rows). Unsided pins ride along with the bottom row.
  const partRows = useMemo(() => {
    const toParts = (pins: ChapterPin[]) => {
      const out: TourPart[] = [];
      for (const pin of pins) {
        if (pin.chips?.length) {
          for (const chip of pin.chips)
            if (chip.refs?.length)
              out.push({
                refs: chip.refs,
                union: false,
                name: chip.label,
                cost: copyText('product-chrome.teardown_io_tag'),
              });
        } else if (pin.refs?.length) {
          out.push({
            refs: pin.refs,
            union: pin.box === 'union',
            groups: pin.boxGroups,
            name: pin.part,
            cost: pin.cost ?? '×1',
          });
        }
      }
      return out;
    };
    return {
      top: toParts(groupedPins.top),
      bottom: toParts([...groupedPins.bottom, ...groupedPins.other]),
    };
  }, [groupedPins]);
  const orderedParts = useMemo(
    () => [...partRows.top, ...partRows.bottom],
    [partRows],
  );
  const isMobile = useIsMobile();
  // CAD products (the frame) carry an exploded 3D viewer instead of a
  // layered board SVG; when present it takes the teardown media slot. Like
  // boardArt, a tier's own model (3" vs 5") wins over the shared default.
  const frameViewer = activeVariant?.frameViewer ?? content.teardown?.frameViewer;
  // Every frame model across all tiers, so the viewer can preload them and
  // switch tiers instantly (toggle visibility) instead of re-fetching the
  // multi-MB GLB on each swap.
  const frameViewerSrcs = useMemo(() => {
    const set = new Set<string>();
    if (content.teardown?.frameViewer) set.add(content.teardown.frameViewer.src);
    for (const v of Object.values(content.variants ?? {})) {
      if (v.frameViewer) set.add(v.frameViewer.src);
    }
    return [...set];
  }, [content]);
  // Every tier's board SVG, so BoardArt can warm them all and a tier toggle
  // swaps in instantly instead of refetching + flashing blank.
  const boardArtSrcs = useMemo(() => {
    const set = new Set<string>();
    if (content.teardown?.boardArt) set.add(content.teardown.boardArt.src);
    for (const v of Object.values(content.variants ?? {})) {
      if (v.boardArt) set.add(v.boardArt.src);
    }
    return [...set];
  }, [content]);
  // The schematic viewer follows the same board as the layer viewer - its
  // sheets live at /schematics/<board-handle>/ (same handle as the board art).
  const schematicHandle =
    activeBoardArt?.src.match(/\/boards\/([^/]+)\//)?.[1] ?? null;
  // Every tier's schematic handle (derived from its board src), so the viewer
  // can warm sibling manifests + sheets and a tier toggle swaps in instantly.
  const schematicHandles = useMemo(
    () =>
      boardArtSrcs
        .map((s) => s.match(/\/boards\/([^/]+)\//)?.[1])
        .filter((h): h is string => Boolean(h)),
    [boardArtSrcs],
  );

  // Refdes of the teardown pin the visitor is hovering/focusing - highlighted
  // on the board by BoardArt. Lives here (the common ancestor of the pin list
  // and the board) so a hover lights the matching footprint.
  const [hoveredRefs, setHoveredRefs] = useState<string[]>([]);
  // Whether the current highlight is actually drawn on the visible layer (fed by
  // BoardArt). A part can be "selected" but hidden if you've flicked to another
  // layer - used so a re-tap re-asserts instead of toggling an invisible part off.
  const [highlightVisible, setHighlightVisible] = useState(false);
  // On touch there's no hover: a tap emits synthetic mouseenter→...→mouseleave/
  // blur, so the hover handlers would light the part then instantly clear it.
  // Switch to a tap-only model on touch (click toggles; no auto-clear).
  const noHover = useNoHover();
  // Whether the hovered pin wants ONE union box (dense arrays) vs a box per part.
  const [hoveredUnion, setHoveredUnion] = useState(false);
  // Per-group boxes (e.g. ESC motor pads → one box per motor), if the pin sets them.
  const [hoveredGroups, setHoveredGroups] = useState<string[][] | undefined>(
    undefined,
  );
  // True while the board's first-reveal fly-in is animating - locks the parts
  // list so a hover can't fight the animation.
  const [boardFlying, setBoardFlying] = useState(false);
  // The parts list waits only for an offscreen board with a fly-in.
  const [textIn, setTextIn] = useState(true);
  useEffect(() => {
    const el = document.querySelector('.teardown-sides');
    if (!el || el.getBoundingClientRect().top < window.innerHeight ||
        typeof IntersectionObserver === 'undefined' || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      setTextIn(true);
      return;
    }
    setTextIn(false);
    let timer = 0;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          io.disconnect();
          timer = window.setTimeout(() => setTextIn(true), 600);
        }
      },
      {rootMargin: '0px 0px -80px 0px'},
    );
    io.observe(el);
    return () => {
      io.disconnect();
      if (timer) clearTimeout(timer);
    };
  }, [product.handle]);
  useEffect(() => {
    if (!boardFlying) return;
    const t = setTimeout(() => setTextIn(true), 600);
    return () => clearTimeout(t);
  }, [boardFlying]);
  // BoardArt remounts on a product switch while the PDP stays mounted, so
  // reset the fly-in flag for the incoming board.
  useEffect(() => {
    setBoardFlying(false);
  }, [product.handle]);
  // Clear all hover highlight state. Called only when the pointer leaves the
  // whole list (not between rows) so the spotlight stays lit and just moves from
  // row to row - no off/on flicker crossing the dividers/gaps.
  const clearHover = () => {
    setHoveredRefs([]);
    setHoveredUnion(false);
    setHoveredGroups(undefined);
  };
  // Is this part the one currently lit on the board (its chip shows as active)?
  const partLit = (p: TourPart) =>
    p.refs.length === hoveredRefs.length &&
    p.refs.every((r) => hoveredRefs.includes(r));
  // One teardown-pin <li>: the part label (+ optional count); hover/focus
  // highlights its footprint(s) on the board (keyboard mirrors mouse for a11y).
  const renderPin = (pin: ChapterPin) => {
    const refs = pin.refs;
    const pinIdx = displayedPins.indexOf(pin);
    const pinEdit = (field: string) =>
      pinEditBase && pinIdx >= 0
        ? prodEdit(`${pinEditBase}.${pinIdx}.${field}`)
        : {};
    // Chip-row pin (e.g. FC I/O pads): one row, a horizontal set of chips, each
    // highlighting its own pad group on hover/focus.
    if (pin.chips?.length) {
      return (
        <li key={pin.ref} className="teardown-pin teardown-io-row">
          <Txt
            id="product-chrome.teardown_io_tag"
            as="span"
            className="teardown-io-tag"
          />
          <div className="teardown-io-chips">
            {pin.chips.map((chip, chipIdx) => {
              const chipActive =
                hoveredRefs.length === chip.refs.length &&
                chip.refs.every((r) => hoveredRefs.includes(r));
              const on = () => {
                // Fresh array each tap so BoardArt's auto-flip effect re-fires -
                // re-tapping a part hidden under another layer flips back to it.
                setHoveredRefs([...chip.refs]);
                setHoveredUnion(false);
                setHoveredGroups(undefined);
              };
              // Touch: tap toggles this chip's spotlight. Only toggle OFF when
              // it's actually lit on the visible layer - otherwise (you've
              // flicked to another layer) re-tap re-asserts + flips to its face.
              const chipHandlers = noHover
                ? {
                    onClick: () =>
                      chipActive && highlightVisible ? clearHover() : on(),
                  }
                : {onMouseEnter: on, onFocus: on, onBlur: clearHover};
              return (
                <button
                  type="button"
                  key={chip.label}
                  className={`teardown-io-chip${chipActive ? ' is-active' : ''}`}
                  {...chipHandlers}
                  {...pinEdit(`chips.${chipIdx}.label`)}
                >
                  {chip.label}
                </button>
              );
            })}
          </div>
        </li>
      );
    }
    const hoverable = !!refs?.length;
    const enter = () => {
      // Fresh array each tap so BoardArt's auto-flip effect re-fires even on the
      // same part - re-tapping one hidden under another layer flips back to it.
      setHoveredRefs(refs ? [...refs] : []);
      setHoveredUnion(pin.box === 'union');
      setHoveredGroups(pin.boxGroups);
    };
    // Is this row's footprint set the one currently lit? (used for tap-toggle)
    const isActive =
      hoverable &&
      hoveredRefs.length === refs!.length &&
      refs!.every((r) => hoveredRefs.includes(r));
    // Touch has no hover: a tap toggles this row's spotlight on/off. On desktop
    // the click toggle is harmless - hover already drives the highlight.
    // Toggle OFF only when actually lit on the visible layer; otherwise re-tap
    // re-asserts (and BoardArt flips to the part's face) - no invisible dead tap.
    const tap = () => (isActive && highlightVisible ? clearHover() : enter());
    // No per-row onMouseLeave - clearing happens on the container leave so the
    // spotlight stays lit while moving between rows (onBlur covers keyboard).
    // On touch, drop every hover/focus handler - a tap's synthetic mouse +
    // blur events would clear the spotlight the click just set. Click alone
    // toggles, and it persists (no container mouseleave on touch either).
    // The <li> stays non-interactive; the keyboard stop is a real <button>
    // inside it (WCAG 4.1.2), so the row never carries a bare tabindex.
    const liHandlers = hoverable && !noHover ? {onMouseEnter: enter} : {};
    const btnHandlers = !hoverable
      ? {}
      : noHover
        ? {onClick: tap}
        : {onClick: tap, onFocus: enter, onBlur: clearHover};
    const rowBody = (
      <>
        <span className="teardown-pin-part" {...pinEdit('part')}>
          {pin.part}
        </span>
        {pin.cost && pin.cost !== '×1' ? (
          <span className="teardown-pin-cost" {...pinEdit('cost')}>
            {pin.cost}
          </span>
        ) : null}
      </>
    );
    return (
      <li
        key={pin.ref}
        className={
          hoverable
            ? `teardown-pin teardown-pin-hoverable${isActive ? ' is-active' : ''}`
            : undefined
        }
        {...liHandlers}
      >
        {hoverable ? (
          <button
            type="button"
            className="teardown-pin-btn"
            aria-pressed={isActive}
            {...btnHandlers}
          >
            {rowBody}
          </button>
        ) : (
          rowBody
        )}
      </li>
    );
  };
  // While a component is highlighted, dim the rest of the page a touch (light
  // mode) so the eye is drawn to the board - a focus accent. Toggled via a class
  // on <html> so the dim (an ::after overlay) + the board's lift are pure CSS.
  useEffect(() => {
    const on = hoveredRefs.length > 0;
    document.documentElement.classList.toggle('board-focus', on);
    return () => document.documentElement.classList.remove('board-focus');
  }, [hoveredRefs]);
  // Bundles advertise the composed component price (what add-to-cart actually
  // charges), not a single component's price. Coming soon: no
  // offer at all: structured data must not leak a price the page hides.
  const jsonLdPrice = soon
    ? undefined
    : content.bundle
      ? bundlePrice
      : selectedVariant?.price;
  const productJsonLd = buildProductJsonLd({
    title: product.title,
    description: pageDescription(product.handle, product.description) ?? '',
    imageUrl: selectedVariant?.image?.url ?? galleryImages[0]?.url ?? null,
    url: `${SITE_ORIGIN}/products/${product.handle}`,
    vendor: product.vendor,
    sku: shownSku,
    price: jsonLdPrice
      ? {
          amount: jsonLdPrice.amount,
          currencyCode: jsonLdPrice.currencyCode,
        }
      : null,
    availableForSale: content.bundle
      ? bundleAvailable
      : (selectedVariant?.availableForSale ?? false),
    preorder,
    productHandle: product.handle,
    // AggregateRating rides only when reviews are enabled and count > 0 -
    // same gate as the visible stars, so the structured data never claims
    // ratings the page doesn't show.
    rating: reviewAggregate,
    usShippingRate: rootData?.usShippingRate ?? null,
  });
  // Structured data for the whole product, not only the selected variant:
  // the canonical URL carries no ?Model=, so a multi-variant product
  // publishes one AggregateOffer with an Offer per variant. A campaign
  // price holds only until its step's units are sold, never to a date, so
  // preorder offers carry no priceValidUntil.
  const offerBase = productJsonLd.offers as Record<string, unknown> | undefined;
  if (offerBase && preorder) delete offerBase.priceValidUntil;
  const offerNodes = product.variants.nodes;
  // A batch 1 offer says what the visitor's ship line says (geo-availability.ts);
  // with no known country it keeps its PreOrder availability.
  const geoOffer = geoOfferAvailability(rootData?.geo?.region ?? 'fallback');
  // US sales on hold: every offer says it is not sold to the US.
  if (offerBase) Object.assign(offerBase, offerRegionRestriction(rootData?.usShippingRate != null));
  if (offerBase && !content.bundle && selectedVariant && hasBatchOne(selectedVariant.campaign)) {
    Object.assign(offerBase, {
      availabilityStarts: undefined,
      ...offerAvailability(
        {availableForSale: selectedVariant.availableForSale, preorder: selectedVariant.availability === 'preorder', batchOne: true},
        geoOffer,
      ),
    });
  }
  if (offerBase && !content.bundle && offerNodes.length > 1) {
    const availabilityOf = (v: (typeof offerNodes)[number]) =>
      offerAvailability(
        {availableForSale: v.availableForSale, preorder: v.availability === 'preorder', batchOne: hasBatchOne(v.campaign)},
        geoOffer,
      );
    const amounts = offerNodes.map((v) => Number(v.price.amount));
    const currency = offerNodes[0].price.currencyCode;
    productJsonLd.offers = {
      '@type': 'AggregateOffer',
      priceCurrency: currency,
      lowPrice: Math.min(...amounts).toFixed(2),
      highPrice: Math.max(...amounts).toFixed(2),
      offerCount: offerNodes.length,
      offers: offerNodes.map((v) => ({
        ...offerBase,
        name: variantDisplayName(product.handle, v.title),
        sku: isInternalSku(product.handle, v.title) ? undefined : (v.sku ?? undefined),
        price: v.price.amount,
        priceCurrency: v.price.currencyCode,
        availabilityStarts: undefined,
        ...availabilityOf(v),
        url: v.selectedOptions.length
          ? `${SITE_ORIGIN}/products/${product.handle}?${new URLSearchParams(
              v.selectedOptions.map((o) => [o.name, o.value]),
            ).toString()}`
          : `${SITE_ORIGIN}/products/${product.handle}`,
      })),
    };
    delete productJsonLd.sku;
  }
  // The EU flat rates with the stock line's handling time, on an in-stock
  // EUR offer only (offer-policies.ts), and only while checkout is open.
  const shipTo = (offer: Record<string, unknown>) => {
    if (!rootData?.shopOpen) return;
    const shipping = offerShippingDetails({
      currency: offer.priceCurrency as string | undefined,
      country: rootData?.geo?.country ?? null,
      usRate: rootData?.usShippingRate ?? null,
      inStock: offer.availability === 'https://schema.org/InStock',
    });
    if (shipping.length) offer.shippingDetails = shipping;
  };
  const jsonLdOffers = productJsonLd.offers as {offers?: Array<Record<string, unknown>>} | undefined;
  if (jsonLdOffers?.offers) jsonLdOffers.offers.forEach(shipTo);
  else if (offerBase) shipTo(offerBase);

  // The ladder + buy module, rendered once in the hero in normal flow.
  // Ladder clicks are the PDP's main variant switch: track them as
  // `Variant Select` (user-initiated only; deep links and catalog
  // re-syncs go through setActiveTier directly and stay silent). Only an
  // actual change counts: the ladder fires onSelect for clicks on the
  // already-active tier too, and re-clicks are not selections.
  const tierOption = (value: string) => {
    const norm = (s: string) => s.trim().toLowerCase();
    return productOptions
      .find((o) => norm(o.name) === norm(content.optionAxis ?? ''))
      ?.optionValues.find((v) => norm(v.name) === norm(value));
  };
  const selectTier = (value: string) => {
    if (value !== activeTier) {
      trackEvent('Variant Select', {
        props: {
          product: product.handle,
          variant: value,
          ...attributionProps(),
        },
      });
    }
    if (content.optionAxis && !content.secondAxis && !tierOption(value)) {
      const query = new URLSearchParams(searchKey);
      setVariantOption(query, content.optionAxis, value);
      void navigate(`?${query}`, {replace: true, preventScrollReset: true});
    }
    setActiveTier(value);
  };
  // A product that opts into `flatPicker` offers its two option axes as one
  // row of cards; the ladder and the second picker step aside.
  const flatCards = flatChoices(content, product.variants.nodes);
  const flatPicker = flatCards.length > 1 && content.optionAxis && content.secondAxis;
  const flatEl = (compact: boolean) =>
    flatPicker ? (
      <FlatVariantPicker
        axis={content.optionAxis!}
        secondAxis={content.secondAxis!}
        choices={flatCards}
        selectedVariant={selectedVariant}
        onSelectTier={selectTier}
        product={product.handle}
        showPrices={!soon}
        compact={compact}
      />
    ) : null;
  const railLadder = flatPicker ? flatEl(false) :
    hasLadder && content.optionAxis && content.variants ? (
      <VariantLadder
        axis={content.optionAxis}
        variants={content.variants}
        productOptions={productOptions}
        activeValue={activeTier}
        onSelect={selectTier}
        showPrices={!soon}
        offer={offerChoice ? 'buy_now' : undefined}
      />
    ) : null;
  // A Specs column header selects its version the way a ladder button does:
  // preview at once, then select the catalog variant through the URL.
  const navigate = useNavigate();
  const pickTier = (value: string) => {
    if (content.variants?.[value]?.comingSoon) return;
    selectTier(value);
    const option = tierOption(value);
    if (option?.variantUriQuery && !option.selected) {
      void navigate(`?${option.variantUriQuery}`, {replace: true, preventScrollReset: true});
    }
  };
  // The pinned bar's chips: names only, its buy module carries the price.
  const railLadderPinned = flatPicker ? flatEl(true) :
    hasLadder && content.optionAxis && content.variants ? (
      <VariantLadder
        axis={content.optionAxis}
        variants={content.variants}
        productOptions={productOptions}
        activeValue={activeTier}
        onSelect={selectTier}
      />
    ) : null;
  const isBundle = Boolean(content.bundle);
  // The ship promise shown on the buy module: the catalog's per-product word
  // (frozen onto the order line and printed in the order mail by the same
  // module) when the catalog carries one, else the local content file's
  // note. One string, so the promise the customer reads is the promise on
  // the contract.
  //
  // A variant that carries the key decides, INCLUDING when it decides `null`.
  // The closed-storefront policy (SHOPIFY_PREVIEW_POLICY_JSON) sets
  // `shipPromise: null` on every sold_out SKU on purpose, and
  // app/lib/shopify-storefront.ts refuses to build a closed SKU that carries
  // one. `??` treated that deliberate null as "no opinion" and fell through to
  // the content file, republishing a dispatch date the policy had just
  // withdrawn. Only an absent key falls back.
  // A closed shop (coming soon or checkout closed) shows no ship promise.
  const shipPromise = shipPromiseFor(
    preview ? null : selectedVariant?.shipPromise,
    content.statusNote,
    rootData?.shopOpen ?? false,
  );
  // The headline price is this board's, for the chosen card; never a stack total.
  const buyPrice = isBundle ? bundlePrice : selectedVariant?.price;
  const buyAvailable = isBundle
    ? bundleAvailable
    : Boolean(selectedVariant?.availableForSale);

  // Preorder campaign of the selected variant: the price ladder, the ship
  // terms and the quantity cap all read it.
  const campaign = !isBundle && preorder ? (selectedVariant?.campaign ?? null) : null;
  // Batch 1 stock in the EU is sold as stock (the bar's "in stock in
  // Belgium"): "Add to cart" (ProductForm) and no pre-order terms link.
  const geoInStock = useGeoInStock(campaign, isBundle || !preorder ? null : selectedVariant?.shipPromise);
  // UK, CH, NO: the duties note under the ship line (root data, SSR: no CLS).
  const dutiesNote = useGeoDutiesNote();
  // An early bird preorder price names the retail price it rises to.
  const earlyPrice = campaign ? (selectedVariant?.earlyPrice ?? null) : null;
  // No Buy now lane for this visitor: the pre-order card alone, as the EU
  // page shows it beside Buy now (same place, type and saving line).
  const soloPreorder = choiceOn && !offerChoice && !isBundle && Boolean(campaign) && preorder && !geoInStock && pickedVariant
    ? {preorder: pickedVariant, retail: {price: earlyPrice?.retail ?? pickedVariant.price, campaign: null}}
    : null;
  const retail = selectedVariant?.sku ? (retailBySku[selectedVariant.sku] ?? null) : null;
  const tiers = tiersFor(CAMPAIGN_CONFIG, selectedVariant?.sku ?? '');
  // A flat-price SKU (an accessory shipping with a campaign SKU) has no
  // steps: no ladder, no step bar, no Early bird.
  const ladder =
    campaign && tiers.length && retail != null && retail > 0 ? priceLadder(retail, tiers) : null;
  const currency = selectedVariant?.price.currencyCode ?? 'EUR';
  // Batch progress with its price schedule available on demand. A US buyer's
  // steps are the EUR steps as Shopify's US market prices them
  // (`withMarketPrices`); a step the live rounding cannot prove reads "about".
  // The step the next unit is on reads the step bar's count, not every unit sold.
  const nextUnit = campaign ? (campaign.tierOrdered ?? campaign.ordered) + 1 : 0;
  const shownLadder: Array<{from: number; to: number | null; price: number; approx?: boolean}> | null =
    campaign?.usLadder?.length ? campaign.usLadder : ladder;
  // A paid batch's cap ends the steps this buyer can reach.
  const stepPrices = (campaign ? reachableSteps(campaign, shownLadder ?? []) : []).map((step) => ({
    key: step.from,
    text: step.approx
      ? say('preorder.price_about', 'about {price}', {price: formatPrice(step.price, currency)})
      : formatPrice(step.price, currency),
    range: step.to === null ? `${step.from}+` : `${step.from}-${step.to}`,
    current: nextUnit >= step.from && (step.to === null || nextUnit <= step.to),
  }));
  const stepBarState =
    campaign && tiers.length && !offerChoice && !choiceOn ? stepBarView(campaign, tiers.map((tier) => tier.upTo)) : null;
  const stepBar =
    campaign && stepBarState ? (
      <StepBar
        bar={stepBarState}
        prices={stepPrices}
        fundedLabel={copyText('preorder.funded') ?? 'Pre-order target reached'}
        batch={
          currentBatch(campaign)
            ? batchPhrase(currentBatch(campaign)!, preorderWords)
            : null
        }
      />
    ) : null;
  // Units left in the paid batch: one add must not ask for more than the
  // batch that carries the ship date still holds.
  const paidLeft = campaign?.paidStock
    ? (campaign.paidLeft ?? campaign.batchUnits - campaign.batchOrdered)
    : null;
  const maxQuantity =
    stackOn && stack
      ? Math.max(1, Math.min(MAX_LINE_QUANTITY, stack.max))
      : paidLeft != null ? Math.max(1, Math.min(MAX_LINE_QUANTITY, paidLeft)) : MAX_LINE_QUANTITY;
  // The buy module's quantity, reset whenever the variant changes.
  // A product sold singly but used in sets (4 motors per quad) starts at
  // one set; the stepper still moves by one.
  const setOf = !isBundle && content.setOf && content.setOf > 1 ? content.setOf : null;
  const [quantity, setQuantity] = useState(setOf ?? 1);
  useEffect(() => {
    setQuantity(setOf ?? 1);
    // Keyed on the picked variant: choosing buy now or pre-order keeps the quantity.
  }, [pickedVariant?.id, setOf]);
  const buyQuantity = Math.min(quantity, maxQuantity);
  // Why the stepper stops: the per-order cap, or the units left in the
  // paid batch when fewer remain.
  const maxQuantityNote =
    maxQuantity < MAX_LINE_QUANTITY
      ? say('product-chrome.buy_qty_max_batch', '{count} left', {count: maxQuantity})
      : say('product-chrome.buy_qty_max', 'Max {count} per order', {count: maxQuantity});

  // Inside the EU the list price includes VAT. Outside the EU and the US the
  // price is the base price before tax (Shopify's International market: list
  // price / 1.21) with no EU VAT charged on the export, and the note says so
  // next to it. Shipping is shown at checkout only.
  // A US buyer while US sales are open: the USD list price, duties included, no sales tax.
  const usRate = rootData?.usShippingRate ?? null;
  const usBuyer = usRate != null && rootData?.visitorCountry === 'US';
  const internationalBuyer = isInternationalQuote(shippingQuote(rootData?.visitorCountry ?? null, undefined, usRate));
  // The wording follows what the region's price includes (region.ts `taxes`).
  const taxes = rootData?.region?.taxes ?? (paysEuVat(rootData?.visitorCountry ?? null) ? 'eu-vat-included' : null);
  const vatNote = taxes === 'eu-vat-included'
    ? say('product-chrome.buy_vat_note', 'incl. VAT')
    : taxes === 'us-duties-included' && buyPrice?.currencyCode === 'USD'
      ? say('product-chrome.buy_us_price_note', 'Duties included')
      : internationalBuyer
        ? say('product-chrome.buy_international_price_note', 'No EU VAT charged. Import taxes may be due on delivery.')
        : null;
  // The destination gate decides whether the buy button is available.
  // Blocked destinations and an EU country not open
  // yet "Orders are not open for <country>"; both with the launch-news
  // signup instead of the ship date. A blocked country gets "Not available
  // in <country>" and the End-Use Policy link, with no signup.
  const notDirect = notSoldDirect(rootData?.visitorCountry ?? null, usRate);
  // The add-on slot, one for both lanes: the partner board at the chosen
  // lane's price (Buy now: the stack, express; Pre-order: both boards into
  // the cart in one add) and the link to the full build on the home page.
  const preorderLane = Boolean(soloPreorder);
  const lane = preorderLane ? 'preorder' : 'buy_now';
  const partner = build && (offerChoice || soloPreorder) ? partnerBoard(build, pickedVariant?.sku, lane) : null;
  // Only with Buy now or pre-order on: with the flag off the page is the one it was before.
  const addonShown = Boolean(choiceOn && !notDirect && build && (offerChoice || soloPreorder || !isBundle));
  const preorderStack = Boolean(preorderLane && withStack && partner);
  // A partner board in either lane: the total slot beside the button is kept for both.
  const partnerEver = Boolean(build && (offerChoice || soloPreorder) && (partnerBoard(build, pickedVariant?.sku, 'buy_now') || partnerBoard(build, pickedVariant?.sku, 'preorder')));
  const buildAdd = build && preorderStack && partner && pickedVariant?.sku
    ? {
        url: buildAddonUrl(build, pickedVariant.sku, [partner], buyQuantity),
        total: formatPrice(buildAddonTotal(Number(selectedVariant?.price.amount ?? 0), [partner], buyQuantity).toFixed(2), selectedVariant?.price.currencyCode ?? 'EUR'),
      }
    : null;
  // The US notice under the ship date: the EU-only stock line.
  // The batches of a campaign SKU, one row each, the buyer's highlighted.
  // An accessory that ships with the paid November stock, or that a US buyer
  // gets from a later batch, shows the same rows and names (batch 1, EU only).
  const accessoryBatches = Boolean(
    campaign?.shipsWith && campaign.batches.some((b) => b.paid || b.status === 'other_region'),
  );
  // Buy now or pre-order on: one page for every region. A product without
  // the Buy now lane for this visitor (outside the EU, batch 1 gone, every
  // other campaign part) shows one pre-order line, never the batch boxes.
  // A board with the two offer cards says where and when on the cards.
  const showAvailability = Boolean(!offerChoice && !choiceOn && campaign && ((tiers.length && stepBarState) || accessoryBatches));
  const usEuOnly = usBuyer && !isBundle && !selectedVariant?.campaign && Boolean(selectedVariant?.availableForSale);
  // A unit that waits for a funding target: what happens if it is missed.
  const waitsForTarget = Boolean(campaign && !campaign.targetReached && currentBatch(campaign) && !currentBatch(campaign)!.paid);
  const targetMissed = waitsForTarget
    ? say('preorder.target_missed', 'Target not reached? You choose a refund or to keep waiting.')
    : null;
  const usNotice = usBuyer && buyAvailable ? (
    <>
      {usEuOnly ? (
        <p className="product-buy-ship" role="note">
          {say('product-chrome.buy_us_eu_only', 'Ships from stock in {{stock_from}} to {{stock_scope}} addresses only')}
        </p>
      ) : null}
    </>
  ) : null;
  // The buy module: one layout for every state (app/lib/buy-state.ts).
  // order: price, green "In stock", Buy now + Add to cart.
  // preorder: price, gold "Pre-order, ships by <date>", Pre-order.
  // later: grey status ("Sold out", "Not in production", "Coming soon"),
  // the price only where the version exists for sale, and a one-row
  // notify signup in the button's place. The rows keep their place and
  // height across states, so switching versions does not move the page.
  const notDirectNote = notDirect ? notSoldNote(rootData?.visitorCountry ?? null, usRate) : null;
  const state = buyState({
    status: soon ? (status === 'idea' ? 'idea' : 'development') : status,
    paused: pausedTier && !isBundle,
    notDirect: Boolean(notDirect),
    available: buyAvailable,
    campaign: offerChoice || isBundle ? null : campaign,
    geoInStock,
  });
  const later = state.kind === 'later';
  const stateWords = later && state.reason === 'paused' && retired
    ? {label: say('product-chrome.buy_retired', 'No longer sold'), detail: null}
    : buyStateWords(state, notDirectNote);
  // Batch 1 stock and the batch 2 pre-order are different board revisions of one SKU.
  const statusRevision = later || isBundle
    ? null
    : boardRevision(preorders, revisionsJson, pickedVariant?.sku, state.kind === 'order' ? 'stock' : 'preorder');
  // A version that is not for sale shows no price; a sold-out one keeps it.
  const priceShown = !later || state.reason === 'sold_out' || state.reason === 'not_direct';
  const notify = later
    ? state.reason === 'paused' && retired
      ? null
      : state.reason === 'paused'
      ? {productHandle: pausedNotifyHandle(product.handle, activeTier), productTitle: `${product.title} ${activeVariant?.label ?? activeTier}`, paused: true}
      : state.reason === 'sold_out' && !preorder
        ? {productHandle: product.handle, productTitle: product.title, restock: true}
        : state.reason === 'not_direct' && notDirect === 'blocked'
          ? null
          : {productHandle: product.handle, productTitle: product.title}
    : null;
  // The total beside the terms link: its slot is kept whenever a partner
  // board can be ticked, so ticking it changes a number, not the layout.
  const totalText = stackOn && stack
    ? {label: say('product-chrome.offer_stack_total', 'Stack total'), amount: formatPrice((stack.price * buyQuantity).toFixed(2), stack.currency)}
    : buildAdd
      ? {label: say('product-chrome.build_total', 'Total'), amount: buildAdd.total}
      : null;
  const termsLink = later
    ? null
    : state.kind === 'preorder'
      ? {to: '/preorder', text: say('product-chrome.buy_terms_link', 'Pre-order terms')}
      : {to: '/terms', text: say('product-chrome.offer_terms_buy_now', 'Terms of sale')};
  const railBuyModule = alternatives && !soon && !isBundle ? (
    <fieldset className="product-options">
      <legend className="mb-3">{say('product-chrome.choose_option', 'Choose an option')}</legend>
      <div className="product-options-grid">
        {alternatives.map((v) => {
          const query = new URLSearchParams(searchKey);
          for (const {name, value} of v.selectedOptions) setVariantOption(query, name, value);
          return (
            <Link
              key={v.id}
              className="product-options-item link"
              to={`?${query}`}
              preventScrollReset
            >
              {v.selectedOptions.map((o) => o.value).join(' / ')}
              {' · '}
              {v.availableForSale
                ? formatPrice(v.price.amount, v.price.currencyCode)
                : say('product-chrome.ladder_flag_sold_out', 'Sold out')}
            </Link>
          );
        })}
      </div>
    </fieldset>
  ) : (
    <div
      className={`product-buy buybox is-${state.kind}${status === 'idea' ? ' is-idea' : ''}`}
      data-buy-module
      data-buy-state={later ? state.reason : state.kind}
    >
      {priceShown && buyPrice ? (
        <div className="product-buy-price buybox-price">
          {/* Price + "incl. VAT" (art. VI.45 WER pre-contractual info). */}
          <span className="product-buy-amount">
            <ProductPrice price={buyPrice} />
            {content.priceUnit && !isBundle ? (
              <span className="product-buy-unit" {...prodEdit('priceUnit')}>
                {content.priceUnit}
              </span>
            ) : null}
            {/* The tax wording links to /markets, which says what each market's price includes. */}
            {vatNote ? <Link prefetch="intent" to="/markets" className="product-buy-vat product-buy-vat-link">{vatNote}</Link> : null}
            {later ? null : <RetailPrice retail={earlyPrice?.retail} />}
          </span>
          {isBundle ? (
            (() => {
              // Name the actual pair for the tier (20×20 ships the Mini).
              const hs = content.variants?.[activeTier]?.highlights;
              const hi = hs?.findIndex(([k]) => k === 'Pair') ?? -1;
              return (
                <span
                  className="product-buy-sku"
                  {...(hi >= 0 ? prodEdit(`variants.${activeTier}.highlights.${hi}.1`) : {})}
                >
                  {hs?.[hi]?.[1] ?? `OpenFC-Lite + OpenESC · ${activeTier}`}
                </span>
              );
            })()
          ) : null}
        </div>
      ) : null}
      {/* A version not for sale keeps its own note ("Expected in spring", a restock date). */}
      <BuyStatus kind={state.kind} label={stateWords.label} detail={later ? (retired ? null : shipPromise) : stateWords.detail} revision={statusRevision ? say('product-chrome.status_board_revision', 'Board {revision}', {revision: statusRevision}) : null} />
      {status === 'idea' ? (
        <Txt id="product-chrome.buy_idea_pitch" as="p" className="buybox-note" />
      ) : null}
      {!later && addonShown && (partner || build) ? (
        <AddonRow
          partner={partner ? {name: partner.title, price: formatPrice(((partner.price ?? 0) * partner.quantity).toFixed(2), partner.currency), thumb: partner.image} : null}
          checked={withStack}
          onChange={setWithStack}
        />
      ) : null}
      {/* Also once the Buy now lane is gone: the stock that refused the purchase is often the
          reason the card is no longer there, and the buyer must read why. */}
      {expressRefusal && choiceOn ? <p className="cart-alert" role="alert">{expressRefusal}</p> : null}
      {later ? null : stepBar}
      {/* Star aggregate + link to the reviews chapter. Renders nothing without reviews. */}
      <ReviewAggregateLine aggregate={reviewAggregate} />
      {later && retired?.replacedBy ? (
        <p className="buybox-note">
          {say('product-chrome.buy_replaced_by', 'Replaced by')}{' '}
          <Link prefetch="intent" to={`/products/${retired.replacedBy.handle}`}>
            {retired.replacedBy.name}
          </Link>
        </p>
      ) : null}
      {later ? (
        notify ? (
          <NewsletterSignup
            variant="inline"
            notify={notify}
            turnstileSiteKey={rootData?.turnstileSiteKey ?? null}
            className="product-buy-notify buybox-notify"
          />
        ) : null
      ) : (
        <ProductForm
          productOptions={productOptions}
          selectedVariant={selectedVariant}
          hideOptionNames={[content.optionAxis, content.secondAxis].filter((n): n is string => Boolean(n))}
          buyUrl={isBundle ? (bundleBuyUrl ?? '') : undefined}
          buyDisabled={isBundle ? !bundleAvailable : undefined}
          buyCtaLabel={isBundle ? copyText('product-chrome.buy_bundle_cta') : undefined}
          quantity={isBundle ? undefined : buyQuantity}
          maxQuantity={maxQuantity}
          maxQuantityNote={maxQuantityNote}
          onQuantityChange={isBundle ? undefined : setQuantity}
          showLineTotal={Boolean(setOf)}
          addUrl={buildAdd?.url}
          express={
            offerChoice && pickedVariant?.sku
              ? {
                  lines: boardExpressLines(pickedVariant.sku, stack, stackOn),
                  label: say('product-chrome.buy_cta_buy_now', 'Buy now'),
                  addUrl: commerceHandoff.addUrl,
                }
              : null
          }
        />
      )}
      {/* One quiet row under the action: the terms (or, not sold here, where
          to ask) and the full build at the left, the ticked total at the right. */}
      <div className="buybox-meta">
        <span className="buybox-meta-links">
          {termsLink ? (
            <Link prefetch="intent" to={termsLink.to} className="product-buy-terms-link">{termsLink.text}</Link>
          ) : null}
          {notDirect === 'blocked' ? (
            <Link prefetch="intent" to="/end-use" className="product-buy-terms-link">
              {say('product-chrome.buy_blocked_link', 'End-Use Policy')}
            </Link>
          ) : null}
          {(later && state.reason === 'soon') || notDirect === 'shops' ? (
            <Link prefetch="intent" to="/wholesale" className="product-buy-terms-link">
              {say('product-chrome.buy_soon_wholesale_link', 'Request a wholesale quote')}
            </Link>
          ) : null}
          {status === 'idea' && content.repoUrl ? (
            <a className="product-buy-terms-link" href={content.repoUrl} target="_blank" rel="noopener noreferrer">
              {copyText('product-chrome.buy_idea_repo_cta')}
            </a>
          ) : null}
          {!later && build ? (
            <Link prefetch="intent" to={fullBuildHref(build.size, build.motorSku)} className="product-buy-terms-link" data-full-build-link>
              {rootData?.buildDiscount
                ? say('product-chrome.full_build_link_discount', 'Full {size}-inch build, {percent}% off', {size: build.size, percent: Math.round(BUILD_DISCOUNT_OFF * 100)})
                : say('product-chrome.full_build_link', 'See the full {size}-inch build', {size: build.size})}
            </Link>
          ) : null}
        </span>
        {!later && addonShown && partnerEver ? (
          <span className={`buy-total${totalText ? '' : ' is-empty'}`} aria-live="polite">
            <span className="buy-total-label">{totalText?.label ?? say('product-chrome.build_total', 'Total')}</span>
            <span className="buy-total-amount">{totalText?.amount ?? formatPrice('0', currency)}</span>
          </span>
        ) : null}
      </div>
      {/* The notes a region needs, each one short line. */}
      {notDirect === 'shops' && rootData?.geo?.region === 'us' ? (
        <p className="product-buy-ship" role="note">{geoShipText('us', rootData.geo.locale)}</p>
      ) : null}
      {!later && offerChoice && (rootData as {wholesaleExport?: boolean} | undefined)?.wholesaleExport ? (
        <p className="product-buy-ship">{say('product-chrome.offer_status_buy_now_wholesale', 'In stock in {{stock_from}}, wholesale order, ships by courier, import charges on delivery')}</p>
      ) : null}
      {!later && preorder && !isBundle && showAvailability && campaign ? (
        <Availability campaign={campaign} region={usBuyer ? 'US' : internationalBuyer ? 'INT' : 'EU'} countShown={Boolean(stepBar)} />
      ) : null}
      {!later && preorder && !isBundle && !choiceOn && !offerChoice && !geoInStock && targetMissed ? (
        <p className="product-buy-ship">{targetMissed}</p>
      ) : null}
      {later ? null : usNotice}
      {/* No known country: pre-order only, and one quiet way to say where (founder 2026-11-11). */}
      {choiceOn && !isBundle && !notDirect && rootData?.region && rootData.region.country == null && !(rootData as {ordinaryShop?: boolean}).ordinaryShop ? <ChooseCountryLine /> : null}
      {notDirect || later || !dutiesNote ? null : <p className="product-buy-ship">{dutiesNote}</p>}
      <ChatFpvInlineLink />
    </div>
  );

  /** Copy id behind a free-text chapter: one pair of strings per chapter id. */
  const proseKey = (id: string | undefined, part: 'title' | 'body') =>
    `products.${product.handle}.${id ?? ''}_${part}`;

  /**
   * Does a chapter of this type have anything to show on THIS product?
   *
   * These are the conditions that used to gate each inline block, unchanged.
   * They stay in the route rather than moving into the config because their
   * answers come from three places `content/chapters.json` cannot see: whether
   * the handle has an editorial entry at all, the product's lifecycle status,
   * and the catalog's rating.
   */
  const testingFigure = testingCards.find((c) =>
    matchesSelection(c.summary.tier, activeTier, content.secondAxis ? secondKey ?? null : undefined),
  ) ?? null;
  const present = (type: ChapterType, entry: ChapterEntry): boolean => {
    switch (type) {
      // Only when the product's JSON carries the beginner copy: accessories
      // and bundles have no `whatIsThis` block and skip the chapter cleanly.
      case 'whatIsThis':
        return Boolean(content.whatIsThis);
      // Accessories (fallback content) aren't open-hardware products - no
      // "Open for learning" chapter, and no chapter number burnt on it.
      // Open hardware whose repo is still private (the frames) has no
      // public files to study yet.
      case 'openSource':
        return hasPublicSource;
      // A frame or motor (a CAD model, no board) has its teardown part list
      // and exploded drawing in the Specs chapter, like a board's art behind
      // its spec table, so there is no separate Teardown chapter.
      case 'teardown':
        return Boolean(content.teardown) && frameViewerSrcs.length === 0;
      case 'specs':
        return content.specs.length > 0;
      // Only with data for the chosen version: an empty chapter is noise.
      case 'testing':
        return testingFigure !== null;
      case 'thermal':
        return thermal !== null;
      case 'inTheBox':
        return content.inTheBox.length > 0 || Boolean(content.bundle);
      // The firmware credit needs no price, so it shows even while the
      // product is coming soon.
      case 'firmware':
        return (
          !content.bundle &&
          Boolean(content.firmware.project) &&
          content.firmware.project !== '-'
        );
      // Every editorial product has a public repo, so the chapter always exists
      // for them - the grid degrades to the "+ you" invitation when the GitHub
      // API is rate-limited.
      case 'contributors':
        return hasPublicSource;
      // Only when the feature is enabled AND the synced metafields carry at
      // least one rating, so a zero-review store shows no trace of it.
      case 'reviews':
        return Boolean(reviewAggregate);
      // Parts that belong to a build in content/builds.json, once buyable.
      case 'build':
        return builds.length > 0 && !soon;
      // A free-text chapter exists once it has words. Keyed by the chapter's
      // id, so several of them on one page stay distinct.
      case 'prose':
        return copy(proseKey(entry.id, 'body')) !== undefined;
      default:
        return false;
    }
  };

  /**
   * How each chapter type draws itself.
   *
   * The data model picks which of these run and in what order; it does not pick
   * how they look. `n` is the number `resolveChapters` assigned from position,
   * so it cannot drift from the render order. `title` is the studio's optional
   * override - absent, the designed title (inline `<em>` and all) stands.
   */
  // The teardown part list: the Teardown chapter's body on boards, the
  // Specs chapter's second block on the frame and motor.
  const teardownPinList = groupedPins.top.length > 0 && groupedPins.bottom.length > 0 ? (
            <div
              className={`teardown-sides${boardFlying ? ' is-locked' : ''}${
                pinsSwapping ? ' is-swapping' : ''
              }`}
              onMouseLeave={noHover ? undefined : clearHover}
            >
              <section className="teardown-side">
                <ul className="teardown-pins">
                  {groupedPins.top.map(renderPin)}
                </ul>
              </section>
              <section className="teardown-side">
                <ul className="teardown-pins">
                  {[...groupedPins.bottom, ...groupedPins.other].map(renderPin)}
                </ul>
              </section>
            </div>
          ) : (
            <div
              className={`teardown-sides${boardFlying ? ' is-locked' : ''}${
                pinsSwapping ? ' is-swapping' : ''
              }`}
              onMouseLeave={noHover ? undefined : clearHover}
            >
              <section className="teardown-side">
                <ul className="teardown-pins">
                  {[
                    ...groupedPins.top,
                    ...groupedPins.bottom,
                    ...groupedPins.other,
                  ].map(renderPin)}
                </ul>
              </section>
            </div>
          );

  const chapterNodes: Partial<
    Record<
      ChapterType,
      (n: string, title?: string, id?: string) => React.ReactNode
    >
  > = {
    /**
     * Beginner orientation. What the part IS in plain language, what else a
     * first build needs before it flies, and where it sits in the whole
     * drone. Per-product words live in `content/products/<handle>.json`
     * (`whatIsThis`); the framing strings are product-chrome copy. noMedia:
     * this chapter is a calm read, not a showpiece, and the placeholder
     * glyph would out-shout the words.
     */
    whatIsThis: (n, title) => {
      const wit = content.whatIsThis;
      if (!wit) return null;
      // The signal chain, in hero-scroll order. The product's own stage is
      // lit; stages we sell link their product page, the rest are plain.
      // This strip is the interface to the homepage story: same parts, same
      // order, one screen instead of one scroll.
      const chain: Array<{id: string; copy: string; to?: string}> = [
        {id: 'radio', copy: 'what_chain_radio'},
        {id: 'rx', copy: 'what_chain_receiver', to: '/products/openrx'},
        {id: 'fc', copy: 'what_chain_fc', to: '/products/openfc-lite'},
        {id: 'esc', copy: 'what_chain_esc', to: '/products/openesc'},
        {id: 'motors', copy: 'what_chain_motors', to: '/products/openmotor'},
        {id: 'frame', copy: 'what_chain_frame', to: '/products/openframe'},
      ];
      return (
        <Chapter
          id={WHAT_IS_THIS_ID}
          number={n}
          label="What is this"
          title={title}
          titleId="product-chrome.ch_what_is_this_title"
          noMedia={!content.video}
          media={
            content.video ? (
              // The go-to source: the maintainer's own explainer video for
              // this exact board type carries the depth; the chapter stays a
              // quick orientation.
              <WatchCard
                videoId={content.video.id}
                title={content.video.title}
                channel={content.video.channel}
              />
            ) : undefined
          }
        >
          <p className="chapter-body" {...prodEdit('whatIsThis.intro')}>
            {wit.intro}
          </p>
          <div className="what-chain" aria-label={copyText('product-chrome.what_chain_aria')}>
            {chain.map((c, i) => {
              const active = wit.chain === c.id;
              const chip =
                c.to && !active ? (
                  <Link
                    key={c.id}
                    prefetch="intent"
                    to={c.to}
                    className="what-chain-chip"
                  >
                    <Txt id={`product-chrome.${c.copy}`} />
                  </Link>
                ) : (
                  <span
                    key={c.id}
                    className={`what-chain-chip${active ? ' is-active' : ' is-plain'}`}
                    aria-current={active ? 'page' : undefined}
                  >
                    <Txt id={`product-chrome.${c.copy}`} />
                  </span>
                );
              return (
                <span key={c.id} className="what-chain-step">
                  {i > 0 ? (
                    <span className="what-chain-arrow" aria-hidden="true">
                      →
                    </span>
                  ) : null}
                  {chip}
                </span>
              );
            })}
          </div>
          {/* The "before this flies you also need" list moved out of the
              chapter (maintainer, 2026-08-12): that story belongs to a general
              FPV intro page, planned. The data stays in whatIsThis.needs
              for that page. */}
          {/* The homepage hero walks the whole machine part by part; this is
              the "zoom out" for the reader who wants the full picture. The
              hash opens the walkthrough ON this product's part (the hero
              maps `motors` to its singular beat id). */}
          <Link
            prefetch="intent"
            to={wit.chain ? `/#${wit.chain}` : '/'}
            className="what-home-link"
          >
            <Txt id="product-chrome.what_is_this_link_home" />
          </Link>
        </Chapter>
      );
    },
    /**
     * The whole quad this part goes into: the build card (one add for every
     * part we sell, size toggle when the part fits more than one build) and
     * the gear a first build still needs that we do not sell.
     */
    build: (n, title) => (
      <Chapter
        id="build"
        number={n}
        label="What you need to fly"
        title={title}
        titleId="product-chrome.ch_build_title"
        noMedia
        wide={
          <div className="build-chapter">
            {/* A model without a listing has no build of its own: offering
                the first build would sell its sibling's size. */}
            {!preview && !alternatives ? (
              <BuildWithThis
                builds={builds}
                selectedBuild={build?.id ?? null}
              />
            ) : null}
            <div className="build-chapter-bring">
              <Txt id="product-chrome.build_bring_label" as="p" className="build-chapter-bring-label" />
              <ul>
                {(['radio', 'video', 'power', 'tools', 'setup'] as const).map((k) => (
                  <li key={k}>
                    <Txt id={`product-chrome.build_bring_${k}`} />
                  </li>
                ))}
              </ul>
            </div>
          </div>
        }
      >
        <Txt id="product-chrome.build_intro" as="p" className="chapter-body" />
      </Chapter>
    ),
    /** What the board is published as: repos, license, latest commit. */
    openSource: (n, title) => (
      <Chapter
        number={n}
        label="Open for learning"
        title={title}
        titleId="product-chrome.ch_open_source_title"
        wideMedia
        noMedia
      >
        <div className="open-source-cards">
          {content.bundle ? (
            content.bundle.components.map((c) => {
              const repo = PRODUCT_CONTENT[c.handle]?.repoUrl;
              if (!repo) return null;
              return (
                <a
                  key={c.handle}
                  href={repo}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="open-source-card open-source-card--github"
                >
                  <span className="sr-only">{NEW_TAB_NOTE}</span>
                  <p className="open-source-card-label">{c.title}</p>
                  <Txt
                    id="product-chrome.os_card_repo_title"
                    as="p"
                    className="open-source-card-title"
                  />
                  <Txt
                    id="product-chrome.os_card_repo_sub_bundle"
                    as="p"
                    className="open-source-card-sub"
                  />
                </a>
              );
            })
          ) : (
            <>
              {/* Build-video bubble leads the row on products that have a
                  film, UNLESS the What-does-this-do chapter above already
                  plays it (no reason to sell the same video twice); those
                  pages fall through to the issues card like film-less ones. */}
              {content.video && !content.whatIsThis ? (
                <WatchCard
                  videoId={content.video.id}
                  title={content.video.title}
                  channel={content.video.channel}
                />
              ) : null}
              <a
                href={activeRepoUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="open-source-card open-source-card--github"
              >
                <span className="sr-only">{NEW_TAB_NOTE}</span>
                <Txt
                  id="product-chrome.os_card_study_label"
                  as="p"
                  className="open-source-card-label"
                />
                <Txt
                  id="product-chrome.os_card_repo_title"
                  as="p"
                  className="open-source-card-title"
                />
                {/* CAD products (the frame) have no schematic/PCB. */}
                <Txt
                  id={
                    content.teardown?.frameViewer
                      ? 'product-chrome.os_card_repo_sub_cad'
                      : 'product-chrome.os_card_repo_sub'
                  }
                  as="p"
                  className="open-source-card-sub"
                />
              </a>
              {content.video && !content.whatIsThis ? null : (
                <a
                  href={`${activeRepoUrl}/issues`}
                  target="_blank"
                  rel="noopener noreferrer"
                  // Watermark of the tool the design is iterated in: KiCad
                  // for boards, Onshape for the frame, same treatment as the
                  // GitHub and CERN cards.
                  className={`open-source-card ${
                    frameViewer
                      ? 'open-source-card--onshape'
                      : 'open-source-card--kicad'
                  }`}
                >
                  <Txt
                    id="product-chrome.os_card_issues_label"
                    as="p"
                    className="open-source-card-label"
                  />
                  <Txt
                    id="product-chrome.os_card_issues_title"
                    as="p"
                    className="open-source-card-title"
                  />
                  <Txt
                    id="product-chrome.os_card_issues_sub"
                    as="p"
                    className="open-source-card-sub"
                  />
                </a>
              )}
            </>
          )}
          {activeOshwaUid ? (
            // OSHWA-certified: lead with the open-hardware certification (links
            // the public cert page for this UID) and keep the CERN-OHL-S license
            // name on the sub-line - the certification attests the license, it
            // doesn't replace it.
            <a
              href={`https://certification.oshwa.org/${activeOshwaUid.toLowerCase()}.html`}
              target="_blank"
              rel="noopener noreferrer"
              className="open-source-card open-source-card--oshwa"
            >
              <span className="sr-only">{NEW_TAB_NOTE}</span>
              <OshwaMark
                uid={activeOshwaUid}
                title={`${copyText('product-chrome.oshwa_mark_title') ?? ''} ${activeOshwaUid}`}
                className="open-source-card-oshwa-mark"
              />
              <Txt
                id="product-chrome.os_card_oshwa_sub"
                as="p"
                className="open-source-card-sub open-source-card-sub--oshwa"
              />
            </a>
          ) : (
            <a
              href="https://ohwr.org/cern_ohl_s_v2.txt"
              target="_blank"
              rel="noopener noreferrer"
              className="open-source-card open-source-card--cern"
            >
              <span className="sr-only">{NEW_TAB_NOTE}</span>
              <Txt
                id="product-chrome.os_card_license_label"
                as="p"
                className="open-source-card-label"
              />
              <Txt
                id="product-chrome.os_card_license_title"
                as="p"
                className="open-source-card-title"
              />
              <Txt
                id="product-chrome.os_card_license_sub"
                as="p"
                className="open-source-card-sub"
              />
            </a>
          )}
          {/* The row's 4th card hands the reader to the org's contributing
              guide. It replaced the changelog / latest-commit slot
              (2026-08-12): a recruiting card beats a sha for the reader who
              got this far. */}
          <a
            href={CONTRIBUTING_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="open-source-card open-source-card--help"
          >
            <span className="sr-only">{NEW_TAB_NOTE}</span>
            <Txt
              id="product-chrome.os_card_help_label"
              as="p"
              className="open-source-card-label"
            />
            <Txt
              id="product-chrome.os_card_help_title"
              as="p"
              className="open-source-card-title"
            />
            <Txt
              id="product-chrome.os_card_help_sub"
              as="p"
              className="open-source-card-sub"
            />
          </a>
        </div>
        {/* One quiet mono link under the card row: the why behind the cards
            lives once, on /open-source, same idiom as the firmware chapter's
            "All firmware partners →". */}
        <div className="open-source-foot">
          <p className="open-source-story-link">
            <Link prefetch="intent" to="/open-source">
              <Txt id="product-chrome.os_link_story" />
            </Link>
          </p>
          <DownloadLinks downloads={content.downloads.filter((d) => d.href.startsWith(`${activeRepoUrl}/`))} />
        </div>
      </Chapter>
    ),
    /** What it is made of: board art or exploded frame, plus the pin map. */
    teardown: (n, title) => (
        <Chapter
          number={n}
          label="Teardown"
          title={title}
          titleId={
            frameViewer
              ? 'product-chrome.ch_teardown_title_frame'
              : 'product-chrome.ch_teardown_title'
          }
          textReveal={frameViewer ? undefined : textIn}
          // Board explorer + schematic viewer share one repo-scope outline,
          // tied by the lead line to the GitHub-repo card above: the chapter
          // IS the repo's contents. The frame (backdrop, no schematic) opts out.
          repoScope={!frameViewer}
          wide={
            schematicHandle ? (
              // No key: keep the viewer mounted across tier switches so it
              // swaps between warmed manifests + sheets instantly instead of
              // remounting and refetching. `handles` preloads every tier.
              <SchematicViewer
                handle={schematicHandle}
                handles={schematicHandles}
                inspectUrl={
                  activeBoardArt?.schematicUrl ?? activeBoardArt?.inspectUrl
                }
                // The teardown's hovered part lights up on the schematic too;
                // the viewer pages to the sheet that carries the symbol.
                highlightRefs={hoveredRefs}
              />
            ) : undefined
          }
          media={
            !frameViewer && activeBoardArt ? (
              // Key by product HANDLE (not src): stays mounted across TIER swaps
              // so it swaps between warmed boards instantly (no remount/refetch),
              // but REMOUNTS on a product switch (FC↔ESC↔RX) so the one-shot
              // fly-in re-arms and plays for the new board. `srcs` prefetches the
              // tiers up front.
              <>
                <BoardArt
                  key={product.handle}
                  src={activeBoardArt.src}
                  srcs={boardArtSrcs}
                  inspectUrl={activeBoardArt.inspectUrl}
                  layerFns={activeBoardArt.layers}
                  handle={product.handle}
                  componentsSrc={activeBoardArt.src.replace(
                    /board\.svg$/,
                    'components.json',
                  )}
                  highlightRefs={hoveredRefs}
                  highlightUnion={hoveredUnion}
                  highlightGroups={hoveredGroups}
                  onFlying={setBoardFlying}
                  onHighlightVisible={setHighlightVisible}
                />
                {/* Part tour: which component is lit + how far through the set.
                    Swipe the board sideways (or tap a part) to step. Each tick is
                    tappable to jump straight to that part. */}
                {isMobile && orderedParts.length ? (
                  <div className="board-part-tour">
                    <p className="board-part-tour-head" aria-live="polite">
                      <Txt
                        id="product-chrome.teardown_tour_heading"
                        as="span"
                        className="board-deck-name"
                      />
                      <Txt
                        id="product-chrome.teardown_tour_hint"
                        as="span"
                        className="board-deck-hint"
                      />
                    </p>
                    {/* Real, labelled, thumb-sized chips split into a top-side and
                        a bottom-side row - not one long scroller. Tap one to
                        spotlight that part on the board; each row scrolls for the
                        rest. */}
                    {[
                      {
                        key: 'top',
                        label: copyText('product-chrome.teardown_side_top'),
                        aria: copyText('product-chrome.teardown_side_top_aria'),
                        parts: partRows.top,
                      },
                      {
                        key: 'bottom',
                        label: copyText('product-chrome.teardown_side_bottom'),
                        aria: copyText(
                          'product-chrome.teardown_side_bottom_aria',
                        ),
                        parts: partRows.bottom,
                      },
                    ]
                      .filter((row) => row.parts.length)
                      .map((row) => (
                        <div
                          key={row.key}
                          className="board-part-chips"
                          aria-label={row.aria}
                        >
                          <span className="board-part-chips-side">{row.label}</span>
                          {row.parts.map((p, i) => {
                            const lit = partLit(p);
                            return (
                              <button
                                type="button"
                                key={p.name + i}
                                className={`board-part-chip${lit ? ' is-active' : ''}`}
                                aria-pressed={lit}
                                // Tap toggles: a lit chip whose box is on the
                                // visible face clears; otherwise (not lit, or
                                // lit but hidden under another layer) it
                                // (re)asserts and BoardArt flips to the part.
                                // Set-only left the spotlight stuck on until
                                // another chip was tapped.
                                onClick={() => {
                                  if (lit && highlightVisible) {
                                    clearHover();
                                    return;
                                  }
                                  setHoveredRefs([...p.refs]);
                                  setHoveredUnion(p.union);
                                  setHoveredGroups(p.groups);
                                }}
                              >
                                {/* Just the model/short name on the chip (e.g.
                                    "RP2354A"), not the whole descriptive sentence
                                    - split off anything after a dash/middot. */}
                                {p.name.split(/\s+[\u2014\u2013·-]\s+/)[0]}
                                {p.cost && p.cost !== '×1' ? (
                                  <span className="board-part-chip-qty">{p.cost}</span>
                                ) : null}
                              </button>
                            );
                          })}
                        </div>
                      ))}
                  </div>
                ) : null}
              </>
            ) : undefined
          }
        >
          {teardownPinList}
          {!frameViewer && activeBoardArt ? (
            <p className="teardown-render-note">
              {say('product-chrome.teardown_render_note', 'Render from the design files. Silkscreen may differ.')}
            </p>
          ) : null}
          {!frameViewer && activeBoardArt?.inspectUrl ? (
            <a
              className="board-art-inspect teardown-inspect"
              href={activeBoardArt.inspectUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              {copyText('product-chrome.teardown_inspect_cta')}
            </a>
          ) : null}
        </Chapter>
    ),
    /** What we measured on the bench: one card. The rest is in the testing workspace. */
    testing: (n, title) => (
      <Chapter
        id="testing"
        number={n}
        label="Testing"
        title={title}
        titleId="testing.chapter_title"
        noMedia
        wide={testingFigure ? <ProductCard card={testingFigure} /> : null}
      >
        {null}
      </Chapter>
    ),
    /** How hot it gets: the open thermal model for the selected board. */
    thermal: (n, title) =>
      thermal ? (
        <Chapter
          id="thermal"
          number={n}
          label="Thermal"
          title={title}
          titleId="esc-thermal.chapter_title"
          noMedia
          centered
        >
          <ClientEscThermal {...thermal} />
          <Txt id="esc-thermal.honesty" as="p" className="esc-thermal-note" />
        </Chapter>
      ) : null,
    /** What it measures. */
    specs: (n, title) => {
      const multi = sheet.columns.length > 1;
      return (
        <Chapter
          id={SPECS_ID}
          number={n}
          label="Specs"
          title={title}
          titleId="product-chrome.ch_specs_title"
          noMedia
          centered
        >
          <div
            className={`product-specs${frameViewer ? ' product-specs--drawing' : ''}`}
            data-drawing={frameViewer?.kind}
            ref={specsRef}
          >
            {frameViewer ? (
              // The frame or motor explodes behind the table, the CAD
              // counterpart of a board's art. No key on src: the canvas stays
              // mounted across tier switches and toggles between preloaded
              // models. A WebGL failure drops the (decorative) drawing only.
              <div className="specs-drawing" aria-hidden="true">
                <SceneErrorBoundary fallback={null}>
                  <ClientFrameViewer
                    src={frameViewer.src}
                    srcs={frameViewerSrcs}
                    inspectUrl={frameViewer.inspectUrl}
                    kind={frameViewer.kind}
                  />
                </SceneErrorBoundary>
              </div>
            ) : (
              <ProductSilhouette
                boardSrc={activeBoardArt?.src ?? null}
                imageSrc={silhouetteImage ?? null}
                target={specsRef}
              />
            )}
            {/* Phone: one version's column at a time, picked here (the table
                head that does this on a wide screen is hidden there). */}
            {multi ? (
              <div className="spec-sheet-switch" role="group" aria-label={say('product-chrome.compare_spec', 'Spec')}>
                {sheet.columns.map((col) => (
                  <button
                    key={col}
                    type="button"
                    className="spec-sheet-pick"
                    aria-pressed={col === activeTier}
                    onClick={() => pickTier(col)}
                  >
                    {variantDisplayName(product.handle, col)}
                  </button>
                ))}
              </div>
            ) : null}
            {/* Final values only, never a count-up: a buyer who reads or
                screenshots a spec must never see a wrong current or voltage. */}
            <table
              className={`spec-sheet${multi ? ' spec-sheet--multi' : ''}${
                sheet.columns.length > 2 ? ' spec-sheet--many' : ''
              }`}
            >
              {multi ? (
                <thead>
                  <tr>
                    <th scope="col">
                      <span className="sr-only">{say('product-chrome.compare_spec', 'Spec')}</span>
                    </th>
                    {sheet.columns.map((col) => (
                      <th
                        scope="col"
                        key={col}
                        className={col === activeTier ? 'is-active' : undefined}
                      >
                        <button
                          type="button"
                          className="spec-sheet-pick"
                          aria-pressed={col === activeTier}
                          onClick={() => pickTier(col)}
                        >
                          {variantDisplayName(product.handle, col)}
                        </button>
                      </th>
                    ))}
                  </tr>
                </thead>
              ) : null}
              <tbody>
                {sheet.rows.map((row) => (
                  <tr key={row.key}>
                    <th scope="row">{row.label}</th>
                    {row.values.map((value, i) => {
                      const col = sheet.columns[i];
                      return (
                        <td
                          key={col || i}
                          className={multi && col === activeTier ? 'is-active' : undefined}
                          // The studio edits the mirrored value, so a tersed
                          // cell is shown but not editable in place.
                          {...(specsEditable && value && row.raw[i] === value && row.paths[i]
                            ? prodEdit(`${row.paths[i]}.1`)
                            : {})}
                        >
                          {value ?? ''}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
            {content.specsNote ? (
              <p className="specs-note" {...prodEdit('specsNote')}>
                {content.specsNote}
              </p>
            ) : null}
            {frameViewer ? (
              <div className="specs-parts">
                <Txt
                  id="product-chrome.ch_teardown_title_frame"
                  as="h3"
                  className="specs-parts-title"
                />
                {teardownPinList}
              </div>
            ) : null}
          </div>
          {activePlugs.length ? (
            <PlugDiagrams
              plugs={activePlugs}
              editBase={plugsEditBase}
              edit={prodEdit}
              title={say('product-chrome.connectors_title', 'Plugs and pin order')}
            />
          ) : null}
          {/* Questions go to the community, well away from the buy box. */}
          {PRODUCT_CONTENT[product.handle] ? (
            <ProductDiscordRow product={product.title} />
          ) : null}
        </Chapter>
      );
    },
    /** What ships. */
    inTheBox: (n, title) => (
        <Chapter
          id={IN_THE_BOX_ID}
          number={n}
          label="In the box"
          title={title}
          noMedia
          titleId={
            content.bundle
              ? 'product-chrome.ch_in_the_box_title_bundle'
              : 'product-chrome.ch_in_the_box_title'
          }
        >
          {content.bundle ? (
            <Txt
              id="product-chrome.in_the_box_bundle_body"
              as="p"
              className="chapter-body"
            />
          ) : null}
          {mergedBox.length > 0 ? (
            <InTheBox
              items={mergedBox}
              image={boxImage}
              aside={isBoard ? <ProvenanceCard /> : null}
              renderItem={(it, i) => {
                // Rows past the shared list came from the active variant's
                // own additions; tag each field with the leaf it renders.
                const boxBase =
                  i < content.inTheBox.length
                    ? `inTheBox.${i}`
                    : `variants.${activeTier}.inTheBox.${i - content.inTheBox.length}`;
                return (
                  <>
                    {it.qty && it.qty !== '1×' ? (
                      <span
                        className="in-the-box-qty"
                        {...prodEdit(`${boxBase}.qty`)}
                      >
                        {it.qty}
                      </span>
                    ) : null}
                    <span
                      className="in-the-box-item"
                      {...prodEdit(`${boxBase}.item`)}
                    >
                      {it.item}
                    </span>
                  </>
                );
              }}
            />
          ) : null}
          {content.bundle ? (
            <div className="bundle-components">
              {content.bundle.components.map((c, ci) => (
                <Link
                  key={c.handle}
                  to={`/products/${c.handle}`}
                  prefetch="intent"
                  className="bundle-component-card"
                >
                  <p
                    className="bundle-component-title"
                    {...prodEdit(`bundle.components.${ci}.title`)}
                  >
                    {c.title}
                  </p>
                  <p
                    className="bundle-component-blurb"
                    {...prodEdit(`bundle.components.${ci}.blurb`)}
                  >
                    {c.blurb}
                  </p>
                  <p className="bundle-component-firmware">
                    {copyText('product-chrome.bundle_component_firmware_label')}{' '}
                    <span {...prodEdit(`bundle.components.${ci}.firmware`)}>
                      {c.firmware}
                    </span>
                  </p>
                  <Txt
                    id="product-chrome.bundle_component_more"
                    as="span"
                    className="bundle-component-more"
                    aria-hidden="true"
                  />
                </Link>
              ))}
            </div>
          ) : null}
          {isBoard && mergedBox.length === 0 ? <ProvenanceCard /> : null}
        </Chapter>
    ),
    /** The open firmware the board runs, and how to support its devs. */
    firmware: (n, title) => (
        <Chapter
          number={n}
          label="Firmware"
          title={title}
          titleId="product-chrome.ch_firmware_title"
          media={
            content.firmware.logo ? (
              /* Not loading="lazy": same reason as the contributor avatars,
                 a lazy image inside a content-visibility: auto chapter is
                 treated as far offscreen and never fetched. */
              <img
                className={
                  content.firmware.logoDark
                    ? 'firmware-logo firmware-logo--tile'
                    : 'firmware-logo'
                }
                src={content.firmware.logo}
                alt={`${content.firmware.project} ${copyText('product-chrome.firmware_logo_alt_suffix') ?? ''}`}
                decoding="async"
              />
            ) : undefined
          }
        >
          <div className="firmware-freedom">
            <p className="firmware-freedom-title">
              {say('product-chrome.firmware_freedom_title', 'Flash what you want')}
            </p>
            <p>
              {say(
                'product-chrome.firmware_freedom_body',
                'Ships with {project}. No activation, no locked bootloader. Reflashing keeps the 2-year warranty.',
                {project: content.firmware.project},
              )}
            </p>
            {/* One link row, the same as the support card under it. */}
            <p className="firmware-support-links">
              <Link prefetch="intent" to="/warranty">
                {say('product-chrome.firmware_freedom_link', 'Warranty')}
              </Link>
            {/* Flasher links: FC and ESC only. "Flash firmware" only for a
                tier whose firmware is published in the manifest
                (tierFirmwarePublished); the OpenESC links to its settings steps.
                Other tiers show "not available yet", except
                on the staging bench build, which offers every tier.
                /guides/flash has its own Permissions-Policy, so this is a
                full document load. */}
            {product.handle === 'openfc-lite' || product.handle === 'openesc' ? (
              <>
                <Link to={product.handle === 'openesc' ? '/guides/flash-openesc/connect' : '/guides/flash-openfc/boot-mode'}>
                  {say('product-chrome.firmware_guide', '{project} guide', {project: content.firmware.project})}
                </Link>
                <Link
                  prefetch="none"
                  reloadDocument
                  to={`/guides/flash${flashBoardKey(product.handle, activeTier) ? `?board=${flashBoardKey(product.handle, activeTier)}` : ''}`}
                >
                  {product.handle === 'openesc' ? (
                    say('product-chrome.firmware_esc_settings', 'Change ESC settings')
                  ) : tierFirmwarePublished(product.handle, activeTier) ? (
                    say('product-chrome.firmware_flash_link', 'Flash firmware')
                  ) : (
                    <StagingBenchText
                      normal={say('product-chrome.firmware_flash_unavailable', 'Firmware download: not available yet')}
                      bench={say('product-chrome.firmware_flash_link', 'Flash firmware')}
                    />
                  )}
                </Link>
              </>
            ) : null}
            </p>
          </div>
          <FirmwareSupport
            firmwareProject={content.firmware.project}
            firmwareUrl={content.firmware.projectUrl}
          />
        </Chapter>
    ),
    /**
     * Who built it. GitHub accounts with commits on the product's repos,
     * streamed in deferred. The grid always closes with a "+ you" tile pointing
     * at Discord (talk before touching files); when GitHub rate-limits the
     * fetch the chapter still renders with just that invitation.
     */
    contributors: (n, title) => (
        <Chapter
          number={n}
          label="Contributors"
          title={title}
          titleId="product-chrome.ch_contributors_title"
          noMedia
        >
          {/* No prose above the grid; the how-and-why lives once, on the
              org contributing guide. The button sits to the grid's right - the
              row of people ends in the door you walk through to join them. */}
          <div className="contributors-row">
            <Suspense fallback={<ContributorGridSkeleton />}>
              <Await
                resolve={contributors}
                errorElement={<ContributorGrid contributors={[]} />}
              >
                {(list) => (
                  <ContributorGrid
                    contributors={orderByCredits(list ?? [], content.credits)}
                    lead={content.credits?.[0]}
                  />
                )}
              </Await>
            </Suspense>
            <a
              href={CONTRIBUTING_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="contributors-cta-btn"
            >
              <Txt id="product-chrome.contributors_link_contribute" />
            </a>
          </div>
        </Chapter>
    ),
    /**
     * Published product ratings from the catalog, own markup (no widget).
     */
    reviews: (n, title) => {
      // `present` already ruled this out, but the aggregate is read half a
      // dozen times below and the compiler wants the narrowing spelled out.
      if (!reviewAggregate) return null;
      return (
        <Chapter
          id="reviews"
          number={n}
          label="Reviews"
          title={title}
          titleId="product-chrome.ch_reviews_title"
          noMedia
        >
          {/* The aggregate is catalog data, so the framing sentence marks its
              slots with `{average}`, `{count}` and `{ratings}` and stays one
              editable string. */}
          <p className="chapter-body" {...editAttrs('product-chrome.reviews_intro')}>
            {(copyText('product-chrome.reviews_intro') ?? '')
              .replace('{average}', reviewAggregate.value.toFixed(1))
              .replace('{count}', String(reviewAggregate.count))
              .replace(
                '{ratings}',
                copyText(
                  reviewAggregate.count === 1
                    ? 'product-chrome.reviews_rating_one'
                    : 'product-chrome.reviews_rating_many',
                ) ?? '',
              )}
          </p>
          <ReviewPolicy />
          <ReviewItems reviews={reviews} />
          <p className="review-more">
            <Link prefetch="intent" to="/reviews">{say('product-chrome.reviews_all_link', 'All reviews')}</Link>
          </p>
        </Chapter>
      );
    },
    /**
     * The generic type. Everything it says comes from the copy store, so the maintainer
     * can add as many as he likes without a code change.
     */
    prose: (n, title, id) => {
      const titleId = proseKey(id, 'title');
      // A missing title must leave no heading at all. `<Txt>` renders nothing
      // for an absent key, but the element is still truthy, so Chapter would
      // draw an empty <h2>.
      const heading =
        title ??
        (copy(titleId) === undefined ? null : <Txt id={titleId} as="span" />);
      return (
        <Chapter number={n} label="Free text" title={heading} noMedia>
          <Txt id={proseKey(id, 'body')} as="p" className="chapter-body" />
        </Chapter>
      );
    },
  };

  return (
    <div className="product-page">
      <script
        type="application/ld+json"

        dangerouslySetInnerHTML={{__html: JSON.stringify(productJsonLd)}}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify(
            buildBreadcrumbJsonLd([
              {name: 'OpenDrone', path: '/'},
              {name: 'Products', path: '/products'},
              {name: product.title, path: `/products/${product.handle}`},
            ]),
          ),
        }}
      />
      {/* === HERO: gallery left, copy + sticky buy module right === */}
      <section className="product-hero">
        <div className="product-hero-gallery-col">
          <div
            className={`product-hero-media${
              galleryImages.length && imagesAreRenders(product.handle) ? ' is-render' : ''
            }`}
          >
            {galleryImages.length && imagesAreRenders(product.handle) ? (
              <span className="render-chip">{say('product-chrome.render_chip', 'Render')}</span>
            ) : null}
            <ProductGallery
              images={galleryImages}
              activeImageId={activeImageId}
              emptyFallback={
                <ProductGhostTile type={product.productType} title={product.title} />
              }
            />
          </div>
        </div>

        <div className="product-hero-copy">
          <h1 className="product-hero-name">{title}</h1>
          {subtitle ? (
            <p
              className="product-hero-sub"
              {...prodEdit(
                activeSecond?.subtitle
                  ? `variants.${activeTier}.bySecond.${secondKey}.subtitle`
                  : activeVariant?.subtitle
                    ? `variants.${activeTier}.subtitle`
                    : 'subtitle',
              )}
            >
              {subtitle}
            </p>
          ) : null}
          <CartPlacementProvider value="buy_box">
          <div className="buy-rail">
            {railLadder}
            {secondOption && !soon && !flatPicker ? (
              <ProductForm
                optionsOnly
                productOptions={productOptions}
                selectedVariant={selectedVariant}
                hideOptionNames={content.optionAxis ? [content.optionAxis] : undefined}
                optionOrder={content.secondAxis && content.secondOrder ? {[content.secondAxis]: content.secondOrder} : undefined}
                optionHints={secondHints}
              />
            ) : null}
            {railBuyModule}
            <div ref={setRailSentinel} className="buy-rail-sentinel" aria-hidden="true" />
          </div>
          </CartPlacementProvider>
          <ul
            className="trust-chips"
            aria-label={copyText('product-chrome.trust_chips_aria')}
          >
            {hasPublicSource ? (
              <li>
                <Link
                  to="/open-source"
                  prefetch="viewport"
                  className="trust-chip trust-chip-link"
                >
                  {say('product-chrome.trust_chip_open_source', 'Open Source')}
                </Link>
              </li>
            ) : null}
            {activeOshwaUid ? (
              <li>
                <a
                  href={`https://certification.oshwa.org/${activeOshwaUid.toLowerCase()}.html`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="trust-chip trust-chip-oshwa trust-chip-link"
                  title={`${copyText('product-chrome.oshwa_mark_title') ?? ''} ${activeOshwaUid}`}
                >
                  <span className="sr-only">{NEW_TAB_NOTE}</span>
                  <img
                    src="/logos/oshwa.svg"
                    alt=""
                    aria-hidden="true"
                    className="trust-chip-oshwa-mark"
                  />
                  {say('product-chrome.trust_chip_oshwa', 'OSHWA certified')}
                </a>
              </li>
            ) : null}
          </ul>

          {/* The compact bar, portaled to <body> so the fixed overlay escapes
              the hero's stacking context. Coming soon: the chips alone. */}
          {railPinned && !alternatives && !footerInView && typeof document !== 'undefined'
            ? createPortal(
                <CartPlacementProvider value="sticky_bar">
                <div
                  className={`buy-rail is-pinned${railMobile ? ' is-mobile' : ''}${soon ? ' is-ladderonly' : ''}${
                    asideType !== 'closed' ? ' is-suppressed' : ''
                  }`}
                  style={railBox && !railMobile ? {right: railBox.right} : undefined}
                >
                  {secondOption && !soon && !flatPicker ? (
                    <div className="buy-rail-chips">
                      {railLadderPinned}
                      <OptionChips
                        option={secondOption}
                        order={content.secondOrder}
                        product={product.handle}
                      />
                    </div>
                  ) : (
                    railLadderPinned
                  )}
                  {soon ? null : railBuyModule}
                </div>
                </CartPlacementProvider>,
                document.body,
              )
            : null}
        </div>
      </section>

      {/* === Chapters, in the order `content/chapters.json` puts them === */}
      {buyingOrder(resolveChapters(product.handle, present)).map((c) => (
        <Fragment key={c.id}>
          {chapterNodes[c.type]?.(c.number, c.title, c.id)}
        </Fragment>
      ))}

      {!preview && !alternatives ? (
        <RelatedProducts
          recommendations={recommendations}
          builds={BUILDS}
          page={{handle: product.handle, sku: selectedVariant?.sku}}
        />
      ) : null}

      {rootData?.company ? (
        <details className="product-safety" id="product-safety">
          <summary><Txt id="product-chrome.gpsr_heading" /></summary>
          <GpsrBlock
            compact
            company={rootData.company}
            productTitle={
              catalogAxisValue && isInternalSku(product.handle, catalogAxisValue)
                ? `${product.title} ${variantDisplayName(product.handle, catalogAxisValue)}`
                : product.title
            }
            sku={shownSku}
            kind={safetyKind(product.handle)}
            brand={thirdPartyBrand(product.vendor)}
            country={rootData.visitorCountry ?? null}
            registrations={registrationNumbers(rootData.visitorCountry ?? null)}
          />
        </details>
      ) : null}
      <ChatFpvWidget src={chatfpvWidgetSrcVariant} handoff={chatfpvHandoff} />
    </div>
  );
}
