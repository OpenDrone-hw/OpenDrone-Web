import * as serverBuild from 'virtual:react-router/server-build';
import {createRequestHandler} from 'react-router';
import {complianceWebhooksActive, runRightsQueue} from '~/lib/accounts/compliance';
import {accountsEnabled} from '~/lib/accounts/config';
import {tokenEndpointReachable} from '~/lib/accounts/oauth';
import {purgeExpired} from '~/lib/accounts/sessions';
import {handleAppMedia} from '~/lib/commerce/app-media';
import {handleVideoLink} from '~/lib/commerce/video-links';
import {warmPaidCounts} from '~/lib/catalog-client';
import {createAppLoadContext} from '~/lib/context';
import {createTimings, loaderTimingName} from '~/lib/server-timing';
import {httpsRedirect} from '~/lib/https-redirect';
import {handleStagingFirmware} from '~/lib/flasher/staging-serve';
import {stagingChallenge, stagingCredentialsOk} from '~/lib/staging-auth';
import {NO_FRAMING_HEADERS, NO_FRAMING_PATH} from '~/lib/csp';
import {refreshOwnerMap} from '~/lib/owner-map-data';
import {handleVisit, purgeVisits} from '~/lib/growth/visit-server';
import {purgeOldPins} from '~/lib/pilot-map-data';
import {parseCampaignConfig} from '~/lib/preorder-campaign';
import {countryLinkRedirect, queryCountryCookie} from '~/lib/shipping-rates';
import {preorderHoldsEnabled, reconcilePreorders} from '~/lib/preorder-ops';
import {runWholesaleSync, wholesaleCatchUpDue} from '~/lib/wholesale-sync';
import {withStorefrontBuyerIp} from '~/lib/shopify-storefront';
import {priceTierWritesEnabled} from '~/lib/shopify-price-tier';
import {mailIntakeReady, runMailIntake} from '~/lib/support/mail';
import {supportDeps, supportReady} from '~/lib/support/server';
import {runScheduled} from '~/lib/support/tickets';
import preordersJson from './content/preorders.json';

/**
 * Staging gate. The preview Worker is a public workers.dev URL, so it asks
 * for HTTP basic auth before any page or API response. Static files in
 * dist/client are served by Cloudflare without running the Worker, so they
 * are not gated. The production Worker leaves STAGING_PASSWORD unset and
 * never asks. The local dev server never asks either: `.env` carries the
 * password for the staging scripts, and the studio runs locally.
 */
function stagingGate(request: Request, env: Env): Response | null {
  if (import.meta.env.DEV) return null;
  // POST /oauth/token authenticates with the client secret; a caller that
  // may reach it at all (service binding, or the staging test IdP rule)
  // cannot send the staging password (app/lib/accounts/oauth.ts).
  if (request.method === 'POST' && new URL(request.url).pathname === '/oauth/token' && tokenEndpointReachable(request, env)) {
    return null;
  }
  const password = env.STAGING_PASSWORD?.trim();
  if (!password) return null;
  // Shared with the staging firmware route (app/lib/staging-auth.ts); a malformed header asks again.
  if (stagingCredentialsOk(request.headers.get('Authorization'), password)) return null;
  return stagingChallenge();
}

/**
 * Staging must never be indexed, even if the basic-auth gate is later
 * loosened: every Worker response with STAGING_PASSWORD set carries
 * `X-Robots-Tag: noindex, nofollow`. Production leaves it unset.
 */
function markStaging(response: Response, env: Env): Response {
  if (!env.STAGING_PASSWORD?.trim()) return response;
  try {
    response.headers.set('X-Robots-Tag', 'noindex, nofollow');
    return response;
  } catch {
    // Immutable headers (a fetched or redirect response): copy it.
    const copy = new Response(response.body, response);
    copy.headers.set('X-Robots-Tag', 'noindex, nofollow');
    return copy;
  }
}

/** Links written by the cron (reply notices) point at the live site. */
const SUPPORT_ORIGIN = 'https://opendrone.be';

