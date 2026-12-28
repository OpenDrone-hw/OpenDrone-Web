import {redirect} from 'react-router';
import type {Route} from './+types/guides.$family.$step';
import {oldGuideTarget} from '~/lib/guides';

/** The eight firmware step pages are two pages now: an old link lands on the same step there. */
export async function loader({params}: Route.LoaderArgs) {
  const target = oldGuideTarget(params.family, params.step);
  if (!target) throw new Response('Not Found', {status: 404});
  return redirect(target, 301);
}

/** Without a component the 404 would be bare text instead of the site's own page. */
export default function OldGuideStepPage() {
  return null;
}
