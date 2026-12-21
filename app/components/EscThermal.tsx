import {useEffect, useId, useMemo, useRef, useState} from 'react';
import t2020 from '~/data/esc-thermal/OpenESC-20x20.json';
import t3030 from '~/data/esc-thermal/OpenESC-30x30.json';
import source from '~/data/esc-thermal/source.json';
import {
  SPECTRUM,
  cellChoices,
  connectionAllows3d,
  coolingLabel,
  estimate,
  findCase,
  firstLimited,
  glowDiameter,
  glowStops,
  heatRgb,
  initialAmps,
  rgbCss,
  tickAmps,
  verdict,
  type ThermalTable,
} from '~/lib/esc-thermal';
import type {ThermalScene} from '~/lib/esc-thermal-scene';
import {usePrefersReducedMotion} from '~/lib/use-media-query';
import '~/styles/esc-thermal.css';

/**
 * "How hot does it get?": the OpenESC thermal estimate on the product page,
 * ported from the OpenDrone-Tools widget (demo/widget). The tables and models
 * are that repository's, copied by scripts/sync-esc-thermal.mjs.
 *
 * The board is the page's selected Model. It opens as the board art with a
 * heat glow drawn on a canvas; the 3D model replaces it only once the stage
 * is on screen and the browser is idle, with WebGL 2, and never on Save-Data
 * or a 2G/3G connection. Reduced motion keeps the 3D board still.
 */

const TABLES: Record<string, ThermalTable> = {
  'OpenESC-20x20': t2020 as ThermalTable,
  'OpenESC-30x30': t3030 as ThermalTable,
};
const MODEL_VERSION = source.commit.slice(0, 12);

export type EscThermalProps = {
  /** Table name, e.g. OpenESC-30x30. */
  board: string;
  /** Shown in the question, e.g. "OpenESC 30×30". */
  name: string;
  /** Highest cell count the board is rated for. */
  maxCells: number | null;
  /** Continuous current rating per motor, amperes. */
  ratedAmps: number | null;
  /** Board art, front and back, in the looking-through-the-front frame. */
  images: {front: string; back: string};
};

const PLOT_LEFT = 34;

