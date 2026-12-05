import {lazy, Suspense, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore} from 'react';
import {useRouteLoaderData} from 'react-router';
import type {loader as RootLoader} from '~/root';
import {Link} from '~/components/nav';
import {HeroWordmark} from '~/components/HeroWordmark';
import {HeroBuildGuide} from '~/components/HeroBuildGuide';
import {HeroBuildChoice} from '~/components/HeroBuildChoice';
import {HeroStackOffer} from '~/components/HeroStackOffer';
import {AddToCartButton} from '~/components/AddToCartButton';
import {Socials} from '~/components/Socials';
import {hasHardwareWebGL} from '~/components/hero/HomeFilm';
import {cartAddUrl, formatPrice} from '~/lib/catalog';
import type {HeroBuild, HeroBuildPart} from '~/lib/hero-build';
import {buildSizeFromSearch} from '~/lib/hero-airframes';
import type {PartKey} from './poses';
import type {Sheet, SheetFigure, SheetRow} from './types';

/*
 * "The spec sheet": the homepage hero as a printed product sheet. First paint
 * is HTML, CSS and one baked webp: no WebGL, no script needed to read or buy.
 * three.js loads only when a parts-index row opens on a desktop with a real
 * GPU, and renders only while its part is turning.
 */

const GITHUB_ORG = 'https://github.com/OpenDrone-hw';
const Turntable = lazy(() => import('./Turntable').then((m) => ({default: m.Turntable})));

const subscribeReduced = (cb: () => void) => {
  const mq = matchMedia('(prefers-reduced-motion: reduce)');
  mq.addEventListener('change', cb);
  return () => mq.removeEventListener('change', cb);
};
const useReducedMotion = () =>
  useSyncExternalStore(subscribeReduced, () => matchMedia('(prefers-reduced-motion: reduce)').matches, () => false);

const money = (amount: number, currency: string) => formatPrice(amount.toFixed(2), currency);

