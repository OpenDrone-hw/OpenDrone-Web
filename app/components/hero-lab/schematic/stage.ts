import * as THREE from 'three';
import {loadAssembly, offsetAt, type Assembly, type Unit} from '~/components/hero/assets';
import {dressStudio} from '~/components/hero/studio';
import {COPPER, layerUrl, type BoardDesign, type FilmBoard} from './data';
import {CH, ease, smoother, span} from './timeline';

/*
 * The 3D half of the film: the drone, the copper stacks of its three boards
 * and one camera. Everything here is a pure function of the playhead, so a
 * step back plays the same move in reverse and nothing renders at rest (the
 * page calls render() only while the playhead moves or a part lands).
 *
 * The copper of each board is its six real layer exports, as additive gold
 * planes laid exactly over the board's mesh. They rise apart into a stack,
 * then fuse back into the board: the flash at the moment they meet hides the
 * cut from lines to the real part.
 */

const MAX_DPR = 1.75;
/** The drone's turn on the cover (rad): yaw 2.58 composition, seen from 0.75. */
const COVER_TURN = 1.83;
const GOLD = new THREE.Color(1.0, 0.72, 0.06);

const COPPER_VS = `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`;
// Copper drawn as a drawing: the outline of every trace and pour (the alpha
// edge) in bright hairline, the copper itself as a faint fill.
const COPPER_FS = `uniform sampler2D map; uniform vec3 color; uniform float opacity; uniform float fill; varying vec2 vUv;
void main(){
  vec2 px = vec2(1.6 / 1280.);
  float a = texture2D(map, vUv).a;
  float e = abs(a - texture2D(map, vUv + vec2(px.x, 0.)).a) + abs(a - texture2D(map, vUv - vec2(px.x, 0.)).a)
          + abs(a - texture2D(map, vUv + vec2(0., px.y)).a) + abs(a - texture2D(map, vUv - vec2(0., px.y)).a);
  e = clamp(e * 0.9, 0., 1.);
  gl_FragColor = vec4(color * (e + a * fill) * opacity, 1.);
}`;

type Stack = {
  board: FilmBoard;
  units: Unit[];
  /** The board mesh itself (kind = role). */
  core: Unit[];
  group: THREE.Group;
  planes: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>[];
  /** Board size (world) along the export's x and y. */
  w: number;
  h: number;
  centre: THREE.Vector3;
  box: THREE.Box3;
  turn: number;
  /** The board mesh's seated world position, to follow it when it lifts. */
  seat: THREE.Vector3;
};

export type LabelPoint = {x: number; y: number; visible: boolean};

type CamKey = {target: THREE.Vector3; dist: number; yaw: number; pitch: number; fov: number; sx: number; sy: number};

export type StageOptions = {
  model: string;
  boards: FilmBoard[];
  designs: Array<BoardDesign | null>;
  /** First board ready (the copper chapters can play). */
  onReady?: () => void;
  /** A part landed or a texture decoded: the page should render once. */
  onDirty?: () => void;
  onFail?: (why: unknown) => void;
};

export class Stage {
  readonly renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(24, 1, 0.001, 50);
  private asm: Assembly | null = null;
  /** Turns the drone under the fixed studio lights: the cover keeps its
   *  front-corner composition while the camera sits on the key light's side,
   *  where the studio is built to be seen from. */
  private pivot = new THREE.Group();
  private units: Unit[] = [];
  private stacks: Stack[] = [];
  private controller = new AbortController();
  private disposers: Array<() => void> = [];
  private W = 1;
  private H = 1;
  private droneCentre = new THREE.Vector3();
  private droneBox = new THREE.Box3();
  private droneRadius = 0.15;
  private ready = false;
  /** Per part: its group in build order and its place within the group (0..1). */
  private arrival = new Map<Unit, {g: number; k: number}>();
  private textures: THREE.Texture[] = [];
  /** Screen size (CSS px) the FC fills in its top-down hand-off from the drawing. */
  topSize = 300;
  private opts: StageOptions;

  constructor(
    private host: HTMLElement,
    opts: StageOptions,
  ) {
    this.opts = opts;
    const r = new THREE.WebGLRenderer({antialias: true, alpha: true, powerPreference: 'high-performance'});
    r.setPixelRatio(Math.min(devicePixelRatio, MAX_DPR));
    r.domElement.style.display = 'block';
    r.domElement.style.width = '100%';
    r.domElement.style.height = '100%';
    host.append(r.domElement);
    this.renderer = r;
    const studio = dressStudio(r, this.scene);
    this.disposers.push(() => studio.dispose());
    const lost = (e: Event) => {
      e.preventDefault();
      opts.onFail?.('webgl context lost');
    };
    r.domElement.addEventListener('webglcontextlost', lost);
    this.disposers.push(() => r.domElement.removeEventListener('webglcontextlost', lost));
    this.resize();
    void this.load();
  }

