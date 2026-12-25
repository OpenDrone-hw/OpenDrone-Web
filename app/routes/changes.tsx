import type {Route} from './+types/changes';
import {buildSeoMeta, SITE_ORIGIN} from '~/lib/seo';
import {copyText} from '~/lib/copy';
import {fetchChanges, type ChangeIssue, type KnownIssue} from '~/lib/changes-data';
import '../styles/routes/guides.css';

/** /changes: known issues and planned changes per product repo (app/lib/changes-data.ts). */
export const meta: Route.MetaFunction = () =>
  buildSeoMeta({
    title: copyText('changes.meta_title') ?? 'Known issues and changes',
    description: copyText('changes.meta_description') ?? '',
    canonical: `${SITE_ORIGIN}/changes`,
  });

export async function loader({context}: Route.LoaderArgs) {
  const env = context.env as unknown as Record<string, string | undefined>;
  return fetchChanges(env.GITHUB_STATUS_TOKEN, context.waitUntil);
}

/** `lead`: the words before the revision, e.g. "coming in" rev3.4. */
function IssueList({items, lead}: {items: ChangeIssue[]; lead?: string}) {
  return (
    <ul className="gd-changes">
      {items.map((i) => (
        <li key={i.number}>
          <a href={i.url}>{i.title}</a> <span className="gd-changes-num">
            #{i.number}
            {i.revision ? ` · ${lead ? `${lead} ` : ''}${i.revision}` : ''}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** What to do now, and which revision ends the problem. The words are those of the issue. */
function KnownList({items}: {items: KnownIssue[]}) {
  const fixIn = (i: KnownIssue) =>
    i.revision
      ? `${i.open ? (copyText('changes.known_planned') ?? 'Planned for') : (copyText('changes.known_fixed') ?? 'Fixed in')} ${i.revision}`
      : i.fix;
  return (
    <ul className="gd-known">
      {items.map((i) => (
        <li key={i.number}>
          <a href={i.url}>{i.title}</a> <span className="gd-changes-num">#{i.number}</span>
          <dl>
            {(
              [
                [copyText('changes.known_affects') ?? 'Affects', i.affected],
                [copyText('changes.known_do') ?? 'What to do', i.workaround],
                [copyText('changes.known_fix') ?? 'Fix', fixIn(i)],
              ] as const
            ).map(([label, text]) =>
              text ? (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>{text.charAt(0).toUpperCase() + text.slice(1)}</dd>
                </div>
              ) : null,
            )}
          </dl>
        </li>
      ))}
    </ul>
  );
}

export default function Changes({loaderData}: Route.ComponentProps) {
  const {products, asOf} = loaderData;
  return (
    <article className="page-shell guide-page">
      <div className="gd-column">
        <header className="page-header">
          <p className="page-eyebrow">{copyText('changes.eyebrow') ?? 'Hardware'}</p>
          <h1 className="page-title">{copyText('changes.title') ?? 'Known issues and changes'}</h1>
          <p className="gd-lead">{copyText('changes.lead')}</p>
          {asOf ? <p className="gd-note">{`${copyText('changes.as_of') ?? 'GitHub does not answer right now. This list is from'} ${asOf}.`}</p> : null}
        </header>
        {!products ? <p className="gd-note">{copyText('changes.unavailable') ?? 'Could not load from GitHub right now.'}</p> : null}
        {products?.map((p) => (
          <section key={p.repo} className="gd-section" aria-labelledby={`ch-${p.repo}`}>
            <h2 id={`ch-${p.repo}`} className="gd-section-title">
              <a href={p.href}>{p.name}</a>
            </h2>
            {p.known.length ? (
              <>
                <h3 className="gd-changes-sub">{copyText('changes.known') ?? 'Known issues'}</h3>
                <KnownList items={p.known} />
              </>
            ) : (
              <p className="gd-note">{copyText('changes.known_none') ?? 'No known issues.'}</p>
            )}
            {/* Filed once, on the 30×30, but both sizes have them. */}
            {p.repo === 'OpenFC-Lite-Mini' ? (
              <p className="gd-note">
                <a href="#ch-OpenFC-Lite">{copyText('changes.known_also_2020')}</a>
              </p>
            ) : null}
            {p.planned.length ? (
              <>
                <h3 className="gd-changes-sub">{copyText('changes.planned') ?? 'Planned changes'}</h3>
                <IssueList items={p.planned} />
              </>
            ) : null}
            {p.fixed.length ? (
              <>
                <h3 className="gd-changes-sub">{copyText('changes.fixed') ?? 'Changed in the files'}</h3>
                <IssueList items={p.fixed} lead={copyText('changes.fixed_in') ?? 'coming in'} />
              </>
            ) : null}
            {p.released.length ? (
              <>
                <h3 className="gd-changes-sub">{copyText('changes.released') ?? 'On sale'}</h3>
                <IssueList items={p.released} lead={copyText('changes.released_in') ?? 'in'} />
              </>
            ) : null}
            <p className="gd-note">
              <a href={p.issuesUrl}>{copyText('changes.source') ?? 'On GitHub'}</a>
            </p>
          </section>
        ))}
      </div>
    </article>
  );
}