export function SpecSheet({sheets, heroBuilds, stackOffer}: {sheets: Sheet[]; heroBuilds: HeroBuild[]; stackOffer: boolean}) {
  const [size, setSize] = useState(sheets[0]?.size ?? '5');
  const [open, setOpen] = useState<PartKey | null>(null);
  const [hot, setHot] = useState<PartKey | null>(null);
  const [can3D, setCan3D] = useState(false);
  const reduced = useReducedMotion();
  const comingSoon = useRouteLoaderData<typeof RootLoader>('root')?.comingSoon ?? true;

  useEffect(() => {
    const q = new URLSearchParams(location.search);
    const asked = buildSizeFromSearch(location.search) ?? q.get('size');
    if (asked && sheets.some((s) => s.size === asked)) setSize(asked);
    const desk = matchMedia('(min-width: 900px) and (pointer: fine)').matches;
    setCan3D(q.has('forcegl') || (desk && hasHardwareWebGL()));
  }, [sheets]);

  const sheet = sheets.find((s) => s.size === size) ?? sheets[0];
  const kit = heroBuilds.find((b) => b.size === size) ?? null;
  const partFor = (row: SheetRow) => kit?.parts.find((p) => p.role === row.role) ?? null;
  const kitTotal =
    kit && !comingSoon && kit.parts.length && kit.parts.every((p) => p.price !== null)
      ? kit.parts.reduce((t, p) => t + (p.price ?? 0) * p.quantity, 0)
      : null;
  const rowRefs = useRef<Partial<Record<PartKey, HTMLLIElement | null>>>({});

  const openFromDrawing = (key: PartKey) => {
    setOpen(key);
    const el = rowRefs.current[key];
    if (el) {
      // scroll-margin-top keeps the target clear of the site header; the first
      // row lands with the index heading above it, never under the header.
      const target = el === el.parentElement?.firstElementChild ? (el.closest('.ed-index')?.querySelector('.ed-index__head') ?? el) : el;
      target.scrollIntoView({block: 'start', behavior: reduced ? 'instant' : 'smooth'});
      el.querySelector('button')?.focus({preventScroll: true});
    }
  };
  const toKit = (e: React.MouseEvent) => {
    e.preventDefault();
    const el = document.getElementById('ed-kit');
    if (!el) return;
    el.scrollIntoView({block: 'start', behavior: reduced ? 'instant' : 'smooth'});
    el.querySelector<HTMLElement>('h2')?.focus({preventScroll: true});
  };

  if (!sheet) return null;
  const openCount = sheet.rows.filter((r) => r.open).length;

  return (
    <div className="ed" data-size={sheet.size}>
      {/* The first screen: strip, plate and figures, sized to the viewport. */}
      <div className="ed-first">
      {/* ------------------------------------------------ masthead strip */}
      <header className="ed-strip" aria-label="Spec sheet">
        <span className="ed-strip__id">OD-{sheet.size.padStart(2, '0')} / Spec sheet</span>
        <span className="ed-strip__name">{sheet.kind}</span>
        <span className="ed-strip__proof">
          CERN-OHL-S 2.0 <i aria-hidden="true">/</i> KiCad <i aria-hidden="true">/</i>{' '}
          <a href={GITHUB_ORG} target="_blank" rel="noopener noreferrer">
            GitHub<span aria-hidden="true"> ↗</span>
          </a>
        </span>
        <div className="ed-picker" role="group" aria-label="Drone">
          {sheets.map((s) => (
            <button
              key={s.size}
              type="button"
              aria-pressed={s.size === size}
              className={s.size === size ? 'is-on' : undefined}
              onClick={() => {
                setSize(s.size);
                setOpen(null);
              }}
            >
              {s.label}
            </button>
          ))}
        </div>
      </header>

      {/* ------------------------------------------------ hero plate */}
      <section className="ed-hero" key={sheet.size}>
        <div className="ed-hero__text">
          <h1 className="ed-mark" aria-label={`OpenDrone: the parts for a ${sheet.size} inch freestyle`}>
            <span className="ed-mark__clip">
              <HeroWordmark progress={1} className="is-filled" />
            </span>
            <span className="ed-sub" aria-hidden="true">
              <span className="ed-line">
                <span>The parts for a {sheet.size}″ freestyle.</span>
              </span>
            </span>
          </h1>
          <p className="ed-lede">
            Flight controller, ESC, receiver, motors and frame. {openCount} of {sheet.rows.length} are open hardware, every file on GitHub; the
            motors are OEM.
          </p>
          <div className="ed-cta">
            <a href="#ed-kit" className="ed-btn" onClick={toKit}>
              <span>Get the {sheet.size}″ kit</span>
              <span className="ed-btn__meta">
                {kit ? `${kit.parts.length} parts` : null}
                {kitTotal !== null && kit?.parts[0] ? ` · ${money(kitTotal, kit.parts[0].currency)}` : null}
              </span>
            </a>
            {comingSoon ? (
              <Link prefetch="intent" to="/newsletter" className="ed-link">
                Get launch news<span aria-hidden="true"> →</span>
              </Link>
            ) : (
              <Link prefetch="intent" to="/products" className="ed-link">
                All parts<span aria-hidden="true"> →</span>
              </Link>
            )}
          </div>
          <p className="ed-note">Parts, not a ready-to-fly drone.{comingSoon ? ' Not on sale yet: launch news first.' : ''}</p>
        </div>

        <CoverPlate sheet={sheet} hot={hot} setHot={setHot} onPick={openFromDrawing} />
      </section>

      {/* ------------------------------------------------ figures */}
      <dl className="ed-figures" key={`f${sheet.size}`}>
        {sheet.figures.map((f) => (
          <div key={f.label} className="ed-figure">
            <dt>{f.label}</dt>
            <dd>
              <CountUp figure={f} reduced={reduced} />
            </dd>
          </div>
        ))}
      </dl>
      </div>

      {/* ------------------------------------------------ parts index */}
      <section className="ed-index" aria-labelledby="ed-index-title">
        <div className="ed-index__head">
          <h2 id="ed-index-title">Parts index</h2>
          <p>Open a part for its facts, its files and its buy button.</p>
        </div>
        <ol className="ed-rows">
          {sheet.rows.map((row) => (
            <Row
              key={`${sheet.size}-${row.key}`}
              ref={(el) => {
                rowRefs.current[row.key] = el;
              }}
              row={row}
              model={sheet.model}
              part={partFor(row)}
              addUrl={kit?.addUrl ?? ''}
              comingSoon={comingSoon}
              open={open === row.key}
              hot={hot === row.key}
              can3D={can3D && !reduced}
              onToggle={() => setOpen((o) => (o === row.key ? null : row.key))}
              onHot={(on) => setHot(on ? row.key : null)}
            />
          ))}
        </ol>
      </section>

      {/* ------------------------------------------------ open source */}
      <OpenProof sheet={sheet} />

      {/* ------------------------------------------------ the kit */}
      <section className="ed-kit" id="ed-kit" aria-labelledby="ed-kit-title">
        <div className="ed-kit__head">
          <span className="ed-kicker">06 / The kit</span>
          <h2 id="ed-kit-title" tabIndex={-1}>
            Everything for the {sheet.size}″, in one cart.
          </h2>
          <p>Every part of the {sheet.size}″ build at the quantity one quad needs. Untick what you already own.</p>
        </div>
        <div className="ed-kit__card hero-buy--guide">
          {kit ? (
            kit.choice ? (
              <HeroBuildChoice key={kit.id} build={kit} />
            ) : (
              <>
                <HeroStackOffer key={`${kit.id}-stack`} build={kit} show={stackOffer} />
                <HeroBuildGuide key={kit.id} build={kit} />
              </>
            )
          ) : (
            <Link to="/products" className="ed-link">
              Browse parts<span aria-hidden="true"> →</span>
            </Link>
          )}
        </div>
      </section>

      <div className="ed-after">
        <Socials />
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ cover */

function CoverPlate({sheet, hot, setHot, onPick}: {sheet: Sheet; hot: PartKey | null; setHot: (k: PartKey | null) => void; onPick: (k: PartKey) => void}) {
  const cover = sheet.cover;
  if (!cover) return <div className="ed-plate-wrap" />;
  const d = cover.drawing;
  const W = 1000;
  const H = (W * cover.h) / cover.w;
  const X = (p: [number, number]) => p[0] * W;
  const Y = (p: [number, number]) => p[1] * H;
  const wb = d.wheelbase;
  const figureWb = sheet.figures.find((f) => f.unit === 'mm');
  // Extension lines run from each motor axis a little past the dimension line.
  const past = (from: [number, number], to: [number, number], k = 0.04): [number, number] => [to[0] + (to[0] - from[0]) * k, to[1] + (to[1] - from[1]) * k];
  let label: {x: number; y: number; angle: number} | null = null;
  if (wb) {
    const ang = (Math.atan2(Y(wb.b2) - Y(wb.a2), X(wb.b2) - X(wb.a2)) * 180) / Math.PI;
    // Text sits on the side of the line away from the craft, along the
    // extension lines' direction.
    const ex = X(wb.a2) - X(wb.a);
    const ey = Y(wb.a2) - Y(wb.a);
    const el = Math.hypot(ex, ey) || 1;
    label = {x: (X(wb.a2) + X(wb.b2)) / 2 + (ex / el) * 11, y: (Y(wb.a2) + Y(wb.b2)) / 2 + (ey / el) * 11, angle: ang};
  }
  const rowOf = (k: PartKey) => sheet.rows.find((r) => r.key === k);
  return (
    <div className="ed-plate-wrap">
      <figure className="ed-plate">
        <img
          className="ed-plate__img"
          src={cover.src}
          srcSet={`${cover.srcHalf} 1200w, ${cover.src} 2400w`}
          sizes="(min-width: 900px) 62vw, 100vw"
          width={cover.w}
          height={cover.h}
          alt={`${sheet.name}, assembled, seen from above the front corner. Render from the CAD files.`}
          fetchPriority="high"
          decoding="async"
        />
        <div className="ed-plate__sheen" style={{maskImage: `url(${cover.srcHalf})`, WebkitMaskImage: `url(${cover.srcHalf})`}} aria-hidden="true" />
        <svg className="ed-draw" viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
          <defs>
            <marker id="ed-arrow" viewBox="0 0 10 10" refX="10" refY="5" markerWidth="9" markerHeight="9" orient="auto-start-reverse" markerUnits="userSpaceOnUse">
              <path d="M0,1.5 L10,5 L0,8.5 z" />
            </marker>
          </defs>
          {wb && label ? (
            <g className="ed-draw__dim">
              <line className="ed-draw__ext" x1={X(wb.a)} y1={Y(wb.a)} x2={X(past(wb.a, wb.a2))} y2={Y(past(wb.a, wb.a2))} pathLength={1} />
              <line className="ed-draw__ext" x1={X(wb.b)} y1={Y(wb.b)} x2={X(past(wb.b, wb.b2))} y2={Y(past(wb.b, wb.b2))} pathLength={1} />
              <line className="ed-draw__line" x1={X(wb.a2)} y1={Y(wb.a2)} x2={X(wb.b2)} y2={Y(wb.b2)} markerStart="url(#ed-arrow)" markerEnd="url(#ed-arrow)" pathLength={1} />
              <circle cx={X(wb.a)} cy={Y(wb.a)} r={2.4} />
              <circle cx={X(wb.b)} cy={Y(wb.b)} r={2.4} />
              <text x={label.x} y={label.y} textAnchor="middle" dominantBaseline="middle" transform={`rotate(${label.angle} ${label.x} ${label.y})`}>
                {figureWb ? figureWb.value : wb.mm} mm wheelbase
              </text>
            </g>
          ) : null}
          {d.prop ? (
            <g className="ed-draw__prop">
              <polygon points={d.prop.points.map((p) => `${X(p).toFixed(1)},${Y(p).toFixed(1)}`).join(' ')} />
            </g>
          ) : null}
          {d.callouts.map((c) => (
            <g key={c.key} className={`ed-draw__call${hot === c.key ? ' is-hot' : ''}`}>
              <polyline points={[c.at, c.elbow ?? c.label, c.label].map((p) => `${X(p).toFixed(1)},${Y(p).toFixed(1)}`).join(' ')} />
              <circle className="ed-draw__dot" cx={X(c.at)} cy={Y(c.at)} r={2.4} />
            </g>
          ))}
        </svg>
        {/* Balloons are real buttons: each opens its row in the index. */}
        {d.callouts.map((c) => {
          const row = rowOf(c.key);
          if (!row) return null;
          return (
            <button
              key={c.key}
              type="button"
              className={`ed-balloon${hot === c.key ? ' is-hot' : ''}`}
              style={{left: `${c.label[0] * 100}%`, top: `${c.label[1] * 100}%`}}
              onMouseEnter={() => setHot(c.key)}
              onMouseLeave={() => setHot(null)}
              onFocus={() => setHot(c.key)}
              onBlur={() => setHot(null)}
              onClick={() => onPick(c.key)}
              aria-label={`${row.no} ${row.label}: ${row.title}`}
            >
              <span className="ed-balloon__no">{row.no}</span>
              <span className="ed-balloon__name">{row.label}</span>
            </button>
          );
        })}
        {d.prop ? (
          <span className="ed-plate__propnote" style={{left: `${d.prop.label[0] * 100}%`, top: `${d.prop.label[1] * 100}%`}}>
            {sheet.size}″ props
          </span>
        ) : null}
      </figure>
      <p className="ed-plate__cap">
        <span>Fig. 1</span> {sheet.name}, as built. Video system shown for scale, not sold here.
      </p>
    </div>
  );
}

/* --------------------------------------------------------------- count up */

function CountUp({figure, reduced}: {figure: SheetFigure; reduced: boolean}) {
  const el = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const node = el.current;
    if (!node || reduced) return;
    const target = figure.value;
    let raf = 0;
    let start = 0;
    const dur = 1100;
    const ease = (x: number) => 1 - Math.pow(1 - x, 4);
    const tick = (t: number) => {
      if (!start) start = t;
      const k = Math.min(1, (t - start) / dur);
      node.textContent = (target * ease(k)).toFixed(figure.decimals);
      if (k < 1) raf = requestAnimationFrame(tick);
    };
    const io = new IntersectionObserver(
      ([e]) => {
        if (!e.isIntersecting) return;
        io.disconnect();
        node.textContent = (0).toFixed(figure.decimals);
        raf = requestAnimationFrame(tick);
      },
      {threshold: 0.6},
    );
    io.observe(node);
    return () => {
      io.disconnect();
      cancelAnimationFrame(raf);
    };
  }, [figure, reduced]);
  return (
    <>
      <span ref={el} className="ed-figure__n">
        {figure.value.toFixed(figure.decimals)}
      </span>
      <span className="ed-figure__u">{figure.unit}</span>
    </>
  );
}

