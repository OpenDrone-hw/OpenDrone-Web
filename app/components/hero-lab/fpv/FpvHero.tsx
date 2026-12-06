import {Suspense, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore} from 'react';
import {Await, useRouteLoaderData} from 'react-router';
import type {loader as RootLoader} from '~/root';
import {Link} from '~/components/nav';
import {Txt} from '~/components/Txt';
import {HeroWordmark} from '~/components/HeroWordmark';
import {HeroBuildGuide} from '~/components/HeroBuildGuide';
import {HeroBuildChoice} from '~/components/HeroBuildChoice';
import {HeroStackOffer} from '~/components/HeroStackOffer';
import {AddToCartButton} from '~/components/AddToCartButton';
import {Socials} from '~/components/Socials';
import {hasHardwareWebGL} from '~/components/hero/HomeFilm';
import {modelUrl, type BeatCopy} from '~/components/hero/assets';
import {HERO_AIRFRAMES, DEFAULT_HERO_SIZE} from '~/lib/hero-airframes';
import {cartAddUrl, formatPrice} from '~/lib/catalog';
import {shopifyImageUrl} from '~/lib/shopify-image';
import type {HeroBuild} from '~/lib/hero-build';
import {BENCH_BEATS, FULL_CELL_V, osdFor} from './data';
import type {Fly, Telemetry} from './fly';
import type {Bench} from './bench';

/*
 * "Through the goggles". Three phases on one full-screen stage:
 *  osd    the view from a quad sitting in a field, a Betaflight-style OSD over
 *         it, the page's actions inside the OSD; ARM is the call to action
 *  flying about nine seconds of flight (skippable), live values simulated
 *  bench  a hard cut to the real drone in the brand-cover view, parts pitched
 * The kit sits right under the stage and is one click from every phase.
 */

type Phase = 'osd' | 'flying' | 'bench';

const subscribeReduced = (cb: () => void) => {
  const mq = matchMedia('(prefers-reduced-motion: reduce)');
  mq.addEventListener('change', cb);
  return () => mq.removeEventListener('change', cb);
};

const pad2 = (n: number) => String(Math.floor(n)).padStart(2, '0');
const clock = (s: number) => `${pad2(s / 60)}:${pad2(s % 60)}`;

/** Warm the HTTP cache with a drone's model files while the flight plays, so
 *  the bench parses from cache at the cut instead of downloading. */
const prefetched = new Set<string>();
function prefetchModel(folder: string) {
  if (prefetched.has(folder)) return;
  prefetched.add(folder);
  void fetch(modelUrl(folder, 'chunks.json'))
    .then((r) => r.json() as Promise<{chunks: Array<{file: string}>}>)
    .then((m) => {
      for (const f of ['studio.json', 'explode.json', ...m.chunks.map((c) => c.file)]) {
        void fetch(modelUrl(folder, f), {priority: 'low'} as RequestInit).catch(() => {});
      }
    })
    .catch(() => prefetched.delete(folder));
}

/** The painted treeline of the static view: a seeded ragged horizon. */
const TREELINE = (() => {
  let d = 'M0 640';
  for (let x = 0; x <= 1600; x += 16) {
    const h = 14 + 10 * Math.sin(x * 0.011) + 7 * Math.sin(x * 0.047 + 1) + 4 * Math.sin(x * 0.19);
    d += ` L${x} ${(640 - h).toFixed(1)}`;
  }
  return `${d} L1600 640 Z`;
})();

/** Board renders for the parts that have one, per size: the static bench. */
const BOARD_RENDER: Record<string, Record<string, string>> = {
  '5': {fc: 'openfc-lite', esc: 'openesc-30x30', rx: 'openrx-mono'},
  '3': {fc: 'openfc-lite-mini', esc: 'openesc-20x20', rx: 'openrx-lite-ufl'},
};

