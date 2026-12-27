/**
 * /guides/openesc: change the AM32 settings of an OpenESC on am32.ca, through the
 * flight controller. Both sizes have the same steps (OPENESC_GUIDE in app/lib/guides.ts).
 */
import {Link} from 'react-router';
import type {Route} from './+types/guides.openesc';
import {GuideNeeds, GuideSteps} from '~/components/GuideSteps';
import {GuideText} from '~/components/GuideText';
import {buildBreadcrumbJsonLd, buildSeoMeta, SITE_ORIGIN} from '~/lib/seo';
import {buildHowToJsonLd, jsonLd, OPENESC_GUIDE} from '~/lib/guides';
import {copyText} from '~/lib/copy';
import '../styles/routes/guides.css';

const t = (key: string) => copyText(`guides.${key}`) ?? '';

export const meta: Route.MetaFunction = () =>
  buildSeoMeta({
    title: `${OPENESC_GUIDE.title} on an OpenESC`,
    description: OPENESC_GUIDE.description,
    type: 'article',
    canonical: `${SITE_ORIGIN}${OPENESC_GUIDE.path}`,
  });

export default function OpenEscGuide() {
  return (
    <article className="page-shell guide-page">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: jsonLd([
            buildHowToJsonLd(OPENESC_GUIDE, SITE_ORIGIN),
            buildBreadcrumbJsonLd([
              {name: 'OpenDrone', path: '/'},
              {name: t('title') || 'Guides', path: '/guides'},
              {name: OPENESC_GUIDE.title, path: OPENESC_GUIDE.path},
            ]),
          ]),
        }}
      />
      <div className="policy-back-link">
        <Link prefetch="intent" to="/guides">
          {t('back_link')}
        </Link>
      </div>

      <div className="gd-hero">
        <header className="gd-hero-head">
          <h1 className="product-hero-name">{OPENESC_GUIDE.title}</h1>
          <p className="product-hero-sub">{OPENESC_GUIDE.sub}</p>
          {OPENESC_GUIDE.lead.map((p) => (
            <p key={p} className="gd-lead">
              {p}
            </p>
          ))}
        </header>

        <div className="gd-picks">
          {['30x30', '20x20'].map((size) => (
            <figure key={size} className="gd-pick">
              <span className="gd-pick-photo">
                <img src={`/guide-photos/openesc-${size}.webp`} alt="" width={800} height={800} decoding="async" />
              </span>
              <figcaption className="gd-pick-name">OpenESC {size}</figcaption>
            </figure>
          ))}
        </div>

        <div className="gd-hero-do">
          <GuideNeeds guide={OPENESC_GUIDE} />
          <p className="gd-other">
            <GuideText value={t('other_fc')} />
          </p>
        </div>
      </div>

      <GuideSteps guide={OPENESC_GUIDE} />
    </article>
  );
}
