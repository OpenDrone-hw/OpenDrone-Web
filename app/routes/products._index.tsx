import type {Route} from './+types/products._index';
import {useEffect, useMemo, useState} from 'react';
import {useAutoAnimate} from '@formkit/auto-animate/react';
import {SlidersHorizontal, X} from 'lucide-react';
import type {ShouldRevalidateFunctionArgs} from 'react-router';
import type {ReactNode} from 'react';
import {Form, Link, useLoaderData, useRouteLoaderData, useSearchParams} from 'react-router';
import type {RootLoader} from '~/root';
import {ProductItem, type ProductQuickAdd} from '~/components/ProductItem';
import {EarlyBirdNote, anyEarlyPrice} from '~/components/EarlyPriceCue';
import type {MoneyV2, ProductCardFragment} from '~/lib/product-shapes';
import {toCards} from '~/lib/catalog';
import {CAMPAIGN} from '~/lib/catalog-client';
import {campaignSkus} from '~/lib/preorder-campaign';
import {FAMILIES} from '~/lib/families';
import {buildOf, parseBuilds} from '~/lib/build-recommendations';
import buildsJson from '../../content/builds.json';
import {buildSeoMeta, SITE_ORIGIN} from '~/lib/seo';
import {EmptyState} from '~/components/EmptyState';
import {
  PRODUCT_CONTENT,
  columnSpecs,
  hiddenWhileSoldOut,
  isConceptFor,
  shipMonth,
  variantDisplayName,
} from '~/lib/product-content';
import {announcedProduct, stockShipsTo} from '~/lib/sales-model';
import {datedShipText, useGeoShipLine} from '~/components/ShipChip';
import {useRoadmapStatusResolver} from '~/lib/coming-soon';
import {Txt} from '~/components/Txt';
import {copyText, editAttrs} from '~/lib/copy';
import {helpText, normalise, sizes, termWords} from '~/lib/catalog-search';
import '../styles/routes/plp.css';

/**
 * The term-bearing meta string carries a `{term}` token rather than being
 * assembled from fragments, so the whole sentence stays editable as one.
 */
function withTerm(id: string, fallback: string, term: string): string {
  return (copyText(id) ?? fallback).replace('{term}', term);
}

export const meta: Route.MetaFunction = ({location}) => {
  const term = new URLSearchParams(location.search).get('q')?.trim() ?? '';
  return buildSeoMeta({
    title: term
      ? withTerm('collections-all.meta_title_term', 'Search results for "{term}"', term)
      : copyText('collections-all.meta_title') ?? 'All Products',
    description: copyText('collections-all.meta_description') ?? '',
    type: 'product',
    url: `${SITE_ORIGIN}${location.pathname}`,
    robots: term ? 'noindex,follow' : undefined,
  });
};

/** Browsing filters use the loaded catalog; mutations and refresh still revalidate. */
export function shouldRevalidate({currentUrl, nextUrl, formMethod, defaultShouldRevalidate}: ShouldRevalidateFunctionArgs) {
  if (formMethod && formMethod.toUpperCase() !== 'GET') return defaultShouldRevalidate;
  if (currentUrl.pathname !== nextUrl.pathname || currentUrl.search === nextUrl.search) return defaultShouldRevalidate;
  const serverParams = (url: URL) => {
    const params = new URLSearchParams(url.search);
    for (const key of ['q', 'type', 'sale', 'sort', 'build', 'stack', 'ships', 'cursor', 'direction']) params.delete(key);
    params.sort();
    return params.toString();
  };
  return serverParams(currentUrl) !== serverParams(nextUrl) ? defaultShouldRevalidate : false;
}

/**
 * Sidebar order for the known families (app/lib/families.ts, shared with
 * the header chips), then the two catch-all buckets. A family present in
 * the catalog but not listed here labels itself at the end of the rail, so
 * nothing is silently dropped. The family is catalog data; only the
 * heading is copy.
 */
const CATEGORY_ORDER: Array<{type: string; copyId: string}> = [
  ...FAMILIES.map((f) => ({type: f.type, copyId: f.copyId})),
  {type: 'Bundle', copyId: 'collections-all.category_bundle'},
  {type: 'Accessory', copyId: 'collections-all.category_accessory'},
];

/** Sort options for the toolbar dropdown. `featured` is the default: the
 *  families in sidebar order (boards first, accessories last), newest first
 *  inside each. `newest` is the loader's CREATED_AT-desc fetch order.
 *  `label` is the fallback for a missing copy key. */
const SORT_OPTIONS: Array<{value: string; copyId: string; label: string}> = [
  {value: 'featured', copyId: 'collections-all.sort_featured', label: 'Featured'},
  {value: 'newest', copyId: 'collections-all.sort_newest', label: 'Newest'},
  {value: 'price-asc', copyId: 'collections-all.sort_price_asc', label: 'Price: low to high'},
  {value: 'price-desc', copyId: 'collections-all.sort_price_desc', label: 'Price: high to low'},
  {value: 'name-asc', copyId: 'collections-all.sort_name_asc', label: 'Name: A–Z'},
  {value: 'name-desc', copyId: 'collections-all.sort_name_desc', label: 'Name: Z–A'},
];

