import type {Route} from './+types/preorder';
import {ChatFpvWidget} from '~/components/ChatFpvWidget';
import {chatFpvWidgetSrc} from '~/lib/support/chatfpv';
import {InfoHint} from '~/components/InfoHint';
import {Link, redirect, useLoaderData, useRouteLoaderData, type ShouldRevalidateFunctionArgs} from 'react-router';
import {shopifyImageUrl} from '~/lib/shopify-image';
import {buildSeoMeta, SITE_ORIGIN} from '~/lib/seo';
import {EditorialShell} from '~/components/EditorialShell';
import {StepBar} from '~/components/PreorderMeter';
import {EarlyBirdNote, RetailPrice} from '~/components/EarlyPriceCue';
import {preorderWords} from '~/components/Availability';
import {batchPhrase, currentBatch} from '~/lib/availability';
import {shipChipText, useGeoInStock, useGeoShipLine} from '~/components/ShipChip';
import {AddToCartButton} from '~/components/AddToCartButton';
import {NewsletterSignup} from '~/components/NewsletterSignup';
import {Txt} from '~/components/Txt';
import {copy, copyText} from '~/lib/copy';
import {catalogHasPreorders, formatPrice, toCards, withQuantity} from '~/lib/catalog';
import {comingSoonFlag} from '~/lib/coming-soon';
import {
  isPurchasableStatus,
  PRODUCT_CONTENT,
  imagesAreRenders,
  resolveStatus,
  setSize,
  variantDisplayName,
} from '~/lib/product-content';
import {fetchStatusFlagsFast} from '~/lib/roadmap-data';
import {CAMPAIGN} from '~/lib/catalog-client';
import {
  campaignDate,
  isInternationalRegion,
  stackPaidShips,
  shipLabelFromPromise,
  shortCampaignDate,
  stockPromise,
  tiersFor,
  type CampaignState,
} from '~/lib/preorder-campaign';
import {stepBarView} from '~/lib/preorder-meter';
import {batchChoiceOn} from '~/lib/shopify-storefront';
import {resolveHeroBuilds} from '~/lib/hero-build';
import {parseBuilds} from '~/lib/build-recommendations';
import buildsJson from '../../content/builds.json';
import {CampaignPage} from '~/components/CampaignPage';
import {loadOwnerMap} from '~/lib/owner-map-data';
import {archivePosts} from '~/lib/posts';
import {loadPriceSteps} from '~/lib/price-steps';
import type {AdminEnv} from '~/lib/preorder-fulfilment';
import type {MoneyV2, ProductImage, SelectedOption} from '~/lib/product-shapes';

/**
 * What each product ships with stays visible; supporting explanations and
 * price schedules open on demand. The page names batches, never a ship date.
 *
 * Words live in `content/copy/preorder.json`. The cards read the
 * campaign-aware catalog, so every card carries the same numbers as its
 * product page, and a card appears only for a variant the status system
 * lets the shop sell.
 */
export const meta: Route.MetaFunction = ({data}) =>
  buildSeoMeta({
    title: data?.campaign ? (copyText('preorder.camp_meta_title') ?? 'OpenDrone batch 2') : (copyText('preorder.meta_title') ?? 'Pre-orders'),
    description: copyText(data?.campaign ? 'preorder.camp_meta_description' : 'preorder.meta_description') ?? '',
    // Its own 1200x630 card: /preorder is the page shared at launch.
    image: '/og-preorder.png',
    canonical: `${SITE_ORIGIN}/preorder`,
  });

type Row = {
  sku: string;
  handle: string;
  /** Product page link that opens this exact variant. */
  url: string;
  product: string;
  variant: string;
  image: ProductImage | null;
  price: MoneyV2;
  shipPromise: string;
  cartAddUrl: string;
  /** Units one Pre-order adds: a set for a part used in sets. */
  quantity: number;
  campaign: CampaignState;
  /** Last unit of each price step, for this SKU. */
  stepEnds: number[];
  /** "/ motor" for a part sold per piece, from the product content. */
  priceUnit: string | null;
  /** The image is a CAD render, tagged like the home tiles. */
  render: boolean;
  /** The price is an early bird preorder price. */
  early: boolean;
  /** The retail price it rises to, when the market has one. */
  retail: {amount: string; currencyCode: string} | null;
};

