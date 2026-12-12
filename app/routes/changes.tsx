import type {Route} from './+types/changes';
import {buildSeoMeta, SITE_ORIGIN} from '~/lib/seo';
import {copyText} from '~/lib/copy';
import {fetchChanges, type ChangeIssue} from '~/lib/changes-data';
import '../styles/routes/guides.css';

/** /changes: issues labelled next-revision per product repo (app/lib/changes-data.ts). */
export const meta: Route.MetaFunction = () =>
  buildSeoMeta({
    title: copyText('changes.meta_title') ?? 'What changes next',
    description: copyText('changes.meta_description') ?? '',
    canonical: `${SITE_ORIGIN}/changes`,
  });

export async function loader({context}: Route.LoaderArgs) {
  const env = context.env as unknown as Record<string, string | undefined>;
  return {products: await fetchChanges(env.GITHUB_STATUS_TOKEN)};
}

function IssueList({items}: {items: ChangeIssue[]}) {
  return (
    <ul className="gd-changes">
      {items.map((i) => (
        <li key={i.number}>
          <a href={i.url}>{i.title}</a> <span className="gd-changes-num">#{i.number}</span>
        </li>
      ))}
    </ul>
  );
}

export default function Changes({loaderData}: Route.ComponentProps) {
  return (
    <article className="page-shell guide-page">
      <div className="gd-column">
        <header className="page-header">
          <p className="page-eyebrow">{copyText('changes.eyebrow') ?? 'Hardware'}</p>
          <h1 className="page-title">{copyText('changes.title') ?? 'What changes next'}</h1>
          <p className="gd-lead">{copyText('changes.lead')}</p>
        </header>
        {loaderData.products.map((p) => (
          <section key={p.repo} className="gd-section" aria-labelledby={`ch-${p.repo}`}>
            <h2 id={`ch-${p.repo}`} className="gd-section-title">
              <a href={p.href}>{p.name}</a>
            </h2>
            {!p.loaded ? (
              <p className="gd-note">{copyText('changes.unavailable') ?? 'Could not load from GitHub right now.'}</p>
            ) : (
              <>
                {p.planned.length ? <IssueList items={p.planned} /> : <p className="gd-note">{copyText('changes.none') ?? 'No planned changes.'}</p>}
                {p.done.length ? (
                  <>
                    <h3 className="gd-changes-sub">{copyText('changes.done') ?? 'Done'}</h3>
                    <IssueList items={p.done} />
                  </>
                ) : null}
              </>
            )}
            <p className="gd-note">
              <a href={p.issuesUrl}>{copyText('changes.source') ?? 'On GitHub'}</a>
            </p>
          </section>
        ))}
      </div>
    </article>
  );
}
