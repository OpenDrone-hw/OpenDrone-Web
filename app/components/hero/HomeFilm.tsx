import {Suspense, lazy, useEffect, useRef, useState, useSyncExternalStore} from 'react';
import {Await} from 'react-router';
import {Link} from '~/components/nav';
import {Txt} from '~/components/Txt';
import {HeroWordmark} from '~/components/HeroWordmark';
import {HeroBuildGuide} from '~/components/HeroBuildGuide';
import {HeroBuildChoice} from '~/components/HeroBuildChoice';
import {HeroStackOffer} from '~/components/HeroStackOffer';
import {SceneErrorBoundary} from '~/components/SceneErrorBoundary';
import {HERO_AIRFRAMES, DEFAULT_HERO_SIZE, buildSizeFromSearch} from '~/lib/hero-airframes';
import type {HeroBuild} from '~/lib/hero-build';
import {CommunitySection} from '~/components/Discord';
import {OpenHardwareLedger} from '~/components/MobileHome';
import type {DiscordCounts} from '~/lib/discord-community';

const GITHUB_ORG = 'https://github.com/OpenDrone-hw';

/*
 * The desktop homepage: one film. A tall section scrolls a sticky full-screen
 * stage; the drone is the page. Overlay budget: the opening line and two
 * actions on the first shot, one annotated caption per part (HeroFilm), and the
 * kit beside the rebuilt drone on the last shot. Nothing else sits on the film.
 */

// three.js and the scene are a large chunk: only desktops with a real GPU load it.
const HeroFilm = lazy(() => import('./HeroFilm').then((m) => ({default: m.HeroFilm})));

/** Screen heights of scroll the whole film takes: about one per shot. */
const FILM_VH = 760;

let gpu: boolean | undefined;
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
  const [size, setSize] = useState<string>(DEFAULT_HERO_SIZE);
  // null until the client has checked for a GPU: the shell renders the opening.
  const [can3D, setCan3D] = useState<boolean | null>(null);
  const reduced = useSyncExternalStore(
    subscribeReduced,
    () => matchMedia('(prefers-reduced-motion: reduce)').matches,
    () => false,
  );

  useEffect(() => {
    setCan3D(hasHardwareWebGL());
    const asked = buildSizeFromSearch(location.search);
    if (asked) setSize(asked);
  }, []);

  // Deep links from product pages (/#fc, /#motors, /#build) land on that shot.
  useEffect(() => {
    const hash = location.hash.slice(1).toLowerCase();
    if (!hash || !section.current) return;
    void import('./HeroFilm').then(({shotScroll}) => {
      const f = shotScroll(hash);
      const sec = section.current;
      if (f === null || !sec) return;
      const top = sec.getBoundingClientRect().top + scrollY;
      scrollTo({top: top + f * (sec.offsetHeight - innerHeight), behavior: 'instant' as ScrollBehavior});
    });
  }, []);

  const endHeading = useRef<HTMLParagraphElement>(null);
  const toEnd = (e: React.MouseEvent | React.FocusEvent | null, smooth = true) => {
    const sec = section.current;
    if (!sec) return;
    e?.preventDefault();
    const top = sec.getBoundingClientRect().top + scrollY;
    const y = top + sec.offsetHeight - innerHeight;
    if (Math.abs(scrollY - y) < 4) return;
    scrollTo({top: y, behavior: reduced || !smooth ? ('instant' as ScrollBehavior) : 'smooth'});
  };
  const skipToEnd = (e: React.MouseEvent) => {
    toEnd(e, false);
    endHeading.current?.focus({preventScroll: true});
  };

  // The static page clears the fixed site header itself only on phones.
  if (can3D === false) return <div className="film-fallback">{fallback}</div>;
  return (
    <>
    <div className="film" ref={section} style={{height: `${FILM_VH}vh`}} data-open="">
      <a href="#build" className="film-skip" onClick={skipToEnd}>
        <Txt id="home.film_skip" fallback="Skip to the parts list" />
      </a>
      <div className="film-stage">
        <div className="film-vignette" aria-hidden="true" />
        <div className="film-grain" aria-hidden="true" />

        <div className="film-open">
          <h1 className="film-open__mark" aria-label="OpenDrone">
            <HeroWordmark progress={1} className="is-filled" />
          </h1>
          <Txt id="home.film_line" as="p" className="film-open__line" fallback="Open-source drone parts, designed in Belgium." />
          <div className="film-open__actions">
            <a href="#build" className="film-btn" onClick={(e) => toEnd(e)}>
              <Txt id="home.film_cta" fallback="See the parts list" />
            </a>
            <Link prefetch="intent" to="/products" className="film-link">
              <Txt id="home.m_browse" fallback="Browse the full catalog" />
              <span aria-hidden="true"> →</span>
            </Link>
          </div>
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
        {can3D ? (
          <SceneErrorBoundary onError={() => setCan3D(false)} fallback={null}>
            <Suspense fallback={null}>
              <HeroFilm model={`od${size}`} section={section} reduced={reduced} onFailed={() => setCan3D(false)} />
            </Suspense>
          </SceneErrorBoundary>
        ) : null}
        {can3D ? (
          <div className="film-cue" aria-hidden="true">
            <Txt id="home.scroll_hint" fallback="scroll to explore" />
            <span className="film-cue__line" />
          </div>
        ) : null}

        <div
          className="film-end"
          id="build"
          onFocus={(e) => {
            // Keyboard focus only: a mouse click in the kit must not move the page.
            if ((e.target as HTMLElement).matches(':focus-visible')) toEnd(null, false);
          }}
        >
          <p className="film-end__title" ref={endHeading} tabIndex={-1}>
            <Txt id="home.film_end" fallback="Choose your parts." />
          </p>
          <div className="film-end__sizes" role="group" aria-label="Airframe size">
            {HERO_AIRFRAMES.map((a) => (
              <button
                key={a.key}
                type="button"
                className={`film-size${a.key === size ? ' is-active' : ''}`}
                aria-pressed={a.key === size}
                onClick={() => setSize(a.key)}
              >
                {a.label}
              </button>
            ))}
          </div>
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
      <CommunitySection counts={discord} />
    </div>
    </>
  );
}
