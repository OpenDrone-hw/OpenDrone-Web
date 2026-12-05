/**
 * The hero's 3D layer: the scroll-driven walkthrough and the copy panel that
 * follows it. No on-screen controls: scroll drives it, a drag orbits it.
 *
 * This is an absolutely-positioned layer, not a section of its own - it fills
 * the hero's sticky pane so the wordmark, size selector and buy bubble sit over
 * the same drone. The route owns the splash; this owns the drone.
 *
 * Rendering rules live here rather than in the scene: the 3D is skipped under
 * 768px, matching the policy the rest of the homepage uses, and in that case the
 * fallback list becomes the actual content instead of being visually hidden.
 * Under `prefers-reduced-motion` the scene still loads but shows the exploded
 * pose statically (no intro, no travelling camera).
 */
import {useCallback, useEffect, useRef, useState} from 'react';
import {Link} from 'react-router';
import type {
  HeroBeat,
  HeroDroneSceneProps,
  HeroLoadState,
} from '~/components/HeroDroneScene';
import {Txt} from '~/components/Txt';
import {copyFill, copyText} from '~/lib/copy';
import {WHAT_IS_THIS_ID} from '~/lib/product-content';

let hasGpu: boolean | undefined;
/** False when the browser can only render WebGL in software (headless
 *  Chrome, blocklisted drivers). Software GL runs the scene on the main thread
 *  for tens of seconds, so those visitors get the static page instead. Two
 *  tells: the context request fails with `failIfMajorPerformanceCaveat`, or
 *  Chrome's forced SwiftShader reports a software renderer name. */
const SOFTWARE_GL = /swiftshader|llvmpipe|softpipe|software/i;
function hasHardwareWebGL() {
  if (hasGpu !== undefined) return hasGpu;
  try {
    const gl = document
      .createElement('canvas')
      .getContext('webgl2', {failIfMajorPerformanceCaveat: true});
    const info = gl?.getExtension('WEBGL_debug_renderer_info');
    const renderer = gl && info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : '';
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
    hasGpu = !!gl && !SOFTWARE_GL.test(renderer);
  } catch {
    hasGpu = false;
  }
  return hasGpu;
}

function shouldLoad3D() {
  if (typeof window === 'undefined') return false;
  if (window.innerWidth < 768) return false;
  return hasHardwareWebGL();
}

// three.js and the scene are a large chunk, and mobile renders a static page
// instead, so this must stay a dynamic import or every phone downloads a
// renderer it never uses. Started at module eval rather than in an effect so it
// races hydration; the type-only import above adds no runtime dependency.
const scenePromise =
  typeof window !== 'undefined' && shouldLoad3D()
    ? import('~/components/HeroDroneScene')
    : null;

// Resolve packaged assemblies before mounting the renderer. Sizes sharing an
// assembly keep its GPU resources and inspection pose when the SKU changes.
const assemblies = import.meta.glob('/public/models/*/studio.json');

/** Link label for a beat: the chapter's own title when the href points at
 *  the What-does-this-do chapter, the generic product link otherwise. */
function BeatLinkLabel({href}: {href: string}) {
  return href.endsWith(`#${WHAT_IS_THIS_ID}`) ? (
    <Txt id="product-chrome.ch_what_is_this_title" fallback="What does this do?" />
  ) : (
    <Txt id="home.walkthrough_link" fallback="See the product" />
  );
}

/** The stack beats, in signal order, and each size's board render folder (public/boards/). */
const STACK_CHAIN = ['rx', 'fc', 'esc', 'motor'];
/** Real renders per size: the boards' front renders, and the motor cropped out
 *  of its box shot (site-ui.css .hp-chain-motor). */
const STACK_IMAGES: Record<string, Record<string, string>> = {
  od5: {
    rx: '/boards/openrx-mono/front-w528.webp',
    fc: '/boards/openfc-lite/front-w528.webp',
    esc: '/boards/openesc-30x30/front-w528.webp',
    motor: '/boxes/openmotor/2306-w528.webp',
  },
  od3: {
    rx: '/boards/openrx-lite-ufl/front-w528.webp',
    fc: '/boards/openfc-lite-mini/front-w528.webp',
    esc: '/boards/openesc-20x20/front-w528.webp',
    motor: '/boxes/openmotor/1604-w528.webp',
  },
};

