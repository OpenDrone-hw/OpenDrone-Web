import {batchChoiceOn} from '~/lib/shopify-storefront';
import {catalogHasPreorders} from '~/lib/catalog';
import {useEffect} from 'react';
import {useNonce} from '~/lib/csp';
import {
  Outlet,
  useRouteError,
  isRouteErrorResponse,
  type HeadersFunction,
  type ShouldRevalidateFunction,
  Links,
  Meta,
  Scripts,
  ScrollRestoration,
  useLocation,
  useRouteLoaderData,
} from 'react-router';
import type {Route} from './+types/root';
import favicon from '~/assets/favicon.svg';
import interVarWoff2 from '~/assets/fonts/inter-var.woff2';
import {comingSoonFlag, resolveAllStatuses, roadmapStatusMap} from '~/lib/coming-soon';
import {shopShownOpen} from '~/lib/shopify-cart-action';
import {fetchStatusFlagsFast} from '~/lib/roadmap-data';
import {launchedStatusFlags} from '~/lib/launched-roadmap';
import {CAMPAIGN} from '~/lib/catalog-client';
import {toRootCards} from '~/lib/catalog';
import {buyerCountry, geoCountryForRequest, isIsoCountry} from '~/lib/shipping-rates';
import {resolveRegion} from '~/lib/region';
import {DEALER_SESSION_KEY} from '~/lib/wholesale-codes';
import {isInternationalRegion} from '~/lib/preorder-campaign';
import {usSalesRate} from '~/lib/us-sales';
import {commerceHandoff, customerAccountUrl, SHOPIFY_CART_PATH} from '~/lib/shop-links';
import {MARKETS_PATH} from '~/lib/country-picker';
import {appCommerceEnabled, readCart} from '~/lib/commerce/app-api';
import {accountsEnabled} from '~/lib/accounts/config';
import {hasSessionCookie} from '~/lib/accounts/sessions';
import {appAccountsEnabled, hasSessionCookie as hasAppSessionCookie} from '~/lib/commerce/app-account';
import resetStyles from '~/styles/reset.css?url';
import appStyles from '~/styles/app.css?url';
import siteUiStyles from '~/styles/site-ui.css?url';
import {PageLayout} from './components/PageLayout';
import {SignalLost} from './components/SignalLost';
import {Txt} from './components/Txt';
import {copyText} from '~/lib/copy';
import {getCompanyIdentity} from '~/lib/company';
import {localeFromPathname, seoLocaleTag} from '~/lib/i18n';
import {announcementOn, GEO_BANNER_DISMISSED_KEY, geoAvailabilityRegion} from '~/lib/geo-availability';
import {buildOrgJsonLd, buildSeoMeta} from '~/lib/seo';
import {themeOverrideCss} from '~/lib/theme-overrides';
import {installViewTransitionGuard} from '~/lib/view-transition';
import {captureAttribution} from '~/lib/growth/attribution';
import {startVisits, visitPage} from '~/lib/growth/visits';
import {visitStatsOn} from '~/lib/growth/visit-shared';
import {PLAUSIBLE_SCRIPT_SRC, PLAUSIBLE_SNIPPET, initPlausible, trackEvent} from '~/lib/growth/plausible';

export type RootLoader = typeof loader;

/**
 * Root meta - the fallback when no deeper route supplies meta, and the ONLY
 * meta that runs when an error renders root's ErrorBoundary (meta from
 * routes below the rendering boundary is discarded, which is why the 404
 * page used to ship an empty <title>). Healthy routes with their own meta
 * export override this wholesale (meta v2 semantics).
 */
export const meta: Route.MetaFunction = ({error}) => {
  if (!error) return buildSeoMeta({});
  const status = isRouteErrorResponse(error) ? error.status : 500;
  return buildSeoMeta({
    title:
      status === 404
        ? (copyText('not-found.meta_title') ?? 'Signal lost')
        : (copyText('not-found.error_meta_title') ?? 'Something went wrong'),
    description:
      status === 404
        ? (copyText('not-found.meta_description') ??
          'This page does not exist. Return to home.')
        : (copyText('not-found.error_meta_description') ??
          'An unexpected error occurred.'),
    robots: 'noindex,nofollow',
  });
};