/* -------------------------------------------------------------------- row */

type RowProps = {
  row: SheetRow;
  model: string;
  part: HeroBuildPart | null;
  addUrl: string;
  comingSoon: boolean;
  open: boolean;
  hot: boolean;
  can3D: boolean;
  onToggle: () => void;
  onHot: (on: boolean) => void;
  ref: React.Ref<HTMLLIElement>;
};

function Row({row, model, part, addUrl, comingSoon, open, hot, can3D, onToggle, onHot, ref}: RowProps) {
  const id = useId();
  // The 3D stays mounted until the row has finished closing.
  const [live, setLive] = useState(open);
  useEffect(() => {
    if (open) {
      setLive(true);
      return;
    }
    const t = setTimeout(() => setLive(false), 750);
    return () => clearTimeout(t);
  }, [open]);
  const qty = part?.quantity ?? 1;
  const unit = part && part.price !== null && !comingSoon ? part.price : null;
  const total = unit !== null ? unit * qty : null;
  return (
    <li ref={ref} className={`ed-row${open ? ' is-open' : ''}${hot ? ' is-hot' : ''}`} onMouseEnter={() => onHot(true)} onMouseLeave={() => onHot(false)}>
      <h3 className="ed-row__h">
        <button type="button" aria-expanded={open} aria-controls={`${id}-p`} id={`${id}-b`} onClick={onToggle} className="ed-row__btn">
          <span className="ed-row__no">{row.no}</span>
          <span className="ed-row__label">{row.label}</span>
          <span className="ed-row__title">{row.title}</span>
          <span className="ed-row__note">{row.note}</span>
          <span className={`ed-row__tag${row.open ? '' : ' is-oem'}`}>{row.open ? 'Open hardware' : 'OEM, not open'}</span>
          <span className="ed-row__price">{total !== null && part ? (qty > 1 ? `${qty} × ${money(unit!, part.currency)}` : money(total, part.currency)) : ''}</span>
          <span className="ed-row__icon" aria-hidden="true" />
        </button>
      </h3>
      <div className="ed-row__panel" id={`${id}-p`} role="region" aria-labelledby={`${id}-b`} inert={!open}>
        <div className="ed-row__clip">
          <div className="ed-row__body">
            <figure className="ed-row__media">
              {row.still ? (
                <img
                  src={row.still.srcHalf}
                  srcSet={`${row.still.srcHalf} 600w, ${row.still.src} 1200w`}
                  sizes="(min-width: 900px) 34vw, 90vw"
                  width={row.still.w}
                  height={row.still.h}
                  alt={`${row.title}, render from the design files`}
                  loading="lazy"
                  decoding="async"
                />
              ) : null}
              {can3D && live && row.still ? (
                <Suspense fallback={null}>
                  <Turntable model={model} part={row.key} active={open} label={row.title} />
                </Suspense>
              ) : null}
              <figcaption>
                <span>Fig. {row.no}</span> {row.title}
                {can3D ? <em> · drag to turn</em> : null}
              </figcaption>
            </figure>
            <div className="ed-row__copy">
              {row.headline ? <p className="ed-row__headline">{row.headline}</p> : null}
              {row.pitch ? <p className="ed-row__pitch">{row.pitch}</p> : null}
              {row.features.length ? (
                <ol className="ed-row__features">
                  {row.features.map((f) => (
                    <li key={f.title}>
                      <strong>{f.title}</strong>
                      <span>{f.detail}</span>
                    </li>
                  ))}
                </ol>
              ) : null}
              <dl className="ed-row__facts">
                {row.open ? (
                  <>
                    <div>
                      <dt>Licence</dt>
                      <dd>CERN-OHL-S 2.0</dd>
                    </div>
                    {row.source ? (
                      <div>
                        <dt>Source</dt>
                        <dd>{row.source}</dd>
                      </div>
                    ) : null}
                    {row.oshwa ? (
                      <div>
                        <dt>OSHWA</dt>
                        <dd>{row.oshwa}</dd>
                      </div>
                    ) : null}
                  </>
                ) : (
                  <div className="ed-row__closed">
                    <dt>Design</dt>
                    <dd>{row.closedNote}</dd>
                  </div>
                )}
                {row.firmware ? (
                  <div>
                    <dt>Firmware</dt>
                    <dd>
                      <a href={row.firmware.url} target="_blank" rel="noopener noreferrer">
                        {row.firmware.name}
                      </a>
                    </dd>
                  </div>
                ) : null}
                {row.repo ? (
                  <div>
                    <dt>Files</dt>
                    <dd>
                      <a href={row.repo} target="_blank" rel="noopener noreferrer">
                        {row.repo.replace('https://github.com/', 'github.com/')}
                        <span aria-hidden="true"> ↗</span>
                      </a>
                    </dd>
                  </div>
                ) : null}
              </dl>
              <div className="ed-row__buy">
                {comingSoon ? (
                  <Link prefetch="intent" to="/newsletter" className="ed-btn ed-btn--small">
                    Get launch news
                  </Link>
                ) : part && part.available && total !== null && addUrl ? (
                  <AddToCartButton
                    href={cartAddUrl(addUrl, [{sku: part.sku, quantity: qty}])}
                    product={part.handle}
                    placement="home_film"
                    className="ed-btn ed-btn--small"
                    compactError
                    revenue={{amount: total, currency: part.currency}}
                  >
                    Add {qty > 1 ? `${qty} ` : ''}to cart · {money(total, part.currency)}
                  </AddToCartButton>
                ) : part ? (
                  <span className="ed-row__out">Unavailable</span>
                ) : null}
                {part ? (
                  <Link prefetch="intent" to={part.url} className="ed-link">
                    Product page<span aria-hidden="true"> →</span>
                  </Link>
                ) : row.handle ? (
                  <Link prefetch="intent" to={`/products/${row.handle}`} className="ed-link">
                    Product page<span aria-hidden="true"> →</span>
                  </Link>
                ) : null}
                {qty > 1 ? <span className="ed-row__qty">{qty} per quad</span> : null}
              </div>
            </div>
          </div>
        </div>
      </div>
    </li>
  );
}

