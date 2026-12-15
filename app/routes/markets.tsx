import {Link, useLoaderData, useRouteLoaderData} from 'react-router';
import type {Route} from './+types/markets';
import type {RootLoader} from '~/root';
import {NewsletterSignup} from '~/components/NewsletterSignup';
import {copyText} from '~/lib/copy';
import {useShipGeo} from '~/components/ShipChip';
import {notSoldNote} from '~/components/AddToCartButton';
import {countryName} from '~/lib/shipping-rates';
import {barOffers} from '~/lib/geo-availability';
import {isPurchasableStatus} from '~/lib/product-content';
import {MARKET_COLUMNS, marketDispatch, marketRows} from '~/lib/markets';
import {buildSeoMeta, SITE_ORIGIN} from '~/lib/seo';
import {usSalesRate} from '~/lib/us-sales';
import '../styles/routes/markets.css';

/**
 * /markets, "Where we ship": one table of the markets, generated from the
 * region resolver and the shipping data (app/lib/markets.ts), then the few
 * lines the table cannot say. The header's country picker links here
 * ("How prices and shipping work"), so the picker itself carries no tax or
 * market sentences.
 */

const t = (key: string, fallback: string) => copyText(`markets.${key}`) ?? fallback;

export const meta: Route.MetaFunction = () =>
  buildSeoMeta({
    title: t('meta_title', 'Where we ship | OpenDrone'),
    description: t('meta_description', 'Prices, taxes and shipping by country.'),
    canonical: `${SITE_ORIGIN}/markets`,
  });

export function loader({context}: Route.LoaderArgs) {
  return {usRate: usSalesRate(context.env)};
}

export default function MarketsRoute() {
  const {usRate} = useLoaderData<typeof loader>();
  const root = useRouteLoaderData<RootLoader>('root');
  const geo = useShipGeo();
  const rows = marketRows(usRate);
  // A country switch needs a new catalog before we can quote a ship date.
  const current = root?.region.country && root.region.country === geo?.country ? root.region : null;
  const offers = root?.shopOpen && current
    ? barOffers(root.familyProducts.filter((p) => isPurchasableStatus(root.productStatuses[p.handle])))
    : null;
  const dispatch = current && marketDispatch(current, offers, Boolean(root?.ordinaryShop));
  // The new country's catalog is still loading.
  const pending = Boolean(geo?.country && !current);
  return (
    <div className="page-shell markets-page">
      <div className="markets-inner">
        <header className="markets-header">
          <h1 className="page-title">{t('title', 'Where we ship')}</h1>
          <p className="markets-lead" role="status" aria-busy={pending}>
            {current?.country ? notSoldNote(current.country, usRate) ?? (
              <>
                <strong>{countryName(current.country)}</strong><br />
                {dispatch?.text ?? t('no_estimate', 'No dispatch estimate available.')}
              </>
            ) : pending ? <strong>{countryName(geo!.country!)}</strong> : t('lead', 'Choose your country to see local prices.')}
          </p>
        </header>
        <div className="markets-table-scroll">
          <table className="markets-table" data-markets-table>
            <caption className="sr-only">{t('table_caption', 'Markets')}</caption>
            <thead>
              <tr>
                {MARKET_COLUMNS.map(([key, label]) => (
                  <th key={key} scope="col">{label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.market} data-market={row.market} data-current={row.market === current?.market ? 'true' : undefined}>
                  {MARKET_COLUMNS.map(([key, label], i) =>
                    i === 0 ? (
                      <th key={key} scope="row" data-label={label}>
                        {row[key]}
                        {row.market === current?.market ? <span className="markets-you">{t('your_market', 'You')}</span> : null}
                      </th>
                    ) : (
                      <td key={key} data-label={label}>{row[key]}</td>
                    ),
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <ul className="markets-notes">
          <li>
            <Link prefetch="intent" to="/wholesale">{t('wholesale_link', 'Apply for wholesale pricing')}</Link>
          </li>
          {dispatch?.preorder ? (
            <li>
              <Link prefetch="intent" to="/preorder">{t('preorder_terms_link', 'Pre-order terms')}</Link>
            </li>
          ) : null}
        </ul>
        {!pending && !current?.shipping.available ? (
          <section className="markets-notify" data-markets-notify>
            <NewsletterSignup
              variant="compact"
              className="markets-notify-form"
              titleId="markets.notify_title"
              turnstileSiteKey={root?.turnstileSiteKey ?? null}
            />
          </section>
        ) : null}
      </div>
    </div>
  );
}
