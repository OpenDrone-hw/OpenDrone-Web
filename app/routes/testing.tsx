import {useEffect} from 'react';
import {ArrowRight, ArrowUpRight} from 'lucide-react';
import {data, useLocation, useNavigate} from 'react-router';
import type {Route} from './+types/testing';
import {useBatchOpen} from '~/components/CampaignCard';
import {SiteWordmark} from '~/components/SiteWordmark';
import {Finding, Plot} from '~/components/testing/ProductCard';
import {StaticFigure} from '~/components/testing/StaticFigure';
import {copyText} from '~/lib/copy';
import {canonicalOptionValue} from '~/lib/product-content';
import {buildSeoMeta, SITE_ORIGIN} from '~/lib/seo';
import {getIndex, publishedCard, releasedFigure} from '~/lib/testing/data.server';
import {previewFigure} from '~/lib/testing/decimate';
import {plainLabel} from '~/lib/testing/labels';
import {sourceLine} from '~/lib/testing/layout';
import {assignStyles} from '~/lib/testing/palette';
import {unitLabel} from '~/lib/testing/scale';
import {caveatText, type Fig} from '~/lib/testing/types';
import {formatDay} from '~/lib/format-day';

export const meta: Route.MetaFunction = ({loaderData}) => {
  const card = loaderData?.result?.card;
  return buildSeoMeta({
    title: card ? `${card.summary.title}, ${loaderData.result!.product.name}` : copyText('testing.meta_title') ?? 'Testing',
    description: card ? card.summary.finding : copyText('testing.meta_description') ?? '',
    canonical: card ? `${SITE_ORIGIN}/testing?figure=${card.id}` : `${SITE_ORIGIN}/testing`,
  });
};

export function loader({request}: Route.LoaderArgs) {
  const index = getIndex();
  const id = new URL(request.url).searchParams.get('figure');
  const card = id && publishedCard(index, id);
  const groups = index.products.map(({name, handle, figures}) => ({
    name, handle,
    graphs: figures.flatMap((id) => {
      const released = releasedFigure(index, id);
      if (released?.summary.product !== handle) return [];
      const {summary, run, fig} = released;
      // The report carries the annotations. A thumbnail keeps the range and gaps.
      const preview = card ? null : previewFigure({...fig, marks: [], caveats: []}, 72);
      return [{id, title: summary.title, tier: summary.tier, date: run.date, preview}];
    }),
  })).filter((group) => group.graphs.length);
  const product = card && groups.find((p) => p.graphs.some((g) => g.id === id));
  const result = card && product
    ? {
        card, product, run: index.runs[card.summary.runId]!, built: index.built,
        // The shop's own spelling of the version (20×20), so the link needs no redirect.
        model: card.summary.tier && (canonicalOptionValue(product.handle, card.summary.tier) ?? card.summary.tier),
      }
    : null;
  const missing = id !== null && !result;
  return data({groups, result, missing}, {status: missing ? 404 : 200});
}

function Preview({fig, product}: {fig: Fig; product: string}) {
  const styles = assignStyles(fig.series, 'dark');
  return (
    <figure className="testing-preview" aria-hidden="true">
      <ul className="testing-card-key">
        {fig.series.map((s) => {
          const style = styles[s.id]!;
          const label = fig.series.length === 1 && s.pack ? s.pack : plainLabel(s.label, s.short).replace(`${product}-`, '');
          const axis = fig.axes[s.axis ?? 'y'] ?? fig.axes.y;
          return (
            <li key={s.id} data-axis={s.axis}>
              <svg width="16" height="8">
                <path d="M0 4H16" stroke={style.colorCss} strokeWidth="2" strokeDasharray={style.dash.join(' ') || undefined} />
              </svg>
              {label} ({unitLabel(axis.unit)})
            </li>
          );
        })}
      </ul>
      <StaticFigure fig={fig} width={338} height={144} compact titles={false} className="testing-card-svg" />
    </figure>
  );
}

