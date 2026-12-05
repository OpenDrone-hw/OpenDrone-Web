import {useEffect, useRef, useState, type RefObject} from 'react';
import * as THREE from 'three';
import {updateHeroMatrices} from '~/lib/hero-geometry';
import {heroCaption} from '~/lib/product-content';
import {Link} from '~/components/nav';
import {Txt} from '~/components/Txt';
import {copyText} from '~/lib/copy';
import {applyExplode, loadAssembly, offsetAt, type Assembly, type BeatCopy, type Unit} from './assets';
import {dressStudio} from './studio';
import {isKeyboardFocus} from './refocus';
import {
  SHOTS,
  captionAlpha,
  focusAt,
  holdCentre,
  lerpAngle,
  playhead,
  timeline,
  type ShotDef,
} from './shots';

/*
 * The homepage film. The page owns a tall section; its sticky child holds this
 * canvas. Scroll through the section is the playhead (native scroll: wheel,
 * trackpad, keys and touch all just work), damped here into the camera,
 * the explode, the focus dim and the captions. Nothing renders while nothing
 * moves.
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

export type HeroFilmProps = {
  /** Assembly folder under public/models (od5, od3). */
  model: string;
  /** The tall section whose scroll drives the film. */
  section: RefObject<HTMLElement | null>;
  /** Product page per handle, with the variant the film shows. */
  partLinks?: Record<string, string>;
  onReady?: () => void;
  /** The film cannot run (load failed, context lost, frame threw): show the static page. */
  onFailed?: () => void;
};

