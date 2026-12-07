import * as THREE from 'three';
import type {Assembly} from '~/components/hero/assets';
import {FULL_CELL_V, hoverThrottle, motorCommand, tuningFor, type SimTuning} from './config';
import {buildDrone, loadOwnAssembly, type Drone} from './drone';
import {slicer, type Slicer} from './slice';
import {bakeAtlas, loadAtlasEnv, type AtlasEnv} from './env';
import envAtlasUrl from './sky-env.webp';
import {Input, CAL_STEPS, defaultPadMap, isRadio, type PadMap, type AxisMap} from './input';
import {MODES, Quad, type Mode, type Sticks} from './physics';
import stillUrl from './still.webp';
import {Slot, el, fmtLap, fmtTime, injectStyles} from './ui';
import {GATES, START, buildWorld, postFrag, postVert, throughGate, type World} from './world';

/*
 * The FPV simulator that ends the hero.
 *
 *   preloadSim(buildId, {renderer?, assets?})
 *       Idle-time: world, the build's model, every shader compiled
 *       (compileAsync). Idempotent. With the hero's renderer and its loaded
 *       Assembly nothing is fetched and no WebGL context is opened.
 *   mountSim(container, {buildId, onExit, reducedMotion, renderer?, assets?})
 *       Runs the sim in the container. A passed renderer is borrowed: its
 *       canvas moves into the sim and comes back, size and state restored, on
 *       dispose. The hero must not render with it while the sim is mounted.
 *   releaseSim()
 *       Frees what the sim made (call it when the hero disposes its renderer).
 *       Otherwise that happens on its own 3 minutes after the sim closes, or
 *       on pagehide; until then a second mount is instant.
 *
 * Physics runs at 500 Hz in fixed steps, decoupled from the display; the
 * frame loop runs only while mounted, visible and focused; nothing draws while
 * the quad sits disarmed and nothing moves. Resolution adapts to frame time.
 */

export type SimOptions = {
  buildId: string;
  onExit(): void;
  reducedMotion: boolean;
  /** The hero's renderer, borrowed while mounted. */
  renderer?: THREE.WebGLRenderer;
  /** The hero's loaded assembly for this build (app/components/hero/assets.ts). Cloned, never disposed. */
  assets?: Assembly;
};
export type PreloadOptions = Pick<SimOptions, 'renderer' | 'assets'>;

const HZ = 500;
const H = 1 / HZ;
const DEG = Math.PI / 180;
const FIELD_RADIUS = 280;
/** Vertical field of view of the arm moment's camera, degrees. */
const IDLE_FOV = 46;
const RELEASE_AFTER_MS = 3 * 60_000;

type DroneEntry = {src: Assembly | null; drone: Promise<Drone>; compiled: Promise<void> | null};
type Core = {
  renderer: THREE.WebGLRenderer;
  ownRenderer: boolean;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  world: World;
  rt: THREE.WebGLRenderTarget;
  post: THREE.ShaderMaterial;
  postScene: THREE.Scene;
  postCam: THREE.OrthographicCamera;
  quadGeo: THREE.BufferGeometry;
  shadow: THREE.Mesh;
  drones: Map<string, DroneEntry>;
  abort: AbortController;
  /** The baked sky environment, once loaded. */
  atlas: Promise<AtlasEnv> | null;
  atlasEnv: AtlasEnv | null;
};

let core: Core | null = null;
let gpuOk: boolean | undefined;
let releaseTimer: ReturnType<typeof setTimeout> | undefined;
let mounted = 0;

function hasGpu() {
  if (gpuOk !== undefined) return gpuOk;
  if (typeof location !== 'undefined') {
    const q = new URLSearchParams(location.search);
    if (q.has('nogl')) return (gpuOk = false);
    if (q.has('forcegl')) return (gpuOk = true);
  }
  try {
    const gl = document.createElement('canvas').getContext('webgl2', {failIfMajorPerformanceCaveat: true});
    const info = gl?.getExtension('WEBGL_debug_renderer_info');
    const name = gl && info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : '';
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
    gpuOk = !!gl && !/swiftshader|llvmpipe|software|basic render/i.test(name);
  } catch {
    gpuOk = false;
  }
  return gpuOk;
}

function makeCore(shared?: THREE.WebGLRenderer): Core {
  const renderer = shared ?? new THREE.WebGLRenderer({antialias: false, alpha: false, powerPreference: 'high-performance'});
  if (!shared) renderer.setPixelRatio(1);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(80, 16 / 9, 0.01, 1300);
  const world = buildWorld(renderer);
  scene.add(world.group);
  scene.environmentIntensity = 0.75;
  // The model is the only lit thing: the low sun as a warm rim, a cool fill.
  const sunLight = new THREE.DirectionalLight(0xffa860, 3);
  sunLight.position.copy(world.sun).multiplyScalar(10);
  const fill = new THREE.DirectionalLight(0xd8d2e0, 2.2);
  fill.position.set(-0.4, 0.8, 1);
  scene.add(sunLight, fill);
  // A soft contact shadow under the quad, for the views that show it.
  const sc = document.createElement('canvas');
  sc.width = sc.height = 64;
  const g = sc.getContext('2d')!;
  const grad = g.createRadialGradient(32, 32, 2, 32, 32, 32);
  grad.addColorStop(0, 'rgba(0,0,0,0.55)');
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  const shadowGeo = new THREE.PlaneGeometry(1, 1);
  shadowGeo.rotateX(-Math.PI / 2);
  const shadow = new THREE.Mesh(shadowGeo, new THREE.MeshBasicMaterial({map: new THREE.CanvasTexture(sc), transparent: true, depthWrite: false}));
  shadow.renderOrder = 1;
  scene.add(shadow);

  const rt = new THREE.WebGLRenderTarget(2, 2, {type: THREE.HalfFloatType, samples: 4});
  const post = new THREE.ShaderMaterial({
    vertexShader: postVert,
    fragmentShader: postFrag,
    uniforms: {
      tScene: {value: rt.texture},
      uRes: {value: new THREE.Vector2(1, 1)},
      uTime: {value: 0},
      uGrain: {value: 0.016},
      uK: {value: 0.22},
      uSunUv: {value: new THREE.Vector2(0.5, 0.5)},
      uSunVis: {value: 0},
      uFade: {value: 1},
    },
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  });
  const quadGeo = new THREE.PlaneGeometry(2, 2);
  const postScene = new THREE.Scene();
  const pq = new THREE.Mesh(quadGeo, post);
  pq.frustumCulled = false;
  postScene.add(pq);
  return {
    renderer,
    ownRenderer: !shared,
    scene,
    camera,
    world,
    rt,
    post,
    postScene,
    postCam: new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1),
    quadGeo,
    shadow,
    drones: new Map(),
    abort: new AbortController(),
    atlas: null,
    atlasEnv: null,
  };
}

/** The core for this renderer (or any live one when none is passed). */
function getCore(renderer?: THREE.WebGLRenderer): Core {
  if (core && (core.renderer.getContext().isContextLost() || (renderer && core.renderer !== renderer))) releaseSim();
  core ??= makeCore(renderer);
  if (typeof window !== 'undefined' && !pagehideBound) {
    pagehideBound = true;
    window.addEventListener('pagehide', () => releaseSim());
  }
  return core;
}
let pagehideBound = false;