  private async load() {
    const {model, boards} = this.opts;
    try {
      const asm = await loadAssembly(model, {
        signal: this.controller.signal,
        renderer: this.renderer,
        // Boards first, in film order; the rest of the drone after.
        order: [...boards.map((b) => b.role), 'frame', 'drive', 'video'],
        onStart: (a) => {
          this.asm = a;
          this.scene.add(this.pivot);
          this.pivot.add(a.world);
        },
        onChunk: (landed) => {
          for (const u of landed) {
            this.units.push(u);
            u.node.visible = false;
          }
          this.measure();
          this.opts.onDirty?.();
        },
      });
      this.asm = asm;
      this.measure();
      this.opts.onDirty?.();
    } catch (e) {
      if ((e as {name?: string})?.name === 'AbortError') return;
      this.opts.onFail?.(e);
    }
  }

  /** Builds the copper stacks and arrival order once the needed parts landed. */
  private measure() {
    const asm = this.asm;
    if (!asm) return;
    // Measured unturned, whatever chapter is showing.
    const turned = this.pivot.rotation.y;
    this.pivot.rotation.y = 0;
    this.pivot.updateMatrixWorld(true);
    asm.world.updateMatrixWorld(true);
    // Seated positions for measuring.
    const saved = this.units.map((u) => u.node.position.clone());
    for (const u of this.units) u.node.position.copy(u.base);
    asm.world.updateMatrixWorld(true);

    this.opts.boards.forEach((board, i) => {
      if (this.stacks.some((s) => s.board.role === board.role)) return;
      const ids = asm.groups[board.beat] ?? [];
      const units = ids.map((id) => asm.units.get(id)).filter((u): u is Unit => Boolean(u));
      const core = units.filter((u) => u.kind === board.role);
      if (!core.length || units.length < ids.length) return;
      const box = new THREE.Box3();
      for (const u of core) box.expandByObject(u.node);
      const design = this.opts.designs[i];
      this.stacks.push(this.makeStack(board, units, core, box, design));
      if (i === 0 && !this.ready) {
        this.ready = true;
        this.opts.onReady?.();
      }
    });

    // The rest of the drone flies home in build order, frame first.
    const boardIds = new Set(this.stacks.flatMap((s) => s.units));
    const rest = this.units.filter((u) => !boardIds.has(u));
    const rank = (u: Unit) => {
      const k = u.kind;
      if (['bottom', 'middle', 'top', 'cross', 'arm', 'standoff', 'insert', 'nut', 'screw'].includes(k)) return 0;
      if (['side', 'cammount', 'mount', 'bumper', 'pad', 'boot', 'grommet', 'washer', 'xtmount', 'xtconn'].includes(k)) return 1;
      if (['motor'].includes(k)) return 2;
      if (['prop', 'propnut'].includes(k)) return 3;
      return 4;
    };
    this.arrival.clear();
    for (let g = 0; g <= 4; g++) {
      const group = rest.filter((u) => rank(u) === g);
      group.forEach((u, i) => this.arrival.set(u, {g, k: i / Math.max(1, group.length - 1)}));
    }

    if (this.units.length) {
      this.droneBox.makeEmpty();
      for (const u of this.units) this.droneBox.expandByObject(u.node);
      const s = this.droneBox.getBoundingSphere(new THREE.Sphere());
      this.droneCentre.copy(s.center);
      this.droneRadius = s.radius;
      this.camera.near = this.droneRadius / 300;
      this.camera.far = this.droneRadius * 40;
    }
    this.units.forEach((u, i) => u.node.position.copy(saved[i]));
    this.pivot.rotation.y = turned;
  }

