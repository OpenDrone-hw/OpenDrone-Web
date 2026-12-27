import {redirect} from 'react-router';
import type {Route} from './+types/guides.$family._index';
import {oldGuideTarget} from '~/lib/guides';

/** /guides/flash-openfc and /guides/flash-openesc, from when a guide was several pages. */
export async function loader({params}: Route.LoaderArgs) {
  const target = oldGuideTarget(params.family);
  if (!target) throw new Response('Not Found', {status: 404});
  return redirect(target, 301);
}