export default function TestingRoute({loaderData}: Route.ComponentProps) {
  const {groups, result, missing} = loaderData;
  // Old links opened the explorer in a frame: /testing#/analyse/<id>. A
  // released result opens its report; any other route or saved graph goes
  // to the explorer with the fragment unchanged.
  const {hash} = useLocation();
  const batchOpen = useBatchOpen();
  const navigate = useNavigate();
  const legacy = /^#\/analyse\/([^/?#]+)/.exec(hash)?.[1];
  const released = legacy !== undefined && groups.some((p) => p.graphs.some((g) => g.id === legacy));
  useEffect(() => {
    if (!hash.startsWith('#/')) return;
    if (released) void navigate(`/testing?figure=${legacy}`, {replace: true});
    else window.location.replace(`/testing-explorer/index.html${hash}`);
  }, [hash, legacy, released, navigate]);

  const card = result?.card;
  const firstFigure = groups[0]?.graphs[0]?.id;
  return (
    <main className="testing-main" id="main-content">
      <nav aria-label="Testing">
        <a href="/"><SiteWordmark className="testing-logo" /></a>
        {result && <a className="text-link testing-card-link" href="/testing">All results</a>}
      </nav>
      {card && result ? (
        <article>
          <p className="testing-source">
            <a href={`/products/${result.product.handle}${result.model ? `?Model=${encodeURIComponent(result.model)}` : ''}`}>
              {result.product.name} {result.model}
            </a>
            <time dateTime={card.date}>{formatDay(card.date)}</time>
            <span>{sourceLine(card.summary.runId, card.date, card.fig.cite)}</span>
          </p>
          <h1 className="page-title">{card.summary.title}</h1>
          <Finding card={card} />
          <div className="testing-card"><Plot fig={card.fig} /></div>
          <div className="testing-context">
            <div>
              <h2>Limits</h2>
              {card.fig.caveats.map((c) => <p key={caveatText(c)}>{caveatText(c)}</p>)}
            </div>
            <div>
              <details>
                <summary>Setup and source</summary>
                {card.holdNote && <p>{card.fig.reduction}</p>}
                {result.run.table?.length
                  ? result.run.table.map(([label, value]) => <p key={label}><b>{label}</b> {value}</p>)
                  : result.run.setup.map((line) => <p key={line}>{line}</p>)}
                {card.fig.cite && <p className="testing-cite">{card.fig.cite}</p>}
                <p>Figure exported <time dateTime={result.built}>{formatDay(result.built)}</time></p>
              </details>
              <a className="text-link testing-card-link" download href={`/testing/fig/${card.id}.json`}>Download figure data (JSON)</a>
              <a className="text-link testing-card-link" href={`/testing-explorer/index.html#/analyse/${card.id}`}>Explore raw recordings</a>
              <p>Large download<noscript>, requires JavaScript</noscript>. The explorer can use different units, bins and time windows. Use the JSON for the values in this figure.</p>
            </div>
          </div>
        </article>
      ) : (
        <>
          <div className="testing-heading">
            <h1 className="page-title">Test results</h1>
            {firstFigure && (
              <a href={`/testing-explorer/index.html#/analyse/${firstFigure}`}>
                Explore raw recordings <ArrowUpRight size={17} aria-hidden="true" />
                <small>Large download<noscript>. Requires JavaScript.</noscript></small>
              </a>
            )}
          </div>
          {missing && <p>This result is unavailable in the public collection.</p>}
          <div className="testing-index">
            {groups.map(({name, handle, graphs}) => {
              const {date, tier} = graphs[0]!;
              const sameDate = graphs.every((g) => g.date === date);
              const sameTier = graphs.every((g) => g.tier === tier);
              return (
                <section key={handle}>
                  <header>
                    <h2>{name} {sameTier && tier}</h2>
                    {sameDate && <time dateTime={date}>{formatDay(date)}</time>}
                  </header>
                  <div className="testing-graphs">
                    {graphs.map((graph) => (
                      <a key={graph.id} href={`/testing?figure=${graph.id}`}>
                        <h3>{graph.title} <ArrowRight size={17} aria-hidden="true" /></h3>
                        {!sameTier && graph.tier}
                        {!sameDate && <time dateTime={graph.date}>{formatDay(graph.date)}</time>}
                        {graph.preview && <Preview fig={graph.preview} product={name} />}
                      </a>
                    ))}
                  </div>
                </section>
              );
            })}
          </div>
        </>
      )}
      <p className="testing-links">
        <a className="text-link testing-card-link" href="/changes">{copyText('testing.link_changes') ?? 'What we changed because of it'}</a>
        <a className="text-link testing-card-link" href="/production">{copyText('testing.link_production') ?? 'How we make it'}</a>
        {batchOpen ? <a className="text-link testing-card-link" href="/preorder">{copyText('chrome.nav_preorder') ?? 'Pre-orders'}</a> : null}
      </p>
    </main>
  );
}
