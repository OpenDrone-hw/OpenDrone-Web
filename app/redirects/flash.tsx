import {redirect} from 'react-router';
import type {Route} from './+types/flash';
import {flashRedirectTarget} from '~/lib/flash-path';

/**
 * /flash and /en|nl|fr/flash: the firmware page moved under the firmware guides
 * (/guides/flash). Permanent redirect, query string kept.
 *
 * Lives outside app/routes so flatRoutes does not register it; app/routes.ts
 * mounts it on each path.
 */
export async function loader({request}: Route.LoaderArgs) {
  return redirect(flashRedirectTarget(request.url), 301);
}
