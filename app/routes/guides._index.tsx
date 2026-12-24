import {Link} from 'react-router';
import type {Route} from './+types/guides._index';
import {buildBreadcrumbJsonLd, buildSeoMeta, SITE_ORIGIN} from '~/lib/seo';
import {GUIDE_FAMILIES, guidePath, jsonLd} from '~/lib/guides';
import {copyText} from '~/lib/copy';
import '../styles/routes/guides.css';

/** OpenFrame build guides: static PDFs in public/build-guides/, built in the production repo (frames/OpenFrame/reviewer-guide). */
const BUILD_GUIDES = [
  {slug: 'openframe-3', title: 'OpenFrame 3F', height: 574, parts: 'https://github.com/OpenDrone-hw/OpenFrame-3F/tree/main/print/rev2.3'},
  {slug: 'openframe-5', title: 'OpenFrame 5F', height: 446, parts: 'https://github.com/OpenDrone-hw/OpenFrame-5F/tree/main/print/rev2.3'},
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
      'Build the OpenFrame prototype kits, update Betaflight on an OpenFC or change AM32 settings on an OpenESC.',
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
      <div className="gd-column gd-index">
        <h1 className="page-title">{copyText('guides.title') ?? 'Guides'}</h1>

        <section className="gd-section" aria-labelledby="gd-build">
          <h2 id="gd-build" className="gd-section-title">
            {copyText('guides.build_heading') ?? 'Prototype kits'}
          </h2>
          <div className="gd-kits">
            {BUILD_GUIDES.map((g) => (
              <div key={g.slug}>
                <a className="gd-guide" href={`/build-guides/${g.slug}.pdf`}>
                  <span className="gd-board-photo">
                    <img src={`/build-guides/${g.slug}.webp`} alt="" width={800} height={g.height} decoding="async" />
                  </span>
                  <span className="gd-board-name">{g.title}</span>
                  <span className="gd-board-meta">PDF</span>
                </a>
                <div className="gd-files">
                  <a href={`/build-guides/${g.slug}-booklet-a4.pdf`}>
                    <span className="sr-only">{g.title} </span>{copyText('guides.booklet') ?? 'A4 booklet'}
                  </a>
                  <a href={g.parts}>
                    <span className="sr-only">{g.title} </span>{copyText('guides.parts') ?? 'TPU files · rev2.3'}
                  </a>
                </div>
              </div>
            ))}
          </div>
          <p className="gd-note">
            {copyText('guides.print') ?? 'Print double-sided on the long edge and fold to A5.'}{' '}
            <a href="/changes">{copyText('guides.changes_link') ?? 'Known issues and changes'}</a>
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