  private makeStack(board: FilmBoard, units: Unit[], core: Unit[], box: THREE.Box3, design: BoardDesign | null): Stack {
    const size = box.getSize(new THREE.Vector3());
    const centre = box.getCenter(new THREE.Vector3());
    const turn = ((board.turns ?? 0) * Math.PI) / 2;
    // The export's x runs along world x at turn 0 (z at a quarter turn).
    const odd = (board.turns ?? 0) % 2 !== 0;
    const ex = odd ? size.z : size.x;
    const ey = odd ? size.x : size.z;
    // Scale from the export's aspect so a part overhanging the edge (a
    // connector) does not stretch the copper: the area matches the mesh.
    const dw = design?.w ?? ex;
    const dh = design?.h ?? ey;
    const k = Math.sqrt((ex * ey) / (dw * dh));
    const w = dw * k;
    const h = dh * k;
    const group = new THREE.Group();
    group.position.copy(centre);
    group.rotation.y = turn;
    if (board.mirror) group.scale.x = -1;
    const planes = COPPER.map((layer) => {
      const tex = new THREE.TextureLoader().load(layerUrl(board.art, layer), () => this.opts.onDirty?.());
      tex.anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
      this.textures.push(tex);
      const mat = new THREE.ShaderMaterial({
        uniforms: {map: {value: tex}, color: {value: GOLD.clone()}, opacity: {value: 0}, fill: {value: 0.1}},
        vertexShader: COPPER_VS,
        fragmentShader: COPPER_FS,
        transparent: true,
        depthWrite: false,
        depthTest: false,
        // Light added to what is behind, the canvas alpha left alone: the
        // page's own background shows through, lit, never darkened.
        blending: THREE.CustomBlending,
        blendEquation: THREE.AddEquation,
        blendSrc: THREE.OneFactor,
        blendDst: THREE.OneFactor,
        blendSrcAlpha: THREE.ZeroFactor,
        blendDstAlpha: THREE.OneFactor,
      });
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
      m.rotation.x = -Math.PI / 2;
      m.renderOrder = 10;
      m.visible = false;
      group.add(m);
      return m;
    });
    this.scene.add(group);
    const seat = core[0].node.getWorldPosition(new THREE.Vector3());
    return {board, units, core, group, planes, w, h, centre, box, turn, seat};
  }

