import {Suspense, lazy, useEffect, useMemo, useRef, useState, useSyncExternalStore} from 'react';
import {Await, useLocation, useNavigationType, useRouteLoaderData} from 'react-router';
import type {loader as RootLoader} from '~/root';
import {Link} from '~/components/nav';
import {Txt} from '~/components/Txt';
import {HeroWordmark} from '~/components/HeroWordmark';
import {HeroBuildGuide} from '~/components/HeroBuildGuide';
import {HeroBuildChoice} from '~/components/HeroBuildChoice';
import {HeroStackOffer} from '~/components/HeroStackOffer';
import {SceneErrorBoundary} from '~/components/SceneErrorBoundary';
import {HERO_AIRFRAMES, DEFAULT_HERO_SIZE, buildSizeFromSearch} from '~/lib/hero-airframes';
import type {HeroBuild} from '~/lib/hero-build';
import {shotScroll} from './shots';
import type {FilmPart} from './HeroFilm';
import {formatPrice} from '~/lib/catalog';
import {Socials} from '~/components/Socials';
import {isKeyboardFocus} from './refocus';
import {modelUrl, preloadAssembly, whenIdle} from './preload';
import {CommunitySection} from '~/components/Discord';
import {OpenHardwareLedger} from '~/components/MobileHome';
import type {DiscordCounts} from '~/lib/discord-community';

const GITHUB_ORG = 'https://github.com/OpenDrone-hw';

/*
 * The desktop homepage: one film per drone. A tall section scrolls a sticky
 * full-screen stage; the drone is the page. Overlay budget: the wordmark, the
 * drone picker and two actions on the first shot; one sales caption per part
 * (HeroFilm) with its own buy button; a small kit pill on every shot after the
 * first, one click from the parts list; the kit beside the rebuilt drone at the
 * end. Each drone released gets its own film from its assets: the picker lists
 * every size the shop builds.
 */

// three.js and the scene are a large chunk: only desktops with a real GPU load it.
const HeroFilm = lazy(() => import('./HeroFilm').then((m) => ({default: m.HeroFilm})));

/** Screen heights of scroll the whole film takes: about one per shot. */
const FILM_VH = 620;

let gpu: boolean | undefined;
/** The homepage has mounted before in this page's life (deep links: see below). */
let homeMountedBefore = false;
const SOFTWARE_GL = /swiftshader|llvmpipe|software|basic render/i;
export function hasHardwareWebGL() {
  if (gpu !== undefined) return gpu;
  try {
    const gl = document.createElement('canvas').getContext('webgl2', {failIfMajorPerformanceCaveat: true});
    const info = gl?.getExtension('WEBGL_debug_renderer_info');
    const name = gl && info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : '';
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
    gpu = !!gl && !SOFTWARE_GL.test(name);
  } catch {
    gpu = false;
  }
  return gpu;
}

const subscribeReduced = (cb: () => void) => {
  const mq = matchMedia('(prefers-reduced-motion: reduce)');
  mq.addEventListener('change', cb);
  return () => mq.removeEventListener('change', cb);
};

