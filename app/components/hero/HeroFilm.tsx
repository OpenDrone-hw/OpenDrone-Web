import {useEffect, useRef, useState, type RefObject} from 'react';
import * as THREE from 'three';
import {updateHeroMatrices} from '~/lib/hero-geometry';
import {whatIsThisHref} from '~/lib/product-content';
import {Txt} from '~/components/Txt';
import {applyExplode, loadAssembly, offsetAt, type Assembly, type BeatCopy, type Unit} from './assets';
import {dressStudio} from './studio';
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

export const SHOT_IDS = SHOTS.map((s) => s.id);

/** Scroll fraction (0..1) of a shot's hold, for deep links (/#fc, /#motors). */
export function shotScroll(hash: string): number | null {
  const id = hash === 'motors' ? 'motor' : hash === 'build' ? 'built' : hash;
  const i = SHOTS.findIndex((s) => s.id === id);
  return i < 0 ? null : holdCentre(SEGS[i]);
}

type CamState = {target: THREE.Vector3; box: THREE.Vector3[]; yaw: number; pitch: number; fov: number; roll: number; shift: [number, number]};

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
  reduced?: boolean;
  onReady?: () => void;
};

export function HeroFilm({model, section, reduced = false, onReady}: HeroFilmProps) {
  const host = useRef<HTMLDivElement>(null);
  const captionRefs = useRef<Array<HTMLDivElement | null>>([]);
  const lineRefs = useRef<Array<SVGLineElement | null>>([]);
  const dotRefs = useRef<Array<SVGCircleElement | null>>([]);
  const [beats, setBeats] = useState<BeatCopy[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const el = host.current;
    const sec = section.current;
    if (!el || !sec) return;
    let disposed = false;
    const cleanup: Array<() => void> = [];
    const controller = new AbortController();
    cleanup.push(() => controller.abort());
    const TEST = new URLSearchParams(location.search).has('herotest');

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
    };
    addEventListener('scroll', onScroll, {passive: true});
    cleanup.push(() => removeEventListener('scroll', onScroll));
    const ro = new ResizeObserver(resize);
    ro.observe(el);
    cleanup.push(() => ro.disconnect());

    // A breath of hand-held life: the view leans a degree toward the pointer.
    const lean = {x: 0, y: 0, tx: 0, ty: 0};
    const onPointer = (e: PointerEvent) => {
      if (reduced) return;
      lean.tx = (e.clientX / innerWidth) * 2 - 1;
      lean.ty = (e.clientY / innerHeight) * 2 - 1;
      wake();
    };
    addEventListener('pointermove', onPointer, {passive: true});
    cleanup.push(() => removeEventListener('pointermove', onPointer));

    /* ------------------------------------------------------------ studio */
    const studio = dressStudio(renderer, scene);
    cleanup.push(() => studio.dispose());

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
          for (const u of core.length ? core : g) tmpBox.expandByObject(u.node);
          m.set(key, tmpBox.isEmpty() ? null : tmpBox.clone());
        }
        return m.get(key)!;
      };
      states = SHOTS.map((shot) => {
        const b = frameAt(shot.explode, shot) ?? new THREE.Box3(new THREE.Vector3(-0.1, -0.1, -0.1), new THREE.Vector3(0.1, 0.1, 0.1));
        const corners = [0, 1, 2, 3, 4, 5, 6, 7].map(
          (i) => new THREE.Vector3(i & 1 ? b.max.x : b.min.x, i & 2 ? b.max.y : b.min.y, i & 4 ? b.max.z : b.min.z),
        );
        return {
          target: b.getCenter(new THREE.Vector3()),
          box: corners,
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
    // Parts outside the shot's group render through dimmed twins of their
    // materials, so the shown part reads without a spotlight that would break
    // the one-studio lighting.
    const twins = new Map<THREE.Material, THREE.MeshStandardMaterial>();
    const twinSet = new Set<THREE.MeshStandardMaterial>();
    const twinOf = (m: THREE.Material) => {
      if (twinSet.has(m as THREE.MeshStandardMaterial)) return m as THREE.MeshStandardMaterial;
      let t = twins.get(m);
      if (!t) {
        const src = m as THREE.MeshStandardMaterial;
        t = src.clone();
        t.userData = {
          normal: src,
          colour: src.color.clone(),
          metal: src.metalness,
          env: src.envMapIntensity,
          coat: (src as THREE.MeshPhysicalMaterial).clearcoat ?? 0,
        };
        twins.set(m, t);
        twinSet.add(t);
      }
      return t;
    };
    cleanup.push(() => {
      for (const t of twinSet) t.dispose();
    });
    let dimKey = '';
    let dimmed: THREE.Mesh[] = [];
    const setDim = (shotIdx: number) => {
      const key = String(shotIdx);
      if (key === dimKey || !asm) return;
      dimKey = key;
      for (const m of dimmed) m.material = (m.material as THREE.Material).userData.normal ?? m.material;
      dimmed = [];
      const shot = SHOTS[shotIdx];
      if (!shot?.focus) return;
      const keep = new Set<THREE.Object3D>();
      for (const u of groupUnits(shot)) u.node.traverse((o) => keep.add(o));
      asm.parts.traverse((o) => {
        if (o instanceof THREE.Mesh && !keep.has(o)) {
          o.material = twinOf(o.material as THREE.Material);
          dimmed.push(o);
        }
      });
    };
    let lastBright = -1;
    const setBrightness = (b: number) => {
      if (Math.abs(b - lastBright) < 1e-3) return;
      lastBright = b;
      for (const t of twinSet) {
        const u = t.userData;
        t.color.copy(u.colour).multiplyScalar(b);
        t.metalness = u.metal * b;
        t.envMapIntensity = u.env * b;
        if (t instanceof THREE.MeshPhysicalMaterial) t.clearcoat = u.coat * b;
      }
    };

    /* ---------------------------------------------------------- the camera */
    const cam = {target: new THREE.Vector3(), pos: new THREE.Vector3(), fov: 24, roll: 0, sx: 0, sy: 0};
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
      return Math.max(h / (fill * tanV), w / (fill * tanV * camera.aspect)) + d * 0.5;
    };
    const solveCamera = (p: number) => {
      if (!states.length) return;
      let ph = playhead(SEGS, p);
      if (reduced && ph.from !== ph.to) {
        // Reduced motion: cut between shots instead of travelling.
        const i = ph.raw < 0.5 ? ph.from : ph.to;
        ph = {from: i, to: i, t: 1, raw: 1, holding: i, holdT: 0.5};
      }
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
      if (!reduced && ph.from !== ph.to) {
        // Pull out and crane up between two subjects far apart, then dive in.
        const sep = Math.min(1, A.target.distanceTo(B.target) / Math.max(1e-6, droneRadius));
        const arc = Math.sin(Math.PI * ph.raw);
        dist *= 1 + 0.45 * arc * sep;
        pitch += 0.1 * arc * sep;
      }
      if (!reduced && ph.holding >= 0) {
        // A slow push while the hold plays, so scrolling never stops the picture.
        dist *= 1 - 0.05 * ph.holdT;
        yaw += 0.05 * (ph.holdT - 0.5);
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
      return ph;
    };
    const applyCamera = (dt: number) => {
      const k = reduced || !camSeeded ? 0 : 0.14;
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
      camera.up.set(Math.sin(cam.roll), Math.cos(cam.roll), 0);
      camera.lookAt(cam.target);
      camera.fov = cam.fov;
      // A shift lens: the subject sits off centre without bending perspective.
      camera.setViewOffset(W, H, (-cam.sx * W) / 2, (cam.sy * H) / 2, W, H);
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld();
    };
    const moving = (a: THREE.Vector3, b: THREE.Vector3) => a.distanceToSquared(b) > (droneRadius * 1e-4) ** 2;

    /* ------------------------------------------------------------ captions */
    const anchorOf = new Map<number, THREE.Object3D[]>();
    const tmpV = new THREE.Vector3();
    const updateCaptions = (p: number) => {
      SHOTS.forEach((shot, i) => {
        const box = captionRefs.current[i];
        if (!box) return;
        const a = ready ? captionAlpha(SEGS[i], p) : 0;
        box.style.opacity = a.toFixed(3);
        box.style.visibility = a > 0.01 ? 'visible' : 'hidden';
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
          const g = groupUnits(shot);
          const core = shot.frameKinds ? g.filter((u) => shot.frameKinds!.includes(u.kind)) : g;
          nodes = (core.length ? core : g).map((u) => u.node);
          anchorOf.set(i, nodes);
        }
        const s = sphereOf(nodes);
        if (!s) return;
        tmpV.copy(s.center).project(camera);
        const x = (tmpV.x * 0.5 + 0.5) * W;
        const y = (-tmpV.y * 0.5 + 0.5) * H;
        const r = box.getBoundingClientRect();
        const hr = el.getBoundingClientRect();
        const x0 = r.right - hr.left + 16;
        const y0 = r.top - hr.top + 14;
        // Stop short of the part's centre, at its edge seen on screen.
        const edge = Math.min(0.75, (s.radius / Math.max(1e-6, s.center.distanceTo(camera.position))) * (H / 2) / Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) / Math.max(1, Math.hypot(x - x0, y - y0)));
        const x1 = x + (x0 - x) * edge * 0.55;
        const y1 = y + (y0 - y) * edge * 0.55;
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
    const frame = () => {
      try {
        const now = performance.now();
        const dt = Math.min(0.05, (now - last) / 1000);
        last = now;
        clock += dt;
        pos = reduced ? target : damp(pos, target, posVel, 0.22, dt);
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
              const q = Math.min(1, Math.max(0, (clock - b.start) / b.dur));
              const rest = 1 - q * q * (3 - 2 * q);
              if (q >= 1) buildIn.delete(u);
              else building = true;
              k = Math.max(k, rest);
            }
            u.node.position.copy(u.base).add(offsetAt(u.moves, k, tmpOff));
          }
          const f = focusAt(SHOTS, ph);
          setDim(f.amount > 0.001 ? f.shot : -1);
          setBrightness(1 - f.amount);
          shadowMat.opacity = 0.55 * Math.max(0, 1 - e * 3);
          shadow.position.set(droneCentre.x, floorY - droneRadius * 0.02, droneCentre.z);
          shadow.scale.setScalar(droneRadius * 1.1);
        }
        if (movingNodes.size) updateHeroMatrices(movingNodes);
        scene.updateMatrixWorld();
        prevPos.copy(cam.pos);
        applyCamera(dt);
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
          pos === target &&
          Math.abs(lean.tx - lean.x) < 1e-3 &&
          Math.abs(lean.ty - lean.y) < 1e-3 &&
          !moving(prevPos, cam.pos) &&
          Math.abs(cam.fov - want.fov) < 1e-3;
        if (settled && ready && !TEST) stop();
      } catch (err) {
        console.error('[hero]', err);
        stop();
        setError('animation stopped');
      }
    };
    const start = () => {
      if (running || !onScreen || document.hidden || disposed) return;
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
          renderer.domElement.style.opacity = '1';
          wake();
        },
      }).catch((e: unknown) => {
        if ((e as Error)?.name === 'AbortError') return null;
        throw e;
      });
      if (disposed) return;
      ready = true;
      wake();
      onReady?.();
    })().catch((e: unknown) => {
      if (disposed) return;
      console.error('[hero]', e);
      setError(e instanceof Error ? e.message : String(e));
      onReady?.();
    });

    return () => {
      disposed = true;
      for (const fn of cleanup.reverse()) fn();
      asm?.dispose();
      for (const c of Array.from(el.querySelectorAll('canvas'))) c.remove();
    };
  }, [model, reduced, section, onReady]);

  return (
    <>
      <div ref={host} aria-hidden="true" className="film-canvas">
        {error ? <div className="film-error">hero: {error}</div> : null}
      </div>
      <svg className="film-leaders" aria-hidden="true">
        {SHOTS.map((s, i) =>
          s.beat ? (
            <g key={s.id}>
              <line ref={(n) => void (lineRefs.current[i] = n)} />
              <circle ref={(n) => void (dotRefs.current[i] = n)} r="3" />
            </g>
          ) : null,
        )}
      </svg>
      {SHOTS.map((s, i) => {
        const b = s.beat ? beats.find((x) => x.id === s.beat) : undefined;
        if (!s.beat) return null;
        const href = b?.handle ? whatIsThisHref(b.handle) : undefined;
        return (
          <div key={s.id} ref={(n) => void (captionRefs.current[i] = n)} className="film-caption" style={{opacity: 0, visibility: 'hidden'}}>
            <p className="film-caption__index">{String(i - 1).padStart(2, '0')} / {String(SHOTS.filter((x) => x.beat).length).padStart(2, '0')}</p>
            <h2 className="film-caption__title">{b?.title}</h2>
            <p className="film-caption__note">{b?.note}</p>
            {href ? (
              <a className="film-caption__link" href={href}>
                <Txt id="home.walkthrough_link" fallback="See the product" />
                <span aria-hidden="true"> →</span>
              </a>
            ) : null}
          </div>
        );
      })}
    </>
  );
}
