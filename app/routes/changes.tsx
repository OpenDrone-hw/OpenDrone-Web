import {buildSeoMeta, SITE_ORIGIN} from '~/lib/seo';
import {copyText} from '~/lib/copy';
import changes from '../../content/changes.json';
import '../styles/routes/guides.css';

/**
 * /changes: each public hardware repo's CHANGELIST.md, mirrored into
 * content/changes.json by `npm run sync:changes`. Words in content/copy/changes.json.
 */
export const meta = () =>
  buildSeoMeta({
    title: copyText('changes.meta_title') ?? 'What changes next',
    description: copyText('changes.meta_description') ?? '',
    canonical: `${SITE_ORIGIN}/changes`,
  });

export default function Changes() {
  return (
    <article className="page-shell guide-page">
      <div className="gd-column">
        <header className="page-header">
          <p className="page-eyebrow">{copyText('changes.eyebrow') ?? 'Hardware'}</p>
          <h1 className="page-title">{copyText('changes.title') ?? 'What changes next'}</h1>
          <p className="gd-lead">{copyText('changes.lead')}</p>
        </header>
        {changes.products.map((p) => (
          <section key={p.repo} className="gd-section" aria-labelledby={`ch-${p.repo}`}>
            <h2 id={`ch-${p.repo}`} className="gd-section-title">
              <a href={p.href}>{p.name}</a>
            </h2>
            <p className="gd-note">{p.intro}</p>
            <table className="gd-table">
              <thead>
                <tr>
                  <th>{copyText('changes.change') ?? 'Change'}</th>
                  <th>{copyText('changes.why') ?? 'Why'}</th>
                </tr>
              </thead>
              <tbody>
                {p.rows.map((r) => (
                  <tr key={r.change}>
                    <td>{r.change}</td>
                    <td>{r.why}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="gd-note">
              <a href={p.github}>{copyText('changes.source') ?? 'Source on GitHub'}</a>
            </p>
          </section>
        ))}
      </div>
    </article>
  );
}
