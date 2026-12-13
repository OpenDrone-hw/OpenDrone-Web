import * as THREE from 'three';
import {loadAssembly, type Assembly, type Unit} from '~/components/hero/assets';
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
  onHover: (role: MatRole | null, at: {x: number; y: number; below?: boolean} | null, unitLabel: string | null) => void;
  onSelect: (role: MatRole) => void;
  onBuilt: (built: boolean) => void;
  onFailed: (why: unknown) => void;
};

/** Screen room the overlays take, and the heading's box (stage pixels) that
 *  the parts above the boards keep clear of on the bench. */
export type Insets = {right: number; top: number; bottom: number; reserve?: {x0: number; y0: number; x1: number; y1: number} | null};

export type BenchScene = {
  setSelected(roles: ReadonlySet<MatRole>): void;
  setHover(role: MatRole | null): void;
  focus(role: MatRole | null): void;
  build(on: boolean): void;
  /** Screen room the overlays take: the right panel and the header. */
  setInsets(insets: Insets): void;
  /** Any input during the opening: straight to the mat. */
  skipIntro(): void;
  dispose(): void;
};

const MAX_DPR = 2;
const Z = new THREE.Vector3(0, 0, 1);

/** Kinds that keep their own up direction (boards stay component side up). */
const KEEP_UP = new Set(['esc', 'fc', 'rx', 'bottom', 'middle', 'top', 'cross', 'motor', 'prop', 'pad', 'insert', 'nut', 'grommet', 'propnut']);
/** Kinds that keep their own heading on the mat (nose of every plate up the mat). */
const KEEP_HEADING = new Set(['esc', 'fc', 'rx', 'bottom', 'middle', 'top', 'cross', 'motor', 'pad']);

/** The mat's rows, far to near: props and motors; the frame's carbon; the
 *  boards, the camera's centre row, the receiver with its antenna beside it;
 *  printed parts and the video system; hardware. */
const ROW_OF: Record<string, number> = {
  prop: 0,
  arm: 1, bottom: 1, middle: 1, top: 1, cross: 1, side: 1,
  esc: 2, fc: 2, rx: 2, rxant: 2, motor: 2,
  pad: 3, bumper: 3, boot: 3, mount: 3, cammount: 3, tagmount: 3, xtmount: 3,
  camera: 3, air: 3, antenna: 3,
};
const KIND_ORDER = [
  'prop',
  'arm', 'bottom', 'middle', 'top', 'cross', 'side',
  'esc', 'fc', 'rx', 'rxant', 'motor',
  'pad', 'bumper', 'boot', 'mount', 'cammount', 'tagmount', 'xtmount',
  'camera', 'air', 'antenna',
  'standoff', 'screw', 'washer', 'nut', 'propnut', 'insert', 'grommet',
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
  /** Layout line on the mat. */
  line: number;
  /** Hover lift, 0 to 1, and where it is going. */
  lv: number;
  lto: number;
  /** Its soft contact shadow and its highlight on the mat. */
  shadow: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial> | null;
  halo: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial> | null;
};

type Cam = {tx: number; ty: number; tz: number; yaw: number; pitch: number; dist: number; sx: number; sy: number};

