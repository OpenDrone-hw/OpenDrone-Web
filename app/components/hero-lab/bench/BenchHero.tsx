import {useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore} from 'react';
import {useRouteLoaderData} from 'react-router';
import {ArrowLeft, ArrowUpRight, Mail, Package, ShoppingBag} from 'lucide-react';
import type {RootLoader} from '~/root';
import {Link} from '~/components/nav';
import {Txt} from '~/components/Txt';
import {HeroWordmark} from '~/components/HeroWordmark';
import {AddToCartButton} from '~/components/AddToCartButton';
import {Socials} from '~/components/Socials';
import {CommunitySection} from '~/components/Discord';
import {OpenHardwareLedger} from '~/components/MobileHome';
import {hasHardwareWebGL} from '~/components/hero/HomeFilm';
import {HERO_AIRFRAMES, DEFAULT_HERO_SIZE, airframeLabel} from '~/lib/hero-airframes';
import {BUILD_ROLES, heroBuildSelection, type HeroBuild, type HeroBuildPart} from '~/lib/hero-build';
import {cartAddUrl, formatPrice} from '~/lib/catalog';
import {copyText} from '~/lib/copy';
import {useProductStatusResolver} from '~/lib/coming-soon';
import {isPurchasableStatus} from '~/lib/product-content';
import {shopifyImageUrl} from '~/lib/shopify-image';
import type {DiscordCounts} from '~/lib/discord-community';
import {loadBeats, partFor, roleCopy, type MatRole} from './bench-data';
import type {BenchScene} from './BenchScene';
import './bench.css';

/*
 * "The workbench": the homepage hero as the configurator. Every part of the
 * chosen build lies on a dark mat, knolled; pointing at a part lifts it and
 * names it, clicking opens its facts and its own buy button, the ticks build
 * the kit with a running total, and "Build it" flies the parts home into the
 * drone. The shop is the hero: the kit's buy button is on the first screen.
 */

const INTRO_KEY = 'od-bench-intro';

const subscribeReduced = (cb: () => void) => {
  const mq = matchMedia('(prefers-reduced-motion: reduce)');
  mq.addEventListener('change', cb);
  return () => mq.removeEventListener('change', cb);
};

const roleLabel = (role: MatRole) =>
  role === 'video' ? 'Camera + VTX' : copyText(`home.build_role_${role}`) ?? BUILD_ROLES[role].label;

type Tip = {role: MatRole; x: number; y: number; below?: boolean; label: string | null};

