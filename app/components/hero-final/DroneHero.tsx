import {Suspense, lazy, memo, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore} from 'react';
import {useRouteLoaderData} from 'react-router';
import type {loader as RootLoader} from '~/root';
import {Link} from '~/components/nav';
import {Txt} from '~/components/Txt';
import {HeroWordmark} from '~/components/HeroWordmark';
import {SceneErrorBoundary} from '~/components/SceneErrorBoundary';
import {Socials} from '~/components/Socials';
import {CommunitySection} from '~/components/Discord';
import {OpenHardwareLedger} from '~/components/MobileHome';
import {hasHardwareWebGL} from '~/components/hero/HomeFilm';
import {HERO_AIRFRAMES, buildSizeFromSearch} from '~/lib/hero-airframes';
import {formatPrice} from '~/lib/catalog';
import type {HeroBuild} from '~/lib/hero-build';
import type {DiscordCounts} from '~/lib/discord-community';
import {RAIL, STOPS, isStory, stopIndex} from './story';
import {buyCopy, copyFor, coverCopy} from './content';
import {DEFAULT_DRONE, DRONES, droneById, droneBySize, manifest} from './drones';
import {BuyRow, Kit, Picker, kitTotal, partFor} from './parts';
import {Backdrop, type BackdropHandle} from './backdrop/Backdrop';
import {ImuInset, type ImuHandle} from './overlay/ImuInset';
import {CommutationInset, type CommutationHandle} from './overlay/CommutationInset';
import {SimStop, releaseSimIfLoaded, warmSim, type SimHost} from './SimStop';
import {preloadAssembly} from '~/components/hero/preload';
import {Column} from './Column';
import type {Engine, EngineHooks} from './scene/engine';
import './final.css';

/*
 * The homepage hero, final version. One tall section holds a sticky stage;
 * one wheel gesture moves one stop. The stops (story.ts): the brand cover,
 * six stops that follow one stick command through the drone at chip level,
 * the kit, and the simulator. Overlay budget per stop: one caption (what
 * happens, the parts doing it, a buy action for that part), at the gyro and
 * the ESC one small inset, the signal rail and the kit pill. Phones, reduced
 * motion and no-GPU desktops get the same story as a still column.
 */

const Scene = lazy(() => import('./scene/Scene').then((m) => ({default: m.Scene})));
const GITHUB_ORG = 'https://github.com/OpenDrone-hw';
const PHONE_QUERY = '(max-width: 768px), (max-height: 500px) and (orientation: landscape)';
const KIT = stopIndex('kit');
const FLY = stopIndex('fly');

const subscribeMq = (q: string) => (cb: () => void) => {
  const mq = matchMedia(q);
  mq.addEventListener('change', cb);
  return () => mq.removeEventListener('change', cb);
};
const subReduced = subscribeMq('(prefers-reduced-motion: reduce)');
const subPhone = subscribeMq(PHONE_QUERY);

/**
 * One drone's hero, driven by its manifest (drones.ts). `drone` fixes the
 * drone (a drone's own page); without it the visitor picks, starting from
 * `?build=<size>` or the first drone.
 */
