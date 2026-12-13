import {useLoaderData} from 'react-router';
import type {Route} from './+types/lab.hero.bench';
import {byHandle, toCard} from '~/lib/catalog';
import type {ProductCardFragment} from '~/lib/product-shapes';
import {batchChoiceOn} from '~/lib/shopify-storefront';
import {resolveHeroBuilds, type HeroBuild} from '~/lib/hero-build';
import {parseBuilds} from '~/lib/build-recommendations';
import buildsJson from '../../content/builds.json';
import {fetchDiscordCounts} from '~/lib/discord-community';
import {BenchHero} from '~/components/hero-lab/bench/BenchHero';
import '../styles/routes/home.css';

/*
 * Hero lab: "The workbench". A noindex comparison route; the loader is the
 * home loader's catalog read (app/routes/_index.tsx), trimmed to what this
 * hero uses.
 */
export const meta: Route.MetaFunction = () => [
  {title: 'Hero lab: the workbench | OpenDrone'},
  {name: 'robots', content: 'noindex'},
];

const BUILDS = parseBuilds(buildsJson);

export async function loader({context}: Route.LoaderArgs) {
  const home: Promise<{featured: ProductCardFragment[]; heroBuilds: HeroBuild[]}> = context.catalog
    .forBuyer()
    .then((catalog) => {
      const card = (handle: string) => {
        const entry = byHandle(catalog, handle);
        return entry ? toCard(catalog, entry) : null;
      };
      return {
        featured: ['openfc-lite', 'openesc', 'openrx', 'openmotor', 'openframe']
          .map(card)
          .filter((p): p is ProductCardFragment => Boolean(p)),
        heroBuilds: resolveHeroBuilds(BUILDS, catalog, batchChoiceOn(context.env)),
      };
    })
    .catch(() => ({featured: [], heroBuilds: []}));
  const discord = fetchDiscordCounts();
  const {heroBuilds} = await home;
  return {heroBuilds, discord};
}

export default function HeroLabBench() {
  const {heroBuilds, discord} = useLoaderData<typeof loader>();
  return <BenchHero heroBuilds={heroBuilds} discord={discord} />;
}
