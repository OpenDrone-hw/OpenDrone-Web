import {useEffect} from 'react';
import {data, useLocation, useNavigate} from 'react-router';
import type {Route} from './+types/testing';
import {SiteWordmark} from '~/components/SiteWordmark';
import {Finding, Plot} from '~/components/testing/ProductCard';
import {copyText} from '~/lib/copy';
import {buildSeoMeta, SITE_ORIGIN} from '~/lib/seo';
import {getIndex, publishedCard, releasedFigure} from '~/lib/testing/data.server';
import {sourceLine} from '~/lib/testing/layout';
import {caveatText} from '~/lib/testing/types';

export const meta: Route.MetaFunction = () =>
  buildSeoMeta({
    title: copyText('testing.meta_title') ?? 'Testing',
    description: copyText('testing.meta_description') ?? '',
    canonical: `${SITE_ORIGIN}/testing`,
  });

export function loader({request}: Route.LoaderArgs) {
  const index = getIndex();
  const id = new URL(request.url).searchParams.get('figure');
  const groups = index.products.map(({name, handle, figures}) => ({
    name, handle,
    graphs: figures.flatMap((id) => {
      const summary = releasedFigure(index, id)?.summary;
      if (summary?.product !== handle) return [];
      return [{id, title: summary.title, tier: summary.tier}];
    }),
  })).filter((group) => group.graphs.length);
  const card = id && publishedCard(index, id);
  const product = card && groups.find((p) => p.graphs.some((g) => g.id === id));
  const result = card && product
    ? {card, product, run: index.runs[card.summary.runId]!, built: index.built}
    : null;
  const missing = id !== null && !result;
  return data({groups, result, missing}, {status: missing ? 404 : 200});
}

export default function TestingRoute({loaderData}: Route.ComponentProps) {
  const {groups, result, missing} = loaderData;
  // Bench and older product links put the id in a fragment. Resolve it only
  // against the released index, never hand arbitrary ids to the explorer.
  const {hash} = useLocation();
  const navigate = useNavigate();
  const legacy = hash.startsWith('#/analyse/') ? hash.slice('#/analyse/'.length) : '';
  const released = groups.some((p) => p.graphs.some((g) => g.id === legacy));
  useEffect(() => {
    if (legacy) void navigate(`/testing?figure=${released ? legacy : ''}`, {replace: true});
  }, [legacy, released, navigate]);

  const card = result?.card;
  return (
    <main className="testing-main" id="main-content">
      <nav aria-label="Testing">
        <a href="/"><SiteWordmark className="testing-logo" /></a>
        {result && <a className="testing-card-link" href="/testing">All results</a>}
      </nav>
      {card && result ? (
        <article>
          <p className="testing-source">
            <a href={`/products/${result.product.handle}${card.summary.tier ? `?Model=${encodeURIComponent(card.summary.tier)}` : ''}`}>
              {result.product.name} {card.summary.tier}
            </a>
            <time dateTime={card.date}>{card.date}</time>
            <span>{sourceLine(card.summary.runId, card.date, card.fig.cite)}</span>
          </p>
          <h1>{card.summary.title}</h1>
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
                <p>Figure exported <time dateTime={result.built}>{result.built}</time></p>
              </details>
              <a className="testing-card-link" download href={`/testing/fig/${card.id}.json`}>Download figure data (JSON)</a>
              <a className="testing-card-link" href={`/testing-explorer/index.html#/analyse/${card.id}`}>Explore raw recordings</a>
              <p>Large download. The explorer can use different units, bins and time windows. Use the JSON for the values in this figure.</p>
            </div>
          </div>
        </article>
      ) : (
        <>
          <h1>Test results</h1>
          {missing && <p>This result is unavailable in the public collection.</p>}
          <div className="testing-index">
            {groups.map((group) => (
              <section key={group.handle}>
                <h2>{group.name}</h2>
                {group.graphs.map(({id, title, tier}) => (
                  <a key={id} href={`/testing?figure=${id}`}>{title} <span>{tier}</span></a>
                ))}
              </section>
            ))}
          </div>
        </>
      )}
    </main>
  );
}
