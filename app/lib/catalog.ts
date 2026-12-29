/**
 * The catalog: types, lookups and the mapping onto the product shapes this
 * app's components consume.
 *
 * `app/lib/shopify-storefront.ts` fills these types from the Shopify
 * Storefront API: handles, titles, images, prices, compare prices,
 * availability, ship promises and the cart hand-off links. Editorial content
 * stays in `content/products/*.json` and is merged by handle: Shopify never
 * carries the story, this repository never carries a price.
 *
 * Kept pure and bundler-free (relative imports, no worker APIs) so the
 * node:test suites can load it.
 */

import type {
  CartLine,
  CatalogAvailability,
  MappedProductOptions,
  EarlyPrice,
  MoneyV2,
  ProductCardFragment,
  RootCard,
  ProductFragment,
  ProductImage,
  ProductVariantFragment,
  SelectedOption,
} from './product-shapes.ts';
import {lineLimit} from './line-limit.ts';
import {currentVariantName, PRODUCT_CONTENT} from './product-content.ts';
import type {CampaignState} from './preorder-campaign.ts';

export type {CartLine, CatalogAvailability};

export type CatalogVariant = {
  sku: string;
  title: string;
  model: string | null;
  options: Record<string, string>;
  price: number;
  compare_price: number | null;
  currency: string;
  availability: CatalogAvailability;
  ship_promise: string | null;
  image: string | null;
  /** Shopify's alt text for `image`, which names the tier it shows. */
  image_alt?: string | null;
  url: string;
  cart_add_url: string;
  cart_add_method?: 'POST';
  /** Server-only Shopify variant identity. Never accepted from a browser. */
  merchandise_id?: string;
  /** Preorder campaign state, set by `applyCampaign` for campaign SKUs. */
  campaign?: CampaignState | null;
  /** The board's second Shopify variant (`Batch` = `Buy now`): batch 1 stock
   *  at the retail price. Set by `mapShopifyCatalog` only while `BATCH_CHOICE`
   *  is on; `applyCampaign` turns it into the primary offer when it can ship. */
  buy_now?: BuyNowVariant;
  /** Which offer this entry sells. `buy_now`: the fields above are the
   *  ships-now offer and `preorder_offer` holds the other one. `preorder`: a
   *  board whose buy-now offer is not open to this buyer, or the view
   *  `preorderView` returns. Absent on every SKU without the choice. */
  offer?: BatchOffer;
  /** The pre-order side of a board whose primary offer is buy now. */
  preorder_offer?: PreorderOffer;
};

/** The two values of the Shopify `Batch` option. */
export const BATCH_OPTION = 'Batch';
export const BATCH_BUY_NOW = 'Buy now';
export const BATCH_PREORDER = 'Pre-order';
export type BatchOffer = 'buy_now' | 'preorder';

export type BuyNowVariant = {
  merchandise_id: string;
  price: number;
  /** Shopify's own deny gate: false once its tracked stock is zero. */
  available: boolean;
};

export type PreorderOffer = {
  merchandise_id?: string;
  price: number;
  compare_price: number | null;
  ship_promise: string | null;
  campaign: CampaignState | null;
};

/** Which offer a Shopify variant title or option list names: "20×20 / Buy
 *  now" is `buy_now`. Null without a `Batch` value. */
export function batchOfferOf(titleOrOptions: string | ReadonlyArray<{name: string; value: string}> | null | undefined): BatchOffer | null {
  const values = typeof titleOrOptions === 'string'
    ? titleOrOptions.split(' / ').map((part) => part.trim())
    : (titleOrOptions ?? []).filter((o) => o.name === BATCH_OPTION).map((o) => o.value);
  if (values.includes(BATCH_BUY_NOW)) return 'buy_now';
  if (values.includes(BATCH_PREORDER)) return 'preorder';
  return null;
}

/** A variant title without its `Batch` value: "20×20 / Buy now" is "20×20". */
export function titleWithoutBatch(title: string): string {
  const parts = title.split(' / ').filter((part) => part !== BATCH_BUY_NOW && part !== BATCH_PREORDER);
  return parts.join(' / ') || title;
}

