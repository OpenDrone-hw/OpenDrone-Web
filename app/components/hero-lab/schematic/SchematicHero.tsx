import {Suspense, useEffect, useRef, useState, useSyncExternalStore} from 'react';
import {Await, useRouteLoaderData} from 'react-router';
import type {loader as RootLoader} from '~/root';
import {Link} from '~/components/nav';
import {HeroWordmark} from '~/components/HeroWordmark';
import {HeroBuildGuide} from '~/components/HeroBuildGuide';
import {HeroBuildChoice} from '~/components/HeroBuildChoice';
import {HeroStackOffer} from '~/components/HeroStackOffer';
import {AddToCartButton} from '~/components/AddToCartButton';
import {Socials} from '~/components/Socials';
import {CommunitySection} from '~/components/Discord';
import {OpenHardwareLedger} from '~/components/MobileHome';
import {hasHardwareWebGL} from '~/components/hero/HomeFilm';
import {modelUrl, type BeatCopy} from '~/components/hero/assets';
import {HERO_AIRFRAMES, DEFAULT_HERO_SIZE, buildSizeFromSearch} from '~/lib/hero-airframes';
import type {HeroBuild, HeroBuildPart} from '~/lib/hero-build';
import {cartAddUrl, formatPrice} from '~/lib/catalog';
import {PRODUCT_CONTENT} from '~/lib/product-content';
import type {DiscordCounts} from '~/lib/discord-community';
import {
  COPPER,
  COPPER_LABEL,
  boardFacts,
  faceUrl,
  filmDrone,
  loadDesign,
  refCentre,
  sheetUrl,
  type BoardDesign,
  type FilmBoard,
} from './data';
import {drawPlacements, loadSheet, outlineSheet, svgViewBox, type LineSheet, type Placement} from './lines';
import {CH, CHAPTERS, LAST, STEP_MS, ease, smoother, span} from './timeline';
import type {Stage} from './stage';

const GITHUB_ORG = 'https://github.com/OpenDrone-hw';

/*
 * "From schematic to sky". The hero starts as the real KiCad schematic of the
 * drone's flight controller, drawing itself in gold; it pulls back into every
 * sheet, folds into the board outline, rises as the six real copper layers,
 * fuses into the 3D board, visits the ESC and the receiver the same way and
 * pulls back as the drone assembles into the brand cover. One wheel gesture,
 * key or rail click is one chapter, played in time: no wheel can rush it.
 *
 * Phones, reduced motion and desktops without a GPU get the static page: the
 * drawing once, then one card per board, then the kit.
 */

const subscribeReduced = (cb: () => void) => {
  const mq = matchMedia('(prefers-reduced-motion: reduce)');
  mq.addEventListener('change', cb);
  return () => mq.removeEventListener('change', cb);
};
const MOBILE_QUERY = '(max-width: 820px), (max-height: 560px)';

type Props = {
  isMobileHint: boolean;
  heroBuilds: HeroBuild[] | Promise<HeroBuild[]>;
  stackOffer: boolean;
  discord: Promise<DiscordCounts | null>;
};

