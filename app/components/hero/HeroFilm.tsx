import {useEffect, useRef, useState, type RefObject} from 'react';
import * as THREE from 'three';
import {updateHeroMatrices} from '~/lib/hero-geometry';
import {adaptiveResolution, applyPixelRatio} from './adaptive';
import {heroCaption} from '~/lib/product-content';
import {Link} from '~/components/nav';
import {Txt} from '~/components/Txt';
import {copyText} from '~/lib/copy';
import {AddToCartButton} from '~/components/AddToCartButton';
import {cartAddUrl, formatPrice} from '~/lib/catalog';
import {applyExplode, loadAssembly, moveEase, offsetAt, spinPart, type Assembly, type BeatCopy, type ExplodeMove, type Rotor, type Unit} from './assets';
import {dressStudio} from './studio';
import {isKeyboardFocus} from './refocus';
import {
  SHOTS,
  shotsFor,
  captionAlpha,
  focusAt,
  holdCentre,
  lerpAngle,
  playhead,
  timeline,
  type Playhead,
  type ShotDef,
} from './shots';

/*
 * The homepage film. The page owns a tall section; its sticky child holds this
 * canvas. The film moves shot to shot: one scroll gesture or key press plays
 * the camera move to the next part in time (the page scroll follows the
 * playhead, not the other way round), so a fast wheel can never rush it.
 * Every part moves on a critically damped spring, so it gathers speed and
 * settles with its weight instead of following a curve exactly. A few shots
 * play one small piece of business on arrival (the motor turns half a turn,
 * the frame slides its arms out and opens its side plates). When nothing
 * moves, nothing renders.
 *
 * The section gets two CSS variables per frame for the page's own overlay:
 * --film-open (1 on the opening shot, fading as the drone comes apart) and
 * --film-end (rising into the last shot, where the kit sits beside the drone).
 */

const MAX_DPR = 1.75;
const WORLD_UP = new THREE.Vector3(0, 1, 0);
const SEGS = timeline(SHOTS);



type CamState = {target: THREE.Vector3; box: THREE.Vector3[]; reach: number; fit: boolean; yaw: number; pitch: number; fov: number; roll: number; shift: [number, number]};

/** Critically damped smoothing; velocity carries across retargets. */
function damp(cur: number, goal: number, vel: {v: number}, time: number, dt: number) {
  const omega = 2 / Math.max(1e-4, time);
  const x = omega * dt;
  const e = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
  const change = cur - goal;
  const temp = (vel.v + omega * change) * dt;
  vel.v = (vel.v - omega * temp) * e;
  return goal + (change + temp) * e;
}

/** What a caption needs to sell its part. */
export type FilmPart = {sku: string; quantity: number; price: number | null; currency: string; available: boolean; url: string};

export type HeroFilmProps = {
  /** Assembly folder under public/models (od5, od3). */
  model: string;
  /** The tall section whose scroll drives the film. */
  section: RefObject<HTMLElement | null>;
  /** Product page per handle, with the variant the film shows. */
  partLinks?: Record<string, string>;
  /** The kit's line for each product handle, for the caption's buy row. */
  parts?: Record<string, FilmPart>;
  /** Cart hand-off base URL (the build's addUrl). */
  addUrl?: string;
  /** The shop is not selling yet: captions offer the launch list instead. */
  comingSoon?: boolean;
  onReady?: () => void;
  /** A poster of the opening frame stands in front: parts land seated (no
   *  build-in) and the canvas fades in only once the drone is complete. */
  poster?: boolean;
  /** The canvas has fully replaced the poster (or there was none to replace). */
  onRevealed?: () => void;
  /** The film cannot run (load failed, context lost, frame threw): show the static page. */
  onFailed?: () => void;
};

const NO_PARTS: Record<string, FilmPart> = {};
const AXES = ['x', 'y', 'z'] as const;