/** What pre-ordering saves against buying now, or null when it saves
 *  nothing: a board already at retail costs the same either way, and the
 *  page then states no saving at all. */
export function offerSaving(buyNowPrice: number, preorderPrice: number): number | null {
  const saving = Math.round((buyNowPrice - preorderPrice) * 100) / 100;
  return Number.isFinite(saving) && saving > 0 ? saving : null;
}

/** The pre-order offer of a board as a variant of its own, so every reader
 *  of a `CatalogVariant` (cart lines, attributes, limits) works on it. */
export function preorderView(variant: CatalogVariant): CatalogVariant | null {
  const offer = variant.preorder_offer;
  if (!offer) return null;
  const {preorder_offer: _drop, buy_now: _buy, ...rest} = variant;
  return {
    ...rest,
    ...offer,
    availability: 'preorder',
    offer: 'preorder',
    cart_add_url: `${variant.cart_add_url}&offer=preorder`,
  };
}

/**
 * The catalog without the Buy now lane: every board whose primary offer is
 * Buy now becomes its pre-order offer (or sold out without one). For a
 * buyer whose region has no Buy now lane (`Region.lanes.buyNow`, app/lib/
 * region.ts: outside the EU, or no known country), so the home, the product
 * page and the cart never show an offer the express checkout would refuse.
 */
export function withoutBuyNow<T extends Pick<Catalog, 'products'>>(catalog: T): T {
  if (!catalog.products.some((product) => product.variants.some((variant) => variant.offer === 'buy_now'))) return catalog;
  return {
    ...catalog,
    products: catalog.products.map((product) => ({
      ...product,
      variants: product.variants.map((variant) => {
        if (variant.offer !== 'buy_now') return variant;
        return preorderView(variant) ?? {...variant, offer: 'preorder', availability: 'sold_out', ship_promise: null, campaign: null, preorder_offer: undefined, buy_now: undefined};
      }),
    })),
  };
}

/**
 * What a variant can be bought as, read only from the catalog (Shopify
 * variants and policy) and the campaign file (content/preorders.json): zero,
 * one or two offers. `in_stock` ships now (batch 1 today, every product once
 * a batch has landed); `preorder` ships with its batch's date. The page shows
 * two offers as two cards, one as a status row, none as sold out.
 */
export type VariantOffer =
  | {kind: 'in_stock'; price: number; left: number | null}
  | {kind: 'preorder'; price: number; shipPromise: string | null};

export function variantOffers(variant: CatalogVariant): VariantOffer[] {
  const left = (v: CatalogVariant) => (v.campaign?.paidStock ? Math.max(0, v.campaign.paidLeft ?? v.campaign.batchUnits - v.campaign.batchOrdered) : null);
  if (variant.offer === 'buy_now') {
    const out: VariantOffer[] = [{kind: 'in_stock', price: variant.price, left: left(variant)}];
    if (variant.preorder_offer) out.push({kind: 'preorder', price: variant.preorder_offer.price, shipPromise: variant.preorder_offer.ship_promise});
    return out;
  }
  if (variant.availability === 'preorder') return [{kind: 'preorder', price: variant.price, shipPromise: variant.ship_promise}];
  if (variant.availability === 'in_stock') return [{kind: 'in_stock', price: variant.price, left: left(variant)}];
  return [];
}

/**
 * True while any product can still be pre-ordered. Then the cart settles
 * each in-stock board as Buy now or Pre-order (`settleOffers`); once nothing
 * is pre-order (a batch has landed and the campaign file lists no SKU) the
 * site is an ordinary shop.
 */
export function catalogHasPreorders(catalog: Pick<Catalog, 'products'>): boolean {
  return catalog.products.some((product) => product.variants.some((variant) => variantOffers(variant).some((offer) => offer.kind === 'preorder')));
}

/** The offer a Shopify variant id sells: the primary entry, or the
 *  pre-order view of a board whose primary offer is buy now. */