/**
 * Every page can show the batch 1 line for the visitor's CF-IPCountry
 * (app/lib/geo-availability.ts) besides prices and buy gates for the ship-to
 * cookie, so no shared cache may store a page. Cloudflare ignores `Vary` on
 * HTML, so `private` is what keeps the edge from serving one country's copy
 * and JSON-LD to another; `Vary` tells any other cache in between. A route
 * with its own `headers` export (the cart's `no-store`) replaces this one.
 */
export const headers: HeadersFunction = () => ({
  'Cache-Control': 'private, no-cache',
  Vary: 'CF-IPCountry, Cookie, Accept-Language',
});

const onMarkets = ({pathname}: URL) => pathname === MARKETS_PATH || pathname === `${MARKETS_PATH}/`;

/**
 * This is important to avoid re-fetching root queries on sub-navigations
 */
export const shouldRevalidate: ShouldRevalidateFunction = ({
  formMethod,
  currentUrl,
  nextUrl,
}) => {
  // revalidate when a mutation is performed e.g add to cart, login...
  if (formMethod && formMethod !== 'GET') return true;

  // revalidate when manually revalidating via useRevalidator
  if (currentUrl.toString() === nextUrl.toString()) return true;

  // A ?country=XX link changes the visitor country and the batch 1 line.
  if (currentUrl.searchParams.get('country') !== nextUrl.searchParams.get('country')) return true;

  // Refresh on entry and discard any missing offers on the way back to the shop.
  if (onMarkets(currentUrl) !== onMarkets(nextUrl)) return true;

  // Defaulting to no revalidation for root loader data to improve performance.
  // When using this feature, you risk your UI getting out of sync with your server.
  // Use with caution. If you are uncomfortable with this optimization, update the
  // line below to `return defaultShouldRevalidate` instead.
  // For more details see: https://remix.run/docs/en/main/route/should-revalidate
  return false;
};

/**
 * The main and reset stylesheets are added in the Layout component
 * to prevent a bug in development HMR updates.
 *
 * This avoids the "failed to execute 'insertBefore' on 'Node'" error
 * that occurs after editing and navigating to another page.
 *
 * It's a temporary fix until the issue is resolved.
 * https://github.com/remix-run/remix/issues/9242
 */
export function links() {
  return [
    {rel: 'preconnect', href: 'https://cdn.shopify.com'},
    // Preload the above-the-fold typefaces so first paint doesn't flash
    // system fallbacks then reflow on swap. Fonts fetch in CORS mode even
    // same-origin, so crossorigin is required for the preload to match the
    // @font-face request and not double-download. The hrefs are the Vite
    // asset imports, not /fonts/ paths: app.css is served from the CDN and
    // resolves its url() against that origin, so only an identical hashed
    // URL on both sides makes the preload actually satisfy the font request.
    // - Inter: body text.
    // JetBrains Mono is deliberately NOT preloaded: its 64 KB competes with the
    // LCP image on slow mobile links, and app.css has a metric-matched
    // fallback + font-display: swap, so the swap causes no layout shift.
    {
      rel: 'preload',
      href: interVarWoff2,
      as: 'font',
      type: 'font/woff2',
      crossOrigin: 'anonymous',
    },
    {rel: 'icon', type: 'image/svg+xml', href: favicon},
    // PNG fallbacks for browsers that ignore SVG favicons, iOS home-screen,
    // and PWA install. Files live in /public (served from the site root).
    {rel: 'apple-touch-icon', href: '/apple-touch-icon.png'},
    {rel: 'manifest', href: '/manifest.json'},
  ];
}