const FAQ = ['pay', 'shops'];

/** `/products/<handle>?Model=30%C3%9730`: the link selects the variant. */
function variantUrl(handle: string, options: SelectedOption[]): string {
  const query = new URLSearchParams(
    options
      .filter((o) => o.name && o.value && o.value !== 'Default Title')
      .map((o): [string, string] => [o.name, o.value]),
  ).toString();
  return `/products/${handle}${query ? `?${query}` : ''}`;
}

/** Stepping through the photos (`?image`) changes nothing the loader reads. */
export function shouldRevalidate({currentUrl, nextUrl, formAction, defaultShouldRevalidate}: ShouldRevalidateFunctionArgs) {
  if (formAction || currentUrl.pathname !== nextUrl.pathname || currentUrl.search === nextUrl.search) return defaultShouldRevalidate;
  const withoutImage = (url: URL) => {
    const params = new URLSearchParams(url.search);
    params.delete('image');
    return params.toString();
  };
  return withoutImage(currentUrl) !== withoutImage(nextUrl) && defaultShouldRevalidate;
}

export async function loader({context}: Route.LoaderArgs) {
  // ChatFPV widget iframe address; null unless CHATFPV_WIDGET_ENABLED is "1".
  const chatfpvWidget = chatFpvWidgetSrc(context.env, 'preorder');
  const globalSoon = comingSoonFlag(context.env);
  const [catalog, statusFlags] = await Promise.all([
    context.catalog.forBuyer(),
    fetchStatusFlagsFast(context.env.GITHUB_STATUS_TOKEN, undefined, context.waitUntil),
  ]);
  // A US buyer (US sales open): no paid batch ships to the US, so every
  // part waits for its funding target and the page drops the stack lane.
  const us = context.catalog.region === 'US';
  // NEAR (UK, CH, NO) and INT read the international terms and get no
  // paid stock (batch 1 is EU only), so neither sees the stack's stock line.
  const international = isInternationalRegion(context.catalog.region);
  // The promise of the stack's paid batch.
  const paidShips =
    Object.values(CAMPAIGN.skus)
      .flatMap((entry) => entry.batches)
      .find((batch) => batch.paid && batch.ships?.trim())
      ?.ships?.trim() ?? null;
  const stackShips = stackPaidShips(context.catalog.region, paidShips, CAMPAIGN.paidRegions);

  const rows: Row[] = toCards(catalog).flatMap((card) =>
    card.variants.nodes.flatMap((v): Row[] => {
      // Only the campaign's main parts: accessories that ship with them are
      // sold on their own pages, not tracked here.
      if (!v.campaign || !v.sku || !v.shipPromise || !CAMPAIGN.skus[v.sku]) return [];
      const status = resolveStatus(card.handle, globalSoon, statusFlags, v.availability);
      if (!isPurchasableStatus(status)) return [];
      const unit = PRODUCT_CONTENT[card.handle]?.priceUnit ?? null;
      // A part used in sets (4 motors per quad) adds one set, as its
      // product page does.
      const set = setSize(card.handle);
      return [
        {
          sku: v.sku,
          handle: card.handle,
          url: variantUrl(card.handle, v.selectedOptions),
          product: card.title,
          variant: v.title === 'Default Title' ? '' : variantDisplayName(card.handle, v.title),
          image: v.image,
          price: v.price,
          shipPromise: v.shipPromise,
          cartAddUrl: set ? withQuantity(v.cartAddUrl, set) : v.cartAddUrl,
          quantity: set ?? 1,
          campaign: v.campaign,
          stepEnds: tiersFor(CAMPAIGN, v.sku).map((tier) => tier.upTo),
          priceUnit: unit ? unit.replace(/^per\s+/i, '/ ') : null,
          render: imagesAreRenders(card.handle),
          early: v.earlyPrice != null,
          retail: v.earlyPrice?.retail ?? null,
        },
      ];
    }),
  );

  const choice = batchChoiceOn(context.env);
  // Nothing is pre-order any more (a batch has landed): the shop is an
  // ordinary shop and this page has nothing to explain. A failed catalog
  // read (no products) keeps the page.
  if (choice && catalog.products.length > 0 && !catalogHasPreorders(catalog)) throw redirect('/products', 302);
  // Buy now or pre-order: the campaign page. It reads the posts and the published
  // owners figures from where those pages read them.
  const campaign = choice
    ? await Promise.all([
        archivePosts(context.env),
        loadOwnerMap(context.env as unknown as Parameters<typeof loadOwnerMap>[0]),
        loadPriceSteps(context.env as unknown as Partial<AdminEnv>),
      ]).then(([posts, owners, priceSteps]) => {
        return {
          builds: resolveHeroBuilds(parseBuilds(buildsJson), catalog, true, priceSteps),
          posts: posts.slice(0, 3).map((post) => ({id: post.handle, handle: post.handle, title: post.title, publishedAt: post.publishedAt, excerpt: post.excerpt, tags: post.tags, image: post.image})),
          people: owners?.milestone ?? null,
          countries: owners?.countriesFloor ?? null,
          us,
          international,
        };
      })
    : null;
  return {
    campaign,
    rows,
    // The promise itself, so the page can read it as the visitor's region
    // does (in the EU: in stock, as the bar and the product page say).
    stackPromise: stackShips,
    // Batch 1 is stock on hand.
    stackStock: stockPromise(stackShips),
    // Batch 2 is confirmed: no target, no deadline.
    confirmed: Boolean(CAMPAIGN.confirmed),
    ends: shortCampaignDate(campaignDate(CAMPAIGN.endsOn)) ?? CAMPAIGN.endsOn,
    unavailable: catalog.campaign_counts === 'unavailable',
    chatfpvWidget,
    // Present only for a US buyer: the US copy on this page.
    ...(us ? {us: true as const} : {}),
    international,
    // FC and ESC batch 1 is not sold to the US: the page says which batch the US gets.
    usBatchNote: us && paidShips != null,
  };
}