/** The shared page state both layouts read: size, kit, beats, designs. */
function useDroneData(heroBuilds: Props['heroBuilds']) {
  const [size, setSize] = useState<string>(DEFAULT_HERO_SIZE);
  useEffect(() => {
    const asked = buildSizeFromSearch(location.search);
    if (asked) setSize(asked);
  }, []);
  const drone = filmDrone(size);
  const [kit, setKit] = useState<HeroBuild | null>(null);
  useEffect(() => {
    let live = true;
    void Promise.resolve(heroBuilds)
      .then((builds) => live && setKit(builds.find((b) => b.size === size) ?? null))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [heroBuilds, size]);
  const [beats, setBeats] = useState<BeatCopy[]>([]);
  useEffect(() => {
    let live = true;
    fetch(modelUrl(drone.model, 'studio.json'))
      .then((r) => (r.ok ? (r.json() as Promise<{beats?: BeatCopy[]}>) : null))
      .then((j) => live && setBeats(j?.beats ?? []))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [drone.model]);
  const [designs, setDesigns] = useState<Array<BoardDesign | null>>([null, null, null]);
  useEffect(() => {
    let live = true;
    setDesigns(drone.boards.map(() => null));
    drone.boards.forEach((b, i) => {
      void loadDesign(b)
        .then((d) => live && setDesigns((cur) => cur.map((x, j) => (j === i ? d : x))))
        .catch(() => {});
    });
    return () => {
      live = false;
    };
  }, [drone]);
  return {size, setSize, drone, kit, beats, designs};
}

export function SchematicHero({isMobileHint, heroBuilds, stackOffer, discord}: Props) {
  const data = useDroneData(heroBuilds);
  const comingSoon = useRouteLoaderData<typeof RootLoader>('root')?.comingSoon ?? true;
  const reduced = useSyncExternalStore(
    subscribeReduced,
    () => matchMedia('(prefers-reduced-motion: reduce)').matches,
    () => false,
  );
  // null until the client has looked: the shell renders the film's opening.
  const [mode, setMode] = useState<'film' | 'static' | null>(isMobileHint ? 'static' : null);
  useEffect(() => {
    const mq = matchMedia(MOBILE_QUERY);
    const decide = () => {
      const force = new URLSearchParams(location.search).has('forcegl');
      const gpu = force || hasHardwareWebGL();
      setMode(mq.matches || reduced || !gpu ? 'static' : 'film');
    };
    decide();
    mq.addEventListener('change', decide);
    return () => mq.removeEventListener('change', decide);
  }, [reduced]);

  const kitSection = <KitSection data={data} heroBuilds={heroBuilds} stackOffer={stackOffer} />;
  const after = (
    <div className="sx-after">
      <OpenHardwareLedger />
      <Link prefetch="intent" to="/products" className="film-btn sx-after__browse">
        Browse the full catalog
      </Link>
      <CommunitySection counts={discord} />
      <Socials />
    </div>
  );
  if (mode === 'static')
    return (
      <div className="sx sx--static">
        <StaticHero data={data} comingSoon={comingSoon} reduced={reduced} />
        {kitSection}
        {after}
      </div>
    );
  return (
    <div className="sx sx--film">
      <Film data={data} comingSoon={comingSoon} live={mode === 'film'} onFail={() => setMode('static')} />
      {kitSection}
      {after}
    </div>
  );
}

type Data = ReturnType<typeof useDroneData>;

/* ------------------------------------------------------------------ pieces */

function Picker({data, className}: {data: Data; className: string}) {
  return (
    <div className={className} role="group" aria-label="Airframe size">
      {HERO_AIRFRAMES.map((a) => (
        <button
          key={a.key}
          type="button"
          className={`sx-size${a.key === data.size ? ' is-active' : ''}`}
          aria-pressed={a.key === data.size}
          onClick={() => data.setSize(a.key)}
        >
          {a.label}
        </button>
      ))}
    </div>
  );
}

const toKit = (e?: React.MouseEvent) => {
  const el = document.getElementById('kit');
  if (!el) return;
  e?.preventDefault();
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  el.scrollIntoView({behavior: reduce ? 'instant' : 'smooth', block: 'start'});
  el.querySelector<HTMLElement>('h2')?.focus({preventScroll: true});
};

function KitActions({comingSoon, primary = true}: {comingSoon: boolean; primary?: boolean}) {
  return (
    <div className="sx-actions">
      <a href="#kit" className={primary ? 'film-btn' : 'film-link'} onClick={toKit}>
        See the parts list<span aria-hidden="true"> ↓</span>
      </a>
      {comingSoon ? (
        <Link prefetch="intent" to="/newsletter" className={primary ? 'sx-btn-ghost' : 'film-link'}>
          Get launch news
        </Link>
      ) : null}
    </div>
  );
}

/** One board's buy row: Add with price, or the launch list while coming soon. */
function BuyRow({part, board, comingSoon, addUrl}: {part?: HeroBuildPart; board: FilmBoard; comingSoon: boolean; addUrl?: string}) {
  const facts = boardFacts(board);
  const qty = part?.quantity ?? 1;
  const total = part?.price != null ? part.price * qty : null;
  return (
    <div className="sx-buy">
      {comingSoon ? (
        <Link prefetch="intent" to="/newsletter" className="sx-buy__add">
          Get launch news
        </Link>
      ) : part && part.available && total !== null && addUrl ? (
        <AddToCartButton
          href={cartAddUrl(addUrl, [{sku: part.sku, quantity: qty}])}
          product={board.handle}
          placement="home_film"
          className="sx-buy__add"
          compactError
          revenue={{amount: total, currency: part.currency}}
        >
          Add
          <span className="sx-buy__price">{formatPrice(total.toFixed(2), part.currency)}</span>
        </AddToCartButton>
      ) : (
        <span className="sx-buy__out">Unavailable</span>
      )}
      <Link prefetch="intent" className="sx-buy__link" to={part?.url ?? `/products/${board.handle}`}>
        See the product<span aria-hidden="true"> →</span>
      </Link>
      {facts.repoUrl ? (
        <a className="sx-buy__link" href={facts.repoUrl} target="_blank" rel="noopener noreferrer">
          Design files<span aria-hidden="true"> ↗</span>
        </a>
      ) : null}
    </div>
  );
}

/** A spec value as a chip: no footnote star, no parenthetical, first clause. */
function terse(v: string) {
  return v
    .replace(/\*/g, '')
    .replace(/\s*\([^)]*\)/g, '')
    .split(',')[0]
    .replace(/ × /g, ' x ')
    .trim();
}

function variantLabel(board: FilmBoard) {
  return board.variant.replace('×', 'x').replace('Lite-UFL', 'Lite UFL');
}

/** The board's story: studio headline and pitch, its facts, its buy row. */
function BoardCopy({board, design, beat, data, comingSoon}: {board: FilmBoard; design: BoardDesign | null; beat?: BeatCopy; data: Data; comingSoon: boolean}) {
  const facts = boardFacts(board);
  const part = data.kit?.parts.find((p) => p.handle === board.handle);
  return (
    <>
      <p className="sx-eyebrow">
        {facts.name} {variantLabel(board)}
      </p>
      <h2 className="sx-title">{beat?.headline ?? beat?.title ?? facts.name}</h2>
      {beat?.pitch ? <p className="sx-body">{beat.pitch}</p> : null}
      {facts.specs.length ? (
        <dl className="sx-specs">
          {facts.specs.map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{terse(v)}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {design ? (
        <p className="sx-design">
          {design.sheets.length} {design.sheets.length === 1 ? 'sheet' : 'sheets'} · {design.symbols} symbols · {design.footprints} footprints ·{' '}
          {COPPER.length} copper layers
        </p>
      ) : null}
      <BuyRow part={part} board={board} comingSoon={comingSoon} addUrl={data.kit?.addUrl} />
    </>
  );
}

const PART_ORDER = ['flight-controller', 'esc', 'receiver', 'motors', 'frame'];

/** The cover's parts row: every part of the kit but the props, each with its
 *  product page and, while selling, its own Add. */
function CoverParts({data, comingSoon}: {data: Data; comingSoon: boolean}) {
  const parts = PART_ORDER.map((r) => data.kit?.parts.find((p) => p.role === r)).filter((p): p is HeroBuildPart => Boolean(p));
  if (!parts.length) return null;
  return (
    <ul className="sx-parts" aria-label="Buy the parts one by one">
      {parts.map((p) => {
        const name = PRODUCT_CONTENT[p.handle]?.name ?? p.title;
        const total = p.price != null ? p.price * p.quantity : null;
        return (
          <li key={p.sku} className="sx-part">
            <Link prefetch="intent" to={p.url} className="sx-part__name">
              {name}
              {p.quantity > 1 ? <span className="sx-part__qty"> x{p.quantity}</span> : null}
            </Link>
            {p.role === 'motors' ? <span className="sx-part__tag sx-part__tag--oem">OpenMotor is an OEM motor, not an open design</span> : <span className="sx-part__tag">Open hardware</span>}
            {!comingSoon && p.available && total !== null && data.kit?.addUrl ? (
              <AddToCartButton
                href={cartAddUrl(data.kit.addUrl, [{sku: p.sku, quantity: p.quantity}])}
                product={p.handle}
                placement="home_film"
                className="sx-part__add"
                compactError
                revenue={{amount: total, currency: p.currency}}
              >
                Add {formatPrice(total.toFixed(2), p.currency)}
              </AddToCartButton>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

function KitSection({data, heroBuilds, stackOffer}: {data: Data; heroBuilds: Props['heroBuilds']; stackOffer: boolean}) {
  return (
    <section className="sx-kit" id="kit" aria-labelledby="sx-kit-title">
      <h2 className="sx-kit__title" id="sx-kit-title" tabIndex={-1}>
        Choose your parts.
      </h2>
      <p className="sx-kit__note">Parts, not a ready-to-fly drone. You build it; every board in it is open hardware.</p>
      <Picker data={data} className="sx-sizes sx-kit__sizes" />
      <div className="sx-kit__list hero-buy--guide">
        <Suspense fallback={null}>
          <Await resolve={heroBuilds}>
            {(builds) => {
              const build = builds.find((b) => b.size === data.size);
              if (!build)
                return (
                  <Link to="/products" className="film-link">
                    Browse parts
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
    </section>
  );
}

/* ------------------------------------------------------------- line sheets */

/** Loads the FC's sheets (the opening one first), the board outline and the
 *  ESC and receiver sheets. Returns what has landed so far. */
function useSheets(drone: Data['drone'], designs: Array<BoardDesign | null>) {
  const [sheets, setSheets] = useState<{main: LineSheet | null; fc: Array<LineSheet | null>; outline: LineSheet | null; esc: LineSheet | null; rx: LineSheet | null}>({
    main: null,
    fc: [],
    outline: null,
    esc: null,
    rx: null,
  });
  const fcDesign = designs[0];
  useEffect(() => {
    let live = true;
    const [fc, esc, rx] = drone.boards;
    setSheets({main: null, fc: [], outline: null, esc: null, rx: null});
    if (!fcDesign) return;
    const origin = (b: FilmBoard, d: BoardDesign | null) => () => refCentre(d, b.sheet, b.originRef);
    void loadSheet(sheetUrl(fc.schematic, fc.sheet), origin(fc, fcDesign), `${fc.schematic}/${fc.sheet}`).then((main) => {
      if (!live) return;
      setSheets((s) => ({...s, main}));
      // The rest after the opening draw has started.
      const others = fcDesign.sheets.map((sh) =>
        sh.slug === fc.sheet ? Promise.resolve(main) : loadSheet(sheetUrl(fc.schematic, sh.slug), undefined, `${fc.schematic}/${sh.slug}`).catch(() => null),
      );
      void Promise.all(others).then((list) => live && setSheets((s) => ({...s, fc: list})));
      void fetch(`/boards/${fc.art}/board-lite.svg`)
        .then((r) => r.text())
        .then((svg) => {
          const d = svg.match(/<clipPath[^>]*>\s*<path d="([^"]+)"/)?.[1];
          const box = svgViewBox(svg);
          if (live && d && box) setSheets((s) => ({...s, outline: outlineSheet(d, box)}));
        })
        .catch(() => {});
      void loadSheet(sheetUrl(esc.schematic, esc.sheet), undefined, `${esc.schematic}/${esc.sheet}`)
        .then((x) => live && setSheets((s) => ({...s, esc: x})))
        .catch(() => {});
      void loadSheet(sheetUrl(rx.schematic, rx.sheet), undefined, `${rx.schematic}/${rx.sheet}`)
        .then((x) => live && setSheets((s) => ({...s, rx: x})))
        .catch(() => {});
    });
    return () => {
      live = false;
    };
  }, [drone, fcDesign]);
  return sheets;
}

/** A canvas pair (lines and their glow) sized to its box at device pixels. */
function setupCanvas(c: HTMLCanvasElement, w: number, h: number) {
  const dpr = Math.min(devicePixelRatio || 1, 2);
  c.width = Math.round(w * dpr);
  c.height = Math.round(h * dpr);
  const ctx = c.getContext('2d')!;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return ctx;
}

/* -------------------------------------------------------------------- film */

/** The grid the sheets chapter lays the FC's sheets out in (CSS px). */
function sheetCells(n: number, W: number, H: number) {
  const x0 = W * 0.4;
  const x1 = W * 0.965;
  const y0 = H * 0.15;
  const y1 = H * 0.86;
  const cols = n <= 4 ? 2 : 3;
  const rows = Math.ceil(n / cols);
  const cw = (x1 - x0) / cols;
  const chh = (y1 - y0) / rows;
  return Array.from({length: n}, (_, i) => ({
    x: x0 + (i % cols) * cw,
    y: y0 + Math.floor(i / cols) * chh,
    w: cw,
    h: chh,
  }));
}

function fit(sheet: LineSheet, cell: {x: number; y: number; w: number; h: number}, pad = 0.86) {
  const scale = Math.min((cell.w * pad) / sheet.box.w, (cell.h * pad * 0.86) / sheet.box.h);
  return {cx: cell.x + cell.w / 2, cy: cell.y + cell.h / 2 + cell.h * 0.04, scale};
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

function Film({data, comingSoon, live, onFail}: {data: Data; comingSoon: boolean; live: boolean; onFail: () => void}) {
  const {drone, designs, beats} = data;
  const section = useRef<HTMLDivElement>(null);
  const stageEl = useRef<HTMLDivElement>(null);
  const lineCanvas = useRef<HTMLCanvasElement>(null);
  const glowCanvas = useRef<HTMLCanvasElement>(null);
  const glHost = useRef<HTMLDivElement>(null);
  const chapterRefs = useRef<Array<HTMLDivElement | null>>([]);
  const sheetLabelRefs = useRef<Array<HTMLSpanElement | null>>([]);
  const layerLabelRefs = useRef<Array<HTMLSpanElement | null>>([]);
  const wordmarkRef = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(0);
  const [wordmark, setWordmark] = useState(0);
  const sheets = useSheets(drone, designs);
  const sheetsRef = useRef(sheets);
  sheetsRef.current = sheets;
  const failRef = useRef(onFail);
  failRef.current = onFail;
  const goRef = useRef<((i: number) => void) | null>(null);
  const wakeRef = useRef<(() => void) | null>(null);

  // A new sheet landed: draw it.
  useEffect(() => wakeRef.current?.(), [sheets]);

  useEffect(() => {
    if (!live) return;
    const sec = section.current;
    const stage = stageEl.current;
    const lc = lineCanvas.current;
    const gc = glowCanvas.current;
    const host = glHost.current;
    if (!sec || !stage || !lc || !gc || !host) return;
    let disposed = false;
    const cleanup: Array<() => void> = [];
    let W = 1;
    let H = 1;
    let ctx = setupCanvas(lc, 1, 1);
    let gtx = setupCanvas(gc, 1, 1);

    /* playhead and steps (the same contract as the homepage film) */
    let pos = 0;
    let target = 0;
    let secTop = 0;
    let secSpan = 1;
    type Step = {from: number; to: number; t0: number; dur: number; x1: number; x2: number};
    let step: Step | null = null;
    let queued: number | null = null;
    let ownY = -1e9;
    const measure = () => {
      const r = sec.getBoundingClientRect();
      secTop = r.top + scrollY;
      secSpan = Math.max(1, sec.offsetHeight - innerHeight);
    };
    const readScroll = () => {
      target = Math.min(LAST, Math.max(0, ((scrollY - secTop) / secSpan) * LAST));
    };
    const inFilm = () => scrollY >= secTop - 2 && scrollY <= secTop + secSpan + 2;
    const syncScroll = (p: number) => {
      const y = Math.round(secTop + (p / LAST) * secSpan);
      if (Math.abs(y - scrollY) < 1) return;
      ownY = y;
      scrollTo({top: y, behavior: 'instant' as ScrollBehavior});
    };
    const goTo = (i: number, fast = false) => {
      const to = Math.max(0, Math.min(LAST, i));
      if (Math.abs(to - pos) < 1e-4) return;
      // A move to the neighbour takes its own time; a jump across several
      // chapters is quicker per chapter but never instant.
      const n = Math.abs(to - pos);
      const base = to > pos ? STEP_MS[Math.ceil(to)] : STEP_MS[Math.ceil(pos)] * 0.8;
      const dur = fast ? 600 : n <= 1.01 ? base : Math.min(4200, 1400 + 700 * n);
      // Into the cover: one long soft pull back, quick off the mark, long landing.
      const cover = to === CH.cover && pos > CH.rx - 0.01;
      step = {from: pos, to, t0: performance.now(), dur, x1: cover ? 0.42 : 0.6, x2: cover ? 0.1 : 0.25};
      queued = null;
      wake();
    };
    goRef.current = (i) => goTo(i);
    const request = (dir: number) => {
      if (step) {
        const k = (performance.now() - step.t0) / step.dur;
        const n = Math.round(step.to) + dir;
        if (k > 0.6 && queued === null && n >= 0 && n <= LAST) queued = n;
        return;
      }
      goTo(Math.round(pos) + dir);
    };
    let settleTimer = 0;
    let lastWheel = 0;
    const scheduleSettle = () => {
      clearTimeout(settleTimer);
      settleTimer = window.setTimeout(() => {
        if (step || !inFilm() || performance.now() - lastWheel < 300) return;
        readScroll();
        const i = Math.round(target);
        pos = target;
        if (Math.abs(i - target) > 0.004) goTo(i, true);
      }, 220);
    };
    cleanup.push(() => clearTimeout(settleTimer));
    const onScroll = () => {
      if (Math.abs(scrollY - ownY) <= 1.5) return;
      step = null;
      queued = null;
      readScroll();
      wake();
      scheduleSettle();
    };
    addEventListener('scroll', onScroll, {passive: true});
    cleanup.push(() => removeEventListener('scroll', onScroll));
    let lastAbs = 0;
    let spent = false;
    let spentAt = 0;
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey) return;
      const dy = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? innerHeight : 1);
      if (!dy || !inFilm()) return;
      const now = performance.now();
      const gap = now - lastWheel;
      const abs = Math.abs(dy);
      const fresh = gap > 200 || (gap > 80 && abs >= 40) || (spent && now - spentAt > 350 && abs >= 40 && lastAbs < 20 && abs > lastAbs * 2);
      lastWheel = now;
      lastAbs = abs;
      if (fresh) spent = false;
      const dir = dy > 0 ? 1 : -1;
      const cur = step ? Math.round(step.to) : Math.round(pos);
      const atEnd = (dir > 0 && cur >= LAST) || (dir < 0 && cur <= 0);
      if (atEnd && !step && Math.abs(pos - cur) < 0.01) return;
      e.preventDefault();
      if (spent || abs < 2) return;
      spent = true;
      spentAt = now;
      if (atEnd) goTo(cur);
      else request(dir);
    };
    addEventListener('wheel', onWheel, {passive: false});
    cleanup.push(() => removeEventListener('wheel', onWheel));
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || !inFilm()) return;
      const t = e.target as HTMLElement | null;
      if (t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable)) return;
      const dir = ['ArrowDown', 'PageDown'].includes(e.key) || (e.key === ' ' && !e.shiftKey && t?.tagName !== 'BUTTON') ? 1 : ['ArrowUp', 'PageUp'].includes(e.key) ? -1 : 0;
      if (!dir) return;
      const cur = step ? Math.round(step.to) : Math.round(pos);
      if (cur + dir < 0 || cur + dir > LAST) return;
      e.preventDefault();
      request(dir);
    };
    addEventListener('keydown', onKey);
    cleanup.push(() => removeEventListener('keydown', onKey));

    /* the 3D stage, loaded once the drawing is under way */
    let stage3d: Stage | null = null;
    let stageReady = false;
    const loadStage = () => {
      void import('./stage')
        .then(({Stage}) => {
          if (disposed) return;
          stage3d = new Stage(host, {
            model: drone.model,
            boards: drone.boards,
            designs,
            onReady: () => {
              stageReady = true;
              wake();
            },
            onDirty: () => wake(),
            onFail: (why) => {
              console.error('[hero-lab schematic]', why);
              failRef.current();
            },
          });
          stage3d.resize();
          if (new URLSearchParams(location.search).has('sxdebug')) (window as unknown as {__sx: unknown}).__sx = {stage: stage3d, go: goTo};
          wake();
        })
        .catch((e) => {
          console.error('[hero-lab schematic]', e);
          failRef.current();
        });
    };
    const idle = (cb: () => void) =>
      typeof requestIdleCallback === 'function' ? requestIdleCallback(cb, {timeout: 1500}) : setTimeout(cb, 600);
    idle(loadStage);
    cleanup.push(() => stage3d?.dispose());

    const resize = () => {
      W = Math.max(1, stage.clientWidth);
      H = Math.max(1, stage.clientHeight);
      ctx = setupCanvas(lc, W, H);
      gtx = setupCanvas(gc, W, H);
      stage3d?.resize();
      measure();
      readScroll();
      wake();
    };
    const ro = new ResizeObserver(resize);
    ro.observe(stage);
    const roPage = new ResizeObserver(() => {
      measure();
      readScroll();
    });
    roPage.observe(document.body);
    cleanup.push(() => {
      ro.disconnect();
      roPage.disconnect();
    });

    /* one frame: playhead, the drawing, the 3D, the overlay */
    let raf = 0;
    let introStart = 0;
    let lastActive = -1;
    let lastWord = -1;
    const INTRO_MS = 4600;
    const frame = (now: number) => {
      raf = 0;
      if (disposed) return;
      let moving = false;
      if (step) {
        const k = Math.min(1, (now - step.t0) / step.dur);
        pos = step.from + (step.to - step.from) * ease.step(k, step.x1, step.x2);
        syncScroll(pos);
        moving = true;
        target = pos;
        if (k >= 1) {
          pos = step.to;
          target = pos;
          step = null;
          if (queued !== null) {
            const q = queued;
            queued = null;
            goTo(q);
          }
        }
      } else if (Math.abs(target - pos) > 0.0005) {
        pos += (target - pos) * 0.16;
        moving = true;
      } else pos = target;

      const S = sheetsRef.current;
      // The opening draw runs on its own clock, once the sheet is in.
      let intro = 1;
      if (S.main) {
        if (!introStart) introStart = now;
        intro = Math.min(1.1, (now - introStart) / INTRO_MS);
        if (intro < 1.1) moving = true;
      } else {
        intro = 0;
      }

      // -------- 2D placements
      const list: Placement[] = [];
      const fcSheets = S.fc.length ? S.fc : S.main ? [S.main] : [];
      const mainIdx = Math.max(0, designs[0]?.sheets.findIndex((s) => s.slug === drone.boards[0].sheet) ?? 0);
      const cells = sheetCells(fcSheets.length, W, H);
      // The opening frame: the MCU sheet across the screen, right of the copy.
      const openCell = {x: W * 0.4, y: H * 0.1, w: W * 0.58, h: H * 0.84};
      const toOutline = smoother(span(pos, CH.sheets, CH.sheets + 0.42));
      const topSize = Math.min(W * 0.36, H * 0.56);
      if (stage3d) stage3d.topSize = topSize;
      fcSheets.forEach((sh, i) => {
        if (!sh) return;
        const isMain = sh === S.main || i === mainIdx;
        const cell = cells[i] ?? cells[0];
        const inCell = fit(sh, cell);
        let pl: {cx: number; cy: number; scale: number};
        let progress: number;
        let alpha: number;
        if (isMain) {
          const open = fit(sh, openCell, 1);
          const t = smoother(span(pos, 0, CH.sheets));
          pl = {cx: lerp(open.cx, inCell.cx, t), cy: lerp(open.cy, inCell.cy, t), scale: lerp(open.scale, inCell.scale, t)};
          progress = intro;
          alpha = 1;
        } else {
          pl = inCell;
          progress = smoother(span(pos, 0.25 + 0.06 * i, 0.98));
          alpha = 1;
        }
        // Into the outline: every sheet folds to the board's place and fades.
        if (toOutline > 0) {
          const k = toOutline;
          pl = {cx: lerp(pl.cx, W / 2, k), cy: lerp(pl.cy, H / 2, k), scale: pl.scale * lerp(1, 0.25, k)};
          alpha *= 1 - smoother(span(pos, CH.sheets + 0.08, CH.sheets + 0.4));
        }
        if (pos >= CH.copper - 0.3) alpha = 0;
        list.push({sheet: sh, ...pl, progress: isMain ? progress : progress, alpha, width: lerp(0.85, 0.7, Math.min(1, pos))});
      });
      if (S.outline) {
        const o = S.outline;
        const draw = smoother(span(pos, CH.sheets + 0.16, CH.sheets + 0.56));
        const fade = stageReady ? 1 - span(pos, CH.copper - 0.42, CH.copper - 0.34) : 1 - span(pos, CH.fc - 0.4, CH.fc);
        const scale = topSize / o.box.w;
        if (draw > 0 && fade > 0 && pos < CH.fc) list.push({sheet: o, cx: W / 2, cy: H / 2, scale, progress: draw, alpha: fade, width: 1.1});
      }
      // The ESC's and receiver's drawings behind their boards.
      const backdrop = (sh: LineSheet | null, at: number) => {
        if (!sh) return;
        const p = smoother(span(pos, at - 0.9, at - 0.05));
        const a = span(pos, at - 0.95, at - 0.75) * (1 - span(pos, at + 0.15, at + 0.5));
        if (a <= 0) return;
        const cell = {x: W * 0.36, y: H * 0.04, w: W * 0.66, h: H * 0.92};
        list.push({sheet: sh, ...fit(sh, cell, 1), progress: p, alpha: a * 0.12, width: 0.75});
      };
      backdrop(S.esc, CH.esc);
      backdrop(S.rx, CH.rx);
      // The cover: the opening drawing again, faint and large, like the
      // traces behind the brand cover.
      if (S.main && pos > CH.rx + 0.4) {
        const a = span(pos, CH.rx + 0.4, CH.cover) * 0.028;
        const cell = {x: -W * 0.1, y: -H * 0.1, w: W * 1.2, h: H * 1.2};
        list.push({sheet: S.main, ...fit(S.main, cell, 1), progress: 1.2, alpha: a, width: 0.8});
      }
      ctx.clearRect(0, 0, W, H);
      drawPlacements(ctx, list);
      gtx.clearRect(0, 0, W, H);
      gtx.save();
      gtx.setTransform(1, 0, 0, 1, 0, 0);
      gtx.drawImage(lc, 0, 0);
      gtx.restore();

      // -------- 3D
      const glOn = stageReady ? span(pos, CH.copper - 0.52, CH.copper - 0.42) : 0;
      host.style.opacity = String(glOn);
      if (stage3d && glOn > 0) stage3d.render(pos);

      // -------- overlay
      chapterRefs.current.forEach((el, i) => {
        if (!el) return;
        const d = Math.abs(pos - i);
        const o = 1 - smoother(Math.min(1, d / 0.32));
        el.style.opacity = String(o);
        el.style.translate = `0 ${((pos - i) * -18).toFixed(1)}px`;
        el.style.visibility = o < 0.01 ? 'hidden' : 'visible';
      });
      const labelsOn = 1 - smoother(Math.min(1, Math.abs(pos - CH.sheets) / 0.3));
      sheetLabelRefs.current.forEach((el, i) => {
        if (!el) return;
        const c = cells[i];
        const sh = fcSheets[i];
        if (!c || !sh) return;
        // Just above the drawing's top left corner.
        const f = fit(sh, c);
        el.style.opacity = String(labelsOn);
        el.style.transform = `translate3d(${(f.cx - (sh.box.w * f.scale) / 2).toFixed(1)}px, ${(f.cy - (sh.box.h * f.scale) / 2 - 22).toFixed(1)}px, 0)`;
      });
      const copperOn = 1 - smoother(Math.min(1, Math.abs(pos - CH.copper) / 0.3));
      layerLabelRefs.current.forEach((el, i) => {
        if (!el) return;
        const l = stage3d?.labels[i];
        el.style.opacity = String(l?.visible ? copperOn : 0);
        if (l) el.style.transform = `translate3d(${l.x + 14}px, ${l.y - 8}px, 0)`;
      });
      stage.style.setProperty('--sx-pos', pos.toFixed(4));
      // The drawing fades out under the subject: the board on the ESC and
      // receiver sheets, the drone on the cover, so each reads on black.
      const under = (at: number) => span(pos, at - 0.9, at - 0.5) * (1 - span(pos, at + 0.15, at + 0.5));
      const coverOn = span(pos, CH.rx + 0.4, CH.cover);
      const m = Math.max(under(CH.esc), under(CH.rx), coverOn);
      stage.style.setProperty('--sx-mask', m.toFixed(3));
      stage.style.setProperty('--sx-mx', `${(66 - 16 * coverOn).toFixed(1)}%`);
      stage.style.setProperty('--sx-my', `${(50 + 6 * coverOn).toFixed(1)}%`);
      const a = Math.round(pos);
      if (a !== lastActive) {
        lastActive = a;
        setActive(a);
      }
      const wordOn = span(pos, CH.cover - 0.35, CH.cover - 0.02);
      const w = wordOn > 0.5 ? 1 : 0;
      if (w !== lastWord) {
        lastWord = w;
        setWordmark(w);
      }
      if (wordmarkRef.current) wordmarkRef.current.style.opacity = String(wordOn);

      if (moving || step) raf = requestAnimationFrame(frame);
    };
    function wake() {
      if (!raf && !disposed) raf = requestAnimationFrame(frame);
    }
    wakeRef.current = wake;
    cleanup.push(() => cancelAnimationFrame(raf));
    resize();

    return () => {
      disposed = true;
      wakeRef.current = null;
      goRef.current = null;
      for (const c of cleanup) c();
    };
    // designs feed the stage's copper sizes: a new drone remounts this film.
  }, [live, drone, designs[0] === null]); // eslint-disable-line react-hooks/exhaustive-deps

  const [fc, esc, rx] = drone.boards;
  const fcFacts = boardFacts(fc);
  const fcDesign = designs[0];
  const beatOf = (b: FilmBoard) => beats.find((x) => x.id === b.beat);
  const sizeLabel = HERO_AIRFRAMES.find((a) => a.key === data.size)?.label ?? data.size;
  const kitCount = data.kit?.parts.length ?? 0;
  const kitTotal =
    data.kit && !comingSoon && data.kit.parts.length && data.kit.parts.every((p) => p.price !== null)
      ? data.kit.parts.reduce((t, p) => t + (p.price ?? 0) * p.quantity, 0)
      : null;
  const chapter = (i: number, className: string, children: React.ReactNode) => (
    <div
      key={i}
      ref={(n) => void (chapterRefs.current[i] = n)}
      className={`sx-chapter ${className}`}
      inert={active !== i}
      aria-hidden={active !== i}
      style={i === 0 ? undefined : {opacity: 0, visibility: 'hidden'}}
    >
      {children}
    </div>
  );

  return (
    <div className="sx-film" ref={section} style={{height: `${100 + LAST * 85}vh`}}>
      <a href="#kit" className="sx-skip" onClick={toKit}>
        Skip to the parts list
      </a>
      <div className="sx-stage" ref={stageEl}>
        <canvas className="sx-lines" ref={lineCanvas} aria-hidden="true" />
        <canvas className="sx-glow" ref={glowCanvas} aria-hidden="true" />
        <div className="sx-gl" ref={glHost} aria-hidden="true" style={{opacity: 0}} />
        <div className="sx-scrim" aria-hidden="true" />
        <div className="sx-frame" aria-hidden="true">
          <i />
          <i />
          <i />
          <i />
        </div>

        {/* sheet names in the sheets chapter, layer names in the copper chapter */}
        <div className="sx-labels" aria-hidden="true">
          {(fcDesign?.sheets ?? []).map((s, i) => (
            <span key={s.slug} className="sx-label sx-label--sheet" ref={(n) => void (sheetLabelRefs.current[i] = n)} style={{opacity: 0}}>
              {String(i + 1).padStart(2, '0')} · {s.label}
            </span>
          ))}
          {COPPER.map((l, i) => (
            <span key={l} className="sx-label sx-label--layer" ref={(n) => void (layerLabelRefs.current[i] = n)} style={{opacity: 0}}>
              {COPPER_LABEL[l]}
            </span>
          ))}
        </div>

        {chapter(
          CH.schematic,
          'sx-chapter--open',
          <>
            <p className="sx-eyebrow">OpenDrone · open-source FPV parts</p>
            <h1 className="sx-hero-title">
              From schematic
              <br />
              to sky.
            </h1>
            <p className="sx-body sx-body--lead">
              On the right, the flight controller of the OpenDrone {sizeLabel.replace(' Freestyle', '')} draws itself from its published KiCad file.
              Keep scrolling and it becomes the drone: every board in it is open, every part is for sale.
            </p>
            <Picker data={data} className="sx-sizes" />
            <KitActions comingSoon={comingSoon} />
            <p className="sx-note">Parts, not a ready-to-fly drone.</p>
            <p className="sx-proof">
              <span>CERN-OHL-S</span>
              <span aria-hidden="true">·</span>
              <span>Designed in KiCad</span>
              <span aria-hidden="true">·</span>
              <a href={GITHUB_ORG} target="_blank" rel="noopener noreferrer">
                Source on GitHub<span aria-hidden="true"> ↗</span>
              </a>
            </p>
          </>,
        )}
        {chapter(
          CH.sheets,
          'sx-chapter--side',
          <>
            <p className="sx-eyebrow">
              {fcFacts.name} {variantLabel(fc)} · schematic
            </p>
            <h2 className="sx-title">
              {fcDesign ? `${fcDesign.sheets.length} sheets.` : 'Every sheet.'} Every part, every value.
            </h2>
            <p className="sx-body">
              The flight controller as it is published{fcDesign ? `: ${fcDesign.symbols} symbols across ${fcDesign.sheets.length} sheets` : ''}. Nothing
              redrawn for marketing; these are the KiCad exports.
            </p>
            <a className="sx-more" href={fcFacts.schematicUrl ?? fcFacts.repoUrl ?? GITHUB_ORG} target="_blank" rel="noopener noreferrer">
              {fcFacts.schematicUrl ? 'Open the schematic in your browser' : 'Open the design files'}
              <span aria-hidden="true"> ↗</span>
            </a>
          </>,
        )}
        {chapter(
          CH.copper,
          'sx-chapter--side',
          <>
            <p className="sx-eyebrow">
              {fcFacts.name} {variantLabel(fc)} · board
            </p>
            <h2 className="sx-title">Six layers of copper.</h2>
            <p className="sx-body">
              The same design as a board: {fcDesign ? `${fcDesign.footprints} footprints on ` : ''}
              {fcFacts.pcb ? `a ${fcFacts.pcb} PCB` : 'six copper layers'}
              {fcFacts.size ? `, ${fcFacts.size.replace(/ × /g, ' x ')}` : ''}. Each plane here is the real copper export of one layer.
            </p>
            <a className="sx-more" href={fcFacts.inspectUrl ?? fcFacts.repoUrl ?? GITHUB_ORG} target="_blank" rel="noopener noreferrer">
              {fcFacts.inspectUrl ? 'Inspect the board in your browser' : 'Open the board files'}
              <span aria-hidden="true"> ↗</span>
            </a>
          </>,
        )}
        {chapter(CH.fc, 'sx-chapter--side', <BoardCopy board={fc} design={designs[0]} beat={beatOf(fc)} data={data} comingSoon={comingSoon} />)}
        {chapter(CH.esc, 'sx-chapter--side', <BoardCopy board={esc} design={designs[1]} beat={beatOf(esc)} data={data} comingSoon={comingSoon} />)}
        {chapter(CH.rx, 'sx-chapter--side', <BoardCopy board={rx} design={designs[2]} beat={beatOf(rx)} data={data} comingSoon={comingSoon} />)}
        {chapter(
          CH.cover,
          'sx-chapter--cover',
          <>
            <p className="sx-cover__line">Every trace open. Every part for sale.</p>
            <KitActions comingSoon={comingSoon} />
            <CoverParts data={data} comingSoon={comingSoon} />
            <p className="sx-note">Parts, not a ready-to-fly drone.</p>
          </>,
        )}
        <div className="sx-wordmark" ref={wordmarkRef} style={{opacity: 0}} aria-hidden={active !== CH.cover}>
          {wordmark ? <HeroWordmark progress={1} className="is-filled" /> : null}
        </div>

        {/* the title block: where we are, and a way to any chapter */}
        <nav className={`sx-block${active === CH.cover ? ' is-hidden' : ''}`} aria-label="Chapters">
          <span className="sx-block__name">
            {fcFacts.name.replace('OpenFC Lite', 'OpenDrone')} {sizeLabel}
          </span>
          <span className="sx-block__sheet">
            Sheet {String(active + 1).padStart(2, '0')} / {String(LAST + 1).padStart(2, '0')} · {CHAPTERS[active]?.label}
          </span>
          <span className="sx-block__ticks">
            {CHAPTERS.map((c, i) => (
              <button
                key={c.id}
                type="button"
                className={`sx-tick${i === active ? ' is-active' : ''}`}
                aria-label={c.label}
                aria-current={i === active ? 'step' : undefined}
                onClick={() => goRef.current?.(i)}
              />
            ))}
          </span>
        </nav>

        <a href="#kit" className={`sx-pill${active === 0 || active === CH.cover ? ' is-hidden' : ''}`} onClick={toKit} tabIndex={active === 0 || active === CH.cover ? -1 : 0}>
          <span className="sx-pill__name">{sizeLabel} kit</span>
          {kitCount ? (
            <span className="sx-pill__meta">
              {kitCount} parts
              {kitTotal !== null && data.kit?.parts[0] ? <> · {formatPrice(kitTotal.toFixed(2), data.kit.parts[0].currency)}</> : null}
            </span>
          ) : null}
          <span className="sx-pill__go">
            See the parts list<span aria-hidden="true"> ↓</span>
          </span>
        </a>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ static */

function StaticHero({data, comingSoon, reduced}: {data: Data; comingSoon: boolean; reduced: boolean}) {
  const {drone, designs, beats} = data;
  const canvas = useRef<HTMLCanvasElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [main, setMain] = useState<LineSheet | null>(null);
  const fc = drone.boards[0];
  useEffect(() => {
    let live = true;
    const d = designs[0];
    if (!d) return;
    void loadSheet(sheetUrl(fc.schematic, fc.sheet), () => refCentre(d, fc.sheet, fc.originRef), `${fc.schematic}/${fc.sheet}`)
      .then((s) => live && setMain(s))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [fc, designs]);
  useEffect(() => {
    const c = canvas.current;
    const b = box.current;
    if (!c || !b || !main) return;
    let raf = 0;
    let t0 = 0;
    let gone = false;
    const draw = (now: number) => {
      if (gone) return;
      const W = b.clientWidth;
      const H = b.clientHeight;
      const ctx = setupCanvas(c, W, H);
      if (!t0) t0 = now;
      // Reduced motion: the finished drawing, no sweep.
      const p = reduced ? 1.2 : Math.min(1.2, (now - t0) / 3800);
      ctx.clearRect(0, 0, W, H);
      drawPlacements(ctx, [{sheet: main, ...fit(main, {x: 0, y: 0, w: W, h: H}, 1.02), progress: p, alpha: 0.85, width: 0.7}]);
      if (p < 1.2) raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    const ro = new ResizeObserver(() => {
      if (!raf) raf = requestAnimationFrame(draw);
    });
    ro.observe(b);
    return () => {
      gone = true;
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [main, reduced]);
  const fcFacts = boardFacts(fc);
  return (
    <>
      <section className="sx-s-hero">
        <div className="sx-s-drawing" ref={box} aria-hidden="true">
          <canvas ref={canvas} />
        </div>
        <div className="sx-s-copy">
          <p className="sx-eyebrow">OpenDrone · open-source FPV parts</p>
          <h1 className="sx-hero-title">
            From schematic
            <br />
            to sky.
          </h1>
          <p className="sx-body sx-body--lead">
            Every board in this drone is open: the KiCad schematic, the copper, the parts list. Above, the {fcFacts.name} schematic from the published
            file.
          </p>
          <Picker data={data} className="sx-sizes" />
          <KitActions comingSoon={comingSoon} />
          <p className="sx-note">Parts, not a ready-to-fly drone.</p>
        </div>
      </section>
      {drone.boards.map((b, i) => (
        <section key={b.role} className="sx-s-board">
          <div className="sx-s-board__art">
            <img src={faceUrl(b.art, 'front', 1024)} alt={`${boardFacts(b).name} ${variantLabel(b)}, top side`} loading="lazy" width={1024} height={1024} />
          </div>
          <div className="sx-s-board__copy">
            <BoardCopy board={b} design={designs[i]} beat={beats.find((x) => x.id === b.beat)} data={data} comingSoon={comingSoon} />
          </div>
        </section>
      ))}
      <section className="sx-s-cover">
        <h2 className="sx-s-cover__mark" aria-label="OpenDrone">
          <HeroWordmark progress={1} className="is-filled" />
        </h2>
        <p className="sx-cover__line">Every trace open. Every part for sale.</p>
        <p className="sx-note">Motors and props complete the kit; OpenMotor is an OEM motor, not an open design.</p>
      </section>
    </>
  );
}
