/**
 * The hero's 3D layer: the scroll-driven walkthrough, its progress rail, and the
 * copy panel that follows it.
 *
 * This is an absolutely-positioned layer, not a section of its own - it fills
 * the hero's sticky pane so the wordmark, size selector and buy bubble sit over
 * the same drone. The route owns the splash; this owns the drone.
 *
 * Rendering rules live here rather than in the scene: the 3D is skipped under
 * 768px or `prefers-reduced-motion`, matching the policy the rest of the
 * homepage uses. On desktop without 3D, the matching still accompanies
 * the build card's direct product links.
 */
import {Suspense, useCallback, useEffect, useRef, useState} from 'react';
import {Await, Link} from 'react-router';
import {MOBILE_HOME_QUERY} from '~/lib/hero-airframes';
import {assetUrl} from '~/lib/asset-url';
import {BUILD_ROLES, type HeroBuild} from '~/lib/hero-build';
import {ArrowUpRight} from 'lucide-react';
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
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return false;
  if (window.matchMedia(MOBILE_HOME_QUERY).matches) return false;
  return hasHardwareWebGL();
}

// three.js and the scene are a large chunk, and mobile renders a static page
// instead, so this must stay a dynamic import or every phone downloads a
// renderer it never uses. Started at module eval rather than in an effect so it
// races hydration; the type-only import above adds no runtime dependency.
const loadScene = () => import('~/components/HeroDroneScene');
const scenePromise = shouldLoad3D() ? loadScene() : null;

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

/** The motor inspection includes its propeller. Keep each product's
 * own variant URL and only carry the chapter onto its original product. */
function PartLinks({
  builds,
  model,
  beat,
  href,
}: {
  builds?: HeroBuild[] | Promise<HeroBuild[]>;
  model: string | null;
  beat: string;
  href: string;
}) {
  const fallback = (
    <Link className="hp-copy-link" to={href} prefetch="intent">
      <BeatLinkLabel href={href} />
      <ArrowUpRight size={14} aria-hidden="true" />
    </Link>
  );
  if (!builds) return fallback;
  const [id] = beat.split(':');
  return (
    <Suspense fallback={fallback}>
      <Await resolve={builds} errorElement={fallback}>
        {(recipes: HeroBuild[]) => {
          const build = recipes.find((item) => `od${item.size}` === model);
          const parts = build?.parts.filter((part) => BUILD_ROLES[part.role].beat === id);
          if (!parts?.length) return fallback;
          return parts.map((part) => {
            const chapter = href === `/products/${part.handle}#${WHAT_IS_THIS_ID}`;
            return (
              <Link
                key={part.sku}
                className="hp-copy-link"
                to={chapter ? `${part.url}#${WHAT_IS_THIS_ID}` : part.url}
                prefetch="intent"
              >
                {part.title} <ArrowUpRight size={14} aria-hidden="true" />
              </Link>
            );
          });
        }}
      </Await>
    </Suspense>
  );
}

export function HeroDroneStage({
  builds,
  model,
  size,
  onLoad,
  onReady,
  onBuilding,
  onProgress,
  onBeat,
  onBeats,
  onSeeker,
}: {
  builds?: HeroBuild[] | Promise<HeroBuild[]>;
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
}) {
  // The homepage drives this from its size selector. The scene falls back to
  // the 3 inch if the requested design has no assembly built yet, so adding
  // od5/ later is the only step needed to light this up.
  const requestedFolder = model ?? `od${size ?? '3'}`;
  const folder = `/public/models/${requestedFolder}/studio.json` in assemblies
    ? requestedFolder
    : 'od3';
  // Wait for the capability check before fetching either the still or the scene.
  const [Scene, setScene] = useState<React.ComponentType<HeroDroneSceneProps> | 'still' | null>(null);
  const use3D = Scene !== null && Scene !== 'still';
  const handleReady = useCallback((loaded: boolean) => {
    if (!loaded) {
      // Drop the dead scene's seek closure so its resources can be collected.
      seek.current = null;
      setScene('still');
    }
    onReady?.();
  }, [onReady]);
  useEffect(() => {
    if (!shouldLoad3D()) {
      // Tell the route now, or it sits behind the splash's dim layer waiting out
      // the safety timeout on a machine that will never show a drone.
      handleReady(false);
      return;
    }
    (scenePromise ?? loadScene())
      .then((m) => setScene(() => m.HeroDroneScene))
      .catch((err) => {
        console.error('[hero] failed to load the 3D scene chunk:', err);
        handleReady(false);
      });
  }, [handleReady]);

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
  const fillRef = useRef<HTMLDivElement>(null);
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
  // Fires every frame, so it writes straight to the DOM rather than to state.
  const handleProgress = useCallback(
    (f: number) => {
      if (fillRef.current)
        fillRef.current.style.width = `${Math.max(0, Math.min(1, f)) * 100}%`;
      onProgress?.(f);
    },
    [onProgress],
  );

  return (
    <div className="hp-stage">
      {Scene === 'still' ? (
        <img className="hp-still" src={assetUrl(`/models/${folder}/assembly.webp`)} alt="" />
      ) : Scene ? (
        <Scene
          model={folder}
          onModel={setResolvedModel}
          onBeat={handleBeat}
          onBeats={handleBeats}
          onProgress={handleProgress}
          onLoad={onLoad}
          onReady={handleReady}
          onBuilding={handleBuilding}
          onSeeker={handleSeeker}
        />
      ) : null}

      {use3D && resolvedModel && resolvedModel !== requestedFolder ? (
        <p className="hp-model-note">
          {copyFill('home.hero_model_note', '{size}″ assembly preview', {
            size: resolvedModel.replace(/^od/, ''),
          })}
        </p>
      ) : null}

      {use3D ? (
        <nav
          className="hp-rail"
          aria-label={copyText('home.hero_rail_aria') ?? 'Drone parts'}
        >
          <div className="hp-rail-fill" ref={fillRef} />
          {beats.map((b, i) => (
            <button
              key={b.id}
              type="button"
              className={`hp-dot${i === active ? ' on' : ''}${i < active ? ' done' : ''}`}
              style={{left: `${(i / Math.max(1, beats.length - 1)) * 100}%`}}
              aria-label={b.title}
              aria-current={i === active ? 'true' : undefined}
              onClick={() => seek.current?.(i)}
            />
          ))}
        </nav>
      ) : null}

      {/* The spotlight cuts as a part leaves; that is the cue for this.
          During a rest the panel clears entirely: the whole drone is the
          content, and a caption would race ahead of the next part. */}
      {use3D && !resting && shown ? (
        <div className="hp-copy" key={shown.id} aria-live="polite">
          {/* No step counter: the rail's dots already say where you are. */}
          <h2 className="hp-title">{shown.title}</h2>
          <p className="hp-note">{shown.note}</p>
          {/* Beginner explainer: what the part does, one line of how it
              connects, and the product page when we sell it. Strings come
              from studio.json with the rest of the beat copy. */}
          {shown.caption ? <p className="hp-explain">{shown.caption}</p> : null}
          {shown.hint ? <p className="hp-connect">{shown.hint}</p> : null}
          {shown.href ? (
            <PartLinks builds={builds} model={requestedFolder} beat={shown.id} href={shown.href} />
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
