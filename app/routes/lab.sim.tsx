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
type Shared = {renderer: import('three').WebGLRenderer; assets: import('~/components/hero/assets').Assembly};

/* ?shared: stand in for the hero. One renderer and one loaded assembly, drawn
 * once into a small canvas on the page, then handed to the sim, the way the
 * hero will hand over its own. */
const heroes = new Map<string, Promise<Shared>>();
function fakeHero(buildId: string, host: HTMLElement): Promise<Shared> {
  let p = heroes.get(buildId);
  if (!p) {
    p = makeFakeHero(buildId, host);
    heroes.set(buildId, p);
  }
  return p;
}
async function makeFakeHero(buildId: string, host: HTMLElement): Promise<Shared> {
  const THREE = await import('three');
  const {loadAssembly} = await import('~/components/hero/assets');
  const renderer = new THREE.WebGLRenderer({antialias: true});
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.setSize(320, 200);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  host.replaceChildren(renderer.domElement);
  const assets = await loadAssembly(buildId, {signal: new AbortController().signal, renderer});
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x1a1816);
  scene.add(assets.world, new THREE.HemisphereLight(0xffffff, 0x222222, 3));
  const cam = new THREE.PerspectiveCamera(30, 1.6, 0.01, 10);
  cam.position.set(0.35, 0.3, 0.45);
  cam.lookAt(0, 0, 0);
  renderer.render(scene, cam);
  return {renderer, assets};
}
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
  const heroBox = useRef<HTMLDivElement>(null);
  const shared = useRef<Shared | null>(null);

  // Preload in idle time, the way the hero does.
  useEffect(() => {
    let live = true;
    setPreloadMs(null);
    const t0 = performance.now();
    const go = () =>
      void import('~/components/hero-final/sim').then(async (m) => {
        mod.current = m;
        const q = new URLSearchParams(location.search);
        if (q.has('manual')) {
          // Dev: the test drives preload and poster itself (long-task checks).
          const sh = q.has('shared') && heroBox.current ? await fakeHero(buildId, heroBox.current) : null;
          if (sh) shared.current = sh;
          (window as unknown as {__lab?: unknown}).__lab = {
            preload: () => m.preloadSim(buildId, sh ?? {}),
            poster: () => m.simPoster(buildId, sh ?? {}),
            programs: () => sh?.renderer.info.programs?.length ?? -1,
          };
          if (live) setPreloadMs(0);
          return;
        }
        if (q.has('shared') && heroBox.current) {
          shared.current = await fakeHero(buildId, heroBox.current);
          await m.preloadSim(buildId, shared.current);
        } else await m.preloadSim(buildId);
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
    const sim = mod.current.mountSim(host.current, {buildId, reducedMotion, onExit: () => setFlying(false), ...(shared.current ?? {})});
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
      <div ref={heroBox} style={{width: 320, height: 200}} />
      <div ref={host} style={{position: 'fixed', inset: 0, zIndex: 50, display: flying ? 'block' : 'none'}} />
    </main>
  );
}