export function EscThermal({board, name, maxCells, ratedAmps, images}: EscThermalProps) {
  const table = TABLES[board];
  const cells = cellChoices(table, maxCells);
  const [battery, setBattery] = useState(() => (cells.includes(6) ? 6 : cells[cells.length - 1]));
  const [cooling, setCooling] = useState(table.cooling[0].id);
  const [amps, setAmps] = useState(() => initialAmps(table, ratedAmps));
  // A board switch opens on that board's own rating; keep the battery and
  // cooling when the new board offers them.
  const [shownBoard, setShownBoard] = useState(board);
  if (shownBoard !== board) {
    setShownBoard(board);
    setAmps(initialAmps(table, ratedAmps));
    if (!cells.includes(battery)) setBattery(cells[cells.length - 1]);
    if (!table.cooling.some((c) => c.id === cooling)) setCooling(table.cooling[0].id);
  }
  const row = findCase(table, battery, cooling) ?? table.cases[0];
  const est = estimate(table, row, amps) ?? estimate(table, row, table.current_a[0])!;
  const air = table.cooling.find((c) => c.id === row.cooling)!;
  const {ambient_c: ambient, tj_max_c: limit, motors} = table.fixed;
  const answer = verdict(est, limit);
  const index = table.current_a.indexOf(amps);
  const progress = (100 * index) / (table.current_a.length - 1);
  const ids = useId();

  return (
    <div className="esc-thermal">
      <div className="esc-thermal-view">
        <ThermalStage table={table} heat={est.heat} boardHeat={est.boardHeat} images={images} airspeed={air.airspeed} />
        <div className="esc-thermal-scale" role="img" aria-label={`Colour scale, ${ambient} °C to the ${limit} °C junction limit`}>
          <span>{ambient} °C</span>
          <span className="esc-thermal-ramp" style={{background: `linear-gradient(to right in oklab, ${SPECTRUM.join(',')})`}}>
            <i style={{left: `${est.heat * 100}%`}} />
          </span>
          <span>{limit} °C</span>
        </div>
      </div>

      <div className="esc-thermal-panel">
        <p className="esc-thermal-question">
          How long can the <span translate="no">{name}</span> hold{' '}
          <label htmlFor={`${ids}-amps`} className="esc-thermal-amps">{amps} A</label> per motor?
        </p>
        <div className="esc-thermal-slider">
          <input
            id={`${ids}-amps`}
            type="range"
            min={table.current_a[0]}
            max={table.current_a[table.current_a.length - 1]}
            step={1}
            value={amps}
            aria-valuetext={`${amps} amperes per motor`}
            style={{'--progress': `${progress}%`} as React.CSSProperties}
            onChange={(e) => setAmps(Number(e.target.value))}
          />
          <div className="esc-thermal-ticks" aria-hidden="true">
            {tickAmps(table).map((a) => (
              <span key={a} style={{left: `${(100 * table.current_a.indexOf(a)) / (table.current_a.length - 1)}%`}}>{a} A</span>
            ))}
          </div>
        </div>

        <div className="esc-thermal-settings">
          <Choice label="Battery" value={String(battery)} onChange={(v) => setBattery(Number(v))}
            options={cells.map((c) => [String(c), `${c}S`])} />
          <Choice label="Cooling" value={cooling} onChange={setCooling}
            options={table.cooling.map((c) => [c.id, coolingLabel(c)])} />
        </div>

        <div className={`esc-thermal-readout${answer.tone === 'holds' ? '' : ` is-${answer.tone}`}`} role="status" aria-atomic="true">
          <span className="esc-thermal-kicker">{answer.kicker}</span>
          <span className="esc-thermal-answer">{answer.answer}</span>
          <span className="esc-thermal-temps">
            {est.beyond ? (
              'No survivable steady state'
            ) : (
              <>
                <span>Steady junction <strong>{Math.round(est.junction)} °C</strong></span>
                <span>Board <strong>{Math.round(est.board)} °C</strong></span>
              </>
            )}
          </span>
        </div>

        <ThermalChart table={table} row={row} amps={amps} heat={est.heat} onAmps={setAmps} />
        <p className="esc-thermal-conditions">
          {table.revision.split('-')[0]} board · {motors} motors · {table.fixed.throttle_pct}% throttle · {ambient} °C ambient · {air.airspeed ? `${air.airspeed} m/s air` : 'still air'}
        </p>
      </div>
    </div>
  );
}

function Choice({label, value, options, onChange}: {
  label: string;
  value: string;
  options: Array<[string, string]>;
  onChange: (v: string) => void;
}) {
  return (
    <div className="esc-thermal-choice">
      <span className="esc-thermal-label">{label}</span>
      <div className="variant-ladder-track esc-thermal-chips" role="radiogroup" aria-label={label}>
        {options.map(([v, text], i) => (
          <button
            key={v}
            type="button"
            role="radio"
            onKeyDown={(e) => {
              const step = {ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1}[e.key];
              if (!step) return;
              e.preventDefault();
              const next = (i + step + options.length) % options.length;
              onChange(options[next][0]);
              (e.currentTarget.parentElement?.children[next] as HTMLElement | undefined)?.focus();
            }}
            tabIndex={v === value ? 0 : -1}
            aria-checked={v === value}
            className={`variant-tier${v === value ? ' is-selected' : ''}`}
            onClick={() => onChange(v)}
          >
            {v === value ? <span className="variant-tier-glow" aria-hidden="true" /> : null}
            <span className="variant-tier-head"><span className="variant-tier-name">{text}</span></span>
          </button>
        ))}
      </div>
    </div>
  );
}