export async function loader(args: Route.LoaderArgs) {
  const {env} = args.context;
  // The catalog and the live roadmap flags are independent: fetch them
  // together instead of one after the other (up to 400 ms saved on a cold
  // status cache).
  const [criticalData, liveFlags] = await Promise.all([
    loadCriticalData(args),
    args.context.timing.time('status', fetchStatusFlagsFast(env.GITHUB_STATUS_TOKEN, 400, args.context.waitUntil)),
  ]);

  const company = getCompanyIdentity(env as unknown as Record<string, string | undefined>);
  // Derive locale from the URL path so /nl/* actually renders <html lang="nl">.
  // Hydrogen's storefront.i18n is pinned to EN/US in app/lib/context.ts and
  // doesn't follow the URL; using it would force every page to en_US.
  const urlLocale = localeFromPathname(new URL(args.request.url).pathname);
  const locale = urlLocale ? seoLocaleTag(urlLocale) : 'en_US';

  // Live roadmap statuses (GitHub status-* topics over the static list),
  // resolved once here so every card, buy module and feed sees the same
  // answer. 400ms cap: cache warm resolves instantly, cache cold falls back
  // to the static statuses while the fetch fills the cache for the next
  // request.
  const globalComingSoon = comingSoonFlag(env);
  // US consumer preorders: the US rate while the gate and the committed
  // rate both open them, else null (the US buys through shops).
  const usRate = usSalesRate(env);
  const shopOpen = !globalComingSoon && shopShownOpen(env);
  // An open shop files the boards with a paid first batch under beta, as the
  // launch's topic flip will (app/lib/launched-roadmap.ts).
  const statusFlags = launchedStatusFlags(liveFlags, shopOpen, CAMPAIGN);

  return {
    ...criticalData,
    company,
    locale,
    // The shop is open only when both commerce gates are: the coming-soon
    // flag is off and checkout writes are on. The preorder strip and cart
    // link follow this answer; destination approval remains independent.
    shopOpen,
    // Coming-soon kill switch: defaults ON; set PUBLIC_COMING_SOON=0 the day
    // orders open. Per-product overrides in product-content.ts win over this.
    comingSoon: globalComingSoon,
    // Per-handle status resolved with the live topic flags and the
    // catalog's availability; the useProductStatus/useComingSoon hooks
    // read this map first.
    productStatuses: resolveAllStatuses(
      globalComingSoon,
      statusFlags,
      criticalData.availability,
    ),
    // The five-stage roadmap word per handle, for status chips on cards
    // and listings (display vocabulary; buyability is the map above).
    roadmapStatuses: roadmapStatusMap(statusFlags),
    turnstileSiteKey: env.TURNSTILE_SITE_KEY ?? null,
    // Buy now or pre-order (BATCH_CHOICE): the footer's early bird link and /preorder's two lanes.
    batchChoice: batchChoiceOn(env),
    // Picks the buy module's price note (VAT vs duties) and whether a buy
    // button shows. It is the destination the cart and checkout read
    // (`shipCountryForRequest`: ?country, the picked
    // destination, the IP, the browser), so every surface agrees.
    visitorCountry: buyerCountry(args.request, usRate),
    // The visitor's region (app/lib/region.ts): country, market, currency,
    // taxes shown, lanes and shipping, from the one resolver every other
    // field here also reads. Components read this, never the request.
    region: resolveRegion(args.request, usRate != null),
    // The IP country alone, so the region control can offer "World" to a
    // visitor whose IP is outside the EU after they picked another market.
    ipCountry: (() => {
      const ip = args.request.headers.get('CF-IPCountry')?.trim().toUpperCase() ?? null;
      return ip && isIsoCountry(ip) ? ip : null;
    })(),
    // The batch 1 ship line by where the visitor orders to
    // (app/lib/geo-availability.ts, `geoCountryForRequest`: ?country, the
    // picked destination, else CF-IPCountry): the country, its region and
    // the language its line is written in: the address's own, else English. The bar, buy box, cards and cart
    // read it, and LocationNotice tells the visitor when it changes.
    geo: (() => {
      const country = geoCountryForRequest(args.request);
      return {country, region: geoAvailabilityRegion(country, usRate != null), locale: urlLocale ?? 'en'};
    })(),
    // The shop's own line in the bar, by the server's day.
    announcement: announcementOn(
      new Date().toISOString().slice(0, 10),
      copyText('site.announcement'),
      copyText('site.announcement_link'),
      copyText('site.announcement_until'),
    ),
    // Present only while US sales are open: the flat US rate in USD.
    ...(usRate != null ? {usShippingRate: usRate} : {}),
    // Plausible counts the production site only: staging, previews and
    // local runs would otherwise add review crawls to the shop's numbers.
    analytics: /^(www\.)?opendrone\.be$/i.test(new URL(args.request.url).hostname),
    // The shop's own visit statistics; absent while VISIT_STATS_ENABLED is off.
    ...(visitStatsOn(env) ? {visitStats: true} : {}),
  };
}