export function variantByMerchandise(
  catalog: Catalog,
  merchandiseId: string,
): {product: CatalogProduct; variant: CatalogVariant} | null {
  for (const product of catalog.products) {
    for (const variant of product.variants) {
      if (variant.merchandise_id === merchandiseId) return {product, variant};
      if (variant.preorder_offer?.merchandise_id === merchandiseId) return {product, variant: preorderView(variant)!};
    }
  }
  return null;
}

export type CatalogProduct = {
  handle: string;
  title: string;
  family: string | null;
  /** Shopify's vendor: the brand of a third-party accessory. */
  vendor?: string | null;
  description: string | null;
  url: string;
  images: string[];
  /** Shopify's alt text per entry of `images`, same order. */
  image_alts?: Array<string | null>;
  rating: {average: number; count: number} | null;
  variants: CatalogVariant[];
};

/** The brand of Incutec's own products; any other vendor is a third party. */
export const HOUSE_BRAND = 'OpenDrone';

/** A third-party brand (HQProp, Rubycon) that Incutec imports, or null. */
export function thirdPartyBrand(vendor: string | null | undefined): string | null {
  const brand = vendor?.trim();
  return brand && brand.toLowerCase() !== HOUSE_BRAND.toLowerCase() ? brand : null;
}

export type Catalog = {
  schema: number;
  generated_at: string;
  max_age: number;
  currency: string;
  prices_include_vat: boolean;
  shop_url: string;
  cart_url: string;
  add_url: string;
  add_method?: 'POST';
  /** Set by `applyCampaign`: whether the paid preorder counts were read. */
  campaign_counts?: 'verified' | 'unavailable';
  /** Every SKU `content/preorders.json` lists (`skus` and `shipsWith`),
   *  open or closed: none ever shows Shopify's compare-at price. */
  campaign_skus?: string[];
  products: CatalogProduct[];
};

/**
 * Accept a parsed JSON body as a catalog, or throw. Deliberately narrow:
 * a 200 with a login page or an error document must not become an empty
 * catalog that silently unprices the whole site.
 */
export function parseCatalog(body: unknown): Catalog {
  const c = body as Partial<Catalog> | null;
  if (!c || typeof c !== 'object' || !Array.isArray(c.products)) {
    throw new Error('catalog: response is not a catalog document');
  }
  if (!c.shop_url || !c.add_url) {
    throw new Error('catalog: response is missing shop_url or add_url');
  }
  return c as Catalog;
}

export function byHandle(
  catalog: Catalog,
  handle: string | null | undefined,
): CatalogProduct | null {
  if (!handle) return null;
  return catalog.products.find((p) => p.handle === handle) ?? null;
}

export function bySku(
  catalog: Catalog,
  sku: string | null | undefined,
): {product: CatalogProduct; variant: CatalogVariant} | null {
  if (!sku) return null;
  for (const product of catalog.products) {
    const variant = product.variants.find((v) => v.sku === sku);
    if (variant) return {product, variant};
  }
  return null;
}

/**
 * The display family for a product: the local content file's `family`
 * first (it is the word the site has always shown), then the Shopify
 * product type, then nothing.
 */
export function familyOf(product: CatalogProduct): string | null {
  return PRODUCT_CONTENT[product.handle]?.family ?? product.family ?? null;
}

/**
 * Products grouped by family, in catalog order, for the header pods.
 * Products with no family land under one empty-string key so a
 * mis-categorised product is never dropped from the menu.
 */
export function familyGroups(
  catalog: Catalog,
): Array<{family: string; products: CatalogProduct[]}> {
  const groups = new Map<string, CatalogProduct[]>();
  for (const product of catalog.products) {
    const family = familyOf(product) ?? '';
    const list = groups.get(family);
    if (list) list.push(product);
    else groups.set(family, [product]);
  }
  return [...groups].map(([family, products]) => ({family, products}));
}

/** The availability word as a buyable flag. */
export function availabilityToAvailableForSale(
  availability: CatalogAvailability,
): boolean {
  return availability !== 'sold_out';
}