  resize() {
    this.W = Math.max(1, this.host.clientWidth);
    this.H = Math.max(1, this.host.clientHeight);
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, MAX_DPR));
    this.renderer.setSize(this.W, this.H, false);
    this.camera.aspect = this.W / this.H;
  }

  get isReady() {
    return this.ready;
  }

  /** The camera framing of one chapter. */
  private key(name: 'top' | 'stack' | 'fc' | 'esc' | 'rx' | 'cover', liftFc = 0): CamKey | null {
    const fc = this.stacks.find((s) => s.board.role === 'fc');
    const tanHalf = (fov: number) => Math.tan(THREE.MathUtils.degToRad(fov) / 2);
    const fitDist = (r: number, fov: number, fill: number) => {
      const t = tanHalf(fov);
      return r / (fill * t * Math.min(1, this.camera.aspect));
    };
    if (name === 'top') {
      if (!fc) return null;
      const fov = 14;
      // Straight down, turned so the export reads upright, at the size the
      // drawing's outline had on screen.
      const yaw = Math.PI / 2 - fc.turn;
      const dist = (fc.w * this.H) / (2 * this.topSize * tanHalf(fov));
      return {target: fc.centre.clone(), dist, yaw, pitch: Math.PI / 2 - 1e-4, fov, sx: 0, sy: 0};
    }
    if (name === 'stack' && fc) {
      const r = Math.hypot(fc.w, fc.h) / 2;
      return {target: fc.centre.clone().add(new THREE.Vector3(0, r * 0.05, 0)), dist: fitDist(r * 1.25, 18, 0.62), yaw: Math.PI / 2 - fc.turn - 0.55, pitch: 0.62, fov: 18, sx: 0.3, sy: -0.02};
    }
    if (name === 'fc' && fc) {
      const r = Math.hypot(fc.w, fc.h) / 2;
      return {target: fc.centre.clone(), dist: fitDist(r, 16, 0.62), yaw: Math.PI / 2 - fc.turn - 0.8, pitch: 0.78, fov: 16, sx: 0.32, sy: 0};
    }
    if (name === 'esc' || name === 'rx') {
      const s = this.stacks.find((x) => x.board.role === name);
      if (!s) return null;
      const r = Math.hypot(s.w, s.h) / 2;
      const target = s.centre.clone();
      // Frame the ESC with the lifted FC just above it.
      if (name === 'esc') target.y += r * 0.45 * liftFc;
      return {
        target,
        dist: fitDist(name === 'esc' ? r * 1.35 : r * 1.1, 16, name === 'esc' ? 0.62 : 0.58),
        // The receiver sits at the back: seen from behind and above, so the
        // stack is not in the foreground.
        yaw: name === 'esc' ? 0.35 : -1.75,
        pitch: name === 'esc' ? 0.42 : 0.95,
        fov: 16,
        sx: 0.32,
        sy: 0,
      };
    }
    if (name === 'cover') {
      return {target: this.droneCentre.clone(), dist: fitDist(this.droneRadius, 24, 0.8), yaw: 2.58 - COVER_TURN, pitch: 0.62, fov: 24, sx: 0, sy: -0.015};
    }
    return null;
  }

  private camAt(ph: number): CamKey | null {
    // Keyframes in playhead units; between them the camera moves on the
    // page's step curve, with an ease into the first move off the drawing.
    const lift = this.fcLift(ph);
    const keys: Array<[number, CamKey | null]> = [
      [CH.copper - 0.36, this.key('top')],
      [CH.copper, this.key('stack')],
      [CH.fc, this.key('fc')],
      [CH.esc, this.key('esc', lift)],
      [CH.rx, this.key('rx')],
      [CH.cover, this.key('cover')],
    ];
    const valid = keys.filter((k): k is [number, CamKey] => Boolean(k[1]));
    if (!valid.length) return null;
    if (ph <= valid[0][0]) return valid[0][1];
    for (let i = 0; i < valid.length - 1; i++) {
      const [a, A] = valid[i];
      const [b, B] = valid[i + 1];
      if (ph > b) continue;
      let t = (ph - a) / (b - a);
      // Off the drawing the camera starts from rest; chapter moves already
      // ride the step's own curve.
      if (i === 0) t = ease.inQuad(t);
      // Into the cover the camera backs out early, before the parts fly in,
      // so nothing passes through the lens.
      const td = b === CH.cover ? 1 - (1 - t) ** 2 : t;
      const sep = Math.min(1, A.target.distanceTo(B.target) / Math.max(1e-6, this.droneRadius * 0.6));
      const arc = Math.sin(Math.PI * t);
      const yawDelta = Math.atan2(Math.sin(B.yaw - A.yaw), Math.cos(B.yaw - A.yaw));
      return {
        target: A.target.clone().lerp(B.target, td),
        dist: Math.exp(THREE.MathUtils.lerp(Math.log(A.dist), Math.log(B.dist), td)) * (1 + 0.35 * arc * sep * (b === CH.cover ? 0 : 1)),
        yaw: A.yaw + yawDelta * t,
        pitch: THREE.MathUtils.lerp(A.pitch, B.pitch, t) + 0.08 * arc * sep,
        fov: THREE.MathUtils.lerp(A.fov, B.fov, t),
        sx: THREE.MathUtils.lerp(A.sx, B.sx, t),
        sy: THREE.MathUtils.lerp(A.sy, B.sy, t),
      };
    }
    return valid[valid.length - 1][1];
  }

  /** How far the FC lifts off the ESC (0..1) while the ESC is shown. */
  private fcLift(ph: number) {
    return smoother(span(ph, CH.fc + 0.05, CH.fc + 0.6)) * (1 - smoother(span(ph, CH.esc + 0.05, CH.esc + 0.6)));
  }

  /** Copper spread (0 flat .. 1 apart), brightness and mesh state per board. */
  private copperAt(role: string, ph: number) {
    if (role === 'fc') {
      const rise = smoother(span(ph, CH.copper - 0.36, CH.copper));
      const fuse = smoother(span(ph, CH.copper + 0.05, CH.copper + 0.5));
      const spread = rise * (1 - fuse);
      const meet = CH.copper + 0.5;
      const flash = Math.exp(-(((ph - meet) / 0.06) ** 2));
      const on = span(ph, CH.copper - 0.5, CH.copper - 0.42);
      const off = 1 - span(ph, meet, meet + 0.3);
      // Flat and top-down at the hand-off only the top layer shows, so it
      // matches the outline the drawing left; the rest appear as they rise.
      return {spread, on: on * off, inner: Math.min(1, rise * 1.4), flash, mesh: ph >= meet};
    }
    const at = role === 'esc' ? CH.esc : CH.rx;
    const start = at - 0.88;
    const rise = smoother(span(ph, start + 0.08, start + 0.4));
    const fuse = smoother(span(ph, start + 0.44, at - 0.3));
    const meet = at - 0.3;
    const flash = Math.exp(-(((ph - meet) / 0.06) ** 2));
    const on = span(ph, start, start + 0.12) * (1 - span(ph, meet, meet + 0.24));
    return {spread: rise * (1 - fuse), on, inner: 1, flash, mesh: ph >= meet};
  }

  /** Screen positions of the active stack's layer edges, for the labels. */
  labels: LabelPoint[] = COPPER.map(() => ({x: 0, y: 0, visible: false}));

  render(ph: number) {
    const cam = this.camAt(ph);
    if (!cam) {
      this.renderer.clear();
      return;
    }
    const {camera} = this;
    const cp = Math.cos(cam.pitch);
    camera.position.set(
      cam.target.x + cp * Math.cos(cam.yaw) * cam.dist,
      cam.target.y + Math.sin(cam.pitch) * cam.dist,
      cam.target.z + cp * Math.sin(cam.yaw) * cam.dist,
    );
    camera.up.set(0, 1, 0);
    camera.lookAt(cam.target);
    camera.fov = cam.fov;
    camera.setViewOffset(this.W, this.H, (-cam.sx * this.W) / 2, (cam.sy * this.H) / 2, this.W, this.H);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();

    const tmp = new THREE.Vector3();
    this.pivot.rotation.y = COVER_TURN * smoother(span(ph, CH.rx + 0.1, CH.cover));
    this.pivot.updateMatrixWorld(true);
    const lift = this.fcLift(ph);
    for (const s of this.stacks) {
      const c = this.copperAt(s.board.role, ph);
      for (const u of s.units) {
        // The receiver's antenna lead waits for the assembly: in the close-up
        // it would cut across the lens.
        u.node.visible = c.mesh && (u.kind !== 'rxant' || ph > CH.rx + 0.3);
        u.node.position.copy(u.base);
        if (s.board.role === 'fc' && lift > 0) u.node.position.add(offsetAt(u.moves, 0.32 * lift, tmp));
      }
      const gap = Math.max(s.w, s.h) * 0.16;
      // The copper follows its board when the board lifts.
      this.asm?.world.updateMatrixWorld(true);
      const now = s.core[0].node.getWorldPosition(tmp);
      s.group.position.copy(s.centre).add(now.sub(s.seat));
      s.planes.forEach((p, i) => {
        const top = s.board.mirror ? COPPER.length - 1 - i : i;
        p.position.z = 0;
        p.position.y = (COPPER.length / 2 - 0.5 - top) * gap * c.spread + s.h * 0.0;
        const base = i === 0 ? 0.95 : 0.6 * c.inner;
        const o = c.on * base * (1 + 1.6 * c.flash);
        p.material.uniforms.opacity.value = o;
        // At the fuse the copper floods solid for a moment, then gives way.
        p.material.uniforms.fill.value = 0.1 + 0.5 * c.flash;
        p.visible = o > 0.004;
      });
    }

    // Everything else flies home over the last chapter in build order: the
    // frame, its hardware and side plates, the motors, the props, the video
    // system. Each group eases in as one, its parts a touch staggered.
    // The camera has backed out before the first part moves (the step's
    // quick start covers that); the groups land on its long landing.
    const t0 = CH.rx + 0.4;
    const G = [0, 0.1, 0.2, 0.28, 0.33];
    for (const [u, a] of this.arrival) {
      const start = t0 + G[a.g] + 0.03 * a.k;
      const q = smoother(span(ph, start, Math.min(CH.cover, start + 0.24)));
      u.node.visible = ph > start;
      u.node.position.copy(u.base).add(offsetAt(u.moves, 1 - q, tmp));
    }

    // Layer labels follow the FC stack in the copper chapter.
    const fc = this.stacks.find((s) => s.board.role === 'fc');
    if (fc) {
      fc.group.updateMatrixWorld(true);
      fc.planes.forEach((p, i) => {
        const v = new THREE.Vector3(fc.w / 2, fc.h / 2, 0).applyMatrix4(p.matrixWorld).project(camera);
        this.labels[i] = {x: ((v.x + 1) / 2) * this.W, y: ((1 - v.y) / 2) * this.H, visible: p.visible};
      });
    }
    this.renderer.render(this.scene, camera);
  }

  dispose() {
    this.controller.abort();
    for (const d of this.disposers) d();
    for (const t of this.textures) t.dispose();
    for (const s of this.stacks) {
      for (const p of s.planes) {
        p.geometry.dispose();
        p.material.dispose();
      }
    }
    this.asm?.dispose();
    this.renderer.setAnimationLoop(null);
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
  }
}