async function loadCriticalData({context, request}: Route.LoaderArgs) {
  // Shipping rules on /markets stand on their own. Omit header offers
  // and dispatch dates there if the catalog is unavailable.
  const catalog = await context.catalog.forBuyer().catch((error: unknown) => {
    if (request.method !== 'GET' || !onMarkets(new URL(request.url)) || error instanceof Response) throw error;
    console.warn('[markets] Catalog unavailable');
    return null;
  });
  // COMMERCE_SOURCE=app: the cart is the app's (signed cookie), accounts are Shopify's and so hidden.
  const appMode = appCommerceEnabled(context.env);
  const hasCart = appMode
    ? (await readCart(request, context.env)).length > 0
    : context.session.has('shopifyCartId');

  return {
    commerceHandoff: commerceHandoff(catalog ?? {add_url: SHOPIFY_CART_PATH}, hasCart),
    // Buy now or pre-order on and nothing is pre-order any more (a batch has
    // landed): an ordinary shop, so the bar and /preorder name no batch. An
    // empty or unavailable catalog is never read as "everything in stock".
    // The build discount is on while its hidden Shopify code is set (app/lib/build-discount.ts).
    buildDiscount: Boolean(context.env.BUILD_DISCOUNT_CODE),
    ordinaryShop: batchChoiceOn(context.env) && catalog !== null && catalog.products.length > 0 && !catalogHasPreorders(catalog),
    // A retailer (applied wholesale code in the session) outside the EU and
    // the US: offered batch 1 stock by courier (founder 2026-11-11).
    wholesaleExport: Boolean(context.session.get(DEALER_SESSION_KEY)) && isInternationalRegion(context.catalog.region),
    testBanner: context.env.TEST_BANNER?.trim() || null,
    // The app prices the cart and takes the destination at its own cart page: no Ship to select in the drawer.
    appCommerce: appMode,
    // ACCOUNTS_ENABLED "1": the header links to the on-site account (or
    // "Sign in"); a session cookie is enough for the label, /account
    // checks it. Off: Shopify's customer account URL, unchanged.
    // App mode with accounts on: the incutec app's own accounts (a mailed sign-in link): /account or /account/login.
    accountUrl: appMode
      ? appAccountsEnabled(context.env)
        ? hasAppSessionCookie(request)
          ? '/account'
          : '/account/login' // the icon opens My orders after the code, wherever it was clicked
        : null
      : accountsEnabled(context.env)
      ? hasSessionCookie(request)
        ? '/account'
        : `/account/login?return_to=${encodeURIComponent(new URL(request.url).pathname)}`
      : customerAccountUrl(context.env),
    accountSignedIn: !appMode && accountsEnabled(context.env) && hasSessionCookie(request),
    appAccounts: appAccountsEnabled(context.env),
    appSignedIn: appAccountsEnabled(context.env) && hasAppSessionCookie(request),
    familyProducts: catalog ? toRootCards(catalog) : [],
    catalogCurrency: catalog?.currency ?? null,
    availability: Object.fromEntries(
      (catalog?.products ?? []).map((p) => [
        p.handle,
        p.variants.some((v) => v.availability === 'in_stock')
          ? ('in_stock' as const)
          : p.variants.some((v) => v.availability === 'preorder')
            ? ('preorder' as const)
            : ('sold_out' as const),
      ]),
    ),
  };
}