export async function loader({request, context}: Route.LoaderArgs) {
  const term = String(new URL(request.url).searchParams.get('q') || '').trim();
  // The catalog is one small JSON document; the whole of it renders here
  // and the URL filters/sorts it client-side, so the page is one
  // shareable browse hub that lists every model on its own card. The
  // search term filters the same cards.
  const catalog = await context.catalog.forBuyer();
  // The one fixed ship date of the campaign, the stack's paid batch, for
  // the "Ships late Nov 2026" filter chip.
  // A buyer outside the stock region (`paidRegions`) has no paid stock
  // batch: no chip, as /preorder drops the stack lane.
  const stackShips =
    !stockShipsTo(context.catalog.region)
      ? null
      : (Object.values(CAMPAIGN.skus)
          .flatMap((entry) => entry.batches)
          .find((batch) => batch.paid && batch.ships?.trim())
          ?.ships?.trim() ?? null);
  return {
    products: toCards(catalog),
    term,
    stackShips,
  };
}

type CatalogProduct = ProductCardFragment;

/** One browse card - a single product, or one model/tier of a product line. */
type Card = {
  key: string;
  product: CatalogProduct;
  title: string;
  /** What the search box matches against: title, tier, handle, type. */
  searchText: string;
  to: string;
  price: MoneyV2;
  /** `price` is the cheapest of several variant prices: the card says "from". */
  priceFrom?: boolean;
  /** The tier's own variant image, so each size card shows its real board
   *  instead of falling back to the product's featuredImage. */
  image?: CatalogProduct['featuredImage'];
  onSale: boolean;
  /** A product line whose every tier is still coming soon - shown as a
   *  greyed, non-clickable teaser rather than a buyable card. */
  comingSoon?: boolean;
  /** A tier not in production (`paused` in its product file). */
  paused?: boolean;
  /** Hover quick-add: this card's own hand-off link. */
  quickAdd?: ProductQuickAdd;
  /** Build size from content/builds.json ('3-inch', '5-inch'), or null
   *  for a part that fits both. */
  build: string | null;
  /** Stack mounting of a flight controller or ESC tier ('20x20', '30x30'),
   *  null for every other part. */
  mount: string | null;
  /** The card's unit ships on a date (true: paid stock, or an accessory
   *  riding a dated batch), waits for a funding target (false), or has no
   *  preorder campaign (null). See {@link datedOf}. */
  paidStock: boolean | null;
};

/** A tier value that names a stack mounting ("20×20") as its filter key. */
function mountOf(value: string): string | null {
  const m = normalise(value).match(/^(20x20|30x30)$/);
  return m ? m[1] : null;
}
const STACK_SIZES = ['20x20', '30x30'];

/** Whether a card's unit ships on a date (paid stock, or an accessory that
 *  ships with a dated batch), waits for a funding target, or has no
 *  campaign (null). */
function datedOf(campaign: {paidStock: boolean; shipsOnTarget?: boolean; shipsWith?: string} | null | undefined): boolean | null {
  if (!campaign) return null;
  return campaign.shipsWith ? !campaign.shipsOnTarget : campaign.paidStock;
}

const num = (m?: MoneyV2 | null) => (m ? parseFloat(m.amount) || 0 : 0);

/** Campaign compare prices are planned future steps, not previous sale
 *  prices, for every SKU `content/preorders.json` lists, open or closed. */
const CAMPAIGN_SKUS = new Set(campaignSkus(CAMPAIGN));
const saleVariant = (v: CatalogProduct['variants']['nodes'][number]) =>
  !v.campaign && !(v.sku && CAMPAIGN_SKUS.has(v.sku)) && num(v.compareAtPrice) > num(v.price);
const productOnSale = (p: CatalogProduct) => p.variants.nodes.some(saleVariant);

/** The Shopify variant carrying a given option value (e.g. Model = "Gemini"),
 *  so a tier card shows its real price/sale even though the tiers themselves
 *  come from the editorial source of truth. */
function variantFor(p: CatalogProduct, options: URLSearchParams) {
  const keys = [...options];
  const clean = (s: string) => s.trim().toLowerCase();
  return p.variants.nodes.find((v) =>
    keys.every(([name, value]) =>
      v.selectedOptions.some((o) => clean(o.name) === clean(name) && clean(o.value) === clean(value)),
    ),
  );
}

/**
 * Join a product title with a tier value without stuttering - "OpenFC Lite" +
 * "20×20" → "OpenFC Lite 20×20", while "OpenRX" + "Gemini" → "OpenRX Gemini"
 * and "OpenFC Lite" + "Lite" → "OpenFC Lite" (drops the repeated word).
 */
