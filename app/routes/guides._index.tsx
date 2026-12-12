import {Link} from 'react-router';
import type {Route} from './+types/guides._index';
import {buildBreadcrumbJsonLd, buildSeoMeta, SITE_ORIGIN} from '~/lib/seo';
import {GUIDE_FAMILIES, guidePath, jsonLd} from '~/lib/guides';
import {copyText} from '~/lib/copy';
import '../styles/routes/guides.css';

/** OpenFrame build guides: static PDFs in public/build-guides/, built in the production repo (frames/OpenFrame/reviewer-guide). */
const BUILD_GUIDES = [
  {slug: 'openframe-3', title: 'OpenFrame 3″', photo: '/boxes/openframe/3in-w528.webp'},
  {slug: 'openframe-5', title: 'OpenFrame 5″', photo: '/boxes/openframe/5in-w528.webp'},
];

/**
 * /guides: build guides for the frame kits, then the firmware guides per board
 * family. Guide content lives in `app/lib/guides.ts`; page strings in
 * `content/copy/guides.json`.
 */
export const meta: Route.MetaFunction = () =>
  buildSeoMeta({
    title: copyText('guides.meta_title') ?? 'Guides',
    description:
      copyText('guides.meta_description') ??
      'Build guides for the OpenFrame kits and firmware guides for the OpenFC and OpenESC.',
    type: 'article',
    canonical: `${SITE_ORIGIN}/guides`,
  });

export async function loader(_args: Route.LoaderArgs) {
  return {};
}

export default function GuidesIndex() {
  return (
    <article className="page-shell guide-page">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: jsonLd(
            buildBreadcrumbJsonLd([
              {name: 'OpenDrone', path: '/'},
              {name: copyText('guides.title') ?? 'Guides', path: '/guides'},
            ]),
          ),
        }}
      />
      <div className="gd-column">
        <header className="page-header">
          <p className="page-eyebrow">{copyText('guides.eyebrow') ?? 'Guides'}</p>
          <h1 className="page-title">{copyText('guides.title') ?? 'Guides'}</h1>
          <p className="gd-lead">{copyText('guides.lead') ?? 'Build your kit, then keep its firmware up to date.'}</p>
        </header>

        <section className="gd-section" aria-labelledby="gd-build">
          <h2 id="gd-build" className="gd-section-title">
            {copyText('guides.build_heading') ?? 'Build'}
          </h2>
          <div className="gd-boards">
            {BUILD_GUIDES.map((g) => (
              <a key={g.slug} className="gd-board" href={`/build-guides/${g.slug}.pdf`}>
                <span className="gd-board-photo">
                  <img src={g.photo} alt="" width={400} height={400} loading="lazy" decoding="async" />
                </span>
                <span className="gd-board-text">
                  <span className="gd-board-name block">{g.title}</span>
                  <span className="gd-board-meta block">{copyText('guides.build_read') ?? 'Build guide, PDF'}</span>
                </span>
              </a>
            ))}
          </div>
          <p className="gd-note">
            {copyText('guides.build_print_lead') ?? 'To print:'}{' '}
            {BUILD_GUIDES.map((g, i) => (
              <span key={g.slug}>
                {i ? ', ' : ''}
                <a href={`/build-guides/${g.slug}-booklet-a4.pdf`}>{g.title} booklet</a>
              </span>
            ))}
            {copyText('guides.build_print_tail') ?? '. A4, double-sided on the long edge, folded to A5.'}
          </p>
          <p className="gd-note">
            {copyText('guides.build_stl_lead') ?? 'Printed parts (STL):'}{' '}
            <a href="https://github.com/OpenDrone-hw/OpenFrame-3F/tree/main/print/rev2.2">OpenFrame 3″</a>,{' '}
            <a href="https://github.com/OpenDrone-hw/OpenFrame-5F/tree/main/print/rev2.2">OpenFrame 5″</a>.{' '}
            <a href="/changes">{copyText('guides.changes_link') ?? 'What changes next'}</a>
          </p>
        </section>

        <section className="gd-section" aria-labelledby="gd-firmware">
          <h2 id="gd-firmware" className="gd-section-title">
            {copyText('guides.flasher_heading') ?? 'Firmware'}
          </h2>
          {/* Full document load: /guides/flash's USB/serial Permissions-Policy only applies to a freshly loaded document. */}
          <a href="/guides/flash" className="btn-primary gd-cta mb-2 inline-block">
            {copyText('guides.flash_cta') ?? 'Update firmware'}
          </a>
          {GUIDE_FAMILIES.map((family) => (
            <div key={family.id} className="gd-family">
              <div className="gd-family-photo">
                <img src={`/boards/${family.photo}/front-w400.webp`} alt="" width={400} height={400} loading="lazy" decoding="async" />
              </div>
              <div>
                <h3 className="gd-family-name">
                  {family.board}: {family.firmware}
                </h3>
                <p className="gd-family-blurb">{family.blurb}</p>
                <ol>
                  {family.pages.map((p) => (
                    <li key={p.slug}>
                      <Link prefetch="intent" to={guidePath(family.id, p.slug)}>
                        {p.title}
                      </Link>
                    </li>
                  ))}
                </ol>
              </div>
            </div>
          ))}
        </section>
      </div>
    </article>
  );
}
