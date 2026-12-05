import {createContext, useCallback, useContext, useEffect, useRef, useState} from 'react';
import {Form, Link, redirect, useLoaderData, useRevalidator, useRouteLoaderData} from 'react-router';
import {shopifyImageUrl} from '~/lib/shopify-image';
import type {Route} from './+types/cart.$';
import {compatForLines, compatLocale} from '~/lib/cart-compat';
import {readLocaleCookie} from '~/lib/i18n';
import {CompatAlert} from '~/components/commerce/CompatAlert';
import {batchChoiceOn, fetchPaymentMethods, getCart, removeCartLines, updateCartDiscountCodes, updateCartLines, type ShopifyCart, type ShopifyCartLine} from '~/lib/shopify-storefront';
import {BUILD_DISCOUNT_OFF, isBuildCode, missingForBuild} from '~/lib/build-discount';
import {
  CART_CHECK,
  DATES_SEEN_FIELD,
  batchChoiceConflict,
  regionForDestination,
  settleSessionCart,
  syncBuildDiscount,
  cartCurrencyMisses,
  cartLineInfo,
  sellsBuyNow,
  shopShownOpen,
  hasMixedShipDates,
  loadSessionCart,
  latestDeliveryBy,
  replanCart,
  replanCheck,
  setCartCountry,
  splitPlan,
  variantLink,
  type CartLineInfo,
} from '~/lib/shopify-cart-action';
import {formatPrice} from '~/lib/catalog';
import {appCommerceEnabled, cleanLines, readCart, writeCart} from '~/lib/commerce/app-api';
import {readOptions, writeOptions} from '~/lib/commerce/app-cart-options';
import {permalinkLines} from '~/lib/commerce/cart-permalink';
import {APP_CART_PATH} from '~/lib/commerce/app-catalog';
import {EarlyBirdNote, useAnyEarlySku} from '~/components/EarlyPriceCue';
import {
  buildSuggestionSpecs,
  extraSuggestionSpecs,
  parseBuilds,
  resolveBuild,
  resolveBuildSuggestions,
  type BuildSuggestion,
} from '~/lib/build-recommendations';
import buildsJson from '../../content/builds.json';
import {isPurchasableStatus, lineDisplayName, setSize, shortShipPromise, variantDisplayName} from '~/lib/product-content';
import {shipLabelFromPromise} from '~/lib/preorder-campaign';
import {Txt} from '~/components/Txt';
import {ShipChip, parcelPromise, soonerMonth, useGeoDutiesNote, useGeoParcel} from '~/components/ShipChip';
import {LineShipChip, heldBy, parcelDelay} from '~/components/ParcelChip';
import {trackEvent} from '~/lib/growth/plausible';
import {BuildBundle, bundleFields} from '~/components/BuildBundle';
import {buildSeoMeta} from '~/lib/seo';
import {copyText} from '~/lib/copy';
import {cartQuoteCountry, countryName, geoCountryForRequest, isInternationalQuote, offersPickup, shipCountryForRequest, shippingQuote} from '~/lib/shipping-rates';
import {internationalShippingFrom} from '~/lib/international-shipping';
import '../styles/cart-checkout-bar.css';
import {usSalesRate} from '~/lib/us-sales';
import {CountryPicker} from '~/components/CountryPicker';
import {usePendingShipTo} from '~/lib/pending-ship-to';
import {cartReplannedFor, planCartPage} from '~/lib/cart-replan';
import {paysEuVat} from '~/lib/visitor-country';
import {trackCheckoutClick} from '~/lib/growth/checkout-beacon';
import {cartDiscountCode} from '~/lib/wholesale-codes';
import {Notice} from '~/components/Notice';
import type {RootLoader} from '~/root';
import {
  CartAddError,
  postCart,
  withCountry,
  storedSplitItems,
  storeSplitItems,
  type SplitItem,
} from '~/lib/cart-client';
import {fillSalesTokens, SALES, salesDay} from '~/lib/sales-model';
import '../styles/routes/cart.css';

const CART_KEY = 'shopifyCartId';
const BUILDS = parseBuilds(buildsJson);

/** Props and extras are accessories, offered as add-ons; the rest of a
 *  build is offered apart. */
const isAccessory = (part: {role: string}) => part.role === 'props' || part.role === 'extra';
const MAX_LINE_QUANTITY = 50;

/** A copy string with `{name}` placeholders filled, or the fallback. */
function t(key: string, fallback: string, vars: Record<string, string | number> = {}): string {
  return fillSalesTokens(copyText(`cart.${key}`) ?? fallback).replace(/\{(\w+)\}/g, (match, name: string) =>
    name in vars ? String(vars[name]) : match,
  );
}

/** Build-guide order of the parts: flight controller, ESC, frame, motors,
 *  receiver; anything else after them, in the order it was added. */
const GUIDE_ORDER = Object.values(BUILDS.roles).map((role) => role.handle);

function sortCartLines(lines: ShopifyCartLine[]): ShopifyCartLine[] {
  const rank = (line: ShopifyCartLine) => {
    const i = GUIDE_ORDER.indexOf(line.handle);
    return i < 0 ? GUIDE_ORDER.length : i;
  };
  return lines
    .map((line, i) => ({line, i}))
    .sort((a, b) => rank(a.line) - rank(b.line) || a.i - b.i)
    .map(({line}) => line);
}

/**
 * The cart: every line with its quantity, total and ship chip, then the
 * subtotal and Checkout. Shipping is priced at Shopify checkout. While
 * the store is closed, /cart and the old /cart/<variant>:<qty> permalinks
 * go to the product listing.
 */
export const meta: Route.MetaFunction = () =>
  buildSeoMeta({
    title: copyText('cart.meta_title') ?? 'Cart',
    description: copyText('cart.meta_description') ?? '',
    robots: 'noindex,nofollow',
  });

/** The cart is per visitor and changes in the background: never reuse a
 *  stored copy (Back after an update showed the old quantities). */
export const headers: Route.HeadersFunction = () => ({'Cache-Control': 'no-store'});