const RETIRED_SUPPORT_API =
  /^\/api\/support\/(start|send|poll|list|lookup|status|thread|close|notify|feedback)(\/|$)/;

/**
 * Export a fetch handler in module format.
 *
 * The handler is React Router's own. This module is the Cloudflare Worker
 * entry: the Cloudflare Vite plugin runs it in dev and builds it to
 * dist/server/index.js, which wrangler.production.toml deploys.
 */
const handleRequest = createRequestHandler(timedLoaders(serverBuild), process.env.NODE_ENV);

/** The server build with every route loader timed into the request's Server-Timing (app/lib/server-timing.ts). */
function timedLoaders(build: typeof serverBuild): typeof serverBuild {
  const routes = Object.fromEntries(
    Object.entries(build.routes).map(([id, route]) => {
      const loader = route?.module.loader;
      if (!route || !loader) return [id, route];
      const name = loaderTimingName(id);
      const timed: typeof loader = (args) => args.context.timing.time(name, () => loader(args));
      return [id, {...route, module: {...route.module, loader: timed}}];
    }),
  );
  return {...build, routes};
}

async function handleFetch(
  request: Request,
  env: Env,
  executionContext: ExecutionContext,
): Promise<Response> {
  try {
    // Staging bench firmware (app/lib/flasher/staging-serve.ts): only in a
    // VITE_FLASH_STAGING_GATES=1 build (dead code in production), only with the
    // FIRMWARE_STAGING binding of wrangler.bench.toml and STAGING_PASSWORD set,
    // and always behind the staging basic auth. `vite dev` answers 404 first (vite.config.ts).
    if (import.meta.env.VITE_FLASH_STAGING_GATES === '1') {
      const firmware = await handleStagingFirmware(request, {password: env.STAGING_PASSWORD, store: env.FIRMWARE_STAGING});
      if (firmware) return firmware;
    }

    // Plain HTTP on the production host moves to HTTPS before anything else
    // answers (app/lib/https-redirect.ts); dev and other hosts pass through.
    const upgrade = httpsRedirect(request);
    if (upgrade) return upgrade;

    // www.opendrone.be is a Cloudflare custom domain too (both point at
    // this Worker); redirect it to the apex so it never serves a mirror.
    const gate = stagingGate(request, env);
    if (gate) return gate;

    const url = new URL(request.url);
    if (url.hostname === 'www.opendrone.be') {
      url.hostname = 'opendrone.be';
      return Response.redirect(url.toString(), 301);
    }

    // Own visit statistics (app/lib/growth/visit-server.ts): answered here, before
    // the session and the catalog, so a burst stays cheap and no cookie is set.
    if (url.pathname === '/api/visit' && request.method === 'POST') {
      return handleVisit(request, env, (work) => executionContext.waitUntil(work));
    }

    // Endpoints of the earlier ticket widget stay gone: they answer 410 so
    // old clients stop retrying. The current API is /api/support/tickets/*
    // and /api/support/cleanup.
    if (RETIRED_SUPPORT_API.test(url.pathname)) {
      return new Response('Support API retired. Use /support.', {
        status: 410,
        headers: {'Cache-Control': 'no-store'},
      });
    }

    // App mode: the app's copies of the shop images, proxied at APP_MEDIA_PATH (app/lib/commerce/app-media.ts).
    const media = await handleAppMedia(
      request,
      env,
      typeof caches === 'undefined' ? null : (caches as unknown as {default: Cache}).default,
      fetch,
      (work) => executionContext.waitUntil(work.catch(() => undefined)),
    );
    if (media) return media;

    // Short tracking links of the films, /v/<slug> (app/lib/commerce/video-links.ts): a known slug redirects, anything
    // else goes on to the site's normal 404.
    const videoLink = await handleVideoLink(request, env);
    if (videoLink) return videoLink;

    // A ?country=XX page link is a region choice: store it and drop it from
    // the URL, so it cannot outrank a later pick in the header switch.
    const countryLink = countryLinkRedirect(request);
    if (countryLink) return countryLink;

    const timing = createTimings();
    const started = performance.now();
    const context = await createAppLoadContext(
      request,
      withStorefrontBuyerIp(env, request),
      executionContext,
      timing,
    );
    let response = await handleRequest(request, context);
    const serverTiming = [timing.header(), `total;dur=${(performance.now() - started).toFixed(1)}`].filter(Boolean).join(', ');
    try {
      response.headers.append('Server-Timing', serverTiming);
    } catch {
      response = new Response(response.body, response);
      response.headers.append('Server-Timing', serverTiming);
    }

    if (context.session.isPending) {
      response.headers.append('Set-Cookie', await context.session.commit());
    }

    // An explicit ?country=XX link is remembered like the region switch.
    const picked = queryCountryCookie(request);
    if (picked) {
      try {
        response.headers.append('Set-Cookie', picked);
      } catch {
        response = new Response(response.body, response);
        response.headers.append('Set-Cookie', picked);
      }
    }

    // Sign-in and OAuth responses are never framed, documents or not.
    if (NO_FRAMING_PATH.test(url.pathname) && !response.headers.has('X-Frame-Options')) {
      response = new Response(response.body, response);
      for (const [k, v] of Object.entries(NO_FRAMING_HEADERS)) {
        if (k === 'Content-Security-Policy' && response.headers.has(k)) continue;
        response.headers.set(k, v);
      }
    }

    return response;
  } catch (error) {
    console.error(error);
    return new Response('An unexpected error occurred', {status: 500});
  }
}