export function Layout({children}: {children?: React.ReactNode}) {
  const nonce = useNonce();
  const data = useRouteLoaderData<RootLoader>('root');
  const htmlLang = (data?.locale || 'en_US').split('_')[0] || 'en';
  const orgJsonLd = data?.company ? buildOrgJsonLd(data.company, data.usShippingRate ?? null) : null;
  const themeCss = themeOverrideCss();
  // What localStorage holds once the bar that would show now was dismissed.
  const dismissedBar = JSON.stringify(data?.announcement?.text ?? '1').replace(/</g, String.raw`\u003c`);

  // Make every view transition resilient: route React Router's navigation
  // transitions through one guard that
  // tracks the in-flight transition and swallows AbortError/InvalidStateError
  // when one is skipped/interrupted. Without this, overlapping transitions
  // threw `InvalidStateError: Transition was aborted because of invalid state`
  // and could leave a route half-rendered (the PDP board stuck pre-reveal).
  // Idempotent + client-only.
  useEffect(() => {
    installViewTransitionGuard();
  }, []);

  // First-touch channel attribution: stash utm_*/ref params from the
  // landing URL in sessionStorage (session-scoped by design - see
  // app/lib/growth/attribution.ts for the ePrivacy rationale). Runs once
  // on hydration; later client-side navigations can't be a first touch.
  // Plausible inits after the capture, so every event of the page load,
  // the first pageview included, carries the first-touch props.
  useEffect(() => {
    captureAttribution();
    initPlausible();
  }, []);

  // The shop's own visit statistics: which page is on screen. With the flag
  // off `startVisits` shuts them down and both calls do nothing.
  const {pathname} = useLocation();
  const visitStats = Boolean(data?.visitStats);
  useEffect(() => {
    startVisits(visitStats);
    visitPage(pathname);
  }, [visitStats, pathname]);

  return (
    <html lang={htmlLang} className="dark" suppressHydrationWarning>
      <head>
        <meta charSet="utf-8" />
        <meta
          name="viewport"
          content="width=device-width,initial-scale=1,viewport-fit=cover"
        />
        <meta name="theme-color" content="#0d0d10" />
        {/* Pre-paint blanket for the reading cascade: injected BY script,
            so its very existence is the js-gate - a no-JS reader never gets
            it and sees the whole page. Hides everything below the first
            chapter from the first frame (no flash of content that then
            vanishes and re-reveals); EditorialShell lifts it by adding
            .cascade-armed the moment the per-element reveal system is
            armed. Inline in head so it runs before first paint; hydration
            wiped class/attribute markers off <html>, which is why this is
            a style node and not a selector gate. */}
        <script
          nonce={nonce}
          suppressHydrationWarning
          dangerouslySetInnerHTML={{
            __html:
              "var s=document.createElement('style');s.textContent='@media (prefers-reduced-motion: no-preference){.editorial-shell:not(.cascade-armed) .editorial-section:not(:first-of-type)>*,.editorial-shell:not(.cascade-armed) .editorial-cta>*{visibility:hidden}}';document.head.appendChild(s)",
          }}
        />
        {/* Pause all CSS animations while the window is unfocused or the tab is
            hidden - the ambient infinite animations (wordmark sheen, banner
            ping, etc.) otherwise keep the GPU compositing every frame even when
            no one is looking. Full fidelity returns the instant the window is
            focused. Inline + pre-paint so it's active before first frame. */}
        <script
          nonce={nonce}
          suppressHydrationWarning
          dangerouslySetInnerHTML={{
            __html:
              "(function(){var r=document.documentElement,t,idle=false;function paused(){return document.hidden||!document.hasFocus()||idle;}function u(){r.classList.toggle('anim-paused',paused());}function active(){idle=false;u();clearTimeout(t);t=setTimeout(function(){idle=true;u();},4000);}addEventListener('focus',active);addEventListener('blur',u);document.addEventListener('visibilitychange',u);['pointermove','pointerdown','keydown','wheel','scroll'].forEach(function(e){addEventListener(e,active,{passive:true});});active();})();",
          }}
        />
        {/* Jank governor: sample frame times in ~90-frame windows; after two
            consecutive janky windows add `perf-lite` (pauses the ambient
            infinite animations + strips live rail blurs via the same CSS as
            anim-paused), and - unlike the removed perf-tier system - RELEASE
            it again after two clean windows. Sampling is suspended while
            `anim-paused` is freezing the workload (idle/unfocused), so the
            governor never releases perf-lite off artificially clean idle
            frames and oscillates. No device classification, no React
            context: one <html> class, decorative effects only. */}
        <script
          nonce={nonce}
          suppressHydrationWarning
          dangerouslySetInnerHTML={{
            __html:
              "(function(){var r=document.documentElement,last=0,jank=0,total=0,bad=0,good=0,lite=false;var JANK=34,WIN=90,BAD=0.4,GOOD=0.15;function tick(ts){var paused=r.classList.contains('anim-paused');if(!document.hidden&&document.hasFocus()&&!paused){if(last){var d=ts-last;total++;if(d>JANK)jank++;}last=ts;if(total>=WIN){var f=jank/total;jank=0;total=0;if(f>BAD){good=0;if(++bad>=2&&!lite){lite=true;r.classList.add('perf-lite');}}else if(f<GOOD){bad=0;if(++good>=2&&lite){lite=false;r.classList.remove('perf-lite');}}else{bad=0;good=0;}}}else{last=0;jank=0;total=0;}requestAnimationFrame(tick);}requestAnimationFrame(tick);})();",
          }}
        />
        {/* A visitor who dismissed the availability card (AvailabilityBanner)
            never sees it flash in before hydration: a style node, as above,
            since hydration wipes markers off <html>. Harmless when the shop
            is closed and no card renders. A new announcement shows again. */}
        <script
          nonce={nonce}
          suppressHydrationWarning
          dangerouslySetInnerHTML={{
            __html: `try{if(localStorage.getItem(${JSON.stringify(GEO_BANNER_DISMISSED_KEY)})===${dismissedBar}){var s=document.createElement('style');s.textContent='.avail-bar{display:none!important}:root{--avail-bar-h:0px!important}';document.head.appendChild(s)}}catch(e){}`,
          }}
        />
        <link rel="stylesheet" href={resetStyles}></link>
        <link rel="stylesheet" href={appStyles}></link>
        <link rel="stylesheet" href={siteUiStyles}></link>
        {/* Design-token overrides authored in the studio (content/theme.json).
            After the stylesheet so it wins on order, before <Meta/> so route
            styles can still override it. Empty string when nothing is
            overridden, which is the normal state. */}
        {themeCss ? (
          <style
            nonce={nonce}
            suppressHydrationWarning
            dangerouslySetInnerHTML={{__html: themeCss}}
          />
        ) : null}
        <Meta />
        <Links />
        {/* Plausible - cookieless analytics, no consent required. The
            inline stub (PLAUSIBLE_SNIPPET) queues events until the site
            script loads; initPlausible() runs after hydration, so the first
            pageview carries the session's source and ref props. Optional
            measurements are toggled in the Plausible dashboard, which bakes
            them into the site script. Rendered only when the request host
            is opendrone.be (root loader `analytics`).
            suppressHydrationWarning: nonce is per-request and only meaningful
            server-side; the client-side value is empty, which React would
            otherwise flag as a hydration mismatch. */}
        {data?.analytics ? (
          <>
            <script
              nonce={nonce}
              suppressHydrationWarning
              dangerouslySetInnerHTML={{__html: PLAUSIBLE_SNIPPET}}
            />
            <script
              async
              src={PLAUSIBLE_SCRIPT_SRC}
              nonce={nonce}
              suppressHydrationWarning
            />
          </>
        ) : null}
        {orgJsonLd ? (
          <script
            type="application/ld+json"
            nonce={nonce}
            suppressHydrationWarning
            dangerouslySetInnerHTML={{__html: JSON.stringify(orgJsonLd)}}
          />
        ) : null}
      </head>
      <body className="bg-[var(--color-bg)] text-[var(--color-text)] min-h-screen flex flex-col">
        {data?.testBanner ? (
          <p className="top-strip test-banner" role="status">
            {data.testBanner}
          </p>
        ) : null}
        {children}
        {/* /support never restores an old position: Back after opening a
            ticket would otherwise land at the bottom, where Submit was. */}
        <ScrollRestoration
          nonce={nonce}
          getKey={(location) => (location.pathname === '/support' ? `/support:${Date.now()}` : location.key)}
        />
        <Scripts nonce={nonce} />
      </body>
    </html>
  );
}