export async function loader({context, params, request}: Route.LoaderArgs) {
  // App mode: the cart is the app's (no Shopify cart exists). An old permalink adds its lines (and its ?discount=) first.
  if (appCommerceEnabled(context.env)) {
    if (!params['*']) throw redirect(APP_CART_PATH, 303);
    const headers = new Headers({'Cache-Control': 'no-store'});
    const lines = permalinkLines(params['*'], await context.catalog.forBuyer());
    if (lines.length) headers.append('Set-Cookie', await writeCart(cleanLines([...(await readCart(request, context.env)), ...lines]), context.env));
    const code = new URL(request.url).searchParams.get('discount');
    if (code) headers.append('Set-Cookie', await writeOptions({...(await readOptions(request, context.env)), code}, context.env));
    throw redirect(APP_CART_PATH, {status: 303, headers});
  }
  if (!shopShownOpen(context.env) || params['*']) throw redirect('/products', 301);
  let cart = await loadSessionCart(context.env, {
    getCartId: () => context.session.get(CART_KEY) as string | undefined,
    unsetCartId: () => context.session.unset(CART_KEY),
    getCart: (id) => getCart(context.env, id),
    removeCartLines: (id, lineIds) => removeCartLines(context.env, id, lineIds),
    logError: (message) => console.error('[shopify-cart] cart read failed', message),
  });
  // The destination the header shows is the cart's too: the cart moves to
  // it and every line is planned again for its region (`replanCart`), so
  // the page shows what checkout will charge and promise. The
  // campaign-aware catalog also says which lines wait for which target and
  // how many paid-batch units are left. The cart still renders without it.
  let info: Record<string, CartLineInfo> = {};
  let replanned: string | null = null;
  let payments: string[] = [];
  let movedToPreorder: 'elsewhere' | null = null;
  let notPriced: {currency: string; lines: string[]} | null = null;
  const country = shipCountryForRequest(request);
  if (cart?.lines.length) {
    // Re-plan and read the payment methods together. Right after a Ship to
    // switch (its marker cookie names this country and the cart carries it)
    // the re-plan reuses the catalog that switch just read instead of a
    // second Shopify read (lib/cart-replan.ts).
    const destination = shippingQuote(country, undefined, usSalesRate(context.env));
    const planDependencies = {
      fresh: (region: Parameters<typeof context.catalog.fresh.forRegion>[0], to?: string) => context.catalog.fresh.forRegion(region, to),
      recent: (region: Parameters<typeof context.catalog.recent.forRegion>[0], to?: string) => context.catalog.recent.forRegion(region, to),
      setCountry: (id: string, code: string) => setCartCountry(context.env, id, code),
      getCart: (id: string) => getCart(context.env, id),
      updateCartLines: (id: string, lines: Parameters<typeof updateCartLines>[2]) => updateCartLines(context.env, id, lines),
      fetchPaymentMethods: () => fetchPaymentMethods(context.env),
      // EU stock wording only for a country the page's `geo` knows too.
      euStockKnown: geoCountryForRequest(request) != null,
      logError: (message: string, error?: unknown) => console.error(`[shopify-cart] ${message}`, error instanceof Error ? error.message : 'unknown error'),
    };
    let plan = await planCartPage(cart, destination, context.env, cartReplannedFor(request.headers.get('Cookie')), planDependencies);
    // In-stock boards ship now unless something in the cart waits for the
    // March batch; then the whole order ships together and the boards take
    // their pre-order price (settleOffers). The add and remove actions do the
    // same; this catches a cart from before, or a Ship to switch.
    if (batchChoiceOn(context.env) && plan.catalog) {
      try {
        const region = regionForDestination(destination);
        const settled = await settleSessionCart(plan.cart, plan.catalog, region, false, planDependencies.euStockKnown, (id, lines) => updateCartLines(context.env, id, lines));
        if (settled.to) {
          plan = await planCartPage(settled.cart, destination, context.env, null, planDependencies);
          // Outside a stock region the boards cannot ship now: say so once.
          if (settled.to === 'preorder' && plan.catalog && !sellsBuyNow(plan.catalog)) movedToPreorder = 'elsewhere';
        }
      } catch (error) {
        console.error('[shopify-cart] settling in-stock boards failed', error instanceof Error ? error.message : 'unknown error');
      }
    }
    cart = plan.cart;
    // A whole build takes the hidden build code, a cart that is no longer one loses it.
    if (await syncBuildDiscount(cart, context.env.BUILD_DISCOUNT_CODE, (id, codes) => updateCartDiscountCodes(context.env, id, codes), (message) => console.error('[shopify-cart]', message))) {
      cart = (await getCart(context.env, cart.id).catch(() => null)) ?? cart;
    }
    replanned = replanCheck(plan.change);
    payments = plan.payments;
    info = cartLineInfo(cart, plan.catalog);
    // One currency, the destination's: a line Shopify could not price in it
    // is named at the top of the cart.
    if (plan.catalog) {
      const currency = plan.catalog.currency;
      notPriced = {currency, lines: cartCurrencyMisses(cart, currency).map((line) => lineDisplayName(line.handle, line.title, line.variantTitle))};
      if (!notPriced.lines.length) notPriced = null;
    }
  }
  const check = new URL(request.url).searchParams.get('check') ?? replanned;
  // International shipping is priced by Shopify from weight-based rates:
  // the same rate read from Shopify, for this cart, or null to keep
  // "calculated at checkout" (`international-shipping.ts`).
  const quote = shippingQuote(country, undefined, usSalesRate(context.env));
  const shippingFrom = cart?.lines.length && quote && isInternationalQuote(quote)
    ? {country: quote.country, price: await internationalShippingFrom(context.env, quote.country, cart)}
    : null;
  // Parts that do not work together: a warning in the visitor's language, never a block.
  const compat = compatForLines(cart?.lines ?? [], country, compatLocale(readLocaleCookie(request.headers.get('Cookie'))));
  // Buy now or pre-order is on: every line says which it is.
  const choice = batchChoiceOn(context.env);
  // The build code never reaches the page: the cart says "Build discount" instead.
  const buildCode = context.env.BUILD_DISCOUNT_CODE;
  const buildApplied = Boolean(cart?.discountCodes?.some((c) => c.applicable && isBuildCode(c.code, buildCode)));
  if (cart?.discountCodes && buildCode) cart = {...cart, discountCodes: cart.discountCodes.filter((c) => !isBuildCode(c.code, buildCode))};
  const near = buildCode && cart?.lines.length && !buildApplied ? missingForBuild(cart.lines) : null;
  const buildDiscount = buildCode
    ? {applied: buildApplied, percent: Math.round(BUILD_DISCOUNT_OFF * 100), missing: near ? near.missing.map((m) => m.role) : null}
    : null;
  return {cart, info, check, payments, country, shippingFrom, compat, choice, movedToPreorder, notPriced, buildDiscount};
}

type Removed = SplitItem[];

type CartCheck = (typeof CART_CHECK)[keyof typeof CART_CHECK];

/** The notice per reason the server sent a checkout back to the cart. Every
 *  reason has one: a checkout never lands here without a word. */
const CHECK_NOTICES: Record<CartCheck, () => string> = {
  [CART_CHECK.code]: () => t('check_discount_code', 'That is not a valid discount code.'),
  [CART_CHECK.codeNotApplied]: () => t('check_discount_not_applied', 'This code does not apply to your cart. Check the code, or ask us at opendrone.be/support.'),
  [CART_CHECK.codeFailed]: () => t('check_code_failed', 'Your code could not be applied just now. Try again in a minute, or ask us at opendrone.be/support.'),
  [CART_CHECK.paidBatch]: () => t('check_paid_batch', 'Not enough left. Lower the quantity where shown.'),
  [CART_CHECK.shipDate]: () => t('check_ship_date', 'A ship date changed. Check the dates below.'),
  [CART_CHECK.price]: () => t('check_price', 'A price changed. Check the total below.'),
  [CART_CHECK.priceAndDate]: () => t('check_price_and_date', 'A price and a ship date changed. Check the dates and the total below.'),
  [CART_CHECK.mixedDates]: () => t('parcel_note', 'Your order ships in one parcel, when its last item is ready.'),
  [CART_CHECK.batchChoice]: () => t('check_batch_choice', 'An in-stock board could not be moved to pre-order. Remove it here, or buy it from its product page.'),
  [CART_CHECK.usEuOnly]: () => t('check_us_eu_only', 'An item in your cart ships to {{stock_scope}} addresses only. Remove it or choose an {{stock_scope}} delivery country.'),
  [CART_CHECK.market]: () => t('check_market', "Your cart moved to your delivery country's prices. Check the total below."),
};

