import {useEffect, useRef, useState, type ReactNode} from 'react';
import {createPortal} from 'react-dom';
import {Link, useRouteLoaderData, useSearchParams} from 'react-router';
import type {RootLoader} from '~/root';
import {AddToCartButton} from '~/components/AddToCartButton';
import {BuyStatus} from '~/components/BuyStatus';
import {CapabilityStairs} from '~/components/CapabilityStairs';
import {ChoiceLadder} from '~/components/ChoiceLadder';
import {ExpressBuy, useExpressRefusal} from '~/components/ExpressBuy';
import {Price} from '~/components/Price';
import {ProductGallery} from '~/components/ProductGallery';
import {ReleaseRow, type ReleaseRowArticle} from '~/components/release-notes/ReleaseRow';
import {TeamStrip} from '~/components/TeamStrip';
import {Txt} from '~/components/Txt';
import {WatchCard} from '~/components/WatchCard';
import {assetUrl} from '~/lib/asset-url';
import {campaignStages, type StageState} from '~/lib/campaign-page';
import {cartAddUrl, formatPrice} from '~/lib/catalog';
import {useProductStatusResolver} from '~/lib/coming-soon';
import {copyFill, copyText} from '~/lib/copy';
import {buildModes, buildPartName, buildTotal, modeAddUrl, stackOffer, type HeroBuild, type HeroBuildPart} from '~/lib/hero-build';
import {isPurchasableStatus} from '~/lib/product-content';
import {paysEuVat} from '~/lib/visitor-country';
import campaign from '../../content/campaign.json';
import '~/styles/routes/preorder.css';

export type CampaignData = {
  /** The builds at this buyer's prices; the stack in one is empty outside the EU or once batch 1 is gone. */
  builds: HeroBuild[];
  /** The newest posts of /newsletter. */
  posts: ReleaseRowArticle[];
  /** The published owners figures (app/lib/owner-map.ts): a milestone and a floor, never a count. */
  people: number | null;
  countries: number | null;
  us: boolean;
  international: boolean;
};

const say = (key: string, fallback: string, vars: Record<string, string | number> = {}) =>
  copyFill(`preorder.${key}`, fallback, vars);
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** The post about the in-stock orders that went out late. */
const LATE_POST = '/newsletter/shipping-update-november-2026';
const STAGES = campaignStages(campaign);
const FAQ = ['drone', 'pay', 'when', 'first', 'shops', 'self', 'broken'] as const;

/** The gallery: the first four belong to what is picked in the buy box. */
const GALLERY = ['quads', 'build-3', 'stack', 'build-5', 'build', 'rig', 'rx', 'check'].map((name) => ({
  id: name,
  url: assetUrl(`/campaign/g-${name}-1200.webp`),
  width: 1200,
  height: 1200,
}));

type Option = {
  key: string;
  name: string;
  note: string;
  photo: string;
  kind: 'order' | 'preorder';
  parts: HeroBuildPart[];
  now: number;
  was: number;
  currency: string;
  lines?: Array<{sku: string; quantity: number}>;
  addUrl?: string;
  size: string;
};

/** The stacks from stock and the whole builds, as the four things to pick from. */
function useOptions(builds: HeroBuild[]): Option[] {
  const status = useProductStatusResolver();
  const root = useRouteLoaderData<RootLoader>('root');
  const buildDiscount = Boolean(root?.buildDiscount);
  const sellable = (parts: HeroBuildPart[]) => parts.every((part) => part.available && part.price !== null && isPurchasableStatus(status(part.handle)));
  // The coming-soon gate shows no price and no button, as on the home page; closed too when root data is missing.
  if (root?.comingSoon ?? true) return [];
  const whole = builds.flatMap((build): Option[] => {
    const parts = buildModes(build).preorder.parts;
    if (!parts.length || !sellable(parts)) return [];
    const total = buildTotal(parts, 1, buildDiscount);
    return [{
      key: build.id,
      name: say('pick_build', '{size}-inch build', {size: build.size}),
      note: say('pick_build_note', 'Every part'),
      photo: build.size === '3' ? 'build-3' : 'quads',
      kind: 'preorder',
      parts,
      ...total,
      currency: parts[0].currency,
      addUrl: modeAddUrl(cartAddUrl(build.addUrl, parts.map((part) => ({sku: part.sku, quantity: part.quantity}))), 'preorder'),
      size: build.size,
    }];
  });
  const stacks = builds.flatMap((build): Option[] => {
    const offer = stackOffer(build);
    return offer && sellable(offer.parts)
      ? [{
          key: `${build.id}-stack`,
          name: say('pick_stack', '{size}-inch stack', {size: offer.size}),
          note: say('pick_stack_note', 'FC and ESC'),
          photo: 'stack',
          kind: 'order',
          parts: offer.parts,
          now: offer.price,
          was: offer.price,
          currency: offer.currency,
          lines: offer.lines,
          size: offer.size,
        }]
      : [];
  });
  return [...whole, ...stacks];
}