/** An add link for `quantity` pieces of its SKU; a link for several SKUs passes through. */
export function withQuantity(href: string, quantity: number): string {
  if (!href || quantity === 1) return href;
  const [path, query = ''] = href.split('?');
  const params = new URLSearchParams(query);
  if (!params.has('sku')) return href;
  params.set('qty', String(quantity));
  return `${path}?${params.toString()}`;
}

/**
 * Build the action and fields for the cart POST hand-off form: the cart
 * action rejects state-changing GETs so crawlers and link previewers cannot
 * create carts. One line uses the `sku`/`qty` pair, several use `lines`.
 * `AddToCartButton` turns the query string this returns into hidden form
 * fields submitted with `method="post"`.
 *
 * `addUrl` is the catalog's `add_url`.
 */
export function cartAddUrl(
  addUrl: string,
  lines: CartLine[],
  opts?: {next?: string; mode?: 'add' | 'set'},
): string {
  const clean = lines
    .map((l) => ({
      sku: (l.sku ?? '').trim(),
      quantity: Math.min(lineLimit(l.sku), Math.max(1, Math.round(l.quantity ?? 1))),
    }))
    .filter((l) => l.sku.length > 0)
    .slice(0, 20);
  const params = new URLSearchParams();
  if (clean.length === 1) {
    params.set('sku', clean[0].sku);
    params.set('qty', String(clean[0].quantity));
  } else if (clean.length > 1) {
    params.set('lines', clean.map((l) => `${l.sku}:${l.quantity}`).join(','));
  }
  if (opts?.mode) params.set('mode', opts.mode);
  params.set('next', opts?.next ?? 'cart');
  return `${addUrl}?${params.toString()}`;
}

/** `39.99` -> `"39.99"`, the string form every price surface expects. */
function money(amount: number, currency: string): MoneyV2 {
  return {amount: amount.toFixed(2), currencyCode: currency};
}

function image(url: string | null, alt: string, index = 0): ProductImage | null {
  if (!url) return null;
  return {id: `${url}#${index}`, url, altText: alt, width: null, height: null};
}

function variantId(sku: string): string {
  return `variant:${sku}`;
}

/** The retail price an early bird price rises to, in the buyer's currency:
 *  Shopify's compare-at price for EUR, the USD ladder's last step for a US
 *  buyer, none for an international price (no verified local retail). */
/** Whether a variant sells at an early bird preorder price. */
export function isEarlyPrice(variant: Pick<CatalogVariant, 'campaign'> | null | undefined): boolean {
  const c = variant?.campaign;
  return Boolean(c?.earlyPrice && c.tierLeft > 0);
}

function earlyPriceOf(variant: CatalogVariant, fallbackCurrency: string): EarlyPrice | null {
  const c = variant.campaign;
  if (!c || !isEarlyPrice(variant)) return null;
  if (c.internationalPrice) return {retail: null};
  if (c.usLadder?.length) {
    const top = c.usLadder.find((step) => step.to === null);
    return {retail: top && !top.approx && top.price > variant.price ? money(top.price, 'USD') : null};
  }
  const retail =
    variant.compare_price != null && variant.compare_price > variant.price
      ? money(variant.compare_price, variant.currency || fallbackCurrency)
      : null;
  return {retail};
}

