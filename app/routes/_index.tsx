import {useLoaderData} from 'react-router';
import type {Route} from './+types/_index';
import {useEffect, useState} from 'react';
import type {ProductCardFragment} from '~/lib/product-shapes';
import {byHandle, toCard} from '~/lib/catalog';
import {buildSeoMeta, SITE_ORIGIN} from '~/lib/seo';
import {batchChoiceOn} from '~/lib/shopify-storefront';
import {resolveHeroBuilds, type HeroBuild} from '~/lib/hero-build';
import {parseBuilds} from '~/lib/build-recommendations';
import buildsJson from '../../content/builds.json';
import {MobileHome} from '~/components/MobileHome';
import {HomeFilm} from '~/components/hero/HomeFilm';
import {copyText} from '~/lib/copy';
import {fetchDiscordCounts} from '~/lib/discord-community';
import {stockShipsTo} from '~/lib/sales-model';
import '../styles/routes/home.css';

/**
 * The homepage's words live in `content/copy/home.json`, shared with
 * `MobileHome` (its keys are prefixed `m_`; the Shop label is one key used by
 * both layouts so it is edited once). Everything else here is machinery -
 * scroll progress, reveal windows, splash phases, the `--hero-p` custom
 * property - and none of it is copy. Product titles, prices and the load
 * manifest's piece labels are runtime data, not editable strings.
 */
export const meta: Route.MetaFunction = ({location}) =>
  buildSeoMeta({
    // buildSeoMeta appends "| OpenDrone"; don't repeat the brand here.
    title: copyText('home.meta_title') ?? 'Open Source Drone Parts',
    description: copyText('home.meta_description') ?? '',
    url: `${SITE_ORIGIN}${location.pathname}`,
  });

type HomeProduct = ProductCardFragment;
type HomeFeaturedResult = {
  frame: HomeProduct | null;
  motor: HomeProduct | null;
  rx: HomeProduct | null;
  fc: HomeProduct | null;
  esc: HomeProduct | null;
};

const BUILDS = parseBuilds(buildsJson);

/**
 * Phone layout: a narrow window, or a short landscape one (a phone on its
 * side is 844px wide but only 390px tall, too short for the pinned hero).
 */
const MOBILE_HOME_QUERY =
  '(max-width: 768px), (max-height: 500px) and (orientation: landscape)';

export async function loader({request, context}: Route.LoaderArgs) {
  // UA hint picks the SSR layout so a phone gets the static MobileHome on
  // first paint instead of rendering the desktop 3D tree (and its
  // scroll-lock) for a frame before matchMedia corrects it client-side.
  const ua = request.headers.get('user-agent') || '';
  const isMobileHint =
    request.headers.get('sec-ch-ua-mobile') === '?1' ||
    /Mobi|Android|iPhone|iPod|Windows Phone|BlackBerry/i.test(ua);

  // Flagship line for the mobile showcase and the hero build card, from one
  // catalog read (awaited below). Catch resolves to [] so a catalog hiccup
  // just drops the cards instead of blanking the page.
  const home: Promise<{
    featured: HomeProduct[];
    heroBuilds: HeroBuild[];
  }> = context.catalog
    .forBuyer()
    .then((catalog) => {
      const card = (handle: string): HomeProduct | null => {
        const entry = byHandle(catalog, handle);
        return entry ? toCard(catalog, entry) : null;
      };
      const d: HomeFeaturedResult = {
        frame: card('openframe'),
        motor: card('openmotor'),
        rx: card('openrx'),
        fc: card('openfc-lite'),
        esc: card('openesc'),
      };
      const keep = (p: HomeProduct | null): p is HomeProduct => Boolean(p);
      return {
        // Mobile flagship line: the core parts (FC, ESC, RX, motors, frame). The
        // OpenStack is intentionally NOT here - it's just the FC + ESC bundled,
        // surfaced as a note on the showcase, not as a separate flagship slot.
        featured: [d.fc, d.esc, d.rx, d.motor, d.frame].filter(keep),
        heroBuilds: resolveHeroBuilds(BUILDS, catalog, batchChoiceOn(context.env)),
      };
    })
    .catch(() => ({featured: [], heroBuilds: []}));

  // Resolved in the shell for every visitor, not just a phone UA. On a phone
  // the build card and the featured cards sit on the first screens, and a
  // streamed chunk shifted the ledger below them (CLS 0.22). The UA is only a
  // hint: a narrow window whose UA does not say "mobile" (iPadOS Safari sends a
  // Mac UA, a narrowed desktop window, "request desktop site") gets the
  // desktop SSR tree, matchMedia swaps to MobileHome on the client, and a
  // still-pending promise then streamed in and shifted the ledger (CLS 0.28).
  // The catalog read is memoised per isolate for a minute (catalog-memo.ts), so
  // awaiting it usually costs little TTFB; a cold isolate pays one read.
  // Live Discord size for the community section: started first so it runs in
  // parallel, streamed and never awaited, cached an hour, null (numbers
  // hidden) when Discord does not answer.
  const discord = fetchDiscordCounts();
  const {heroBuilds, featured} = await home;

  // The stack card is for buyers in the stock region only (`paidRegions`).
  const stackOffer = stockShipsTo(context.catalog.region);

  return {isMobileHint, featured, heroBuilds, stackOffer, discord};
}

/**
 * Route entry. Picks the static phone layout or the WebGL desktop hero.
 * `isMobileHint` seeds the choice at SSR (UA-based); matchMedia then owns
 * it on the client so a resize across the 768px line swaps layouts. The
 * two trees are separate components so the desktop scroll/RAF/scroll-lock
 * hooks never mount on a phone.
 */
export default function Homepage() {
  const {isMobileHint, featured, heroBuilds, stackOffer, discord} =
    useLoaderData<typeof loader>();
  const [isMobile, setIsMobile] = useState(isMobileHint);
  useEffect(() => {
    const mq = window.matchMedia(MOBILE_HOME_QUERY);
    const update = () => setIsMobile(mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, []);

  if (isMobile)
    return (
      <MobileHome featured={featured} heroBuilds={heroBuilds} stackOffer={stackOffer} discord={discord} />
    );
  return (
    <HomeFilm
      heroBuilds={heroBuilds}
      stackOffer={stackOffer}
      discord={discord}
      fallback={<MobileHome featured={featured} heroBuilds={heroBuilds} stackOffer={stackOffer} discord={discord} />}
    />
  );
}