function entryFor(c: Core, buildId: string, assets?: Assembly, sl?: Slicer): DroneEntry {
  let e = c.drones.get(buildId);
  if (e && assets && e.src !== assets) {
    // The hero has a newer assembly for this build: rebuild from it.
    void e.drone.then((d) => d.dispose()).catch(() => {});
    e = undefined;
  }
  if (!e) {
    const drone = assets
      ? buildDrone(assets, true, sl)
      : loadOwnAssembly(tuningFor(buildId).folder, c.renderer, c.abort.signal).then((a) => buildDrone(a, false, sl));
    const entry: DroneEntry = {src: assets ?? null, drone, compiled: null};
    c.drones.set(buildId, entry);
    drone.catch(() => {
      if (c.drones.get(buildId) === entry) c.drones.delete(buildId);
    });
    e = entry;
  }
  return e;
}

/** The sky environment for the model's reflections: the baked atlas, or (if it
 *  never arrived) a PMREM bake in the page as a fallback. */
function ensureEnv(c: Core) {
  if (c.scene.environment) return;
  const a = c.atlasEnv;
  if (a) {
    a.step(Infinity);
    c.scene.environment = a.texture;
  } else c.scene.environment = c.world.bakeEnv();
}

/** Loads and copies the baked environment in small slices. */
async function loadEnvSliced(c: Core, s: Slicer) {
  if (c.scene.environment) return;
  c.atlas ??= loadAtlasEnv(c.renderer, envAtlasUrl);
  let a: AtlasEnv;
  try {
    a = await c.atlas;
  } catch {
    return;
  }
  if (c !== core || c.scene.environment) return;
  await s.next();
  await a.compile();
  c.atlasEnv = a;
  while (!c.scene.environment) {
    await s.next();
    if (c.scene.environment) break;
    if (a.step(6)) c.scene.environment = a.texture;
  }
}

/* Compiles every program the sim draws with, one object (or one material) per
 * slice: compileAsync on the whole scene links everything in one long task. */
async function compileSliced(c: Core, drone: Drone, s: Slicer) {
  if (drone.pose.parent !== c.scene) c.scene.add(drone.pose);
  const was = drone.pose.visible;
  drone.pose.visible = true;
  const units: THREE.Object3D[] = [];
  const seen = new Set<THREE.Material>();
  c.scene.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const m = o.material as THREE.Material;
    if (seen.has(m)) return;
    seen.add(m);
    units.push(o);
  });
  // Programs depend on the target: the scene always draws into a render
  // target (linear, no tone mapping), so compile with one bound, or the first
  // real frame compiles every program again, synchronously.
  const r0 = c.renderer;
  const probe = new THREE.WebGLRenderTarget(1, 1);
  const compileInto = async (o: THREE.Object3D, cam: THREE.Camera, sc: THREE.Scene | null, target: THREE.WebGLRenderTarget | null) => {
    const saved = r0.getRenderTarget();
    r0.setRenderTarget(target);
    const p = r0.compileAsync(o, cam, sc);
    r0.setRenderTarget(saved);
    await p;
  };
  for (const o of units) {
    await s.next();
    await compileInto(o, c.camera, c.scene, probe);
  }
  // The lens pass: to the canvas (the sim) and to a target (the poster).
  await s.next();
  await compileInto(c.postScene, c.postCam, null, null);
  await s.next();
  await compileInto(c.postScene, c.postCam, null, probe);
  probe.dispose();
  // Upload every vertex buffer now, a few meshes per slice, into a 1x1
  // target: the first real frame would otherwise upload them all at once.
  const tiny = new THREE.WebGLRenderTarget(1, 1);
  const r = c.renderer;
  const saved = r.getRenderTarget();
  // Another build's warm-up may still be hiding meshes: end it first, so the
  // states captured here are the real ones.
  warmRestore?.();
  const all: THREE.Mesh[] = [];
  c.scene.traverse((o) => {
    if (o instanceof THREE.Mesh && o.visible) all.push(o);
  });
  const culled = all.map((m) => m.frustumCulled);
  const shown = all.map((m) => m.visible);
  // A mount must never see the scene half hidden: it stops the warm-up first.
  let restored = false;
  const restore = () => {
    if (restored) return;
    restored = true;
    all.forEach((m, j) => {
      m.visible = shown[j];
      m.frustumCulled = culled[j];
    });
    r.setRenderTarget(saved);
    tiny.dispose();
    warmRestore = null;
  };
  warmRestore = restore;
  for (const m of all) {
    m.visible = false;
    m.frustumCulled = false;
  }
  try {
    for (let i = 0; i < all.length && !restored; ) {
      await s.next();
      if (restored || mounted > 0) break;
      const t0 = performance.now();
      while (i < all.length && performance.now() - t0 < 4) {
        all[i].visible = true;
        r.setRenderTarget(tiny);
        r.render(c.scene, c.camera);
        all[i].visible = false;
        i++;
      }
    }
  } finally {
    restore();
  }
  drone.pose.visible = was && mounted > 0;
}

const pending = new Map<string, Promise<void>>();
let lastSlice = 0;
/** Undoes an unfinished buffer warm-up (it hides meshes between slices). */
let warmRestore: (() => void) | null = null;

/** Loads (or takes), builds and compiles everything the sim needs for this build. Idempotent, time-sliced. */
export function preloadSim(buildId: string, opts: PreloadOptions = {}): Promise<void> {
  if (typeof window === 'undefined' || !hasGpu()) return Promise.resolve();
  const ready = core && (!opts.renderer || core.renderer === opts.renderer) ? core.drones.get(buildId) : undefined;
  if (ready?.compiled && (!opts.assets || ready.src === opts.assets)) return ready.compiled;
  let p = pending.get(buildId);
  if (p) return p;
  p = (async () => {
    const s = slicer();
    await s.next();
    const c = getCore(opts.renderer);
    await loadEnvSliced(c, s);
    if (c !== core) return;
    ensureEnv(c);
    await s.next();
    const e = entryFor(c, buildId, opts.assets, s);
    e.compiled ??= e.drone.then((d) => (c === core ? compileSliced(c, d, s) : undefined));
    await e.compiled;
    lastSlice = s.longest;
  })().finally(() => pending.delete(buildId));
  pending.set(buildId, p);
  return p;
}

/** Frees everything the sim made. A borrowed renderer and the hero's assembly are left alone. */
export function releaseSim() {
  clearTimeout(releaseTimer);
  const c = core;
  if (!c || mounted > 0) return;
  core = null;
  c.abort.abort();
  for (const e of c.drones.values()) void e.drone.then((d) => d.dispose()).catch(() => {});
  c.world.dispose();
  c.atlasEnv?.dispose();
  void c.atlas?.then((a) => a !== c.atlasEnv && a.dispose()).catch(() => {});
  c.rt.dispose();
  c.post.dispose();
  c.quadGeo.dispose();
  c.shadow.geometry.dispose();
  const sm = c.shadow.material as THREE.MeshBasicMaterial;
  sm.map?.dispose();
  sm.dispose();
  if (c.ownRenderer) {
    c.renderer.dispose();
    c.renderer.forceContextLoss();
    c.renderer.domElement.remove();
  }
}

type Phase = 'loading' | 'idle' | 'arming' | 'fly' | 'crash';
type View = 'fpv' | 'chase';

if (import.meta.env.DEV && typeof window !== 'undefined') {
  // Dev only: bakes the sky environment for sky-env.webp (scripts drive this).
  (window as unknown as {__simBakeEnv?: () => string}).__simBakeEnv = () => {
    const r = new THREE.WebGLRenderer();
    const w = buildWorld(r);
    const canvas = bakeAtlas(r, w.bakeEnv());
    w.dispose();
    r.dispose();
    r.forceContextLoss();
    return canvas.toDataURL('image/png');
  };
}

export type SimDebug = {
  set(s: Partial<Sticks> | null): void;
  state(): Record<string, unknown>;
  frames(): number[];
  resetFrames(): void;
};