export function FpvHero({heroBuilds, stackOffer}: {heroBuilds: HeroBuild[]; stackOffer: boolean}) {
  const comingSoon = useRouteLoaderData<typeof RootLoader>('root')?.comingSoon ?? true;
  const reduced = useSyncExternalStore(
    subscribeReduced,
    () => matchMedia('(prefers-reduced-motion: reduce)').matches,
    () => false,
  );
  const [size, setSize] = useState(DEFAULT_HERO_SIZE);
  const [phase, setPhase] = useState<Phase>('osd');
  const [can3D, setCan3D] = useState<boolean | null>(null);
  const [beats, setBeats] = useState<BeatCopy[]>([]);
  const [beat, setBeat] = useState<string | null>(null);
  const [benchFailed, setBenchFailed] = useState(false);
  const [armedFlash, setArmedFlash] = useState(false);
  // Each arming gets a fresh OSD: the flight writes its values straight to the DOM.
  const [run, setRun] = useState(0);

  const flyHost = useRef<HTMLDivElement>(null);
  const sizeRef = useRef(DEFAULT_HERO_SIZE);
  const benchHost = useRef<HTMLDivElement>(null);
  const fly = useRef<Fly | null>(null);
  const bench = useRef<Bench | null>(null);
  const kitRef = useRef<HTMLElement>(null);
  const kitHeading = useRef<HTMLHeadingElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const osdVals = useRef<Record<string, HTMLElement | SVGGElement | null>>({});
  const reg = (k: string) => (n: HTMLElement | SVGGElement | null) => void (osdVals.current[k] = n);

  useEffect(() => {
    // ?forcegl for headless screenshots, ?nogl to see the static version.
    const q = new URLSearchParams(location.search);
    setCan3D(q.has('nogl') ? false : q.has('forcegl') || hasHardwareWebGL());
  }, []);

  // The buddy quad in the goggles is the drone being picked.
  useEffect(() => {
    sizeRef.current = size;
    fly.current?.setModel(`od${size}`);
  }, [size]);

  const osd = osdFor(size);
  const fullV = osd.cells * FULL_CELL_V;
  const sizeLabel = HERO_AIRFRAMES.find((a) => a.key === size)?.label ?? `${size}″`;
  const build = heroBuilds.find((b) => b.size === size) ?? null;
  const kitTotal =
    build && !comingSoon && build.parts.length && build.parts.every((p) => p.price !== null)
      ? build.parts.reduce((t, p) => t + (p.price ?? 0) * p.quantity, 0)
      : null;
  const kitPrice = kitTotal !== null && build?.parts[0] ? formatPrice(kitTotal.toFixed(2), build.parts[0].currency) : null;

  /* ------------------------------------------------------- the flight */
  useEffect(() => {
    const el = flyHost.current;
    if (!can3D || !el || phase === 'bench') return;
    let live = true;
    let made: Fly | null = null;
    void import('./fly')
      .then(({createFly}) => {
        if (!live) return;
        made = createFly(el);
        fly.current = made;
        made.renderStill();
        made.setModel(`od${sizeRef.current}`);
        el.dataset.ready = '';
      })
      .catch(() => setCan3D(false));
    return () => {
      live = false;
      made?.dispose();
      fly.current = null;
      delete el.dataset.ready;
    };
    // The flight scene is the same for every size: it lives until the cut.
  }, [can3D, phase === 'bench']); // eslint-disable-line react-hooks/exhaustive-deps

  const writeTelemetry = useCallback(
    (t: Telemetry, mah: number) => {
      const v = osdVals.current;
      const set = (k: string, s: string) => {
        const n = v[k];
        if (n && n.textContent !== s) n.textContent = s;
      };
      const flying = t.t >= 1.15;
      const sag = osd.cells * (t.throttle * 0.34 + t.progress * 0.05);
      set('volt', `${(fullV - sag).toFixed(1)}V`);
      set('cell', `${((fullV - sag) / osd.cells).toFixed(2)}V`);
      set('mah', `${Math.round(mah)}MAH`);
      set('timer', clock(t.t));
      set('thr', `${Math.round(t.throttle * 100)}%`);
      set('spd', `${Math.round(flying ? t.speedKmh : 0)}`);
      set('alt', `${t.altM.toFixed(1)}M`);
      set('home', `${Math.round(t.homeM)}M`);
      // Concrete eats 2.4 GHz: link quality dips while the quad is inside.
      const inside = t.t > 4.6 && t.t < 5.6;
      set('rq', `${inside ? 71 + Math.round(8 * Math.sin(t.t * 9)) : 100}`);
      const ahi = v.ahi as SVGGElement | null;
      if (ahi) ahi.setAttribute('transform', `translate(0 ${(t.pitch * 120).toFixed(1)}) rotate(${((t.roll * 180) / Math.PI).toFixed(1)})`);
    },
    [osd.cells, fullV],
  );

  const endFlight = useCallback(() => {
    // The hard cut: the world and the OSD go in one frame.
    setPhase('bench');
    setBeat(null);
  }, []);

  const arm = () => {
    if (phase !== 'osd') return;
    prefetchModel(`od${size}`);
    if (!can3D || reduced || !fly.current) {
      endFlight();
      return;
    }
    setPhase('flying');
    setArmedFlash(true);
    window.setTimeout(() => setArmedFlash(false), 1600);
    let mah = 0;
    let last = 0;
    const amps = osd.cells >= 6 ? 110 : 55;
    fly.current.play(
      (t) => {
        const dt = t.t - last;
        last = t.t;
        mah += (1.2 + amps * t.throttle ** 1.6) * dt / 3.6;
        writeTelemetry(t, mah);
      },
      endFlight,
    );
  };

  // Escape skips the flight; A arms from the OSD.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (phase === 'flying' && e.key === 'Escape') endFlight();
      if (phase === 'bench' && (e.key === 'ArrowRight' || e.key === 'ArrowLeft') && stageInView()) {
        const order: Array<string | null> = [null, ...BENCH_BEATS];
        const i = order.indexOf(beat);
        const n = (i + (e.key === 'ArrowRight' ? 1 : order.length - 1)) % order.length;
        setBeat(order[n]);
        e.preventDefault();
      }
    };
    const stageInView = () => {
      const r = stage.current?.getBoundingClientRect();
      return Boolean(r && r.bottom > innerHeight * 0.5 && r.top < innerHeight * 0.5);
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [phase, beat, endFlight]);

  /* -------------------------------------------------------- the bench */
  // Built at ARM, hidden under the flight: the model parses while the quad
  // spools up, so the cut lands on a finished drone.
  const benchLive = phase !== 'osd';
  useEffect(() => {
    const el = benchHost.current;
    if (!benchLive || !can3D || !el) return;
    let live = true;
    let made: Bench | null = null;
    setBeats([]);
    setBenchFailed(false);
    void import('./bench')
      .then(({createBench}) => {
        if (!live) return;
        made = createBench(el, `od${size}`, {
          reduced,
          onBeats: (b) => live && setBeats(b),
          onFail: () => live && setBenchFailed(true),
        });
        bench.current = made;
      })
      .catch(() => setBenchFailed(true));
    return () => {
      live = false;
      made?.dispose();
      bench.current = null;
    };
  }, [benchLive, can3D, size, reduced]);

  useEffect(() => {
    bench.current?.focus(beat);
  }, [beat, beats]);

  // The static bench still needs the copy: read studio.json directly.
  useEffect(() => {
    if (phase !== 'bench' || can3D !== false) return;
    let live = true;
    void fetch(modelUrl(`od${size}`, 'studio.json'))
      .then((r) => r.json() as Promise<{beats: BeatCopy[]}>)
      .then((s) => live && setBeats(s.beats))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [phase, can3D, size]);

  const toKit = (e?: React.MouseEvent) => {
    e?.preventDefault();
    kitHeading.current?.focus({preventScroll: true});
    kitRef.current?.scrollIntoView({behavior: reduced ? 'auto' : 'smooth', block: 'start'});
  };
  const rearm = () => {
    setBeat(null);
    setRun((r) => r + 1);
    setPhase('osd');
  };

  const pickSize = (k: string) => {
    if (k === size) return;
    setSize(k);
    setBeat(null);
  };

  const picker = (cls: string, osdStyle: boolean) => (
    <div className={cls} role="group" aria-label="Choose the drone">
      {osdStyle ? <span className="fpv-osd__label" aria-hidden="true">BUILD</span> : null}
      {HERO_AIRFRAMES.map((a) => (
        <button
          key={a.key}
          type="button"
          className={`fpv-size${a.key === size ? ' is-active' : ''}`}
          aria-pressed={a.key === size}
          onClick={() => pickSize(a.key)}
        >
          {osdStyle ? `${a.key}″` : a.label}
        </button>
      ))}
    </div>
  );

  const beatCopy = useMemo(() => new Map(beats.map((b) => [b.id, b])), [beats]);
  const partFor = (handle?: string) => (handle ? build?.parts.find((p) => p.handle === handle) : undefined);
  const active = beat ? beatCopy.get(beat) : undefined;

  const buy = (b: BeatCopy) => {
    const part = partFor(b.handle);
    const qty = part?.quantity ?? 1;
    const total = part?.price != null ? part.price * qty : null;
    return (
      <div className="fpv-panel__buy">
        {comingSoon ? (
          <Link prefetch="intent" to="/newsletter" className="fpv-btn">
            <Txt id="home.build_notify" fallback="Get launch news" />
          </Link>
        ) : part && part.available && total !== null && build?.addUrl ? (
          <AddToCartButton
            href={cartAddUrl(build.addUrl, [{sku: part.sku, quantity: qty}])}
            product={b.handle}
            placement="home_film"
            className="fpv-btn"
            compactError
            revenue={{amount: total, currency: part.currency}}
          >
            {qty > 1 ? `Add ${qty}` : 'Add to cart'} · {formatPrice(total.toFixed(2), part.currency)}
          </AddToCartButton>
        ) : part ? (
          <span className="fpv-panel__out">
            <Txt id="home.build_unavailable" fallback="Unavailable" />
          </span>
        ) : null}
        {b.handle ? (
          <Link prefetch="intent" className="fpv-link" to={part?.url ?? `/products/${b.handle}`}>
            See the product <span aria-hidden="true">→</span>
          </Link>
        ) : null}
      </div>
    );
  };

  const flying = phase === 'flying';
  const onBench = phase === 'bench';
  const staticBench = onBench && (can3D === false || benchFailed);
  const render = active && staticBench ? BOARD_RENDER[size]?.[active.id] : undefined;
  const activeImage = active && staticBench && !render ? partFor(active.handle)?.image : null;

  return (
    <>
      <div className="fpv" data-phase={phase} data-gl={can3D ? '' : undefined} ref={stage}>
        <a href="#kit" className="fpv-skip" onClick={toKit}>
          Skip to the parts list
        </a>

        {/* ---------------------------------------------------- goggles */}
        <div className="fpv-view" hidden={onBench} aria-hidden={onBench}>
          <div className="fpv-sky" aria-hidden="true">
            <svg viewBox="0 0 1600 900" preserveAspectRatio="xMidYMax slice">
              <path d={TREELINE} fill="#120c0c" />
              <g fill="#0d0a09">
                {[612, 572, 532].map((y) => (
                  <rect key={y} x="640" y={y} width="300" height="5" />
                ))}
                <rect x="640" y="528" width="150" height="4" />
                {[644, 712, 800, 868, 934].map((x) => (
                  <rect key={x} x={x} y="530" width="4" height="110" />
                ))}
                <rect x="938" y="512" width="44" height="128" />
              </g>
              <rect x="0" y="638" width="1600" height="262" fill="#120e08" />
            </svg>
          </div>
          <div className="fpv-canvas" ref={flyHost} aria-hidden="true" />

          <div className="fpv-osd" role="group" aria-label="Goggle view" key={`${run}-${size}`}>
            {/* Centre: crosshair, horizon, the warning line, ARM. */}
            <svg className="fpv-ahi" viewBox="-200 -120 400 240" aria-hidden="true">
              <g ref={reg('ahi')}>
                <path d="M-150 0 H-70 M70 0 H150" />
                <path d="M-150 0 v6 M150 0 v6" />
              </g>
              <path className="fpv-ahi__cross" d="M-14 0 H-5 M5 0 H14 M0 -9 V-4" />
            </svg>

            <div className="fpv-osd__tl">
              <p className="fpv-osd__batt">
                <span className="fpv-osd__icon" aria-hidden="true">▮</span>
                <b ref={reg('volt')}>{fullV.toFixed(1)}V</b>
                <span className="fpv-osd__dim">{osd.cells}S</span>
              </p>
              <p>
                <span ref={reg('cell')}>{FULL_CELL_V.toFixed(2)}V</span>
                <span className="fpv-osd__dim">/CELL</span>
              </p>
              <p ref={reg('mah')}>0MAH</p>
            </div>

            <div className="fpv-osd__mark">
              <h1 aria-label="OpenDrone">
                <HeroWordmark progress={1} className="is-filled" />
              </h1>
              <p className="fpv-osd__craft">
                {sizeLabel.toUpperCase()} · OPEN-SOURCE PARTS
              </p>
            </div>

            <div className="fpv-osd__tr">
              <p>{osd.radio}</p>
              <p>
                <span className="fpv-osd__dim">RQLY </span>
                <span ref={reg('rq')}>100</span>
              </p>
              <p className="fpv-osd__fly">
                <span className="fpv-osd__dim">HOME </span>
                <span ref={reg('home')}>0M</span>
              </p>
            </div>

            <ul className="fpv-osd__specs" aria-label={`${sizeLabel} build`}>
              {osd.specs.map(([k, v]) => (
                <li key={k}>
                  <span className="fpv-osd__dim">{k}</span> {v}
                </li>
              ))}
            </ul>

            <div className="fpv-osd__flight" aria-hidden={!flying}>
              <p>
                <span ref={reg('spd')}>0</span>
                <span className="fpv-osd__dim">KM/H</span>
              </p>
              <p>
                <span className="fpv-osd__dim">ALT </span>
                <span ref={reg('alt')}>0.0M</span>
              </p>
            </div>

            <div className="fpv-osd__warn" aria-live="polite">
              {flying ? (
                <p className={`fpv-osd__state${armedFlash ? ' is-armed' : ''}`}>{armedFlash ? 'ARMED' : ' '}</p>
              ) : (
                <>
                  <p className="fpv-osd__state">DISARMED</p>
                  <div className="fpv-osd__ctas">
                    <button
                      type="button"
                      className="fpv-cta fpv-cta--arm"
                      onClick={arm}
                      onPointerEnter={() => prefetchModel(`od${size}`)}
                      onFocus={() => prefetchModel(`od${size}`)}
                      aria-describedby="fpv-arm-hint"
                    >
                      ARM
                    </button>
                    <a href="#kit" className="fpv-cta" onClick={toKit}>
                      {size}″ PARTS LIST{kitPrice ? ` · ${kitPrice}` : ''} <span aria-hidden="true">▾</span>
                    </a>
                  </div>
                  <p className="fpv-osd__hint" id="fpv-arm-hint">
                    {can3D && !reduced ? '6 s flight, then the drone · Esc skips' : 'Opens the bench view'}
                  </p>
                </>
              )}
            </div>

            <div className="fpv-osd__bl">
              <p className="fpv-osd__timer">
                <span className="fpv-osd__dim">ON </span>
                <span ref={reg('timer')}>00:00</span>
                <span className="fpv-osd__dim"> THR </span>
                <span ref={reg('thr')}>0%</span>
              </p>
              <p>
                <span className="fpv-osd__mode">ACRO</span>
                <span className="fpv-osd__dim"> BTFL</span>
              </p>
              {flying ? null : picker('fpv-osd__picker', true)}
            </div>

            <div className="fpv-osd__br">
              {flying ? (
                <button type="button" className="fpv-osd__btn" onClick={endFlight}>
                  SKIP <span aria-hidden="true">▸</span>
                </button>
              ) : (
                <>
                  {comingSoon ? (
                    <Link prefetch="intent" to="/newsletter" className="fpv-osd__btn">
                      GET LAUNCH NEWS <span aria-hidden="true">▸</span>
                    </Link>
                  ) : null}
                  <p className="fpv-osd__dim">PARTS, NOT A READY-TO-FLY DRONE</p>
                </>
              )}
            </div>

            <p className="fpv-osd__legend">
              SIMULATED OSD · SPECS ARE THE BUILD&apos;S · <b>LIVE VALUES AND THE FLIGHT ARE A DEMO</b>
            </p>
          </div>
        </div>

        {/* ------------------------------------------------------ bench */}
        {flying || onBench ? (
          <div className={`fpv-bench${beat ? ' has-part' : ''}${staticBench ? ' is-static' : ''}`} hidden={flying}>
            <div className="fpv-bench__traces" aria-hidden="true" />
            {can3D && !benchFailed ? <div className="fpv-bench__canvas" ref={benchHost} aria-hidden="true" /> : null}

            <div className="fpv-bench__mark" aria-hidden={Boolean(beat)}>
              <h2 aria-label={`OpenDrone ${sizeLabel}`}>
                <HeroWordmark progress={1} className="is-filled" />
              </h2>
              <p>
                {sizeLabel}. Open-source flight controller, ESC, receiver and frame.
              </p>
            </div>

            {active ? (
              <section className="fpv-panel" key={active.id} aria-label={active.title}>
                <button type="button" className="fpv-panel__back" onClick={() => setBeat(null)}>
                  <span aria-hidden="true">←</span> Whole drone
                </button>
                {render ? (
                  <img className="fpv-panel__img" src={`/boards/${render}/front-w800.webp`} alt={`${active.title} board render`} />
                ) : activeImage ? (
                  <img className="fpv-panel__img" src={shopifyImageUrl(activeImage, 640)} alt={active.title} />
                ) : null}
                <p className="fpv-panel__eyebrow">{active.title}</p>
                <h3 className="fpv-panel__title">{active.headline || active.title}</h3>
                {active.pitch || active.caption ? <p className="fpv-panel__pitch">{active.pitch || active.caption}</p> : null}
                {active.features?.length ? (
                  <ul className="fpv-panel__features">
                    {active.features.slice(0, 3).map((f) => (
                      <li key={f.title}>
                        <strong>{f.title}</strong>
                        <span>{f.detail}</span>
                      </li>
                    ))}
                  </ul>
                ) : null}
                <p className="fpv-panel__note">{active.note}</p>
                {buy(active)}
              </section>
            ) : null}

            <nav className="fpv-rail" aria-label="Parts of the drone">
              <div className="fpv-rail__parts">
                {BENCH_BEATS.map((id) => {
                  const b = beatCopy.get(id);
                  return (
                    <button
                      key={id}
                      type="button"
                      className={`fpv-rail__part${beat === id ? ' is-active' : ''}`}
                      aria-pressed={beat === id}
                      disabled={!b}
                      onClick={() => setBeat(beat === id ? null : id)}
                    >
                      <span className="fpv-rail__name">{b?.title ?? id.toUpperCase()}</span>
                      <span className="fpv-rail__note">{b ? b.note.split(' · ').slice(0, 2).join(' · ') : ' '}</span>
                    </button>
                  );
                })}
              </div>
              <div className="fpv-rail__buy">
                <a href="#kit" className="fpv-btn" onClick={toKit}>
                  {sizeLabel} kit
                  {build ? <span className="fpv-btn__meta"> · {build.parts.length} parts{kitPrice ? ` · ${kitPrice}` : ''}</span> : null}
                  <span aria-hidden="true"> ↓</span>
                </a>
                <p className="fpv-rail__only">Parts, not a ready-to-fly drone.</p>
              </div>
              <div className="fpv-rail__meta">
                {picker('fpv-rail__sizes', false)}
                <button type="button" className="fpv-link" onClick={rearm}>
                  <span aria-hidden="true">↺</span> Back to the goggles
                </button>
              </div>
            </nav>
          </div>
        ) : null}
      </div>

      {/* ---------------------------------------------------------- the kit */}
      <section className="fpv-kit" id="kit" ref={kitRef} aria-labelledby="fpv-kit-title">
        <div className="fpv-kit__head">
          <h2 id="fpv-kit-title" ref={kitHeading} tabIndex={-1}>
            <Txt id="home.film_end" fallback="Choose your parts." />
          </h2>
          {picker('fpv-kit__sizes', false)}
          <p className="fpv-kit__only">
            <Txt id="home.film_parts_only" fallback="Parts, not a ready-to-fly drone." />
          </p>
        </div>
        <div className="fpv-kit__list hero-buy--guide">
          <Suspense fallback={null}>
            <Await resolve={heroBuilds}>
              {(builds) => {
                const b = builds.find((x) => x.size === size);
                if (!b)
                  return (
                    <Link to="/products" className="fpv-link">
                      <Txt id="home.build_browse" fallback="Browse parts" />
                    </Link>
                  );
                return b.choice ? (
                  <HeroBuildChoice key={b.id} build={b} />
                ) : (
                  <>
                    <HeroStackOffer key={`${b.id}-stack`} build={b} show={stackOffer} />
                    <HeroBuildGuide key={b.id} build={b} />
                  </>
                );
              }}
            </Await>
          </Suspense>
        </div>
      </section>
      <Socials />
    </>
  );
}