/** The one-line notice for a checkout the server sent back to the cart. */
function checkNotice(check: string | null): string | null {
  return check && Object.hasOwn(CHECK_NOTICES, check) ? CHECK_NOTICES[check as CartCheck]() : null;
}

export default function CartPage() {
  const {cart, info, check, payments, country, shippingFrom, compat, choice, movedToPreorder, notPriced, buildDiscount} = useLoaderData<typeof loader>();
  const rootData = useRouteLoaderData<RootLoader>('root');
  // Lines moved out for a second order: kept in this browser so the list
  // survives a reload and the trip through checkout.
  const [removed, setRemoved] = useState<Removed>([]);
  useEffect(() => {
    setRemoved(storedSplitItems());
  }, []);
  const updateRemoved = (items: Removed) => {
    setRemoved(items);
    storeSplitItems(items);
  };
  // The move to pre-order says it once; the checkout's old refusal is not repeated.
  const notice = movedToPreorder && check === CART_CHECK.batchChoice ? null : checkNotice(check);
  const [announcement, setAnnouncement] = useState('');
  // A Ship to switch in flight: the destination gate (Checkout, the shops and
  // blocked notes) follows the picked country at once; Checkout stays
  // disabled until the loaders return it (lib/pending-ship-to.ts).
  const pendingShipTo = usePendingShipTo();
  return (
    <AnnounceContext.Provider value={setAnnouncement}>
    <div className="cart page-shell">
      <header className="page-header">
        <h1 className="page-title" id={CART_HEADING_ID} tabIndex={-1}><Txt id="cart.title" /></h1>
      </header>
      <div className="sr-only" role="status">{announcement}</div>
      {/* Every cart message: at the top, in the site's notice. */}
      {movedToPreorder ? (
        <Notice dismissible>
          {t('moved_elsewhere', 'In-stock boards ship to EU addresses only, so for this country they ship with the pre-order batch.')}
        </Notice>
      ) : null}
      {notPriced ? (
        <Notice tone="error">
          {t('not_priced', '{items}: not sold in {currency} for this delivery country, so it cannot be priced here. Remove it, or choose another delivery country.', {
            items: notPriced.lines.join(', '),
            currency: notPriced.currency,
          })}
        </Notice>
      ) : null}
      {notice ? <Notice tone="warn">{notice}</Notice> : null}
      {removed.length ? (
        <SplitReminder items={removed} cartHasLines={Boolean(cart?.lines.length)} onChange={updateRemoved} />
      ) : null}
      {cart?.lines.length ? <CompatAlert alert={compat} /> : null}
      {cart?.lines.length ? (
        <PopulatedCart
          cart={cart}
          choice={choice}
          buildDiscount={buildDiscount}
          info={info}
          payments={payments}
          country={cartQuoteCountry(pendingShipTo ?? country ?? cart.country, rootData?.visitorCountry ?? null, rootData?.usShippingRate ?? null)}
          usRate={rootData?.usShippingRate ?? null}
          shippingFrom={shippingFrom}
          onSplit={(items) => updateRemoved([...removed.filter((r) => !items.some((i) => i.id === r.id)), ...items])}
        />
      ) : (
        <div role="status"><EmptyCart /></div>
      )}
    </div>
    </AnnounceContext.Provider>
  );
}

/**
 * The lines taken out for a second order. While this order is still in the
 * cart, each links to its product page; once the cart is empty (the first
 * order is checked out), one button adds the same quantities back.
 */