export default function App() {
  const data = useRouteLoaderData<RootLoader>('root');
  const {pathname} = useLocation();

  // The studio owns the whole viewport and must not be wrapped in the site's
  // header, footer or analytics: it is a tool, not a page. `import.meta.env.DEV`
  // is statically false in a production build, so this test and everything it
  // guards folds away, matching the route-level exclusion in app/routes.ts.
  if (import.meta.env.DEV && pathname.startsWith('/studio')) {
    return <Outlet />;
  }

  // The testing workspace is an Incutec tool on its own page, not an OpenDrone
  // chapter: no storefront header, footer, cart or chat widget around it.
  if (pathname === '/testing' || pathname.startsWith('/testing/')) {
    return <Outlet />;
  }

  if (!data) {
    return <Outlet />;
  }

  return (
    <PageLayout {...data}>
      <Outlet />
    </PageLayout>
  );
}

export function ErrorBoundary() {
  const error = useRouteError();
  const rootData = useRouteLoaderData<RootLoader>('root');
  let errorMessage = '';
  let errorStatus = 500;

  if (isRouteErrorResponse(error)) {
    errorMessage =
      typeof error.data === 'string' ? error.data : (error.data?.message ?? '');
    errorStatus = error.status;
  } else if (error instanceof Error) {
    errorMessage = error.message;
  }

  const isNotFound = errorStatus === 404;
  const {pathname} = useLocation();
  // Plausible's 404 goal: the site script does not detect error pages.
  useEffect(() => {
    if (isNotFound) trackEvent('404');
  }, [isNotFound, pathname]);

  // 404 gets the easter egg: an FPV "lost signal / failsafe" screen, inside
  // the site header and footer so nav, cart and search stay.
  if (isNotFound) {
    return rootData ? (
      <PageLayout {...rootData}>
        <SignalLost />
      </PageLayout>
    ) : (
      <SignalLost />
    );
  }

  return (
    <div className="route-error page-shell">
      <p className="route-error-status">{errorStatus}</p>
      <Txt id="not-found.error_title" as="h1" className="route-error-title" />
      {/* A service that is down for a moment (a failed cart or catalog read) says so in its own
          words, never "an unexpected error". */}
      {errorStatus === 503 && errorMessage ? (
        <p className="route-error-body" role="alert">
          {errorMessage} {copyText('not-found.error_retry') ?? 'Try again in a minute. Nothing you added was lost.'}
        </p>
      ) : (
        <Txt id="not-found.error_body" as="p" className="route-error-body" />
      )}
      {errorMessage && errorStatus !== 503 ? (
        <details className="route-error-details">
          <summary>
            <Txt id="not-found.error_details" />
          </summary>
          <pre>{errorMessage}</pre>
        </details>
      ) : null}
      <div className="route-error-actions">
        <a href="/" className="btn-primary">
          <Txt id="not-found.error_cta_home" />
        </a>
        <a href="/products" className="btn-secondary">
          <Txt id="not-found.error_cta_shop" />
        </a>
      </div>
    </div>
  );
}