export function HeroFilm({model, section, partLinks = {}, parts = NO_PARTS, addUrl = '', comingSoon = true, onReady, poster = false, onRevealed, onFailed}: HeroFilmProps) {
  const host = useRef<HTMLDivElement>(null);
  const captionRefs = useRef<Array<HTMLDivElement | null>>([]);
  const lineRefs = useRef<Array<SVGLineElement | null>>([]);
  const dotRefs = useRef<Array<SVGCircleElement | null>>([]);
  const focusShot = useRef<((i: number) => void) | null>(null);
  const [beats, setBeats] = useState<BeatCopy[]>([]);
  const failedRef = useRef(onFailed);
  failedRef.current = onFailed;
  const revealedRef = useRef(onRevealed);
  revealedRef.current = onRevealed;
  // Read once per mount: the poster going away must not restart the film.
  const posterRef = useRef(poster);
  posterRef.current = poster;

  useEffect(() => {
    const el = host.current;
    const sec = section.current;
    if (!el || !sec) return;
    let disposed = false;
    const cleanup: Array<() => void> = [];
    const controller = new AbortController();
    cleanup.push(() => controller.abort());
    const TEST = new URLSearchParams(location.search).has('herotest');
    let failed = false;
    const fail = (why: unknown) => {
      if (failed || disposed) return;
      failed = true;
      console.error('[hero]', why);
      stop();
      failedRef.current?.();
    };

    const renderer = new THREE.WebGLRenderer({antialias: true, alpha: true, powerPreference: 'high-performance'});
    // Up to MAX_DPR; steps down for the session if frames stay slow.
    const res = adaptiveResolution({max: MAX_DPR, min: 1});
    renderer.setPixelRatio(res.ratio);
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.opacity = '0';
    el.append(renderer.domElement);
    cleanup.push(() => {
      renderer.setAnimationLoop(null);
      renderer.dispose();
      // dispose() keeps the context; browsers cap them at ~16 per page.
      renderer.forceContextLoss();
      renderer.domElement.remove();
    });
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(24, 1, 0.001, 50);
    let W = 1;
    let H = 1;
    const resize = () => {
      W = Math.max(1, el.clientWidth);
      H = Math.max(1, el.clientHeight);
      renderer.setPixelRatio(res.ratio);
      renderer.setSize(W, H, false);
      renderer.domElement.style.width = '100%';
      renderer.domElement.style.height = '100%';
      camera.aspect = W / H;
      camera.updateProjectionMatrix();
      measureScroll();
      readScroll();
      wake();
    };

    /* ---------------------------------------------------------- playhead
     * pos is the film's playhead (0..1). Two ways to move it:
     *  - a step (wheel gesture, key): a move in time to the next shot's stop,
     *    the page scroll following along. One step at a time; a gesture in
     *    the second half of a move queues the next one, a gesture earlier is
     *    ignored, so no wheel or trackpad speed can rush the film.
     *  - free scrolling (scrollbar drag, touch, a jump link): the playhead
     *    eases after the scroll, then settles on the nearest shot. */
    let shots: ShotDef[] = SHOTS;
    let target = 0;
    let pos = 0;
    const posVel = {v: 0};
    let secTop = 0;
    let secSpan = 1;
    const measureScroll = () => {
      const r = sec.getBoundingClientRect();
      secTop = r.top + scrollY;
      secSpan = Math.max(1, sec.offsetHeight - innerHeight);
    };
    const readScroll = () => {
      target = Math.min(1, Math.max(0, (scrollY - secTop) / secSpan));
    };
    const LAST = SEGS.length - 1;
    const stopP = (i: number) => (i <= 0 ? 0 : i >= LAST ? 1 : holdCentre(SEGS[i]));
    const stopY = (i: number) => secTop + stopP(i) * secSpan;
    const nearestStop = (p: number) => {
      let best = 0;
      for (let i = 1; i <= LAST; i++) if (Math.abs(stopP(i) - p) < Math.abs(stopP(best) - p)) best = i;
      return best;
    };
    const inFilm = (y: number) => y >= secTop - 2 && y <= secTop + secSpan + 2;
    type Step = {from: number; to: number; t0: number; dur: number; index: number; fromIndex: number};
    // The camera's curve for one step: cubic-bezier(0.32, 0, 0.2, 1), a quick
    // but soft start and a long landing.
    const camEase = (x: number) => {
      if (x <= 0) return 0;
      if (x >= 1) return 1;
      const x1 = 0.32;
      const x2 = 0.2;
      let t = x;
      for (let i = 0; i < 8; i++) {
        const bx = 3 * (1 - t) ** 2 * t * x1 + 3 * (1 - t) * t * t * x2 + t ** 3 - x;
        const dx = 3 * (1 - t) ** 2 * x1 + 6 * (1 - t) * t * (x2 - x1) + 3 * t * t * (1 - x2);
        if (Math.abs(bx) < 1e-6 || !dx) break;
        t = Math.min(1, Math.max(0, t - bx / dx));
      }
      return 3 * (1 - t) * t * t + t ** 3;
    };
    let step: Step | null = null;
    let queued: number | null = null;
    // The scroll position this film last set: its own scroll events are not
    // the visitor scrolling.
    let ownY = -1e9;
    const syncScroll = (p: number) => {
      const y = Math.round(secTop + p * secSpan);
      if (Math.abs(y - scrollY) < 1) return;
      ownY = y;
      scrollTo({top: y, behavior: 'instant' as ScrollBehavior});
    };
    const goToStop = (index: number, settle = false) => {
      const i = Math.max(0, Math.min(LAST, index));
      const to = stopP(i);
      if (Math.abs(to - pos) < 1e-4) return;
      // The move takes the time its travel weight asks for: a long crane to
      // the exploded drone is slower than a hop between two boards.
      const w = SHOTS[i].travel || 1;
      const dur = settle ? 650 : 900 + 620 * Math.min(1.6, w);
      const at = nearestStop(pos);
      step = {from: pos, to, t0: performance.now(), dur, index: i, fromIndex: Math.abs(stopP(at) - pos) < 0.01 ? at : -9};
      posVel.v = 0;
      wake();
    };
    const request = (dir: number) => {
      if (step) {
        const k = (performance.now() - step.t0) / step.dur;
        if (k > 0.5 && queued === null) {
          const n = step.index + dir;
          if (n >= 0 && n <= LAST) queued = n;
        }
        return;
      }
      goToStop(nearestStop(pos) + dir);
    };
    let settleTimer = 0;
    const scheduleSettle = () => {
      clearTimeout(settleTimer);
      if (step) return;
      settleTimer = window.setTimeout(() => {
        if (step || !inFilm(scrollY) || performance.now() - lastWheel < 300) return;
        readScroll();
        const i = nearestStop(target);
        if (Math.abs(stopY(i) - scrollY) > 3) {
          pos = target;
          goToStop(i, true);
        }
      }, 240);
    };
    cleanup.push(() => clearTimeout(settleTimer));
    const onScroll = () => {
      if (Math.abs(scrollY - ownY) <= 1.5) return;
      // The visitor took over (scrollbar, touch, a link): the move gives way.
      step = null;
      queued = null;
      readScroll();
      wake();
      scheduleSettle();
    };
    addEventListener('scroll', onScroll, {passive: true});
    cleanup.push(() => removeEventListener('scroll', onScroll));
    // A scrollable box under the pointer (the kit's list) keeps its own wheel.
    const scrollsItself = (t: EventTarget | null, dy: number) => {
      for (let n = t as HTMLElement | null; n && n !== sec; n = n.parentElement) {
        if (n.scrollHeight > n.clientHeight + 1 && /(auto|scroll)/.test(getComputedStyle(n).overflowY)) {
          if (dy > 0 ? n.scrollTop + n.clientHeight < n.scrollHeight - 1 : n.scrollTop > 0) return true;
        }
      }
      return false;
    };
    let lastWheel = 0;
    let lastAbs = 0;
    let gestureSpent = false;
    let spentAt = 0;
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || failed) return;
      const dy = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? innerHeight : 1);
      if (!dy || !inFilm(scrollY) || scrollsItself(e.target, dy)) return;
      const now = performance.now();
      const gap = now - lastWheel;
      const abs = Math.abs(dy);
      // A new gesture: after a pause, a detented mouse notch, or a fresh flick
      // rising out of a decaying momentum tail.
      const fresh = gap > 200 || (gap > 80 && abs >= 40) || (gestureSpent && now - spentAt > 350 && abs >= 40 && lastAbs < 20 && abs > lastAbs * 2);
      lastWheel = now;
      lastAbs = abs;
      if (fresh) gestureSpent = false;
      const dir = dy > 0 ? 1 : -1;
      const cur = step ? step.index : nearestStop(pos);
      const atEnd = (dir > 0 && cur >= LAST) || (dir < 0 && cur <= 0);
      // Past either end, and not in a move: the page scrolls on as usual.
      if (atEnd && !step && Math.abs(scrollY - stopY(cur)) < 3) return;
      e.preventDefault();
      if (gestureSpent || abs < 2) return;
      gestureSpent = true;
      spentAt = now;
      if (atEnd) goToStop(cur);
      else request(dir);
    };
    addEventListener('wheel', onWheel, {passive: false});
    cleanup.push(() => removeEventListener('wheel', onWheel));
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || !inFilm(scrollY)) return;
      const t = e.target as HTMLElement | null;
      if (t && (/^(INPUT|TEXTAREA|SELECT|BUTTON)$/.test(t.tagName) || t.isContentEditable)) return;
      const dir = ['ArrowDown', 'PageDown'].includes(e.key) || (e.key === ' ' && !e.shiftKey) ? 1 : ['ArrowUp', 'PageUp'].includes(e.key) || (e.key === ' ' && e.shiftKey) ? -1 : 0;
      if (!dir) return;
      const cur = step ? step.index : nearestStop(pos);
      if (cur + dir < 0 || cur + dir > LAST) return;
      e.preventDefault();
      request(dir);
    };
    addEventListener('keydown', onKey);
    cleanup.push(() => removeEventListener('keydown', onKey));
    const ro = new ResizeObserver(resize);
    ro.observe(el);
    // Layout above or inside the section can move (fonts, the kit resolving):
    // keep the scroll mapping true.
    const roPage = new ResizeObserver(() => {
      measureScroll();
      readScroll();
      wake();
    });
    roPage.observe(document.body);
    cleanup.push(() => {
      ro.disconnect();
      roPage.disconnect();
    });
    const onLost = (e: Event) => {
      e.preventDefault();
      fail('webgl context lost');
    };
    renderer.domElement.addEventListener('webglcontextlost', onLost);
    cleanup.push(() => renderer.domElement.removeEventListener('webglcontextlost', onLost));

    // A breath of hand-held life: the view leans a degree toward the pointer.
    const lean = {x: 0, y: 0, tx: 0, ty: 0};
    const onPointer = (e: PointerEvent) => {
      lean.tx = (e.clientX / innerWidth) * 2 - 1;
      lean.ty = (e.clientY / innerHeight) * 2 - 1;
      wake();
    };
    addEventListener('pointermove', onPointer, {passive: true});
    cleanup.push(() => removeEventListener('pointermove', onPointer));

    /* ------------------------------------------------------------ studio */
    const studio = dressStudio(renderer, scene);
    cleanup.push(() => studio.dispose());
    // Depth: what lies well behind the subject sinks into the background.
    const fog = new THREE.Fog(0x0b0a09, 1, 3);
    scene.fog = fog;

    // A soft contact shadow for the assembled drone: a radial gradient disc.
    const shadowTex = (() => {
      const c = document.createElement('canvas');
      c.width = c.height = 128;
      const g = c.getContext('2d')!;
      const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
      grad.addColorStop(0, 'rgba(0,0,0,0.8)');
      grad.addColorStop(0.5, 'rgba(0,0,0,0.35)');
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = grad;
      g.fillRect(0, 0, 128, 128);
      return new THREE.CanvasTexture(c);
    })();
    const shadowMat = new THREE.MeshBasicMaterial({map: shadowTex, transparent: true, depthWrite: false, opacity: 0});
    // A pool of warm floor under the assembled drone: something to stand on,
    // so the contact shadow and the lift of the motor test read.
    const poolTex = (() => {
      const c = document.createElement('canvas');
      c.width = c.height = 128;
      const g = c.getContext('2d')!;
      const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
      // Brighter than the contact shadow is dark, and wider than it, so a lit
      // ring of floor shows around the shadow.
      grad.addColorStop(0, 'rgba(78,70,61,0.72)');
      grad.addColorStop(0.5, 'rgba(62,56,49,0.42)');
      grad.addColorStop(1, 'rgba(48,43,38,0)');
      g.fillStyle = grad;
      g.fillRect(0, 0, 128, 128);
      const t = new THREE.CanvasTexture(c);
      t.colorSpace = THREE.SRGBColorSpace;
      return t;
    })();
    const poolMat = new THREE.MeshBasicMaterial({map: poolTex, transparent: true, depthWrite: false, opacity: 0, fog: false});
    const pool = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), poolMat);
    pool.rotation.x = -Math.PI / 2;
    pool.renderOrder = -2;
    scene.add(pool);
    cleanup.push(() => {
      pool.geometry.dispose();
      poolMat.dispose();
      poolTex.dispose();
    });
    const shadow = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), shadowMat);
    shadow.rotation.x = -Math.PI / 2;
    shadow.renderOrder = -1;
    scene.add(shadow);
    cleanup.push(() => {
      shadow.geometry.dispose();
      shadowMat.dispose();
      shadowTex.dispose();
    });

    /* ------------------------------------------------------- the assembly */
    let asm: Assembly | null = null;
    const units: Unit[] = [];
    // Parts land exploded and fly home as their chunk arrives: the drone
    // assembling is the loading screen. Remaining build-in per part, 1 to 0.
    const buildIn = new Map<Unit, {start: number; dur: number}>();
    let clock = 0;
    let nextStart = 0;
    let ready = false;

    // Shot framing, solved from geometry once parts have landed.
    let states: CamState[] = [];
    let droneRadius = 0.1;
    const droneCentre = new THREE.Vector3();
    let floorY = 0;
    const tmpBox = new THREE.Box3();
    const tmpSphere = new THREE.Sphere();
    const sphereOf = (nodes: THREE.Object3D[]) => {
      tmpBox.makeEmpty();
      for (const n of nodes) tmpBox.expandByObject(n);
      return tmpBox.isEmpty() ? null : tmpBox.getBoundingSphere(tmpSphere).clone();
    };
    const groupUnits = (shot: ShotDef) => {
      if (!asm || !shot.focus) return units;
      const ids = asm.groups[shot.focus] ?? [];
      return ids.map((id) => asm!.units.get(id)).filter((u): u is Unit => Boolean(u));
    };
    const solveStates = () => {
      if (!units.length || !asm) return;
      const saved = units.map((u) => u.node.position.clone());
      // Measured in the seated rotation: a part mid-tumble frames nothing.
      for (const u of units) {
        const b = bodies.get(u);
        if (b) u.node.quaternion.copy(b.q0);
      }
      const byExplode = new Map<number, Map<string, THREE.Box3 | null>>();
      const frameAt = (e: number, shot: ShotDef) => {
        let m = byExplode.get(e);
        if (!m) {
          m = new Map();
          byExplode.set(e, m);
        }
        const key = `${shot.focus ?? '*'}|${shot.frameKinds?.join(',') ?? ''}`;
        if (!m.has(key)) {
          applyExplode(units, e);
          asm!.world.updateMatrixWorld(true);
          const g = groupUnits(shot);
          const core = shot.frameKinds ? g.filter((u) => shot.frameKinds!.includes(u.kind)) : g;
          tmpBox.makeEmpty();
          // A core part not landed yet frames nothing here, so the caller falls
          // back to the drone, never to a lone boot or screw of the group.
          for (const u of core) tmpBox.expandByObject(u.node);
          m.set(key, tmpBox.isEmpty() ? null : tmpBox.clone());
        }
        return m.get(key)!;
      };
      states = shots.map((shot) => {
        // A part not loaded yet (a deep link on a cold load) frames the drone
        // that is there; the camera eases onto the part once it lands.
        const b = frameAt(shot.explode, shot) ?? frameAt(shot.explode, {...shot, focus: undefined, frameKinds: undefined}) ?? new THREE.Box3(new THREE.Vector3(-0.1, -0.1, -0.1), new THREE.Vector3(0.1, 0.1, 0.1));
        const corners = [0, 1, 2, 3, 4, 5, 6, 7].map(
          (i) => new THREE.Vector3(i & 1 ? b.max.x : b.min.x, i & 2 ? b.max.y : b.min.y, i & 4 ? b.max.z : b.min.z),
        );
        return {
          target: b.getCenter(new THREE.Vector3()),
          box: corners,
          reach: b.getBoundingSphere(new THREE.Sphere()).radius,
          fit: Boolean(shot.fit),
          yaw: shot.yaw,
          pitch: shot.pitch,
          fov: shot.fov,
          roll: shot.roll ?? 0,
          shift: shot.shift ?? [0, 0],
        };
      });
      applyExplode(units, 0);
      asm.world.updateMatrixWorld(true);
      const whole = sphereOf(units.map((u) => u.node));
      if (whole) {
        droneRadius = whole.radius;
        droneCentre.copy(whole.center);
      }
      tmpBox.makeEmpty();
      for (const u of units) tmpBox.expandByObject(u.node);
      floorY = tmpBox.min.y;
      units.forEach((u, i) => u.node.position.copy(saved[i]));
      camera.near = droneRadius / 200;
      camera.far = droneRadius * 40;
      camera.updateProjectionMatrix();
    };

    /* ------------------------------------------------------------ focus dim */
    // Parts outside the shot's subject render through twins of their materials
    // that are fully lit, then darkened and desaturated in the shader after
    // lighting and tone mapping: they keep their form (highlights, gradients)
    // and simply step back, under the same one-studio light. Two tiers: the
    // subject's own hardware (grommets, screws) steps back a little, the rest
    // of the drone a lot.
    type Tier = 'mid' | 'far';
    const tierU: Record<Tier, {uDimB: {value: number}; uDimS: {value: number}}> = {
      mid: {uDimB: {value: 1}, uDimS: {value: 1}},
      far: {uDimB: {value: 1}, uDimS: {value: 1}},
    };
    const twins = new Map<string, THREE.MeshStandardMaterial>();
    const twinSet = new Set<THREE.MeshStandardMaterial>();
    const twinOf = (m: THREE.Material, tier: Tier) => {
      const src = ((m.userData?.normal as THREE.Material | undefined) ?? m) as THREE.MeshStandardMaterial;
      const key = `${src.uuid}|${tier}`;
      let t = twins.get(key);
      if (!t) {
        t = src.clone();
        t.userData = {normal: src};
        const u = tierU[tier];
        t.onBeforeCompile = (shader) => {
          shader.uniforms.uDimB = u.uDimB;
          shader.uniforms.uDimS = u.uDimS;
          shader.fragmentShader = shader.fragmentShader
            .replace('void main() {', 'uniform float uDimB;\nuniform float uDimS;\nvoid main() {')
            // Before fog, so a dimmed part far back still fades into the
            // background colour instead of below it.
            .replace(
              '#include <fog_fragment>',
              // Toward the background colour (#0b0a09, output space), not black:
              // a dimmed part sinks into the dark instead of cutting a hole in it.
              'gl_FragColor.rgb = mix(vec3(0.043, 0.039, 0.035), mix(vec3(dot(gl_FragColor.rgb, vec3(0.2126, 0.7152, 0.0722))), gl_FragColor.rgb, uDimS), uDimB);\n#include <fog_fragment>',
            );
        };
        // Both tiers are one program; only the uniforms differ.
        t.customProgramCacheKey = () => 'dim';
        twins.set(key, t);
        twinSet.add(t);
      }
      return t;
    };
    cleanup.push(() => {
      for (const t of twinSet) t.dispose();
    });
    // Parts between the camera and the subject are not just dimmed: they turn
    // to a faint ghost, so a top plate or a prop blade never covers the part.
    const ghosts = new Map<THREE.Material, THREE.MeshStandardMaterial>();
    const ghostSet = new Set<THREE.MeshStandardMaterial>();
    const ghostOf = (m: THREE.Material) => {
      const src = ((m.userData?.normal as THREE.Material | undefined) ?? m) as THREE.MeshStandardMaterial;
      let g = ghosts.get(src);
      if (!g) {
        // Through the far dim tier, so a ghost is dark and grey, not a fully lit
        // x-ray of the part.
        g = src.clone();
        g.onBeforeCompile = twinOf(src, 'far').onBeforeCompile;
        g.customProgramCacheKey = () => 'dim';
        g.transparent = true;
        g.depthWrite = false;
        // Front faces only: a see-through part never shows its own insides.
        g.side = THREE.FrontSide;
        g.userData = {normal: src};
        ghosts.set(src, g);
        ghostSet.add(g);
      }
      return g;
    };
    cleanup.push(() => {
      for (const g of ghostSet) g.dispose();
    });
    const ray = new THREE.Ray();
    const hit = new THREE.Vector3();
    const occludersFor = (shotIdx: number, focus: Set<Unit>) => {
      const st = states[shotIdx];
      if (!st) return new Set<Unit>();
      const cp = Math.cos(st.pitch);
      const dist = fitDistance(st, shots[shotIdx].fill);
      const eye = new THREE.Vector3(
        st.target.x + cp * Math.cos(st.yaw) * dist,
        st.target.y + Math.sin(st.pitch) * dist,
        st.target.z + cp * Math.sin(st.yaw) * dist,
      );
      const subj = sphereOf([...focus].map((u) => u.node));
      if (!subj) return new Set<Unit>();
      const fwd = subj.center.clone().sub(eye).normalize();
      const right = new THREE.Vector3().crossVectors(fwd, WORLD_UP).normalize();
      const up = new THREE.Vector3().crossVectors(right, fwd);
      const samples: THREE.Vector3[] = [];
      for (const a of [-0.8, -0.4, 0, 0.4, 0.8]) for (const b of [-0.8, -0.4, 0, 0.4, 0.8]) samples.push(subj.center.clone().addScaledVector(right, a * subj.radius).addScaledVector(up, b * subj.radius));
      const out = new Set<Unit>();
      const subjDist = eye.distanceTo(subj.center);
      const halfV = THREE.MathUtils.degToRad(st.fov) / 2;
      const coneCos = Math.cos(Math.atan(Math.tan(halfV) * Math.max(1, camera.aspect)) * 1.15);
      const toU = new THREE.Vector3();
      for (const u of units) {
        if (focus.has(u)) continue;
        tmpBox.makeEmpty().expandByObject(u.node);
        // Anything in view and much nearer the lens than the subject is
        // foreground clutter: a blade sweeping past the glass.
        const c = tmpBox.getCenter(toU);
        const d = Math.max(0, tmpBox.distanceToPoint(eye));
        if (d < subjDist * 0.75 && c.sub(eye).normalize().dot(fwd) > coneCos) {
          out.add(u);
          continue;
        }
        for (const p of samples) {
          ray.origin.copy(eye);
          ray.direction.copy(p).sub(eye).normalize();
          if (ray.intersectBox(tmpBox, hit) && hit.distanceTo(eye) < eye.distanceTo(p) - subj.radius * 0.1) {
            out.add(u);
            break;
          }
        }
      }
      return out;
    };
    let dimKey = '';
    let dimmed: THREE.Mesh[] = [];
    let ghosted: THREE.Mesh[] = [];
    const setDim = (shotIdx: number) => {
      const key = String(shotIdx);
      if (key === dimKey || !asm) return;
      dimKey = key;
      const tDim = performance.now();
      applyDim(shotIdx);
      performance.measure('hero:dim', {start: tDim});
    };
    const applyDim = (shotIdx: number) => {
      if (!asm) return;
      lastBright = -1;
      for (const m of [...dimmed, ...ghosted]) m.material = (m.material as THREE.Material).userData.normal ?? m.material;
      dimmed = [];
      ghosted = [];
      const shot = shots[shotIdx];
      if (!shot?.focus) return;
      const focus = new Set(groupUnits(shot));
      // The subject has not landed yet (a deep link on a cold load): nothing
      // to set apart, so nothing is dimmed; the chunk landing resets this.
      if (shot.frameKinds && ![...focus].some((u) => shot.frameKinds!.includes(u.kind))) return;
      // The core (frameKinds) is what must never be covered; the rest of the
      // group (grommets, screws) may ghost too when it stands in front of it.
      const core = new Set(shot.frameKinds ? [...focus].filter((u) => shot.frameKinds!.includes(u.kind)) : focus);
      const ghostUnits = occludersFor(shotIdx, core.size ? core : focus);
      const keep = new Set<THREE.Object3D>();
      for (const u of focus) if (!ghostUnits.has(u)) u.node.traverse((o) => keep.add(o));
      const ghost = new Set<THREE.Object3D>();
      for (const u of ghostUnits) u.node.traverse((o) => ghost.add(o));
      // The subject's own hardware steps back only a little when it is right
      // by the subject; further out it is just more of the drone.
      const mid = new Set<THREE.Object3D>();
      const coreSphere = sphereOf([...(core.size ? core : focus)].map((u) => u.node));
      for (const u of focus) {
        if (core.has(u) || ghostUnits.has(u)) continue;
        const c = tmpBox.setFromObject(u.node).getCenter(new THREE.Vector3());
        if (!shot.restFar && (!coreSphere || c.distanceTo(coreSphere.center) < coreSphere.radius * 1.3)) u.node.traverse((o) => mid.add(o));
      }
      asm.parts.traverse((o) => {
        if (!(o instanceof THREE.Mesh) || o.userData.disc) return;
        if (ghost.has(o)) {
          o.material = ghostOf(o.material as THREE.Material);
          ghosted.push(o);
        } else if (mid.has(o) && core.size < focus.size) {
          o.material = twinOf(o.material as THREE.Material, 'mid');
          dimmed.push(o);
        } else if (!keep.has(o)) {
          o.material = twinOf(o.material as THREE.Material, 'far');
          dimmed.push(o);
        }
      });
    };
    let lastBright = -1;
    /** amount: the shot's dim, 0 (none) to about 0.85 (a part close-up). */
    const setBrightness = (amount: number) => {
      if (Math.abs(amount - lastBright) < 1e-3) return;
      lastBright = amount;
      const k = Math.min(1, amount / 0.85);
      tierU.far.uDimB.value = 1 - 0.92 * k;
      tierU.far.uDimS.value = 1 - 0.65 * k;
      tierU.mid.uDimB.value = 1 - 0.5 * k;
      tierU.mid.uDimS.value = 1 - 0.35 * k;
      for (const g of ghostSet) {
        g.opacity = 1 - 0.94 * k;
        g.visible = g.opacity > 0.03;
      }
    };

    /* ---------------------------------------------------------- the camera */
    const cam = {target: new THREE.Vector3(), pos: new THREE.Vector3(), fov: 24, roll: 0, sx: 0, sy: 0};
    let curReach = 0;
    const camVel = Array.from({length: 9}, () => ({v: 0}));
    let camSeeded = false;
    const want = {target: new THREE.Vector3(), pos: new THREE.Vector3(), fov: 24, roll: 0, sx: 0, sy: 0};
    // How far back the camera sits for the subject's box, seen from the shot's
    // angle, to fill `fill` of the viewport in its tighter direction.
    const fF = new THREE.Vector3();
    const fR = new THREE.Vector3();
    const fU = new THREE.Vector3();
    const fD = new THREE.Vector3();
    const fitDistance = (s: CamState, fill: number) => {
      const cp = Math.cos(s.pitch);
      fF.set(-cp * Math.cos(s.yaw), -Math.sin(s.pitch), -cp * Math.sin(s.yaw));
      fR.crossVectors(fF, WORLD_UP).normalize();
      fU.crossVectors(fR, fF);
      let w = 0;
      let h = 0;
      let d = 0;
      for (const c of s.box) {
        fD.subVectors(c, s.target);
        w = Math.max(w, Math.abs(fD.dot(fR)));
        h = Math.max(h, Math.abs(fD.dot(fU)));
        d = Math.max(d, -fD.dot(fF));
      }
      const tanV = Math.tan(THREE.MathUtils.degToRad(s.fov) / 2);
      // A shot that must clear a panel (the ending, beside the kit) fits the
      // room left on its far side by the shift; the others are tuned by eye.
      const fits = s.fit;
      const roomX = fits ? 1 - Math.abs(s.shift[0]) : 1;
      const roomY = fits ? 1 - Math.abs(s.shift[1]) : 1;
      return Math.max(h / (fill * tanV * roomY), w / (fill * tanV * camera.aspect * roomX)) + d * 0.5;
    };
    const solveCamera = (p: number, over?: Playhead) => {
      if (!states.length) return;
      const ph = over ?? playhead(SEGS, p);
      const A = states[ph.from];
      const B = states[ph.to];
      const t = ph.t;
      const fov = THREE.MathUtils.lerp(A.fov, B.fov, t);
      const distA = fitDistance(A, shots[ph.from].fill);
      const distB = fitDistance(B, shots[ph.to].fill);
      // Dolly in log space: equal scroll, equal sense of speed, near or far.
      let dist = Math.exp(THREE.MathUtils.lerp(Math.log(distA), Math.log(distB), t));
      want.target.lerpVectors(A.target, B.target, t);
      let yaw = lerpAngle(A.yaw, B.yaw, t);
      let pitch = THREE.MathUtils.lerp(A.pitch, B.pitch, t);
      if (ph.from !== ph.to) {
        // Pull out and crane up between two subjects far apart, then dive in.
        const sep = Math.min(1, A.target.distanceTo(B.target) / Math.max(1e-6, droneRadius));
        const arc = Math.sin(Math.PI * ph.raw);
        dist *= 1 + 0.45 * arc * sep;
        pitch += 0.1 * arc * sep;
      }
      yaw += lean.x * 0.03;
      pitch = THREE.MathUtils.clamp(pitch + lean.y * 0.018, 0.05, 1.5);
      const cp = Math.cos(pitch);
      want.pos.set(
        want.target.x + cp * Math.cos(yaw) * dist,
        want.target.y + Math.sin(pitch) * dist,
        want.target.z + cp * Math.sin(yaw) * dist,
      );
      want.fov = fov;
      want.roll = THREE.MathUtils.lerp(A.roll, B.roll, t);
      want.sx = THREE.MathUtils.lerp(A.shift[0], B.shift[0], t);
      want.sy = THREE.MathUtils.lerp(A.shift[1], B.shift[1], t);
      curReach = THREE.MathUtils.lerp(A.reach, B.reach, t);
      return ph;
    };
    const applyCamera = (dt: number) => {
      const k = camSeeded ? 0.14 : 0;
      // A plain loop: this runs every frame and should leave no garbage.
      for (let i = 0; i < 3; i++) {
        const a = AXES[i];
        cam.target[a] = k ? damp(cam.target[a], want.target[a], camVel[i], k, dt) : want.target[a];
        cam.pos[a] = k ? damp(cam.pos[a], want.pos[a], camVel[i + 3], k, dt) : want.pos[a];
      }
      cam.fov = k ? damp(cam.fov, want.fov, camVel[6], k, dt) : want.fov;
      cam.sx = k ? damp(cam.sx, want.sx, camVel[7], k, dt) : want.sx;
      cam.sy = k ? damp(cam.sy, want.sy, camVel[8], k, dt) : want.sy;
      cam.roll = want.roll;
      camSeeded = true;
      camera.position.copy(cam.pos);
      camera.up.set(0, 1, 0);
      camera.lookAt(cam.target);
      camera.rotateZ(cam.roll);
      camera.fov = cam.fov;
      // A shift lens: the subject sits off centre without bending perspective.
      camera.setViewOffset(W, H, (-cam.sx * W) / 2, (cam.sy * H) / 2, W, H);
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld();
    };

    /* ------------------------------------------------------------ captions */
    const anchorOf = new Map<number, THREE.Object3D[]>();
    // What a callout points at: the board itself (its SMD parts are merged
    // into one mesh per colour, so no single chip can be picked), the top
    // plate for the frame, otherwise the shot's core part.
    const anchorNodes = (shot: ShotDef): THREE.Object3D[] => {
      const g = groupUnits(shot);
      const core = shot.frameKinds ? g.filter((u) => shot.frameKinds!.includes(u.kind)) : g;
      const top = shot.focus === 'frame' ? g.filter((u) => u.kind === 'top') : [];
      if (top.length) return top.map((u) => u.node);
      return (core.length ? core : g).map((u) => u.node);
    };
    const tmpV = new THREE.Vector3();
    // Last alpha written per caption: a hidden caption is not rewritten every
    // frame (no strings, no style invalidation while the film moves).
    const captionLast: number[] = [];
    const updateCaptions = (p: number) => {
      shots.forEach((shot, i) => {
        const box = captionRefs.current[i];
        if (!box) return;
        const a = ready ? captionAlpha(SEGS[i], p) : 0;
        if (a < 0.001 && captionLast[i] === 0) return;
        captionLast[i] = a < 0.001 ? 0 : a;
        // Opacity only: the caption stays in the accessibility tree, and the
        // page scrolls to its shot when its link takes keyboard focus.
        box.style.opacity = a.toFixed(3);
        // The features follow the title in, one after another (CSS reads --a).
        box.style.setProperty('--a', a.toFixed(3));
        box.style.pointerEvents = a > 0.5 ? 'auto' : 'none';
        box.style.transform = `translateY(${((1 - a) * 10).toFixed(1)}px)`;
        const line = lineRefs.current[i];
        const dot = dotRefs.current[i];
        if (!line || !dot) return;
        if (a < 0.01) {
          line.style.opacity = dot.style.opacity = '0';
          return;
        }
        // Leader line from the caption to the part, like a drawing callout.
        let nodes = anchorOf.get(i);
        if (!nodes) {
          nodes = anchorNodes(shot);
          anchorOf.set(i, nodes);
        }
        const s = sphereOf(nodes);
        if (!s) return;
        tmpV.copy(s.center).project(camera);
        const x = (tmpV.x * 0.5 + 0.5) * W;
        const y = (-tmpV.y * 0.5 + 0.5) * H;
        // From just right of the title's first line (offsets: no forced layout,
        // the caption only ever moves by transform).
        // The title's text span (inline): its width is the text, not the block;
        // offsets are relative to the caption box, its offset parent.
        const title = box.firstElementChild as HTMLElement | null;
        const text = title?.firstElementChild as HTMLElement | null;
        const x0 = box.offsetLeft + (text ? text.offsetLeft + text.offsetWidth : box.offsetWidth) + 14;
        const y0 = box.offsetTop + (title ? title.offsetTop + Math.min(26, title.offsetHeight / 2) : 14);
        // End on the part, a little in from its silhouette on the caption side.
        const rPx = (s.radius / Math.max(1e-6, s.center.distanceTo(camera.position))) * (H / 2) / Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);
        const span = Math.max(1, Math.hypot(x - x0, y - y0));
        // Most callouts end near the subject's centre (the MCU sits there); the
        // ESC's centre is a field of FETs, so its line stops nearer its edge.
        const k = Math.min(0.9, (rPx * (shot.id === 'esc' ? 0.55 : 0.15)) / span);
        const x1 = x + (x0 - x) * k;
        const y1 = y + (y0 - y) * k;
        line.setAttribute('x1', x0.toFixed(1));
        line.setAttribute('y1', y0.toFixed(1));
        line.setAttribute('x2', x1.toFixed(1));
        line.setAttribute('y2', y1.toFixed(1));
        const len = Math.hypot(x1 - x0, y1 - y0);
        line.style.strokeDasharray = `${len}`;
        line.style.strokeDashoffset = `${(len * (1 - Math.min(1, a * 1.4))).toFixed(1)}`;
        line.style.opacity = a.toFixed(3);
        dot.setAttribute('cx', x1.toFixed(1));
        dot.setAttribute('cy', y1.toFixed(1));
        dot.style.opacity = Math.max(0, a * 1.6 - 0.6).toFixed(3);
        // A ring that lands from wide to its resting size as the callout arrives.
        dot.setAttribute('r', (4 + 6 * Math.max(0, 1 - a * 1.4)).toFixed(2));
      });
    };

    /* ---------------------------------------------------------------- loop */
    let running = false;
    let onScreen = true;
    let last = performance.now();
    let lastP = -1;
    const tmpOff = new THREE.Vector3();
    const prevPos = new THREE.Vector3();
    const movingNodes = new Set<THREE.Object3D>();
    // Props spin about their motor's shaft; each carries the soft disc it blurs into.
    type Spinner = {u: Unit; q0: THREE.Quaternion; axis: THREE.Vector3; centre: THREE.Vector3; dir: number; disc: THREE.Mesh; discQ: THREE.Quaternion; blades: THREE.Mesh[]};
    let spinners: Spinner[] = [];
    // Everything that turns on a shaft (bell, prop, prop nut or prop screws), from the loader.
    let rotors: Rotor[] = [];
    // A spinning prop reads as a soft disc, the way an eye or a camera sees it.
    const discTex = (() => {
      const c = document.createElement('canvas');
      c.width = c.height = 128;
      const g = c.getContext('2d')!;
      const grad = g.createRadialGradient(64, 64, 6, 64, 64, 64);
      // Dark smoke, thin near the hub (the blade roots are narrow) and
      // densest across the middle of the sweep, fading out at the tips; lit by
      // the studio like the blades it stands for.
      grad.addColorStop(0, 'rgba(22,22,24,0.25)');
      grad.addColorStop(0.2, 'rgba(22,22,24,0.3)');
      grad.addColorStop(0.6, 'rgba(24,24,27,0.42)');
      grad.addColorStop(0.86, 'rgba(24,24,27,0.25)');
      grad.addColorStop(0.97, 'rgba(24,24,27,0)');
      g.fillStyle = grad;
      g.fillRect(0, 0, 128, 128);
      return new THREE.CanvasTexture(c);
    })();
    discTex.colorSpace = THREE.SRGBColorSpace;
    const discMat = new THREE.MeshStandardMaterial({map: discTex, transparent: true, depthWrite: false, opacity: 0, side: THREE.DoubleSide, roughness: 0.35, metalness: 0});
    // A flat disc needs no separate back pass: one program, one draw per prop.
    discMat.forceSinglePass = true;
    // Its own env map so the intensity is honoured: a haze reflects little.
    discMat.envMap = studio.env;
    discMat.envMapIntensity = 0.45;
    const discGeo = new THREE.CircleGeometry(1, 48);
    cleanup.push(() => {
      discTex.dispose();
      discMat.dispose();
      discGeo.dispose();
    });
    // The motor in its close-up turns its rotor (bell and prop) slowly over the hold.
    let motorTurn: Rotor | null = null;
    let alive = 0;
    // Props clocked 60 degrees (half their 120 degree blade spacing) on the
    // shaft: from the wide shots' angles no blade points at the lens, where it
    // would foreshorten into a sliver that reads as a prop standing on edge.
    let spin = Math.PI / 3;
    // Seconds since the last shot arrived, or -1 when away from it.
    let armT = -1;
    const qSpin = new THREE.Quaternion();
    const vA = new THREE.Vector3();
    const vB = new THREE.Vector3();
    const prepareSpinners = () => {
      // Measured with every part seated, where a prop sits on its motor.
      const saved = units.map((u) => u.node.position.clone());
      for (const u of units) {
        const b = bodies.get(u);
        if (b) u.node.quaternion.copy(b.q0);
      }
      applyExplode(units, 0);
      asm?.world.updateMatrixWorld(true);
      rotors = asm?.rotors ?? [];
      // Turning parts pivot on the shaft, so a spring tilt never swings them off
      // it, and start clocked where the frame loop will hold them: the first
      // frame after load already shows the props at rest, not a frame later.
      for (const r of rotors) {
        for (const part of r.parts) {
          const body = part.unit && bodies.get(part.unit);
          if (body) {
            body.pivot.copy(part.pivot);
            body.local.setFromAxisAngle(part.axis, spin * r.dir);
          } else if (!part.unit) spinPart(part, spin * r.dir);
        }
      }
      spinners = rotors
        .filter((r) => r.prop)
        .map((r) => {
          const u = r.prop!;
          const sp = r.parts.find((x) => x.unit === u)!;
          const q0 = u.node.quaternion.clone();
          const box = new THREE.Box3();
          const inv = u.node.matrixWorld.clone().invert();
          const meshes: THREE.Mesh[] = [];
          u.node.traverse((o) => {
            if (o instanceof THREE.Mesh) {
              meshes.push(o);
              o.geometry.computeBoundingBox();
              box.union(o.geometry.boundingBox!.clone().applyMatrix4(o.matrixWorld).applyMatrix4(inv));
            }
          });
          const size = box.getSize(new THREE.Vector3());
          const axis = sp.axis.clone();
          const centre = sp.pivot.clone();
          // Sweep radius: the farthest vertex from the hub axis.
          let sweep = 0;
          const v = new THREE.Vector3();
          for (const m of meshes) {
            const toNode = inv.clone().multiply(m.matrixWorld);
            const pos = m.geometry.attributes.position;
            for (let i = 0; i < pos.count; i += 3) {
              v.fromBufferAttribute(pos, i).applyMatrix4(toNode).sub(centre);
              v.addScaledVector(axis, -v.dot(axis));
              sweep = Math.max(sweep, v.length());
            }
          }
          // The disc is the prop's sibling, not its child: a prop node can be a
          // mesh itself, and hiding the blades must not hide the disc.
          const disc = new THREE.Mesh(discGeo, discMat);
          disc.userData.disc = true;
          const discQ = q0.clone().multiply(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), axis));
          disc.scale.copy(u.node.scale).multiplyScalar((sweep || Math.max(size.x, size.y, size.z) / 2) * 0.94);
          disc.visible = false;
          disc.renderOrder = 2;
          u.node.parent?.add(disc);
          movingNodes.add(disc);
          return {u, q0, axis, centre, dir: r.dir, disc, discQ, blades: meshes};
        });
      // Seated centres in parent space, for the frame's choreography.
      const parent = units[0]?.node.parent;
      if (parent) {
        parent.updateWorldMatrix(true, false);
        parent.getWorldQuaternion(parentQInv).invert();
        parentScale = parent.getWorldScale(new THREE.Vector3()).x || 1;
        upP.set(0, 1, 0).applyQuaternion(parentQInv).normalize();
        droneCentreP.copy(parent.worldToLocal(droneCentre.clone()));
      }
      arms.length = 0;
      armsSorted = false;
      for (const b of bodies.values()) {
        b.seat.copy(b.pivot).multiply(b.u.node.scale).applyQuaternion(b.q0).add(b.u.base);
        if (b.u.kind === 'arm') arms.push(b);
      }
      units.forEach((u, i) => u.node.position.copy(saved[i]));
      asm?.world.updateMatrixWorld(true);
      const shotMotor = SHOTS.find((x) => x.id === 'motor');
      const mu = shotMotor ? groupUnits(shotMotor).find((u) => u.kind === 'motor') : undefined;
      motorTurn = rotors.find((r) => r.motor === mu) ?? null;
    };

    /* -------------------------------------------------------------- bodies
     * Every part is a mass on a critically damped spring. Its target is where
     * the film wants it (the explode, a nudge from a shot); the spring gets it
     * there the way a weighted object moves, easing off and settling without a
     * bounce. Heavy parts (plates, boards) are slower than light ones. */
    type Body = {
      u: Unit;
      q0: THREE.Quaternion;
      /** Rotation centre in node space, unscaled: the box centre, a prop's hub. */
      pivot: THREE.Vector3;
      /** Longest box axis in node space (an arm's length, a plate's length). */
      long: THREE.Vector3;
      halfLen: number;
      /** Radius in parent units. */
      radius: number;
      /** Seated centre in parent space (set once everything has landed). */
      seat: THREE.Vector3;
      off: THREE.Vector3;
      vel: THREE.Vector3;
      tilt: THREE.Vector3;
      tiltVel: THREE.Vector3;
      /** Extra rotation in node space (a prop's spin, the motor's turn). */
      local: THREE.Quaternion;
    };
    const bodies = new Map<Unit, Body>();
    const makeBody = (u: Unit): Body => {
      u.node.updateWorldMatrix(true, true);
      const inv = u.node.matrixWorld.clone().invert();
      const box = new THREE.Box3();
      u.node.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          o.geometry.computeBoundingBox();
          box.union(o.geometry.boundingBox!.clone().applyMatrix4(o.matrixWorld).applyMatrix4(inv));
        }
      });
      if (box.isEmpty()) box.set(new THREE.Vector3(), new THREE.Vector3());
      const size = box.getSize(new THREE.Vector3());
      const long = size.x >= size.y && size.x >= size.z ? new THREE.Vector3(1, 0, 0) : size.y >= size.z ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(0, 0, 1);
      const sc = u.node.scale;
      const radius = (size.length() / 2) * Math.max(sc.x, sc.y, sc.z);
      // Parts land exploded (the build-in), so their springs start there.
      const off = offsetAt(u.moves, 1, new THREE.Vector3());
      return {
        u,
        q0: u.node.quaternion.clone(),
        pivot: box.getCenter(new THREE.Vector3()),
        long,
        halfLen: (Math.max(size.x, size.y, size.z) / 2) * Math.max(sc.x, sc.y, sc.z),
        radius,
        seat: new THREE.Vector3(),
        off,
        vel: new THREE.Vector3(),
        tilt: new THREE.Vector3(),
        tiltVel: new THREE.Vector3(),
        local: new THREE.Quaternion(),
      };
    };
    let snap = true;
    // Parent space (the assembly's own, CAD z-up and scaled) helpers.
    const parentQInv = new THREE.Quaternion();
    let parentScale = 1;
    const upP = new THREE.Vector3(0, 0, 1);
    const toCamP = new THREE.Vector3();
    const droneCentreP = new THREE.Vector3();
    const toParentDir = (v: THREE.Vector3) => v.applyQuaternion(parentQInv);
    // The presented part pops toward the lens on an underdamped spring.
    const present = {x: 0, v: 0};
    // The shot the film is holding on: which, for how long, how much.
    const life = {idx: -1, t: 0, amt: 0};
    let motorAng = 0;
    let motorFrom = 0;
    const coreCache = new Map<number, Set<Unit>>();
    const coreOf = (i: number) => {
      let c = coreCache.get(i);
      if (!c) {
        const shot = shots[i];
        const g = shot?.focus ? groupUnits(shot) : [];
        c = new Set(shot?.frameKinds ? g.filter((u) => shot.frameKinds!.includes(u.kind)) : g);
        coreCache.set(i, c);
      }
      return c;
    };
    const IDX = (id: string) => SHOTS.findIndex((x) => x.id === id);
    const FRAME_I = IDX('frame');
    const MOTOR_I = IDX('motor');
    const smooth01 = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
    const tgt = new THREE.Vector3();
    const rvT = new THREE.Vector3();
    const acc = new THREE.Vector3();
    const tmpA = new THREE.Vector3();
    const tmpB = new THREE.Vector3();
    const qTilt = new THREE.Quaternion();
    const qFull = new THREE.Quaternion();
    const vSide = new THREE.Vector3();
    const arms: Body[] = [];
    let armsSorted = false;

    const frame = () => {
      try {
        const now = performance.now();
        const dt = Math.min(0.05, (now - last) / 1000);
        last = now;
        clock += dt;
        const stepNow = step;
        if (step) {
          const k = Math.min(1, (now - step.t0) / step.dur);
          pos = step.from + (step.to - step.from) * k;
          target = pos;
          if (k >= 1) {
            step = null;
            if (queued !== null) {
              const n = queued;
              queued = null;
              goToStop(n);
            }
          }
          syncScroll(pos);
        } else {
          pos = damp(pos, target, posVel, 0.22, dt);
          if (Math.abs(pos - target) < 1e-5) pos = target;
        }
        lean.x += (lean.tx - lean.x) * (1 - Math.exp(-dt * 3));
        lean.y += (lean.ty - lean.y) * (1 - Math.exp(-dt * 3));
        // Which stop the film rests on, and for how long.
        const near = nearestStop(pos);
        const resting = !step && Math.abs(pos - stopP(near)) < 0.01;
        if (resting && life.idx !== near) {
          life.idx = near;
          life.t = 0;
        }
        if (life.idx >= 0) life.t += dt;
        life.amt += ((resting && life.idx === near ? 1 : 0) - life.amt) * (1 - Math.exp(-dt * (resting ? 1.6 : 3.2)));

        // A step between neighbours is one camera move on its own curve, not
        // the scroll mapping's: it leaves at once and lands long and soft.
        let over: Playhead | undefined;
        if (stepNow && Math.abs(stepNow.index - stepNow.fromIndex) === 1) {
          const k = Math.min(1, (now - stepNow.t0) / stepNow.dur);
          const a = Math.min(stepNow.index, stepNow.fromIndex);
          const up = stepNow.index > stepNow.fromIndex;
          if (k < 1) over = {from: a, to: a + 1, t: up ? camEase(k) : 1 - camEase(k), raw: up ? k : 1 - k, holding: -1, holdT: 0};
        }
        const ph = solveCamera(pos, over);
        // Explode: the film's, plus whatever build-in a part still has to play.
        let building = false;
        let restless = false;
        if (ph) {
          const e = THREE.MathUtils.lerp(shots[ph.from].explode, shots[ph.to].explode, ph.t);
          const f = focusAt(shots, ph);
          setDim(f.amount > 0.001 ? f.shot : -1);
          setBrightness(f.amount);
          const fk = THREE.MathUtils.clamp(f.amount / 0.85, 0, 1);
          // The presented part eases toward the lens: critically damped, no pop.
          const pw = 6;
          present.v += (pw * pw * (fk - present.x) - 2 * pw * present.v) * dt;
          present.x += present.v * dt;
          const core = f.amount > 0.001 ? coreOf(f.shot) : null;
          const lifeShot = life.idx;
          const A = life.amt;
          const T = life.t;
          const Rp = droneRadius / parentScale;
          toCamP.copy(camera.position).sub(droneCentre).normalize();
          toParentDir(toCamP);
          // The motor in its close-up turns its rotor (bell, prop, nut) once on
          // the shaft while it is held; away from it, it eases to the nearest
          // full turn (bell markings repeat every 180 degrees, prop blades every
          // 120), so it lands clocked like the other three. Then still.
          const TURN = Math.PI * 2;
          if (lifeShot === MOTOR_I && A > 0.05) {
            if (T < dt * 1.5) motorFrom = Math.round(motorAng / TURN) * TURN;
            motorAng = motorFrom + TURN * smooth01(T / 3.4);
          } else motorAng += (Math.round(motorAng / TURN) * TURN - motorAng) * (1 - Math.exp(-dt * 2.5));
          if (!armsSorted && ready && arms.length) {
            arms.sort((a, b) => Math.atan2(a.seat.y - droneCentreP.y, a.seat.x - droneCentreP.x) - Math.atan2(b.seat.y - droneCentreP.y, b.seat.x - droneCentreP.x));
            armsSorted = true;
          }
          const sub = Math.max(1, Math.ceil(dt / (1 / 240)));
          const h = dt / sub;
          for (const u of units) {
            const b = bodies.get(u);
            if (!b) continue;
            const bi = buildIn.get(u);
            let k = e;
            if (bi) {
              const q = bi.dur ? Math.min(1, Math.max(0, (clock - bi.start) / bi.dur)) : 1;
              const rest = 1 - q * q * (3 - 2 * q);
              if (q >= 1) buildIn.delete(u);
              else building = true;
              k = Math.max(k, rest);
            }
            offsetAt(u.moves, k, tgt);
            const light = 1 - smooth01((b.radius / Rp - 0.02) / 0.45);
            rvT.set(0, 0, 0);
            // The presented part turns its face a little toward the lens.
            if (core?.has(u)) {
              tmpA.crossVectors(upP, toCamP).normalize();
              rvT.addScaledVector(tmpA, 0.06 * present.x);
            }
            // The frame shows itself off once on arrival: each arm slides out
            // along its length and back in turn (four separate arms, one bolt
            // each), and the gold side plates swing open like doors.
            if (lifeShot === FRAME_I && A > 0.01) {
              if (u.kind === 'arm') {
                const j = arms.indexOf(b);
                const tau = T - 0.5 - 0.4 * j;
                const bump = tau > 0 && tau < 1.6 ? Math.sin((Math.PI * tau) / 1.6) ** 2 : 0;
                tmpA.copy(b.seat).sub(droneCentreP);
                tmpA.addScaledVector(upP, -tmpA.dot(upP)).normalize();
                tgt.addScaledVector(tmpA, b.halfLen * 0.45 * bump * A);
              } else if (u.kind === 'side') {
                const front = tmpA.copy(b.long).applyQuaternion(b.q0).normalize();
                const lat = tmpB.copy(b.seat).sub(droneCentreP);
                if (front.dot(lat) < 0) front.negate();
                lat.addScaledVector(front, -lat.dot(front)).addScaledVector(upP, -lat.dot(upP));
                const sgn = vSide.crossVectors(upP, front).dot(lat) > 0 ? 1 : -1;
                const ang = sgn * A * 0.45 * smooth01((T - 0.3) / 1.4);
                // About the hinge at the plate's back edge: a turn about the
                // centre plus the swing of the centre around the hinge.
                const arm = front.multiplyScalar(b.halfLen);
                tgt.add(arm).sub(vSide.copy(arm).applyAxisAngle(upP, ang));
                rvT.addScaledVector(upP, ang);
              }
            }
            // Critically damped springs: a part gathers speed and slows into place
            // with its weight (heavy plates slower than screws), and never
            // overshoots or bounces.
            const w = 6 + 6 * light;
            const z = 1;
            const wt = w;
            const zt = 1;
            if (snap) {
              b.off.copy(tgt);
              b.vel.set(0, 0, 0);
              b.tilt.copy(rvT);
              b.tiltVel.set(0, 0, 0);
            } else {
              for (let i = 0; i < sub; i++) {
                acc.copy(tgt).sub(b.off).multiplyScalar(w * w).addScaledVector(b.vel, -2 * z * w);
                b.vel.addScaledVector(acc, h);
                b.off.addScaledVector(b.vel, h);
              }
              for (let i = 0; i < sub; i++) {
                tmpB.copy(rvT).sub(b.tilt).multiplyScalar(wt * wt).addScaledVector(b.tiltVel, -2 * zt * wt);
                b.tiltVel.addScaledVector(tmpB, h);
                b.tilt.addScaledVector(b.tiltVel, h);
              }
            }
            // Pose: seated rotation, then tilt about the pivot, then any spin.
            const ang = b.tilt.length();
            if (ang > 1e-6) qTilt.setFromAxisAngle(tmpA.copy(b.tilt).divideScalar(ang), ang);
            else qTilt.identity();
            qFull.copy(qTilt).multiply(b.q0).multiply(b.local);
            u.node.quaternion.copy(qFull);
            vA.copy(b.pivot).multiply(u.node.scale).applyQuaternion(b.q0);
            vB.copy(b.pivot).multiply(u.node.scale).applyQuaternion(qFull);
            u.node.position.copy(u.base).add(b.off).add(vA).sub(vB);
            if (b.vel.lengthSq() > (Rp * 1e-4) ** 2 || b.tiltVel.lengthSq() > 1e-8 || b.off.distanceToSquared(tgt) > (Rp * 1e-4) ** 2) restless = true;
          }
          snap = false;
          // Alive: from the last shot's arrival. Like a motor test on the
          // bench: the props spool up, hold, spool down, and the drone settles.
          const lastSeg = SEGS[LAST];
          const there = ready && pos > lastSeg.travelEnd - (lastSeg.travelEnd - lastSeg.start) * 0.05;
          if (!there) armT = -1;
          else armT = armT < 0 ? 0 : armT + dt;
          // Throttle: 0.7 s spool up, 1.4 s hold, 1.8 s coast down.
          const ramp = (x: number) => x * x * (3 - 2 * x);
          const throttle = armT < 0 ? 0 : armT < 0.7 ? ramp(armT / 0.7) : armT < 2.1 ? 1 : armT < 3.9 ? 1 - ramp((armT - 2.1) / 1.8) : 0;
          alive += (throttle - alive) * (1 - Math.exp(-dt * 10));
          if (alive < 1e-3 && throttle === 0) alive = 0;
          // Up to 40 rev/s: past a few rev/s the blades blur into a disc.
          spin += dt * alive * alive * Math.PI * 2 * 40;
          const blur = Math.min(1, Math.max(0, (alive - 0.15) / 0.3));
          discMat.opacity = blur * 0.85;
          // Bell, prop and its nut or screws turn as one rotor; the motor in its
          // close-up adds its slow turn to its own rotor.
          for (const r of rotors) {
            const a = (spin + (r === motorTurn ? motorAng : 0)) * r.dir;
            for (const part of r.parts) {
              const b = part.unit && bodies.get(part.unit);
              if (b) b.local.setFromAxisAngle(part.axis, a);
              else if (!part.unit) spinPart(part, a);
            }
          }
          for (const sp of spinners) {
            const b = bodies.get(sp.u);
            if (!b) continue;
            sp.disc.visible = blur > 0.01;
            // On the hub, wherever the explode, the spring and the spin put it.
            const ta = b.tilt.length();
            if (ta > 1e-6) qTilt.setFromAxisAngle(tmpA.copy(b.tilt).divideScalar(ta), ta);
            else qTilt.identity();
            sp.disc.position.copy(sp.centre).multiply(sp.u.node.scale).applyQuaternion(b.q0).add(sp.u.base).add(b.off);
            sp.disc.quaternion.copy(qTilt).multiply(sp.discQ);
            // The blades hide under the disc once it is dense enough to cover them.
            for (const m of sp.blades) m.visible = blur < 0.75;
          }
          // Lift follows thrust: nothing below about half throttle, and it lands
          // before the props stop.
          const lift = Math.max(0, (alive - 0.55) / 0.45);
          if (asm) asm.world.position.y = droneRadius * 0.07 * lift * lift;
          const seated = Math.max(0, 1 - e * 3);
          shadowMat.opacity = 0.8 * seated * (1 - 0.4 * lift);
          poolMat.opacity = seated;
          pool.position.set(droneCentre.x, floorY - droneRadius * 0.025, droneCentre.z);
          pool.scale.setScalar(droneRadius * 2.1);
          shadow.position.set(droneCentre.x, floorY - droneRadius * 0.02, droneCentre.z);
          shadow.scale.setScalar(droneRadius * 0.95);
        }
        if (movingNodes.size) updateHeroMatrices(movingNodes);
        scene.updateMatrixWorld();
        prevPos.copy(cam.pos);
        applyCamera(dt);
        // The faint trace pattern behind the drone turns with the camera, far
        // slower than the drone does: depth, not decoration.
        const az = Math.atan2(cam.pos.z - cam.target.z, cam.pos.x - cam.target.x);
        const el = Math.atan2(cam.pos.y - cam.target.y, Math.hypot(cam.pos.x - cam.target.x, cam.pos.z - cam.target.z));
        sec.style.setProperty('--film-px', (az * 60).toFixed(1));
        sec.style.setProperty('--film-py', (el * 60).toFixed(1));
        // Fog closes in on a close-up (a cheap stand-in for depth of field): the
        // clutter behind the subject sinks into the dark.
        const subjectDist = camera.position.distanceTo(cam.target);
        const fk = THREE.MathUtils.clamp(lastBright / 0.85, 0, 1);
        // Never into the subject: the near plane is past its own depth.
        const reach = curReach;
        fog.near = THREE.MathUtils.lerp(subjectDist * 1.05, subjectDist + reach + droneRadius * 0.1, fk);
        fog.far = THREE.MathUtils.lerp(subjectDist * 2.8, subjectDist + reach + droneRadius * 0.8, fk);
        renderer.render(scene, camera);
        if (res.tick(dt)) applyPixelRatio(renderer, res.ratio, W, H);
        updateCaptions(pos);
        if (Math.abs(pos - lastP) > 1e-5) {
          lastP = pos;
          const open = 1 - Math.min(1, pos / (SEGS[1].start + (SEGS[1].travelEnd - SEGS[1].start) * 0.35));
          const end = SEGS[SEGS.length - 1];
          const endIn = Math.min(1, Math.max(0, (pos - (end.travelEnd - (end.travelEnd - end.start) * 0.25)) / ((end.travelEnd - end.start) * 0.35)));
          sec.style.setProperty('--film-open', open.toFixed(3));
          // Never fully 0: Chrome does not raster a layer at opacity 0, so the kit
          // panel would rasterise in the frames of the step that reveals it.
          sec.style.setProperty('--film-end', Math.max(0.002, endIn).toFixed(3));
          sec.toggleAttribute('data-open', open > 0.4);
          sec.toggleAttribute('data-end', endIn > 0.5);
        }
        // Rest when nothing moves: no move, no spring, no shot business left.
        const settled =
          !building &&
          !restless &&
          !step &&
          alive === 0 &&
          pos === target &&
          Math.abs(present.v) < 1e-4 &&
          Math.abs(life.amt - (life.idx === near && resting ? 1 : 0)) < 1e-3 &&
          !(life.idx === FRAME_I && life.t < 4) &&
          !(life.idx === MOTOR_I && life.t < 3) &&
          Math.abs(motorAng - Math.round(motorAng / Math.PI) * Math.PI) < 1e-4 &&
          Math.abs(lean.tx - lean.x) < 1e-3 &&
          Math.abs(lean.ty - lean.y) < 1e-3 &&
          prevPos.distanceToSquared(cam.pos) < (droneRadius * 1e-4) ** 2 &&
          Math.abs(cam.fov - want.fov) < 1e-3;
        if (settled && !TEST) stop();
      } catch (err) {
        fail(err);
      }
    };
    const start = () => {
      if (running || failed || !onScreen || document.hidden || disposed) return;
      running = true;
      last = performance.now();
      res.reset();
      renderer.setAnimationLoop(frame);
    };
    const stop = () => {
      running = false;
      renderer.setAnimationLoop(null);
    };
    function wake() {
      start();
    }
    const io = new IntersectionObserver((es) => {
      onScreen = es[0]?.isIntersecting ?? true;
      if (onScreen) wake();
      else stop();
    });
    io.observe(el);
    cleanup.push(() => io.disconnect());
    const onVis = () => (document.hidden ? stop() : wake());
    document.addEventListener('visibilitychange', onVis);
    cleanup.push(() => document.removeEventListener('visibilitychange', onVis));
    cleanup.push(stop);

    resize();
    readScroll();
    pos = target;
    // The poster is the opening frame: only meaningful when the film opens there.
    const posterMode = posterRef.current && target < 0.01;
    // A caption link taking keyboard focus brings its shot on screen.
    focusShot.current = (i: number) => {
      const y = secTop + holdCentre(SEGS[i]) * secSpan;
      if (Math.abs(scrollY - y) > innerHeight * 0.05) scrollTo({top: y, behavior: 'instant' as ScrollBehavior});
    };
    cleanup.push(() => void (focusShot.current = null));
    if (TEST) {
      // Screenshot hook: jump the playhead (0..1) or to a shot's hold.
      const go = (p: number) => {
        target = pos = p;
        step = null;
        posVel.v = 0;
        camSeeded = false;
        snap = true;
        wake();
      };
      (window as unknown as {__film: unknown}).__film = {
        go,
        shot(id: string) {
          const i = SHOTS.findIndex((x) => x.id === id);
          if (i >= 0) go(holdCentre(SEGS[i]));
        },
        segs: SEGS,
        /** Retune a shot's framing live: __film.tune('open', {yaw: 0.6}). */
        tune(id: string, o: Partial<ShotDef>) {
          const i = shots.findIndex((x) => x.id === id);
          if (i < 0) return;
          shots = shots.map((x, j) => (j === i ? {...x, ...o} : x));
          solveStates();
          go(stopP(i));
        },
        get shots() {
          return shots;
        },
        get states() {
          return states;
        },
        /** Clock every rotor (bell, prop, nut) to an angle, for stills of the spin rig. */
        spin(a: number) {
          spin = a;
          wake();
        },
        scene,
        camera,
        renderer,
        THREE,
      };
    }

    (async () => {
      await loadAssembly(model, {
        signal: controller.signal,
        renderer,
        onStart: (a) => {
          if (disposed) return a.dispose();
          asm = a;
          shots = shotsFor(a.shots);
          scene.add(a.world);
          setBeats(a.beats);
        },
        onChunk: (landed) => {
          if (disposed || !asm) return;
          // Build-in: cold loads play each chunk over a second, a cached
          // reload over a fraction, so nobody waits on a timeline.
          const dur = posterMode ? 0 : clock < 0.4 ? 0.55 : 1.1;
          const s = Math.max(clock, nextStart);
          nextStart = s + dur * 0.3;
          for (const u of landed) {
            bodies.set(u, makeBody(u));
            units.push(u);
            movingNodes.add(u.node);
            buildIn.set(u, {start: s, dur});
          }
          if (!parentScale || units.length === landed.length) {
            const parent = landed[0]?.node.parent;
            if (parent) {
              parent.updateWorldMatrix(true, false);
              parent.getWorldQuaternion(parentQInv).invert();
              parentScale = parent.getWorldScale(new THREE.Vector3()).x || 1;
              upP.set(0, 1, 0).applyQuaternion(parentQInv).normalize();
            }
          }
          solveStates();
          coreCache.clear();
          dimKey = '';
          if (!posterMode) renderer.domElement.style.opacity = '1';
          wake();
        },
      }).catch((e: unknown) => {
        if ((e as Error)?.name === 'AbortError') return null;
        throw e;
      });
      if (disposed) return;
      ready = true;
      prepareSpinners();
      // Compile the dimmed and see-through variants now, off the critical
      // path, so the first focus shot never stalls a frame on a shader.
      const built = asm as Assembly | null;
      if (built) {
        const warm = new THREE.Group();
        const seen = new Set<string>();
        built.parts.traverse((o) => {
          if (!(o instanceof THREE.Mesh) || o.userData.disc) return;
          const src = o.material as THREE.Material;
          for (const m of [twinOf(src, 'far'), twinOf(src, 'mid'), ghostOf(src)]) {
            const key = `${m.uuid}|${Boolean(o.geometry.attributes.uv)}`;
            if (seen.has(key)) continue;
            seen.add(key);
            warm.add(new THREE.Mesh(o.geometry, m));
          }
        });
        // The prop discs only show in the motor test at the end: compiled here
        // too, or their program links on the frame the props spool up.
        warm.add(new THREE.Mesh(discGeo, discMat));
        void renderer.compileAsync(warm, camera, scene).catch(() => {});
      }
      wake();
      onReady?.();
      // The drone is complete and seated: the canvas fades in over the poster
      // (CSS, 0.9 s), then the poster can go.
      if (posterMode) {
        // The camera framed each chunk as it landed and is still easing to the
        // whole drone: jump it there while the canvas is hidden, so the first
        // visible frame is the poster's.
        camSeeded = false;
        snap = true;
        wake();
        requestAnimationFrame(() => {
          if (disposed) return;
          renderer.domElement.style.opacity = '1';
          setTimeout(() => !disposed && revealedRef.current?.(), 950);
        });
      } else revealedRef.current?.();
    })().catch((e: unknown) => fail(e));

    return () => {
      disposed = true;
      for (const fn of cleanup.reverse()) fn();
      asm?.dispose();
      for (const c of Array.from(el.querySelectorAll('canvas'))) c.remove();
    };
  }, [model, section, onReady]);

  return (
    <>
      <div ref={host} aria-hidden="true" className="film-canvas" />
      <svg className="film-leaders" aria-hidden="true">
        {SHOTS.map((s, i) =>
          s.beat ? (
            <g key={s.id}>
              <line ref={(n) => void (lineRefs.current[i] = n)} />
              <circle ref={(n) => void (dotRefs.current[i] = n)} r="4" />
            </g>
          ) : null,
        )}
      </svg>
      {SHOTS.map((s, i) => {
        const b = s.beat ? beats.find((x) => x.id === s.beat) : undefined;
        // Rendered once the copy is in: an empty heading would be a dead stop.
        if (!b) return null;
        const plain = b.pitch || (b.handle && heroCaption(b.handle)) || b.caption;
        const part = b.handle ? parts[b.handle] : undefined;
        const qty = part?.quantity ?? 1;
        const total = part?.price != null ? part.price * qty : null;
        return (
          <div
            key={s.id}
            ref={(n) => void (captionRefs.current[i] = n)}
            className="film-caption"
            style={{opacity: 0}}
            onFocus={(e) => {
              if (isKeyboardFocus(e.target)) focusShot.current?.(i);
            }}
          >
            {b.headline ? <p className="film-caption__eyebrow">{b.title}</p> : null}
            <h2 className="film-caption__title">
              <span>{b.headline || b.title}</span>
            </h2>
            {plain ? <p className="film-caption__plain">{plain}</p> : null}
            {b.features?.length ? (
              <ul className="film-caption__features">
                {b.features.map((ft, j) => (
                  <li key={ft.title} style={{'--i': j} as React.CSSProperties}>
                    <strong>{ft.title}</strong>
                    <span>{ft.detail}</span>
                  </li>
                ))}
              </ul>
            ) : null}
            <p className="film-caption__note">{b.note}</p>
            {b.handle ? (
              <div className="film-caption__buy">
                {comingSoon ? (
                  <Link prefetch="intent" to="/newsletter" className="film-caption__add">
                    <Txt id="home.build_notify" fallback="Get launch news" />
                  </Link>
                ) : part && part.available && total !== null && addUrl ? (
                  <AddToCartButton
                    href={cartAddUrl(addUrl, [{sku: part.sku, quantity: qty}])}
                    product={b.handle}
                    placement="home_film"
                    className="film-caption__add"
                    compactError
                    revenue={{amount: total, currency: part.currency}}
                  >
                    {qty > 1 ? `Add ${qty}` : 'Add'}
                    <span className="film-caption__price">{formatPrice(total.toFixed(2), part.currency)}</span>
                  </AddToCartButton>
                ) : part ? (
                  <span className="film-caption__out">
                    <Txt id="home.build_unavailable" fallback="Unavailable" />
                  </span>
                ) : null}
                <Link
                  prefetch="intent"
                  className="film-caption__link"
                  to={partLinks[b.handle] ?? `/products/${b.handle}`}
                  aria-label={(copyText('home.build_view_aria') ?? 'View {part}').replace('{part}', b.title)}
                >
                  <Txt id="home.walkthrough_link" fallback="See the product" />
                  <span aria-hidden="true"> →</span>
                </Link>
              </div>
            ) : null}
          </div>
        );
      })}
    </>
  );
}