function SplitReminder({
  items,
  cartHasLines,
  onChange,
}: {
  items: Removed;
  cartHasLines: boolean;
  onChange: (items: Removed) => void;
}) {
  const revalidator = useRevalidator();
  const country = useRouteLoaderData<RootLoader>('root')?.visitorCountry ?? null;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const addable = items.filter((item) => item.sku);
  const addBack = async () => {
    if (busy || !addable.length) return;
    setBusy(true);
    setError(null);
    try {
      await postCart(
        '/api/shopify/cart',
        withCountry(
          [
            ['intent', 'add'],
            ['lines', addable.map((item) => `${item.sku}:${item.quantity}`).join(',')],
          ],
          country,
        ),
      );
      onChange(items.filter((item) => !item.sku));
      void revalidator.revalidate();
    } catch (caught) {
      setError(
        caught instanceof CartAddError && (caught.status === 400 || caught.status === 409) && caught.message
          ? caught.message
          : (copyText('cart.line_update_failed') ?? 'Could not update. Try again.'),
      );
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="cart-split-reminder" role="status">
      <p>
        <strong>{t('split_title', 'Second order:')}</strong>{' '}
        {items.map((item, i) => (
          <span key={item.id}>
            {i ? ', ' : null}
            <Link to={item.href}>{t('split_item', '{quantity}x {name}', {quantity: item.quantity, name: item.name})}</Link>
          </span>
        ))}
      </p>
      <p className="cart-split-actions">
        {addable.length ? (
          <button type="button" className="cart-split-link" disabled={busy} onClick={() => void addBack()}>
            {busy ? t('split_adding', 'Adding…') : t('split_add_back', 'Add to cart')}
          </button>
        ) : null}
        <button type="button" className="cart-split-link" disabled={busy} onClick={() => onChange([])}>
          {t('split_dismiss', 'Clear')}
        </button>
      </p>
      {error ? <small className="cart-line-error" role="alert">{error}</small> : null}
    </div>
  );
}

/**
 * The parts that finish the build and the spares that go with it, as the
 * add-to-cart drawer offers them, each with an Add button. Hidden when
 * nothing applies.
 */
function CartSuggestions({cart, group}: {cart: ShopifyCart; group: 'build' | 'extras'}) {
  const rootData = useRouteLoaderData<RootLoader>('root');
  const revalidator = useRevalidator();
  const [busy, setBusy] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const visitor = rootData?.visitorCountry ?? null;
  const products = rootData?.familyProducts ?? [];
  const statuses = rootData?.productStatuses ?? {};
  const sellable = (handle: string) => isPurchasableStatus(statuses[handle]);
  const skus = cart.lines.map((l) => l.sku);
  const buildId = resolveBuild(BUILDS, null, skus);
  const buildLabel = BUILDS.builds.find((b) => b.id === buildId)?.label ?? null;
  const parts = resolveBuildSuggestions(
    products,
    buildSuggestionSpecs(BUILDS, buildId, cart.lines),
    sellable,
  );
  // Props are an accessory, not a build part: they join the add-ons.
  const build = parts.filter((p) => !isAccessory(p));
  const promises = cart.lines.map((l) => l.shipPromise);
  // A cheap add-on never holds the parcel back: one that ships later than
  // the cart is left out.
  const extras = [
    ...parts.filter(isAccessory),
    ...resolveBuildSuggestions(
      products,
      extraSuggestionSpecs(BUILDS, cart.lines, parts.map((s) => s.sku)),
      sellable,
    ),
  ]
    .filter((part) => !parcelDelay(promises, part.variant.shipPromise))
    .slice(0, 3);
  if (!(group === 'build' ? build : extras).length) return null;

  const add = async (part: BuildSuggestion) => {
    if (busy) return;
    setBusy(part.sku);
    setFailed(null);
    try {
      await postCart('/api/shopify/cart', withCountry([['sku', part.sku], ['qty', String(part.quantity)]], visitor));
      trackEvent('Recommendation Add', {
        props: {
          product: part.handle,
          source_product: 'cart',
          role: part.role,
          strategy: part.role === 'extra' ? 'accessory' : 'compatibility',
        },
      });
      void revalidator.revalidate();
    } catch {
      setFailed(part.sku);
    } finally {
      setBusy(null);
    }
  };

  const row = (part: BuildSuggestion) => {
    const image = part.variant.image ?? part.product.featuredImage;
    // A part that ships later than the parcel moves the whole parcel.
    const delay = parcelDelay(promises, part.variant.shipPromise);
    return (
      <li className="cart-added-suggestion" key={part.sku}>
        {image ? (
          <img src={shopifyImageUrl(image.url, 96)} alt="" width={48} height={48} loading="lazy" />
        ) : (
          <span className="cart-line-noimage" aria-hidden="true" />
        )}
        <div>
          <Link className="cart-added-suggestion-name" to={`/products/${part.product.handle}`} prefetch="intent">
            {part.quantity > 1 ? `${part.quantity}x ` : ''}
            {part.variant.title !== 'Default Title'
              ? `${part.product.title} ${variantDisplayName(part.product.handle, part.variant.title)}`
              : part.product.title}
          </Link>
          <LineShipChip
            promise={part.variant.shipPromise}
            parcel={heldBy(promises, part.variant.shipPromise)}
            className="cart-added-ship"
          />
          {delay ? (
            <small className="cart-added-delay" role="note">
              {/* The chip above names the later date. */}
              {t('upsell_delay_short', 'Holds your whole parcel until then (now {from}).', delay)}
            </small>
          ) : null}
        </div>
        <span className="cart-added-price">
          {formatPrice(Number(part.variant.price.amount) * part.quantity, part.variant.price.currencyCode)}
        </span>
        <button
          type="button"
          className="cart-added-add"
          disabled={busy !== null || revalidator.state !== 'idle'}
          onClick={() => void add(part)}
        >
          {failed === part.sku ? t('build_retry', 'Try again') : t('build_add', 'Add')}
        </button>
      </li>
    );
  };

  // The add-ons: a small card next to Checkout, open.
  if (group === 'extras') {
    return (
      <div className="cart-addons">
        <p className="cart-added-build-title">{t('extras_title', 'Add-ons')}</p>
        <ul className="cart-added-suggestions">{extras.map(row)}</ul>
      </div>
    );
  }
  // The rest of the quad: one card, one button for every part.
  const addAll = async () => {
    if (busy) return;
    setBusy('bundle');
    setFailed(null);
    try {
      await postCart('/api/shopify/cart', withCountry(bundleFields(build), visitor));
      trackEvent('Recommendation Add', {
        props: {product: build.map((p) => p.handle).join(','), source_product: 'cart', role: 'bundle', strategy: 'compatibility'},
      });
      void revalidator.revalidate();
    } catch {
      setFailed('bundle');
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className="cart-suggest">
      <BuildBundle
        parts={build}
        label={buildLabel}
        cartPromises={promises}
        busy={busy === 'bundle' || revalidator.state !== 'idle'}
        failed={failed === 'bundle'}
        onAdd={() => void addAll()}
      />
    </div>
  );
}

/**
 * When the parcel ships and arrives, once, next to Checkout. An order ships
 * as one parcel when its last item is ready, so the lines carry no date of
 * their own. Opened, it lists each item's own date (when they differ) and
 * the funding-target rule.
 */
function ParcelPanel({lines}: {lines: ShopifyCartLine[]}) {
  const promises = lines.map((l) => l.shipPromise);
  const promise = parcelPromise(promises) ?? promises.find(Boolean) ?? null;
  // In a stock region batch 1 ships within a week: no late-November date;
  // the US (on hold) gets none (`geoDeliveryLines`).
  const deliveryBy = latestDeliveryBy(useGeoParcel().deliveryLines(lines));
  if (!promise && !deliveryBy) return null;
  const mixed = new Set(promises.map((p) => p ?? '')).size > 1;
  return (
    <details className="cart-parcel">
      <summary>
        <span className="cart-parcel-label">{t('parcel_label', 'Your parcel')}</span>
        <span className="cart-parcel-when">
          <ShipChip promise={promise} ifFunded />
          {deliveryBy ? <small>{t('delivery_by', 'Delivery by {date}', {date: deliveryBy})}</small> : null}
        </span>
      </summary>
      <div className="cart-parcel-body">
        {mixed ? (
          <ul className="cart-parcel-items">
            {lines.map((line) => (
              <li key={line.id}>
                <span>{lineName(line)}</span>
                <ShipChip promise={line.shipPromise} ifFunded />
              </li>
            ))}
          </ul>
        ) : null}
        <p>
          {/* A parcel of the March batch states its promise in full, read as
              the confirmed batch even on a line that still names a target. */}
          {shortShipPromise(promise)?.kind === 'target' && promise
            ? shipLabelFromPromise(promise, 'long')
            : t('parcel_rule', 'Pre-orders ship with their batch. Cancel any time before delivery for a full refund.')}{' '}
          <Link prefetch="intent" to="/preorder">{copyText('product-chrome.buy_terms_link') ?? 'Pre-order terms'}</Link>
        </p>
      </div>
    </details>
  );
}

function EmptyCart() {
  return (
    <section className="cart-empty">
      <h2 className="cart-empty-title"><Txt id="cart.empty_title" /></h2>
      <Link className="cart-empty-link" to="/products" prefetch="intent"><Txt id="cart.empty_cta" /></Link>
    </section>
  );
}

function lineName(line: ShopifyCartLine): string {
  return lineDisplayName(line.handle, line.title, line.variantTitle);
}

/** Quantity changes in flight anywhere in the cart: totals are stale and
 *  checkout waits until Shopify has confirmed them. */
const PendingContext = createContext<(delta: number) => void>(() => {});

/** Polite announcements that outlive the control that caused them (a
 *  removed line unmounts). */
const AnnounceContext = createContext<(message: string) => void>(() => {});
const CART_HEADING_ID = 'cart-heading';

/** After a line is removed its row is gone and focus fell to <body>: move it
 *  to the next (else previous) row's Remove button, else the cart heading.
 *  Only from <body>: focus the buyer has already moved elsewhere stays put. */
function focusAfterRemove(sibling: Element | null) {
  const active = document.activeElement;
  if (active && active !== document.body) return;
  const target =
    sibling?.querySelector<HTMLElement>('.cart-line-remove') ??
    document.getElementById(CART_HEADING_ID);
  target?.focus();
}

/** "the frame and 4 motors": the build parts a cart still misses, in words. */
function listParts(roles: string[]): string {
  const word = (role: string) =>
    role === 'flight-controller' ? t('build_part_fc', 'the flight controller')
      : role === 'esc' ? t('build_part_esc', 'the ESC')
        : role === 'frame' ? t('build_part_frame', 'the frame')
          : role === 'motors' ? t('build_part_motors', '4 motors')
            : role;
  const words = roles.map(word);
  return words.length > 1 ? `${words.slice(0, -1).join(', ')} ${t('build_part_and', 'and')} ${words[words.length - 1]}` : words[0];
}

function PopulatedCart({
  cart,
  info,
  payments,
  country,
  usRate,
  shippingFrom,
  onSplit,
  choice = false,
  buildDiscount = null,
}: {
  /** The build discount: applied, or the roles a whole build still misses (null: no hint). */
  buildDiscount?: {applied: boolean; percent: number; missing: string[] | null} | null;
  /** Buy now or pre-order is on: each in-stock board is Buy now or Pre-order (`settleOffers`). */
  choice?: boolean;
  cart: ShopifyCart;
  info: Record<string, CartLineInfo>;
  payments: string[];
  /** The visitor's country: the VAT wording and whether checkout is
   *  offered for an available destination.
   *  Shipping is priced at Shopify checkout from the address. */
  country: string | null;
  /** The US rate while US sales are open, else null. */
  usRate: number | null;
  /** The international charge Shopify checkout starts from, per country. */
  shippingFrom: {country: string; price: {amount: string; currencyCode: string} | null} | null;
  onSplit: (items: Removed) => void;
}) {
  const revalidator = useRevalidator();
  const [inFlight, setInFlight] = useState(0);
  const onPending = useCallback((delta: number) => setInFlight((n) => Math.max(0, n + delta)), []);
  // A Ship to switch in flight anywhere (here or in the drawer) also holds Checkout.
  const switching = usePendingShipTo() != null;
  const pending = inFlight > 0 || revalidator.state !== 'idle' || switching;
  // Early bird prices stay on stock lines, but the note drops "preorder"
  // unless a line is a pre-order for this visitor (not batch 1 stock in a
  // stock region).
  const preorderSkus = new Set(useGeoParcel().preorderSkus(cart.lines));
  const anyEarlySku = useAnyEarlySku(cart.lines.map((line) => line.sku));
  // Buy now or pre-order: the line's own price says whether it is early bird
  // (a board's SKU sells at retail as Buy now and early bird as Pre-order),
  // and every cart line is a pre-order.
  const stockEarly = useAnyEarlySku(cart.lines.filter((line) => !preorderSkus.has(line.sku)).map((line) => line.sku)) && !choice;
  const anyEarly = choice ? cart.lines.some((line) => info[line.id]?.early) : anyEarlySku;
  // Pre-order lane: the cart holds pre-orders, and with any March line the
  // whole order ships together by the batch's date. Said once, at the top.
  const together = choice && cart.lines.some((line) => info[line.id]?.ships === 'preorder');
  // The March lines a buyer takes out to get the in-stock boards now: once
  // they are out, the boards move back to stock (settleOffers).
  const stockLater = together && cart.lines.some((line) => info[line.id]?.stockBoard)
    ? cart.lines.filter((line) => !info[line.id]?.stockBoard).map((line) => line.id)
    : [];
  const allStock = choice && cart.lines.every((line) => info[line.id]?.ships === 'now');
  // UK, CH, NO: "Import VAT and duties: paid by you on delivery, unless collected at checkout."
  const dutiesNote = useGeoDutiesNote();
  const discount = cartDiscountCode(cart.discountCodes);
  // What the codes took off: each line's total before and after them. The
  // subtotal Shopify reports is already after the codes.
  const undiscounted = cart.lines.reduce((sum, line) => sum + Number((line.undiscounted ?? line.total).amount), 0);
  const saved = Math.round((undiscounted - Number(cart.subtotal.amount)) * 100) / 100;

  // One parcel per order: when lines ship at different times, the early
  // ones wait for the last. Lines waiting for different funding targets do
  // not ship together even when their promise reads the same.
  const mixed = hasMixedShipDates(cart, info);
  // Checkout is refused for a blocked country, for one sold only through
  // shops and for an EU country not open yet; the cart
  // says which and links onward.
  const quote = shippingQuote(country, undefined, usRate);
  const quoteKind = quote?.kind;
  // The flat rate the shipping page lists, shown before Shopify: the US in
  // dollars, the EU in euro (VAT included).
  const shippingRate =
    quote?.kind === 'direct' && quote.rate !== null ? formatPrice(quote.rate, quote.zone === 'us' ? 'USD' : 'EUR') : null;
  // A US buyer: every line carries the US delivery notice.
  const usBuyer = usRate != null && country === 'US';
  const international = quote?.kind === 'direct' && quote.zone === 'international';
  const internationalFrom = international && shippingFrom?.country === quote.country ? shippingFrom.price : null;
  const shipBlocked = quoteKind === 'blocked';
  const throughShops = quoteKind === 'shops';
  const closed = quoteKind === 'closed';
  const vatIncluded = paysEuVat(country);
  const overLimit = cart.lines.some((line) => {
    const max = info[line.id]?.maxQuantity;
    return max != null && line.quantity > max;
  });
  // A non-EU destination cannot take a line that ships to the EU only: the
  // buyer removes it or picks an EU country.
  const euOnlyForUs = (usBuyer || international) && cart.lines.some((line) => info[line.id]?.euOnly);
  // A Buy now board with a March item: one of the two actions comes first.
  const choiceOpen = batchChoiceConflict(cart, info);
  const blocked = pending || overLimit || euOnlyForUs;
  const checkoutRef = useRef<HTMLButtonElement>(null);
  const pendingStyle = pending ? {opacity: 0.5} : undefined;

  return (
    <PendingContext.Provider value={onPending}>
      <section className="cart-main">
        <div className="cart-details">
          {euOnlyForUs ? (
            <Notice tone="error">
              {t('check_non_eu_only', 'An item in your cart ships to {{stock_scope}} addresses only. Remove it or choose an {{stock_scope}} delivery country.')}
            </Notice>
          ) : null}
          {choiceOpen ? <Notice tone="warn">{CHECK_NOTICES[CART_CHECK.batchChoice]()}</Notice> : null}
          {together ? (
            <div className="cart-together" data-cart-together>
              <p>{t('together', 'Everything in this cart ships together by {date}.', {date: SHIP_BY})}</p>
              {stockLater.length && stockLater.length < cart.lines.length ? (
                <SplitButton
                  cart={cart}
                  later={stockLater}
                  label={t('split_stock', 'Want the in-stock boards in a few days? Order them separately.')}
                  onSplit={onSplit}
                />
              ) : null}
            </div>
          ) : allStock ? (
            <p className="cart-together" data-cart-together>
              {t('in_stock_all', 'Everything in this cart is in stock and ships within a week.')}
            </p>
          ) : null}
          <div className="cart-sheet-head" aria-hidden="true">
            <Txt id="cart.sheet_head_item" className="cart-sheet-head-item" />
            <Txt id="cart.sheet_head_qty" className="cart-sheet-head-qty" />
            <Txt id="cart.sheet_head_total" className="cart-sheet-head-total" />
          </div>
          <ul className="cart-lines-scroll" aria-label={copyText('cart.sr_line_items') ?? 'Line items'}>
            {sortCartLines(cart.lines).map((line) => (
              <CartLine key={line.id} line={line} info={info[line.id]} pending={pending} />
            ))}
          </ul>
        </div>
        <div className="cart-summary-page" aria-busy={pending || undefined}>
          <CountryPicker
            variant="field"
            country={country}
            className="ship-to cart-ship-to"
            onBusy={(busy) => onPending(busy ? 1 : -1)}
          />
          <dl className="cart-register">
            {saved > 0 ? (
              <>
                <div className="cart-register-row">
                  <dt>{t('register_items', 'Items')}</dt>
                  <dd style={pendingStyle}>{formatPrice(undiscounted, cart.subtotal.currencyCode)}</dd>
                </div>
                <div className="cart-register-row is-discount">
                  <dt>
                    {buildDiscount?.applied && !discount
                      ? t('register_build_discount', 'Build discount ({percent}%)', {percent: buildDiscount.percent})
                      : discount && !buildDiscount?.applied
                        ? t('register_discount_code', 'Discount ({code})', {code: discount.code})
                        : t('register_discount', 'Discount')}
                  </dt>
                  <dd style={pendingStyle}>−{formatPrice(saved, cart.subtotal.currencyCode)}</dd>
                </div>
              </>
            ) : null}
            <div className="cart-register-row is-total">
              <dt>
                {vatIncluded
                  ? t('register_subtotal_vat', 'Subtotal (incl. VAT)')
                  : t('register_subtotal', 'Subtotal')}
              </dt>
              <dd style={pendingStyle}>{formatPrice(cart.subtotal.amount, cart.subtotal.currencyCode)}</dd>
            </div>
            {shippingRate ? (
              <div className="cart-register-row">
                <dt>{t('shipping_row', 'Shipping to {country}', {country: countryName(country ?? '')})}</dt>
                <dd style={pendingStyle}>{shippingRate}</dd>
              </div>
            ) : internationalFrom ? (
              <div className="cart-register-row">
                <dt>{t('shipping_row', 'Shipping to {country}', {country: countryName(country ?? '')})}</dt>
                <dd style={pendingStyle} className="cart-register-from">
                  {t('shipping_from', 'from {price}, confirmed at checkout', {price: formatPrice(internationalFrom.amount, internationalFrom.currencyCode)})}
                </dd>
              </div>
            ) : null}
          </dl>
          {buildDiscount?.missing?.length ? (
            <p className="cart-build-hint">
              {t('build_discount_hint', 'Add {parts} for {percent}% off the build.', {
                parts: listParts(buildDiscount.missing),
                percent: buildDiscount.percent,
              })}
            </p>
          ) : null}
          <EarlyBirdNote show={anyEarly} stock={stockEarly} className="cart-summary-note" />
          {usBuyer && cart.subtotal.currencyCode === 'USD' ? (
            <p className="cart-summary-note">{t('us_price_note', 'Duties included')}</p>
          ) : null}
          {shippingRate && offersPickup(country) ? (
            <p className="cart-summary-note">{t('pickup_note', 'Or pick up free at our Leuven office: choose Pickup at checkout.')}</p>
          ) : null}
          {shippingRate || internationalFrom ? null : (
            <p className="cart-summary-note">{t('shipping_at_checkout', 'Shipping calculated at checkout')}</p>
          )}
          {dutiesNote ? <p className="cart-summary-note">{dutiesNote}</p> : null}
          {international ? (
            <p className="cart-summary-note">
              {dutiesNote
                ? t('international_note_near', 'No EU VAT charged. Shipping is confirmed at checkout.')
                : t('international_note', 'No EU VAT charged. Shipping is confirmed at checkout. Import taxes may be due on delivery.')}
            </p>
          ) : null}
          {/* One parcel, one date: said once here, not under every line. */}
          <ParcelPanel lines={cart.lines} />
          {mixed && !together ? <MixedNote cart={cart} info={info} onSplit={onSplit} /> : null}
          {/* The cheap add-ons sit next to Checkout, where the buyer decides. */}
          {shipBlocked || throughShops || closed ? null : <CartSuggestions cart={cart} group="extras" />}
          {shipBlocked ? (
            <p className="cart-summary-note" role="note">
              {t('checkout_blocked', 'Not available in {country}.', {country: countryName(country ?? '')})}{' '}
              <Link to="/end-use">{t('checkout_blocked_link', 'End-Use Policy')}</Link>
            </p>
          ) : throughShops ? (
            <p className="cart-summary-note" role="note">
              {usRate != null
                ? t('checkout_shops_us', 'Consumer checkout is not available for this destination.')
                : t('checkout_shops', 'Consumer checkout is not available for this destination.', {country: countryName(country ?? '')})}{' '}
              <Link to="/wholesale">{t('checkout_shops_trade', 'EU or US retailer enquiries')}</Link>
              {', '}
              <Link to="/newsletter">{t('checkout_shops_notify', 'Get launch news')}</Link>
            </p>
          ) : closed ? (
            <p className="cart-summary-note" role="note">
              {t('checkout_closed', 'Orders are not open for {country}.', {country: countryName(country ?? '')})}{' '}
              <Link to="/newsletter">{t('checkout_shops_notify', 'Get launch news')}</Link>
            </p>
          ) : (
            <>
            {discount ? (
            <Form method="post" action="/api/shopify/cart" className="cart-code">
              <input type="hidden" name="intent" value="discount" />
              <input type="hidden" name="code" value="" />
              <p className="text-[13px]" role="status">
                {discount.applicable
                  ? t('discount_code_applied', 'Code {code} applied.', {code: discount.code})
                  : t('discount_code_inactive', 'Code {code} does not apply to this cart.', {code: discount.code})}
              </p>
              <button type="submit" className="mt-1 text-[13px] underline underline-offset-4">{t('discount_code_remove', 'Remove code')}</button>
            </Form>
            ) : (
            <Form method="post" action="/api/shopify/cart" className="cart-code">
              <input type="hidden" name="intent" value="discount" />
              <label className="block text-[13px] text-[var(--color-text-muted)]">
                {t('discount_code', 'Discount code')}
                <span className="mt-1 flex gap-2">
                  <input name="code" maxLength={40} autoComplete="off" spellCheck={false} className="block w-full rounded-[var(--r-xs)] border border-[var(--color-field-border)] bg-transparent px-3 py-2 text-[16px] uppercase text-[var(--color-text)]" />
                  <button type="submit" className="shrink-0 rounded-[var(--r-xs)] border border-[var(--color-field-border)] px-3 text-[13px] text-[var(--color-text)]">{t('discount_code_apply', 'Apply')}</button>
                </span>
              </label>
            </Form>
            )}
            <Form
              id={CHECKOUT_FORM_ID}
              method="post"
              action="/api/shopify/cart"
              onSubmit={(event) => {
                if (blocked || choiceOpen) {
                  event.preventDefault();
                  return;
                }
                trackCheckoutClick(cart.subtotal, 'cart');
              }}
            >
              <input type="hidden" name="intent" value="checkout" />
              {country ? <input type="hidden" name="country" value={country} /> : null}
              {/* This page shows the one-parcel line, so checkout may go on. */}
              {mixed ? <input type="hidden" name={DATES_SEEN_FIELD} value="1" /> : null}
              <button ref={checkoutRef} className="cart-checkout-cta" type="submit" disabled={blocked || choiceOpen} aria-disabled={blocked || choiceOpen || undefined}>
                {pending ? t('checkout_updating', 'Updating cart…') : <Txt id="cart.checkout_cta" />}
              </button>
            </Form>
            </>
          )}
          <PaymentMarks methods={payments} />
          <Txt id="cart.note_terms" as="p" className="cart-summary-note cart-terms [&_a]:underline! [&_a]:underline-offset-4" />
        </div>
        <CartSuggestions cart={cart} group="build" />
      </section>
      {shipBlocked || throughShops || closed ? null : (
        <CheckoutBar
          target={checkoutRef}
          subtotal={formatPrice(cart.subtotal.amount, cart.subtotal.currencyCode)}
          vatIncluded={vatIncluded}
          promise={parcelPromise(cart.lines.map((l) => l.shipPromise))}
          blocked={blocked || choiceOpen}
          pending={pending}
        />
      )}
    </PendingContext.Provider>
  );
}

const CHECKOUT_FORM_ID = 'cart-checkout';

/** The day every pre-order ships by, "31 March 2027" (sales-model.ts). */
const SHIP_BY = salesDay(SALES.shipsBy);

/**
 * The phone's checkout bar: subtotal, the parcel's ship date and Checkout,
 * fixed to the bottom of the screen while the summary's own Checkout is out
 * of view. Its button submits the summary form, so the same checks and
 * fields apply. Wide screens keep the summary in view and hide it (CSS).
 */
function CheckoutBar({
  target,
  subtotal,
  vatIncluded,
  promise,
  blocked,
  pending,
}: {
  target: React.RefObject<HTMLButtonElement | null>;
  subtotal: string;
  vatIncluded: boolean;
  promise: string | null;
  blocked: boolean;
  pending: boolean;
}) {
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    const el = target.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    // Hidden only while the summary's Checkout is wholly on screen.
    const observer = new IntersectionObserver(([entry]) => setHidden(entry.intersectionRatio > 0.99), {threshold: [0, 1]});
    observer.observe(el);
    return () => observer.disconnect();
  }, [target]);
  return (
    <div className={`cart-bar${hidden ? ' is-hidden' : ''}`} inert={hidden || undefined}>
      <div className="cart-bar-sum">
        <span className="cart-bar-total">
          {subtotal}
          <small>{vatIncluded ? t('register_subtotal_vat', 'Subtotal (incl. VAT)') : t('register_subtotal', 'Subtotal')}</small>
        </span>
        <ShipChip promise={promise} ifFunded className="cart-bar-ship" />
      </div>
      <button className="cart-bar-checkout" type="submit" form={CHECKOUT_FORM_ID} disabled={blocked} aria-disabled={blocked || undefined}>
        {pending ? t('checkout_updating', 'Updating cart…') : <Txt id="cart.checkout_cta" />}
      </button>
    </div>
  );
}

