import type {Route} from './+types/oauth.logout';
import {finishLogout} from '~/lib/accounts/signin';

/** GET /oauth/logout: the Logout URI registered at Shopify; its sign-out sends the browser back here. */
export function loader({request, context}: Route.LoaderArgs) {
  return finishLogout(request, context.env);
}