export function DroneHero({heroBuilds, discord, drone}: {heroBuilds: HeroBuild[]; discord: Promise<DiscordCounts | null>; drone?: string}) {
  const section = useRef<HTMLDivElement>(null);
  const backdrop = useRef<BackdropHandle>(null);
  const imu = useRef<ImuHandle>(null);
  const comm = useRef<CommutationHandle>(null);
  const engine = useRef<SimHost | null>(null);
  const filmEngine = useRef<Engine | null>(null);
  const [poster, setPoster] = useState<string | null>(null);
  const endHeading = useRef<HTMLHeadingElement>(null);
  const fixed = droneById(drone);
  const [picked, setPicked] = useState<string>((fixed ?? DEFAULT_DRONE).id);
  const [can3D, setCan3D] = useState<boolean | null>(null);
  const [forceStatic, setForceStatic] = useState(false);
  const [testHook, setTestHook] = useState(false);
  const [active, setActive] = useState(0);
  const activeRef = useRef(0);
  activeRef.current = active;
  const reduced = useSyncExternalStore(subReduced, () => matchMedia('(prefers-reduced-motion: reduce)').matches, () => false);
  const phone = useSyncExternalStore(subPhone, () => matchMedia(PHONE_QUERY).matches, () => false);
  const comingSoon = useRouteLoaderData<typeof RootLoader>('root')?.comingSoon ?? true;
  const m = manifest(fixed?.id ?? picked);
  const model = m.id;
  const size = m.size;
  const setSize = useCallback((s: string) => setPicked(droneBySize(s)?.id ?? DEFAULT_DRONE.id), []);
  const picker = !fixed;
  const kit = useMemo(() => heroBuilds.find((b) => b.size === size) ?? null, [heroBuilds, size]);
  // The kit list and the captions do not re-render on a stop change: only the
  // two captions whose state flips do (React work stays out of the move).
  const kitList = useMemo(() => <Kit build={kit} />, [kit]);
  useEffect(() => setPoster(null), [model]);
  const cover = coverCopy(model);
  const buy = buyCopy(model);

  useEffect(() => {
    const q = new URLSearchParams(location.search);
    setCan3D(q.has('forcegl') || hasHardwareWebGL());
    setForceStatic(q.has('static'));
    setTestHook(q.has('herotest'));
    const asked = buildSizeFromSearch(location.search);
    if (asked) setSize(asked);
  }, [setSize]);

  const film = can3D === true && !reduced && !phone && !forceStatic;
  // The cover opens on the dark stage and the words; the drone makes its
  // entrance once the 3D is ready. Only if that takes longer than 2.5 s does
  // the still come up instead (from dark, never a pop), and the canvas then
  // fades in over it without an entrance.
  const [posterOn, setPosterOn] = useState(false);
  const filmReady = useRef(false);
  const posterUp = useRef(false);
  useEffect(() => {
    if (!film) return;
    const t = window.setTimeout(() => {
      const sec = section.current;
      if (filmReady.current || !sec || scrollY > sec.getBoundingClientRect().top + scrollY + 10) return;
      posterUp.current = true;
      setPosterOn(true);
      filmEngine.current?.skipIntro();
    }, 2500);
    return () => clearTimeout(t);
  }, [film]);
  // The fly backdrop mounts in the first idle moment and shows only once decoded,
  // so the move into the fly stop composites a ready layer instead of rastering it.
  const [flyMount, setFlyMount] = useState(false);
  const [flySrc, setFlySrc] = useState<string | null>(null);
  useEffect(() => {
    if (!film) return;
    // WebKit has no requestIdleCallback: a timer stands in.
    const t = setTimeout(() => setFlyMount(true), typeof requestIdleCallback === 'function' ? 0 : 2000);
    const id = typeof requestIdleCallback === 'function' ? requestIdleCallback(() => setFlyMount(true), {timeout: 5000}) : 0;
    if (id) clearTimeout(t);
    return () => {
      clearTimeout(t);
      if (id) cancelIdleCallback(id);
    };
  }, [film]);
  useEffect(() => {
    if (!flyMount) return;
    // Until the simulator has rendered its own first frame, a static one made the same way.
    const src = poster ?? `/hero-final/${model}-fly.webp`;
    let live = true;
    const img = new Image();
    img.src = src;
    img.decode().then(
      () => live && setFlySrc(src),
      () => live && setFlySrc(src),
    );
    return () => {
      live = false;
    };
  }, [flyMount, poster, model]);

  // Loading schedule (docs/hero-performance.md): the drone on screen right
  // after hydration, alongside the scene's JavaScript; the other drones'
  // bytes from the first scroll (download only, nothing parsed until picked).
  useEffect(() => {
    if (!film) return;
    void preloadAssembly(model, 'high').catch(() => {});
    void import('./scene/Scene').catch(() => {});
  }, [film, model]);
  useEffect(() => {
    if (!film || fixed) return;
    const warm = () => {
      for (const d of DRONES) if (d.id !== model) void preloadAssembly(d.id, 'idle').catch(() => {});
    };
    addEventListener('scroll', warm, {once: true, passive: true});
    return () => removeEventListener('scroll', warm);
  }, [film, fixed, model]);
  useEffect(() => {
    if (!film) return;
    // Snapping holds only inside the film. From the fly stop on it lets go, so
    // the page carries on into the blocks below with normal scrolling, no snap.
    const root = document.documentElement;
    // The fly stop's offset is measured on resize only: a layout read per
    // scroll event would force a layout in every frame of a move.
    let flyTop = 0;
    let on: boolean | null = null;
    const measure = () => {
      const sec = section.current;
      if (sec) flyTop = sec.getBoundingClientRect().top + scrollY + FLY * innerHeight;
    };
    const sync = () => {
      const next = scrollY < flyTop - 8;
      if (next !== on) root.classList.toggle('hf-snap', (on = next));
    };
    const resize = () => {
      measure();
      sync();
    };
    // Focus leaving the film forward (Tab to a field below the hero): release
    // snapping and bring the field into view, or WebKit holds the page at the
    // fly stop with the focused field out of sight.
    const onFocus = (e: FocusEvent) => {
      const sec = section.current;
      const el = e.target as HTMLElement | null;
      if (!sec || !el || sec.contains(el) || !(sec.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING)) return;
      const r = el.getBoundingClientRect();
      if (r.top >= 0 && r.bottom <= innerHeight) return;
      root.classList.remove('hf-snap');
      on = false;
      el.scrollIntoView({block: 'center'});
    };
    resize();
    addEventListener('scroll', sync, {passive: true});
    addEventListener('resize', resize);
    document.addEventListener('focusin', onFocus);
    return () => {
      removeEventListener('scroll', sync);
      removeEventListener('resize', resize);
      document.removeEventListener('focusin', onFocus);
      root.classList.remove('hf-snap');
    };
  }, [film]);

  const toStop = useCallback((i: number) => {
    const sec = section.current;
    if (!sec) return;
    scrollTo({top: sec.getBoundingClientRect().top + scrollY + i * innerHeight, behavior: 'smooth'});
  }, []);
  const goToKit = (e: React.MouseEvent) => {
    if (!film) return;
    e.preventDefault();
    // The kit is inert until it is reached: focus moves to its heading on arrival.
    focusKit.current = true;
    toStop(KIT);
  };
  const focusKit = useRef(false);
  // Keyboard users keep their place: when the stop changes while focus was in
  // the film (or fell out of it because its stop went inert), focus moves to the
  // new stop's heading, and the stop is announced.
  const focusInFilm = useRef(false);
  const [announce, setAnnounce] = useState('');
  useEffect(() => {
    const sec = section.current;
    if (!sec) return;
    const onIn = () => (focusInFilm.current = true);
    const onOut = (e: FocusEvent) => {
      // Focus lost to nothing (its stop went inert) still counts as in the film;
      // focus moved somewhere outside does not.
      focusInFilm.current = !e.relatedTarget || sec.contains(e.relatedTarget as Node);
    };
    sec.addEventListener('focusin', onIn);
    sec.addEventListener('focusout', onOut);
    return () => {
      sec.removeEventListener('focusin', onIn);
      sec.removeEventListener('focusout', onOut);
    };
  }, [film]);
  useEffect(() => {
    const sec = section.current;
    if (!sec || !film) return;
    const heading =
      active === 0
        ? sec.querySelector<HTMLElement>('.film-open__mark')
        : active === KIT
          ? endHeading.current
          : active === FLY
            ? sec.querySelector<HTMLElement>('.hf-osd__title, .hf-osd__arm')
            : sec.querySelector<HTMLElement>('.hf-caption.is-on .hf-caption__title');
    const label = active === 0 ? coverCopy(model).title : (heading?.textContent?.trim() ?? '');
    setAnnounce(label);
    const ae = document.activeElement;
    const inside = ae && ae !== document.body ? sec.contains(ae) : focusInFilm.current;
    if (inside && heading && !focusKit.current) heading.focus({preventScroll: true});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);
  useEffect(() => {
    if (active !== KIT || !focusKit.current) return;
    focusKit.current = false;
    endHeading.current?.focus({preventScroll: true});
  }, [active]);

  // The simulator costs the story nothing: it loads only once the visitor reaches the kit.
  const warmed = useRef('');
  useEffect(() => {
    // From the kit only: the sim clones the film's materials as they are dressed,
    // and the kit is the first stop where the drone is solid again.
    if (active < KIT || warmed.current === model || !engine.current?.assembly) return;
    // Only once the camera is at rest and the page is idle: loading the
    // simulator never lands in the move into the kit.
    let t = 0;
    let restSince = 0;
    const go = () => {
      const e = engine.current;
      if (!e) return;
      // At rest for 300 ms first: a stop that just settled may still start moving.
      if (e.busy || !restSince) {
        restSince = e.busy ? 0 : performance.now();
        t = window.setTimeout(go, 300);
        return;
      }
      if (performance.now() - restSince < 300) {
        t = window.setTimeout(go, 100);
        return;
      }
      warmed.current = model;
      const run = () => warmSim(model, e, setPoster, () => activeRef.current >= KIT);
      if ('requestIdleCallback' in window) requestIdleCallback(run, {timeout: 3000});
      else run();
    };
    go();
    return () => clearTimeout(t);
  }, [active, model]);

  // The backdrop follows the stop; the next drawings parse in idle time.
  useEffect(() => {
    backdrop.current?.show(STOPS[active]?.backdrop, `${model}:${active}`);
  }, [active, model]);

  const hooks: EngineHooks & {onEngine: (e: Engine | null) => void} = useMemo(
    () => ({
      onStop: setActive,
      onEngine: (e) => {
        if (!e) releaseSimIfLoaded();
        engine.current = e;
        filmEngine.current = e;
        if (e && posterUp.current) e.skipIntro();
      },
      onFailed: () => setCan3D(false),
      onReady: () => {
        filmReady.current = true;
        if (posterUp.current) setTimeout(() => setPosterOn(false), 900);
        backdrop.current?.prefetch(model);
      },
      parallax: (x, y) => backdrop.current?.parallax(x, y),
      imu: (t, r, p, y, on) => {
        imu.current?.setOn(on);
        if (on) imu.current?.update(t, r, p, y);
      },
      commutation: (step, slowed, on) => {
        comm.current?.setOn(on);
        if (on) comm.current?.update(step, slowed);
      },
    }),
    [model],
  );

  const total = kitTotal(kit, comingSoon);
  const sizeLabel = HERO_AIRFRAMES.find((a) => a.key === size)?.label ?? size;
  const esc = m.boards.esc.name;

  const actions = (
    <div className="film-open__actions">
      {comingSoon ? (
        <Link prefetch="intent" to="/newsletter" className="film-btn">
          <Txt id="home.build_notify" fallback="Get launch news" />
        </Link>
      ) : null}
      <a href="#build" className={comingSoon ? 'film-link' : 'film-btn'} onClick={goToKit}>
        <Txt id="home.film_to_list" fallback="See the parts list" />
        {comingSoon ? <span aria-hidden="true"> ↓</span> : null}
      </a>
    </div>
  );

  const after = (
    <div className="film-after">
      <OpenHardwareLedger />
      <Link prefetch="intent" to="/products" className="film-btn film-after__browse">
        <Txt id="home.m_browse" fallback="Browse the full catalog" />
      </Link>
      <CommunitySection counts={discord} />
      <Socials />
    </div>
  );

  // Until the client knows (server HTML and the hydrating render) both layouts
  // are in the page and CSS shows the one this screen gets: a phone never
  // paints the film and then swaps to the column. The slots keep their
  // places, so the one that stays is never remounted.
  const pre = can3D === null;
  const column = pre || !film ? <Column model={model} kit={kit} comingSoon={comingSoon} size={size} onSize={picker ? setSize : undefined} actions={actions} pre={pre} /> : null;
  if (!pre && !film) {
    return (
      <>
        {column}
        {null}
        {after}
      </>
    );
  }

  const railOn = isStory(active);

  return (
    <>
      {column}
      <div className={`film hf-film${pre ? ' is-pre' : ''}`} ref={section} style={{height: `${STOPS.length * 100}vh`}} data-stop={STOPS[active]?.id}>
        {STOPS.map((s, i) => (
          <div key={s.id} className="hf-snap-pt" style={{top: `${i * 100}vh`}} aria-hidden="true" />
        ))}
        <a href="#build" className="film-skip" onClick={goToKit}>
          <Txt id="home.film_skip" fallback="Skip to the parts list" />
        </a>
        <div className="film-stage hf-stage">
          <Backdrop ref={backdrop} model={model} reduced={reduced} />
          {/* The sim's field at sunset behind the drone at the last stop: "Fly it" hands over in place. */}
          {flySrc ? <img className="hf-fly-bg is-poster" src={flySrc} alt="" aria-hidden="true" decoding="async" /> : null}
          {/* The cover frame as a still, only when the 3D is late (see posterOn). */}
          {posterOn ? <img className="hf-poster" src={`/hero-final/${model}-poster.webp`} alt="" aria-hidden="true" width={1512} height={945} decoding="async" /> : null}
          <div className="film-vignette" aria-hidden="true" />
          <div className={`hf-scrim${isStory(active) ? ' is-on' : ''}`} aria-hidden="true" />
          {can3D ? (
            <SceneErrorBoundary onError={() => setCan3D(false)} fallback={null}>
              <Suspense fallback={null}>
                <Scene model={model} section={section} hooks={hooks} test={testHook} />
              </Suspense>
            </SceneErrorBoundary>
          ) : null}

          {/* The cover: the words in a column on the left, the drone on the right. */}
          <div className="film-open hf-open" inert={active !== 0} data-on="">
            <div className="hf-open__col">
              <p className="hf-open__eyebrow">Open-source hardware · {size}&quot;</p>
              <h1 className="film-open__mark" aria-label="OpenDrone" tabIndex={-1}>
                <HeroWordmark progress={1} className="is-filled" />
              </h1>
              <p className="film-open__line">{cover.line}</p>
              {picker ? <Picker size={size} onSize={setSize} className="film-open__sizes" /> : null}
              {actions}
              <p className="film-open__note">{buy.partsNotRtf}</p>
              <button type="button" className="hf-cue" onClick={() => toStop(1)}>
                <span className="hf-cue__dot" aria-hidden="true" />
                Follow one stick command to the props
                <span aria-hidden="true"> ↓</span>
              </button>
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

          {/* One caption per story stop. */}
          {STOPS.map((s, i) => (
            <Caption key={s.id} model={model} stop={s} on={i === active} kit={kit} comingSoon={comingSoon} />
          ))}

          <ImuInset ref={imu} label="BMI270 gyro: one MEMS cell per axis" />
          <CommutationInset ref={comm} title={`${esc}, one channel`} mcu="AT32" driver="NSG2065" />

          <nav className={`hf-rail${railOn ? ' is-on' : ''}`} aria-label="Signal path">
            <ol>
              {RAIL.map(({i, s}) => {
                const state = i === active ? 'is-here' : i < active ? 'is-past' : '';
                return (
                  <li key={s.id} className={state}>
                    <button type="button" onClick={() => toStop(i)} aria-current={i === active ? 'step' : undefined} aria-label={s.rail} title={s.rail}>
                      <span className="hf-rail__dot" aria-hidden="true" />
                    </button>
                  </li>
                );
              })}
            </ol>
          </nav>

          <a href="#build" className="film-kit hf-kitpill" onClick={goToKit}>
            <span className="film-kit__name">
              {sizeLabel} <Txt id="home.film_kit" fallback="kit" />
            </span>
            {kit ? (
              <span className="film-kit__meta">
                {kit.parts.length} <Txt id="home.film_kit_parts" fallback="parts" />
                {total !== null && kit.parts[0] ? <> · {formatPrice(total.toFixed(2), kit.parts[0].currency)}</> : null}
              </span>
            ) : null}
            <span className="film-kit__go">
              <Txt id="home.film_to_list" fallback="See the parts list" />
              <span aria-hidden="true"> ↓</span>
            </span>
          </a>

          {/* The kit: the whole path in one box of parts. */}
          <div className="film-end hf-end" id="build" inert={active !== KIT}>
            <p className="film-caption__eyebrow">07 · Kit</p>
            <h2 className="film-end__title" ref={endHeading} tabIndex={-1}>
              Parts list for the {m.size}&quot; build
            </h2>
            {picker ? <Picker size={size} onSize={setSize} className="film-end__sizes" /> : null}
            <div className={`film-end__kit hero-buy--guide${comingSoon ? ' hf-soon' : ''}`} data-own-wheel="">
              {kitList}
            </div>
            <ul className="hf-end__notes">
              <li>{buy.motorOem}</li>
              <li>{buy.video}</li>
              <li>The radio transmitter is not sold here.</li>
            </ul>
            <button type="button" className="hf-end__fly" onClick={() => toStop(FLY)}>
              Fly it in the simulator <span aria-hidden="true">↓</span>
            </button>
          </div>

          <p className="hf-live" aria-live="polite">
            {announce}
          </p>
          <SimStop model={model} label={m.craft} active={active === FLY} reduced={reduced} onExit={() => toStop(KIT)} host={() => engine.current} />
        </div>
      </div>
      {after}
    </>
  );
}


/** One stop's caption; memoised, so a stop change re-renders only the two that flip. */
const Caption = memo(function Caption({model, stop, on, kit, comingSoon}: {model: string; stop: (typeof STOPS)[number]; on: boolean; kit: HeroBuild | null; comingSoon: boolean}) {
  const c = copyFor(model, stop.id);
  if (!c) return null;
  return (
    <section className={`hf-caption${on ? ' is-on' : ''}`} aria-hidden={!on} inert={!on} aria-label={c.headline}>
      <p className="film-caption__eyebrow">{c.eyebrow}</p>
      <h2 className="hf-caption__title" tabIndex={-1}>
        {c.headline}
      </h2>
      <p className="hf-caption__line">{c.line}</p>
      {c.chips?.length ? (
        <ul className="hf-chips">
          {c.chips.map((chip, j) => (
            <li key={chip} style={{'--i': j} as React.CSSProperties}>
              {chip}
            </li>
          ))}
        </ul>
      ) : null}
      {c.note ? <p className="film-caption__note">{c.note}</p> : null}
      <BuyRow part={partFor(kit, stop.role)} kit={kit} comingSoon={comingSoon} />
    </section>
  );
});