/** Shopify's names for the marks, as a buyer knows them, and the official
 *  mark (activemerchant/payment_icons, MIT) under /payments where one exists. */
const PAYMENT_MARKS: Record<string, {name: string; icon?: string}> = {
  VISA: {name: 'Visa', icon: 'visa'},
  MASTERCARD: {name: 'Mastercard', icon: 'master'},
  AMERICAN_EXPRESS: {name: 'American Express', icon: 'american_express'},
  DISCOVER: {name: 'Discover'},
  DINERS_CLUB: {name: 'Diners'},
  JCB: {name: 'JCB'},
  APPLE_PAY: {name: 'Apple Pay', icon: 'apple_pay'},
  GOOGLE_PAY: {name: 'Google Pay', icon: 'google_pay'},
  SHOPIFY_PAY: {name: 'Shop Pay', icon: 'shopify_pay'},
  ANDROID_PAY: {name: 'Google Pay', icon: 'google_pay'},
};

/** One row of the payment marks checkout accepts, from the shop's payment
 *  settings. Nothing when Shopify reports none. */
function PaymentMarks({methods}: {methods: string[]}) {
  const seen = new Set<string>();
  const marks = methods
    .map((m) => PAYMENT_MARKS[m])
    .filter((m): m is {name: string; icon?: string} => Boolean(m) && !seen.has(m.name) && Boolean(seen.add(m.name)));
  if (!marks.length) return null;
  return (
    <ul className="cart-payments" aria-label={t('payments_aria', 'Payment methods')}>
      {marks.map((m) => (
        <li key={m.name} title={m.name}>
          {m.icon ? (
            <img src={`/payments/${m.icon}.svg`} alt={m.name} width={38} height={24} loading="lazy" decoding="async" />
          ) : (
            <span className="cart-payments-name">{m.name}</span>
          )}
        </li>
      ))}
    </ul>
  );
}

