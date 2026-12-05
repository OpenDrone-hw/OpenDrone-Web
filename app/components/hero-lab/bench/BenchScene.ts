import * as THREE from 'three';
import {loadAssembly, moveEase, type Assembly, type Unit} from '~/components/hero/assets';
import {dressStudio} from '~/components/hero/studio';
import {knollToAspect, type KnollItem, type KnollLayout} from './knoll';
import {BUILD_ORDER, roleOfKind, type MatRole} from './bench-data';

/*
 * The workbench scene: one drone's real parts laid out on a dark mat,
 * knolling style, seen from straight above through a long lens. Parts lift
 * when pointed at, dim when left out of the kit, and fly home into the
 * assembled drone (frame first, then the stack, motors and props) while the
 * camera swings to the brand cover's high front corner.
 *
 * Everything is imperative three.js. Nothing renders while nothing moves:
 * the loop runs only while a tween is live and stops itself.
 */

export type BenchEvents = {
  onReady: (roles: MatRole[]) => void;
  onHover: (role: MatRole | null, at: {x: number; y: number} | null, unitLabel: string | null) => void;
  onSelect: (role: MatRole) => void;
  onBuilt: (built: boolean) => void;
  onFailed: (why: unknown) => void;
};

export type BenchScene = {
  setSelected(roles: ReadonlySet<MatRole>): void;
  setHover(role: MatRole | null): void;
  focus(role: MatRole | null): void;
  build(on: boolean): void;
  /** Screen room the overlays take: the right panel and the header. */
  setInsets(insets: {right: number; top: number; bottom: number}): void;
  dispose(): void;
};

const MAX_DPR = 2;
const Z = new THREE.Vector3(0, 0, 1);

/** Kinds that keep their own up direction (boards stay component side up). */
const KEEP_UP = new Set(['esc', 'fc', 'rx', 'bottom', 'middle', 'top', 'cross', 'motor', 'prop', 'pad', 'insert', 'nut', 'grommet', 'propnut']);
/** Kinds that keep their own heading on the mat (nose of every plate up the mat). */
const KEEP_HEADING = new Set(['esc', 'fc', 'rx', 'bottom', 'middle', 'top', 'cross', 'motor', 'pad']);

/** The mat's rows, far to near: props; the frame's carbon; the electronics and
 *  motors; printed parts and the video system; hardware. */
const ROW_OF: Record<string, number> = {
  prop: 0, rxant: 0,
  arm: 1, bottom: 1, middle: 1, top: 1, cross: 1, side: 1,
  esc: 2, fc: 2, rx: 2, motor: 2, propnut: 2,
  pad: 3, bumper: 3, boot: 3, mount: 3, cammount: 3, tagmount: 3, xtmount: 3,
  camera: 3, air: 3, antenna: 3,
};
const KIND_ORDER = [
  'prop',
  'arm', 'bottom', 'middle', 'top', 'cross', 'side',
  'esc', 'fc', 'rx', 'motor', 'propnut',
  'pad', 'bumper', 'boot', 'mount', 'cammount', 'tagmount', 'xtmount',
  'camera', 'air', 'antenna',
  'standoff', 'screw', 'washer', 'nut', 'insert', 'grommet', 'rxant',
];
/** Long parts that lie across the mat instead of up it. */
const LIE_ACROSS = new Set(['rxant']);

type Part = {
  u: Unit;
  role: MatRole;
  kind: string;
  /** Assembled pose (asm space). */
  pA: THREE.Vector3;
  qA: THREE.Quaternion;
  /** Laid-out pose. */
  pK: THREE.Vector3;
  qK: THREE.Quaternion;
  /** Footprint centre and size on the mat. */
  fx: number;
  fy: number;
  fw: number;
  fh: number;
  /** Build timeline: start and length, seconds. */
  t0: number;
  dur: number;
  /** Arc height of the flight home. */
  arc: number;
};

type Cam = {tx: number; ty: number; tz: number; yaw: number; pitch: number; dist: number; sx: number; sy: number};

const easeInOut = (x: number) => (x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2);
const easeOut = (x: number) => 1 - (1 - x) ** 3;
const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);