/* The arm view: the quad on the grass facing the camera, seen from its front
 * corner a little above, the sunset, treeline and building in the top third
 * behind it. Shared by the sim's first frame and simPoster. */
// The camera looks toward the low sun (world.ts: sun at x 0.22, z -1); the quad
// turns its front corner (35 degrees off its nose) to the camera.
const IDLE_CAM_DIR = new THREE.Vector3(-0.22, 0, 1).normalize();
const IDLE_YAW = Math.atan2(IDLE_CAM_DIR.x * -1, -IDLE_CAM_DIR.z) + 35 * DEG;
const IDLE_PITCH = 8 * DEG;
/** Share of the frame width the quad fills in the arm view. */
const IDLE_FILL = 0.6;
const _hz = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _corners = Array.from({length: 8}, () => new THREE.Vector3());
const _qi = new THREE.Quaternion();
const _qy = new THREE.Quaternion();
function idleView(quadPos: THREE.Vector3, box: THREE.Box3, aspect: number, outPos: THREE.Vector3, outQ: THREE.Quaternion) {
  const tv = Math.tan((IDLE_FOV / 2) * DEG);
  const th = tv * aspect;
  // Opposite the sun, 15 degrees up: the quad low in the frame, the horizon in the top third.
  const el = 15 * DEG;
  _qy.setFromAxisAngle(UP, IDLE_YAW);
  let d = Math.max(box.max.x - box.min.x, box.max.z - box.min.z) * 1.5;
  // Fit by projection: the quad's box fills IDLE_FILL of the width (the near
  // corner looms larger than a radius-based fit expects) and stays in frame.
  for (let it = 0; it < 5; it++) {
    outPos.copy(IDLE_CAM_DIR).multiplyScalar(d * Math.cos(el)).add(quadPos);
    outPos.y = quadPos.y + d * Math.sin(el);
    _hz.set(quadPos.x - outPos.x, 0, quadPos.z - outPos.z).normalize();
    _hz.multiplyScalar(Math.cos(IDLE_PITCH));
    _hz.y = -Math.sin(IDLE_PITCH);
    _hz.add(outPos);
    _m.lookAt(outPos, _hz, UP);
    outQ.setFromRotationMatrix(_m);
    _qi.copy(outQ).invert();
    let x0 = Infinity;
    let x1 = -Infinity;
    let y0 = Infinity;
    for (let i = 0; i < 8; i++) {
      const c = _corners[i].set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z);
      c.applyQuaternion(_qy).add(quadPos).sub(outPos).applyQuaternion(_qi);
      const x = c.x / -c.z / th;
      const y = c.y / -c.z / tv;
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
    }
    const fill = (x1 - x0) / 2;
    // Pull back if the bottom would leave the frame, else close in to the fill.
    const k = Math.max(fill / IDLE_FILL, y0 < -0.9 ? 1 + (-0.9 - y0) * 0.8 : 0);
    d *= k;
  }
}
const UP = new THREE.Vector3(0, 1, 0);

/**
 * The arm view as a still (a data: URL, WebP where supported, 1280x800 by default), for
 * the hero's "Fly it" stop. Uses the same renderer and assets rules as mountSim.
 * Resolves null without hardware WebGL.
 */
export async function simPoster(buildId: string, opts: PreloadOptions & {width?: number; height?: number} = {}): Promise<string | null> {
  if (typeof window === 'undefined' || !hasGpu()) return null;
  await preloadSim(buildId, opts);
  const c = core;
  if (!c) return null;
  const drone = await entryFor(c, buildId, opts.assets).drone;
  warmRestore?.();
  const w = opts.width ?? 1280;
  const h = opts.height ?? 800;
  const r = c.renderer;
  const s = slicer();
  await s.next();
  // Its own small targets: the shared canvas is never resized or drawn to.
  const sceneRT = new THREE.WebGLRenderTarget(w, h, {type: THREE.HalfFloatType, samples: 4});
  const outRT = new THREE.WebGLRenderTarget(w, h);
  const savedTarget = r.getRenderTarget();
  const savedTm = r.toneMapping;
  const pu = c.post.uniforms;
  const savedTex = pu.tScene.value;
  const savedRes = (pu.uRes.value as THREE.Vector2).clone();
  const savedGrain = pu.uGrain.value;
  try {
    const pos = new THREE.Vector3(START.x, drone.groundClear, START.z);
    drone.pose.position.copy(pos);
    drone.pose.quaternion.setFromAxisAngle(UP, IDLE_YAW);
    drone.spin(Math.PI / 3, 0);
    drone.pose.visible = true;
    c.shadow.visible = true;
    c.shadow.scale.set(drone.radius * 3.6, 1, drone.radius * 3.6);
    c.shadow.position.set(pos.x, 0.004, pos.z);
    (c.shadow.material as THREE.MeshBasicMaterial).opacity = 1;
    c.camera.aspect = w / h;
    c.camera.fov = IDLE_FOV;
    c.camera.updateProjectionMatrix();
    idleView(pos, drone.box, w / h, c.camera.position, c.camera.quaternion);
    c.camera.updateMatrixWorld();
    c.world.sky.position.copy(c.camera.position);
    r.toneMapping = THREE.NoToneMapping;
    r.setRenderTarget(sceneRT);
    r.render(c.scene, c.camera);
    r.setRenderTarget(savedTarget);
    await s.next();
    pu.tScene.value = sceneRT.texture;
    pu.uRes.value.set(w, h);
    pu.uGrain.value = 0;
    pu.uSunVis.value = 0;
    pu.uFade.value = 1;
    r.setRenderTarget(outRT);
    r.render(c.postScene, c.postCam);
    r.setRenderTarget(savedTarget);
    pu.tScene.value = savedTex;
    pu.uRes.value.copy(savedRes);
    pu.uGrain.value = savedGrain;
    r.toneMapping = savedTm;
    drone.pose.visible = mounted > 0;
    const px = new Uint8Array(w * h * 4);
    await r.readRenderTargetPixelsAsync(outRT, 0, 0, w, h, px);
    await s.next();
    // Rows come back bottom up; flip into an image, a band at a time.
    const img = new ImageData(w, h);
    const row = w * 4;
    for (let y = 0; y < h; y++) {
      img.data.set(px.subarray((h - 1 - y) * row, (h - y) * row), y * row);
      if ((y & 63) === 63) await s.check();
    }
    await s.next();
    let blob: Blob | null = null;
    if (typeof OffscreenCanvas !== 'undefined') {
      const oc = new OffscreenCanvas(w, h);
      oc.getContext('2d')!.putImageData(img, 0, 0);
      await s.next();
      blob = await oc.convertToBlob({type: 'image/webp', quality: 0.82});
    } else {
      const cv = document.createElement('canvas');
      cv.width = w;
      cv.height = h;
      cv.getContext('2d')!.putImageData(img, 0, 0);
      await s.next();
      blob = await new Promise<Blob | null>((res) => cv.toBlob(res, 'image/webp', 0.82));
    }
    if (!blob) return null;
    // A data: URL, not a blob: URL: the site's CSP allows data: images only.
    return await new Promise<string | null>((res) => {
      const fr = new FileReader();
      fr.onload = () => res(typeof fr.result === 'string' ? fr.result : null);
      fr.onerror = () => res(null);
      fr.readAsDataURL(blob);
    });
  } finally {
    sceneRT.dispose();
    outRT.dispose();
  }
}