export default function PreorderRoute() {
  const data = useLoaderData<typeof loader>();
  const {rows, ends, unavailable} = data;
  const us = 'us' in data && data.us === true;
  const international = data.international;
  // Batch 1 stock for a visitor whose region reads it as stock (the EU): the
  // same line as the availability bar and the product page, and "Add to
  // cart" as on the product page.
  const stackInStock = useGeoInStock(null, data.stackPromise);
  const stackLine = useGeoShipLine()(data.stackPromise)?.replace(/\.$/, '') ?? null;
  // A visitor without a known country reads the stock promise itself, which names the EU.
  const stockNow = stackInStock && stackLine
    ? stackLine
    : data.stackStock && data.stackPromise
      ? shipLabelFromPromise(data.stackPromise, 'long')!.replace(/\.$/, '')
      : null;
  const rootData = useRouteLoaderData('root') as {turnstileSiteKey?: string | null} | undefined;
  const updates = copy('preorder.updates');
  // Entries are "YYYY-MM-DD · text", newest first, never edited: a
  // correction is a new entry. The section stays hidden until the first one.
  const updateList = (Array.isArray(updates) ? updates.filter((u) => u.trim()) : []).map((raw) => {
    const m = /^(\d{4}-\d{2}-\d{2})\s*[·:]\s*(.+)$/.exec(raw.trim());
    return {raw, date: m?.[1] ?? null, text: m?.[2] ?? raw};
  });

  // FC before ESC, then by size: 20x20 FC, 20x20 ESC, 30x30 FC, 30x30 ESC.
  const stackRows = rows
    .filter((r) => r.campaign.paidStock)
    .sort((a, b) => a.variant.localeCompare(b.variant) || b.product.localeCompare(a.product));
  const targetRows = rows.filter((r) => !r.campaign.paidStock);

  if (data.campaign) {
    return (
      <>
        <CampaignPage data={data.campaign} />
        <ChatFpvWidget src={data.chatfpvWidget} />
      </>
    );
  }

  return (
    <EditorialShell slug="preorder" rail={false} reveal={false} pageClassName="preorder-page">
      <header className="po-header">
        <div>
          <Txt id="preorder.title" as="h1" className="page-title" />
          <Txt id="preorder.intro" as="p" className="po-intro" />
        </div>
        <Link to="#questions" className="po-help-link"><Txt id="preorder.how_it_works" /> <span aria-hidden="true">↓</span></Link>
      </header>
      <div className="po-order-notes">
        <span><Txt id={international ? 'preorder.terms_summary_international' : us ? 'preorder.terms_summary_us' : 'preorder.terms_summary'} /></span>
        <EarlyBirdNote show={!unavailable && rows.some((r) => r.early)} className="po-early-note" />
        {us ? (
          <InfoHint label={copyText('preorder.shipping_summary_us') ?? 'US orders'}>
            <Txt id="preorder.channel_us_text" as="p" />
          </InfoHint>
        ) : international ? (
          <InfoHint label={copyText('preorder.shipping_summary_international') ?? 'International orders'}>
            <Txt id="preorder.channel_international_text" as="p" />
          </InfoHint>
        ) : (
          <InfoHint label={copyText('preorder.shipping_summary') ?? 'EU orders'}>
            <Txt id="preorder.channel_eu_text" as="p" />
          </InfoHint>
        )}
        <Link to="/early-bird" className="po-trade-link">
          <Txt id="preorder.early_bird_discord" /> <span aria-hidden="true">→</span>
        </Link>
        <Link to="/wholesale" className="po-trade-link">
          <Txt id="preorder.channel_trade" /> <span aria-hidden="true">→</span>
        </Link>
      </div>

      {unavailable ? (
        <Txt id="preorder.strip_unavailable" as="p" className="po-empty" />
      ) : !rows.length ? (
        // Only the newsletter and a way to keep browsing.
        <section className="po-empty-state">
          <Txt id="preorder.tracker_empty" as="p" className="po-empty" />
          <div className="po-empty-actions">
            <NewsletterSignup
              variant="wide"
              titleId="preorder.empty_newsletter_title"
              turnstileSiteKey={rootData?.turnstileSiteKey ?? null}
              className="po-empty-newsletter"
            />
            <Link to="/products" className="btn-secondary po-empty-products">
              {copyText('chrome.nav_all_products') ?? 'All products'} <span aria-hidden="true">→</span>
            </Link>
          </div>
        </section>
      ) : null}

      {!unavailable && stackRows.length ? (
        <section className="po-group" id="stack">
          <h2 className="po-group-title">
            <Txt id="preorder.stack_title" />
            {stockNow ? <span className="po-group-meta">{stockNow}</span> : null}
          </h2>
          <Cards rows={stackRows} first cta={stockNow ? (copyText('product-chrome.buy_cta_add') ?? 'Add to cart') : undefined} />
        </section>
      ) : null}

      {!unavailable && targetRows.length ? (
        <section className="po-group" id="targets">
          <h2 className="po-group-title">
            <Txt id="preorder.targets_title" />
            <span className="po-group-meta">
              {data.confirmed ? null : `${preorderWords('ship_deadline', 'Deadline {date}', {date: ends})}. `}
              {shipChipText(targetRows[0].shipPromise, true)?.text}
            </span>
          </h2>
          {stockNow ? <Txt id="preorder.targets_line_stock" as="p" className="po-group-line" /> : null}
          {data.usBatchNote ? <Txt id="preorder.us_batch_note_stock" as="p" className="po-group-line" /> : null}
          <Cards rows={targetRows} />
        </section>
      ) : null}

      <section className="po-faq" id="questions">
        <Txt id="preorder.faq_title" as="h2" className="po-group-title" />
        {FAQ.map((key) => {
          const [q, a] = [`preorder.faq_q_${key}`, `preorder.faq_a_${key}`];
          return copyText(q) ? (
            <details className="po-faq-item" key={key}>
              <summary><Txt id={q} /></summary>
              <Txt id={a} as="p" />
            </details>
          ) : null;
        })}
      </section>

      <nav
        className="po-channels"
        aria-label={copyText('preorder.channels_aria') ?? 'Retailers and launch news'}
      >
        <Link to="/wholesale"><Txt id="preorder.channel_us_cta" /> <span aria-hidden="true">↗</span></Link>
        <Link to="/newsletter"><Txt id="preorder.channel_interest" /> <span aria-hidden="true">→</span></Link>
      </nav>

      {updateList.length ? (
        <section className="po-updates" id="updates">
          <Txt id="preorder.updates_title" as="h2" className="po-group-title" />
          <ol>
            {updateList.map((entry) => (
              <li key={entry.raw}>
                {entry.date ? <time dateTime={entry.date}>{entry.date}</time> : null}
                <span>{entry.text}</span>
              </li>
            ))}
          </ol>
        </section>
      ) : null}
      <ChatFpvWidget src={data.chatfpvWidget} />
    </EditorialShell>
  );
}