/** Steady junction temperature by current; tap or drag to pick a current. */
function ThermalChart({table, row, amps, heat, onAmps}: {
  table: ThermalTable;
  row: ThermalTable['cases'][number];
  amps: number;
  heat: number;
  onAmps: (a: number) => void;
}) {
  const ref = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState({w: 0, h: 0});
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setSize({w: e.contentRect.width, h: e.contentRect.height}));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const {ambient_c: ambient, tj_max_c: limit} = table.fixed;
  const n = table.current_a.length;
  const first = firstLimited(table, row);
  const label = `Steady junction temperature by current per motor. ${
    first === null ? `All sampled currents stay below ${limit} °C.` : `The first current to reach ${limit} °C is ${first} A.`
  }`;
  const plot = useMemo(() => {
    const plotWidth = size.w - PLOT_LEFT - 14;
    if (!(plotWidth > 0 && size.h > 0)) return null;
    const right = PLOT_LEFT + plotWidth;
    const bottom = size.h - 23;
    const cutAt = row.beyond_model.indexOf(true);
    const valid = cutAt < 0 ? row.steady_junction_c : row.steady_junction_c.slice(0, cutAt);
    const top = Math.max(limit + 15, ...valid);
    const x = (j: number) => PLOT_LEFT + (plotWidth * j) / (n - 1);
    const y = (t: number) => bottom - ((t - ambient) / (top - ambient)) * (bottom - 12);
    const line = valid.map((t, j) => `${j ? 'L' : 'M'}${x(j).toFixed(2)},${y(t).toFixed(2)}`).join(' ');
    const cut = cutAt >= 0 ? x(cutAt - 0.5) : right;
    return {plotWidth, right, bottom, x, y, line, cut, valid};
  }, [size, row, ambient, limit, n]);

  const pick = (clientX: number) => {
    if (!plot || !ref.current) return;
    const r = (clientX - ref.current.getBoundingClientRect().left - PLOT_LEFT) / plot.plotWidth;
    onAmps(table.current_a[Math.round(Math.max(0, Math.min(1, r)) * (n - 1))]);
  };
  // A touch may become a page scroll: change the current on a tap, or once a
  // drag is clearly horizontal.
  const press = useRef<{id: number; x: number; y: number; start: number; dragging: boolean} | null>(null);

  const i = table.current_a.indexOf(amps);
  const point = plot && i < plot.valid.length ? {x: plot.x(i), y: plot.y(plot.valid[i])} : null;
  return (
    <div className="esc-thermal-plot">
      <div className="esc-thermal-plot-head">
        <span className="esc-thermal-label">MOSFET junction</span>
        <span className="esc-thermal-limit">{limit} °C limit</span>
      </div>
      <svg
        ref={ref}
        role="img"
        aria-label={label}
        viewBox={size.w ? `0 0 ${size.w} ${size.h}` : undefined}
        onPointerDown={(e) => {
          if (!e.isPrimary || e.button !== 0) return;
          press.current = {id: e.pointerId, x: e.clientX, y: e.clientY, start: amps, dragging: false};
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          const p = press.current;
          if (!p || p.id !== e.pointerId || !(e.buttons & 1)) return;
          if (!p.dragging) {
            const dx = Math.abs(e.clientX - p.x);
            const dy = Math.abs(e.clientY - p.y);
            if (Math.max(dx, dy) < 6) return;
            if (dy >= dx) {
              press.current = null;
              return;
            }
            p.dragging = true;
          }
          pick(e.clientX);
        }}
        onPointerUp={(e) => {
          if (press.current?.id === e.pointerId) pick(e.clientX);
          press.current = null;
        }}
        onPointerCancel={() => {
          if (press.current?.dragging) onAmps(press.current.start);
          press.current = null;
        }}
        onLostPointerCapture={() => {
          press.current = null;
        }}
      >
        {plot ? (
          <>
            <defs>
              <linearGradient id="esc-thermal-line" gradientUnits="userSpaceOnUse" x1="0" x2="0" y1={plot.bottom} y2={plot.y(limit)}>
                {SPECTRUM.map((c, j) => <stop key={c} offset={j / (SPECTRUM.length - 1)} stopColor={c} />)}
              </linearGradient>
              <linearGradient id="esc-thermal-under" x1="0" x2="0" y1="0" y2="1">
                <stop stopColor="#ffb700" stopOpacity=".16" />
                <stop offset="1" stopColor="#ffb700" stopOpacity=".015" />
              </linearGradient>
              <pattern id="esc-thermal-hatch" width="7" height="7" patternUnits="userSpaceOnUse">
                <path d="M0 7 7 0" className="esc-thermal-hatch" />
              </pattern>
            </defs>
            {[50, 100, limit].map((t) => (
              <g key={t}>
                <text x="0" y={plot.y(t) + 4}>{t}°</text>
                <path d={`M${PLOT_LEFT} ${plot.y(t)}H${plot.right}`} className={t === limit ? 'is-threshold' : 'is-grid'} />
              </g>
            ))}
            <path d={`M${PLOT_LEFT} ${plot.bottom}H${plot.right}`} className="is-grid" />
            {tickAmps(table).map((a) => (
              <text key={a} x={plot.x(table.current_a.indexOf(a))} y={size.h - 4} textAnchor="middle">{a} A</text>
            ))}
            <path d={`${plot.line} V${plot.bottom} H${PLOT_LEFT} Z`} fill="url(#esc-thermal-under)" />
            <path d={plot.line} fill="none" stroke="url(#esc-thermal-line)" strokeWidth="2.7" strokeLinecap="round" strokeLinejoin="round" />
            {plot.cut < plot.right ? (
              <rect x={plot.cut} y="10" width={plot.right - plot.cut} height={plot.bottom - 10} fill="url(#esc-thermal-hatch)" />
            ) : null}
            {plot.right - plot.cut > 130 ? (
              <text className="is-warning" x={(plot.right + plot.cut) / 2} y={plot.bottom - 12} textAnchor="middle">Beyond model</text>
            ) : null}
            <path
              className={point ? 'is-guide' : 'is-selected'}
              d={`M${plot.x(i)} ${plot.bottom}V${point ? point.y : 10}`}
            />
            {point ? (
              <g transform={`translate(${point.x} ${point.y})`}>
                <circle r="6" className="esc-thermal-point" />
                <circle r="3.3" fill={rgbCss(heatRgb(heat))} />
              </g>
            ) : null}
          </>
        ) : null}
      </svg>
    </div>
  );
}

