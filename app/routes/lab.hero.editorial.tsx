import {lazy, Suspense} from 'react';
import {useLoaderData, useSearchParams} from 'react-router';
import type {Route} from './+types/lab.hero.editorial';
import {batchChoiceOn} from '~/lib/shopify-storefront';
import {resolveHeroBuilds, type HeroBuild} from '~/lib/hero-build';
import {parseBuilds} from '~/lib/build-recommendations';
import buildsJson from '../../content/builds.json';
import {stockShipsTo} from '~/lib/sales-model';
import {buildSheets} from '~/components/hero-lab/editorial/sheet.server';
import {SpecSheet} from '~/components/hero-lab/editorial/SpecSheet';
import '../components/hero-lab/editorial/editorial.css';

/*
 * Hero lab, concept "The spec sheet" (app/components/hero-lab/editorial/CONCEPT.md).
 * Same data as the homepage loader: the catalog read gives the kit per drone.
 */

export const meta: Route.MetaFunction = () => [
  {title: 'Hero lab: the spec sheet | OpenDrone'},
  {name: 'robots', content: 'noindex'},
];

const BUILDS = parseBuilds(buildsJson);

export async function loader({context}: Route.LoaderArgs) {
  const heroBuilds: HeroBuild[] = await context.catalog
    .forBuyer()
    .then((catalog) => resolveHeroBuilds(BUILDS, catalog, batchChoiceOn(context.env)))
    .catch(() => []);
  return {
    heroBuilds,
    sheets: buildSheets(heroBuilds),
    stackOffer: stockShipsTo(context.catalog.region),
  };
}

const StillStage = import.meta.env.DEV ? lazy(() => import('~/components/hero-lab/editorial/StillStage').then((m) => ({default: m.StillStage}))) : null;

export default function LabHeroEditorial() {
  const {heroBuilds, sheets, stackOffer} = useLoaderData<typeof loader>();
  const [params] = useSearchParams();
  const still = params.get('still');
  if (still && StillStage)
    return (
      <Suspense fallback={null}>
        <StillStage spec={still} />
      </Suspense>
    );
  return <SpecSheet sheets={sheets} heroBuilds={heroBuilds} stackOffer={stackOffer} />;
}