/**
 * /preorder, built as a product page: our photos in the gallery, what you can
 * order and where the batch stands in the buy box, then the story in chapters.
 * Prices, stock and posts come from the same sources as the shop and the
 * newsletter.
 */
export function CampaignPage({data}: {data: CampaignData}) {
  const batch = say('batch_now', '{{preorder_batch}}');
  const options = useOptions(data.builds);
  const [picked, setPicked] = useState(() => options.find((o) => o.key === '5-inch')?.key ?? options[0]?.key);
  const option = options.find((o) => o.key === picked) ?? options[0];
  // A pick shows its own photo, also after the visitor stepped through the gallery (`?image`).
  const [, setSearchParams] = useSearchParams();
  const pick = (key: string) => {
    setPicked(key);
    setSearchParams((params) => {
      params.delete('image');
      return params;
    }, {replace: true, preventScrollReset: true});
  };
  const faq = FAQ.filter((key) => key !== 'first' || options.some((o) => o.kind === 'order'));
  const sentinel = useRef<HTMLDivElement>(null);
  const pinned = usePinned(sentinel);
  const box = (compact: boolean) => option ? <BuyBox options={options} option={option} onPick={pick} data={data} batch={batch} compact={compact} /> : null;

  return (
    <div className="product-page camp">
      <section className="product-hero">
        <div className="product-hero-gallery-col">
          <div className="product-hero-media">
            <ProductGallery images={GALLERY} activeImageId={option?.photo} />
          </div>
        </div>
        <div className="product-hero-copy">
          <h1 className="product-hero-name">{say('camp_name', 'OpenDrone {batch}', {batch})}</h1>
          <Txt id="preorder.why_lead" as="p" className="product-hero-sub" />
          <Progress people={data.people} countries={data.countries} />
          <div className="buy-rail">
            {box(false) ?? (
              <div className="product-buy buybox">
                <Txt id="preorder.order_none" as="p" className="buybox-note" />
                <Link to="/products" prefetch="intent" className="btn-primary">{say('order_all', 'All products')}</Link>
              </div>
            )}
            <div ref={sentinel} className="buy-rail-sentinel" aria-hidden="true" />
          </div>
          <ul className="trust-chips">
            <li><Link to="/open-source" prefetch="viewport" className="trust-chip trust-chip-link">{copyText('product-chrome.trust_chip_open_source') ?? 'Open Source'}</Link></li>
            <li><Link to="/visit" prefetch="viewport" className="trust-chip trust-chip-link">{say('chip_visit', 'Visit us in Leuven')}</Link></li>
          </ul>
          {pinned && option ? createPortal(<div className="buy-rail is-pinned">{box(true)}</div>, document.body) : null}
        </div>
      </section>

      <Chapter title="story_why_title" media={<WatchCard videoId={campaign.video.id} title={campaign.video.title} />}>
        <Txt id="preorder.story_why" as="p" className="chapter-body" />
      </Chapter>

      <Chapter title="trace_title">
        <Trace batch={capital(batch)} />
      </Chapter>

      <Chapter title="story_money_title">
        <Txt id="preorder.story_money" as="p" className="chapter-body" />
        <CapabilityStairs />
        <p className="camp-more"><Link to="/production" prefetch="intent" className="text-link">{say('next_link', 'Read more about how we make it')}</Link></p>
      </Chapter>

      <Chapter title="risk_title">
        <Txt id="preorder.risk_body" as="p" className="chapter-body" />
        <p><Link to={LATE_POST} prefetch="intent" className="text-link">{say('risk_link', 'What happened in November')}</Link></p>
      </Chapter>

      {data.posts.length ? (
        <Chapter title="updates_title" id="updates">
          <ul>{data.posts.map((post) => <ReleaseRow key={post.id} article={post} />)}</ul>
          <p className="camp-more camp-links">
            <Link to="/newsletter" prefetch="intent" className="text-link">{say('updates_all', 'All updates')}</Link>
            <a href="#newsletter-signup" className="text-link">{say('updates_mail', 'Get them by email')}</a>
          </p>
        </Chapter>
      ) : null}

      <Chapter title="team_title">
        <Txt id="preorder.team_line" as="p" className="chapter-body" />
        <TeamStrip />
      </Chapter>

      <Chapter title="faq_title" id="faq">
        <div className="camp-faq">
          {faq.map((key) => (
            <details key={key}>
              <summary><Txt id={`preorder.faq_q_${key}`} /></summary>
              {/* The parcel line is the answer the product pages give too. */}
              <Txt id={key === 'first' ? 'preorder.targets_line_stock' : `preorder.faq_a_${key}`} as="p" />
            </details>
          ))}
        </div>
      </Chapter>
    </div>
  );
}

