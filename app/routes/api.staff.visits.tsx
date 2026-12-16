import type {Route} from './+types/api.staff.visits';
import {handleStaffVisits} from '~/lib/growth/visit-server';

/**
 * GET /api/staff/visits: the visit statistics buffer for the internal app
 * (docs/growth-architecture.md "Own visit statistics"). Same bearer token and
 * optional Cloudflare Access as /api/staff/support/*.
 */
export function loader({request, context}: Route.LoaderArgs) {
  return handleStaffVisits(request, context.env);
}
