import {data, useLoaderData} from 'react-router';
import type {Route} from './+types/lab.hero.final_.$drone';
import {batchChoiceOn} from '~/lib/shopify-storefront';
import {resolveHeroBuilds, type HeroBuild} from '~/lib/hero-build';
import {parseBuilds} from '~/lib/build-recommendations';
import buildsJson from '../../content/builds.json';
import {fetchDiscordCounts} from '~/lib/discord-community';
import {DroneHero} from '~/components/hero-final/DroneHero';
import {droneById} from '~/components/hero-final/drones';
import '../styles/routes/home.css';

/*
 * Hero lab: one drone's hero on its own (/lab/hero/final/od5), the page a
 * drone release can use. Never linked, never indexed. Same data as the home.
 */
export const meta: Route.MetaFunction = ({params}) => [
  {title: `Hero: ${params.drone} | OpenDrone`},
  {name: 'robots', content: 'noindex'},
];

const BUILDS = parseBuilds(buildsJson);

export async function loader({context, params}: Route.LoaderArgs) {
  if (!droneById(params.drone)) throw data('No such drone', {status: 404});
  const home = context.catalog
    .forBuyer()
    .then((catalog) => ({heroBuilds: resolveHeroBuilds(BUILDS, catalog, batchChoiceOn(context.env))}))
    .catch(() => ({heroBuilds: [] as HeroBuild[]}));
  const discord = fetchDiscordCounts();
  const {heroBuilds} = await home;
  return {heroBuilds, discord, drone: params.drone};
}

export default function DroneHeroLab() {
  const {heroBuilds, discord, drone} = useLoaderData<typeof loader>();
  return <DroneHero key={drone} heroBuilds={heroBuilds} discord={discord} drone={drone} />;
}
