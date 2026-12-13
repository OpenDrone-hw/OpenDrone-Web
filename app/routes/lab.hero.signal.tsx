import {useLoaderData} from 'react-router';
import type {Route} from './+types/lab.hero.signal';
import {batchChoiceOn} from '~/lib/shopify-storefront';
import {resolveHeroBuilds, type HeroBuild} from '~/lib/hero-build';
import {parseBuilds} from '~/lib/build-recommendations';
import buildsJson from '../../content/builds.json';
import {fetchDiscordCounts} from '~/lib/discord-community';
import {SignalHero} from '~/components/hero-lab/signal/SignalHero';
import '../styles/routes/home.css';

/*
 * Hero lab, concept "signal": from stick to thrust. A local comparison page,
 * never linked and never indexed. Same data as the homepage loader.
 */
export const meta: Route.MetaFunction = () => [
  {title: 'Hero lab: from stick to thrust | OpenDrone'},
  {name: 'robots', content: 'noindex'},
];

const BUILDS = parseBuilds(buildsJson);

export async function loader({context}: Route.LoaderArgs) {
  const home = context.catalog
    .forBuyer()
    .then((catalog) => {
      return {heroBuilds: resolveHeroBuilds(BUILDS, catalog, batchChoiceOn(context.env))};
    })
    .catch(() => ({heroBuilds: [] as HeroBuild[]}));
  const discord = fetchDiscordCounts();
  const {heroBuilds} = await home;
  return {heroBuilds, discord};
}

export default function SignalLab() {
  const {heroBuilds, discord} = useLoaderData<typeof loader>();
  return <SignalHero heroBuilds={heroBuilds} discord={discord} />;
}
