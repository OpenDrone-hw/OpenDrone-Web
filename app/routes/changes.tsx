import {Link, useSearchParams} from 'react-router';
import type {Route} from './+types/changes';
import {useBatchOpen} from '~/components/CampaignCard';
import {SmoothImage} from '~/components/SmoothImage';
import {buildSeoMeta, SITE_ORIGIN} from '~/lib/seo';
import {copyText} from '~/lib/copy';
import {CHANGE_REPOS, fetchChanges, type ChangeState} from '~/lib/changes-data';
import {partPhotos} from '~/lib/part-photos';
import '../styles/routes/guides.css';

/**
 * /changes, "Feedback": pick a part and tell us (the ticket form of /support,
 * with that part filled in), and what changed because of it: one entry per
 * GitHub issue that has a revision milestone (app/lib/changes-data.ts).
 */
export const meta: Route.MetaFunction = () =>
  buildSeoMeta({
    title: copyText('changes.meta_title') ?? 'Feedback',
    description: copyText('changes.meta_description') ?? '',
    canonical: `${SITE_ORIGIN}/changes`,
  });

/** The parts a pilot can pick: product handle, the SKU whose photo stands for it, its filter word. */
const PARTS = [
  {handle: 'openfc-lite', title: 'OpenFC Lite', sku: 'OPENFC-LITE-3030', filter: 'filter_fc'},
  {handle: 'openesc', title: 'OpenESC', sku: 'OPENESC-3030', filter: 'filter_esc'},
  {handle: 'openrx', title: 'OpenRX', sku: 'OPENRX-MONO', filter: 'filter_rx'},
  {handle: 'openmotor', title: 'OpenMotor', sku: 'OPENMOTOR-2306', filter: 'filter_motor'},
  {handle: 'openframe', title: 'OpenFrame', sku: 'OPENFRAME-5', filter: 'filter_frame'},
] as const;

const STEPS = ['step_tell', 'step_cause', 'step_fix', 'step_batch'] as const;

/** Every issue with a milestone on GitHub, open and closed. */
const GITHUB_URL = 'https://github.com/search?q=org%3AOpenDrone-hw+is%3Aissue+milestone%3A*&type=issues';

export async function loader({context}: Route.LoaderArgs) {
  const env = context.env as unknown as Record<string, string | undefined>;
  const [{changes, asOf}, photos] = await Promise.all([
    fetchChanges(env.GITHUB_STATUS_TOKEN, context.waitUntil),
    partPhotos(context.catalog, [...PARTS, ...CHANGE_REPOS].map((p) => p.sku)),
  ]);
  return {changes, asOf, photos};
}

const STATE_COPY: Record<ChangeState, string> = {fixed: 'state_fixed', planned: 'state_planned', released: 'state_released'};
const t = (key: string) => copyText(`changes.${key}`) ?? '';

export default function Changes({loaderData}: Route.ComponentProps) {
  const {changes, asOf, photos} = loaderData;
  const batchOpen = useBatchOpen();
  const [params, setParams] = useSearchParams();
  const filters = PARTS.filter((p) => changes?.some((c) => c.part === p.handle));
  const active = filters.find((p) => p.handle === params.get('part'))?.handle ?? null;
  const shown = (changes ?? []).filter((c) => !active || c.part === active);
  const pick = (part: string | null) => setParams(part ? {part} : {}, {preventScrollReset: true, replace: true});
  return (
    <article className="page-shell">
      <header className="page-header">
        <h1 className="page-title">{t('title')}</h1>
        <p className="page-description">{t('lead')}</p>
      </header>

      <nav className="fb-parts" aria-label={t('parts_label')}>
        {PARTS.map((p) => (
          <Link key={p.handle} prefetch="intent" className="product-card fb-part" to={`/support?topic=product&product=${encodeURIComponent(p.title)}`}>
            <span className="product-card-media">
              {photos[p.sku] ? <SmoothImage src={photos[p.sku]} alt="" sizes="(min-width: 64em) 220px, 33vw" maxWidth={480} loading="eager" /> : null}
            </span>
            <span className="fb-part-name">{p.title}</span>
          </Link>
        ))}
        <Link prefetch="intent" className="product-card fb-part" to="/support?topic=other">
          <span className="product-card-media fb-part-other" aria-hidden="true">?</span>
          <span className="fb-part-name">{t('part_other')}</span>
        </Link>
      </nav>

      <ol className="fb-steps" aria-label={t('steps_label')}>
        {STEPS.map((step) => (
          <li key={step}>{t(step)}</li>
        ))}
      </ol>

      <p className="fb-source">
        {batchOpen ? <Link to="/preorder" prefetch="intent">{t('link_batch')}</Link> : null}
        <Link to="/testing" prefetch="intent">{t('link_testing')}</Link>
      </p>

      <section aria-labelledby="fb-changed">
        <h2 id="fb-changed" className="fb-title">{t('changed_title')}</h2>
        {asOf ? <p className="gd-note">{`${t('as_of')} ${asOf}.`}</p> : null}
        {!changes ? <p className="gd-note">{t('unavailable')}</p> : null}
        {filters.length > 1 ? (
          <div className="catalog-chips fb-filters" role="group" aria-label={t('filter_label')}>
            <button type="button" className="catalog-chip" aria-pressed={!active} onClick={() => pick(null)}>
              {t('filter_all')}
            </button>
            {filters.map((p) => (
              <button key={p.handle} type="button" className="catalog-chip" aria-pressed={active === p.handle} onClick={() => pick(p.handle)}>
                {t(p.filter)}
              </button>
            ))}
          </div>
        ) : null}
        <div className="products-grid fb-grid">
          {shown.map((change) => (
            <a key={change.id} className="product-card" href={change.url} target="_blank" rel="noopener noreferrer">
              <span className="product-card-media">
                {change.image ? (
                  <img src={change.image} alt="" width={720} height={720} loading="lazy" decoding="async" />
                ) : photos[change.sku] ? (
                  <SmoothImage src={photos[change.sku]} alt="" sizes="(min-width: 64em) 300px, 50vw" maxWidth={800} />
                ) : null}
              </span>
              <span className="product-card-body">
                <span className="fb-card-part">{`${change.name} #${change.number}`}</span>
                <span className="product-card-title">{change.title}</span>
                <span className="product-card-ship" data-in-stock={change.state === 'planned' ? undefined : ''}>
                  {t(STATE_COPY[change.state])}
                </span>
              </span>
            </a>
          ))}
        </div>
        <p className="fb-source">
          <a href={GITHUB_URL} target="_blank" rel="noopener noreferrer">{t('source')}</a>
        </p>
      </section>
    </article>
  );
}
