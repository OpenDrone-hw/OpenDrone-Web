import {Link} from 'react-router';
import type {Route} from './+types/guides._index';
import {buildBreadcrumbJsonLd, buildSeoMeta, SITE_ORIGIN} from '~/lib/seo';
import {jsonLd, OPENESC_GUIDE, OPENFC_GUIDE} from '~/lib/guides';
import {copyText} from '~/lib/copy';
import {partPhotos} from '~/lib/part-photos';
import {SmoothImage} from '~/components/SmoothImage';
import '../styles/routes/guides.css';

/** One card per guide. The frames open their build guide (static PDFs in public/build-guides/, built in the production repo, frames/OpenFrame/reviewer-guide), the boards their page. */
const print = (repo: string) => `https://github.com/OpenDrone-hw/${repo}/tree/main/print/rev2.3`;
const CARDS = [
  {sku: 'OPENFRAME-5', title: 'OpenFrame 5F', line: 'card_build', slug: 'openframe-5', print: print('OpenFrame-5F')},
  {sku: 'OPENFRAME-3', title: 'OpenFrame 3F', line: 'card_build', slug: 'openframe-3', print: print('OpenFrame-3F')},
  {sku: 'OPENFC-LITE-3030', title: 'OpenFC Lite', line: 'card_openfc', href: OPENFC_GUIDE.path},
  {sku: 'OPENESC-3030', title: 'OpenESC', line: 'card_openesc', href: OPENESC_GUIDE.path},
] as const;

/**
 * /guides: every guide, as cards. Guide content lives in `app/lib/guides.ts`;
 * page strings in `content/copy/guides.json`.
 */
export const meta: Route.MetaFunction = () =>
  buildSeoMeta({
    title: copyText('guides.meta_title') ?? 'Guides',
    description:
      copyText('guides.meta_description') ??
      'Build the OpenFrame prototype kit, update Betaflight on an OpenFC Lite or change the settings of an OpenESC.',
    type: 'article',
    canonical: `${SITE_ORIGIN}/guides`,
  });

export async function loader({context}: Route.LoaderArgs) {
  return {photos: await partPhotos(context.catalog, CARDS.map((c) => c.sku))};
}

const t = (key: string) => copyText(`guides.${key}`) ?? '';

export default function GuidesIndex({loaderData}: Route.ComponentProps) {
  const {photos} = loaderData;
  return (
    <article className="page-shell guide-page">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: jsonLd(
            buildBreadcrumbJsonLd([
              {name: 'OpenDrone', path: '/'},
              {name: t('title') || 'Guides', path: '/guides'},
            ]),
          ),
        }}
      />
      <header className="page-header">
        <h1 className="page-title">{t('title') || 'Guides'}</h1>
      </header>
      <div className="products-grid gd-cards">
        {CARDS.map((card) => (
          <div key={card.sku} className="product-card has-models">
            {/* A full document load: /guides/flash's USB/serial Permissions-Policy only applies to a freshly loaded document, and a PDF is no route. */}
            <a className="product-card-link" href={'slug' in card ? `/build-guides/${card.slug}.pdf` : card.href}>
              <div className="product-card-media">
                {photos[card.sku] ? (
                  <SmoothImage src={photos[card.sku]} alt="" sizes="(min-width: 64em) 320px, 50vw" maxWidth={960} loading="eager" />
                ) : null}
              </div>
              <div className="product-card-body">
                <h2 className="product-card-title">{card.title}</h2>
                <p className="gd-card-line">{t(card.line)}</p>
              </div>
            </a>
            {'slug' in card ? (
              <p className="gd-card-links">
                <a href={`/build-guides/${card.slug}-booklet-a4.pdf`}>
                  <span className="sr-only">{card.title} </span>
                  {t('booklet')}
                </a>
                <a href={card.print}>
                  <span className="sr-only">{card.title} </span>
                  {t('parts')}
                </a>
              </p>
            ) : null}
          </div>
        ))}
      </div>
      <p className="gd-cards-note">
        {t('feedback_line')} <Link prefetch="intent" to="/changes">{t('feedback_link')}</Link>
      </p>
    </article>
  );
}