/** `first`: the section at the top of the page, whose first images are on
 *  screen at load and load at once, the first one with high priority. */
function Cards({rows, first = false, cta}: {rows: Row[]; first?: boolean; cta?: string}) {
  return (
    <ul className="po-cards">
      {rows.map((row, i) => (
        <Card key={row.sku} row={row} eager={first && i < 4} lead={first && i === 0} cta={cta} />
      ))}
    </ul>
  );
}

function Card({row, eager = false, lead = false, cta: ctaOverride}: {row: Row; eager?: boolean; lead?: boolean; cta?: string}) {
  const name = row.variant ? `${row.product} ${row.variant}` : row.product;
  const cta = ctaOverride ?? copyText('preorder.card_cta') ?? 'Pre-order';
  const currency = row.price.currencyCode;
  const bar = stepBarView(row.campaign, row.stepEnds);
  const funded = copyText('preorder.funded') ?? 'Pre-order target reached';
  return (
    <li className="po-card">
      <Link
        prefetch="intent"
        to={row.url}
        className={`po-card-media${row.image && row.render ? ' is-render' : ''}`}
        aria-hidden="true"
        tabIndex={-1}
      >
        {row.image && row.render ? (
          <span className="mark render-chip">{copyText('product-chrome.render_chip') ?? 'Render'}</span>
        ) : null}
        {row.image ? (
          <img
            src={shopifyImageUrl(row.image.url, 480)}
            alt=""
            loading={eager ? 'eager' : 'lazy'}
            fetchPriority={lead ? 'high' : undefined}
            width={240}
            height={240}
          />
        ) : null}
      </Link>
      <h3 className="po-card-title">
        <Link prefetch="intent" to={row.url}>
          {row.product} {row.variant ? <span>{row.variant}</span> : null}
        </Link>
      </h3>
      <p className="po-card-price">
        {formatPrice(row.price.amount, currency)}
        {row.priceUnit ? <span> {row.priceUnit}</span> : null}
        <RetailPrice retail={row.retail} />
      </p>
      {/* A confirmed batch is stated once, in the group title: no bar per card. */}
      {bar.confirmed ? null : (
        <StepBar bar={bar} fundedLabel={funded} batch={currentBatch(row.campaign) ? batchPhrase(currentBatch(row.campaign)!, preorderWords) : null} />
      )}
      <AddToCartButton
        className="po-card-cta"
        placement="catalog"
        href={row.cartAddUrl}
        product={row.handle}
        revenue={{currency, amount: (Number(row.price.amount) || 0) * row.quantity}}
        ariaLabel={`${cta}: ${name}`}
      >
        {cta}
      </AddToCartButton>
    </li>
  );
}