/** Eigenvectors of a symmetric 3x3 (Jacobi), sorted by eigenvalue, largest first. */
function eigen3(m: number[][]): THREE.Vector3[] {
  const a = m.map((r) => [...r]);
  const v = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ];
  for (let sweep = 0; sweep < 24; sweep++) {
    let off = 0;
    for (let p = 0; p < 3; p++) for (let q = p + 1; q < 3; q++) off += a[p][q] ** 2;
    if (off < 1e-20) break;
    for (let p = 0; p < 3; p++)
      for (let q = p + 1; q < 3; q++) {
        if (Math.abs(a[p][q]) < 1e-30) continue;
        const theta = (a[q][q] - a[p][p]) / (2 * a[p][q]);
        const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
        const c = 1 / Math.sqrt(t * t + 1);
        const s = t * c;
        for (let k = 0; k < 3; k++) {
          const akp = a[k][p];
          const akq = a[k][q];
          a[k][p] = c * akp - s * akq;
          a[k][q] = s * akp + c * akq;
        }
        for (let k = 0; k < 3; k++) {
          const apk = a[p][k];
          const aqk = a[q][k];
          a[p][k] = c * apk - s * aqk;
          a[q][k] = s * apk + c * aqk;
        }
        for (let k = 0; k < 3; k++) {
          const vkp = v[k][p];
          const vkq = v[k][q];
          v[k][p] = c * vkp - s * vkq;
          v[k][q] = s * vkp + c * vkq;
        }
      }
  }
  return [0, 1, 2]
    .map((i) => ({val: a[i][i], vec: new THREE.Vector3(v[0][i], v[1][i], v[2][i]).normalize()}))
    .sort((x, y) => y.val - x.val)
    .map((e) => e.vec);
}

/** Vertex samples of a part, in asm space, relative to the part's origin. */
function samplePart(node: THREE.Object3D, asmInv: THREE.Matrix4, max = 1400): THREE.Vector3[] {
  const meshes: THREE.Mesh[] = [];
  node.traverse((o) => {
    if (o instanceof THREE.Mesh && o.geometry.attributes.position) meshes.push(o);
  });
  const total = meshes.reduce((s, m) => s + m.geometry.attributes.position.count, 0);
  const stride = Math.max(1, Math.ceil(total / max));
  const out: THREE.Vector3[] = [];
  const m4 = new THREE.Matrix4();
  for (const mesh of meshes) {
    m4.multiplyMatrices(asmInv, mesh.matrixWorld);
    const pos = mesh.geometry.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i += stride) {
      out.push(new THREE.Vector3().fromBufferAttribute(pos, i).applyMatrix4(m4).sub(node.position));
    }
  }
  return out;
}

/** How a part lies on the mat: its rotation and its footprint there. */
function layFlat(kind: string, pts: THREE.Vector3[]) {
  const qf = new THREE.Quaternion();
  if (!KEEP_UP.has(kind) && pts.length > 8) {
    const c = new THREE.Vector3();
    for (const p of pts) c.add(p);
    c.divideScalar(pts.length);
    const m = [
      [0, 0, 0],
      [0, 0, 0],
      [0, 0, 0],
    ];
    for (const p of pts) {
      const d = [p.x - c.x, p.y - c.y, p.z - c.z];
      for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) m[i][j] += d[i] * d[j];
    }
    const thin = eigen3(m)[2];
    if (thin.z < 0) thin.negate();
    qf.setFromUnitVectors(thin, Z);
  }
  const flat = pts.map((p) => p.clone().applyQuaternion(qf));
  let angle = 0;
  if (!KEEP_HEADING.has(kind)) {
    // Smallest bounding rectangle, then the long side up the mat: every
    // screw, arm and antenna lies parallel, the way knolling wants.
    const step = Math.max(1, Math.floor(flat.length / 500));
    let best = Infinity;
    for (let deg = -45; deg < 45; deg += 1) {
      const a = (deg * Math.PI) / 180;
      const cs = Math.cos(a);
      const sn = Math.sin(a);
      let x0 = Infinity;
      let x1 = -Infinity;
      let y0 = Infinity;
      let y1 = -Infinity;
      for (let i = 0; i < flat.length; i += step) {
        const p = flat[i];
        const x = p.x * cs - p.y * sn;
        const y = p.x * sn + p.y * cs;
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
      const area = (x1 - x0) * (y1 - y0);
      if (area < best * 0.995 || (area < best * 1.005 && Math.abs(a) < Math.abs(angle))) {
        if (area < best) best = area;
        angle = a;
      }
    }
  }
  const qz = new THREE.Quaternion().setFromAxisAngle(Z, angle);
  const q = qz.clone().multiply(qf);
  const box = new THREE.Box3();
  const tmp = new THREE.Vector3();
  for (const p of pts) box.expandByPoint(tmp.copy(p).applyQuaternion(q));
  const wide = box.max.x - box.min.x > (box.max.y - box.min.y) * 1.08;
  if (!KEEP_HEADING.has(kind) && wide !== LIE_ACROSS.has(kind)) {
    q.premultiply(new THREE.Quaternion().setFromAxisAngle(Z, Math.PI / 2));
    box.makeEmpty();
    for (const p of pts) box.expandByPoint(tmp.copy(p).applyQuaternion(q));
  }
  if (!KEEP_HEADING.has(kind)) {
    // Identical parts point the same way: the heavier end (a screw's head,
    // an arm's motor mount) goes up the mat.
    const c = box.getCenter(new THREE.Vector3());
    let m = 0;
    for (const p of pts) {
      tmp.copy(p).applyQuaternion(q);
      m += LIE_ACROSS.has(kind) ? tmp.x - c.x : tmp.y - c.y;
    }
    if (m < 0) {
      q.premultiply(new THREE.Quaternion().setFromAxisAngle(Z, Math.PI));
      box.makeEmpty();
      for (const p of pts) box.expandByPoint(tmp.copy(p).applyQuaternion(q));
    }
  }
  return {q, box};
}