function mapVariant(
  catalog: Catalog,
  product: CatalogProduct,
  variant: CatalogVariant,
): ProductVariantFragment {
  return {
    id: variantId(variant.sku),
    sku: variant.sku,
    title: variant.title,
    availableForSale: availabilityToAvailableForSale(variant.availability),
    price: money(variant.price, variant.currency || catalog.currency),
    // A campaign SKU never shows a struck-through price: it was never sold
    // at the higher one, so a "was" price would be a misleading reduction
    // (EU Price Indication Directive, art. 6a). Shopify's compare-at price
    // is its price after the funding target instead: `priceAfter`. That
    // holds for a closed campaign SKU too (no campaign state, counts
    // unreadable or past `endsOn`): it keeps Shopify's retail compare-at.
    compareAtPrice:
      !variant.campaign && !catalog.campaign_skus?.includes(variant.sku) &&
      variant.compare_price != null && variant.compare_price > variant.price
        ? money(variant.compare_price, variant.currency || catalog.currency)
        : null,
    // The price after the current step: the next step's price, or retail.
    priceAfter:
      variant.campaign?.nextPrice != null && variant.campaign.nextPrice > variant.price
        ? money(variant.campaign.nextPrice, variant.currency || catalog.currency)
        : null,
    earlyPrice: earlyPriceOf(variant, catalog.currency),
    image:
      image(variant.image, variant.image_alt || variant.title) ??
      image(product.images[0] ?? null, product.title),
    product: {title: product.title, handle: product.handle},
    selectedOptions: Object.entries(variant.options ?? {}).map(
      ([name, value]) => ({name, value}),
    ),
    cartAddUrl:
      variant.cart_add_url || cartAddUrl(catalog.add_url, [{sku: variant.sku}]),
    shipPromise: variant.ship_promise,
    campaign: variant.campaign ?? null,
    availability: variant.availability,
    shopUrl: variant.url || product.url || null,
    ...(variant.offer ? {offer: variant.offer} : {}),
    ...(variant.preorder_offer ? {preorderOffer: mapVariant(catalog, product, preorderView(variant)!)} : {}),
  };
}

/**
 * Pick the variant the URL asks for. `selectedOptions` comes straight
 * from the query string (`?Model=Gemini`), matched case-insensitively so
 * old links keep working. A retired combination needs a fresh choice.
 */
export function selectVariant(
  variants: ProductVariantFragment[],
  selectedOptions: SelectedOption[],
): ProductVariantFragment | null {
  return resolveVariant(variants, selectedOptions).variant;
}

export function resolveVariant(
  variants: ProductVariantFragment[],
  selectedOptions: SelectedOption[],
): {variant: ProductVariantFragment | null; alternatives?: ProductVariantFragment[]; preview?: string} {
  const norm = (s: string) => s.trim().toLowerCase();
  // Only real option names count: other query params on the page URL
  // (?image=1 from the gallery, ?country=US) must not void the match.
  const optionNames = new Set(variants.flatMap((v) => v.selectedOptions.map((o) => norm(o.name))));
  // An older or shorter name of a value (`Size=5"` for 5F) picks the same variant.
  const handle = variants[0]?.product.handle;
  const named = selectedOptions.map((o) => ({...o, value: currentVariantName(handle, o.value)}));
  const wanted = named.filter((o) => o.value && optionNames.has(norm(o.name)));
  if (wanted.length) {
    const matches = (v: ProductVariantFragment, w: SelectedOption) =>
      v.selectedOptions.some(
        (o) => norm(o.name) === norm(w.name) && norm(o.value) === norm(w.value),
      );
    const match = variants.find((v) => wanted.every((w) => matches(v, w)));
    if (match) return {variant: match};
    // A part can keep its name but lose a size. Never put a different
    // part in the cart just because it comes first in the catalog.
    if (optionNames.size > 1) {
      const [primary] = optionNames;
      const first = wanted.find((w) => norm(w.name) === primary);
      const related = first && variants.filter((v) => matches(v, first));
      return {variant: null, alternatives: related?.length ? related : variants};
    }
  }
  // A printed link can outlive a catalog listing. Keep a known model's
  // specs visible without offering its sibling for purchase.
  const content = variants[0] && PRODUCT_CONTENT[variants[0].product.handle];
  if (content?.optionAxis && !content.secondAxis) {
    const axis = norm(content.optionAxis);
    const value = named.find((o) => norm(o.name) === axis)?.value;
    const preview = value && Object.keys(content.variants ?? {}).find((k) => norm(k) === norm(value));
    if (preview) return {variant: null, preview};
  }
  return {variant: variants.find((v) => v.availableForSale) ?? variants[0] ?? null};
}

