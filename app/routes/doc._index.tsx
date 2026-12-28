import {Link} from 'react-router';
import type {Route} from './+types/doc._index';
import {DOC_REGISTRY} from '~/lib/doc-registry';
import {buildSeoMeta} from '~/lib/seo';
import {Txt} from '~/components/Txt';
import {copyText} from '~/lib/copy';

/** Index of the signed EU declarations of conformity, one stable URL per SKU. */

export const meta: Route.MetaFunction = () =>
  buildSeoMeta({
    title: copyText('doc.index_meta_title') ?? 'EU Declarations of Conformity',
    description:
      copyText('doc.meta_description') ??
      'EU declarations of conformity for OpenDrone hardware, published per hardware revision.',
    // Reached from the packaging QR code only: unlinked and not indexed.
    robots: 'noindex,nofollow',
  });

const published = DOC_REGISTRY.filter((e) => e.status === 'published');

export default function DocIndexRoute() {
  return (
    <article className="page-shell">
      <div className="reading-column">
        <header className="page-header">
          <Txt id="doc.eyebrow" as="p" className="page-eyebrow" fallback="Compliance" />
          <Txt
            id="doc.index_title"
            as="h1"
            className="page-title"
            fallback="EU Declarations of Conformity"
          />
        </header>
        <div className="rich-content legal-body">
          <Txt id="doc.index_intro" as="p" />
          {published.length ? (
            <ul>
              {published.map((e) => (
                <li key={e.sku}>
                  <Link to={`/doc/${e.sku}`}>{e.name}</Link>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      </div>
    </article>
  );
}
