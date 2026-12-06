import {Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore} from 'react';
import {useRouteLoaderData} from 'react-router';
import type {loader as RootLoader} from '~/root';
import {Link} from '~/components/nav';
import {Txt} from '~/components/Txt';
import {HeroWordmark} from '~/components/HeroWordmark';
import {HeroBuildGuide} from '~/components/HeroBuildGuide';
import {HeroBuildChoice} from '~/components/HeroBuildChoice';
import {AddToCartButton} from '~/components/AddToCartButton';
import {SceneErrorBoundary} from '~/components/SceneErrorBoundary';
import {Socials} from '~/components/Socials';
import {CommunitySection} from '~/components/Discord';
import {OpenHardwareLedger} from '~/components/MobileHome';
import {hasHardwareWebGL} from '~/components/hero/HomeFilm';
import {HERO_AIRFRAMES, DEFAULT_HERO_SIZE, buildSizeFromSearch} from '~/lib/hero-airframes';
import {cartAddUrl, formatPrice} from '~/lib/catalog';
import type {HeroBuild, HeroBuildPart} from '~/lib/hero-build';
import type {BuildRole} from '~/lib/build-recommendations';
import type {DiscordCounts} from '~/lib/discord-community';
import {STOPS, RAIL} from './stops';
import {copyFor} from './copy';
import './signal.css';

/*
 * "From stick to thrust": the page around the signal film. One tall section
 * holds a sticky stage; the page snaps one stop per gesture (one stop per
 * viewport of scroll), and the scene follows on a spring. Overlay budget: the
 * brand cover on the first stop; then one caption per stop (what this step
 * does, the real parts doing it, a buy action for that part), the signal rail
 * along the bottom and the kit pill; the kit beside the rebuilt drone at the
 * end. Phones, reduced motion and no-GPU desktops get the same story as a
 * still, readable column (SignalColumn).
 */

const SignalScene = lazy(() => import('./SignalScene').then((m) => ({default: m.SignalScene})));
const GITHUB_ORG = 'https://github.com/OpenDrone-hw';
const PHONE_QUERY = '(max-width: 768px), (max-height: 500px) and (orientation: landscape)';

const subscribeMq = (q: string) => (cb: () => void) => {
  const mq = matchMedia(q);
  mq.addEventListener('change', cb);
  return () => mq.removeEventListener('change', cb);
};
const subReduced = subscribeMq('(prefers-reduced-motion: reduce)');
const subPhone = subscribeMq(PHONE_QUERY);

function useKit(heroBuilds: HeroBuild[], size: string) {
  return useMemo(() => heroBuilds.find((b) => b.size === size) ?? null, [heroBuilds, size]);
}
const partFor = (kit: HeroBuild | null, role?: BuildRole) => (role && kit ? kit.parts.find((p) => p.role === role) ?? null : null);

/** The buy action for one part: launch news while the shop is closed. */
function BuyRow({part, kit, comingSoon, label}: {part: HeroBuildPart | null; kit: HeroBuild | null; comingSoon: boolean; label: string}) {
  if (!part) return null;
  const qty = part.quantity;
  const total = part.price != null ? part.price * qty : null;
  return (
    <div className="film-caption__buy sig-buy">
      {comingSoon ? (
        <Link prefetch="intent" to="/newsletter" className="film-caption__add">
          <Txt id="home.build_notify" fallback="Get launch news" />
        </Link>
      ) : part.available && total !== null && kit?.addUrl ? (
        <AddToCartButton
          href={cartAddUrl(kit.addUrl, [{sku: part.sku, quantity: qty}])}
          product={part.handle}
          placement="home_film"
          className="film-caption__add"
          compactError
          revenue={{amount: total, currency: part.currency}}
        >
          {qty > 1 ? `Add ${qty}` : 'Add'}
          <span className="film-caption__price">{formatPrice(total.toFixed(2), part.currency)}</span>
        </AddToCartButton>
      ) : (
        <span className="film-caption__out">
          <Txt id="home.build_unavailable" fallback="Unavailable" />
        </span>
      )}
      <Link prefetch="intent" className="film-caption__link" to={part.url} aria-label={`View ${part.title}`}>
        {label}
        <span aria-hidden="true"> →</span>
      </Link>
    </div>
  );
}