/** The mat's surface: a cutting mat, millimetre grid, rulers, the build's imprint.
 *  Drawn as light marks on mid grey; the material's dark colour scales it. */
function matTexture(w: number, h: number, label: string, aside: {x0: number; y0: number; x1: number; y1: number} | null, maxAniso: number) {
  const ppm = Math.min(6, 4096 / (Math.max(w, h) * 1000)); // pixels per millimetre
  const W = Math.round(w * 1000 * ppm);
  const H = Math.round(h * 1000 * ppm);
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const g = cv.getContext('2d')!;
  g.beginPath();
  g.roundRect(0, 0, W, H, 10 * ppm);
  g.clip();
  g.fillStyle = '#808080';
  g.fillRect(0, 0, W, H);
  const cx = W / 2;
  const cy = H / 2;
  const grid = (alpha: number, step: number, width: number) => {
    g.strokeStyle = `rgba(255,255,255,${alpha})`;
    g.lineWidth = width;
    g.beginPath();
    for (let x = cx % (step * ppm); x < W; x += step * ppm) {
      g.moveTo(x, 0);
      g.lineTo(x, H);
    }
    for (let y = cy % (step * ppm); y < H; y += step * ppm) {
      g.moveTo(0, y);
      g.lineTo(W, y);
    }
    g.stroke();
  };
  grid(0.26, 10, Math.max(1, 0.1 * ppm));
  grid(0.5, 50, Math.max(1, 0.16 * ppm));
  // Ruler ticks along the near and left edges, every millimetre.
  const edge = 4 * ppm;
  g.strokeStyle = 'rgba(255,255,255,0.7)';
  g.lineWidth = Math.max(1, 0.15 * ppm);
  g.beginPath();
  for (let mm = 0; edge + mm * ppm < W - edge; mm++) {
    const len = mm % 10 === 0 ? 3.4 : mm % 5 === 0 ? 2.2 : 1.2;
    g.moveTo(edge + mm * ppm, H - edge);
    g.lineTo(edge + mm * ppm, H - edge - len * ppm);
  }
  for (let mm = 0; H - edge - mm * ppm > edge; mm++) {
    const len = mm % 10 === 0 ? 3.4 : mm % 5 === 0 ? 2.2 : 1.2;
    g.moveTo(edge, H - edge - mm * ppm);
    g.lineTo(edge + len * ppm, H - edge - mm * ppm);
  }
  g.stroke();
  g.fillStyle = 'rgba(255,255,255,0.75)';
  g.font = `${2.3 * ppm}px ui-monospace, Menlo, monospace`;
  g.textBaseline = 'bottom';
  for (let mm = 10; edge + mm * ppm < W - 14 * ppm; mm += 10) g.fillText(String(mm), edge + mm * ppm + 0.6 * ppm, H - edge - 3.6 * ppm);
  g.font = `600 ${5 * ppm}px ui-monospace, Menlo, monospace`;
  g.textBaseline = 'top';
  g.fillStyle = 'rgba(255,255,255,0.85)';
  g.fillText(label, 12 * ppm, 9 * ppm);
  if (aside) {
    // The video system's place: dashed, it does not come from this shop.
    const pad = 6 * ppm;
    const X0 = cx + aside.x0 * 1000 * ppm - pad;
    const X1 = cx + aside.x1 * 1000 * ppm + pad;
    const Y0 = cy - aside.y1 * 1000 * ppm - pad;
    const Y1 = cy - aside.y0 * 1000 * ppm + pad;
    g.setLineDash([4 * ppm, 3 * ppm]);
    g.strokeStyle = 'rgba(255,255,255,0.9)';
    g.lineWidth = 0.7 * ppm;
    g.beginPath();
    g.roundRect(X0, Y0, X1 - X0, Y1 - Y0, 3 * ppm);
    g.stroke();
    g.setLineDash([]);
    g.font = `600 ${4.6 * ppm}px ui-monospace, Menlo, monospace`;
    g.fillStyle = 'rgba(255,255,255,0.95)';
    g.fillText('NOT SOLD HERE: BRING YOUR OWN', X0 + 1 * ppm, Y1 + 2.4 * ppm);
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAniso;
  return tex;
}

export function createBench(el: HTMLElement, model: string, opts: {reduced: boolean; aspect: number; label: string; intro: boolean}, ev: BenchEvents): BenchScene {
  const {reduced} = opts;
  let disposed = false;
  const cleanup: Array<() => void> = [];
  const controller = new AbortController();
  cleanup.push(() => controller.abort());
  cleanup.push(() => clearTimeout(introTimer));

  const renderer = new THREE.WebGLRenderer({antialias: true, alpha: true, powerPreference: 'high-performance'});
  renderer.setPixelRatio(Math.min(devicePixelRatio, MAX_DPR));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.domElement.className = 'bench-canvas';
  el.append(renderer.domElement);
  cleanup.push(() => {
    renderer.dispose();
    renderer.forceContextLoss();
    renderer.domElement.remove();
  });

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(20, 1, 0.01, 10);
  const studio = dressStudio(renderer, scene, 1.05);
  cleanup.push(() => studio.dispose());
  scene.environmentIntensity = 0.9;

  // The light that casts the parts' shadows on the mat: high, a little to the
  // front left, soft. A lifted part's shadow slides away from it.
  const sun = new THREE.DirectionalLight(0xffffff, 2.2);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.radius = 7;
  sun.shadow.blurSamples = 16;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.0006;
  scene.add(sun, sun.target);

  let W = 1;
  let H = 1;
  let insets = {right: 0, top: 0, bottom: 0};

  // ---------------------------------------------------------------- state
  let asm: Assembly | null = null;
  const parts: Part[] = [];
  const roleParts = new Map<MatRole, Part[]>();
  let layout: KnollLayout | null = null;
  let mat: THREE.Mesh | null = null;
  let matSize = {w: 0.5, h: 0.4};
  let droneR = 0.15;
  let droneTop = 0.06;
  let ready = false;
  /** Build progress 0 laid out to 1 assembled, on the timeline in seconds. */
  let buildT = 0;
  let buildTarget = 0;
  let buildTotal = 4.5;
  /** Taking apart runs this much faster than building (slower in the opening). */
  let apartRate = 1.5;
  /** The opening is running: the assembled drone lays itself out on the mat. */
  let intro = false;
  let introTimer: ReturnType<typeof setTimeout> | undefined;
  const lift = new Map<MatRole, {v: number; to: number}>();
  const dim = new Map<MatRole, {v: number; to: number}>();
  let selected: ReadonlySet<MatRole> | null = null;
  let hoverRole: MatRole | null = null;
  let panelHover: MatRole | null = null;
  let focusRole: MatRole | null = null;
  const roleMats = new Map<MatRole, THREE.Material[]>();

  const cam: Cam = {tx: 0, ty: 0, tz: 0, yaw: 0, pitch: 1.5, dist: 1, sx: 0, sy: 0};
  let camFrom: Cam = {...cam};
  let camTo: Cam = {...cam};
  let camT = 1;
  let camDur = 1;

  // ---------------------------------------------------------------- loop
  let raf = 0;
  let last = 0;
  const wake = () => {
    if (!raf && !disposed) {
      last = performance.now();
      raf = requestAnimationFrame(tick);
    }
  };
  cleanup.push(() => cancelAnimationFrame(raf));

  const resize = () => {
    W = Math.max(1, el.clientWidth);
    H = Math.max(1, el.clientHeight);
    renderer.setPixelRatio(Math.min(devicePixelRatio, MAX_DPR));
    renderer.setSize(W, H, false);
    camera.aspect = W / H;
    if (ready) {
      const target = currentView();
      Object.assign(cam, target);
      camTo = {...target};
      camT = 1;
    }
    wake();
  };
  const ro = new ResizeObserver(resize);
  ro.observe(el);
  cleanup.push(() => ro.disconnect());

  // ---------------------------------------------------------------- views
  /** Distance at which a box (w x h on the mat plane) fits the free screen. */
  const fitDist = (w: number, h: number, fill: number, pitch: number) => {
    const freeW = Math.max(160, W - insets.right);
    const freeH = Math.max(160, H - insets.top - insets.bottom);
    const t = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    // Seen from `pitch`, the mat's depth foreshortens.
    const hEff = h * Math.sin(pitch) + droneTop * Math.cos(pitch);
    const dH = hEff / (2 * t * (freeH / H) * fill);
    const dW = w / (2 * t * (freeW / H) * fill);
    return Math.max(dH, dW);
  };
  const shiftFor = (right: number) => ({sx: right / 2, sy: -(insets.top - insets.bottom) / 2});

  const matView = (): Cam => {
    const pitch = 1.5;
    return {tx: 0, ty: 0, tz: 0, yaw: 0, pitch, dist: fitDist(matSize.w, matSize.h, 0.92, pitch), ...shiftFor(insets.right)};
  };
  /** The brand cover: high on the front right corner. Full screen under the
   *  wordmark and above the kit bar; in the opening, beside the panel. */
  const builtView = (beside = false): Cam => {
    const pitch = 0.62;
    const top = beside ? insets.top : Math.min(H * 0.3, 250);
    const bottom = beside ? insets.bottom : Math.min(H * 0.16, 140);
    const freeW = beside ? Math.max(160, W - insets.right) : W;
    const freeH = Math.max(160, H - top - bottom);
    const t = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    const fill = beside ? 0.86 : 1.18;
    const dW = (droneR * 2) / (2 * t * (freeW / H) * fill);
    const dH = (droneR * 2 * Math.sin(pitch) + droneTop * Math.cos(pitch)) / (2 * t * (freeH / H) * fill);
    return {tx: 0, ty: droneTop * 0.4, tz: 0, yaw: 0.62, pitch, dist: Math.max(dW, dH), sx: beside ? insets.right / 2 : 0, sy: -(top - bottom) / 2};
  };
  const focusView = (role: MatRole): Cam => {
    const ps = core(role);
    const box = new THREE.Box2();
    for (const p of ps) {
      box.expandByPoint(new THREE.Vector2(p.fx - p.fw / 2, p.fy - p.fh / 2));
      box.expandByPoint(new THREE.Vector2(p.fx + p.fw / 2, p.fy + p.fh / 2));
    }
    const c = box.getCenter(new THREE.Vector2());
    const s = box.getSize(new THREE.Vector2());
    const pitch = 1.42;
    const dist = Math.max(fitDist(s.x, s.y, 0.5, pitch), droneR * 2.8);
    return {tx: c.x, ty: 0, tz: -c.y, yaw: 0, pitch, dist, ...shiftFor(insets.right)};
  };
  const currentView = () => (buildTarget === 1 ? builtView(intro) : focusRole ? focusView(focusRole) : matView());

  /** The parts that frame a role: the frame's plates and arms, not its screws. */
  const core = (role: MatRole) => {
    const all = roleParts.get(role) ?? [];
    if (role !== 'frame') return all;
    const big = all.filter((p) => ['bottom', 'middle', 'top', 'cross', 'arm', 'side'].includes(p.kind));
    return big.length ? big : all;
  };

  const moveCam = (to: Cam, dur: number) => {
    camFrom = {...cam};
    camTo = to;
    camT = reduced ? 1 : 0;
    camDur = dur;
    if (reduced) Object.assign(cam, to);
    wake();
  };

  const applyCam = () => {
    const cp = Math.cos(cam.pitch);
    camera.position.set(
      cam.tx + cam.dist * Math.sin(cam.yaw) * cp,
      cam.ty + cam.dist * Math.sin(cam.pitch),
      cam.tz + cam.dist * Math.cos(cam.yaw) * cp,
    );
    camera.up.set(0, 1, 0);
    camera.lookAt(cam.tx, cam.ty, cam.tz);
    camera.near = cam.dist * 0.05;
    camera.far = cam.dist * 4 + 1;
    camera.setViewOffset(W, H, cam.sx, cam.sy, W, H);
    camera.updateProjectionMatrix();
  };

  // ---------------------------------------------------------------- tick
  const tmpV = new THREE.Vector3();
    function tick(now: number) {
    raf = 0;
    if (disposed) return;
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    let live = false;

    if (camT < 1) {
      camT = Math.min(1, camT + dt / camDur);
      const e = easeInOut(camT);
      for (const k of Object.keys(cam) as Array<keyof Cam>) cam[k] = camFrom[k] + (camTo[k] - camFrom[k]) * e;
      live = true;
    }
    if (buildT !== buildTarget * buildTotal) {
      const rate = buildTarget ? 1 : apartRate;
      buildT = buildTarget ? Math.min(buildTotal, buildT + dt * rate) : Math.max(0, buildT - dt * rate);
      if (buildT === buildTarget * buildTotal) {
        if (intro) intro = false;
        else ev.onBuilt(buildTarget === 1);
      }
      live = true;
    }
    const ease = (m: Map<MatRole, {v: number; to: number}>, speed: number) => {
      for (const s of m.values()) {
        if (s.v === s.to) continue;
        const d = s.to - s.v;
        const step = dt * speed;
        s.v = Math.abs(d) <= step ? s.to : s.v + Math.sign(d) * step;
        live = true;
      }
    };
    ease(lift, reduced ? 100 : 4.2);
    ease(dim, reduced ? 100 : 3);

    if (ready) pose();
    applyCam();
    renderer.render(scene, camera);
    if (live) raf = requestAnimationFrame(tick);
  }

  /** Every part's place for the current build, landing and lift state. */
  function pose() {
    const liftH = droneR * 0.08;
    for (const p of parts) {
      const raw = clamp01((buildT - p.t0) / p.dur);
      const e = moveEase(raw);
      const n = p.u.node;
      n.position.lerpVectors(p.pK, p.pA, e);
      // Up, across, down: lift leads, the drop follows the travel.
      n.position.z += p.arc * Math.sin(Math.PI * clamp01(raw * 1.08 - 0.04)) ** 0.85;
      n.quaternion.slerpQuaternions(p.qK, p.qA, easeInOut(raw));
      const l = lift.get(p.role)?.v ?? 0;
      n.position.z += easeOut(l) * liftH * (1 - e);
    }
    for (const [role, mats] of roleMats) {
      const d = dim.get(role)?.v ?? 0;
      for (const m of mats as THREE.MeshStandardMaterial[]) {
        const base = m.userData.base as THREE.Color;
        m.color.copy(base).multiplyScalar(1 - 0.78 * d);
        m.envMapIntensity = (m.userData.env as number) * (1 - 0.8 * d);
      }
    }
  }

  const refreshDim = () => {
    for (const role of roleParts.keys()) {
      const out = selected ? role !== 'video' && !selected.has(role) : false;
      const offFocus = focusRole && role !== focusRole ? 0.8 : 0;
      const s = dim.get(role) ?? {v: 0, to: 0};
      s.to = Math.max(out ? 1 : 0, offFocus);
      dim.set(role, s);
    }
    wake();
  };
  const refreshLift = () => {
    for (const role of roleParts.keys()) {
      const s = lift.get(role) ?? {v: 0, to: 0};
      s.to = role === hoverRole || role === panelHover || role === focusRole ? 1 : 0;
      lift.set(role, s);
    }
    wake();
  };

  // ---------------------------------------------------------------- pointer
  const ray = new THREE.Raycaster();
  const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  const hit = new THREE.Vector3();
  const ndc = new THREE.Vector2();
  const pick = (cx: number, cy: number): Part | null => {
    if (!ready || buildT > 0 || buildTarget) return null;
    const r = renderer.domElement.getBoundingClientRect();
    ndc.set(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    if (!ray.ray.intersectPlane(plane, hit)) return null;
    const x = hit.x;
    const y = -hit.z;
    const pad = droneR * 0.025;
    let best: Part | null = null;
    let bestD = Infinity;
    for (const p of parts) {
      const dx = Math.abs(x - p.fx) - p.fw / 2;
      const dy = Math.abs(y - p.fy) - p.fh / 2;
      if (dx < pad && dy < pad) {
        const d = Math.max(dx, dy);
        if (d < bestD) {
          bestD = d;
          best = p;
        }
      }
    }
    return best;
  };
  const screenOf = (p: Part) => {
    const v = new THREE.Vector3(p.fx, p.fy + p.fh / 2, droneR * 0.08);
    asm?.parts.localToWorld(v);
    v.project(camera);
    return {x: ((v.x + 1) / 2) * W, y: ((1 - v.y) / 2) * H};
  };
  let hoverPart: Part | null = null;
  const onMove = (e: PointerEvent) => {
    if (e.pointerType === 'touch') return;
    const p = pick(e.clientX, e.clientY);
    if (p?.role !== hoverRole || p !== hoverPart) {
      hoverPart = p;
      if (p?.role !== hoverRole) {
        hoverRole = p?.role ?? null;
        refreshLift();
      }
      renderer.domElement.style.cursor = p ? 'pointer' : '';
      ev.onHover(hoverRole, p ? screenOf(p) : null, p?.u.label ?? null);
    }
  };
  const onLeave = () => {
    if (hoverRole) {
      hoverRole = null;
      hoverPart = null;
      refreshLift();
      ev.onHover(null, null, null);
    }
  };
  const onClick = (e: MouseEvent) => {
    const p = pick(e.clientX, e.clientY);
    if (p) ev.onSelect(p.role);
  };
  renderer.domElement.addEventListener('pointermove', onMove);
  renderer.domElement.addEventListener('pointerleave', onLeave);
  renderer.domElement.addEventListener('click', onClick);
  cleanup.push(() => {
    renderer.domElement.removeEventListener('pointermove', onMove);
    renderer.domElement.removeEventListener('pointerleave', onLeave);
    renderer.domElement.removeEventListener('click', onClick);
  });

  // ---------------------------------------------------------------- setup
  function setup(a: Assembly) {
    a.parts.updateMatrixWorld(true);
    const asmGroup = a.parts.children[0];
    asmGroup.updateMatrixWorld(true);
    const asmInv = asmGroup.matrixWorld.clone().invert();

    // Drone extent, assembled, for centring it on the mat.
    const drone = new THREE.Box3();
    type Pre = {u: Unit; role: MatRole; pts: THREE.Vector3[]; q: THREE.Quaternion; box: THREE.Box3};
    const pre: Pre[] = [];
    for (const u of a.units.values()) {
      const role = roleOfKind(u.kind);
      if (!role) {
        u.node.visible = false;
        u.node.traverse((o) => (o.visible = false));
        continue;
      }
      const pts = samplePart(u.node, asmInv);
      if (!pts.length) continue;
      for (const p of pts) drone.expandByPoint(tmpV.copy(p).add(u.node.position));
      const {q, box} = layFlat(u.kind, pts);
      pre.push({u, role, pts, q, box});
    }
    const dc = drone.getCenter(new THREE.Vector3());
    droneR = Math.max(drone.max.x - drone.min.x, drone.max.y - drone.min.y) / 2;
    droneTop = drone.max.z - drone.min.z;

    const unit = droneR * 0.09;
    const items: KnollItem[] = pre.map(({u, role, box}) => {
      const kind = u.kind;
      const ko = KIND_ORDER.indexOf(kind);
      return {
        id: u.id,
        row: ROW_OF[kind] ?? 4,
        group: kind === 'prop' ? 'prop' : `${kind}:${u.label}`,
        order: (ko < 0 ? KIND_ORDER.length : ko) * 1000,
        w: box.max.x - box.min.x,
        h: box.max.y - box.min.y,
        aside: role === 'video',
      };
    });
    // The mat takes the shape of the room it is shown in.
    layout = knollToAspect(items, {aspect: opts.aspect, unit, margin: unit * 3.2});

    // Build timeline: kind by kind in build order; big parts stagger slowly,
    // hardware rattles in quickly.
    const orderOf = (k: string) => {
      const i = BUILD_ORDER.indexOf(k);
      return i < 0 ? BUILD_ORDER.indexOf('standoff') + 0.5 : i;
    };
    const byKind = new Map<string, Pre[]>();
    for (const p of pre) {
      if (!byKind.has(p.u.kind)) byKind.set(p.u.kind, []);
      byKind.get(p.u.kind)!.push(p);
    }
    const kinds = [...byKind.keys()].sort((x, y) => orderOf(x) - orderOf(y));
    const SMALL = new Set(['screw', 'nut', 'insert', 'grommet', 'standoff', 'propnut']);
    const timing = new Map<string, {t0: number; dur: number}>();
    let t = 0;
    for (const k of kinds) {
      const list = byKind.get(k)!.sort((x, y) => x.u.id.localeCompare(y.u.id, 'en', {numeric: true}));
      const small = SMALL.has(k);
      const stagger = small ? 0.025 : 0.13;
      const dur = small ? 0.7 : 1.05;
      list.forEach((p, i) => timing.set(p.u.id, {t0: t + i * stagger, dur}));
      t += (list.length - 1) * stagger + (small ? 0.18 : 0.42);
    }
    const end = Math.max(...[...timing.values()].map((x) => x.t0 + x.dur));
    // Long builds are compressed in their starts; each flight keeps most of its length.
    const scale = end > 5.2 ? 5.2 / end : 1;
    const durScale = Math.max(0.8, scale);
    buildTotal = Math.max(...[...timing.values()].map((x) => x.t0 * scale + x.dur * durScale));

    for (const pr of pre) {
      const slot = layout.slots.get(pr.u.id)!;
      const cx = (pr.box.min.x + pr.box.max.x) / 2;
      const cy = (pr.box.min.y + pr.box.max.y) / 2;
      const qOrig = pr.u.node.quaternion.clone();
      const pK = new THREE.Vector3(slot.x - cx, slot.y - cy, -pr.box.min.z + 0.0002);
      const pA = pr.u.node.position.clone().sub(new THREE.Vector3(dc.x, dc.y, drone.min.z));
      const tm = timing.get(pr.u.id)!;
      const dist = Math.hypot(pK.x - pA.x, pK.y - pA.y);
      const p: Part = {
        u: pr.u,
        role: pr.role,
        kind: pr.u.kind,
        pA,
        qA: qOrig,
        pK,
        qK: pr.q.clone().multiply(qOrig),
        fx: slot.x,
        fy: slot.y,
        fw: pr.box.max.x - pr.box.min.x,
        fh: pr.box.max.y - pr.box.min.y,
        t0: tm.t0 * scale,
        dur: tm.dur * durScale,
        arc: Math.min(droneR * 0.9, droneR * 0.12 + dist * 0.35),
      };
      parts.push(p);
      if (!roleParts.has(p.role)) roleParts.set(p.role, []);
      roleParts.get(p.role)!.push(p);
    }

    // Per-role materials, so a part left out of the kit can dim on its own.
    const shared = new Map<string, THREE.Material>();
    for (const p of parts) {
      p.u.node.traverse((o) => {
        if (!(o instanceof THREE.Mesh)) return;
        o.castShadow = true;
        const src = o.material as THREE.MeshStandardMaterial;
        const key = `${p.role}|${src.uuid}`;
        let m = shared.get(key) as THREE.MeshStandardMaterial | undefined;
        if (!m) {
          m = src.clone();
          // Seen from above, lacquered carbon mirrors the studio's top light
          // as grey: less of it keeps the plates black.
          if (m.name.startsWith('carbon|')) m.envMapIntensity = 0.45;
          m.userData.base = src.color.clone();
          m.userData.env = m.envMapIntensity;
          shared.set(key, m);
          if (!roleMats.has(p.role)) roleMats.set(p.role, []);
          roleMats.get(p.role)!.push(m);
        }
        o.material = m;
      });
    }
    cleanup.push(() => {
      for (const m of shared.values()) m.dispose();
    });

    // The mat.
    const margin = unit * 3.2;
    matSize = {w: layout.width + margin * 2, h: layout.height + margin * 2.4};
    const asideBox = layout.groups.filter((g) => g.aside);
    const aside = asideBox.length
      ? {
          x0: Math.min(...asideBox.map((g) => g.x0)),
          x1: Math.max(...asideBox.map((g) => g.x1)),
          y0: Math.min(...asideBox.map((g) => g.y0)),
          y1: Math.max(...asideBox.map((g) => g.y1)),
        }
      : null;
    const tex = matTexture(matSize.w, matSize.h, opts.label, aside, renderer.capabilities.getMaxAnisotropy());
    const matMat = new THREE.MeshStandardMaterial({color: new THREE.Color(0.017, 0.018, 0.021), map: tex, roughness: 0.9, metalness: 0, transparent: true});
    // Lit mostly by the sun, so the parts' shadows read on it.
    matMat.envMapIntensity = 0.3;
    mat = new THREE.Mesh(new THREE.PlaneGeometry(matSize.w, matSize.h), matMat);
    mat.receiveShadow = true;
    a.parts.add(mat);
    cleanup.push(() => {
      mat?.geometry.dispose();
      matMat.dispose();
      tex.dispose();
    });

    // Shadow camera over the mat (three space: the mat lies in y = 0).
    const span = Math.max(matSize.w, matSize.h) * 0.62;
    sun.position.set(-span * 0.75, span * 1.6, -span * 0.55);
    sun.target.position.set(0, 0, 0);
    const sc = sun.shadow.camera;
    sc.left = -span;
    sc.right = span;
    sc.top = span;
    sc.bottom = -span;
    sc.near = 0.01;
    sc.far = span * 5;
    sc.updateProjectionMatrix();

    ready = true;
    if (new URLSearchParams(location.search).has('benchdebug')) (window as unknown as {__bench: unknown}).__bench = {cam, insets, matSize, W, H, layout, dim, roleMats};
    // The opening: the drone as the brand shows it, then it lays itself out
    // on the mat while the camera rises over the bench.
    if (opts.intro && !reduced) {
      intro = true;
      buildTarget = 1;
      buildT = buildTotal;
      Object.assign(cam, builtView(true));
      introTimer = setTimeout(() => {
        if (disposed || !intro || buildTarget !== 1) return;
        buildTarget = 0;
        apartRate = 1.1;
        moveCam(matView(), buildTotal / apartRate);
      }, 1300);
    } else Object.assign(cam, matView());
    camTo = {...cam};
    refreshDim();
    refreshLift();
    renderer.domElement.classList.add('is-ready');
    ev.onReady([...roleParts.keys()]);
    wake();
  }

  // ---------------------------------------------------------------- load
  resize();
  loadAssembly(model, {
    signal: controller.signal,
    renderer,
    onStart: (a) => {
      scene.add(a.world);
      // Parts stay hidden until they have their place on the mat.
      a.parts.visible = false;
    },
  })
    .then((a) => {
      if (disposed) {
        a.dispose();
        return;
      }
      asm = a;
      cleanup.push(() => a.dispose());
      setup(a);
      a.parts.visible = true;
    })
    .catch((e: unknown) => {
      if (!disposed && !(e instanceof DOMException && e.name === 'AbortError')) ev.onFailed(e);
    });

  return {
    setSelected(roles) {
      selected = roles;
      refreshDim();
    },
    setHover(role) {
      panelHover = role;
      refreshLift();
    },
    focus(role) {
      if (intro && role) {
        // A click during the opening skips it.
        intro = false;
        buildTarget = 0;
        apartRate = 3;
      }
      focusRole = role;
      refreshDim();
      refreshLift();
      if (ready && !buildTarget) moveCam(role ? focusView(role) : matView(), 1.1);
    },
    build(on) {
      if (!ready) return;
      intro = false;
      apartRate = 1.5;
      buildTarget = on ? 1 : 0;
      if (on) {
        focusRole = null;
        refreshDim();
        refreshLift();
      }
      if (reduced) {
        buildT = buildTarget * buildTotal;
        ev.onBuilt(on);
      }
      moveCam(on ? builtView() : matView(), on ? buildTotal * 0.92 : buildTotal / 1.5);
    },
    setInsets(next) {
      insets = next;
      if (ready) {
        const v = currentView();
        if (camT >= 1) {
          Object.assign(cam, v);
          camTo = {...v};
        } else camTo = v;
      }
      wake();
    },
    dispose() {
      disposed = true;
      for (const f of cleanup.reverse()) {
        try {
          f();
        } catch {
          // keep tearing down
        }
      }
    },
  };
}
