import {useLoaderData} from 'react-router';
import type {Route} from './+types/lab.hero.schematic';
import {byHandle, toCard} from '~/lib/catalog';
import {batchChoiceOn} from '~/lib/shopify-storefront';
import {resolveHeroBuilds, type HeroBuild} from '~/lib/hero-build';
import {parseBuilds} from '~/lib/build-recommendations';
import type {ProductCardFragment} from '~/lib/product-shapes';
import buildsJson from '../../content/builds.json';
import {fetchDiscordCounts} from '~/lib/discord-community';
import {stockShipsTo} from '~/lib/sales-model';
import {SchematicHero} from '~/components/hero-lab/schematic/SchematicHero';
import '../styles/routes/home.css';
import '~/components/hero-lab/schematic/schematic.css';

/*
 * Hero lab: "From schematic to sky". Same data as the homepage (the loader
 * is the home loader's), a different hero. Not indexed.
 */
export const meta: Route.MetaFunction = () => [
  {title: 'Hero lab: schematic | OpenDrone'},
  {name: 'robots', content: 'noindex'},
];

const BUILDS = parseBuilds(buildsJson);

export async function loader({request, context}: Route.LoaderArgs) {
  const ua = request.headers.get('user-agent') || '';
  const isMobileHint =
    request.headers.get('sec-ch-ua-mobile') === '?1' ||
    /Mobi|Android|iPhone|iPod|Windows Phone|BlackBerry/i.test(ua);
  const home: Promise<{featured: ProductCardFragment[]; heroBuilds: HeroBuild[]}> = context.catalog
    .forBuyer()
    .then((catalog) => {
      const card = (handle: string) => {
        const entry = byHandle(catalog, handle);
        return entry ? toCard(catalog, entry) : null;
      };
      const featured = ['openfc-lite', 'openesc', 'openrx', 'openmotor', 'openframe']
        .map(card)
        .filter((p): p is ProductCardFragment => Boolean(p));
      return {featured, heroBuilds: resolveHeroBuilds(BUILDS, catalog, batchChoiceOn(context.env))};
    })
    .catch(() => ({featured: [], heroBuilds: []}));
  const discord = fetchDiscordCounts();
  const {heroBuilds, featured} = await home;
  const stackOffer = stockShipsTo(context.catalog.region);
  return {isMobileHint, featured, heroBuilds, stackOffer, discord};
}

export default function HeroLabSchematic() {
  const {isMobileHint, heroBuilds, stackOffer, discord} = useLoaderData<typeof loader>();
  return <SchematicHero isMobileHint={isMobileHint} heroBuilds={heroBuilds} stackOffer={stackOffer} discord={discord} />;
}