function joinTitle(title: string, value: string): string {
  const tWords = title.split(/\s+/);
  const vWords = value.split(/\s+/);
  let i = 0;
  while (
    i < vWords.length &&
    tWords.length > 0 &&
    tWords[tWords.length - 1].toLowerCase() === vWords[i].toLowerCase()
  ) {
    tWords.pop();
    i++;
  }
  const rest = vWords.slice(i).join(' ');
  return rest ? `${title} ${rest}` : title;
}

const BUILDS = parseBuilds(buildsJson);

function matchesTerm(haystack: string, term: string): boolean {
  const words = termWords(term);
  if (!words.length) return true;
  const hay = sizes(normalise(haystack));
  return words.every((w) => hay.includes(w));
}

/** The words that name what a card is: its product, handle and family. */
function familyTextOf(product: ProductCardFragment): string {
  return sizes(
    normalise(
      [
        product.title,
        product.handle,
        product.productType,
        PRODUCT_CONTENT[product.handle]?.family,
      ]
        .filter(Boolean)
        .join(' '),
    ),
  );
}

/**
 * A search word that names a product family ("motor", "esc", "receiver")
 * keeps only the cards of that family: "5 inch motor" lists the 5" motor,
 * not the ESC whose spec table mentions a motor and a 5" frame. Words that
 * name no family (sizes, specs such as "BEC") narrow nothing.
 */
function narrowToFamily<T extends {title: string; product: ProductCardFragment}>(
  list: T[],
  term: string,
): T[] {
  const words = termWords(term);
  const familyWords = words.filter((w) => list.some((c) => familyTextOf(c.product).includes(w)));
  if (!familyWords.length) return list;
  return list.filter((c) => {
    const own = `${sizes(normalise(c.title))} ${familyTextOf(c.product)}`;
    return familyWords.every((w) => own.includes(w));
  });
}

/**
 * Searches for things this shop does not sell, or sizes it does not make,
 * get a plain answer above the results instead of a bare "Nothing found".
 * `surface` lists cards (`handle:option value`) worth showing when nothing
 * else matches. The texts live in content/copy/collections-all.json.
 */
const SEARCH_HELP: Array<{match: RegExp; copyId: string; surface?: string[]}> = [
  {
    match: /\b(?:whoops?|tinywhoops?|tiny|micro|1s|65\s*mm|75\s*mm|65mm|75mm)\b/,
    copyId: 'collections-all.help_whoop',
    surface: ['openrx:Lite'],
  },
  {
    match:
      /\b(?:goggles?|dji|o3|o4|avata|radio|remote|transmitter|walksnail|hdzero|vtx|camera|bind|binding|elrs|expresslrs|(?<!flight\s)controllers?)\b/,
    copyId: 'collections-all.help_video_radio',
  },
  {
    match: /\b(?:spares?|replacements?|repairs?|arms?|crash(?:ed|es)?|broken)\b/,
    copyId: 'collections-all.help_spare',
  },
  {
    match: /\b(?:[6-9]|1[0-9])\s*(?:inch|in)\b|\blong\s*range\b|\blr\b|cinelifter/,
    copyId: 'collections-all.help_size',
  },
  {match: /\bgps\b/, copyId: 'collections-all.help_gps'},
];

function searchHelpFor(term: string) {
  if (!term) return null;
  const t = helpText(term);
  return SEARCH_HELP.find((h) => h.match.test(t)) ?? null;
}

/**
 * How well a card answers the search term, lower is better: the card's own
 * name equal to the term, then every word in its name, then every word in
 * its handle or family, then a match on specs and keywords only. Searching
 * "OpenRX" or "receiver" lists the receivers before the flight controller
 * whose spec table mentions a receiver.
 */
function termRelevance(card: {title: string; product: ProductCardFragment}, term: string): number {
  const words = termWords(term);
  if (!words.length) return 0;
  const name = sizes(normalise(card.title));
  if (name === words.join(' ')) return 0;
  if (words.every((w) => name.includes(w))) return 1;
  const family = sizes(
    normalise(
      [
        card.product.title,
        card.product.handle,
        card.product.productType,
        PRODUCT_CONTENT[card.product.handle]?.family,
      ]
        .filter(Boolean)
        .join(' '),
    ),
  );
  if (words.every((w) => name.includes(w) || family.includes(w))) return 2;
  return 3;
}

/** A tier's spec values: the shared table with the tier's rows replacing
 *  (or, when null, removing) the shared row of the same key, so a 20x20 card
 *  does not match on the 30x30 board's mount pattern. */
function tierSpecValues(
  base: Array<[string, string]>,
  overrides: Array<[string, string | null]> | undefined,
): string[] {
  const table = new Map<string, string | null>(base);
  for (const [k, v] of overrides ?? []) table.set(k, v);
  // Label and value both, so "BEC" or "telemetry" finds the boards that
  // list one. A row whose value is "None" is not a match for its label.
  return [...table.entries()].flatMap(([k, v]) =>
    v && !/^none$/i.test(v.trim()) ? [k, v] : [],
  );
}

