import type {Route} from './+types/api.known-issues[.json]';
import {fetchChanges} from '~/lib/changes-data';
import {SITE_ORIGIN} from '~/lib/seo';

/**
 * GET /api/known-issues.json: the known issues /changes shows, for ChatFPV and
 * other readers. One entry per GitHub issue labelled `known-issue`; `affected`,
 * `workaround` and `fix` are the issue's own words. There is no other copy.
 */
export async function loader({context}: Route.LoaderArgs) {
  const env = context.env as unknown as Record<string, string | undefined>;
  const {products, asOf} = await fetchChanges(env.GITHUB_STATUS_TOKEN, context.waitUntil);
  const issues = (products ?? []).flatMap((p) =>
    p.known.map((k) => ({
      product: p.href.split('/').pop(),
      board: p.name,
      repository: p.repo,
      number: k.number,
      title: k.title,
      url: k.url,
      affected: k.affected,
      workaround: k.workaround,
      fix: k.fix,
      state: k.open ? 'open' : k.fixed ? 'fixed' : 'not planned',
      revision: k.revision,
    })),
  );
  return new Response(JSON.stringify({source: `${SITE_ORIGIN}/changes`, as_of: asOf, issues}, null, 2), {
    status: products ? 200 : 503,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': products ? 'public, max-age=600' : 'no-store',
      'Access-Control-Allow-Origin': '*',
    },
  });
}