/** True once the buy box has scrolled away above, and not while the footer shows: the product page's rule. */
function usePinned(sentinel: React.RefObject<HTMLDivElement | null>): boolean {
  const [above, setAbove] = useState(false);
  const [footer, setFooter] = useState(false);
  useEffect(() => {
    if (!sentinel.current || typeof IntersectionObserver === 'undefined') return;
    // Everything below the screen's top counts as on it, so a fast flick past the box is seen too.
    const io = new IntersectionObserver(([entry]) => setAbove(!entry.isIntersecting), {rootMargin: '0px 0px 100000px 0px'});
    io.observe(sentinel.current);
    const foot = document.querySelector('footer');
    const fo = new IntersectionObserver(([entry]) => setFooter(entry.isIntersecting));
    if (foot) fo.observe(foot);
    return () => {
      io.disconnect();
      fo.disconnect();
    };
  }, [sentinel]);
  return above && !footer;
}

/** A chapter in the product page's own markup. */
function Chapter({title, id, media, children}: {title: string; id?: string; media?: ReactNode; children: ReactNode}) {
  return (
    <section className="chapter" id={id} data-no-media={media ? undefined : ''}>
      <div className="chapter-body-col">
        <Txt id={`preorder.${title}`} as="h2" className="chapter-title" />
        {children}
      </div>
      {media ? <div className="chapter-media">{media}</div> : null}
    </section>
  );
}

/** Where the batch stands, one part of the bar per step, and who ordered so far. */
function Progress({people, countries}: {people: number | null; countries: number | null}) {
  return (
    <div className="camp-progress">
      <ol>
        {STAGES.map(({key, state}) => (
          <li key={key} data-state={state} aria-current={state === 'now' ? 'step' : undefined}>{say(`stage_${key}`, key)}</li>
        ))}
      </ol>
      {people && countries ? <p>{say('people_line', '{people}+ people in {countries}+ countries have ordered so far.', {people, countries})}</p> : null}
    </div>
  );
}

function BuyBox({options, option, onPick, data, batch, compact}: {options: Option[]; option: Option; onPick: (key: string) => void; data: CampaignData; batch: string; compact: boolean}) {
  const country = useRouteLoaderData<RootLoader>('root')?.visitorCountry ?? null;
  const refusal = useExpressRefusal();
  const taxes = data.us
    ? (copyText('product-chrome.buy_us_price_note') ?? 'Duties included')
    : data.international
      ? (copyText('product-chrome.buy_international_price_note') ?? 'No EU VAT charged. Import taxes may be due on delivery.')
      : paysEuVat(country) || !country
        ? (copyText('product-chrome.buy_vat_note') ?? 'incl. VAT')
        : null;
  const inStock = option.kind === 'order';
  return (
    <>
      <ChoiceLadder
        ariaLabel={say('pick_aria', 'What to order')}
        tabbableKey={option.key}
        onSelect={onPick}
        items={options.map((o) => ({
          key: o.key,
          name: o.name,
          note: compact ? undefined : o.note,
          selected: o.key === option.key,
          price: compact ? undefined : formatPrice(o.now.toFixed(2), o.currency),
        }))}
      />
      <div className={`product-buy buybox is-${option.kind}`}>
        <div className="product-buy-price buybox-price">
          <span className="product-buy-amount">
            <span className="product-price"><Price was={option.was} now={option.now} currency={option.currency} /></span>
            {taxes ? <Link prefetch="intent" to="/markets" className="product-buy-vat product-buy-vat-link">{taxes}</Link> : null}
          </span>
        </div>
        <BuyStatus
          kind={option.kind}
          label={inStock ? say('rail_stock', 'In stock') : say('camp_cta', 'Pre-order')}
          detail={inStock ? say('rail_stack_line', 'Ships from {{stock_from}}, {{stock_scope}} only.') : say('ship_eta', 'Ships with {batch}', {batch})}
        />
        <p className="buybox-note camp-parts">
          {option.parts.map((part) => `${part.quantity > 1 && part.role !== 'props' ? `${part.quantity}× ` : ''}${buildPartName(part.title)}`).join(', ')}
        </p>
        {refusal ? <p className="cart-alert" role="alert">{refusal}</p> : null}
        <div className="product-form">
          <div className="product-form-actions">
            {option.lines ? (
              <ExpressBuy lines={option.lines} product={`stack-${option.size}-inch`}>{copyText('product-chrome.buy_cta_buy_now') ?? 'Buy now'}</ExpressBuy>
            ) : (
              <AddToCartButton href={option.addUrl!} product={`build-${option.key}`} className="btn-primary" revenue={{amount: option.now, currency: option.currency}}>
                {say('camp_cta', 'Pre-order')}
              </AddToCartButton>
            )}
          </div>
        </div>
        <div className="buybox-meta">
          <span className="buybox-meta-links">
            {inStock ? (
              <Link prefetch="intent" to="/en/algemene-voorwaarden" className="text-link is-quiet">{copyText('product-chrome.offer_terms_buy_now') ?? 'By ordering you accept the terms'}</Link>
            ) : (
              <>
                <Link prefetch="intent" to={`/?build=${option.size}#build`} className="text-link is-quiet">{say('rail_build_link', 'Change the parts')}</Link>
                <Link prefetch="intent" to="/en/algemene-voorwaarden#art-7bis" className="text-link is-quiet">{say('pay_terms', 'Pre-order terms')}</Link>
              </>
            )}
            <Link prefetch="intent" to="/products" className="text-link is-quiet">{say('order_all', 'All products')}</Link>
          </span>
        </div>
      </div>
    </>
  );
}

