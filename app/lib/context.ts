import {AppSession} from '~/lib/session';
import {createCatalogClient, type CatalogClient} from '~/lib/catalog-client';
import {DEALER_SESSION_KEY} from '~/lib/wholesale-codes';
import {createTimings, type Timings} from '~/lib/server-timing';

/**
 * The request context: env, the session cookie, the worker cache, the
 * waitUntil hook and the Shopify catalog client.
 */
export type AppLoadContext = {
  env: Env;
  session: AppSession;
  cache: Cache;
  waitUntil: (p: Promise<unknown>) => void;
  catalog: CatalogClient;
  /** This request's Server-Timing (app/lib/server-timing.ts). */
  timing: Timings;
  /** Cloudflare's `request.cf` (region, network), which an action's copy of the request lacks. */
  cf: unknown;
};

declare module 'react-router' {
  interface AppLoadContext {
    env: Env;
    session: AppSession;
    cache: Cache;
    waitUntil: (p: Promise<unknown>) => void;
    catalog: CatalogClient;
    timing: Timings;
    cf: unknown;
  }
}

export async function createAppLoadContext(
  request: Request,
  env: Env,
  executionContext: ExecutionContext,
  timing: Timings = createTimings(),
): Promise<AppLoadContext> {
  if (!env?.SESSION_SECRET) {
    throw new Error('SESSION_SECRET environment variable is not set');
  }

  const waitUntil = executionContext.waitUntil.bind(executionContext);
  const [cache, session] = await Promise.all([
    caches.open('opendrone'),
    AppSession.init(request, [env.SESSION_SECRET]),
  ]);

  return {
    env,
    session,
    cache,
    waitUntil,
    catalog: createCatalogClient({env, request, dealer: Boolean(session.get(DEALER_SESSION_KEY)), waitUntil, timing}),
    timing,
    cf: (request as Request & {cf?: unknown}).cf,
  };
}