/**
 * Lines that ship at different times go in one parcel when the last is
 * ready: "One parcel, Ships by 31 Mar 2027 if funded". When some lines have a
 * date of their own, a quiet link takes the rest out of this order so they
 * can be ordered separately.
 */
function MixedNote({
  cart,
  info,
  onSplit,
}: {
  cart: ShopifyCart;
  info: Record<string, CartLineInfo>;
  onSplit: (items: Removed) => void;
}) {
  const plan = splitPlan(cart, info);
  // The month of the lines the buyer would get sooner by splitting.
  const sooner = plan ? soonerMonth(cart.lines.map((l) => l.shipPromise)) : null;
  return (
    <div className="cart-mixed-note" role="note">
      <p className="cart-summary-note">{t('parcel_note', 'Your order ships in one parcel, when its last item is ready.')}</p>
      {plan ? (
        <SplitButton
          cart={cart}
          later={plan.later}
          label={sooner
            ? t('split_link', 'Want the {month} items sooner? Order them separately.', {month: sooner})
            : t('split_link_plain', 'Want the earlier items sooner? Order them separately.')}
          onSplit={onSplit}
        />
      ) : null}
    </div>
  );
}

/**
 * Takes `later` out of this order and remembers it (SplitReminder), so the
 * rest ships on its own date and the buyer orders those lines afterwards.
 */