export function mountSim(container: HTMLElement, opts: SimOptions): {dispose(): void} {
  injectStyles();
  const t: SimTuning = tuningFor(opts.buildId);
  const reduced = opts.reducedMotion;
  const root = el('div', 'sim');
  root.setAttribute('role', 'application');
  root.setAttribute('aria-label', `FPV simulator, OpenDrone ${t.label}`);
  root.tabIndex = -1;
  container.append(root);

  const close = el('button', 'sim-btn sim-close', '×', root);
  close.type = 'button';
  close.setAttribute('aria-label', 'Exit simulator (Esc)');
  close.addEventListener('click', () => opts.onExit());

  if (!hasGpu()) {
    const still = el('div', 'sim-still', '', root);
    still.style.backgroundImage = `url(${stillUrl})`;
    el('p', '', 'The simulator needs hardware-accelerated WebGL, which this browser does not offer right now. Turn on graphics acceleration or try another browser.', still);
    root.append(close);
    return {
      dispose() {
        root.remove();
      },
    };
  }

  /* ------------------------------------------------------------- DOM */
  const osd = el('div', 'sim-osd', '', root);
  const tl = el('div', 'sim-osd__c sim-tl', '', osd);
  const battP = el('p', 'sim-batt', '', tl);
  const batt = new Slot(el('span', '', '', battP));
  el('span', 'sim-tag', 'SIM', battP);
  const thr = new Slot(el('p', '', '', tl));
  const tr = el('div', 'sim-osd__c sim-tr', '', osd);
  const flyTime = new Slot(el('p', '', '', tr));
  const lapNow = new Slot(el('p', 'sim-lap', '', tr));
  const lapBest = new Slot(el('p', 'sim-dim', '', tr));
  const tc = el('div', 'sim-osd__c sim-tc', '', osd);
  const gateP = el('p', '', '', tc);
  const arrow = el('span', 'sim-arrow', '↑', gateP);
  const gateTxt = new Slot(el('span', '', '', gateP));
  const bl = el('div', 'sim-osd__c sim-bl', '', osd);
  const speed = new Slot(el('p', '', '', bl));
  const alt = new Slot(el('p', '', '', bl));
  const br = el('div', 'sim-osd__c sim-br', '', osd);
  el('p', 'sim-dim', `OPENDRONE ${t.label}`, br);
  const bc = el('div', 'sim-osd__c sim-bc', '', osd);
  const modeTxt = new Slot(el('p', '', '', bc));
  const cross = el('div', 'sim-cross', '', osd);
  const warnEl = el('p', 'sim-warn', '', osd);
  const warn = new Slot(warnEl);

  const bar = el('div', 'sim-bar', '', root);
  const armBtn = el('button', 'sim-btn sim-btn--gold sim-arm', 'Arm', bar);
  armBtn.type = 'button';
  armBtn.style.pointerEvents = 'auto';
  const modeBtn = el('button', 'sim-btn', '', bar);
  modeBtn.type = 'button';
  modeBtn.style.pointerEvents = 'auto';
  const viewBtn = el('button', 'sim-btn', 'View', bar);
  viewBtn.type = 'button';
  viewBtn.style.pointerEvents = 'auto';

  const card = el('div', 'sim-card', '', root);
  const helpBtn = el('button', 'sim-btn sim-help', '?', root);
  helpBtn.type = 'button';
  helpBtn.setAttribute('aria-label', 'Show controls (H)');
  helpBtn.hidden = true;
  helpBtn.addEventListener('click', () => {
    actions.help();
    root.focus({preventScroll: true});
  });
  const paused = el('div', 'sim-paused', 'Paused', root);
  paused.hidden = true;
  root.append(close);

  /* ---------------------------------------------------------- state */
  let phase: Phase = 'loading';
  let view: View = 'fpv';
  let mode: Mode = 'ANGLE';
  let drone: Drone | null = null;
  let quad: Quad | null = null;
  let acc = 0;
  let simTime = 0;
  let flightTime = 0;
  let phaseT = 0;
  let spinAngle = Math.PI / 3;
  let spinRate = 0;
  let nextGate = 0;
  let lapStart = -1;
  let lastLap = -1;
  const bestKey = `opendrone-sim-best:${opts.buildId}`;
  let best = Number(safeGet(bestKey)) || -1;
  let crashMsg = '';
  let warnMsg = '';
  let helpShown = true;
  let helpTimer = 0;
  let helpPinned = false;
  let debugSticks: Partial<Sticks> | null = null;
  let firstArm = true;
  const sticks: Sticks = {roll: 0, pitch: 0, yaw: 0, throttle: 0};

  const tMount = performance.now();
  clearTimeout(releaseTimer);
  mounted++;
  const shareOpts: PreloadOptions = {renderer: opts.renderer, assets: opts.assets};
  warmRestore?.();
  const k = getCore(opts.renderer);
  ensureEnv(k);
  void preloadSim(opts.buildId, shareOpts);
  const {renderer, scene, camera, world, rt, post} = k;
  const pu = post.uniforms;
  pu.uGrain.value = reduced ? 0 : 0.016;
  pu.uFade.value = 1;
  // Borrow the canvas and the renderer's state; all of it goes back on dispose.
  const canvas = renderer.domElement;
  const saved = {
    parent: canvas.parentNode,
    next: canvas.nextSibling,
    css: canvas.style.cssText,
    ratio: renderer.getPixelRatio(),
    size: renderer.getSize(new THREE.Vector2()),
    autoClear: renderer.autoClear,
    autoReset: renderer.info.autoReset,
    toneMapping: renderer.toneMapping,
    target: renderer.getRenderTarget(),
    clear: renderer.getClearColor(new THREE.Color()),
    alpha: renderer.getClearAlpha(),
  };
  canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block';
  renderer.setPixelRatio(1);
  renderer.autoClear = true;
  renderer.info.autoReset = false;
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.setClearColor(0x0b0a09, 1);
  root.prepend(canvas);

  const quadPrev = new THREE.Vector3();
  const vA = new THREE.Vector3();
  const vB = new THREE.Vector3();
  const vC = new THREE.Vector3();
  const qA = new THREE.Quaternion();
  const qB = new THREE.Quaternion();
  const qUptilt = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), t.uptiltDeg * DEG);
  const idlePos = new THREE.Vector3();
  const idleQ = new THREE.Quaternion();
  const chasePos = new THREE.Vector3();
  const chaseLook = new THREE.Vector3();
  const mLook = new THREE.Matrix4();
  const sunP = new THREE.Vector3();

  const actions = {
    arm: () => toggleArm(),
    mode: () => cycleMode(),
    view: () => {
      view = view === 'fpv' ? 'chase' : 'fpv';
      dirty = true;
    },
    reset: () => {
      if (quad && phase !== 'loading') resetQuad(false);
    },
    exit: () => opts.onExit(),
    help: () => {
      helpShown = !helpShown;
      helpPinned = helpShown;
      helpTimer = 0;
      renderCard();
    },
  };
  const input = new Input(root, actions);
  // Pads already connected before mount only announce themselves on a button press.
  for (const p of navigator.getGamepads?.() ?? []) if (p) window.dispatchEvent(Object.assign(new Event('gamepadconnected'), {gamepad: p}));

  armBtn.addEventListener('click', () => {
    actions.arm();
    root.focus({preventScroll: true});
  });
  modeBtn.addEventListener('click', () => {
    actions.mode();
    root.focus({preventScroll: true});
  });
  viewBtn.addEventListener('click', () => {
    actions.view();
    root.focus({preventScroll: true});
  });

  function safeGet(key: string) {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  }
  function safeSet(key: string, v: string) {
    try {
      localStorage.setItem(key, v);
    } catch {
      // Not kept.
    }
  }

  function cycleMode() {
    mode = MODES[(MODES.indexOf(mode) + 1) % MODES.length];
    modeBtn.textContent = mode;
    dirty = true;
    renderCard();
  }
  modeBtn.textContent = mode;

  function toggleArm() {
    if (!quad || phase === 'loading' || phase === 'crash') return;
    if (quad.armed) {
      quad.armed = false;
      armBtn.textContent = 'Arm';
      return;
    }
    // A radio throttle must be low to arm, as in Betaflight.
    if (!input.state.assist && input.state.throttle > 0.08) {
      warnMsg = 'THROTTLE LOW TO ARM';
      return;
    }
    quad.armed = true;
    armBtn.textContent = 'Disarm';
    if (phase === 'idle') {
      phase = 'arming';
      phaseT = 0;
      if (firstArm && helpShown) helpTimer = 0;
    }
    dirty = true;
  }

  function resetQuad(crashed: boolean) {
    if (!quad) return;
    quad.reset(START.x, START.z, START.yaw);
    acc = 0;
    nextGate = 0;
    lapStart = -1;
    world.setNext(0);
    if (crashed) quad.armed = true;
    dirty = true;
  }

  /* ----------------------------------------------------- controls card */
  function renderCard() {
    card.replaceChildren();
    helpBtn.hidden = helpShown;
    if (!helpShown) {
      card.dataset.hidden = '';
      return;
    }
    delete card.dataset.hidden;
    const src = input.state.source;
    el('h3', '', 'Controls', card);
    const dl = el('dl', 'sim-kb', '', card);
    const row = (a: string, b: string) => {
      el('dt', '', a, dl);
      el('dd', '', b, dl);
    };
    if (src === 'gamepad' && input.pad) {
      const m = input.padMap;
      const radio = isRadio(input.pad);
      row('Throttle', m?.assist ? 'Centre is hover (assist on)' : 'Real: stick travel is 0 to 100 %. Low to arm.');
      row(radio ? 'Any switch' : 'A', 'Arm / disarm');
      if (!radio) row('B / X / Y', 'Mode, reset, view');
      const cal = el('button', 'sim-btn', 'Set up controller', card);
      cal.type = 'button';
      cal.addEventListener('click', () => openPad());
    } else {
      row('Space', 'Arm / disarm');
      row('W / S', mode === 'ANGLE' ? 'Climb / descend (centre holds height)' : 'Throttle (centre is hover thrust)');
      row('A / D', 'Yaw');
      row('Arrows', 'Pitch and roll (Shift: full stick)');
      row('M / V / R', 'Mode, view, reset');
      row('Esc', 'Exit');
    }
    const touch = el('dl', '', '', card);
    touch.style.display = matchMedia('(pointer: coarse)').matches && src !== 'gamepad' ? '' : 'none';
    el('dt', '', 'Left stick', touch);
    el('dd', '', 'Throttle (stays put, centre line holds height) and yaw', touch);
    el('dt', '', 'Right stick', touch);
    el('dd', '', 'Pitch and roll', touch);
    el('p', '', `ANGLE levels itself; ACRO is rate mode (Betaflight rates). A USB radio in joystick mode works too. Flight values are simulated.`, card);
  }

  /* -------------------------------------------------- gamepad setup panel */
  const padPanel = el('div', 'sim-pad', '', root);
  padPanel.hidden = true;
  let padFills: HTMLElement[] = [];
  let padPrompt: Slot | null = null;
  function openPad() {
    const pad = input.pad;
    if (!pad) return;
    padPanel.hidden = false;
    padPanel.replaceChildren();
    const box = el('div', 'sim-pad__box', '', padPanel);
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-label', 'Controller setup');
    el('h3', '', 'Controller setup', box);
    el('p', 'sim-pad__id', pad.id, box);
    padPrompt = new Slot(el('p', 'sim-pad__prompt', 'Move the sticks: the bars follow.', box));
    const axes = el('div', 'sim-pad__axes', '', box);
    const map = input.padMap ?? defaultPadMap(pad);
    padFills = [];
    (['throttle', 'yaw', 'pitch', 'roll'] as const).forEach((key) => {
      el('span', '', key, axes);
      const track = el('div', 'sim-pad__track', '', axes);
      padFills.push(el('div', 'sim-pad__fill', '', track));
      const lab = el('label', '', '', axes);
      const cb = el('input', '', '', lab);
      cb.type = 'checkbox';
      cb.checked = map[key].invert;
      cb.addEventListener('change', () => {
        const m = input.padMap ?? defaultPadMap(pad);
        input.setPadMap({...m, [key]: {...m[key], invert: cb.checked} as AxisMap});
      });
      lab.append('invert');
    });
    const rowA = el('div', 'sim-pad__row', '', box);
    const modeSel = el('select', '', '', rowA);
    for (const v of [2, 1]) {
      const o = el('option', '', `Mode ${v}`, modeSel);
      o.value = String(v);
    }
    modeSel.value = String(map.mode);
    modeSel.addEventListener('change', () => {
      const m = input.padMap ?? defaultPadMap(pad);
      const preset = defaultPadMap(pad, Number(modeSel.value) as 1 | 2);
      input.setPadMap({...preset, assist: m.assist});
      openPad();
    });
    const springL = el('label', '', '', rowA);
    const spring = el('input', '', '', springL);
    spring.type = 'checkbox';
    spring.checked = map.assist;
    springL.append('Throttle assist (centre is hover)');
    spring.addEventListener('change', () => {
      const m = input.padMap ?? defaultPadMap(pad);
      input.setPadMap({...m, assist: spring.checked});
    });
    const rowB = el('div', 'sim-pad__row', '', box);
    const cal = el('button', 'sim-btn sim-btn--gold', 'Calibrate sticks', rowB);
    cal.type = 'button';
    cal.addEventListener('click', () => input.startCalibration());
    const done = el('button', 'sim-btn', 'Done', rowB);
    done.type = 'button';
    done.addEventListener('click', () => {
      input.calibration = null;
      padPanel.hidden = true;
      renderCard();
      root.focus({preventScroll: true});
    });
  }
  function updatePad() {
    if (padPanel.hidden || !input.pad) return;
    const pad = input.pad;
    const m: PadMap | null = input.padMap;
    if (m)
      (['throttle', 'yaw', 'pitch', 'roll'] as const).forEach((key, i) => {
        const v = (pad.axes[m[key].axis] ?? 0) * (m[key].invert ? -1 : 1);
        padFills[i].style.left = `${(50 + v * 49).toFixed(1)}%`;
      });
    if (input.calibration) padPrompt?.set(`${input.calibration.step + 1}/${CAL_STEPS.length}: ${input.calibration.prompt}`);
    else padPrompt?.set('Move the sticks: the bars follow. Calibrate if one is wrong.');
  }

  /* ----------------------------------------------------- touch sticks */
  const touchL = el('div', 'sim-touch sim-touch--l', '', root);
  const touchR = el('div', 'sim-touch sim-touch--r', '', root);
  const stickL = el('div', 'sim-stick sim-stick--thr', '', touchL);
  el('p', 'sim-rotate', 'Turn the phone sideways for more room', root);
  el('i', '', '', stickL);
  const stickR = el('div', 'sim-stick', '', touchR);
  el('i', '', '', stickR);
  const R_STICK = 56;
  /* Left: a fixed gimbal. Throttle (up/down) stays where the thumb leaves it,
   * like a radio's; yaw springs back. Right: floats under the thumb and
   * springs back on both axes. Square gate on the left, round on the right. */
  let touches = 0;
  const restAll: Array<() => void> = [];
  const bindStick = (zone: HTMLElement, stick: HTMLElement, left: boolean) => {
    let id = -1;
    let ox = 0;
    let oy = 0;
    let keepY = 0;
    const knob = stick.firstElementChild as HTMLElement;
    const place = (x: number, y: number) => {
      stick.style.left = `${x}px`;
      stick.style.top = `${y}px`;
    };
    const home = () => {
      const r = zone.getBoundingClientRect();
      return [left ? r.width * 0.3 : r.width * 0.7, r.height * 0.58];
    };
    const show = (dx: number, dy: number) => {
      knob.style.transform = `translate(${dx}px,${dy}px)`;
    };
    const rest = () => {
      const [x, y] = home();
      ox = x;
      oy = y;
      place(x, y);
      show(0, left ? -keepY * R_STICK : 0);
    };
    restAll.push(rest);
    rest();
    const move = (e: PointerEvent) => {
      const r = zone.getBoundingClientRect();
      let dx = e.clientX - r.left - ox;
      let dy = e.clientY - r.top - oy;
      if (left) {
        dx = Math.max(-R_STICK, Math.min(R_STICK, dx));
        dy = Math.max(-R_STICK, Math.min(R_STICK, dy));
        input.touch.lx = dx / R_STICK;
        input.touch.ly = keepY = -dy / R_STICK;
      } else {
        const d = Math.hypot(dx, dy);
        if (d > R_STICK) {
          dx *= R_STICK / d;
          dy *= R_STICK / d;
        }
        input.touch.rx = dx / R_STICK;
        input.touch.ry = -dy / R_STICK;
      }
      show(dx, dy);
    };
    zone.addEventListener('pointerdown', (e) => {
      if (id >= 0) return;
      id = e.pointerId;
      zone.setPointerCapture(id);
      touches++;
      input.touch.active = true;
      if (left) {
        const [x, y] = home();
        ox = x;
        oy = y;
        move(e);
      } else {
        const r = zone.getBoundingClientRect();
        ox = e.clientX - r.left;
        oy = e.clientY - r.top;
        place(ox, oy);
      }
    });
    zone.addEventListener('pointermove', (e) => {
      if (e.pointerId === id) move(e);
    });
    const up = (e: PointerEvent) => {
      if (e.pointerId !== id) return;
      id = -1;
      touches = Math.max(0, touches - 1);
      if (left) input.touch.lx = 0;
      else input.touch.rx = input.touch.ry = 0;
      input.touch.active = touches > 0 || keepY !== 0;
      rest();
    };
    zone.addEventListener('pointerup', up);
    zone.addEventListener('pointercancel', up);
  };
  bindStick(touchL, stickL, true);
  bindStick(touchR, stickR, false);

  /* ---------------------------------------------------- sizing, quality */
  const baseRatio = Math.min(window.devicePixelRatio || 1, 1.5);
  const LEVELS = [1, 0.85, 0.72, 0.6, 0.5];
  let level = 0;
  let W = 1;
  let Hh = 1;
  let dirty = true;
  let fpvFov = 90;
  const resize = () => {
    for (const r of restAll) r();
    W = Math.max(1, root.clientWidth);
    Hh = Math.max(1, root.clientHeight);
    const r = baseRatio * LEVELS[level];
    const w = Math.round(W * r);
    const h = Math.round(Hh * r);
    renderer.setSize(w, h, false);
    rt.setSize(w, h);
    pu.uRes.value.set(w, h);
    camera.aspect = W / Hh;
    // Horizontal field of view held; a tall phone caps the vertical one.
    const vfov = 2 * Math.atan(Math.tan((t.hfovDeg * DEG) / 2) / camera.aspect) / DEG;
    fpvFov = Math.min(reduced ? 88 : 100, vfov);
    camera.fov = fpvFov;
    camera.updateProjectionMatrix();
    dirty = true;
  };
  const ro = new ResizeObserver(resize);
  ro.observe(root);

  // Adaptive resolution: frames that run long against the display's own
  // period step the resolution down; a long calm spell steps it back up once.
  let period = 1000 / 60;
  let slow = 0;
  let calm = 0;
  let raisedAt = -1;
  let noRaise = false;
  const FRAMES = new Float32Array(600);
  let frameN = 0;
  const adapt = (dtMs: number, now: number) => {
    FRAMES[frameN++ % FRAMES.length] = dtMs;
    if (dtMs < period) period = period * 0.9 + dtMs * 0.1;
    else period += (dtMs - period) * 0.002;
    if (dtMs > period * 1.4 && dtMs < 250) {
      slow++;
      calm = 0;
    } else {
      slow = Math.max(0, slow - 0.25);
      calm += dtMs;
    }
    if (slow > 18 && level < LEVELS.length - 1) {
      level++;
      slow = 0;
      if (raisedAt > 0 && now - raisedAt < 4000) noRaise = true;
      resize();
    } else if (!noRaise && calm > 8000 && level > 0) {
      level--;
      calm = 0;
      raisedAt = now;
      resize();
    }
  };

  /* -------------------------------------------------------- the loop */
  let raf = 0;
  let last = -1;
  let running = false;
  let osdT = 0;
  const loop = (now: number) => {
    raf = requestAnimationFrame(loop);
    if (last < 0) last = now;
    const dtMs = now - last;
    last = now;
    const dt = Math.min(0.1, dtMs / 1000);
    adapt(dtMs, now);
    input.update(dt, now / 1000);
    updatePad();
    if (!drone || !quad) return;
    step(dt);
    place(dt);
    if (dirty || phase !== 'idle' || spinRate > 0.01 || pu.uFade.value < 1) {
      draw(now);
      dirty = false;
    }
    osdT += dt;
    if (osdT > 0.06) {
      osdT = 0;
      updateOsd();
    }
  };

  let climbI = 0;
  const thrustToThrottle = (r: number) => {
    const m = Math.pow(Math.min(1, Math.max(0, r / t.thrustToWeight)), 1 / t.thrustCurve);
    return Math.min(1, Math.max(0, (m - t.idle) / (1 - t.idle)));
  };
  /* An assisted throttle (keyboard, touch; a gamepad only if opted in). In ANGLE it sets the climb
   * rate (centre holds height, tilt compensated): the beginner assist. In
   * HORIZON and ACRO it is raw thrust: centre is hover thrust, up is more to
   * full, down is less to zero, as on a real quad. */
  const springToThrottle = (v: number, upY: number, vy: number, inflow: number, dt: number) => {
    if (mode === 'ANGLE') {
      const want = v >= 0 ? v * 7 : v * 5;
      const err = want - vy;
      // Integral: drag and wash pull down in fast flight; this trims it out.
      if (quad && !quad.onGround) climbI = Math.min(6, Math.max(-6, climbI + err * 6 * dt));
      else climbI = 0;
      const r = (1 + (5 * err + climbI) / 9.81) / Math.max(0.55, upY) / Math.max(0.4, inflow);
      return thrustToThrottle(r);
    }
    return thrustToThrottle(v >= 0 ? 1 + v * (t.thrustToWeight - 1) : 1 + v);
  };

  function step(dt: number) {
    if (!quad || !drone) return;
    phaseT += dt;
    const s = input.state;
    sticks.roll = s.roll;
    sticks.pitch = s.pitch;
    sticks.yaw = s.yaw;
    vA.set(0, 1, 0).applyQuaternion(quad.q);
    const inflow = 1 - Math.max(0, quad.vel.dot(vA)) / t.propPitchSpeed;
    sticks.throttle = s.assist ? springToThrottle(s.throttle, vA.y, quad.vel.y, inflow, dt) : s.throttle;
    if (debugSticks) Object.assign(sticks, debugSticks);
    // The card steps aside to a "?" after 6 s of flying or the first gate,
    // unless the pilot brought it back on purpose.
    if (phase === 'fly' && quad.armed && helpShown && !helpPinned) {
      helpTimer += dt;
      if (helpTimer > 6 || nextGate > 0 || lapStart >= 0) {
        helpShown = false;
        renderCard();
      }
    }
    if (phase === 'arming') {
      // Spool up, hop to knee height and turn to face the field (the pilot's
      // first move), while the camera swings into the FPV mount. Scripted, so
      // every visitor starts the same way; physics takes over at the end.
      const end = reduced ? 0.5 : 1.6;
      const lift = reduced ? 0 : ease((phaseT - 0.35) / 0.5) * (1 - ease((phaseT - 1.1) / 0.5)) * 0.35;
      const turn = reduced ? (phaseT > 0.25 ? 1 : 0) : ease((phaseT - 0.45) / 0.9);
      quad.pos.y = quad.groundClear + lift;
      quad.q.setFromAxisAngle(UP, IDLE_YAW + (START.yaw - IDLE_YAW) * turn);
      quad.vel.set(0, 0, 0);
      quad.w.set(0, 0, 0);
      quad.motor += (motorCommand(t, lift > 0.01 ? hoverThrottle(t) : 0) - quad.motor) * Math.min(1, dt * 20);
      if (phaseT > end) {
        quad.q.setFromAxisAngle(UP, START.yaw);
        phase = 'fly';
        firstArm = false;
      }
      return;
    }
    if (phase === 'crash') {
      pu.uFade.value = Math.max(0, 1 - phaseT / 0.28);
      if (phaseT > 0.45) {
        resetQuad(true);
        phase = 'fly';
        phaseT = 0;
        crashMsg = '';
      }
      return;
    }
    if (phase === 'fly' && pu.uFade.value < 1) pu.uFade.value = Math.min(1, pu.uFade.value + dt / 0.35);

    if (phase === 'idle' && !quad.armed) return;
    acc += dt;
    while (acc >= H) {
      acc -= H;
      simTime += H;
      quadPrev.copy(quad.pos);
      const hit = quad.step(sticks, phase === 'fly' ? mode : 'ANGLE', world.boxes);
      if (hit === 'crash' || quad.turtle > 0.6) {
        crash('CRASH');
        return;
      }
      if (quad.armed && phase === 'fly') {
        const g = GATES[nextGate];
        const p = quad.pos;
        if (throughGate(g, quadPrev.x, quadPrev.y, quadPrev.z, p.x, p.y, p.z)) passGate();
      }
    }
    if (quad.armed && phase === 'fly' && !quad.onGround) flightTime += dt;
    if (Math.hypot(quad.pos.x, quad.pos.z) > FIELD_RADIUS) crash('OUT OF FIELD');
    dirty = true;
  }

  function passGate() {
    if (nextGate === 0) {
      if (lapStart >= 0) {
        lastLap = simTime - lapStart;
        if (best < 0 || lastLap < best) {
          best = lastLap;
          safeSet(bestKey, best.toFixed(3));
        }
      }
      lapStart = simTime;
    }
    nextGate = (nextGate + 1) % GATES.length;
    world.setNext(nextGate);
  }

  function crash(msg: string) {
    phase = 'crash';
    phaseT = 0;
    crashMsg = msg;
    acc = 0;
  }

  const setFov = (f: number) => {
    if (camera.fov !== f) {
      camera.fov = f;
      camera.updateProjectionMatrix();
    }
  };
  const ease = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
  function place(dt: number) {
    if (!quad || !drone) return;
    // Rotors: idle when armed, more with thrust; coast down when disarmed.
    const target = quad.armed ? 9 + 34 * quad.motor : 0;
    spinRate += (target - spinRate) * (1 - Math.exp(-dt * (quad.armed ? 6 : 1.6)));
    if (!quad.armed && spinRate < 0.05) spinRate = 0;
    spinAngle = (spinAngle + spinRate * Math.PI * 2 * dt) % (Math.PI * 2000);
    const blur = ease((spinRate - 11) / 12);

    // FPV pose: on the body, camera tilted up.
    const fpvQ = qA.copy(quad.q).multiply(qUptilt);
    const fpvP = vA.copy(drone.eye).applyQuaternion(quad.q).add(quad.pos);
    const showModel = phase === 'idle' || phase === 'arming' || view === 'chase';
    drone.pose.visible = showModel;
    k.shadow.visible = showModel;
    if (showModel) {
      drone.pose.position.copy(quad.pos);
      drone.pose.quaternion.copy(quad.q);
      drone.spin(spinAngle, blur);
      const hgt = Math.max(0, quad.pos.y - quad.groundClear);
      const sz = t.radius * 4.2 * (1 + hgt * 0.6);
      k.shadow.scale.set(sz, 1, sz);
      k.shadow.position.set(quad.pos.x, 0.004, quad.pos.z);
      (k.shadow.material as THREE.MeshBasicMaterial).opacity = Math.max(0, 1 - hgt / 3);
    }

    if (phase === 'idle' || phase === 'arming') {
      // The arm view (see idleView); arming swings the camera up over the
      // quad and down into its FPV mount.
      idleView(vC.set(START.x, quad.groundClear, START.z), drone.box, camera.aspect, idlePos, idleQ);
      const d = idlePos.distanceTo(vC);
      const swoopStart = reduced ? 0.25 : 0.5;
      const kk = phase === 'arming' ? (reduced ? (phaseT > swoopStart ? 1 : 0) : ease((phaseT - swoopStart) / 1.05)) : 0;
      // Quadratic Bezier through a point above and behind the quad.
      vB.set(quad.pos.x, quad.pos.y + d * 0.6, quad.pos.z + d * 0.25);
      const a0 = (1 - kk) * (1 - kk);
      const a1 = 2 * kk * (1 - kk);
      const a2 = kk * kk;
      camera.position.set(
        idlePos.x * a0 + vB.x * a1 + fpvP.x * a2,
        idlePos.y * a0 + vB.y * a1 + fpvP.y * a2,
        idlePos.z * a0 + vB.z * a1 + fpvP.z * a2,
      );
      camera.quaternion.slerpQuaternions(idleQ, fpvQ, kk);
      const fov = IDLE_FOV + (fpvFov - IDLE_FOV) * kk;
      if (camera.fov !== fov) {
        camera.fov = fov;
        camera.updateProjectionMatrix();
      }
      if (kk >= 1) drone.pose.visible = false;
    } else if (view === 'chase') {
      setFov(fpvFov);
      // Behind and above along the heading, smoothed; calmer when asked.
      const yaw = quad.yaw();
      const fx = -Math.sin(yaw);
      const fz = -Math.cos(yaw);
      vB.set(quad.pos.x - fx * 1.0, quad.pos.y + 0.32, quad.pos.z - fz * 1.0);
      const a = 1 - Math.exp(-dt * (reduced ? 3 : 6));
      chasePos.lerp(vB, a);
      if (chasePos.distanceToSquared(vB) > 100) chasePos.copy(vB);
      chasePos.y = Math.max(chasePos.y, 0.15);
      chaseLook.set(quad.pos.x + fx * 1.5, quad.pos.y + 0.1, quad.pos.z + fz * 1.5);
      mLook.lookAt(chasePos, chaseLook, UP);
      camera.position.copy(chasePos);
      camera.quaternion.setFromRotationMatrix(mLook);
    } else {
      setFov(fpvFov);
      camera.position.copy(fpvP);
      camera.quaternion.copy(fpvQ);
      // A faint motor buzz in the image at high throttle (not in reduced motion).
      if (!reduced && quad.armed && quad.motor > 0.35) {
        const a = (quad.motor - 0.35) * 0.0016;
        qB.setFromAxisAngle(vB.set(Math.sin(simTime * 431), Math.cos(simTime * 377), 0).normalize(), a);
        camera.quaternion.multiply(qB);
      }
    }
    if (view === 'fpv') chasePos.copy(camera.position);
    world.sky.position.copy(camera.position);
    camera.updateMatrixWorld();
    sunP.copy(world.sun).multiplyScalar(800).add(camera.position).project(camera);
    pu.uSunUv.value.set(sunP.x * 0.5 + 0.5, sunP.y * 0.5 + 0.5);
    pu.uSunVis.value = sunP.z < 1 ? 1 - THREE.MathUtils.smoothstep(Math.hypot(sunP.x, sunP.y), 0.9, 1.6) : 0;
  }

  function draw(now: number) {
    pu.uTime.value = reduced ? 0 : (now / 1000) % 100;
    renderer.info.reset();
    renderer.setRenderTarget(rt);
    renderer.render(scene, camera);
    renderer.setRenderTarget(null);
    renderer.render(k.postScene, k.postCam);
  }

  function updateOsd() {
    if (!quad) return;
    const used = Math.min(1, flightTime / 300);
    const v = t.cells * (FULL_CELL_V - 0.65 * used) - t.cells * 0.32 * quad.motor * (quad.armed ? 1 : 0);
    batt.set(`${v.toFixed(1)}V`);
    const assist = input.state.assist && mode === 'ANGLE';
    thr.set(`THR ${Math.round((quad.armed ? sticks.throttle : 0) * 100)}${assist ? ' ASSIST' : ''}`);
    flyTime.set(`FLY ${fmtTime(flightTime)}`);
    lapNow.set(lapStart >= 0 ? `LAP ${fmtLap(simTime - lapStart)}` : lastLap >= 0 ? `LAST ${fmtLap(lastLap)}` : 'LAP --.--');
    lapBest.set(best > 0 ? `BEST ${fmtLap(best)}` : '');
    const g = GATES[nextGate];
    gateTxt.set(` GATE ${nextGate + 1}/${GATES.length}`);
    // Arrow: where the next gate is relative to the heading.
    const yaw = quad.yaw();
    const dx = g.c[0] - quad.pos.x;
    const dz = g.c[2] - quad.pos.z;
    const bearing = Math.atan2(-dx, -dz) - yaw;
    arrow.style.transform = `rotate(${(-bearing / DEG).toFixed(0)}deg)`;
    speed.set(`${Math.round(quad.vel.length() * 3.6)} KM/H`);
    alt.set(`ALT ${Math.max(0, quad.pos.y - quad.groundClear).toFixed(1)} M`);
    modeTxt.set(mode);
    let w = '';
    if (phase === 'loading') w = 'LOADING';
    else if (phase === 'crash') w = crashMsg;
    else if (!quad.armed && phase === 'idle') w = warnMsg || 'DISARMED';
    else if (!quad.armed) w = 'DISARMED';
    else if (Math.hypot(quad.pos.x, quad.pos.z) > FIELD_RADIUS - 30) w = 'TURN BACK';
    else if (phase === 'arming') w = 'ARMED';
    warn.set(w);
    if (w === 'DISARMED' || w === 'TURN BACK') warnEl.dataset.blink = '';
    else delete warnEl.dataset.blink;
    if (warnMsg && quad.armed) warnMsg = '';
    armBtn.hidden = phase === 'crash';
    root.dataset.phase = phase;
    cross.hidden = phase === 'idle' || phase === 'arming' || view === 'chase';
    bar.style.opacity = phase === 'fly' && quad.armed && !helpShown ? '0.35' : '1';
    if (input.state.source !== cardSource) {
      cardSource = input.state.source;
      renderCard();
    }
  }
  let cardSource = input.state.source;

  /* ------------------------------------------------- visibility, focus */
  const start = () => {
    if (running) return;
    running = true;
    last = -1;
    paused.hidden = true;
    dirty = true;
    raf = requestAnimationFrame(loop);
  };
  const stop = (show: boolean) => {
    if (!running) return;
    running = false;
    cancelAnimationFrame(raf);
    input.clear();
    paused.hidden = !show;
  };
  const onVis = () => (document.hidden ? stop(false) : start());
  const onBlur = () => stop(true);
  const onFocus = () => start();
  document.addEventListener('visibilitychange', onVis);
  window.addEventListener('blur', onBlur);
  window.addEventListener('focus', onFocus);

  renderCard();
  updateOsd();
  resize();
  start();
  root.focus({preventScroll: true});

  let disposed = false;
  let mountMs = -1;
  void preloadSim(opts.buildId, shareOpts)
    .then(() => entryFor(k, opts.buildId, opts.assets).drone)
    .then((d) => {
      if (disposed) return;
      mountMs = performance.now() - tMount;
      drone = d;
      if (d.pose.parent !== scene) scene.add(d.pose);
      quad = new Quad(t, d.groundClear);
      quad.setStep(H);
      quad.reset(START.x, START.z, IDLE_YAW);
      phase = 'idle';
      dirty = true;
      updateOsd();
    })
    .catch(() => {
      if (!disposed) warn.set('COULD NOT LOAD THE MODEL');
    });

  if (import.meta.env.DEV) {
    const dbg: SimDebug = {
      set: (s) => (debugSticks = s),
      state: () => ({
        phase,
        mode,
        view,
        armed: quad?.armed,
        pos: quad?.pos.toArray().map((x) => +x.toFixed(2)),
        speedKmh: quad ? +(quad.vel.length() * 3.6).toFixed(1) : 0,
        motor: quad?.motor,
        nextGate,
        level,
        ratio: baseRatio * LEVELS[level],
        size: [renderer.domElement.width, renderer.domElement.height],
        calls: renderer.info.render.calls,
        tris: renderer.info.render.triangles,
        hover: hoverThrottle(t),
        spinners: drone?.spinners,
        mountMs,
        lastSlice,
        mem: {...renderer.info.memory, programs: renderer.info.programs?.length ?? 0},
        heapMB: Math.round(((performance as unknown as {memory?: {usedJSHeapSize: number}}).memory?.usedJSHeapSize ?? 0) / 1048576),
        touch: {...input.touch},
        thr: sticks.throttle,
        source: input.state.source,
        cam: [camera.fov, ...camera.position.toArray()].map((x) => +x.toFixed(3)),
        droneR: drone?.radius,
        sharedRenderer: !k.ownRenderer,
        sharedAssets: !!drone && drone.source === opts.assets,
      }),
      frames: () => Array.from(FRAMES.slice(0, Math.min(frameN, FRAMES.length))),
      resetFrames: () => {
        frameN = 0;
      },
    };
    (window as unknown as {__sim?: SimDebug}).__sim = dbg;
  }

  return {
    dispose() {
      if (disposed) return;
      disposed = true;
      stop(false);
      ro.disconnect();
      input.dispose();
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('focus', onFocus);
      if (drone) drone.pose.visible = false;
      renderer.setRenderTarget(saved.target);
      renderer.setPixelRatio(saved.ratio);
      renderer.setSize(saved.size.x, saved.size.y, false);
      renderer.autoClear = saved.autoClear;
      renderer.info.autoReset = saved.autoReset;
      renderer.toneMapping = saved.toneMapping;
      renderer.setClearColor(saved.clear, saved.alpha);
      canvas.style.cssText = saved.css;
      if (saved.parent) saved.parent.insertBefore(canvas, saved.next && saved.next.parentNode === saved.parent ? saved.next : null);
      else canvas.remove();
      root.remove();
      mounted--;
      clearTimeout(releaseTimer);
      releaseTimer = setTimeout(releaseSim, RELEASE_AFTER_MS);
      if (import.meta.env.DEV) delete (window as unknown as {__sim?: SimDebug}).__sim;
    },
  };
}
