import {useEffect, useRef, useState} from 'react';
import {useLoaderData} from 'react-router';
import type {Route} from './+types/lab.sim';
import {byHandle, toCard} from '~/lib/catalog';
import {batchChoiceOn} from '~/lib/shopify-storefront';
import {resolveHeroBuilds, type HeroBuild} from '~/lib/hero-build';
import {parseBuilds} from '~/lib/build-recommendations';
import type {ProductCardFragment} from '~/lib/product-shapes';
import buildsJson from '../../content/builds.json';
import {stockShipsTo} from '~/lib/sales-model';

/** Sim lab: the hero's FPV simulator on its own, for testing. Not linked, not indexed. */
export const meta: Route.MetaFunction = () => [
  {title: 'Sim lab | OpenDrone'},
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

type SimModule = typeof import('~/components/hero-final/sim');
const SIZES = [
  {id: 'od5', label: '5"'},
  {id: 'od3', label: '3"'},
];

export default function SimLab() {
  const {heroBuilds} = useLoaderData<typeof loader>();
  const host = useRef<HTMLDivElement>(null);
  const [buildId, setBuildId] = useState('od5');
  const [flying, setFlying] = useState(false);
  const [preloadMs, setPreloadMs] = useState<number | null>(null);
  const mod = useRef<SimModule | null>(null);

  // Preload in idle time, the way the hero does.
  useEffect(() => {
    let live = true;
    setPreloadMs(null);
    const t0 = performance.now();
    const go = () =>
      void import('~/components/hero-final/sim').then(async (m) => {
        mod.current = m;
        await m.preloadSim(buildId);
        if (live) setPreloadMs(Math.round(performance.now() - t0));
        if (live && new URLSearchParams(location.search).has('autostart')) setFlying(true);
      });
    const ric = (window as unknown as {requestIdleCallback?: (cb: () => void) => number}).requestIdleCallback;
    if (ric) ric(go);
    else setTimeout(go, 200);
    return () => {
      live = false;
    };
  }, [buildId]);

  useEffect(() => {
    if (!flying || !host.current || !mod.current) return;
    const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const sim = mod.current.mountSim(host.current, {buildId, reducedMotion, onExit: () => setFlying(false)});
    return () => sim.dispose();
  }, [flying, buildId]);

  return (
    <main style={{minHeight: '100vh', background: '#0b0a09', color: '#f6f3ec', padding: '6rem 2rem 2rem', fontFamily: 'var(--font-mono)'}}>
      <h1 style={{fontSize: '1.2rem', letterSpacing: '0.1em', textTransform: 'uppercase'}}>Sim lab</h1>
      <p style={{opacity: 0.7, maxWidth: '40rem'}}>
        The hero&apos;s FPV simulator on its own. {heroBuilds.length} builds in the catalog. Preload: {preloadMs === null ? 'loading' : `${preloadMs} ms`}.
      </p>
      <div style={{display: 'flex', gap: '0.5rem', margin: '1rem 0'}}>
        {SIZES.map((s) => (
          <button
            key={s.id}
            type="button"
            aria-pressed={buildId === s.id}
            onClick={() => setBuildId(s.id)}
            style={{padding: '0.5rem 1rem', borderRadius: 999, border: '1px solid #555', background: buildId === s.id ? 'var(--color-gold)' : 'transparent', color: buildId === s.id ? '#0b0a09' : '#f6f3ec'}}
          >
            {s.label}
          </button>
        ))}
        <button
          type="button"
          disabled={preloadMs === null}
          onClick={() => setFlying(true)}
          style={{padding: '0.5rem 1.4rem', borderRadius: 999, border: 0, background: 'var(--color-gold)', color: '#0b0a09', fontWeight: 700}}
        >
          Fly
        </button>
      </div>
      <div ref={host} style={{position: 'fixed', inset: 0, zIndex: 50, display: flying ? 'block' : 'none'}} />
    </main>
  );
}