export function HomeFilm({
  heroBuilds,
  stackOffer,
  discord,
  fallback,
}: {
  heroBuilds: HeroBuild[] | Promise<HeroBuild[]>;
  stackOffer: boolean;
  discord: Promise<DiscordCounts | null>;
  /** The static homepage, for desktops without a hardware GPU. */
  fallback: React.ReactNode;
}) {
  const section = useRef<HTMLDivElement>(null);
  const navType = useNavigationType();
  const deepLinked = useRef(false);
  // ?build=3 is known on the server too: the first paint shows that drone's poster.
  const search = useLocation().search;
  const [size, setSize] = useState<string>(() => buildSizeFromSearch(search) ?? DEFAULT_HERO_SIZE);
  // null until the client has checked for a GPU: the shell renders the opening.
  const [can3D, setCan3D] = useState<boolean | null>(null);
  // The opening frame as an image (public/models/od<N>/poster.webp, made by
  // scripts/hero-assets/poster.mjs): the first screen's largest paint is a
  // picture, not a canvas; the film fades in over it once the drone is built.
  const [posterFor, setPosterFor] = useState<string | null>(size);
  const [noPoster, setNoPoster] = useState(false);
  const reduced = useSyncExternalStore(
    subscribeReduced,
    () => matchMedia('(prefers-reduced-motion: reduce)').matches,
    () => false,
  );

  useEffect(() => {
    setCan3D(hasHardwareWebGL());
    const asked = buildSizeFromSearch(location.search);
    if (asked) {
      setSize(asked);
      setPosterFor(asked);
    }
    // Rendering the poster itself, or a page opened past the first shot.
    if (new URLSearchParams(location.search).has('noposter') || scrollY > innerHeight * 0.5) setNoPoster(true);
  }, []);

  // The drone's first chunk downloads with the scene's JavaScript, not after
  // it: the bytes land in the shared cache the loader reads. The other sizes wait
  // for a sign of interest: hovering or focusing the picker fetches that size
  // at once; otherwise they follow quietly after the visitor's first scroll,
  // key or tap, once the page is idle (not on a data saver or a slow link).
  useEffect(() => {
    if (can3D !== true) return;
    let live = true;
    let cancel = () => {};
    const net = (navigator as Navigator & {connection?: {saveData?: boolean; effectiveType?: string}}).connection;
    const frugal = Boolean(net?.saveData) || /(^|-)(2g|3g)$/.test(net?.effectiveType ?? '');
    const events = ['wheel', 'keydown', 'pointerdown', 'touchstart'] as const;
    const onFirst = () => {
      for (const e of events) removeEventListener(e, onFirst);
      cancel = whenIdle(() => {
        for (const a of HERO_AIRFRAMES) if (a.key !== size) void preloadAssembly(`od${a.key}`, 'idle').catch(() => {});
      }, 8000);
    };
    // The JSON and the first chunk only: the rest would compete with the
    // scene's JavaScript for the link; the loader fetches them once it runs.
    void preloadAssembly(`od${size}`, 'high', {chunks: 1})
      .then(() => {
        if (!live || frugal) return;
        for (const e of events) addEventListener(e, onFirst, {passive: true});
      })
      .catch(() => {});
    return () => {
      live = false;
      cancel();
      for (const e of events) removeEventListener(e, onFirst);
    };
  }, [can3D, size]);
  // The kit's product thumbnails decode in idle time, not on the step to the end.
  const decodeKitImages = () =>
    whenIdle(() => {
      for (const img of Array.from(section.current?.querySelectorAll<HTMLImageElement>('.film-end img') ?? [])) {
        img.loading = 'eager';
        void img.decode().catch(() => {});
      }
    }, 4000);
  const warmSize = (key: string) => {
    if (can3D === true && key !== size) void preloadAssembly(`od${key}`, 'low').catch(() => {});
  };

  // Deep links from product pages (/#fc, /#motors, /#build) land on that shot:
  // only when the film runs, and not on Back/Forward, where the browser's own
  // scroll restoration is what the visitor expects.
  useEffect(() => {
    if (can3D !== true || reduced) return;
    const hash = location.hash.slice(1).toLowerCase();
    const sec = section.current;
    if (!hash || !sec) return;
    // A POP on the first mount is the page load itself (honour the hash, unless
    // the browser says it is a Back/Forward load); a POP later is Back/Forward
    // inside the app, where the browser's scroll restoration should win.
    const firstMount = !homeMountedBefore;
    homeMountedBefore = true;
    if (navType === 'POP' && !firstMount) return;
    const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
    if ((firstMount && nav?.type === 'back_forward') || deepLinked.current) return;
    deepLinked.current = true;
    const f = shotScroll(hash);
    if (f === null) return;
    const top = sec.getBoundingClientRect().top + scrollY;
    scrollTo({top: top + f * (sec.offsetHeight - innerHeight), behavior: 'instant' as ScrollBehavior});
  }, [can3D, reduced, navType]);

  // Global PUBLIC_COMING_SOON gate, as the kit reads it; fail closed.
  const comingSoon = useRouteLoaderData<typeof RootLoader>('root')?.comingSoon ?? true;
  // The kit's own links carry the variant the film shows (5-inch: the 30x30
  // ESC, the 2306 motor), so a callout opens the same product the kit lists.
  const [kit, setKit] = useState<HeroBuild | null>(null);
  useEffect(() => {
    let live = true;
    void Promise.resolve(heroBuilds).then((builds) => {
      if (live) setKit(builds.find((b) => b.size === size) ?? null);
    }).catch(() => {});
    return () => {
      live = false;
    };
  }, [heroBuilds, size]);
  const partLinks = useMemo(() => Object.fromEntries((kit?.parts ?? []).map((p) => [p.handle, p.url])), [kit]);
  const filmParts = useMemo(
    () =>
      Object.fromEntries(
        (kit?.parts ?? []).map((p): [string, FilmPart] => [
          p.handle,
          {sku: p.sku, quantity: p.quantity, price: p.price, currency: p.currency, available: p.available, url: p.url},
        ]),
      ),
    [kit],
  );
  // The kit pill: every part of the build at its quantity, priced only when
  // the whole kit has prices and the shop is selling.
  const kitTotal =
    kit && !comingSoon && kit.parts.length && kit.parts.every((p) => p.price !== null)
      ? kit.parts.reduce((t, p) => t + (p.price ?? 0) * p.quantity, 0)
      : null;
  const sizeLabel = HERO_AIRFRAMES.find((a) => a.key === size)?.label ?? size;

  const endHeading = useRef<HTMLHeadingElement>(null);
  // Set while the parts-list button moves focus itself, so the kit's own
  // focus handler does not turn its smooth scroll into a jump.
  const ownFocus = useRef(false);
  const toEnd = (e: React.MouseEvent | React.FocusEvent | null, smooth = true) => {
    const sec = section.current;
    if (!sec) return;
    e?.preventDefault();
    const top = sec.getBoundingClientRect().top + scrollY;
    const y = top + sec.offsetHeight - innerHeight;
    if (Math.abs(scrollY - y) < 4) return;
    scrollTo({top: y, behavior: reduced || !smooth ? ('instant' as ScrollBehavior) : 'smooth'});
  };
  // Both the skip link and the parts-list button land focus on the kit's
  // heading, so keyboard and screen reader users arrive where the eye does.
  const skipToEnd = (e: React.MouseEvent) => {
    toEnd(e, false);
    endHeading.current?.focus({preventScroll: true});
  };
  const goToList = (e: React.MouseEvent) => {
    // Focus first: a focus call after a smooth scroll can cancel it.
    ownFocus.current = true;
    endHeading.current?.focus({preventScroll: true});
    ownFocus.current = false;
    toEnd(e);
  };

  const picker = (cls: string) => (
    <div className={cls} role="group" aria-label="Airframe size">
      {HERO_AIRFRAMES.map((a) => (
        <button
          key={a.key}
          type="button"
          className={`film-size${a.key === size ? ' is-active' : ''}`}
          aria-pressed={a.key === size}
          onClick={() => {
            if (a.key === size) return;
            setPosterFor(a.key);
            setSize(a.key);
          }}
          onPointerEnter={() => warmSize(a.key)}
          onFocus={() => warmSize(a.key)}
        >
          {a.label}
        </button>
      ))}
    </div>
  );

  // The static page clears the fixed site header itself only on phones.
  // Reduced motion gets the static page too: 7.6 screens of pinned film is
  // motion it asked not to have, cut or not.
  if (can3D === false || reduced) return <div className="film-fallback">{fallback}</div>;
  return (
    <>
    <div className="film" ref={section} style={{height: `${FILM_VH}vh`}} data-open="">
      <a href="#build" className="film-skip" onClick={skipToEnd}>
        <Txt id="home.film_skip" fallback="Skip to the parts list" />
      </a>
      <div className="film-stage">
        <div className="film-traces" aria-hidden="true" />
        <div className="film-vignette" aria-hidden="true" />
        <div className="film-grain" aria-hidden="true" />

        <div
          className="film-open"
          onFocus={(e) => {
            // Shift-Tab back into the opening brings the opening back.
            if (isKeyboardFocus(e.target) && scrollY > (section.current?.offsetTop ?? 0) + 4) {
              scrollTo({top: section.current?.offsetTop ?? 0, behavior: 'instant' as ScrollBehavior});
            }
          }}
        >
          <h1 className="film-open__mark" aria-label="OpenDrone">
            <HeroWordmark progress={1} className="is-filled" />
          </h1>
          <Txt id="home.film_line" as="p" className="film-open__line" fallback="Open-source drone parts, designed in Belgium." />
          {picker('film-open__sizes')}
          <div className="film-open__actions">
            {comingSoon ? (
              // Nothing can be bought yet: the honest first action is the
              // launch list, the same place the kit's button goes.
              <Link prefetch="intent" to="/newsletter" className="film-btn">
                <Txt id="home.build_notify" fallback="Get launch news" />
              </Link>
            ) : null}
            <a href="#build" className={comingSoon ? 'film-link' : 'film-btn'} onClick={goToList}>
              <Txt id="home.film_to_list" fallback="See the parts list" />
              {comingSoon ? <span aria-hidden="true"> ↓</span> : null}
            </a>
            {comingSoon ? null : (
              <Link prefetch="intent" to="/products" className="film-link">
                <Txt id="home.m_browse" fallback="Browse the full catalog" />
                <span aria-hidden="true"> →</span>
              </Link>
            )}
          </div>
          <Txt id="home.film_parts_only" as="p" className="film-open__note" fallback="Parts, not a ready-to-fly drone." />
          <p className="film-open__proof">
            <Txt id="home.m_ledger_licence_value" />
            <span aria-hidden="true">·</span>
            <Txt id="home.m_ledger_source_format_value" />
            <span aria-hidden="true">·</span>
            <a href={GITHUB_ORG} target="_blank" rel="noopener noreferrer">
              <Txt id="home.film_source" fallback="Source on GitHub" />
              <span aria-hidden="true"> ↗</span>
            </a>
          </p>
        </div>
        {posterFor === size && !noPoster ? (
          <img
            className="film-canvas"
            src={modelUrl(`od${size}`, 'poster.webp')}
            width={1512}
            height={945}
            alt=""
            aria-hidden="true"
            fetchPriority="high"
            decoding="async"
            style={{width: '100%', height: '100%', objectFit: 'cover'}}
          />
        ) : null}
        {can3D ? (
          <SceneErrorBoundary onError={() => setCan3D(false)} fallback={null}>
            <Suspense fallback={null}>
              <HeroFilm
                key={size}
                model={`od${size}`}
                section={section}
                partLinks={partLinks}
                parts={filmParts}
                addUrl={kit?.addUrl}
                comingSoon={comingSoon}
                poster={posterFor === size && !noPoster}
                onRevealed={() => {
                  setPosterFor(null);
                  decodeKitImages();
                }}
                onFailed={() => setCan3D(false)}
              />
            </Suspense>
          </SceneErrorBoundary>
        ) : null}

        {/* The whole kit, one click away from every shot. */}
        <a href="#build" className="film-kit" onClick={goToList}>
          <span className="film-kit__name">
            {sizeLabel} <Txt id="home.film_kit" fallback="kit" />
          </span>
          {kit ? (
            <span className="film-kit__meta">
              {kit.parts.length} <Txt id="home.film_kit_parts" fallback="parts" />
              {kitTotal !== null && kit.parts[0] ? <> · {formatPrice(kitTotal.toFixed(2), kit.parts[0].currency)}</> : null}
            </span>
          ) : null}
          <span className="film-kit__go">
            <Txt id="home.film_to_list" fallback="See the parts list" />
            <span aria-hidden="true"> ↓</span>
          </span>
        </a>

        <div
          className="film-end"
          // Its own layer, rastered while still invisible: the kit's
          // thumbnails and text do not decode and paint in the frames that
          // bring the last shot in.
          style={{willChange: 'opacity, transform'}}
          id="build"
          onFocus={(e) => {
            // Keyboard focus only: not a click in the kit, not a tab refocus.
            if (!ownFocus.current && isKeyboardFocus(e.target)) toEnd(null, false);
          }}
        >
          <h2 className="film-end__title" ref={endHeading} tabIndex={-1}>
            <Txt id="home.film_end" fallback="Choose your parts." />
          </h2>
          {picker('film-end__sizes')}
          {/* hero-buy--guide carries the kit's list caps and type sizes (site-ui.css). */}
          <div className="film-end__kit hero-buy--guide">
            <Suspense fallback={null}>
              <Await resolve={heroBuilds}>
                {(builds) => {
                  const build = builds.find((b) => b.size === size);
                  if (!build)
                    return (
                      <Link to="/products" className="film-link">
                        <Txt id="home.build_browse" fallback="Browse parts" />
                      </Link>
                    );
                  return build.choice ? (
                    <HeroBuildChoice key={build.id} build={build} />
                  ) : (
                    <>
                      <HeroStackOffer key={`${build.id}-stack`} build={build} show={stackOffer} />
                      <HeroBuildGuide key={build.id} build={build} />
                    </>
                  );
                }}
              </Await>
            </Suspense>
          </div>
        </div>
      </div>
    </div>
    <div className="film-after">
      <OpenHardwareLedger />
      <Link prefetch="intent" to="/products" className="film-btn film-after__browse">
        <Txt id="home.m_browse" fallback="Browse the full catalog" />
      </Link>
      <CommunitySection counts={discord} />
      <Socials />
    </div>
    </>
  );
}