export function BenchHero({heroBuilds, discord}: {heroBuilds: HeroBuild[]; discord: Promise<DiscordCounts | null>}) {
  const comingSoon = useRouteLoaderData<RootLoader>('root')?.comingSoon ?? true;
  const status = useProductStatusResolver();
  const sellable = (handle: string) => isPurchasableStatus(status(handle));
  const reduced = useSyncExternalStore(
    subscribeReduced,
    () => matchMedia('(prefers-reduced-motion: reduce)').matches,
    () => false,
  );

  const [size, setSize] = useState(DEFAULT_HERO_SIZE);
  const build = useMemo(() => heroBuilds.find((b) => b.size === size) ?? null, [heroBuilds, size]);
  // The drone's sales copy (studio.json): fetched with the page, re-rendered when in.
  const [, setBeatsIn] = useState(0);
  useEffect(() => {
    let live = true;
    void loadBeats(size).then(() => live && setBeatsIn((n) => n + 1));
    return () => {
      live = false;
    };
  }, [size]);
  const [selected, setSelected] = useState<Set<string>>(() => new Set(build?.parts.map((p) => p.sku)));
  useEffect(() => setSelected(new Set(build?.parts.map((p) => p.sku))), [build]);

  // null until the client knows: the server renders the panel and the mat's place.
  const [can3D, setCan3D] = useState<boolean | null>(null);
  useEffect(() => {
    const q = new URLSearchParams(location.search);
    setCan3D(q.has('nogl') ? false : q.has('forcegl') || hasHardwareWebGL());
  }, []);

  const [ready, setReady] = useState(false);
  const [built, setBuilt] = useState(false);
  const [building, setBuilding] = useState<boolean | null>(null);
  const [open, setOpen] = useState<MatRole | null>(null);
  const [hot, setHot] = useState<MatRole | null>(null);
  const [tip, setTip] = useState<Tip | null>(null);

  const host = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<BenchScene | null>(null);
  const phoneRef = useRef(false);
  useEffect(() => {
    phoneRef.current = matchMedia('(max-width: 768px)').matches;
  }, []);

  const label = `OPENDRONE ${size}" · PARTS LAID OUT 1:1 · MM`;

  // The scene: one per drone, made when the drone is picked.
  useEffect(() => {
    if (!can3D || !host.current) return;
    let live = true;
    let scene: BenchScene | null = null;
    setReady(false);
    setBuilt(false);
    setBuilding(null);
    setOpen(null);
    setTip(null);
    void import('./BenchScene')
      .then(({createBench}) => {
        if (!live || !host.current) return;
        // The mat's shape: the room the overlays leave (phone: the canvas block).
        const phone = matchMedia('(max-width: 768px)').matches;
        const h = host.current.getBoundingClientRect();
        const pw = panel.current?.getBoundingClientRect().width ?? 0;
        const aspect = phone ? h.width / h.height : Math.max(1, innerWidth - pw - 40) / Math.max(1, innerHeight - 230);
        // The take-apart opening plays once per session; later it opens on the mat.
        let intro = false;
        try {
          intro = !sessionStorage.getItem(INTRO_KEY);
          sessionStorage.setItem(INTRO_KEY, '1');
        } catch {
          intro = false;
        }
        scene = createBench(host.current, `od${size}`, {reduced, aspect, label, intro}, {
          onReady: () => setReady(true),
          onHover: (role, at, unitLabel) => {
            setHot(role);
            setTip(role && at ? {role, x: at.x, y: at.y, below: at.below, label: unitLabel} : null);
          },
          onSelect: (role) => {
            setTip(null);
            setOpen(role);
          },
          onBuilt: (b) => {
            setBuilt(b);
            setBuilding(null);
          },
          onFailed: (why) => {
            console.error('[bench]', why);
            setCan3D(false);
          },
        });
        sceneRef.current = scene;
        measure();
      })
      .catch(() => setCan3D(false));
    return () => {
      live = false;
      scene?.dispose();
      sceneRef.current = null;
    };
    // `label` follows `size`; reduced motion and the mat's shape are read once per drone.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [can3D, size]);

  // Any input during the opening skips it: wheel, touch, click or key.
  useEffect(() => {
    if (!ready) return;
    const skip = () => sceneRef.current?.skipIntro();
    const opts = {passive: true, capture: true} as const;
    const events = ['wheel', 'pointerdown', 'keydown', 'touchstart'] as const;
    for (const e of events) addEventListener(e, skip, opts);
    const stop = setTimeout(() => {
      for (const e of events) removeEventListener(e, skip, opts);
    }, 12_000);
    return () => {
      clearTimeout(stop);
      for (const e of events) removeEventListener(e, skip, opts);
    };
  }, [ready]);

  // The overlays' room, so the camera frames the mat in what is left.
  const measure = useCallback(() => {
    const s = sceneRef.current;
    const st = stage.current;
    if (!s || !st) return;
    const phone = matchMedia('(max-width: 768px)').matches;
    const p = panel.current?.getBoundingClientRect();
    const sr = st.getBoundingClientRect();
    const head = st.querySelector('.bench-head')?.getBoundingClientRect();
    const hidden = st.dataset.mode === 'built';
    s.setInsets({
      right: phone || hidden || !p ? 0 : sr.right - p.left + 8,
      top: phone ? 0 : head && !hidden ? head.bottom - sr.top + 12 : 92,
      bottom: phone ? 0 : hidden ? 96 : 24,
      // The heading's box: the bench keeps its parts out of it.
      reserve:
        phone || !head
          ? null
          : (() => {
              const mark = st.querySelector('.bench-mark svg')?.getBoundingClientRect();
              const line = st.querySelector('.bench-line')?.getBoundingClientRect();
              if (!mark || !line) return null;
              return {
                x0: Math.min(mark.left, line.left) - sr.left,
                y0: mark.top - sr.top,
                x1: Math.max(mark.right, line.right) - sr.left,
                y1: line.bottom - sr.top,
              };
            })(),
    });
  }, []);
  useEffect(() => {
    measure();
    addEventListener('resize', measure);
    return () => removeEventListener('resize', measure);
  }, [measure, built, building, ready]);

  // Ticks to the scene: a part left out of the kit dims on the mat.
  const selectedRoles = useMemo(() => {
    const out = new Set<MatRole>();
    for (const p of build?.parts ?? []) if (selected.has(p.sku)) out.add(p.role);
    return out;
  }, [build, selected]);
  useEffect(() => sceneRef.current?.setSelected(selectedRoles), [selectedRoles, ready]);
  useEffect(() => {
    sceneRef.current?.focus(open);
    // On a phone the facts sit under the mat: bring them up to the part.
    // The panel's top comes to just past the middle: the part above, its facts below.
    const p = panel.current;
    if (open && p && matchMedia('(max-width: 768px)').matches) {
      scrollTo({top: p.getBoundingClientRect().top + scrollY - innerHeight * 0.55, behavior: reduced ? 'auto' : 'smooth'});
    }
  }, [open, reduced]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(null);
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [open]);

  const selection = build ? heroBuildSelection(build, selected, sellable, comingSoon) : null;
  const toggle = (sku: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(sku)) next.delete(sku);
      else next.add(sku);
      return next;
    });

  const doBuild = (on: boolean) => {
    setOpen(null);
    setTip(null);
    setBuilding(on);
    if (on) setBuilt(true);
    sceneRef.current?.build(on);
    if (!on) setBuilt(false);
  };

  const price = (part: HeroBuildPart) =>
    selection?.showPrices && part.price !== null ? formatPrice((part.price * part.quantity).toFixed(2), part.currency) : null;

  const pickSize = (key: string) => {
    if (key !== size) setSize(key);
  };
  const picker = (
    <div className="bench-sizes" role="group" aria-label={copyText('home.build_size_aria') ?? 'Build size'}>
      {HERO_AIRFRAMES.map((a) => (
        <button key={a.key} type="button" className={a.key === size ? 'is-active' : ''} aria-pressed={a.key === size} onClick={() => pickSize(a.key)}>
          {airframeLabel(a.key)}
        </button>
      ))}
    </div>
  );

  const buyKit = selection ? (
    selection.notify ? (
      <Link className="bench-buy" to="/newsletter" prefetch="intent">
        <Mail size={16} aria-hidden="true" />
        <Txt id="home.build_notify" fallback="Get launch news" />
      </Link>
    ) : (
      <AddToCartButton
        href={selection.href}
        disabled={!selection.available}
        product={`build-${build?.id}`}
        className="bench-buy"
        compactError
        revenue={selection.total !== null && selection.currency ? {amount: selection.total, currency: selection.currency} : null}
      >
        <ShoppingBag size={16} aria-hidden="true" />
        <Txt id={selection.complete ? 'home.build_add' : 'home.build_add_selected'} />
        {selection.total !== null && selection.currency ? (
          <span className="bench-buy__total">{formatPrice(selection.total.toFixed(2), selection.currency)}</span>
        ) : null}
      </AddToCartButton>
    )
  ) : (
    <Link className="bench-buy" to="/products">
      <Txt id="home.build_browse" fallback="Browse parts" />
    </Link>
  );

  const detail = (role: MatRole) => {
    const part = partFor(build, role);
    const copy = roleCopy(size, role, part);
    const available = part ? part.available && sellable(part.handle) : false;
    return (
      <div className="bench-detail" key={role}>
        <button type="button" className="bench-back" onClick={() => setOpen(null)}>
          <ArrowLeft size={15} aria-hidden="true" /> The whole kit
        </button>
        <p className="bench-detail__role">{roleLabel(role)}</p>
        <h2 className="bench-detail__title" tabIndex={-1} ref={(n) => n?.focus({preventScroll: true})}>
          {part && role !== 'props' ? copy.title : part?.title ?? copy.title}
        </h2>
        {copy.note ? <p className="bench-detail__note">{copy.note}</p> : null}
        {copy.headline ? <p className="bench-detail__headline">{copy.headline}</p> : null}
        {copy.pitch ? <p className="bench-detail__pitch">{copy.pitch}</p> : null}
        {copy.features.length ? (
          <ul className="bench-detail__features">
            {copy.features.map((f) => (
              <li key={f.title}>
                <strong>{f.title}</strong>
                <span>{f.detail}</span>
              </li>
            ))}
          </ul>
        ) : null}
        {part ? (
          <div className="bench-detail__buy">
            <label className="bench-check">
              <input type="checkbox" checked={selected.has(part.sku)} onChange={() => toggle(part.sku)} />
              <span aria-hidden="true" />
              In my kit
              <small>{part.quantity > 1 ? ` · ${part.quantity}×` : ''}</small>
            </label>
            <div className="bench-detail__actions">
              {comingSoon ? (
                <Link className="bench-buy bench-buy--part" to="/newsletter" prefetch="intent">
                  <Mail size={15} aria-hidden="true" />
                  <Txt id="home.build_notify" fallback="Get launch news" />
                </Link>
              ) : (
                <AddToCartButton
                  href={cartAddUrl(build!.addUrl, [{sku: part.sku, quantity: part.quantity}])}
                  disabled={!available}
                  product={part.handle}
                  className="bench-buy bench-buy--part"
                  compactError
                >
                  <ShoppingBag size={15} aria-hidden="true" />
                  {available ? `Add ${part.quantity > 1 ? `${part.quantity} ` : ''}to cart` : copyText('home.build_unavailable') ?? 'Unavailable'}
                  {price(part) ? <span className="bench-buy__total">{price(part)}</span> : null}
                </AddToCartButton>
              )}
              <Link className="bench-more" to={part.url} prefetch="intent">
                Product page <ArrowUpRight size={14} aria-hidden="true" />
              </Link>
            </div>
          </div>
        ) : (
          <p className="bench-detail__byo">The build is designed around one; bring the system you fly.</p>
        )}
      </div>
    );
  };

  const list = build ? (
    <>
      <ul className="bench-parts">
        {build.parts.map((part) => {
          const inKit = selected.has(part.sku);
          const available = part.available && sellable(part.handle);
          return (
            <li
              key={part.sku}
              className={`bench-part${inKit ? '' : ' is-out'}${hot === part.role ? ' is-hot' : ''}`}
              onMouseEnter={() => sceneRef.current?.setHover(part.role)}
              onMouseLeave={() => sceneRef.current?.setHover(null)}
            >
              <label className="bench-check">
                <input
                  type="checkbox"
                  checked={inKit}
                  onChange={() => toggle(part.sku)}
                  aria-label={(copyText('home.build_include_aria') ?? 'Include {part}').replace('{part}', part.title)}
                />
                <span aria-hidden="true" />
              </label>
              <button
                type="button"
                className="bench-part__open"
                onClick={() => setOpen(part.role)}
                onFocus={() => sceneRef.current?.setHover(part.role)}
                onBlur={() => sceneRef.current?.setHover(null)}
              >
                <span className="bench-part__name">{part.title}</span>
                <span className="bench-part__role">
                  {part.quantity}× {roleLabel(part.role)}
                </span>
              </button>
              <span className="bench-part__price">{comingSoon ? null : !available ? <Txt id="home.build_unavailable" /> : price(part)}</span>
            </li>
          );
        })}
        <li
          className={`bench-part bench-part--byo${hot === 'video' ? ' is-hot' : ''}`}
          onMouseEnter={() => sceneRef.current?.setHover('video')}
          onMouseLeave={() => sceneRef.current?.setHover(null)}
        >
          <span className="bench-check bench-check--none" aria-hidden="true" />
          <button type="button" className="bench-part__open" onClick={() => setOpen('video')}>
            <span className="bench-part__name">Camera + VTX</span>
            <span className="bench-part__role">Not sold here: bring your own</span>
          </button>
          <span className="bench-part__price" />
        </li>
      </ul>
    </>
  ) : null;

  const mode = built || building ? 'built' : 'mat';
  const tipCopy = tip ? roleCopy(size, tip.role, partFor(build, tip.role)) : null;
  const tipPart = tip ? partFor(build, tip.role) : undefined;

  return (
    <>
      <section className="bench" aria-label="OpenDrone, the parts on the workbench">
        <div className="bench-stage" ref={stage} data-mode={mode} data-ready={ready ? '' : undefined} data-gl={can3D === false ? 'off' : undefined} data-open={open && can3D ? '' : undefined}>
          <div className="bench-host" ref={host} aria-hidden="true" />
          {can3D !== false && !ready ? <p className="bench-loading">Loading the {size}″ build</p> : null}

          {can3D === false && build ? (
            <div className="bench-flat" aria-hidden="true">
              {build.parts.map((p) => (
                <div key={p.sku} className={`bench-flat__item${selected.has(p.sku) ? '' : ' is-out'}`}>
                  {p.image ? <img src={shopifyImageUrl(p.image, 400)} alt="" loading="lazy" /> : <Package size={40} />}
                  <span>{p.title}</span>
                </div>
              ))}
            </div>
          ) : null}

          <header className="bench-head">
            <h1 className="bench-mark" aria-label="OpenDrone">
              <HeroWordmark progress={1} className="is-filled" />
            </h1>
            <p className="bench-line">
              Every part of the {size}″ build, laid out to scale. The boards and the frame are open hardware, every design file on GitHub.
            </p>
          </header>

          {tip && tipCopy && mode === 'mat' && !open ? (
            <div className={`bench-tip${tip.below ? ' is-below' : ''}`} style={{left: tip.x, top: tip.y}} role="status">
              <strong>{tipPart && tip.role === 'props' ? tipPart.title : tipCopy.title}</strong>
              {tipCopy.note ? <span className="bench-tip__note">{tipCopy.note}</span> : null}
              {tip.role === 'frame' && tip.label ? <span className="bench-tip__unit">{tip.label}</span> : null}
              <span className="bench-tip__price">
                {tip.role === 'video'
                  ? 'Not sold here'
                  : tipPart && price(tipPart)
                    ? `${price(tipPart)}${tipPart.quantity > 1 ? ` · ${tipPart.quantity}×` : ''}`
                    : comingSoon
                      ? 'Launching soon'
                      : ''}
                <em> · click for details</em>
              </span>
            </div>
          ) : null}

          <aside className="bench-panel" ref={panel} aria-label={`${size}-inch build`} inert={mode === 'built' && !phoneRef.current}>
            {open ? (
              detail(open)
            ) : (
              <>
                <div className="bench-panel__top">
                  {picker}
                  <h2 className="bench-title">
                    {size}″ <Txt id="home.build_title" fallback="build, parts only" />
                  </h2>
                  <Txt id="home.build_note" as="p" className="bench-note" />
                </div>
                {list}
                <div className="bench-panel__foot">
                  <p className="bench-hint">
                    Untick anything you already own.{can3D ? ' Point at a part on the mat for its story.' : ''}
                  </p>
                  {buyKit}
                  {can3D === false ? null : (
                    <button type="button" className="bench-build" onClick={() => doBuild(true)} disabled={!ready}>
                      Build it
                    </button>
                  )}
                </div>
              </>
            )}
          </aside>

          <div className="bench-cover" inert={mode !== 'built'}>
            <div className="bench-cover__bar">
              <span className="bench-cover__kit">
                {size}″ kit · {build?.parts.length ?? 0} parts
                {selection?.total != null && selection.currency ? ` · ${formatPrice(selection.total.toFixed(2), selection.currency)}` : ''}
              </span>
              <button type="button" className="bench-build" onClick={() => doBuild(false)}>
                Take it apart
              </button>
              {buyKit}
            </div>
            <p className="bench-cover__note">
              <Txt id="home.film_parts_only" fallback="Parts, not a ready-to-fly drone." />
            </p>
          </div>
        </div>
      </section>
      <div className="film-after bench-after">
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