const easeInOut = (x: number) => (x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2);
const easeOut = (x: number) => 1 - (1 - x) ** 3;
const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
/** A flight: a quick soft start, a long landing, no overshoot. */
const fly = (t: number) => (1 - (1 - t) ** 3.4) * (t >= 0.2 ? 1 : (t / 0.2) ** 2 * (3 - 2 * (t / 0.2)));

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
    const span = LIE_ACROSS.has(kind) ? 90 : 45;
    for (let deg = -span; deg < span; deg += 1) {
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
      // A long part lying across the row: as flat as it goes.
      const area = LIE_ACROSS.has(kind) ? y1 - y0 : (x1 - x0) * (y1 - y0);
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

/** What is printed on the mat besides its grid: the imprint and the dashed
 *  place of the video system. Transparent, laid over the mat. */
function matDecal(w: number, h: number, label: string, aside: {x0: number; y0: number; x1: number; y1: number} | null) {
  const ppm = Math.min(6, 4096 / (Math.max(w, h) * 1000)); // pixels per millimetre
  const W = Math.round(w * 1000 * ppm);
  const H = Math.round(h * 1000 * ppm);
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const g = cv.getContext('2d')!;
  const cx = W / 2;
  const cy = H / 2;
  g.font = `600 ${5 * ppm}px ui-monospace, Menlo, monospace`;
  g.textBaseline = 'top';
  g.fillStyle = 'rgba(255,255,255,0.5)';
  g.fillText(label, 12 * ppm, 9 * ppm);
  if (aside) {
    // The video system's place: dashed, it does not come from this shop.
    const pad = 6 * ppm;
    const X0 = cx + aside.x0 * 1000 * ppm - pad;
    const X1 = cx + aside.x1 * 1000 * ppm + pad;
    const Y0 = cy - aside.y1 * 1000 * ppm - pad;
    const Y1 = cy - aside.y0 * 1000 * ppm + pad;
    g.setLineDash([4 * ppm, 3 * ppm]);
    g.strokeStyle = 'rgba(255,255,255,0.45)';
    g.lineWidth = 0.7 * ppm;
    g.beginPath();
    g.roundRect(X0, Y0, X1 - X0, Y1 - Y0, 3 * ppm);
    g.stroke();
    g.setLineDash([]);
    g.font = `600 ${4.6 * ppm}px ui-monospace, Menlo, monospace`;
    g.fillStyle = 'rgba(255,255,255,0.55)';
    g.fillText('NOT SOLD HERE: BRING YOUR OWN', X0 + 1 * ppm, Y1 + 2.4 * ppm);
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** A soft rounded rectangle, white on transparent: every part's contact shadow and highlight. */
function softRect() {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 128;
  const g = cv.getContext('2d')!;
  g.filter = 'blur(14px)';
  g.fillStyle = '#fff';
  g.beginPath();
  g.roundRect(30, 30, 68, 68, 14);
  g.fill();
  const tex = new THREE.CanvasTexture(cv);
  return tex;
}

/**
 * The mat: a charcoal cutting mat with a fine printed grid, drawn in the
 * shader so the grid stays crisp at any distance, and faded into the page at
 * its edges so no edge is ever seen, from above or from the cover's corner.
 */
function matMaterial(inner: {x: number; y: number}, fade: number) {
  const m = new THREE.MeshStandardMaterial({color: new THREE.Color(0.0165, 0.0165, 0.0175), roughness: 0.88, metalness: 0, transparent: true, depthWrite: false});
  // Lit mostly by the sun, so the parts' shadows read on it.
  m.envMapIntensity = 0.35;
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uInner = {value: new THREE.Vector2(inner.x, inner.y)};
    sh.uniforms.uFade = {value: fade};
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vMat;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvMat = position.xy;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vMat;\nuniform vec2 uInner;\nuniform float uFade;')
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        {
          vec2 mm = vMat * 1000.0;
          vec2 g10 = mm / 10.0;
          vec2 w10 = fwidth(g10);
          vec2 d10 = abs(fract(g10 - 0.5) - 0.5) / max(w10, 1e-4);
          float minor = (1.0 - min(min(d10.x, d10.y), 1.0)) * (1.0 - smoothstep(0.12, 0.35, max(w10.x, w10.y)));
          vec2 g50 = mm / 50.0;
          vec2 w50 = fwidth(g50);
          vec2 d50 = abs(fract(g50 - 0.5) - 0.5) / max(w50 * 1.3, 1e-4);
          float major = (1.0 - min(min(d50.x, d50.y), 1.0)) * (1.0 - smoothstep(0.1, 0.3, max(w50.x, w50.y)));
          diffuseColor.rgb *= 1.0 + 0.55 * minor + 1.1 * major;
          vec2 q = max(abs(vMat) - uInner, 0.0);
          diffuseColor.a *= 1.0 - smoothstep(0.0, uFade, length(q));
        }`,
      );
  };
  return m;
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
  let insets: Insets = {right: 0, top: 0, bottom: 0};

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
  const halo = new Map<MatRole, {v: number; to: number}>();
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

  /** Over the bench: centred on the boards and motors row, closer than the whole
   *  mat, so the boards read and the carbon runs off the edges. */
  const matView = (): Cam => {
    const pitch = 1.5;
    const whole = fitDist(matSize.w, matSize.h, 0.92, pitch);
    const row = (['esc', 'flight-controller', 'receiver', 'motors'] as MatRole[]).flatMap((r) => (roleParts.get(r) ?? []).filter((p) => p.kind !== 'propnut'));
    if (!row.length) return {tx: 0, ty: 0, tz: 0, yaw: 0, pitch, dist: whole, ...shiftFor(insets.right)};
    const box = new THREE.Box2();
    for (const p of row) {
      box.expandByPoint(new THREE.Vector2(p.fx - p.fw / 2, p.fy - p.fh / 2));
      box.expandByPoint(new THREE.Vector2(p.fx + p.fw / 2, p.fy + p.fh / 2));
    }
    const c = box.getCenter(new THREE.Vector2());
    const s = box.getSize(new THREE.Vector2());
    const dist = THREE.MathUtils.clamp(fitDist(s.x, s.y, 0.8, pitch), whole * 0.5, whole * 0.8);
    return {tx: c.x, ty: 0, tz: -c.y, yaw: 0, pitch, dist, ...shiftFor(insets.right)};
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
    ease(halo, reduced ? 100 : 4);
    ease(dim, reduced ? 100 : 3);
    for (const p of parts) {
      if (p.lv === p.lto) continue;
      const step = dt * (reduced ? 100 : 4.2);
      p.lv = Math.abs(p.lto - p.lv) <= step ? p.lto : p.lv + Math.sign(p.lto - p.lv) * step;
      live = true;
    }

    if (ready) pose();
    applyCam();
    renderer.render(scene, camera);
    if (live) raf = requestAnimationFrame(tick);
  }

  /** Every part's place for the current build, landing and lift state. */
  function pose() {
    const liftH = droneR * 0.08;
    const pad = droneR * 0.07;
    const building = buildTarget === 1;
    for (const p of parts) {
      const raw = clamp01((buildT - p.t0) / p.dur);
      const n = p.u.node;
      // Every flight eases the same way whichever way it goes: off quickly
      // and softly, a long settle onto its place.
      const f = fly(building ? raw : 1 - raw);
      if (building) {
        n.position.lerpVectors(p.pK, p.pA, f);
        n.quaternion.slerpQuaternions(p.qK, p.qA, f);
      } else {
        n.position.lerpVectors(p.pA, p.pK, f);
        n.quaternion.slerpQuaternions(p.qA, p.qK, f);
      }
      // How assembled the part is, 0 on the mat to 1 in the drone.
      const e = building ? f : 1 - f;
      n.position.z += p.arc * 4 * f * (1 - f);
      const l = easeOut(p.lv);
      n.position.z += l * liftH * (1 - e);
      const onMat = (1 - e) * (1 - e);
      if (p.shadow) {
        p.shadow.material.opacity = 0.62 * onMat * (1 - 0.45 * l);
        p.shadow.scale.set((p.fw + pad) * (1 + 0.18 * l), (p.fh + pad) * (1 + 0.18 * l), 1);
      }
      if (p.halo) p.halo.material.opacity = 0.13 * (halo.get(p.role)?.v ?? 0) * onMat;
    }
    for (const [role, mats] of roleMats) {
      const d = dim.get(role)?.v ?? 0;
      for (const m of mats as THREE.MeshStandardMaterial[]) {
        const base = m.userData.base as THREE.Color;
        m.color.copy(base).multiplyScalar(1 - 0.86 * d);
        m.envMapIntensity = (m.userData.env as number) * (1 - 0.86 * d);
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
  /** The pointed-at piece lifts; its product's other pieces get a faint
   *  highlight. From the panel, a small product (four motors) lifts whole;
   *  the frame's 46 pieces only light up. */
  const refreshLift = () => {
    for (const [role, ps] of roleParts) {
      const s = halo.get(role) ?? {v: 0, to: 0};
      s.to = role === hoverRole || role === panelHover || role === focusRole ? 1 : 0;
      halo.set(role, s);
      const whole = ps.length <= 8 && (role === panelHover || role === focusRole);
      for (const p of ps) p.lto = p === hoverPart || whole ? 1 : 0;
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
  /** Where a part's tooltip anchors: above it, or below it near the top. */
  const screenOf = (p: Part) => {
    const at = (y: number) => {
      const v = new THREE.Vector3(p.fx, y, droneR * 0.08);
      asm?.parts.localToWorld(v);
      v.project(camera);
      return {x: ((v.x + 1) / 2) * W, y: ((1 - v.y) / 2) * H};
    };
    const top = at(p.fy + p.fh / 2);
    if (top.y > 190) return top;
    const bottom = at(p.fy - p.fh / 2);
    return {x: bottom.x, y: bottom.y, below: true};
  };
  let hoverPart: Part | null = null;
  const onMove = (e: PointerEvent) => {
    if (e.pointerType === 'touch') return;
    const p = pick(e.clientX, e.clientY);
    if (p?.role !== hoverRole || p !== hoverPart) {
      hoverPart = p;
      hoverRole = p?.role ?? null;
      refreshLift();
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
        line: slot.line,
        lv: 0,
        lto: 0,
        shadow: null,
        halo: null,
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
    // Keep the heading's corner clear: from the bench camera, every line above
    // the boards that runs under the heading slides right until it clears it.
    let shiftMax = 0;
    const r = insets.reserve;
    const boardLine = (roleParts.get('flight-controller') ?? roleParts.get('esc') ?? [])[0]?.line;
    if (r && boardLine !== undefined) {
      Object.assign(cam, matView());
      applyCam();
      a.parts.updateMatrixWorld(true);
      const toMat = (sx: number, sy: number) => {
        ndc.set((sx / W) * 2 - 1, -(sy / H) * 2 + 1);
        ray.setFromCamera(ndc, camera);
        return ray.ray.intersectPlane(plane, hit) ? {x: hit.x, y: -hit.z} : null;
      };
      // Up to the top of the screen: what sits above the heading is under the header.
      const a0 = toMat(r.x0, 0);
      const a1 = toMat(r.x1, r.y1);
      if (a0 && a1) {
        const pad = unit * 1.6;
        const box = {x0: Math.min(a0.x, a1.x), x1: Math.max(a0.x, a1.x) + pad, y0: Math.min(a0.y, a1.y) - pad, y1: Math.max(a0.y, a1.y)};
        for (let line = 0; line < boardLine; line++) {
          const ps = parts.filter((p) => p.line === line);
          let dx = 0;
          for (const p of ps) {
            const hitY = p.fy + p.fh / 2 > box.y0 && p.fy - p.fh / 2 < box.y1;
            if (hitY && p.fx - p.fw / 2 < box.x1) dx = Math.max(dx, box.x1 - (p.fx - p.fw / 2));
          }
          if (!dx) continue;
          for (const p of ps) {
            p.fx += dx;
            p.pK.x += dx;
          }
          shiftMax = Math.max(shiftMax, dx);
        }
      }
    }
    const margin = unit * 3.2;
    matSize = {w: layout.width + margin * 2 + shiftMax * 2, h: layout.height + margin * 2.4};
    const asideBox = layout.groups.filter((g) => g.aside);
    const aside = asideBox.length
      ? {
          x0: Math.min(...asideBox.map((g) => g.x0)),
          x1: Math.max(...asideBox.map((g) => g.x1)),
          y0: Math.min(...asideBox.map((g) => g.y0)),
          y1: Math.max(...asideBox.map((g) => g.y1)),
        }
      : null;
    // The mat runs far past the layout and fades into the page.
    const inner = {x: matSize.w / 2, y: matSize.h / 2};
    const fadeW = Math.max(matSize.w, matSize.h) * 0.45;
    const side = (Math.max(inner.x, inner.y) + fadeW) * 2.2;
    const matMat = matMaterial(inner, fadeW);
    mat = new THREE.Mesh(new THREE.PlaneGeometry(side, side), matMat);
    mat.receiveShadow = true;
    mat.renderOrder = -3;
    a.parts.add(mat);
    const decalTex = matDecal(matSize.w, matSize.h, opts.label, aside);
    const decalMat = new THREE.MeshBasicMaterial({map: decalTex, transparent: true, depthWrite: false, opacity: 0.32, toneMapped: false});
    const decal = new THREE.Mesh(new THREE.PlaneGeometry(matSize.w, matSize.h), decalMat);
    decal.position.z = 0.0001;
    decal.renderOrder = -2;
    a.parts.add(decal);
    // Each part's soft contact shadow and its highlight, under it on the mat.
    const soft = softRect();
    const quad = new THREE.PlaneGeometry(1, 1);
    for (const p of parts) {
      // A wire or an antenna covers little of its box: the sun's shadow is enough.
      if (LIE_ACROSS.has(p.kind) || p.kind === 'antenna') continue;
      const sm = new THREE.MeshBasicMaterial({map: soft, color: 0x000000, transparent: true, depthWrite: false, opacity: 0});
      p.shadow = new THREE.Mesh(quad, sm);
      p.shadow.position.set(p.fx, p.fy, 0.0003);
      p.shadow.renderOrder = -1;
      const hm = new THREE.MeshBasicMaterial({map: soft, color: 0xfbb600, transparent: true, depthWrite: false, opacity: 0, blending: THREE.AdditiveBlending, toneMapped: false});
      p.halo = new THREE.Mesh(quad, hm);
      const hp = Math.min(droneR * 0.12, Math.max(p.fw, p.fh) * 0.8);
      p.halo.scale.set(p.fw + hp, p.fh + hp, 1);
      p.halo.position.set(p.fx, p.fy, 0.0004);
      p.halo.renderOrder = -1;
      a.parts.add(p.shadow, p.halo);
    }
    cleanup.push(() => {
      mat?.geometry.dispose();
      matMat.dispose();
      decal.geometry.dispose();
      decalMat.dispose();
      decalTex.dispose();
      soft.dispose();
      quad.dispose();
      for (const p of parts) {
        p.shadow?.material.dispose();
        p.halo?.material.dispose();
      }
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
        apartRate = 1.3;
        moveCam(matView(), buildTotal / apartRate);
      }, 1800);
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
    skipIntro() {
      if (!intro || !ready) return;
      clearTimeout(introTimer);
      buildTarget = 0;
      apartRate = 5;
      moveCam(matView(), 0.9);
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