/** Paint the glow stamp shared by the 2D overlay and the 3D decals. */
function paintStamp(stamp: HTMLCanvasElement, heat: number) {
  const ctx = stamp.getContext('2d');
  if (!ctx) return;
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  for (const [at, color] of glowStops(heat)) g.addColorStop(at, color);
  ctx.clearRect(0, 0, 128, 128);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
}

type Side = 'F' | 'B';
type NetworkInformation = {saveData?: boolean; effectiveType?: string};

function ThermalStage({table, heat, boardHeat, images, airspeed}: {
  table: ThermalTable;
  heat: number;
  boardHeat: number;
  images: {front: string; back: string};
  airspeed: number;
}) {
  const stage = useRef<HTMLDivElement>(null);
  const img = useRef<HTMLImageElement>(null);
  const flat = useRef<HTMLCanvasElement>(null);
  const model = useRef<HTMLCanvasElement>(null);
  const [side, setSide] = useState<Side>('F');
  const [view, setView] = useState<'2d' | '3d'>('2d');
  const reduce = usePrefersReducedMotion();
  const [playing, setPlaying] = useState(true);
  const moving = playing && !reduce;

  // Everything the frame loop reads, without re-running effects on change.
  const live = useRef({heat, shown: heat, boardHeat, boardShown: boardHeat, side, table, moving, in3d: false, visible: false, drag: null as PointerEvent | null});
  live.current.heat = heat;
  live.current.boardHeat = boardHeat;
  live.current.side = side;
  live.current.table = table;
  live.current.moving = moving;
  live.current.in3d = view === '3d';
  const scene = useRef<ThermalScene | null>(null);
  const stamp = useRef<HTMLCanvasElement | null>(null);
  const frame = useRef(0);
  const kick = useRef<() => void>(() => {});

  // The 2D overlay: one glow per MOSFET on the visible face.
  const drawFlat = () => {
    const c = flat.current;
    const image = img.current;
    const s = stamp.current;
    if (!c || !image || !s) return;
    // A Model switch: no glow until the new board's art has loaded.
    if (!image.complete || !image.naturalWidth || image.currentSrc !== image.src) {
      c.getContext('2d')?.clearRect(0, 0, c.width, c.height);
      return;
    }
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.round(image.clientWidth * ratio);
    const h = Math.round(image.clientHeight * ratio);
    if (!w || !h) return;
    if (c.width !== w) c.width = w;
    if (c.height !== h) c.height = h;
    const ctx = c.getContext('2d');
    if (!ctx) return;
    const t = live.current.table;
    const scale = Math.min(w / t.outline_mm.w, h / t.outline_mm.h);
    const size = glowDiameter(t) * scale;
    ctx.clearRect(0, 0, w, h);
    // The board's own warmth: its silhouette in the heat colour of its
    // temperature, as in the 3D view.
    const fit = Math.min(w / image.naturalWidth, h / image.naturalHeight);
    const [iw, ih] = [image.naturalWidth * fit, image.naturalHeight * fit];
    ctx.drawImage(image, (w - iw) / 2, (h - ih) / 2, iw, ih);
    ctx.globalCompositeOperation = 'source-in';
    ctx.fillStyle = rgbCss(heatRgb(live.current.boardShown), 0.42 * live.current.boardShown ** 2);
    ctx.fillRect(0, 0, w, h);
    ctx.globalCompositeOperation = 'source-over';
    for (const fet of t.fets) {
      if (fet.side !== live.current.side) continue;
      const x = w / 2 + (fet.x_mm - t.outline_mm.w / 2) * scale;
      const y = h / 2 + (fet.y_mm - t.outline_mm.h / 2) * scale;
      ctx.drawImage(s, x - size / 2, y - size / 2, size, size);
    }
    c.style.opacity = String(0.74 + live.current.shown * 0.26);
  };

  const heatScene = () => {
    const {shown, boardShown} = live.current;
    scene.current?.setHeat(rgbCss(heatRgb(shown)), 0.74 + shown * 0.26, rgbCss(heatRgb(boardShown)), boardShown);
  };

  // One frame loop for both views: ease the heat, turn the 3D board.
  useEffect(() => {
    const s = document.createElement('canvas');
    s.width = s.height = 128;
    stamp.current = s;
    let last = 0;
    let painted = -1;
    const reduced = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const tick = (now: number) => {
      frame.current = 0;
      const L = live.current;
      const dt = last ? Math.min((now - last) / 1000, 0.08) : 0;
      last = now;
      if (L.shown !== L.heat) {
        L.shown += (L.heat - L.shown) * (1 - Math.exp(-dt * 11));
        if (Math.abs(L.shown - L.heat) < 0.002 || reduced()) L.shown = L.heat;
      }
      if (L.boardShown !== L.boardHeat) {
        L.boardShown += (L.boardHeat - L.boardShown) * (1 - Math.exp(-dt * 11));
        if (Math.abs(L.boardShown - L.boardHeat) < 0.002 || reduced()) L.boardShown = L.boardHeat;
        painted = -1;
      }
      if (painted !== L.shown) {
        paintStamp(s, L.shown);
        painted = L.shown;
        heatScene();
      }
      const turning = Boolean(L.in3d && scene.current && L.moving && !L.drag && L.visible);
      if (L.in3d && scene.current) scene.current.draw(turning ? dt : 0);
      else drawFlat();
      if (turning || L.shown !== L.heat || L.boardShown !== L.boardHeat) frame.current = requestAnimationFrame(tick);
      else last = 0;
    };
    kick.current = () => {
      if (!frame.current) frame.current = requestAnimationFrame(tick);
    };
    kick.current();
    return () => {
      cancelAnimationFrame(frame.current);
      frame.current = 0;
    };
  }, []);
  useEffect(() => kick.current(), [heat, boardHeat, side, table, moving, view]);

  // Keep the canvases sized to the stage.
  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      if (scene.current) scene.current.resize(el.clientWidth, el.clientHeight, Math.min(window.devicePixelRatio || 1, 2));
      kick.current();
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // 3D: on screen, then idle, then WebGL 2 on a connection that allows it.
  // Leaving the screen cancels a pending idle call, and a model (the first,
  // or another board's after a Model switch) only loads while on screen.
  const [wants3d, setWants3d] = useState(false);
  const [onScreen, setOnScreen] = useState(false);
  useEffect(() => {
    const el = stage.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    let idle: number | null = null;
    const cancel = () => {
      if (idle === null) return;
      if (window.cancelIdleCallback) window.cancelIdleCallback(idle);
      else window.clearTimeout(idle);
      idle = null;
    };
    const io = new IntersectionObserver(([e]) => {
      live.current.visible = e.isIntersecting;
      setOnScreen(e.isIntersecting);
      if (!e.isIntersecting) {
        cancel();
        setWants3d(false);
        return;
      }
      kick.current();
      if (idle === null) {
        const done = () => {
          idle = null;
          if (live.current.visible) setWants3d(true);
        };
        idle = window.requestIdleCallback ? window.requestIdleCallback(done, {timeout: 2000}) : window.setTimeout(done, 200);
      }
    }, {threshold: 0.25});
    io.observe(el);
    return () => {
      cancel();
      io.disconnect();
    };
  }, []);
  const [shownModel, setShownModel] = useState<string | null>(null);
  const [restores, setRestores] = useState(0);
  useEffect(() => {
    if (!wants3d || !onScreen || shownModel === table.board) return;
    const conn = (navigator as Navigator & {connection?: NetworkInformation}).connection;
    if (!connectionAllows3d(conn) || !model.current?.getContext('webgl2')) return;
    let alive = true;
    const t = table;
    void (async () => {
      try {
        if (!scene.current) {
          const {createThermalScene} = await import('~/lib/esc-thermal-scene');
          if (!alive || !model.current || !stamp.current || scene.current) return;
          scene.current = createThermalScene(model.current, stamp.current);
        }
        if (!connectionAllows3d((navigator as Navigator & {connection?: NetworkInformation}).connection)) return;
        const board = await scene.current.load(t, `/models/esc-thermal/${t.board}.glb?v=${MODEL_VERSION}`, glowDiameter(t));
        if (!alive || live.current.table !== t || !scene.current) return;
        scene.current.show(board, t);
        scene.current.orient(live.current.side);
        const el = stage.current!;
        scene.current.resize(el.clientWidth, el.clientHeight, Math.min(window.devicePixelRatio || 1, 2));
        heatScene();
        setShownModel(t.board);
        setView('3d');
        kick.current();
      } catch (error) {
        // The board art and its glow stay; the estimate does not need 3D. A
        // superseded request changes nothing.
        if (!alive || live.current.table !== t) return;
        console.warn('[EscThermal] 3D board unavailable', error);
        setView('2d');
      }
    })();
    return () => {
      alive = false;
    };
  }, [wants3d, onScreen, table, shownModel, restores]);
  // A table change shows its art until its model is ready.
  useEffect(() => {
    setView('2d');
    setShownModel(null);
  }, [table]);
  useEffect(() => () => scene.current?.dispose(), []);
  useEffect(() => {
    const c = model.current;
    if (!c) return;
    const lost = (e: Event) => {
      e.preventDefault();
      scene.current?.dispose();
      scene.current = null;
      setView('2d');
      setShownModel(null);
    };
    // A new scene on the restored context, for the board and face selected.
    const restored = () => setRestores((n) => n + 1);
    c.addEventListener('webglcontextlost', lost);
    c.addEventListener('webglcontextrestored', restored);
    return () => {
      c.removeEventListener('webglcontextlost', lost);
      c.removeEventListener('webglcontextrestored', restored);
    };
  }, []);

  const in3d = view === '3d';
  const orient = (next: Side) => {
    setSide(next);
    scene.current?.orient(next);
    kick.current();
  };
  const turn = (dx: number, dy: number) => {
    if (!scene.current) return;
    const face = scene.current.orbit(dx, dy);
    if (face !== live.current.side) setSide(face);
    kick.current();
  };

  // The stage orbits by drag and arrow keys once the 3D board is up, as the
  // teardown's board art does (BoardArt.tsx).
  /* eslint-disable jsx-a11y/no-noninteractive-element-interactions, jsx-a11y/no-noninteractive-tabindex */
  return (
    <div
      ref={stage}
      className="esc-thermal-stage"
      data-view={in3d ? '3d' : '2d'}
      role="application"
      aria-roledescription="board view"
      aria-label={`${table.board.replace('-', ' ')}, ${side === 'F' ? 'front' : 'back'}, ${
        table.fets.filter((f) => f.side === side).length
      } MOSFETs. Colour shows the hottest junction estimate.`}
      tabIndex={in3d ? 0 : -1}
      onKeyDown={(e) => {
        const keys: Record<string, [number, number]> = {ArrowLeft: [-0.2, 0], ArrowRight: [0.2, 0], ArrowUp: [0, -0.2], ArrowDown: [0, 0.2]};
        if (!in3d) return;
        if (e.key === 'Home') orient('F');
        else if (e.key in keys) turn(...keys[e.key]);
        else return;
        e.preventDefault();
      }}
      onPointerDown={(e) => {
        // The view's own buttons keep their clicks.
        if (!in3d || !e.isPrimary || e.button !== 0 || (e.target as Element).closest('button')) return;
        live.current.drag = e.nativeEvent;
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        const d = live.current.drag;
        if (!d || d.pointerId !== e.pointerId) return;
        const el = e.currentTarget;
        const k = Math.PI / Math.min(el.clientWidth, el.clientHeight);
        turn((e.clientX - d.clientX) * k, (e.clientY - d.clientY) * k);
        live.current.drag = e.nativeEvent;
      }}
      onLostPointerCapture={() => {
        live.current.drag = null;
        kick.current();
      }}
    >
      <div className="esc-thermal-flat" data-side={side} hidden={in3d}>
        <img
          ref={img}
          src={side === 'F' ? images.front : images.back}
          alt=""
          width={1024}
          height={1024}
          decoding="async"
          onLoad={() => kick.current()}
        />
        <canvas ref={flat} aria-hidden="true" />
      </div>
      <canvas ref={model} className="esc-thermal-model" aria-hidden="true" hidden={!in3d} />
      <span className="esc-thermal-air">{airspeed ? `${airspeed} m/s air` : 'Still air'}</span>
      {in3d ? (
        <span className="esc-thermal-actions">
          {reduce ? null : (
            <button type="button" className="esc-thermal-btn" onClick={() => setPlaying(!playing)} aria-label={moving ? 'Pause rotation' : 'Play rotation'}>
              {moving ? 'Pause' : 'Play'}
            </button>
          )}
          <button type="button" className="esc-thermal-btn" onClick={() => orient('F')}>Reset view</button>
        </span>
      ) : null}
      <button type="button" className="esc-thermal-btn esc-thermal-flip" onClick={() => orient(side === 'F' ? 'B' : 'F')}>
        {side === 'F' ? 'Show back' : 'Show front'}
      </button>
    </div>
  );
  /* eslint-enable jsx-a11y/no-noninteractive-element-interactions, jsx-a11y/no-noninteractive-tabindex */
}

export default EscThermal;