/* ------------------------------------------------------------ open source */

function OpenProof({sheet}: {sheet: Sheet}) {
  const firmware = useMemo(() => [...new Map(sheet.rows.filter((r) => r.firmware).map((r) => [r.firmware!.name, r.firmware!])).values()], [sheet]);
  return (
    <section className="ed-open" aria-labelledby="ed-open-title">
      <span className="ed-kicker">Open source</span>
      <h2 id="ed-open-title" className="ed-open__title">
        <span>Inspect it.</span> <span>Fix it.</span> <span className="is-gold">Fork it.</span>
      </h2>
      <div className="ed-open__grid">
        <div className="ed-open__cell">
          <span className="ed-open__k">Licence</span>
          <span className="ed-open__v">CERN-OHL-S 2.0</span>
          <p>Build it, change it, sell it. Strongly reciprocal: whoever ships a modified version publishes its sources under the same licence.</p>
        </div>
        <div className="ed-open__cell">
          <span className="ed-open__k">Source</span>
          <span className="ed-open__v">KiCad 10</span>
          <p>Schematic, board and BOM for every board; STEP files and PDF drawings for the frame.</p>
        </div>
        <div className="ed-open__cell">
          <span className="ed-open__k">Firmware</span>
          <span className="ed-open__v">{firmware.map((f) => f.name).join(', ')}</span>
          <p>Firmware you already know, all three open-source projects, flashed with their own tools.</p>
        </div>
      </div>
      <ul className="ed-repos" aria-label={`Repositories for the ${sheet.size}″ build`}>
        {sheet.rows.map((r) =>
          r.open ? (
            <li key={r.key}>
              <span className="ed-repos__no">{r.no}</span>
              <span className="ed-repos__name">{r.title}</span>
              <span className="ed-repos__uid">{r.oshwa ? `OSHWA ${r.oshwa}` : ''}</span>
              {r.repo ? (
                <a href={r.repo} target="_blank" rel="noopener noreferrer">
                  {r.repo.replace('https://github.com/', '')}
                  <span aria-hidden="true"> ↗</span>
                </a>
              ) : (
                <span />
              )}
            </li>
          ) : (
            <li key={r.key} className="is-oem">
              <span className="ed-repos__no">{r.no}</span>
              <span className="ed-repos__name">{r.title}</span>
              <span className="ed-repos__uid">OEM</span>
              <span>Not an open design</span>
            </li>
          ),
        )}
      </ul>
      <a className="ed-btn ed-btn--ghost" href={GITHUB_ORG} target="_blank" rel="noopener noreferrer">
        github.com/OpenDrone-hw<span aria-hidden="true"> ↗</span>
      </a>
    </section>
  );
}
