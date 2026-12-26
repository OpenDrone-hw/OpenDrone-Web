import {Link} from 'react-router';
import type {Route} from './+types/guides._index';
import {buildBreadcrumbJsonLd, buildSeoMeta, SITE_ORIGIN} from '~/lib/seo';
import {GUIDE_FAMILIES, guidePath, jsonLd} from '~/lib/guides';
import {copyText} from '~/lib/copy';
import {partPhotos} from '~/lib/part-photos';
import {SmoothImage} from '~/components/SmoothImage';
import '../styles/routes/guides.css';

/** One card per part, like the product listing. The frames open their build guide (static PDFs in public/build-guides/, built in the production repo, frames/OpenFrame/reviewer-guide), the boards the firmware page with that board picked. */
const print = (repo: string) => `https://github.com/OpenDrone-hw/${repo}/tree/main/print/rev2.3`;
const CARDS = [
  {sku: 'OPENFRAME-5', title: 'OpenFrame 5F', slug: 'openframe-5', print: print('OpenFrame-5F')},
  {sku: 'OPENFC-LITE-3030', title: 'OpenFC Lite 30x30', board: 'openfc-lite-30x30', family: 'flash-openfc'},
  {sku: 'OPENESC-3030', title: 'OpenESC 30x30', board: 'openesc-30x30', family: 'flash-openesc'},
  {sku: 'OPENFRAME-3', title: 'OpenFrame 3F', slug: 'openframe-3', print: print('OpenFrame-3F')},
  {sku: 'OPENFC-LITE-2020', title: 'OpenFC Lite 20x20', board: 'openfc-lite-20x20', family: 'flash-openfc'},
  {sku: 'OPENESC-2020', title: 'OpenESC 20x20', board: 'openesc-20x20', family: 'flash-openesc'},
] as const;

/**
 * /guides: the parts with a guide, as cards. Guide content lives in
 * `app/lib/guides.ts`; page strings in `content/copy/guides.json`.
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

export async function loader({context}: Route.LoaderArgs) {
  return {photos: await partPhotos(context.catalog, CARDS.map((c) => c.sku))};
}

type Chip = {label: string; to: string; plain?: boolean};
const t = (key: string) => copyText(`guides.${key}`) ?? '';

/** Where a card goes, its line, and the smaller links under it. */
function cardOf(card: (typeof CARDS)[number]): {href: string; line: string; chips: Chip[]} {
  if ('slug' in card) {
    return {
      href: `/build-guides/${card.slug}.pdf`,
      line: t('card_build'),
      chips: [
        {label: t('booklet'), to: `/build-guides/${card.slug}-booklet-a4.pdf`, plain: true},
        {label: t('parts'), to: card.print, plain: true},
      ],
    };
  }
  const family = GUIDE_FAMILIES.find((f) => f.id === card.family);
  return {
    href: `/guides/flash?board=${card.board}`,
    line: t(card.family === 'flash-openfc' ? 'card_openfc' : 'card_openesc'),
    chips: (family?.pages ?? []).map((p) => ({label: p.label, to: guidePath(card.family, p.slug)})),
  };
}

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
        {CARDS.map((card, index) => {
          const {href, line, chips} = cardOf(card);
          return (
            <div key={card.sku} className="product-card has-models">
              {/* A full document load: /guides/flash's USB/serial Permissions-Policy only applies to a freshly loaded document, and a PDF is no route. */}
              <a className="product-card-link" href={href}>
                <div className="product-card-media">
                  {photos[card.sku] ? (
                    <SmoothImage src={photos[card.sku]} alt="" sizes="(min-width: 64em) 420px, 50vw" maxWidth={960} loading={index < 3 ? 'eager' : 'lazy'} />
                  ) : null}
                </div>
                <div className="product-card-body">
                  <h2 className="product-card-title">{card.title}</h2>
                  <p className="gd-card-line">{line}</p>
                </div>
              </a>
              <div className="product-card-models">
                {chips.map((chip) =>
                  chip.plain ? (
                    <a key={chip.label} className="product-card-model" href={chip.to}>
                      <span className="sr-only">{card.title} </span>{chip.label}
                    </a>
                  ) : (
                    <Link key={chip.label} prefetch="intent" className="product-card-model" to={chip.to}>
                      <span className="sr-only">{card.title} </span>{chip.label}
                    </Link>
                  ),
                )}
              </div>
            </div>
          );
        })}
      </div>
      <p className="gd-cards-note">
        {t('feedback_line')} <Link prefetch="intent" to="/changes">{t('feedback_link')}</Link>
      </p>
    </article>
  );
}