const photo = (name: string, alt: string) => (
  <img
    key={name}
    src={assetUrl(`/campaign/s-${name}-480.webp`)}
    srcSet={`${assetUrl(`/campaign/s-${name}-480.webp`)} 480w, ${assetUrl(`/campaign/s-${name}-960.webp`)} 960w`}
    sizes="(min-width: 768px) 340px, 100vw"
    alt={alt}
    width={480}
    height={360}
    loading="lazy"
    decoding="async"
  />
);

/** The ESC test jig at work: silent, loops while on screen, a still for a visitor who wants less motion. */
function JigClip({alt}: {alt: string}) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const video = ref.current;
    if (!video || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const io = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) void video.play().catch(() => {});
      else video.pause();
    });
    io.observe(video);
    return () => io.disconnect();
  }, []);
  return <video ref={ref} src={assetUrl('/campaign/jig.mp4')} poster={assetUrl('/campaign/jig-720.webp')} aria-label={alt} width={720} height={540} muted loop playsInline preload="none" />;
}

/** One step on the trace: a pad, when, what and the photos of it. */
function Step({state, when, title, line, photos}: {state: StageState; when?: string; title: string; line: string; photos?: ReactNode}) {
  return (
    <li className="camp-step" data-state={state} aria-current={state === 'now' ? 'step' : undefined}>
      <div className="camp-step-text">
        <h4>{title}</h4>
        {when ? <span className="camp-when">{when}</span> : null}
        <Txt id={`preorder.${line}`} as="p" />
      </div>
      {photos ? <div className="camp-step-photos">{photos}</div> : null}
    </li>
  );
}

/** Batch 1 and the pre-order batch as one trace: solid up to where we are, dashed after it. */
function Trace({batch}: {batch: string}) {
  return (
    <div className="camp-trace">
      <h3>{say('batch1_title', 'Batch 1')}</h3>
      <ol>
        <Step state="done" when={say('month_aug', 'August')} title={say('log_rig', 'We built a test rig')} line="log_rig_line" photos={photo('rig', say('photo_rig', 'Four motors with propellers in a clear cage'))} />
        <Step
          state="done"
          when={say('month_oct', 'October')}
          title={say('log_test', 'We tested it')}
          line="log_test_line"
          photos={<><JigClip alt={say('photo_jig', 'An ESC being pressed into the test jig')} />{photo('fcs', say('photo_fcs', 'Flight controllers in two rows next to a laptop'))}</>}
        />
        <Step
          state="done"
          when={say('month_nov', 'November')}
          title={say('batch1_ship', 'In stock and shipping')}
          line="batch1_ship_line"
          photos={<>{photo('bags', say('photo_bags', 'Bags, labels and boxes on the table'))}{photo('office', say('photo_office', 'Our new office in Leuven'))}</>}
        />
      </ol>
      <h3>{batch}</h3>
      <ol>
        <Step state="done" when={say('month_sep', 'September')} title={say('log_frame', 'The first frames')} line="log_frame_line" photos={photo('frame', say('photo_frame', 'A carbon frame in a hand'))} />
        <Step state="done" when={say('month_nov', 'November')} title={say('log_factory', 'To the factories')} line="log_factory_line" photos={photo('factory', say('photo_factory', 'Stan between two assembly lines'))} />
        <Step state="done" when={say('month_dec', 'December')} title={say('log_quads', 'Built with our own parts')} line="log_quads_line" photos={photo('quads', say('photo_quads', 'A 5-inch and a 3-inch quad on the bench'))} />
        {STAGES.map(({key, state}) => (
          <Step key={key} state={state} title={say(`stage_${key}`, key)} line={`stage_${key}_line`} />
        ))}
      </ol>
    </div>
  );
}