function SplitButton({
  cart,
  later,
  label,
  onSplit,
}: {
  cart: ShopifyCart;
  later: string[];
  label: string;
  onSplit: (items: Removed) => void;
}) {
  const revalidator = useRevalidator();
  const onPending = useContext(PendingContext);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const split = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setFailed(false);
    onPending(1);
    try {
      await postCart('/api/shopify/cart', [['intent', 'remove'], ...later.map((id): [string, string] => ['lineId', id])]);
      onSplit(
        cart.lines
          .filter((l) => later.includes(l.id))
          .map((l) => ({
            id: l.id,
            name: lineName(l),
            href: variantLink(l.handle, l.selectedOptions),
            sku: l.sku,
            quantity: l.quantity,
          })),
      );
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
      onPending(-1);
      void revalidator.revalidate();
    }
  };
  return (
    <>
      <Form method="post" action="/api/shopify/cart" onSubmit={(event) => void split(event)} className="cart-split-form">
        <input type="hidden" name="intent" value="remove" />
        {later.map((id) => <input key={id} type="hidden" name="lineId" value={id} />)}
        <button type="submit" className="cart-split-link" disabled={busy}>
          {busy ? t('split_busy', 'Removing…') : label}
        </button>
      </Form>
      {failed ? (
        <small className="cart-line-error" role="alert">
          {copyText('cart.line_update_failed') ?? 'Could not update. Try again.'}
        </small>
      ) : null}
    </>
  );
}