export function HeroFilm({model, section, partLinks = {}, onReady, onFailed}: HeroFilmProps) {
  const host = useRef<HTMLDivElement>(null);
  const captionRefs = useRef<Array<HTMLDivElement | null>>([]);
  const lineRefs = useRef<Array<SVGLineElement | null>>([]);
  const dotRefs = useRef<Array<SVGCircleElement | null>>([]);
  const focusShot = useRef<((i: number) => void) | null>(null);
  const [beats, setBeats] = useState<BeatCopy[]>([]);
  const failedRef = useRef(onFailed);
  failedRef.current = onFailed;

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
    renderer.setPixelRatio(Math.min(devicePixelRatio, MAX_DPR));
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
      renderer.setPixelRatio(Math.min(devicePixelRatio, MAX_DPR));
      renderer.setSize(W, H, false);
      renderer.domElement.style.width = '100%';
      renderer.domElement.style.height = '100%';
      camera.aspect = W / H;
      camera.updateProjectionMatrix();
      measureScroll();
      readScroll();
      wake();
    };

    /* ---------------------------------------------------------- playhead */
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
    const onScroll = () => {
      readScroll();
      wake();
      scheduleSettle();
    };
    addEventListener('scroll', onScroll, {passive: true});
    cleanup.push(() => removeEventListener('scroll', onScroll));

    /* ------------------------------------------------------------ stepping
     * One scroll gesture is one shot: the camera flies to the next part and
     * holds there. The rest of the gesture (a trackpad's momentum tail
     * included) is absorbed while the move plays; a new gesture during the
     * move carries on to the shot after. Keys step too. Anything else that
     * moves the page (scrollbar, touch, a smooth jump) is eased onto the
     * nearest shot once it comes to rest, so the film never parks between
     * two parts. Past either end the page scrolls as usual. */
    const stopY = (i: number) => secTop + (i === 0 ? 0 : i === SEGS.length - 1 ? 1 : holdCentre(SEGS[i])) * secSpan;
    const nearestStop = (y: number) => {
      let best = 0;
      for (let i = 1; i < SEGS.length; i++) if (Math.abs(stopY(i) - y) < Math.abs(stopY(best) - y)) best = i;
      return best;
    };
    const inFilm = (y: number) => y >= secTop - 2 && y <= secTop + secSpan + 2;
    let tween: {from: number; to: number; t0: number; dur: number; index: number} | null = null;
    let tweenRaf = 0;
    const easeIO = (x: number) => (x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2);
    const tweenStep = () => {
      if (!tween) return;
      const k = Math.min(1, (performance.now() - tween.t0) / tween.dur);
      scrollTo({top: tween.from + (tween.to - tween.from) * easeIO(k), behavior: 'instant' as ScrollBehavior});
      if (k < 1) tweenRaf = requestAnimationFrame(tweenStep);
      else tween = null;
    };
    const goToStop = (index: number, fast = false) => {
      const i = Math.max(0, Math.min(SEGS.length - 1, index));
      const from = scrollY;
      const to = stopY(i);
      if (Math.abs(to - from) < 1) return;
      // A move between neighbours takes its shot's travel weight in time; a
      // settle onto the nearest shot is quick.
      const w = SHOTS[i].travel || 1;
      tween = {from, to, t0: performance.now(), dur: fast ? 450 : 700 + 600 * Math.min(1.6, w), index: i};
      cancelAnimationFrame(tweenRaf);
      tweenRaf = requestAnimationFrame(tweenStep);
    };
    cleanup.push(() => cancelAnimationFrame(tweenRaf));
    let settleTimer = 0;
    const scheduleSettle = () => {
      clearTimeout(settleTimer);
      if (tween) return;
      settleTimer = window.setTimeout(() => {
        if (tween || !inFilm(scrollY) || performance.now() - lastWheel < 300) return;
        const i = nearestStop(scrollY);
        if (Math.abs(stopY(i) - scrollY) > 3) goToStop(i, true);
      }, 220);
    };
    cleanup.push(() => clearTimeout(settleTimer));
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
      const cur = tween ? tween.index : nearestStop(scrollY);
      const atEnd = (dir > 0 && cur >= SEGS.length - 1) || (dir < 0 && cur <= 0);
      // Past either end, and not in a move: the page scrolls on as usual.
      if (atEnd && !tween && Math.abs(scrollY - stopY(cur)) < 3) return;
      e.preventDefault();
      if (gestureSpent || abs < 2) return;
      gestureSpent = true;
      spentAt = now;
      goToStop(atEnd ? cur : cur + dir);
    };
    addEventListener('wheel', onWheel, {passive: false});
    cleanup.push(() => removeEventListener('wheel', onWheel));
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || !inFilm(scrollY)) return;
      const t = e.target as HTMLElement | null;
      if (t && (/^(INPUT|TEXTAREA|SELECT|BUTTON)$/.test(t.tagName) || t.isContentEditable)) return;
      const dir = ['ArrowDown', 'PageDown'].includes(e.key) || (e.key === ' ' && !e.shiftKey) ? 1 : ['ArrowUp', 'PageUp'].includes(e.key) || (e.key === ' ' && e.shiftKey) ? -1 : 0;
      if (!dir) return;
      const cur = tween ? tween.index : nearestStop(scrollY);
      const next = cur + dir;
      if (next < 0 || next > SEGS.length - 1) return;
      e.preventDefault();
      goToStop(next);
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
      states = SHOTS.map((shot) => {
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
      const dist = fitDistance(st, SHOTS[shotIdx].fill);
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
      lastBright = -1;
      for (const m of [...dimmed, ...ghosted]) m.material = (m.material as THREE.Material).userData.normal ?? m.material;
      dimmed = [];
      ghosted = [];
      const shot = SHOTS[shotIdx];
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
        // Mostly opaque (mid crossfade): write depth, or its back faces show.
        g.depthWrite = g.opacity > 0.6;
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
    const solveCamera = (p: number) => {
      if (!states.length) return;
      const ph = playhead(SEGS, p);
      const A = states[ph.from];
      const B = states[ph.to];
      const t = ph.t;
      const fov = THREE.MathUtils.lerp(A.fov, B.fov, t);
      const distA = fitDistance(A, SHOTS[ph.from].fill);
      const distB = fitDistance(B, SHOTS[ph.to].fill);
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
      if (ph.holding >= 0) {
        // A slow push while the hold plays, so scrolling never stops the picture.
        dist *= 1 - 0.05 * ph.holdT;
        yaw += (SHOTS[ph.holding].drift ?? 0.05) * (ph.holdT - 0.5);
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
      const keys = ['x', 'y', 'z'] as const;
      keys.forEach((a, i) => {
        cam.target[a] = k ? damp(cam.target[a], want.target[a], camVel[i], k, dt) : want.target[a];
        cam.pos[a] = k ? damp(cam.pos[a], want.pos[a], camVel[i + 3], k, dt) : want.pos[a];
      });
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
    const moving = (a: THREE.Vector3, b: THREE.Vector3) => a.distanceToSquared(b) > (droneRadius * 1e-4) ** 2;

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
    const updateCaptions = (p: number) => {
      SHOTS.forEach((shot, i) => {
        const box = captionRefs.current[i];
        if (!box) return;
        const a = ready ? captionAlpha(SEGS[i], p) : 0;
        // Opacity only: the caption stays in the accessibility tree, and the
        // page scrolls to its shot when its link takes keyboard focus.
        box.style.opacity = a.toFixed(3);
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
    // Props spin about their own hub axis (CAD z), around their own centre.
    type Spinner = {u: Unit; q0: THREE.Quaternion; axis: THREE.Vector3; centre: THREE.Vector3; dir: number; disc: THREE.Mesh; discQ: THREE.Quaternion};
    let spinners: Spinner[] = [];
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
    // Its own env map so the intensity is honoured: a haze reflects little.
    discMat.envMap = studio.env;
    discMat.envMapIntensity = 0.45;
    const discGeo = new THREE.CircleGeometry(1, 48);
    cleanup.push(() => {
      discTex.dispose();
      discMat.dispose();
      discGeo.dispose();
    });
    // The motor in its close-up turns slowly on its shaft (local y) over the hold.
    let motorTurn: {u: Unit; q0: THREE.Quaternion; centre: THREE.Vector3} | null = null;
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
      applyExplode(units, 0);
      asm?.world.updateMatrixWorld(true);
      const motors = units.filter((u) => u.kind === 'motor').map((u) => ({u, c: new THREE.Box3().setFromObject(u.node).getCenter(new THREE.Vector3())}));
      spinners = units
        .filter((u) => u.kind === 'prop')
        .map((u) => {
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
          // A prop is flat: its hub axis is its thinnest direction, pointed up.
          const size = box.getSize(new THREE.Vector3());
          const axis =
            size.x <= size.y && size.x <= size.z
              ? new THREE.Vector3(1, 0, 0)
              : size.y <= size.z
                ? new THREE.Vector3(0, 1, 0)
                : new THREE.Vector3(0, 0, 1);
          if (axis.clone().transformDirection(u.node.matrixWorld).y < 0) axis.negate();
          // The hub is on its motor's shaft, not at the box centre: a tri-blade's
          // box centre sits well off the hub. The motor is round, so its box
          // centre is on the shaft.
          const boxCentre = box.getCenter(new THREE.Vector3());
          const worldCentre = boxCentre.clone().applyMatrix4(u.node.matrixWorld);
          const near = motors.reduce<{c: THREE.Vector3} | null>((m, x) => (!m || x.c.distanceTo(worldCentre) < m.c.distanceTo(worldCentre) ? x : m), null);
          const centre = near ? u.node.worldToLocal(near.c.clone()) : boxCentre.clone();
          centre.addScaledVector(axis, boxCentre.dot(axis) - centre.dot(axis));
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
          // CW seen from above is a negative turn about the up-pointing axis.
          return {u, q0, axis, centre, dir: /ccw/i.test(u.label) ? 1 : -1, disc, discQ};
        });
      units.forEach((u, i) => u.node.position.copy(saved[i]));
      asm?.world.updateMatrixWorld(true);
      const shotMotor = SHOTS.find((x) => x.id === 'motor');
      const mu = shotMotor ? groupUnits(shotMotor).find((u) => u.kind === 'motor') : undefined;
      if (mu) {
        const box = new THREE.Box3();
        mu.node.updateWorldMatrix(true, true);
        const inv = mu.node.matrixWorld.clone().invert();
        mu.node.traverse((o) => {
          if (o instanceof THREE.Mesh) {
            o.geometry.computeBoundingBox();
            box.union(o.geometry.boundingBox!.clone().applyMatrix4(o.matrixWorld).applyMatrix4(inv));
          }
        });
        motorTurn = {u: mu, q0: mu.node.quaternion.clone(), centre: box.getCenter(new THREE.Vector3())};
      }
    };
    const Y_AXIS = new THREE.Vector3(0, 1, 0);
    const frame = () => {
      try {
        const now = performance.now();
        const dt = Math.min(0.05, (now - last) / 1000);
        last = now;
        clock += dt;
        pos = damp(pos, target, posVel, 0.22, dt);
        if (Math.abs(pos - target) < 1e-5) pos = target;
        lean.x += (lean.tx - lean.x) * (1 - Math.exp(-dt * 3));
        lean.y += (lean.ty - lean.y) * (1 - Math.exp(-dt * 3));

        const ph = solveCamera(pos);
        // Explode: the film's, plus whatever build-in a part still has to play.
        let building = false;
        if (ph) {
          const e = THREE.MathUtils.lerp(SHOTS[ph.from].explode, SHOTS[ph.to].explode, ph.t);
          for (const u of units) {
            const b = buildIn.get(u);
            let k = e;
            if (b) {
              const q = b.dur ? Math.min(1, Math.max(0, (clock - b.start) / b.dur)) : 1;
              const rest = 1 - q * q * (3 - 2 * q);
              if (q >= 1) buildIn.delete(u);
              else building = true;
              k = Math.max(k, rest);
            }
            u.node.position.copy(u.base).add(offsetAt(u.moves, k, tmpOff));
          }
          const f = focusAt(SHOTS, ph);
          setDim(f.amount > 0.001 ? f.shot : -1);
          setBrightness(f.amount);
          // Alive: from the last shot's arrival. Props spool up over about a
          // second, then a slow idle; the drone lifts a little and breathes.
          const last = SEGS[SEGS.length - 1];
          // Like a motor test on the bench: the props spool up, hold, spool
          // down, and the drone settles. Once per arrival, then the GPU rests.
          const there = ready && pos > last.travelEnd - (last.travelEnd - last.start) * 0.05;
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
          for (const sp of spinners) {
            qSpin.setFromAxisAngle(sp.axis, spin * sp.dir);
            sp.u.node.quaternion.copy(sp.q0).multiply(qSpin);
            // Keep the hub still: the local hub point, scaled, in parent space.
            vA.copy(sp.centre).multiply(sp.u.node.scale).applyQuaternion(sp.q0);
            vB.copy(sp.centre).multiply(sp.u.node.scale).applyQuaternion(sp.u.node.quaternion);
            sp.u.node.position.add(vA).sub(vB);
            sp.disc.visible = blur > 0.01;
            // On the hub, wherever the explode and the spin put the prop.
            sp.disc.position.copy(sp.centre).multiply(sp.u.node.scale).applyQuaternion(sp.u.node.quaternion).add(sp.u.node.position);
            sp.disc.quaternion.copy(sp.discQ);
            // The blades hide under the disc once it is dense enough to cover them.
            sp.u.node.traverse((o) => {
              if (o !== sp.disc && o instanceof THREE.Mesh) o.visible = blur < 0.75;
            });
          }
          // Lift follows thrust: nothing below about half throttle, and it lands
          // before the props stop.
          const lift = Math.max(0, (alive - 0.55) / 0.45);
          if (asm) asm.world.position.y = droneRadius * 0.07 * lift * lift;
          // The motor close-up: a slow half turn on its shaft over its segment.
          // The bell's markings repeat every 180 degrees, so it lands matching
          // the other three motors.
          if (motorTurn) {
            const mi = SHOTS.findIndex((x) => x.id === 'motor');
            const seg = SEGS[mi];
            const turn = THREE.MathUtils.clamp((pos - seg.start) / (seg.end - seg.start), 0, 1);
            qSpin.setFromAxisAngle(Y_AXIS, Math.PI * turn * turn * (3 - 2 * turn));
            motorTurn.u.node.quaternion.copy(motorTurn.q0).multiply(qSpin);
            vA.copy(motorTurn.centre).applyQuaternion(motorTurn.q0);
            vB.copy(motorTurn.centre).applyQuaternion(motorTurn.u.node.quaternion);
            motorTurn.u.node.position.add(vA).sub(vB);
          }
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
        // Fog closes in on a close-up (a cheap stand-in for depth of field): the
        // clutter behind the subject sinks into the dark.
        const subjectDist = camera.position.distanceTo(cam.target);
        const fk = THREE.MathUtils.clamp(lastBright / 0.85, 0, 1);
        // Never into the subject: the near plane is past its own depth.
        const reach = curReach;
        fog.near = THREE.MathUtils.lerp(subjectDist * 1.05, subjectDist + reach + droneRadius * 0.1, fk);
        fog.far = THREE.MathUtils.lerp(subjectDist * 2.8, subjectDist + reach + droneRadius * 0.8, fk);
        renderer.render(scene, camera);
        updateCaptions(pos);
        if (Math.abs(pos - lastP) > 1e-5) {
          lastP = pos;
          const open = 1 - Math.min(1, pos / (SEGS[1].start + (SEGS[1].travelEnd - SEGS[1].start) * 0.35));
          const end = SEGS[SEGS.length - 1];
          const endIn = Math.min(1, Math.max(0, (pos - (end.travelEnd - (end.travelEnd - end.start) * 0.25)) / ((end.travelEnd - end.start) * 0.35)));
          sec.style.setProperty('--film-open', open.toFixed(3));
          sec.style.setProperty('--film-end', endIn.toFixed(3));
          sec.toggleAttribute('data-open', open > 0.4);
          sec.toggleAttribute('data-end', endIn > 0.5);
        }
        const settled =
          !building &&
          alive === 0 &&
          pos === target &&
          Math.abs(lean.tx - lean.x) < 1e-3 &&
          Math.abs(lean.ty - lean.y) < 1e-3 &&
          !moving(prevPos, cam.pos) &&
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
        posVel.v = 0;
        camSeeded = false;
        wake();
      };
      (window as unknown as {__film: unknown}).__film = {
        go,
        shot(id: string) {
          const i = SHOTS.findIndex((x) => x.id === id);
          if (i >= 0) go(holdCentre(SEGS[i]));
        },
        segs: SEGS,
        scene,
        camera,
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
          scene.add(a.world);
          setBeats(a.beats);
        },
        onChunk: (landed) => {
          if (disposed || !asm) return;
          // Build-in: cold loads play each chunk over a second, a cached
          // reload over a fraction, so nobody waits on a timeline.
          const dur = clock < 0.4 ? 0.55 : 1.1;
          const s = Math.max(clock, nextStart);
          nextStart = s + dur * 0.3;
          for (const u of landed) {
            units.push(u);
            movingNodes.add(u.node);
            buildIn.set(u, {start: s, dur});
          }
          solveStates();
          dimKey = '';
          renderer.domElement.style.opacity = '1';
          wake();
        },
      }).catch((e: unknown) => {
        if ((e as Error)?.name === 'AbortError') return null;
        throw e;
      });
      if (disposed) return;
      ready = true;
      prepareSpinners();
      wake();
      onReady?.();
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
        const plain = (b.handle && heroCaption(b.handle)) || b.caption;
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
            <h2 className="film-caption__title">
              <span>{b.title}</span>
            </h2>
            {plain ? <p className="film-caption__plain">{plain}</p> : null}
            <p className="film-caption__note">{b.note}</p>
            {b.handle ? (
              <Link
                prefetch="intent"
                className="film-caption__link"
                to={partLinks[b.handle] ?? `/products/${b.handle}`}
                aria-label={(copyText('home.build_view_aria') ?? 'View {part}').replace('{part}', b.title)}
              >
                <Txt id="home.walkthrough_link" fallback="See the product" />
                <span aria-hidden="true"> →</span>
              </Link>
            ) : null}
          </div>
        );
      })}
    </>
  );
}