/** Option axes in catalog order, each with the variants that carry them. */
function optionAxes(
  variants: ProductVariantFragment[],
): Array<{name: string; values: string[]}> {
  const axes = new Map<string, string[]>();
  for (const variant of variants) {
    for (const {name, value} of variant.selectedOptions) {
      const values = axes.get(name);
      if (!values) axes.set(name, [value]);
      else if (!values.includes(value)) values.push(value);
    }
  }
  return [...axes].map(([name, values]) => ({name, values}));
}

/** Map one catalog product onto the full product shape the PDP reads. */
export function toProduct(
  catalog: Catalog,
  product: CatalogProduct,
  selectedOptions: Array<{name: string; value: string}> = [],
): ProductFragment {
  const variants = product.variants.map((v) => mapVariant(catalog, product, v));
  const selected = selectVariant(variants, selectedOptions);
  const prices = variants.map((v) => Number(v.price.amount));
  const currency = variants[0]?.price.currencyCode ?? catalog.currency;
  const images = product.images.map(
    (url, i) => image(url, product.image_alts?.[i] || product.title, i)!,
  );
  return {
    id: `product:${product.handle}`,
    handle: product.handle,
    title: product.title,
    vendor: product.vendor || HOUSE_BRAND,
    productType: familyOf(product),
    description: product.description ?? '',
    descriptionHtml: product.description
      ? `<p>${escapeHtml(product.description)}</p>`
      : '',
    options: optionAxes(variants).map((axis) => ({
      name: axis.name,
      optionValues: axis.values.map((value) => ({
        name: value,
        firstSelectableVariant:
          variants.find(
            (v) =>
              v.availableForSale &&
              v.selectedOptions.some(
                (o) => o.name === axis.name && o.value === value,
              ),
          ) ??
          variants.find((v) =>
            v.selectedOptions.some(
              (o) => o.name === axis.name && o.value === value,
            ),
          ) ??
          null,
      })),
    })),
    selectedOrFirstAvailableVariant: selected,
    adjacentVariants: variants.filter((v) => v.id !== selected?.id),
    variants: {nodes: variants},
    images: {nodes: images},
    featuredImage: selected?.image ?? images[0] ?? null,
    priceRange: {
      minVariantPrice: money(prices.length ? Math.min(...prices) : 0, currency),
      maxVariantPrice: money(prices.length ? Math.max(...prices) : 0, currency),
    },
    seo: {title: null, description: product.description},
    rating:
      product.rating && product.rating.count > 0 ? product.rating : null,
    shopUrl: product.url,
  };
}

/** Map one catalog product onto the card shape listings and pods read. */
export function toCard(
  catalog: Catalog,
  product: CatalogProduct,
): ProductCardFragment {
  const full = toProduct(catalog, product);
  return {
    id: full.id,
    handle: full.handle,
    title: full.title,
    productType: full.productType,
    featuredImage: full.images.nodes[0] ?? full.featuredImage,
    priceRange: full.priceRange,
    variants: full.variants,
  };
}

/** Every product as a card, in catalog order. */
export function toCards(catalog: Catalog): ProductCardFragment[] {
  return catalog.products.map((p) => toCard(catalog, p));
}

/** Every product as the root loader's card (`RootCard`): the variant fields every page reads, no more. */
export function toRootCards(catalog: Catalog): RootCard[] {
  return toCards(catalog).map((card) => ({
    ...card,
    variants: {
      nodes: card.variants.nodes.map((v) => ({
        id: v.id,
        sku: v.sku,
        title: v.title,
        availableForSale: v.availableForSale,
        price: v.price,
        image: v.image,
        selectedOptions: v.selectedOptions,
        cartAddUrl: v.cartAddUrl,
        shipPromise: v.shipPromise,
        earlyPrice: v.earlyPrice,
        availability: v.availability,
        offer: v.offer ?? null,
        campaign: v.campaign ? {paidStock: v.campaign.paidStock, paidLeft: v.campaign.paidLeft} : null,
        preorderOffer: v.preorderOffer ? {availableForSale: v.preorderOffer.availableForSale} : null,
      })),
    },
  }));
}