const WARM_CRON = '* * * * *';

export default {
  async fetch(
    request: Request,
    env: Env,
    executionContext: ExecutionContext,
  ): Promise<Response> {
    return markStaging(await handleFetch(request, env, executionContext), env);
  },

  /**
   * Every five minutes (wrangler `[triggers] crons`, production only):
   *
   * - Reconcile the preorder price steps and holds. The orders/paid webhook
   *   does this the moment an order is paid; this is its retry, and catches
   *   a delivery Shopify never made and any paid preorder order not yet held
   *   and tagged. Price steps only while SHOPIFY_PRICE_TIER_WRITE_ENABLED is
   *   '1'; holds always, except on staging (app/lib/preorder-ops.ts).
   * - Support mail (app/lib/support/mail.ts, SUPPORT_MAIL_INTAKE_ENABLED):
   *   customer mail from Gmail gets a ChatFPV reply saved as a Gmail draft
   *   for a person to edit and send. The Worker never sends it.
   * - Support tickets (app/lib/support/tickets.ts runScheduled): read open
   *   threads, send reply notices when enabled, auto-close silent answered
   *   tickets and delete tickets closed more than 24 months ago. Off until
   *   SUPPORT_DB and the Discord secrets exist.
   * - Shared accounts (app/lib/accounts/): purge expired sessions and codes
   *   and accounts 3 years without sign-in, work the data subject request
   *   queue (compliance.ts). Runs while ACCOUNTS_ENABLED is "1" or the
   *   compliance webhooks are live (SHOPIFY_WEBHOOK_SECRET set).
   * - Owners map (app/lib/owner-map-data.ts): recompute the published
   *   aggregate snapshot when it is missing or 30 days old. One D1 read per
   *   run otherwise; needs SUPPORT_DB and the Shopify Admin token.
   * - Wholesale codes (app/lib/wholesale-sync.ts): the first run of each
   *   hour re-points every retailer's price-group codes to the live prices,
   *   after the reconcile (which already does so right after a price step).
   *   Writes only while WHOLESALE_SYNC_WRITE_ENABLED is "1", never on staging.
   * - Visit statistics (app/lib/growth/visit-server.ts): delete events after
   *   14 days and visitor salts after 48 hours, whatever VISIT_STATS_ENABLED says.
   * Pilot map (app/lib/pilot-map-data.ts): delete pins 24 months after their
   *   consent, whatever PILOT_MAP_ENABLED says.
   */
  async scheduled(event: unknown, env: Env, executionContext: ExecutionContext): Promise<void> {
    // Every minute: only warm the paid counts (wrangler.production.toml).
    // The five-minute run does that too, then the jobs below.
    const waitUntil = (p: Promise<unknown>) => executionContext.waitUntil(p);
    executionContext.waitUntil(warmPaidCounts(env, waitUntil));
    if ((event as {cron?: string} | null)?.cron === WARM_CRON) return;
    const wholesaleDue = wholesaleCatchUpDue((event as {scheduledTime?: number} | null)?.scheduledTime);
    if (priceTierWritesEnabled(env) || preorderHoldsEnabled(env) || wholesaleDue) {
      executionContext.waitUntil(
        (async () => {
          let wholesaleRan = false;
          if (priceTierWritesEnabled(env) || preorderHoldsEnabled(env)) {
            try {
              const config = parseCampaignConfig(preordersJson);
              const result = await reconcilePreorders(env, config);
              wholesaleRan = result.wholesale !== null;
              if (result.changed.length) {
                console.log('preorder price steps written', JSON.stringify(result.changed));
              }
              if (result.priceError) {
                console.error('preorder price step reconcile failed', result.priceError);
              }
              if (result.held.length) {
                console.log('preorder orders held', JSON.stringify(result.held));
              }
            } catch (error) {
              console.error('preorder reconcile failed', error);
            }
          }
          // Hourly catch-up for price changes no step made (a script, the admin), after the reconcile so it reads
          // the prices that pass wrote. Never throws.
          if (wholesaleDue && !wholesaleRan) await runWholesaleSync(env, {reason: 'hourly'});
        })(),
      );
    }
    if (env.SUPPORT_DB && (accountsEnabled(env) || complianceWebhooksActive(env))) {
      const db = env.SUPPORT_DB;
      executionContext.waitUntil(
        (async () => {
          await purgeExpired(db).catch((error) => console.error('accounts purge failed', error instanceof Error ? error.message : 'error'));
          try {
            const report = await runRightsQueue(env);
            if (report.done.length || report.ready.length || report.failed.length) console.log('rights queue', JSON.stringify(report));
          } catch (error) {
            console.error('rights queue failed', error instanceof Error ? error.message : 'error');
          }
        })(),
      );
    }
    if (env.SUPPORT_DB) {
      // Pilot map pins past their retention go, whatever the flag says.
      executionContext.waitUntil(
        purgeOldPins(env.SUPPORT_DB).catch((error) => console.error('pilot map purge failed', error instanceof Error ? error.message : 'error')),
      );
      executionContext.waitUntil(
        purgeVisits(env.SUPPORT_DB).catch((error) => console.error('visit statistics purge failed', error instanceof Error ? error.message : 'error')),
      );
      executionContext.waitUntil(
        refreshOwnerMap(env).then(
          (result) => {
            if (result === 'written') console.log('owner map refreshed');
          },
          (error) => console.error('owner map refresh failed', error instanceof Error ? error.message : 'error'),
        ),
      );
    }
    if (supportReady(env)) {
      executionContext.waitUntil(
        (async () => {
          // Customer mail first. Off unless SUPPORT_MAIL_INTAKE_ENABLED is "1" or "dry".
          if (mailIntakeReady(env)) {
            try {
              const report = await runMailIntake({deps: supportDeps(env, SUPPORT_ORIGIN), db: env.SUPPORT_DB!});
              if (report.drafted || report.noDraft || report.gaveUp || report.errors || report.mode === 'dry') {
                console.warn('support mail', JSON.stringify(report));
              }
            } catch (error) {
              console.error('support mail failed', error instanceof Error ? error.message : 'error');
            }
          }
          try {
            const report = await runScheduled(supportDeps(env, SUPPORT_ORIGIN));
            if (report.notified || report.autoClosed.length || report.deleted.length) {
              console.log('support jobs', JSON.stringify(report));
            }
          } catch (error) {
            console.error('support jobs failed', error instanceof Error ? error.message : 'error');
          }
        })(),
      );
    }
  },
};