/** What a card is searched on: names, family, firmware and spec rows. */
function searchTextFor(p: ProductCardFragment, value = '', second?: string): string {
  const content = PRODUCT_CONTENT[p.handle];
  const tier = value ? content?.variants?.[value] : undefined;
  // A labelled tier is searched by its label only.
  return [
    p.title,
    tier?.label ? '' : value,
    tier?.label,
    second && tier?.bySecond?.[second]?.name,
    p.handle,
    p.productType,
    content?.family,
    content?.firmware?.project,
    ...(content?.keywords ?? []),
    ...(tier?.keywords ?? []),
    ...tierSpecValues(content ? columnSpecs(content, tier ? value : '', second) : [], undefined),
  ]
    .filter(Boolean)
    .join(' ');
}

export default function ProductsIndex() {
  const {products, stackShips: campaignShips} = useLoaderData<typeof loader>();
  // A closed shop offers no ship date, so no "Ships late Nov 2026" filter either.
  const stackShips = useRouteLoaderData<RootLoader>('root')?.shopOpen ? campaignShips : null;
  // The batch 1 chip reads the visitor's short line, as the bar does on phones.
  const geoChip = useGeoShipLine(true);
  const [searchParams, setSearchParams] = useSearchParams();
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [gridRef, animateGrid] = useAutoAnimate<HTMLDivElement>({
    duration: 180,
    easing: 'ease-out',
    // Keep the preference live when it changes with the page open.
    disrespectUserMotionPreference: true,
  });
  useEffect(() => {
    const preference = window.matchMedia('(prefers-reduced-motion: reduce)');
    const sync = () => animateGrid(!preference.matches);
    sync();
    preference.addEventListener('change', sync);
    return () => preference.removeEventListener('change', sync);
  }, [animateGrid]);
  const term = searchParams.get('q')?.trim() ?? '';
  const activeType = searchParams.get('type');
  const onlySale = searchParams.get('sale') === '1';
  const activeBuild = searchParams.get('build');
  const activeStack = searchParams.get('stack');
  const activeShips = searchParams.get('ships');
  const sort = searchParams.get('sort') || 'featured';

  // Expand each product into one card per purchasable model (skipping
  // coming-soon tiers); single products / bundles / accessories get one card.
  // Products arrive newest-first, so card order is newest-first by default.
  const roadmapStatus = useRoadmapStatusResolver();
  const cards = useMemo<Card[]>(() => {
    const out: Card[] = [];
    for (const p of products) {
      // Planned / in-progress products have no settled tiers or renders to
      // list; they live on /roadmap and their concept plate only.
      if (isConceptFor(p.handle, roadmapStatus(p.handle))) continue;
      // Resold parts that cannot be bought yet stay off the grid.
      if (hiddenWhileSoldOut(p)) continue;
      const content = PRODUCT_CONTENT[p.handle];
      const axis = content?.optionAxis;
      const allTiers =
        axis && content?.variants ? Object.entries(content.variants) : [];
      const liveTiers = allTiers.filter(([, v]) => !v.comingSoon);
      // Announced in its product file (`idea`, `development`): listed, never
      // sold from the list (sales-model.ts).
      const announced = announcedProduct(content);
      if (axis && liveTiers.length > 0 && !announced) {
        for (const [value, tier] of liveTiers) {
          const options = new URLSearchParams([[axis, value]]);
          let searchText = searchTextFor(p, value);
          let display = value;
          if (term && content?.secondAxis && tier.bySecond) {
            // Search each winding separately so a KV from one cannot match the other's cell count.
            const matches = Object.keys(tier.bySecond).filter((key) =>
              matchesTerm(searchTextFor(p, value, key), term),
            );
            searchText = matches.length ? searchTextFor(p, value, matches[0]) : '';
            if (matches.length === 1) {
              options.set(content.secondAxis, matches[0]);
              display = [value, matches[0]].join(' / ');
            }
          }
          const sv = variantFor(p, options);
          // A winding the catalog does not sell gets no card of its own.
          if (options.has(content?.secondAxis ?? '') && !sv) continue;
          const paused = Boolean(tier.paused);
          // The card shows the offer its cart button sells: an in-stock board
          // at its in-stock price; the cart moves it to the pre-order when the
          // order also holds a March item (settleOffers).
          const offer = sv;
          const price = offer?.price ?? p.priceRange.minVariantPrice;
          out.push({
            key: `${p.handle}:${value}`,
            product: p,
            title: joinTitle(p.title, variantDisplayName(p.handle, display)),
            searchText,
            build: buildOf(BUILDS, sv?.sku),
            mount: mountOf(value),
            paidStock: datedOf(offer?.campaign),
            to: `/products/${p.handle}?${options}`,
            price,
            image: sv?.image ?? p.featuredImage,
            onSale: !paused && (sv ? saleVariant(sv) : productOnSale(p)),
            paused,
            // A second option axis (the motor's 4S or 6S winding) is the
            // buyer's choice on the product page, never a silent default.
            quickAdd: offer && !content?.secondAxis && !paused
              ? {
                  href: offer.cartAddUrl,
                  available: Boolean(offer.availableForSale),
                }
              : undefined,
          });
        }
      } else {
        // A line whose every tier is still coming soon (e.g. OpenFC) is an
        // unreleased teaser - show it greyed and non-clickable, not buyable.
        const comingSoon = allTiers.length > 0 || announced;
        // Quick-add only when there is genuinely ONE variant - a future
        // multi-option accessory must send the buyer to the PDP to choose.
        const onlyVariant =
          p.variants.nodes.length === 1 ? p.variants.nodes[0] : undefined;
        const firstVariant = onlyVariant;
        out.push({
          key: p.handle,
          product: p,
          title: p.title,
          searchText: searchTextFor(p),
          // A prop set or strap named in a build belongs to that size.
          build: firstVariant ? buildOf(BUILDS, firstVariant.sku) : null,
          mount: null,
          paidStock: datedOf(p.variants.nodes.find((v) => v.campaign)?.campaign),
          to: `/products/${p.handle}`,
          price: p.priceRange.minVariantPrice,
          priceFrom:
            num(p.priceRange.maxVariantPrice) > num(p.priceRange.minVariantPrice),
          onSale: comingSoon ? false : productOnSale(p),
          comingSoon,
          quickAdd:
            !comingSoon && firstVariant
              ? {
                  href: firstVariant.cartAddUrl,
                  available: Boolean(firstVariant.availableForSale),
                }
              : undefined,
        });
      }
    }
    return out;
  }, [products, roadmapStatus, term]);

  // Categories that hold at least one shown card, in editorial order then
  // any leftovers. Counting the cards, not the raw catalog, keeps a family
  // whose every product is hidden (unsellable, sold out) out of the rail.
  const categories = useMemo(() => {
    const present = new Set(cards.map((c) => c.product.productType || 'Other'));
    const out: Array<{value: string; label: ReactNode}> = CATEGORY_ORDER.filter(
      (c) => present.has(c.type),
    ).map((c) => ({
      value: c.type,
      label: <Txt id={c.copyId} />,
    }));
    for (const type of present) {
      if (!CATEGORY_ORDER.some((c) => c.type === type)) {
        // An unlisted family labels itself; only the "Other" catch-all is
        // our own word.
        out.push({
          value: type,
          label:
            type === 'Other' ? <Txt id="collections-all.category_other" /> : type,
        });
      }
    }
    return out;
  }, [cards]);

  const anyOnSale = useMemo(() => cards.some((c) => c.onSale), [cards]);

  // Filter (search term, category, sale), then sort. `newest` keeps the
  // loader's fetch order.
  const visible = useMemo(() => {
    let list = cards;
    if (term) list = narrowToFamily(list.filter((c) => matchesTerm(c.searchText, term)), term);
    if (activeType)
      list = list.filter((c) => (c.product.productType || 'Other') === activeType);
    if (onlySale) list = list.filter((c) => c.onSale);
    // A size-neutral part (receiver, accessory) fits either build.
    if (activeBuild) list = list.filter((c) => c.build === null || c.build === activeBuild);
    if (activeStack) list = list.filter((c) => c.mount === activeStack);
    if (activeShips === 'paid') list = list.filter((c) => c.paidStock === true);
    if (activeShips === 'target') list = list.filter((c) => c.paidStock === false);
    const sorted = [...list];
    switch (sort) {
      case 'price-asc':
        sorted.sort((a, b) => num(a.price) - num(b.price));
        break;
      case 'price-desc':
        sorted.sort((a, b) => num(b.price) - num(a.price));
        break;
      case 'name-asc':
        sorted.sort((a, b) => a.title.localeCompare(b.title));
        break;
      case 'name-desc':
        sorted.sort((a, b) => b.title.localeCompare(a.title));
        break;
      case 'newest':
        break; // already CREATED_AT desc from the loader
      default: {
        const rank = (c: (typeof sorted)[number]) => {
          const i = CATEGORY_ORDER.findIndex((o) => o.type === (c.product.productType || 'Other'));
          return i === -1 ? CATEGORY_ORDER.length : i;
        };
        sorted.sort((a, b) => rank(a) - rank(b));
      }
    }
    // With a search term and the default order, the best match leads and
    // the family order breaks ties (Array.sort is stable). A sort the buyer
    // picks (price, name, newest) is kept as picked.
    if (term && sort === 'featured') {
      const relevance = new Map(sorted.map((c) => [c.key, termRelevance(c, term)]));
      sorted.sort((a, b) => relevance.get(a.key)! - relevance.get(b.key)!);
    }
    return sorted;
  }, [cards, term, activeType, onlySale, activeBuild, activeStack, activeShips, sort]);

  // A plain answer for searches the catalog cannot meet (whoop sizes,
  // goggles, 7 inch), and the cards worth showing when nothing matched.
  const help = searchHelpFor(term);
  const surfaced = useMemo(
    () =>
      help?.surface && visible.length === 0
        ? cards.filter((c) => help.surface!.includes(c.key))
        : [],
    [help, visible.length, cards],
  );
  const shown = visible.length > 0 ? visible : surfaced;

  const setParam = (key: string, value: string | null) => {
    const next = new URLSearchParams(searchParams);
    if (value === null) next.delete(key);
    else next.set(key, value);
    ['cursor', 'direction'].forEach((k) => next.delete(k));
    setSearchParams(next, {preventScrollReset: true});
  };

  const filterLink = (
    key: string,
    label: ReactNode,
    active: boolean,
    onClick: () => void,
  ) => (
    <li key={key}>
      <button
        type="button"
        className={`catalog-filter${active ? ' is-active' : ''}`}
        aria-pressed={active}
        onClick={onClick}
      >
        {label}
      </button>
    </li>
  );

  const hasProducts = products.length > 0;
  // Keep the active filters when a new term is submitted: the form only
  // carries `q`, so the rest ride along as hidden fields.
  const carried = ['type', 'sale', 'sort', 'build', 'stack', 'ships'].filter((k) => searchParams.get(k));

  return (
    <div className="collection page-shell">
      <header className="page-header collection-header">
        <Txt id="collections-all.eyebrow" as="p" className="page-eyebrow max-sm:hidden" />
        {term ? (
          <h1 className="page-title is-results" {...editAttrs('collections-all.results_title')}>
            {withTerm('collections-all.results_title', 'Results for "{term}"', term)}
          </h1>
        ) : (
          <Txt id="collections-all.title" as="h1" className="page-title" />
        )}
        {/* The catalog is also the search page: the term filters the grid
            below, client-side over the catalog. Enter submits; the
            magnifier inside the field is the same submit for a pointer. */}
        {/* On a phone the header's search icon is the way in; the field
            shows here once a term is set, so the products sit higher. */}
        <Form
          method="get"
          action="/products"
          className={`catalog-search${term ? '' : ' max-sm:hidden'}`}
          role="search"
        >
          <div className="catalog-search-field">
            {carried.map((k) => (
              <input
                key={k}
                type="hidden"
                name={k}
                value={searchParams.get(k) ?? ''}
              />
            ))}
            <input
              className="search-input"
              key={term}
              defaultValue={term}
              name="q"
              placeholder={copyText('collections-all.search_placeholder')}
              aria-label={copyText('collections-all.search_placeholder')}
              type="search"
              enterKeyHint="search"
              {...editAttrs('collections-all.search_placeholder')}
            />
            <button
              type="submit"
              className="catalog-search-submit"
              aria-label={copyText('collections-all.search_submit') ?? 'Search'}
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <circle cx="11" cy="11" r="7" />
                <line x1="21" y1="21" x2="16.65" y2="16.65" />
              </svg>
            </button>
          </div>
        </Form>
      </header>

      {hasProducts ? (
        <div className="catalog-layout">
          {/* Left filter rail - category single-select + an on-sale toggle. */}
          <aside
            className="catalog-sidebar"
            aria-label={copyText('collections-all.filter_aria') ?? 'Filter products'}
          >
            <div className="catalog-filter-group">
              <Txt
                id="collections-all.filter_heading"
                as="h2"
                className="catalog-filter-head"
              />
              <ul className="catalog-filter-list">
                {filterLink(
                  'all',
                  <Txt id="collections-all.filter_all" />,
                  !activeType && !onlySale && !activeBuild && !activeStack && !activeShips,
                  () => {
                    const next = new URLSearchParams(searchParams);
                    next.delete('type');
                    next.delete('sale');
                    next.delete('build');
                    next.delete('stack');
                    next.delete('ships');
                    setSearchParams(next, {preventScrollReset: true});
                  },
                )}
                {anyOnSale &&
                  filterLink(
                    'on-sale',
                    <Txt id="collections-all.filter_on_sale" />,
                    onlySale,
                    () => setParam('sale', onlySale ? null : '1'),
                  )}
                {categories.map((c) =>
                  filterLink(c.value, c.label, activeType === c.value, () =>
                    setParam('type', activeType === c.value ? null : c.value),
                  ),
                )}
              </ul>
            </div>
            {/* Wide screens: the build, stack and shipping filters live in the
                rail too, so no Filters button repeats it (the phone keeps the
                button and its chip panel). */}
            <div className="catalog-filter-group catalog-filter-group--wide">
              <Txt id="collections-all.build_filter" as="h2" className="catalog-filter-head" />
              <ul className="catalog-filter-list">
                {BUILDS.builds.map((b) =>
                  filterLink(`build-${b.id}`, b.label, activeBuild === b.id, () =>
                    setParam('build', activeBuild === b.id ? null : b.id),
                  ),
                )}
              </ul>
            </div>
            <div className="catalog-filter-group catalog-filter-group--wide">
              <Txt id="collections-all.mount_filter" as="h2" className="catalog-filter-head" />
              <ul className="catalog-filter-list">
                {STACK_SIZES.map((size) =>
                  filterLink(`stack-${size}`, (copyText('collections-all.chip_stack') ?? '{size} stack').replace('{size}', size), activeStack === size, () =>
                    setParam('stack', activeStack === size ? null : size),
                  ),
                )}
              </ul>
            </div>
            {stackShips ? (
              <div className="catalog-filter-group catalog-filter-group--wide">
                <Txt id="collections-all.shipping_filter" as="h2" className="catalog-filter-head" />
                <ul className="catalog-filter-list">
                  {filterLink(
                    'ships-paid',
                    geoChip(stackShips) ??
                      datedShipText(stackShips) ??
                      (copyText('collections-all.chip_paid') ?? 'Ships {ships}').replace('{ships}', stackShips.replace(/^ships\s+/i, '')),
                    activeShips === 'paid',
                    () => setParam('ships', activeShips === 'paid' ? null : 'paid'),
                  )}
                </ul>
              </div>
            ) : null}
          </aside>

          {/* Main column - toolbar (count + sort) above the product grid. */}
          <div className="catalog-main">
            <div className="catalog-toolbar">
              <div className="catalog-filter-controls">
                <button type="button" className="catalog-filter-toggle" aria-expanded={filtersOpen} aria-controls="catalog-filters" onClick={() => setFiltersOpen(!filtersOpen)}>
                  <SlidersHorizontal size={16} aria-hidden="true" /><Txt id="collections-all.more_filters" />
                  {[activeBuild, activeStack, activeShips].filter(Boolean).length > 0 ? <span className="catalog-filter-count">{[activeBuild, activeStack, activeShips].filter(Boolean).length}</span> : null}
                </button>
                {activeBuild || activeStack || activeShips || activeType || onlySale ? (
                  <button type="button" className="catalog-filter-clear" onClick={() => {
                    const next = new URLSearchParams(searchParams);
                    for (const key of ['type', 'sale', 'build', 'stack', 'ships']) next.delete(key);
                    setSearchParams(next, {preventScrollReset: true});
                  }}><X size={14} aria-hidden="true" /><Txt id="collections-all.clear_filters" /></button>
                ) : null}
              </div>

              <p className="catalog-count" role="status" aria-live="polite" aria-atomic="true">
                {visible.length}{' '}
                <Txt
                  id={
                    visible.length === 1
                      ? 'collections-all.count_one'
                      : 'collections-all.count_other'
                  }
                />
                {term ? (
                  <>
                    {' '}
                    <Txt id="collections-all.count_for_term" as="span" />{' '}
                    <q className="catalog-term" title={term}>{term}</q>{' '}
                    <button
                      type="button"
                      className="catalog-term-clear"
                      onClick={() => setParam('q', null)}
                    >
                      <Txt id="collections-all.search_clear" />
                    </button>
                  </>
                ) : null}
              </p>
              <label className="collection-sort catalog-sort">
                <span
                  className="collection-sort-label"
                  {...editAttrs('collections-all.sort_label')}
                >
                  {copyText('collections-all.sort_label') ?? 'Sort'}
                </span>
                {/* The visible label hides on a phone: name the select
                    itself so it is never announced unlabelled. */}
                <select
                  aria-label={copyText('collections-all.sort_label') ?? 'Sort'}
                  value={sort}
                  onChange={(e) =>
                    setParam('sort', e.target.value === 'featured' ? null : e.target.value)
                  }
                >
                  {SORT_OPTIONS.map((o) => (
                    // A <select> may only contain text in its options, so
                    // these read the string instead of rendering <Txt>.
                    <option
                      key={o.value}
                      value={o.value}
                      {...editAttrs(o.copyId)}
                    >
                      {copyText(o.copyId) ?? o.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            {shown.length > 0 ? (
              <EarlyBirdNote show={anyEarlyPrice(shown.map((card) => card.product))} className="catalog-early-note" />
            ) : null}

            <div
              className="catalog-chips"
              id="catalog-filters"
              hidden={!filtersOpen}
              role="group"
              aria-label={copyText('collections-all.chips_aria') ?? 'Quick filters'}
            >
              <span className="catalog-chip-label"><Txt id="collections-all.build_filter" /></span>
              {BUILDS.builds.map((b) => (
                <button
                  key={`chip-build-${b.id}`}
                  type="button"
                  className="catalog-chip"
                  aria-pressed={activeBuild === b.id}
                  onClick={() => setParam('build', activeBuild === b.id ? null : b.id)}
                >
                  {b.label}
                </button>
              ))}
              <span className="catalog-chip-label"><Txt id="collections-all.mount_filter" /></span>
              {STACK_SIZES.map((size) => (
                <button
                  key={`chip-stack-${size}`}
                  type="button"
                  className="catalog-chip"
                  aria-pressed={activeStack === size}
                  onClick={() => setParam('stack', activeStack === size ? null : size)}
                >
                  {(copyText('collections-all.chip_stack') ?? '{size} stack').replace('{size}', size)}
                </button>
              ))}
              {/* Its own group: without a label it read as a third stack mount. */}
              {stackShips ? (
                <span className="catalog-chip-label"><Txt id="collections-all.shipping_filter" /></span>
              ) : null}
              {stackShips ? (
                <button
                  type="button"
                  className="catalog-chip"
                  aria-pressed={activeShips === 'paid'}
                  onClick={() => setParam('ships', activeShips === 'paid' ? null : 'paid')}
                >
                  {geoChip(stackShips) ??
                    datedShipText(stackShips) ??
                    (copyText('collections-all.chip_paid') ?? 'Ships {ships}').replace(
                      '{ships}',
                      stackShips.replace(/^ships\s+/i, ''),
                    )}
                </button>
              ) : null}
            </div>

            {help ? (
              <div className="catalog-search-help" role="note">
                <Txt id={help.copyId} as="p" />
              </div>
            ) : null}
            {shown.length > 0 ? (
              <div className="products-grid catalog-animated-grid" ref={gridRef}>
                {shown.map((card, index) => (
                  <ProductItem
                    key={card.key}
                    product={card.product}
                    to={card.to}
                    title={card.title}
                    priceOverride={card.price}
                    priceFrom={card.priceFrom ?? false}
                    imageOverride={card.image}
                    loading={index < 4 ? 'eager' : undefined}
                    imageSizes="(min-width: 64em) 300px, (min-width: 45em) 33vw, 50vw"
                    onSale={card.onSale}
                    comingSoon={card.comingSoon}
                    paused={card.paused}
                    quickAdd={card.quickAdd}
                  />
                ))}
              </div>
            ) : null}
            {shown.length > 0 ? (
              <p className="catalog-trade-note">
                <Txt id="collections-all.trade_note" />{' '}
                <Link prefetch="intent" to="/wholesale">
                  <Txt id="collections-all.trade_link" /> <span aria-hidden="true">→</span>
                </Link>
              </p>
            ) : help ? null : term ? (
              <EmptyState
                title={<Txt id="collections-all.empty_search_title" />}
                description={<Txt id="collections-all.empty_search_body" />}
                ctaLabel={<Txt id="collections-all.empty_filters_cta" />}
                ctaTo="/products"
              />
            ) : (
              <EmptyState
                title={<Txt id="collections-all.empty_filters_title" />}
                description={<Txt id="collections-all.empty_filters_body" />}
                ctaLabel={<Txt id="collections-all.empty_filters_cta" />}
                ctaTo="/products"
              />
            )}
          </div>
        </div>
      ) : (
        <EmptyState
          title={<Txt id="collections-all.empty_catalog_title" />}
          description={<Txt id="collections-all.empty_catalog_body" />}
          secondary={
            <a
              href="https://github.com/OpenDrone-hw"
              target="_blank"
              rel="noopener noreferrer"
              className="hero-cta-secondary"
            >
              <Txt id="collections-all.empty_catalog_secondary" />
            </a>
          }
        />
      )}
    </div>
  );
}

/** Pages and articles for the search term. Products are matched against
 *  the catalog cards client-side, so search() is only asked for the rest. */
const SITE_SEARCH_QUERY = `#graphql
  query CatalogSiteSearch(
    $country: CountryCode
    $language: LanguageCode
    $term: String!
    $first: Int
  ) @inContext(country: $country, language: $language) {
    articles: search(query: $term, types: [ARTICLE], first: $first) {
      nodes {
        ... on Article {
          __typename
          handle
          id
          title
          trackingParameters
          blog {
            handle
          }
        }
      }
    }
    pages: search(query: $term, types: [PAGE], first: $first) {
      nodes {
        ... on Page {
          __typename
          handle
          id
          title
          trackingParameters
        }
      }
    }
  }
` as const;

const COLLECTION_ITEM_FRAGMENT = `#graphql
  fragment MoneyCollectionItem on MoneyV2 {
    amount
    currencyCode
  }
  fragment CollectionItem on Product {
    id
    handle
    title
    productType
    createdAt
    featuredImage {
      id
      altText
      url
      width
      height
    }
    priceRange {
      minVariantPrice {
        ...MoneyCollectionItem
      }
      maxVariantPrice {
        ...MoneyCollectionItem
      }
    }
    compareAtPriceRange {
      minVariantPrice {
        ...MoneyCollectionItem
      }
    }
    variants(first: 50) {
      nodes {
        id
        availableForSale
        image {
          id
          altText
          url
          width
          height
        }
        selectedOptions {
          name
          value
        }
        price {
          ...MoneyCollectionItem
        }
        compareAtPrice {
          ...MoneyCollectionItem
        }
      }
    }
  }
` as const;

const CATALOG_QUERY = `#graphql
  query Catalog(
    $country: CountryCode
    $language: LanguageCode
    $first: Int
  ) @inContext(country: $country, language: $language) {
    products(
      first: $first
      sortKey: CREATED_AT
      reverse: true
      # The legacy firmware-donation tip product is not catalog.
      query: "-product_type:Donation"
    ) {
      nodes {
        ...CollectionItem
      }
    }
  }
  ${COLLECTION_ITEM_FRAGMENT}
` as const;