export function HeroDroneStage({
  model,
  size,
  onLoad,
  onReady,
  onBuilding,
  onProgress,
  onBeat,
  onBeats,
  onSeeker,
  onExploring,
}: {
  model?: string;
  size?: string;
  /** Model download progress, for the route's splash. */
  onLoad?: (s: HeroLoadState) => void;
  /** Fires once the drone is rigged and the walkthrough is live. */
  onReady?: () => void;
  onBuilding?: (building: boolean) => void;
  /** Walkthrough position 0..1, every frame. */
  onProgress?: (f: number) => void;
  /** Presented beat, or null while the drone rests whole between parts. */
  onBeat?: (beat: HeroBeat | null, index: number) => void;
  /** The whole beat list once known, in order. */
  onBeats?: (beats: HeroBeat[]) => void;
  onSeeker?: (seek: ((id: string) => void) | null) => void;
  /** The reader has started exploring the drone (or come back to the start). */
  onExploring?: (exploring: boolean) => void;
}) {
  // The homepage drives this from its size selector. The scene falls back to
  // the 3 inch if the requested design has no assembly built yet, so adding
  // od5/ later is the only step needed to light this up.
  const requestedFolder = model ?? `od${size ?? '3'}`;
  const folder = `/public/models/${requestedFolder}/studio.json` in assemblies
    ? requestedFolder
    : 'od3';
  const [use3D, setUse3D] = useState(false);
  const [reduced, setReduced] = useState(false);
  const [exploded, setExploded] = useState(true);
  const explodeApi = useRef<{toggle: () => void; set: (on: boolean) => void} | null>(null);
  const handleExplode = useCallback((api: {toggle: () => void; set: (on: boolean) => void} | null) => {
    explodeApi.current = api;
  }, []);
  const [Scene, setScene] = useState<React.ComponentType<HeroDroneSceneProps> | null>(
    null,
  );
  useEffect(() => {
    if (!shouldLoad3D() || !scenePromise) {
      // Tell the route now, or it sits behind the splash's dim layer waiting out
      // the safety timeout on a machine that will never show a drone.
      onReady?.();
      return;
    }
    setReduced(window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    setUse3D(true);
    scenePromise
      .then((m) => setScene(() => m.HeroDroneScene))
      .catch((err) => {
        console.error('[hero] failed to load the 3D scene chunk:', err);
        onReady?.();
      });
  }, [onReady]);

  const [beats, setBeats] = useState<HeroBeat[]>([]);
  const [active, setActive] = useState(0);
  const [resolvedModel, setResolvedModel] = useState<string | null>(null);
  // The copy the scene is presenting RIGHT NOW: the beat's, or an active
  // mid-hold stop's (same shape, different id). The panel renders this rather
  // than looking the beat up in `beats`, or a stop's caption change could
  // never show.
  const [shown, setShown] = useState<HeroBeat | null>(null);
  // True while the drone rests whole between parts (the scene reports beat
  // null). The copy panel clears; the rail keeps the last part's dot lit.
  // Starts true: the scene only reports once something is presented (the
  // opening whole-drone hold reports too, carrying the beginner intro).
  const [resting, setResting] = useState(true);
  const seek = useRef<((i: number) => void) | null>(null);
  const handleBuilding = useCallback((building: boolean) => {
    onBuilding?.(building);
    if (building) {
      seek.current = null;
      setBeats([]);
      setShown(null);
      setActive(0);
      setResting(true);
    }
  }, [onBuilding]);

  const handleBeat = useCallback(
    (b: HeroBeat | null, i: number) => {
      setResting(!b);
      if (b) setShown(b);
      if (b && i >= 0) setActive(i);
      onBeat?.(b, i);
    },
    [onBeat],
  );
  const handleBeats = useCallback(
    (b: HeroBeat[]) => {
      setBeats(b);
      onBeats?.(b);
    },
    [onBeats],
  );
  const handleSeeker = useCallback((fn: (i: number) => void) => {
    seek.current = fn;
  }, []);
  useEffect(() => {
    onSeeker?.(use3D && beats.length ? (id) => {
      const index = beats.findIndex(beat => beat.id === id);
      if (index >= 0) seek.current?.(index);
    } : null);
    return () => onSeeker?.(null);
  }, [beats, onSeeker, use3D]);
  const handleProgress = useCallback((f: number) => onProgress?.(f), [onProgress]);

  const card = !resting && shown ? shown : (beats[0] ?? null);
  return (
    <div className="hp-stage">
      {Scene ? (
        <Scene
          model={folder}
          onModel={setResolvedModel}
          onBeat={handleBeat}
          onBeats={handleBeats}
          onProgress={handleProgress}
          onLoad={onLoad}
          onReady={onReady}
          onBuilding={handleBuilding}
          onSeeker={handleSeeker}
          reduced={reduced}
          onExplode={handleExplode}
          onExploded={setExploded}
          onExploring={onExploring}
        />
      ) : null}

      {use3D && resolvedModel && resolvedModel !== requestedFolder ? (
        <p className="hp-model-note">
          {copyFill('home.hero_model_note', '{size}″ assembly preview', {
            size: resolvedModel.replace(/^od/, ''),
          })}
        </p>
      ) : null}

      {/* The spotlight cuts as a part leaves; that is the cue for this.
          At rest it introduces the whole drone (the first beat's copy), so the
          right side always carries the card. */}
      {use3D && card ? (
        <div className="hp-copy" key={card.id} aria-live="polite">
          {/* No step counter: the rail's dots already say where you are. */}
          <h2 className="hp-title">{card.title}</h2>
          <p className="hp-note">{card.note}</p>
          {/* Beginner explainer: what the part does, one line of how it
              connects, and the product page when we sell it. Strings come
              from studio.json with the rest of the beat copy. */}
          {card.caption ? <p className="hp-explain">{card.caption}</p> : null}
          {/* The stack beats show how the signal runs instead of saying it:
              RX -> FC -> ESC -> motor as the real renders, this beat's one larger. */}
          {STACK_CHAIN.includes(card.id.split(':')[0]) ? (
            <ol className="hp-chain" aria-label="Signal path: receiver, flight controller, ESC, motors">
              {STACK_CHAIN.map((id, i) => (
                <li key={id} className={id === card.id.split(':')[0] ? 'is-current' : undefined}>
                  {i > 0 ? <span className="hp-chain-arrow" aria-hidden="true">→</span> : null}
                  <img className={`hp-chain-${id}`} src={(STACK_IMAGES[resolvedModel ?? requestedFolder] ?? STACK_IMAGES.od5)[id]} alt="" width={56} height={56} loading="lazy" decoding="async" />
                  <span>{id.toUpperCase()}</span>
                </li>
              ))}
            </ol>
          ) : card.hint ? (
            <p className="hp-connect">{card.hint}</p>
          ) : null}
          {card.href ? (
            <Link className="hp-copy-link" to={card.href} prefetch="intent">
              <BeatLinkLabel href={card.href} />
              <svg
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.5"
                aria-hidden="true"
              >
                <line x1="5" y1="12" x2="19" y2="12" />
                <polyline points="12 5 19 12 12 19" />
              </svg>
            </Link>
          ) : null}
        </div>
      ) : null}

      {/* Every beat's copy in the DOM, always. While the scene runs this list is
          visually hidden and the copy panel above carries the visible link, so
          the list's links stay out of the Tab order. Without this most of the text
          exists only in JS state: invisible to crawlers, to screen readers, and
          to anyone whose device never loads the scene. */}
      <ul className="hp-fallback">
        {beats.map((b) => {
          // A beat with mid-hold stops carries its copy on the stops (the
          // beat-level title/note duplicate the first stop), so render those
          // instead of the beat's own.
          const entries = b.stops?.length
            ? b.stops.map((s, j) => ({...s, id: `${b.id}:${j}`}))
            : [{...b, id: b.id}];
          return entries.map((e) => (
            <li key={e.id}>
              <h3>{e.title}</h3>
              <p>{e.note}</p>
              {e.caption ? <p>{e.caption}</p> : null}
              {e.hint ? <p>{e.hint}</p> : null}
              {e.href ? (
                <Link to={e.href} tabIndex={use3D ? -1 : undefined}>
                  <BeatLinkLabel href={e.href} />
                </Link>
              ) : null}
            </li>
          ));
        })}
      </ul>
    </div>
  );
}