function Kit({build}: {build: HeroBuild | null}) {
  if (!build)
    return (
      <Link to="/products" className="film-link">
        <Txt id="home.build_browse" fallback="Browse parts" />
      </Link>
    );
  return build.choice ? <HeroBuildChoice key={build.id} build={build} /> : <HeroBuildGuide key={build.id} build={build} />;
}

export function SignalHero({
  heroBuilds,
  discord,
}: {
  heroBuilds: HeroBuild[];
  discord: Promise<DiscordCounts | null>;
}) {
  const section = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<string>(DEFAULT_HERO_SIZE);
  const [can3D, setCan3D] = useState<boolean | null>(null);
  const [forceStatic, setForceStatic] = useState(false);
  const [testHook, setTestHook] = useState(false);
  const [active, setActive] = useState(0);
  const reduced = useSyncExternalStore(subReduced, () => matchMedia('(prefers-reduced-motion: reduce)').matches, () => false);
  const phone = useSyncExternalStore(subPhone, () => matchMedia(PHONE_QUERY).matches, () => false);
  const comingSoon = useRouteLoaderData<typeof RootLoader>('root')?.comingSoon ?? true;
  const kit = useKit(heroBuilds, size);
  const model = `od${size}`;

  useEffect(() => {
    const q = new URLSearchParams(location.search);
    setCan3D(q.has('forcegl') || hasHardwareWebGL());
    setForceStatic(q.has('static'));
    setTestHook(q.has('herotest'));
    const asked = buildSizeFromSearch(location.search);
    if (asked) setSize(asked);
  }, []);

  const film = can3D === true && !reduced && !phone && !forceStatic;
  // One stop per gesture: the page snaps while the film is on screen.
  useEffect(() => {
    if (!film) return;
    document.documentElement.classList.add('sig-snap');
    return () => document.documentElement.classList.remove('sig-snap');
  }, [film]);

  const toStop = useCallback((i: number, instant = false) => {
    const sec = section.current;
    if (!sec) return;
    const top = sec.getBoundingClientRect().top + scrollY + i * innerHeight;
    scrollTo({top, behavior: instant ? ('instant' as ScrollBehavior) : 'smooth'});
  }, []);
  const endHeading = useRef<HTMLHeadingElement>(null);
  const goToKit = (e: React.MouseEvent) => {
    e.preventDefault();
    endHeading.current?.focus({preventScroll: true});
    toStop(STOPS.length - 1);
  };

  const kitTotal =
    kit && !comingSoon && kit.parts.length && kit.parts.every((p) => p.price !== null)
      ? kit.parts.reduce((t, p) => t + (p.price ?? 0) * p.quantity, 0)
      : null;
  const sizeLabel = HERO_AIRFRAMES.find((a) => a.key === size)?.label ?? size;

  const picker = (cls: string) => (
    <div className={cls} role="group" aria-label="Drone">
      {HERO_AIRFRAMES.map((a) => (
        <button key={a.key} type="button" className={`film-size${a.key === size ? ' is-active' : ''}`} aria-pressed={a.key === size} onClick={() => setSize(a.key)}>
          {a.label}
        </button>
      ))}
    </div>
  );

  const actions = (
    <div className="film-open__actions">
      {comingSoon ? (
        <Link prefetch="intent" to="/newsletter" className="film-btn">
          <Txt id="home.build_notify" fallback="Get launch news" />
        </Link>
      ) : null}
      <a href="#build" className={comingSoon ? 'film-link' : 'film-btn'} onClick={film ? goToKit : undefined}>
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

  if (can3D !== null && !film) {
    return (
      <>
        <SignalColumn model={model} kit={kit} comingSoon={comingSoon} picker={picker('sig-col__sizes')} actions={actions} />
        {after}
      </>
    );
  }

  const captionStops = STOPS.map((s, i) => ({s, i, c: copyFor(model, s.id)})).filter((x) => x.c);
  const railOn = active > 0 && active < STOPS.length - 1;

  return (
    <>
      <div className="film sig-film" ref={section} style={{height: `${STOPS.length * 100}vh`}} data-open="">
        {STOPS.map((s, i) => (
          <div key={s.id} className="sig-snap-pt" style={{top: `${i * 100}vh`}} aria-hidden="true" />
        ))}
        <a href="#build" className="film-skip" onClick={goToKit}>
          <Txt id="home.film_skip" fallback="Skip to the parts list" />
        </a>
        <div className="film-stage">
          <div className="film-traces sig-traces" aria-hidden="true" />
          <div className="film-vignette" aria-hidden="true" />
          <div className={`sig-scrim${active > 0 && active < STOPS.length - 1 ? ' is-on' : ''}`} aria-hidden="true" />
          {can3D ? (
            <SceneErrorBoundary onError={() => setCan3D(false)} fallback={null}>
              <Suspense fallback={null}>
                <SignalScene key={model} model={model} section={section} onStop={setActive} onFailed={() => setCan3D(false)} test={testHook} />
              </Suspense>
            </SceneErrorBoundary>
          ) : null}

          <div className="film-open sig-open">
            <h1 className="film-open__mark" aria-label="OpenDrone">
              <HeroWordmark progress={1} className="is-filled" />
            </h1>
            <div className="sig-sub">
              <p className="film-open__line">Open-source drone parts, designed in Belgium.</p>
              <button type="button" className="sig-cue" onClick={() => toStop(1)}>
                <span className="sig-cue__dot" aria-hidden="true" />
                From stick to thrust: follow one signal through the drone
                <span aria-hidden="true"> ↓</span>
              </button>
            </div>
            {picker('film-open__sizes')}
            {actions}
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

          {captionStops.map(({s, i, c}) => {
            const on = i === active;
            const part = partFor(kit, s.role);
            return (
              <section key={s.id} className={`sig-caption${on ? ' is-on' : ''}`} aria-hidden={!on} inert={!on} aria-label={c!.headline}>
                <p className="film-caption__eyebrow">{c!.eyebrow}</p>
                <h2 className="sig-caption__title">{c!.headline}</h2>
                <p className="sig-caption__line">{c!.line}</p>
                {c!.chips?.length ? (
                  <ul className="sig-chips">
                    {c!.chips.map((chip, j) => (
                      <li key={chip} style={{'--i': j} as React.CSSProperties}>
                        {chip}
                      </li>
                    ))}
                  </ul>
                ) : null}
                {c!.note ? <p className="film-caption__note">{c!.note}</p> : null}
                <BuyRow part={part} kit={kit} comingSoon={comingSoon} label="See the product" />
              </section>
            );
          })}

          <nav className={`sig-rail${railOn ? ' is-on' : ''}`} aria-label="Signal path">
            <ol>
              {RAIL.map(({i, s}) => {
                const state = i === active ? 'is-here' : i < active ? 'is-past' : '';
                return (
                  <li key={s.id} className={state}>
                    <button type="button" onClick={() => toStop(i)} aria-current={i === active ? 'step' : undefined}>
                      <span className="sig-rail__dot" aria-hidden="true" />
                      <span className="sig-rail__label">{s.rail}</span>
                    </button>
                  </li>
                );
              })}
            </ol>
          </nav>

          <a href="#build" className="film-kit" onClick={goToKit}>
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

          <div className="film-end sig-end" id="build">
            <p className="film-caption__eyebrow">The whole path, in one box of parts</p>
            <h2 className="film-end__title" ref={endHeading} tabIndex={-1}>
              Build the {sizeLabel}.
            </h2>
            <p className="sig-end__line">Every board you just followed is open hardware: schematics, layouts and firmware on GitHub. Parts, not a ready-to-fly drone.</p>
            {picker('film-end__sizes')}
            <div className={`film-end__kit hero-buy--guide${comingSoon ? ' sig-soon' : ''}`}>
              <Kit build={kit} />
            </div>
          </div>
        </div>
      </div>
      {after}
    </>
  );
}

/*
 * The still version: the same stops as a column, joined by one gold line. For
 * phones, reduced motion and desktops without a hardware GPU. Board renders
 * stand in for the 3D boards; the motor and props show their shop pictures.
 */
/** Stills rendered from the film for the column layout (public/hero-lab/signal). */
const STILL_MODELS = new Set(['od5', 'od3']);
const STILL_STOPS = new Set(['open', 'link', 'crsf', 'gyro', 'dshot', 'phase', 'thrust']);
const still = (model: string, id: string) => (STILL_MODELS.has(model) && STILL_STOPS.has(id) ? `/hero-lab/signal/${model}-${id}.webp` : null);

function SignalColumn({model, kit, comingSoon, picker, actions}: {model: string; kit: HeroBuild | null; comingSoon: boolean; picker: React.ReactNode; actions: React.ReactNode}) {
  const stops = STOPS.map((s) => ({s, c: copyFor(model, s.id)})).filter((x) => x.c && x.s.id !== 'xray');
  const intro = copyFor(model, 'xray');
  return (
    <div className="sig-col">
      <header className="sig-col__head">
        <h1 className="sig-col__mark" aria-label="OpenDrone">
          <HeroWordmark progress={1} className="is-filled" />
        </h1>
        <p className="film-open__line">Open-source drone parts, designed in Belgium.</p>
        {still(model, 'open') ? <img className="sig-col__hero" src={still(model, 'open')!} alt="The assembled drone, seen from above at the front corner" width={900} height={720} fetchPriority="high" /> : null}
        {picker}
        {actions}
        <Txt id="home.film_parts_only" as="p" className="film-open__note" fallback="Parts, not a ready-to-fly drone." />
      </header>
      {intro ? (
        <div className="sig-col__intro">
          <p className="film-caption__eyebrow">From stick to thrust</p>
          <h2 className="sig-caption__title">{intro.headline}</h2>
          <p className="sig-caption__line">{intro.line}</p>
        </div>
      ) : null}
      <ol className="sig-col__path">
        {stops.map(({s, c}) => {
          const part = partFor(kit, s.role);
          const img = still(model, s.id) ?? (c!.board ? `/boards/${c!.board}/front-w528.webp` : (s.id === 'phase' || s.id === 'thrust') && part?.image ? part.image : null);
          return (
            <li key={s.id} className="sig-col__stop">
              <span className="sig-col__node" aria-hidden="true" />
              <p className="film-caption__eyebrow">{c!.eyebrow}</p>
              <h2 className="sig-caption__title">{c!.headline}</h2>
              <p className="sig-caption__line">{c!.line}</p>
              {c!.chips?.length ? (
                <ul className="sig-chips">
                  {c!.chips.map((chip) => (
                    <li key={chip}>{chip}</li>
                  ))}
                </ul>
              ) : null}
              {c!.note ? <p className="film-caption__note">{c!.note}</p> : null}
              {img ? <img className="sig-col__img" src={img} alt={`${c!.eyebrow}: ${c!.headline}`} loading="lazy" decoding="async" /> : null}
              <BuyRow part={part} kit={kit} comingSoon={comingSoon} label="See the product" />
            </li>
          );
        })}
      </ol>
      <div className={`sig-col__kit hero-buy--guide${comingSoon ? ' sig-soon' : ''}`} id="build">
        <h2 className="film-end__title">The whole path, in one box of parts.</h2>
        <Kit build={kit} />
      </div>
    </div>
  );
}
