import * as THREE from 'three';
import {loadAssembly, offsetAt, type Assembly, type BeatCopy, type Unit} from '~/components/hero/assets';
import {dressStudio} from '~/components/hero/studio';
import {SHOTS, easeInOut, lerpAngle, type ShotDef} from '~/components/hero/shots';

/*
 * The bench: the real drone, after the cut. It opens in the brand-cover view
 * (the shared film's `open` shot) and, per part, takes the drone apart and
 * moves the camera into that part with the shared film's framing for it. The
 * rest of the drone steps back (darker, less reflective) while a part is shown.
 *
 * Renders only while something moves: a camera move, the explode, parts
 * landing. Then the loop stops.
 */

export type Bench = {
  focus(beat: string | null, instant?: boolean): void;
  dispose(): void;
};

const WORLD_UP = new THREE.Vector3(0, 1, 0);
const smoother = (x: number) => x * x * x * (x * (6 * x - 15) + 10);

type Cam = {target: THREE.Vector3; yaw: number; pitch: number; dist: number; fov: number; sx: number; sy: number; roll: number};

export function createBench(
  host: HTMLElement,
  folder: string,
  opts: {reduced: boolean; onBeats?: (b: BeatCopy[]) => void; onReady?: () => void; onFail?: (e: unknown) => void},
): Bench {
  const renderer = new THREE.WebGLRenderer({antialias: true, alpha: true, powerPreference: 'high-performance'});
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.domElement.style.cssText = 'display:block;width:100%;height:100%';
  host.append(renderer.domElement);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(24, 1, 0.001, 50);
  const studio = dressStudio(renderer, scene, 1);
  const controller = new AbortController();
  let disposed = false;

  let asm: Assembly | null = null;
  const units: Unit[] = [];
  /** Per part: when it landed (clock seconds), so it flies home from apart. */
  const landedAt = new Map<Unit, number>();
  let clock = 0;
  let lastNow = performance.now();

  let explode = 0;
  let explodeFrom = 0;
  let explodeTo = 0;
  let explodeT0 = -1;
  const EXPLODE_DUR = 1.25;
  const MOVE_DUR = 1.5;

  let W = 1;
  let H = 1;
  const resize = () => {
    W = Math.max(1, host.clientWidth);
    H = Math.max(1, host.clientHeight);
    renderer.setSize(W, H, false);
    camera.aspect = W / H;
    solve();
    if (!moving()) snapCam();
    wake();
  };

  /* ------------------------------------------------------------- framing */
  let beat: string | null = null;
  const shotFor = (b: string | null): ShotDef => {
    const s = SHOTS.find((x) => (b ? x.beat === b : x.id === 'open')) ?? SHOTS[0];
    const portrait = W / H < 0.9;
    // The whole drone fills the bench: bigger than the film's opening, under the wordmark.
    if (!portrait && !b) return {...s, fill: 1.32, shift: [0.02, -0.2]};
    if (!portrait) return s;
    // On a phone the copy sits below the drone, not beside it: centre the subject.
    return {...s, shift: [0, b ? 0.08 : 0.02], fill: b ? s.fill * 1.15 : 1.25};
  };
  const tmpBox = new THREE.Box3();
  const boxAt = (e: number, shot: ShotDef) => {
    const saved = units.map((u) => u.node.position.clone());
    for (const u of units) u.node.position.copy(u.base).add(offsetAt(u.moves, e, new THREE.Vector3()));
    asm?.world.updateMatrixWorld(true);
    tmpBox.makeEmpty();
    const ids = shot.focus && asm ? new Set(asm.groups[shot.focus] ?? []) : null;
    for (const u of units) {
      if (ids && !ids.has(u.id)) continue;
      if (shot.frameKinds && !shot.frameKinds.includes(u.kind)) continue;
      tmpBox.expandByObject(u.node);
    }
    if (tmpBox.isEmpty()) for (const u of units) tmpBox.expandByObject(u.node);
    units.forEach((u, i) => u.node.position.copy(saved[i]));
    asm?.world.updateMatrixWorld(true);
    return tmpBox.isEmpty() ? null : tmpBox.clone();
  };
  const fF = new THREE.Vector3();
  const fR = new THREE.Vector3();
  const fU = new THREE.Vector3();
  const fD = new THREE.Vector3();
  const camFor = (b: string | null): Cam | null => {
    const shot = shotFor(b);
    const box = boxAt(b ? 1 : 0, shot);
    if (!box) return null;
    const target = box.getCenter(new THREE.Vector3());
    const cp = Math.cos(shot.pitch);
    fF.set(-cp * Math.cos(shot.yaw), -Math.sin(shot.pitch), -cp * Math.sin(shot.yaw));
    fR.crossVectors(fF, WORLD_UP).normalize();
    fU.crossVectors(fR, fF);
    let w = 0;
    let h = 0;
    let d = 0;
    for (let i = 0; i < 8; i++) {
      fD.set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).sub(target);
      w = Math.max(w, Math.abs(fD.dot(fR)));
      h = Math.max(h, Math.abs(fD.dot(fU)));
      d = Math.max(d, -fD.dot(fF));
    }
    const tanV = Math.tan(THREE.MathUtils.degToRad(shot.fov) / 2);
    const dist = Math.max(h / (shot.fill * tanV), w / (shot.fill * tanV * camera.aspect)) + d * 0.5;
    const shift = shot.shift ?? [0, 0];
    return {target, yaw: shot.yaw, pitch: shot.pitch, dist, fov: shot.fov, sx: shift[0], sy: shift[1], roll: shot.roll ?? 0};
  };

  let goal: Cam | null = null;
  let from: Cam | null = null;
  let cur: Cam | null = null;
  let moveT0 = -1;
  const solve = () => {
    goal = camFor(beat);
  };
  const snapCam = () => {
    if (goal) cur = {...goal, target: goal.target.clone()};
  };
  const moving = () => moveT0 >= 0 || explodeT0 >= 0;
  const lerpCam = (a: Cam, b: Cam, t: number, arc: number): Cam => ({
    target: a.target.clone().lerp(b.target, t),
    yaw: lerpAngle(a.yaw, b.yaw, t),
    pitch: THREE.MathUtils.lerp(a.pitch, b.pitch, t) + 0.08 * arc,
    dist: Math.exp(THREE.MathUtils.lerp(Math.log(a.dist), Math.log(b.dist), t)) * (1 + 0.25 * arc),
    fov: THREE.MathUtils.lerp(a.fov, b.fov, t),
    sx: THREE.MathUtils.lerp(a.sx, b.sx, t),
    sy: THREE.MathUtils.lerp(a.sy, b.sy, t),
    roll: THREE.MathUtils.lerp(a.roll, b.roll, t),
  });
  const applyCam = (c: Cam) => {
    const cp = Math.cos(c.pitch);
    camera.position.set(
      c.target.x + cp * Math.cos(c.yaw) * c.dist,
      c.target.y + Math.sin(c.pitch) * c.dist,
      c.target.z + cp * Math.sin(c.yaw) * c.dist,
    );
    camera.up.set(0, 1, 0);
    camera.lookAt(c.target);
    camera.rotateZ(c.roll);
    camera.fov = c.fov;
    camera.near = c.dist / 60;
    camera.far = c.dist * 20;
    camera.setViewOffset(W, H, (-c.sx * W) / 2, (c.sy * H) / 2, W, H);
    camera.updateProjectionMatrix();
  };

  /* ------------------------------------------------------------ the dim */
  // Parts outside the subject render through twins of their materials whose
  // colour and reflections are scaled down: the same light, stepped back.
  const twins = new Map<THREE.Material, THREE.MeshStandardMaterial>();
  const origOf = new Map<THREE.MeshStandardMaterial, THREE.MeshStandardMaterial>();
  let dim = 0;
  let dimFrom = 0;
  let dimTo = 0;
  let dimSwapped = true;
  let dimMode: 'lerp' | 'cross' | 'out' = 'lerp';
  let pendingSet: Set<string> | null = null;
  const twinOf = (m: THREE.MeshStandardMaterial) => {
    let t = twins.get(m);
    if (!t) {
      t = m.clone();
      twins.set(m, t);
      origOf.set(t, m);
    }
    return t;
  };
  const applyFocusSet = (ids: Set<string> | null) => {
    for (const u of units) {
      const lit = !ids || ids.has(u.id);
      u.node.traverse((o) => {
        if (!(o instanceof THREE.Mesh)) return;
        const m = o.material as THREE.MeshStandardMaterial;
        const orig = origOf.get(m) ?? m;
        o.material = lit ? orig : twinOf(orig);
      });
    }
  };
  const setDimUniforms = (a: number) => {
    for (const [orig, t] of twins) {
      const o = orig as THREE.MeshStandardMaterial;
      t.color.copy(o.color).multiplyScalar(1 - 0.8 * a);
      t.envMapIntensity = o.envMapIntensity * (1 - 0.85 * a);
      if (t instanceof THREE.MeshPhysicalMaterial && o instanceof THREE.MeshPhysicalMaterial) t.clearcoat = o.clearcoat * (1 - 0.9 * a);
    }
  };
  const focusIds = (b: string | null): Set<string> | null => {
    if (!b || !asm) return null;
    const shot = SHOTS.find((x) => x.beat === b);
    return shot?.focus ? new Set(asm.groups[shot.focus] ?? []) : null;
  };

  /* ------------------------------------------------------------- loop */
  let raf = 0;
  let running = false;
  const frame = () => {
    raf = 0;
    if (disposed) return;
    const now = performance.now();
    const dt = Math.min(0.05, (now - lastNow) / 1000);
    lastNow = now;
    clock += dt;
    let busy = false;

    if (explodeT0 >= 0) {
      const k = Math.min(1, (clock - explodeT0) / (opts.reduced ? 0.001 : EXPLODE_DUR));
      explode = explodeFrom + (explodeTo - explodeFrom) * smoother(k);
      if (k >= 1) explodeT0 = -1;
      else busy = true;
    }
    if (moveT0 >= 0 && from && goal) {
      const raw = Math.min(1, (clock - moveT0) / (opts.reduced ? 0.001 : MOVE_DUR));
      const sep = Math.min(1, from.target.distanceTo(goal.target) / Math.max(1e-6, goal.dist));
      cur = lerpCam(from, goal, easeInOut(raw), Math.sin(Math.PI * raw) * sep);
      const e = easeInOut(raw);
      if (dimMode === 'lerp') dim = THREE.MathUtils.lerp(dimFrom, dimTo, e);
      else if (dimMode === 'out') dim = dimFrom * (1 - e);
      else if (raw < 0.5) dim = dimFrom * (1 - raw * 2);
      else {
        // The lit part changes at the dark point of the move.
        if (!dimSwapped) {
          applyFocusSet(pendingSet);
          dimSwapped = true;
        }
        dim = dimTo * (raw * 2 - 1);
      }
      if (raw >= 1) {
        moveT0 = -1;
        dim = dimTo;
        if (!dimSwapped) {
          applyFocusSet(pendingSet);
          dimSwapped = true;
        }
      } else busy = true;
    }
    setDimUniforms(dim);

    // Parts fly home as their download lands.
    const tmp = new THREE.Vector3();
    for (const u of units) {
      const at = landedAt.get(u);
      let e = explode;
      if (at !== undefined) {
        const k = Math.min(1, (clock - at) / (opts.reduced ? 0.001 : 1.1));
        if (k < 1) busy = true;
        else landedAt.delete(u);
        e = Math.max(e, 1 - smoother(k));
      }
      u.node.position.copy(u.base).add(offsetAt(u.moves, e, tmp));
    }
    if (cur) applyCam(cur);
    renderer.render(scene, camera);
    if (busy) raf = requestAnimationFrame(frame);
    else running = false;
  };
  function wake() {
    if (disposed) return;
    if (!running) {
      running = true;
      lastNow = performance.now();
    }
    if (!raf) raf = requestAnimationFrame(frame);
  }

  const ro = new ResizeObserver(resize);
  ro.observe(host);
  resize();

  void loadAssembly(folder, {
    signal: controller.signal,
    renderer,
    onStart: (a) => {
      asm = a;
      scene.add(a.world);
      opts.onBeats?.(a.beats);
    },
    onChunk: (landed) => {
      for (const u of landed) {
        units.push(u);
        landedAt.set(u, clock);
      }
      const firstFrame = !cur;
      solve();
      // Until the drone is complete the framing follows what has landed, so
      // the first parts are not a speck in a frame sized for the whole drone.
      if (firstFrame || !moving()) snapCam();
      wake();
    },
  })
    .then(() => {
      if (disposed) return;
      solve();
      if (!moving()) {
        // Settle onto the final framing of the whole drone, not a jump.
        if (cur && goal) {
          from = cur;
          moveT0 = clock;
          dimFrom = dim;
          dimTo = dim;
          dimMode = 'lerp';
          dimSwapped = true;
        } else snapCam();
      }
      opts.onReady?.();
      wake();
    })
    .catch((e: unknown) => {
      if ((e as Error)?.name === 'AbortError' || disposed) return;
      opts.onFail?.(e);
    });

  return {
    focus(b, instant = false) {
      if (b === beat && !instant) return;
      const wasPart = beat !== null;
      beat = b;
      solve();
      if (!goal) return;
      const toPart = b !== null;
      explodeFrom = explode;
      explodeTo = toPart ? 1 : 0;
      explodeT0 = explodeFrom !== explodeTo ? clock : -1;
      from = cur ?? {...goal, target: goal.target.clone()};
      moveT0 = clock;
      dimFrom = dim;
      const shot = SHOTS.find((x) => x.beat === b);
      dimTo = toPart ? (shot?.dim ?? 0.85) : 0;
      pendingSet = focusIds(b);
      if (!wasPart) {
        // From the whole drone: light the subject at once, the rest fades down.
        dimMode = 'lerp';
        applyFocusSet(pendingSet);
        dimSwapped = true;
      } else if (toPart) {
        dimMode = 'cross';
        dimSwapped = false;
      } else {
        // Back to the whole: the rest fades up, then every part gets its own material.
        dimMode = 'out';
        dimSwapped = false;
      }
      if (instant || opts.reduced) {
        explode = explodeTo;
        explodeT0 = -1;
        moveT0 = -1;
        snapCam();
        applyFocusSet(pendingSet);
        dimSwapped = true;
        dim = dimTo;
      }
      wake();
    },
    dispose() {
      disposed = true;
      controller.abort();
      cancelAnimationFrame(raf);
      ro.disconnect();
      asm?.dispose();
      for (const t of twins.values()) t.dispose();
      studio.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      renderer.domElement.remove();
    },
  };
}