/**
 * The selector model: every value of every axis with its selected /
 * available / exists flags and the query string that selects it. Local
 * replacement for Hydrogen's `getProductOptions`.
 *
 * Axes are hierarchical in catalog order (Part, then Size): a value `exists`
 * when some variant carries it together with the selected values of every
 * earlier axis, so a later axis offers only the combinations the earlier
 * choice has. Picking a value keeps the other selected values when that
 * combination exists, else it lands on the first variant with the value
 * (available first), and the query names that variant's full option set.
 */
export function mapProductOptions(
  product: ProductFragment,
): MappedProductOptions[] {
  const selected = product.selectedOrFirstAvailableVariant;
  const norm = (s: string) => s.trim().toLowerCase();
  const variants = product.variants.nodes;
  const valueOf = (
    v: {selectedOptions: Array<{name: string; value: string}>},
    name: string,
  ) => v.selectedOptions.find((o) => norm(o.name) === norm(name))?.value;
  const same = (a: string | undefined, b: string | undefined) =>
    a != null && b != null && norm(a) === norm(b);
  const selectedOf = (name: string) =>
    selected ? valueOf(selected, name) : undefined;
  const axes = optionAxes(variants);
  return axes.map((axis, axisIndex) => ({
    name: axis.name,
    optionValues: axis.values.map((value) => {
      const withValue = variants.filter((v) => same(valueOf(v, axis.name), value));
      const earlier = axes.slice(0, axisIndex);
      const inContext = withValue.filter((v) =>
        earlier.every((a) => {
          const want = selectedOf(a.name);
          return want == null || same(valueOf(v, a.name), want);
        }),
      );
      const combination =
        withValue.find((v) =>
          axes.every(
            (a) =>
              a.name === axis.name ||
              selectedOf(a.name) == null ||
              same(valueOf(v, a.name), selectedOf(a.name)),
          ),
        ) ?? null;
      const target =
        combination ??
        withValue.find((v) => v.availableForSale) ??
        withValue[0] ??
        null;
      const query = new URLSearchParams();
      for (const o of target?.selectedOptions ?? [{name: axis.name, value}]) {
        query.set(o.name, o.value);
      }
      return {
        name: value,
        handle: product.handle,
        variantUriQuery: query.toString(),
        selected: same(selectedOf(axis.name), value),
        available: Boolean(target?.availableForSale),
        exists: inContext.length > 0,
        isDifferentProduct: false,
        swatch: null,
        firstSelectableVariant: target,
      };
    }),
  }));
}

/** Write an option using the same case-insensitive names that resolveVariant reads. */
export function setVariantOption(query: URLSearchParams, name: string, value: string) {
  const axis = name.trim().toLowerCase();
  for (const key of [...query.keys()]) {
    if (key !== name && key.trim().toLowerCase() === axis) query.delete(key);
  }
  query.set(name, value);
}

/** Option values from the request URL, e.g. `?Model=Gemini`. */
export function selectedOptionsFromRequest(
  request: Request,
): Array<{name: string; value: string}> {
  const out: Array<{name: string; value: string}> = [];
  const url = new URL(request.url);
  for (const [name, value] of url.searchParams) {
    if (name.startsWith('_') || !value) continue;
    out.push({name, value});
  }
  return out;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/** Locale-free money formatting, replacing Hydrogen's `<Money>`. */
export function formatPrice(
  amount: string | number | null | undefined,
  currencyCode: string | null | undefined,
): string {
  if (amount == null || amount === '') return '';
  const value = typeof amount === 'string' ? Number(amount) : amount;
  if (!Number.isFinite(value)) return '';
  const currency = currencyCode || 'EUR';
  try {
    return new Intl.NumberFormat('en-IE', {
      style: 'currency',
      currency,
    }).format(value);
  } catch {
    return `${currency} ${value.toFixed(2)}`;
  }
}