function CartLine({
  line,
  info,
  pending,
}: {
  line: ShopifyCartLine;
  info: CartLineInfo | undefined;
  pending: boolean;
}) {
  const max = info?.maxQuantity ?? null;
  return (
    <li className="cart-line cart-line--sheet">
      <div className="cart-sheet-row">
        {line.image ? (
          <img src={shopifyImageUrl(line.image.url, 112)} alt={line.image.altText ?? line.title} width={56} height={56} />
        ) : (
          <span className="cart-line-noimage" aria-hidden="true">{line.title.slice(4, 5) || line.title[0]}</span>
        )}
        <div className="cart-sheet-item">
          <Link to={variantLink(line.handle, line.selectedOptions)}><strong>{lineName(line)}</strong></Link>
          {max !== null && line.quantity > max ? (
            <small className="cart-line-error" role="alert">{t('line_over_batch', 'Only {left} left. Lower the quantity.', {left: max})}</small>
          ) : max !== null && max < MAX_LINE_QUANTITY && line.quantity >= max ? (
            <small>{t('paid_left', '{left} left', {left: max})}</small>
          ) : null}
        </div>
        <div className="cart-sheet-qty">
          <LineQuantity
            line={line}
            name={lineName(line)}
            max={max === null ? MAX_LINE_QUANTITY : Math.min(MAX_LINE_QUANTITY, max)}
          />
        </div>
        <div className="cart-sheet-total" style={pending ? {opacity: 0.5} : undefined}>
          {line.undiscounted ? (
            <s className="cart-sheet-was">{formatPrice(line.undiscounted.amount, line.undiscounted.currencyCode)}</s>
          ) : null}
          {formatPrice(line.total.amount, line.total.currencyCode)}
          {line.quantity > 1 ? (
            <small className="cart-sheet-unit">
              {(copyText('cart.line_each') ?? '{price} each').replace(
                '{price}',
                formatPrice(Number(line.total.amount) / line.quantity, line.total.currencyCode),
              )}
            </small>
          ) : null}
        </div>
      </div>
    </li>
  );
}

/**
 * Quantity stepper. Clicks change the number at once and are sent together
 * a moment after the last one, so fast clicking never drops a step; the
 * control reports busy while Shopify confirms, and the cart holds checkout
 * until then. Without JavaScript each button is a plain form post that
 * reloads /cart.
 */
function LineQuantity({line, name, max}: {line: ShopifyCartLine; name: string; max: number}) {
  const revalidator = useRevalidator();
  const onPending = useContext(PendingContext);
  const announce = useContext(AnnounceContext);
  const neighbourRef = useRef<Element | null>(null);
  const [quantity, setQuantity] = useState(line.quantity);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const pending = useRef(false);

  // Take the server value once nothing of ours is in flight.
  useEffect(() => {
    if (!pending.current) setQuantity(line.quantity);
  }, [line.quantity]);
  useEffect(
    () => () => {
      window.clearTimeout(timer.current);
      if (pending.current) onPending(-1);
    },
    [onPending],
  );

  const begin = () => {
    if (!pending.current) onPending(1);
    pending.current = true;
  };

  const send = async (fields: Array<[string, string]>) => {
    const removing = fields.some(([key, value]) => key === 'intent' && value === 'remove');
    let failed = false;
    setBusy(true);
    setError(null);
    try {
      await postCart('/api/shopify/cart', fields);
    } catch (caught) {
      // A 409 carries a sentence for the buyer (paid batch, stale line).
      setError(
        caught instanceof CartAddError && caught.status === 409 && caught.message
          ? caught.message
          : (copyText('cart.line_update_failed') ?? 'Could not update. Try again.'),
      );
      failed = true;
      setQuantity(line.quantity);
    } finally {
      pending.current = false;
      setBusy(false);
      try {
        await revalidator.revalidate();
      } finally {
        onPending(-1);
      }
      if (removing && !failed) {
        announce(t('line_removed', 'Removed {name}', {name}));
        focusAfterRemove(neighbourRef.current);
      }
    }
  };

  const step = (event: React.FormEvent<HTMLFormElement>, next: number) => {
    event.preventDefault();
    if (next < 1 || (next > quantity && next > max)) return;
    setQuantity(next);
    begin();
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      void send([['intent', 'update'], ['lineId', line.id], ['quantity', String(next)]]);
    }, 400);
  };

  // Sold singly, used in sets (4 motors per quad): offer the rest of the set.
  const set = setSize(line.handle);
  const toSet = set && quantity % set !== 0 ? set - (quantity % set) : 0;
  const completeSet = () => {
    const next = quantity + toSet;
    if (next > max) return;
    setQuantity(next);
    begin();
    window.clearTimeout(timer.current);
    void send([['intent', 'update'], ['lineId', line.id], ['quantity', String(next)]]);
  };

  const remove = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    window.clearTimeout(timer.current);
    // The row unmounts and is gone after the reload: keep the neighbour.
    const row = event.currentTarget.closest('li');
    neighbourRef.current = row?.nextElementSibling ?? row?.previousElementSibling ?? null;
    begin();
    void send([['intent', 'remove'], ['lineId', line.id]]);
  };

  return (
    <div className="cart-line-quantity cart-line-quantity--sheet" aria-busy={busy || undefined}>
      <div className="cart-sheet-stepper">
        <LineForm line={line} quantity={Math.max(1, quantity - 1)} disabled={quantity <= 1} onSubmit={(e) => step(e, quantity - 1)} label={copyText('cart.line_decrease_aria') ?? 'Decrease quantity'}>−</LineForm>
        <span className="cart-sheet-qty-value" aria-hidden="true">{quantity}</span>
        <span className="sr-only" role="status">{t('line_qty_announce', 'Quantity {count}, {name}', {count: quantity, name})}</span>
        <LineForm line={line} quantity={Math.min(max, quantity + 1)} disabled={quantity >= max} onSubmit={(e) => step(e, quantity + 1)} label={copyText('cart.line_increase_aria') ?? 'Increase quantity'}>+</LineForm>
      </div>
      <Form method="post" action="/api/shopify/cart" onSubmit={remove}>
        <input type="hidden" name="intent" value="remove" />
        <input type="hidden" name="lineId" value={line.id} />
        <button
          type="submit"
          className="cart-line-remove"
          disabled={busy}
          aria-label={t('line_remove_named', 'Remove {name}', {name})}
          title={t('line_remove_named', 'Remove {name}', {name})}
        >
          <svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3" />
          </svg>
        </button>
      </Form>
      {toSet && quantity + toSet <= max ? (
        <button type="button" className="cart-line-set text-link" disabled={busy} onClick={completeSet}>
          {t('line_set_add', '+ {count} for a set of {set}', {count: toSet, set: set ?? 4})}
        </button>
      ) : null}
      {error ? (
        <small className="cart-line-error" role="alert">{error}</small>
      ) : quantity >= max && max >= MAX_LINE_QUANTITY ? (
        <small className="cart-line-max">
          {t('line_max', 'Max {count} per order', {count: MAX_LINE_QUANTITY})}
        </small>
      ) : null}
    </div>
  );
}

function LineForm({line, quantity, disabled, label, onSubmit, children}: {line: ShopifyCartLine; quantity: number; disabled?: boolean; label: string; onSubmit: (event: React.FormEvent<HTMLFormElement>) => void; children: React.ReactNode}) {
  return (
    <Form method="post" action="/api/shopify/cart" onSubmit={onSubmit}>
      <input type="hidden" name="intent" value="update" />
      <input type="hidden" name="lineId" value={line.id} />
      <input type="hidden" name="quantity" value={quantity} />
      {/* At the limit it stays focusable (aria-disabled) but is not a submit button: no JavaScript, no post. */}
      <button type={disabled ? 'button' : 'submit'} aria-disabled={disabled || undefined} aria-label={label}>{children}</button>
    </Form>
  );
}
