import {useLoaderData} from 'react-router';
import type {Route} from './+types/lab.hero.fpv';
import {byHandle, toCard} from '~/lib/catalog';
import {batchChoiceOn} from '~/lib/shopify-storefront';
import {resolveHeroBuilds, type HeroBuild} from '~/lib/hero-build';
import {parseBuilds} from '~/lib/build-recommendations';
import type {ProductCardFragment} from '~/lib/product-shapes';
import buildsJson from '../../content/builds.json';
import {stockShipsTo} from '~/lib/sales-model';
import {FpvHero} from '~/components/hero-lab/fpv/FpvHero';
import '../styles/routes/home.css';
import '~/components/hero-lab/fpv/fpv.css';

/** Hero lab: "Through the goggles". Not linked, not indexed. */
export const meta: Route.MetaFunction = () => [
  {title: 'Hero lab: through the goggles | OpenDrone'},
  {name: 'robots', content: 'noindex'},
];

const BUILDS = parseBuilds(buildsJson);

/** The home loader's catalog read (app/routes/_index.tsx), without the phone hint. */
export async function loader({context}: Route.LoaderArgs) {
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
  const {heroBuilds} = await home;
  const stackOffer = stockShipsTo(context.catalog.region);
  return {heroBuilds, stackOffer};
}

export default function HeroLabFpv() {
  const {heroBuilds, stackOffer} = useLoaderData<typeof loader>();
  return <FpvHero heroBuilds={heroBuilds} stackOffer={stackOffer} />;
}
