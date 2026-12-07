import * as THREE from 'three';
import {loadAssembly, spinPart, type Assembly, type Rotor, type Unit} from '~/components/hero/assets';
import {dressStudio} from '~/components/hero/studio';
import {LAST, LEG_STOP, STOPS, isStory, stopIndex, type Leg, type SceneClass, type StopDef} from '../story';
import {boardData, type BoardRole} from '../content';
import {manifest, stopFor, type DroneManifest} from '../drones';
import {ChipLayer} from './chips';
import {HeadPoints, SignalLines, type Track} from './glow';
import {TraceLayer} from './traces';
import {TRACES, type TraceGroup} from '../data/traces';
import {bellPerStep, commutationRate, COMMUTATION, manoeuvre, MANOEUVRE_END, MAX_RATE, phaseState} from './motion';
import {WheelGestures} from './gesture';
import {clamp01, damp, easeInOut, lerpAngle, smooth} from './util';
import {createXray} from './xray';

/*
 * The film. The drone stays assembled; scroll walks the stops in story.ts.
 * Off the brand cover a sweep from the nose back turns carbon, motors and
 * props to glass; the boards stay lit inside and the signal runs through
 * them as light, from the antenna tip to the motor windings, lighting each
 * chip as it reaches it. Three moments go to chip level: the gyro (the quad
 * rolls and pitches, the IMU inset shows the proof masses), the ESC (6-step
 * commutation: gate driver, MOSFETs, phase wires and the bell in step) and
 * the props.
 *
 * Everything scroll scrubs is a function of the playhead, eased by critically
 * damped springs. Arrival business plays once and comes to rest; when nothing
 * moves, nothing renders (the loop stops itself).
 */

const MAX_DPR = 1.75;
const KIT = stopIndex('kit');
/** Fastest step rate the inset and the followed channel's MOSFETs show (steps per second). */
const SHOWN_MAX = 6;
/** The entrance: seconds, the start exposure, how much farther back and lower (rad) it starts, the moving key's peak. */
const INTRO = {duration: 2.0, exposure0: 0.16, back: 0.1, low: 0.07, key: 3.2};
/** Pixels around the end of the film still read as "at the fly stop" (WebKit leaves scroll a few px off). */
const END_BAND = 12;
/** The elements whose styles read the film's progress variables. */
const VAR_TARGETS = '.film-open, .film-kit, .film-end, .hf-fly, .hf-fly-bg, .hf-canvas, .hf-backdrop';
/** Pulse runs per leg when a stop is reached (then the leg rests lit). */
const UP = new THREE.Vector3(0, 1, 0);
const GOLD = new THREE.Color('#fbb600');
/** Extra prop clocking per drone (rad): keeps the cover's near blade off the picker. */
const PROP_CLOCK: Record<string, number> = {od3: 1.15};

/** Signal levels: legs ahead of the story wait faintly, legs behind stay lit. */
const LEVEL = {ahead: 0.12, past: 0.42, active: 1};
/** When each leg's pulse runs after arriving (seconds); runs repeat `runs` times. */
type Sched = {at: number; dur: number; stagger?: number; runs?: number; laps?: number};
const SCHED: Partial<Record<Leg, Sched>> = {
  ant: {at: 0.35, dur: 1.1},
  rx: {at: 1.35, dur: 0.8},
  crsf: {at: 0.25, dur: 1.5},
  loop: {at: 0.2, dur: 1.4, laps: 1, runs: 2},
  dshot: {at: 0.25, dur: 1.1, stagger: 0.07},
  drive: {at: 0.1, dur: 0.5},
};
const RUN_GAP = 1.1;
/** Which legs of the story light a group of copper nets (the first one the stop runs wins). */
const LEGS_OF: Record<TraceGroup, Leg[]> = {
  'rx-rf': ['ant'],
  'rx-uart': ['rx', 'crsf'],
  'fc-crsf': ['crsf'],
  'fc-imu-spi': ['loop'],
  'fc-imu-int': ['loop'],
  'fc-dshot': ['dshot'],
  'esc-dshot': ['dshot', 'drive'],
  'esc-pwm': ['drive'],
  'esc-gate': ['drive'],
  'esc-phase': ['phase'],
};
/** At the ESC stop the channels the inset does not follow keep this much light. */
const OTHER_CHANNELS = 0.15;
const DEFAULT_RUNS = 2;

export type EngineHooks = {
  onStop?: (i: number) => void;
  onFailed?: () => void;
  onReady?: () => void;
  /** Each rendered frame: the IMU inset (rates -1..1) while the gyro stop plays. */
  imu?: (t: number, roll: number, pitch: number, yaw: number, on: boolean) => void;
  /** Each rendered frame at the ESC stop: the step shown and whether the display is slowed below the real rate. */
  commutation?: (step: number, slowed: boolean, on: boolean) => void;
  /** Parallax for the backdrop, pixels. */
  parallax?: (x: number, y: number) => void;
  /** Screen positions of the stop's chip labels (null hides them). */
  labels?: (items: ReadonlyArray<{text: string; x: number; y: number}> | null) => void;
};

type Spin = {rotor: Rotor; ch: number; dir: number};

export class Engine {
  readonly renderer: THREE.WebGLRenderer;
  private m: DroneManifest;
  /** The shared stops with this drone's framing applied. */
  private stops: StopDef[];
  private paused = false;
  /** The engine on screen takes the wheel and writes the page's state; a warm one in the background does not. */
  private active = true;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(24, 1, 0.001, 50);
  /** The quad tilts about its centre for the gyro: everything that belongs to it hangs here. */
  private pivot = new THREE.Group();
  private content = new THREE.Group();
  private cleanup: Array<() => void> = [];
  private controller = new AbortController();
  private disposed = false;
  private failed = false;
  private W = 1;
  private H = 1;

  private asm: Assembly | null = null;
  private units: Unit[] = [];
  private ready = false;
  private droneRadius = 0.12;
  private droneCentre = new THREE.Vector3();
  private xray = createXray();
  private lines = new SignalLines();
  private heads = new HeadPoints(48);
  private chips: Partial<Record<BoardRole, ChipLayer>> = {};
  /** The boards' signal copper, lit (the hand-drawn tracks only keep the timing). */
  private traces: Partial<Record<BoardRole, TraceLayer>> = {};
  /** Per track: its leg, order in the leg and the chips it passes (layer, index, u). */
  private legTracks = new Map<Leg, Array<{index: number; ch?: number}>>();
  private trackInfo: Array<{leg: Leg; k: number; ch?: number; phase?: number; hits: Array<{layer: ChipLayer; i: number; u: number}>}> = [];
  private fcUnits: Unit[] = [];
  private liftDist = 0;
  private liftK = 0;
  private liftVel = {v: 0};
  private upP = new THREE.Vector3(0, 0, 1);
  private parentScale = 1;
  private spins: Spin[] = [];
  /** Focus channel (the motor nearest the camera at the ESC stop). */
  private focusCh = 0;
  private discs: Array<{mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial}> = [];
  private propMeshes: THREE.Mesh[] = [];
  private rings: THREE.Mesh[] = [];
  private ringRoot = new THREE.Vector3();
  private antTip = new THREE.Vector3();
  private disposables: Array<{dispose(): void}> = [];

  // playhead
  private secTop = 0;
  private vh = 1;
  private pos = 0;
  private posVel = {v: 0};
  private seeded = false;
  private stepTo: number | null = null;
  private gestures = new WheelGestures();

  // loop
  private running = false;
  private dirtyFrame = true;
  private last = 0;
  private clock = 0;
  private lastStop = -1;
  private arrived = -1;
  private arrivedAt = 0;
  // motors: commutation steps integrated over time, per channel
  private elec = [0, 0, 0, 0];
  private rate = 0;
  private propClock: number;
  private discAmt = 0;
  private discVel = {v: 0};
  private att = {roll: 0, pitch: 0, rollRate: 0, pitchRate: 0};
  private attNow = {roll: 0, pitch: 0};
  private attVel = {r: {v: 0}, p: {v: 0}};
  private frames: Array<{target: THREE.Vector3; box: THREE.Vector3[]}> = [];
  private cam = {target: new THREE.Vector3(), pos: new THREE.Vector3(), fov: 24, sx: 0, sy: 0};
  private want = {target: new THREE.Vector3(), pos: new THREE.Vector3(), fov: 24, sx: 0, sy: 0};
  private camVel = Array.from({length: 9}, () => ({v: 0}));
  private camSeeded = false;
  private lean = {x: 0, y: 0, tx: 0, ty: 0};
  private tmp = new THREE.Vector3();
  private tmp2 = new THREE.Vector3();

  constructor(
    private host: HTMLElement,
    private section: HTMLElement,
    private model: string,
    private hooks: EngineHooks,
  ) {
    this.m = manifest(model);
    this.stops = STOPS.map((s) => stopFor(this.m, s));
    this.propClock = Math.PI / 3 - 0.45 + (this.m.propClock ?? 0);
    const r = new THREE.WebGLRenderer({antialias: true, alpha: true, powerPreference: 'high-performance'});
    // No shader-log reads on a program's first use: they force a synchronous link
    // wait in the middle of the first move. Compile errors still show in dev tools.
    r.debug.checkShaderErrors = false;
    this.renderer = r;
    r.setPixelRatio(Math.min(devicePixelRatio, MAX_DPR));
    r.domElement.style.display = 'block';
    r.domElement.style.opacity = '0';
    r.domElement.style.transition = 'opacity 0.6s ease';
    host.append(r.domElement);
    const lost = (e: Event) => {
      e.preventDefault();
      this.fail('webgl context lost');
    };
    r.domElement.addEventListener('webglcontextlost', lost);
    this.cleanup.push(() => r.domElement.removeEventListener('webglcontextlost', lost));
    const studio = dressStudio(r, this.scene);
    this.cleanup.push(() => studio.dispose());
    // The entrance's moving key: in the scene from the start at zero, so
    // lighting it never changes the light count (no program relinks).
    this.sweep.intensity = 0;
    this.scene.add(this.sweep, this.sweep.target);
    this.scene.add(this.pivot);
    this.pivot.add(this.content);
    // The tracks are not drawn: they keep the pulse timing; the light is on the boards' copper.

    const on = <K extends keyof WindowEventMap>(type: K, fn: (e: WindowEventMap[K]) => void, opts?: AddEventListenerOptions) => {
      addEventListener(type, fn as EventListener, opts);
      this.cleanup.push(() => removeEventListener(type, fn as EventListener));
    };
    on('scroll', () => {
      if (scrollY > this.secTop + LAST * this.vh + 10) this.fromBelow = true;
      if (this.stepTo !== null && Math.abs(scrollY - (this.secTop + this.stepTo * this.vh)) < 2) this.stepTo = null;
      this.wake();
    }, {passive: true});
    on('wheel', (e) => this.onWheel(e), {passive: false});
    on('keydown', (e) => this.onKey(e));
    on('pointermove', (e) => {
      this.lean.tx = (e.clientX / innerWidth) * 2 - 1;
      this.lean.ty = (e.clientY / innerHeight) * 2 - 1;
      this.wake();
    }, {passive: true});
    // Hidden tab: no frames at all.
    const vis = () => (document.hidden ? this.sleep() : this.wake());
    document.addEventListener('visibilitychange', vis);
    this.cleanup.push(() => document.removeEventListener('visibilitychange', vis));
    const ro = new ResizeObserver(() => this.resize());
    ro.observe(host);
    const roPage = new ResizeObserver(() => {
      this.measure();
      this.wake();
    });
    roPage.observe(document.body);
    this.cleanup.push(() => {
      ro.disconnect();
      roPage.disconnect();
    });
    this.measure();
    this.resize();
    void this.load();
  }

  /* ---------------------------------------------------------------- input */

  private measure() {
    this.secTop = this.section.getBoundingClientRect().top + scrollY;
    this.vh = Math.max(1, innerHeight);
  }
  private scrollPos() {
    return Math.min(LAST, Math.max(0, (scrollY - this.secTop) / this.vh));
  }
  private inFilm() {
    return scrollY >= this.secTop - 2 && scrollY <= this.secTop + LAST * this.vh + END_BAND;
  }
  /** A scrollable box under the pointer (the kit's list, the sim) keeps its own wheel. */
  private scrollsItself(t: EventTarget | null, dy: number) {
    for (let n = t as HTMLElement | null; n && n !== this.section; n = n.parentElement) {
      if (n.dataset?.ownWheel !== undefined) return true;
      if (n.scrollHeight > n.clientHeight + 1 && /(auto|scroll)/.test(getComputedStyle(n).overflowY)) {
        if (dy > 0 ? n.scrollTop + n.clientHeight < n.scrollHeight - 1 : n.scrollTop > 0) return true;
      }
    }
    return false;
  }
  /* One wheel gesture, one stop: gesture.ts tells gestures apart by the shape of their deltas. */
  private onWheel(e: WheelEvent) {
    if (e.ctrlKey || this.failed || !this.active) return;
    const dy = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? innerHeight : 1);
    // Below the last stop, with the stage still under the pointer: the page
    // scrolls by the wheel's delta (WebKit will not scroll it for a wheel over
    // the sticky stage), and coming back up lands on the fly stop.
    const flyTop = this.secTop + LAST * this.vh;
    if (dy && scrollY > flyTop + END_BAND && this.section.contains(e.target as Node)) {
      e.preventDefault();
      if (dy < 0 && scrollY + dy <= flyTop + END_BAND) this.landOnFly(e);
      else scrollBy(0, dy);
      return;
    }
    if (!dy || !this.inFilm() || this.scrollsItself(e.target, dy)) return;
    const dir = dy > 0 ? 1 : -1;
    // Coming back up from the page below: the first step lands on the fly stop
    // itself (the page under the hero scrolled freely), not on the stop before it.
    if (this.fromBelow && dir < 0) {
      if (scrollY > flyTop + END_BAND) return;
      e.preventDefault();
      this.landOnFly(e);
      return;
    }
    if (dir > 0 || scrollY < flyTop - END_BAND) this.fromBelow = false;
    const cur = this.stepTo ?? Math.round(this.scrollPos());
    const atEnd = (dir > 0 && cur >= LAST) || (dir < 0 && cur <= 0);
    // Past either end, at (or all but at) that stop: the page scrolls on as usual.
    // Judged on the film position, not on a pending step or an exact pixel:
    // WebKit can leave both a hair off, and the wheel must never be held here.
    if (atEnd && Math.abs(this.scrollPos() - (dir > 0 ? LAST : 0)) < 0.05) {
      this.stepTo = null;
      // Down past the last stop the page scrolls by the wheel's own delta. Done
      // here, not left to the browser: WebKit does not scroll the page for a
      // wheel over the sticky stage, which held the visitor at the fly stop.
      if (dir > 0) {
        e.preventDefault();
        scrollBy(0, dy);
      }
      return;
    }
    e.preventDefault();
    this.gestures.lineMode = e.deltaMode !== 0;
    // The event's own time: when the input happened, not when a busy frame let us see it.
    if (!this.gestures.feed(dy, e.timeStamp || performance.now()) || atEnd) return;
    this.queueStep(dir);
  }

  /**
   * One stop on: from the stop already being moved to, so discrete inputs
   * queue (each notch or key press counts) and the camera carries on into the
   * new target without stopping. Never more than three stops ahead of where
   * the film is, so a held key cannot fly through it.
   */
  private openOn: boolean | null = null;
  private endOn: boolean | null = null;
  /** The section's copy of the progress variables, written only when the film rests. */
  private syncSectionVars() {
    this.varsDirty = true;
  }
  private writeSectionVars() {
    if (!this.varsDirty) return;
    this.varsDirty = false;
    const st = this.section.style;
    st.setProperty('--film-open', this.written[0].toFixed(3));
    st.setProperty('--film-end', this.written[1].toFixed(3));
    st.setProperty('--hf-fly', this.written[2].toFixed(3));
  }
  private varsDirty = false;

  /**
   * Back up from the page below: land exactly on the fly stop (no smooth
   * scroll a few pixels short of it, which WebKit can leave), and let the rest
   * of this burst go, so the next gesture steps on from a clean fly stop.
   */
  private landOnFly(e: WheelEvent) {
    this.fromBelow = false;
    this.stepTo = null;
    this.gestures.lock(e.timeStamp || performance.now());
    scrollTo({top: Math.round(this.secTop + LAST * this.vh), behavior: 'instant'});
  }

  private queueStep(dir: number) {
    const here = Math.round(this.scrollPos());
    const from = this.stepTo ?? here;
    const next = Math.max(0, Math.min(LAST, from + dir, here + 3), here - 3);
    const clamped = Math.max(0, Math.min(LAST, next));
    if (clamped === from) return;
    this.stepTo = clamped;
    scrollTo({top: this.secTop + clamped * this.vh, behavior: 'smooth'});
  }

  private onKey(e: KeyboardEvent) {
    if (this.failed || !this.active || e.altKey || e.ctrlKey || e.metaKey || !this.inFilm()) return;
    const t = e.target as HTMLElement | null;
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    // A held key moves one stop per press: auto-repeat is swallowed (it never
    // queues more stops, and never scrolls the page natively either).
    if (e.repeat && /^(ArrowUp|ArrowDown|PageUp|PageDown| )$/.test(e.key)) {
      e.preventDefault();
      return;
    }
    const dir = e.key === 'ArrowDown' || e.key === 'PageDown' || (e.key === ' ' && !e.shiftKey) ? 1 : e.key === 'ArrowUp' || e.key === 'PageUp' || (e.key === ' ' && e.shiftKey) ? -1 : 0;
    if (!dir) return;
    // A space on a focused button presses it; it does not scroll.
    if (e.key === ' ' && t && /^(BUTTON|A)$/.test(t.tagName)) return;
    const cur = this.stepTo ?? Math.round(this.scrollPos());
    if ((dir > 0 && cur >= LAST) || (dir < 0 && cur <= 0)) return;
    e.preventDefault();
    this.gestures.lock(e.timeStamp || performance.now());
    this.queueStep(dir);
  }

  private resize() {
    this.W = Math.max(1, this.host.clientWidth);
    this.H = Math.max(1, this.host.clientHeight);
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, MAX_DPR));
    this.renderer.setSize(this.W, this.H, false);
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.camera.aspect = this.W / this.H;
    this.camera.updateProjectionMatrix();
    this.measure();
    this.wake();
  }

  /* ------------------------------------------------------------ assembly */

  private async load() {
    try {
      await loadAssembly(this.model, {
        signal: this.controller.signal,
        renderer: this.renderer,
        onStart: (a) => {
          if (this.disposed) return a.dispose();
          this.asm = a;
          this.content.add(a.world);
        },
        onChunk: (landed) => {
          if (this.disposed || !this.asm) return;
          this.units.push(...landed);
          this.asm.world.updateMatrixWorld(true);
          const b = this.boxOf(this.units.map((u) => u.node));
          if (!b.isEmpty()) {
            const s = b.getBoundingSphere(new THREE.Sphere());
            this.droneRadius = s.radius;
            this.camera.near = s.radius / 200;
            this.camera.far = s.radius * 40;
            this.solveFraming();
          }
          this.renderer.domElement.style.opacity = '1';
          this.wake();
        },
      });
    } catch (e) {
      if ((e as Error)?.name === 'AbortError') return;
      this.fail(e);
      return;
    }
    if (this.disposed) return;
    try {
      this.setup();
    } catch (e) {
      this.fail(e);
      return;
    }
    this.ready = true;
    // Compile every variant now (x-ray, glow, chips), so no first sweep stalls a frame.
    const vis = this.setAllVisible();
    void this.renderer
      .compileAsync(this.scene, this.camera)
      .catch(() => {})
      .finally(() => {
        this.uploadAll();
        vis();
        this.rehearse();
        // The framing settled on partial bounds while chunks streamed in: the
        // first visible frame cuts to the final framing (the poster's), never
        // damps out from a closer one.
        this.camSeeded = false;
        for (const x of this.camVel) x.v = 0;
        // After the words have come up (about 0.5 s after navigation).
        this.live = true;
        if (this.intro && !this.introDone && this.scrollPos() < 0.3) this.introT0 = Math.max(performance.now(), 550);
        this.hooks.onReady?.();
        this.wake();
      });
  }

  /**
   * Uploads every texture and vertex buffer now, with one draw of the whole
   * scene into a tiny target, so the first stop that shows a part does not
   * pay for its upload in the middle of a camera move.
   */
  private uploadAll() {
    if (this.disposed) return;
    const r = this.renderer;
    this.scene.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
      for (const mat of Array.isArray(m) ? m : m ? [m] : []) {
        for (const v of Object.values(mat)) if (v instanceof THREE.Texture) r.initTexture(v);
      }
    });
    // Off-frame parts too: no culling for this one draw.
    const culled: THREE.Object3D[] = [];
    this.scene.traverse((o) => {
      if (o.frustumCulled) {
        culled.push(o);
        o.frustumCulled = false;
      }
    });
    // Into the canvas itself, in a 1x1 viewport: a render target would build
    // other program variants (no tone mapping, linear output) and leave the
    // canvas ones to be linked on the first frame of a move.
    const vp = r.getViewport(new THREE.Vector4());
    r.setViewport(0, 0, 1, 1);
    r.render(this.scene, this.camera);
    r.setViewport(vp);
    this.dirtyFrame = true;
    for (const o of culled) o.frustumCulled = true;
  }

  /**
   * Draws every stop's x-ray state once into a 1x1 viewport before the film is
   * shown: the glass and depth variants a stop needs are linked now, not on the
   * first frame of the first move (they were, on the cover to radio move).
   */
  private rehearse() {
    if (this.disposed) return;
    const r = this.renderer;
    const vp = r.getViewport(new THREE.Vector4());
    r.setViewport(0, 0, 1, 1);
    this.lines.visible = true;
    for (const s of this.stops) {
      this.xray.update(s, s, 1, 10);
      // Chip glows and radio rings too, hidden on the cover.
      const undo = this.setAllVisible();
      r.render(this.scene, this.camera);
      undo();
    }
    // Back to where the film is (the cover on a fresh load).
    const i0 = Math.min(LAST - 1, Math.floor(this.pos));
    const f = clamp01(this.pos - i0);
    this.xray.update(this.stops[i0], this.stops[i0 + 1], f, 10);
    // The next frame sets the signal's visibility for the stop the film is on.
    this.lines.visible = false;
    r.setViewport(vp);
    this.dirtyFrame = true;
  }

  /** Makes every mesh visible for a compile pass; returns the undo. */
  private setAllVisible() {
    const hidden: THREE.Object3D[] = [];
    this.scene.traverse((o) => {
      if (!o.visible) {
        hidden.push(o);
        o.visible = true;
      }
    });
    const mats: THREE.Material[] = [];
    this.scene.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.Material | undefined;
      if (m && !m.visible) {
        mats.push(m);
        m.visible = true;
      }
    });
    return () => {
      for (const o of hidden) o.visible = false;
      for (const m of mats) m.visible = false;
    };
  }

  private boxOf(nodes: THREE.Object3D[]) {
    const b = new THREE.Box3();
    for (const n of nodes) b.expandByObject(n);
    return b;
  }
  private byKind(k: string) {
    return this.units.filter((u) => u.kind === k);
  }

  private setup() {
    const asm = this.asm!;
    const parent = this.units[0]?.node.parent;
    if (!parent) throw new Error('empty assembly');
    asm.world.updateMatrixWorld(true);
    const pq = parent.getWorldQuaternion(new THREE.Quaternion()).invert();
    this.parentScale = parent.getWorldScale(new THREE.Vector3()).x || 1;
    this.upP.copy(UP).applyQuaternion(pq).normalize();

    const whole = this.boxOf(this.units.map((u) => u.node));
    const sphere = whole.getBoundingSphere(new THREE.Sphere());
    this.droneRadius = sphere.radius;
    this.droneCentre.copy(sphere.center);
    this.camera.near = sphere.radius / 200;
    this.camera.far = sphere.radius * 40;
    // The quad tilts about its own centre.
    this.pivot.position.copy(sphere.center);
    this.content.position.copy(sphere.center).negate();
    this.xray.setSweep(whole);
    this.xray.setNear(sphere.radius * 0.35, sphere.radius * 1.3);

    // Materials: each mesh to its class's x-ray variant; glass twins for shell, motor, prop.
    // The motor the ESC stop follows, chosen before the materials are dressed.
    const fs = this.stops.find((s) => s.focus);
    const focusNode = fs ? this.select(fs.focus!, fs)[0] : undefined;
    const focusMotor = this.units.find((u) => u.node === focusNode);
    const classOf = (u: Unit): SceneClass => {
      switch (u.kind) {
        case 'fc':
        case 'esc':
        case 'rx':
          return u.kind;
        case 'motor':
          return u === focusMotor ? 'focus' : 'motor';
        case 'prop':
        case 'propnut':
          return 'prop';
        default:
          return 'shell';
      }
    };
    for (const u of this.units) this.xray.dress(u.node, classOf(u), (m) => classOf(u) === 'prop' && this.propMeshes.push(m));

    // Boards and their chips (placed while every node is seated).
    // Each role's board is the unit the manifest names (an all-in-one carries two roles).
    const board = (role: BoardRole) => this.units.find((u) => u.kind === this.m.boards[role].unit);
    for (const role of ['rx', 'fc', 'esc'] as const) {
      const u = board(role);
      if (!u) continue;
      const data = boardData(this.model, role);
      const layer = new ChipLayer(data, u.node);
      this.chips[role] = layer;
      this.disposables.push(layer);
      // The phase nets are mostly pours (not extracted): their pads and stubs light, no pulse runs across.
      const copper = new TraceLayer(TRACES[this.m.id][role], data.place, data.chips, u.node, {noPulse: ['esc-phase']});
      this.traces[role] = copper;
      this.disposables.push(copper);
    }
    this.fcUnits = asm.groups.fc?.map((id) => asm.units.get(id)).filter((u): u is Unit => Boolean(u)) ?? this.byKind('fc');
    const escU = board('esc');
    // A stacked FC lifts off its ESC to show the DShot wires; one board carrying both does not.
    if (escU && board('fc') !== escU) {
      const s = this.boxOf([escU.node]).getSize(new THREE.Vector3());
      this.liftDist = Math.max(s.x, s.z) * 0.42;
    }
    asm.world.updateMatrixWorld(true);
    this.buildPath();
    this.buildMotors();
    this.solveFraming();
  }

  /* ------------------------------------------------------------- the path */

  private buildPath() {
    const {rx, fc, esc} = this.chips;
    if (!rx || !fc || !esc) return;
    const R = this.droneRadius;
    const W = (layer: ChipLayer, ref: string) => {
      const i = layer.index(ref);
      return i < 0 ? null : layer.worldOf(i, new THREE.Vector3());
    };
    const role = (layer: ChipLayer, g: string) => layer.chips.findIndex((c) => c.group === g);
    const at = (layer: ChipLayer, i: number) => layer.worldOf(i, new THREE.Vector3());
    const add = (leg: Leg, k: number, pts: Array<THREE.Vector3 | null>, opts: Parameters<SignalLines['add']>[1] = {}, extra: {ch?: number; phase?: number} = {}) => {
      const p = pts.filter((x): x is THREE.Vector3 => Boolean(x));
      const t = this.lines.add(p, opts);
      if (t) this.trackInfo[t.index] = {leg, k, ...extra, hits: []};
      return t;
    };
    const hit = (t: Track | null, layer: ChipLayer, i: number) => {
      if (!t || i < 0) return;
      // Nearest parameter along the track to the chip.
      const p = layer.worldOf(i, this.tmp);
      let best = 0;
      let bd = Infinity;
      for (let s = 0; s <= 120; s++) {
        const u = s / 120;
        t.curve.getPointAt(u, this.tmp2);
        const d = this.tmp2.distanceToSquared(p);
        if (d < bd) {
          bd = d;
          best = u;
        }
      }
      this.trackInfo[t.index].hits.push({layer, i, u: best});
    };

    const radio = role(rx, 'radio');
    const rxMcu = rx.chips.findIndex((c) => c.group === 'mcu');
    const P = this.m.path;
    const ufl = rx.index(P.antenna);
    const txPad = rx.index(P.rxTx);
    const fcMcu = role(fc, 'mcu');
    const imu = role(fc, 'imu');
    const fcRx = fc.index(P.fcRx);
    const escConn = esc.chips.findIndex((c) => c.group === 'fc-link');
    const fcConn = fc.index(P.fcEsc);

    // Antenna: its farthest point from the receiver is the tip.
    const rxBox = this.boxOf([rx.node]);
    const rxC = rxBox.getCenter(new THREE.Vector3());
    const ant = this.byKind('rxant');
    let tip = rxC.clone();
    let base = rxC.clone();
    if (ant.length) {
      let far = -1;
      let near = Infinity;
      const v = new THREE.Vector3();
      for (const a of ant)
        a.node.traverse((o) => {
          if (!(o instanceof THREE.Mesh)) return;
          const pa = o.geometry.attributes.position;
          for (let i = 0; i < pa.count; i += 3) {
            v.fromBufferAttribute(pa, i).applyMatrix4(o.matrixWorld);
            const d = v.distanceTo(rxC);
            if (d > far) {
              far = d;
              tip = v.clone();
            }
            if (d < near) {
              near = d;
              base = v.clone();
            }
          }
        });
    }
    this.antTip.copy(tip);
    const uflP = ufl >= 0 ? at(rx, ufl) : base;
    this.ringRoot.copy(tip);
    // On-board hops run thinner than the wires between boards: a board close-up stays clean.
    const tAnt = add('ant', 0, [tip, tip.clone().lerp(base, 0.5), base, uflP, radio >= 0 ? at(rx, radio) : rxC], {width: 0.5});
    hit(tAnt, rx, ufl);
    hit(tAnt, rx, radio);
    const tRx = add('rx', 0, [radio >= 0 ? at(rx, radio) : rxC, rxMcu >= 0 ? at(rx, rxMcu) : rxC, txPad >= 0 ? at(rx, txPad) : rxC], {width: 0.55});
    hit(tRx, rx, rxMcu);
    hit(tRx, rx, txPad);

    // CRSF: off the receiver's TX pad, up and over onto the FC's UART pad, along to the MCU.
    const fcBox = this.boxOf([fc.node]);
    const fcTop = fcBox.max.y;
    const s0 = txPad >= 0 ? at(rx, txPad) : rxC;
    const s1 = s0.clone().setY(Math.max(s0.y, fcTop) + R * 0.05);
    const e0 = fcRx >= 0 ? at(fc, fcRx) : fcBox.getCenter(new THREE.Vector3()).setY(fcTop);
    const mid = s1.clone().lerp(e0, 0.5).setY(Math.max(s1.y, e0.y) + R * 0.035);
    const mcuP = fcMcu >= 0 ? at(fc, fcMcu) : fcBox.getCenter(new THREE.Vector3());
    const tCrsf = add('crsf', 0, [s0, s1, mid, e0.clone().setY(e0.y + R * 0.01), e0, e0.clone().lerp(mcuP, 0.5), mcuP], {liftA: 0, liftB: 1, liftFrom: 0.5, liftTo: 0.66});
    hit(tCrsf, fc, fcRx);
    hit(tCrsf, fc, fcMcu);

    // The loop: MCU to IMU and back, round both.
    if (fcMcu >= 0 && imu >= 0) {
      const a = at(fc, fcMcu);
      const b = at(fc, imu);
      const ab = b.clone().sub(a);
      const side = new THREE.Vector3().crossVectors(ab, UP).normalize().multiplyScalar(Math.max(ab.length() * 0.35, R * 0.02));
      const up = R * 0.004;
      const pts = [a.clone().addScaledVector(UP, up), a.clone().lerp(b, 0.5).add(side).addScaledVector(UP, up), b.clone().addScaledVector(UP, up), a.clone().lerp(b, 0.5).sub(side).addScaledVector(UP, up)];
      const tLoop = add('loop', 0, pts, {closed: true, liftA: 1, liftB: 1, width: 0.9});
      hit(tLoop, fc, imu);
      hit(tLoop, fc, fcMcu);
    }

    // DShot: MCU to each motor pad, down through the connector to that channel's AT32F421.
    const escMcus = esc.chips.map((c, i) => ({c, i})).filter(({c}) => c.group === 'mcu');
    const escConnP = escConn >= 0 ? at(esc, escConn) : null;
    const fcConnP = fcConn >= 0 ? at(fc, fcConn) : null;
    escMcus.forEach(({c, i}) => {
      const ch = c.channel ?? 1;
      // The real path: four parallel lines from the FC's 8-pin JST SH connector to
      // the ESC's, one per motor signal, a pin pitch apart. The FC end rides the lift.
      const a0 = fcConnP ?? mcuP;
      const b0 = escConnP ?? at(esc, i);
      const across = new THREE.Vector3().crossVectors(UP, mcuP.clone().sub(a0).setY(0)).normalize();
      const off = (ch - 2.5) * R * 0.005;
      const a1 = a0.clone().addScaledVector(across, off);
      const b1 = b0.clone().addScaledVector(across, off);
      const t = add('dshot', ch - 1, [a1, a1.clone().lerp(b1, 0.5), b1], {liftA: 1, liftB: 0, liftFrom: 0, liftTo: 1, width: 0.7}, {ch});
      hit(t, fc, fcConn);
      hit(t, esc, escConn);
    });

    // Drive: each MCU to its gate driver.
    for (const {c, i} of escMcus) {
      const d = esc.chips.findIndex((x) => x.group === 'gate-driver' && x.channel === c.channel);
      if (d < 0) continue;
      const t = add('drive', (c.channel ?? 1) - 1, [at(esc, i), at(esc, i).lerp(at(esc, d), 0.5).addScaledVector(UP, -R * 0.004), at(esc, d)], {width: 0.8}, {ch: c.channel});
      hit(t, esc, d);
    }
  }

  /* ---------------------------------------------- motors, phases, props */

  private buildMotors() {
    const asm = this.asm!;
    const esc = this.chips.esc;
    const rotors = asm.rotors ?? [];
    const motors = this.byKind('motor');
    const R = this.droneRadius;
    const motorBox = new Map(motors.map((m) => [m, this.boxOf([m.node])]));
    const escBox = esc ? this.boxOf([esc.node]) : new THREE.Box3();
    // Channel of each motor: the channel whose phase pads sit nearest it.
    const chOfMotor = new Map<Unit, number>();
    if (esc) {
      const padCentre = [1, 2, 3, 4].map((ch) => {
        const ps = esc.chips.map((c, i) => ({c, i})).filter(({c}) => c.group === 'motor-pad' && c.channel === ch);
        const v = new THREE.Vector3();
        for (const p of ps) v.add(esc.worldOf(p.i, this.tmp));
        return ps.length ? v.divideScalar(ps.length) : null;
      });
      const free = new Set(motors);
      padCentre.forEach((pc, k) => {
        if (!pc) return;
        let best: Unit | null = null;
        for (const m of free) if (!best || motorBox.get(m)!.getCenter(this.tmp).distanceTo(pc) < motorBox.get(best)!.getCenter(this.tmp2).distanceTo(pc)) best = m;
        if (best) {
          chOfMotor.set(best, k + 1);
          free.delete(best);
        }
      });
    }
    // Phase wires: from each phase pad out along the arm to its motor.
    for (const m of motors) {
      const ch = chOfMotor.get(m);
      if (!esc || !ch) continue;
      const mb = motorBox.get(m)!;
      const e = mb.getCenter(new THREE.Vector3()).setY(mb.min.y + (mb.max.y - mb.min.y) * 0.3);
      const armY = Math.min(escBox.min.y, e.y);
      for (let ph = 0; ph < 3; ph++) {
        const pi = esc.chips.findIndex((c) => c.group === 'motor-pad' && c.channel === ch && c.phase === 'ABC'[ph]);
        if (pi < 0) continue;
        const s = esc.worldOf(pi, new THREE.Vector3());
        const dir = e.clone().sub(s).setY(0).normalize();
        const side = new THREE.Vector3().crossVectors(UP, dir).normalize();
        const o = (ph - 1) * R * 0.009;
        const p1 = s.clone().addScaledVector(dir, R * 0.03).setY(armY).addScaledVector(side, o * 0.5);
        const p2 = s.clone().lerp(e, 0.8).setY(armY).addScaledVector(side, o);
        const p3 = e.clone().addScaledVector(side, o * 0.6);
        const t = this.lines.add([s, p1, p2, p3], {width: 0.75});
        if (t) this.trackInfo[t.index] = {leg: 'phase', k: (ch - 1) * 3 + ph, ch, phase: ph, hits: []};
      }
    }
    this.lines.build(R * 0.0015);
    this.trackInfo.forEach((info, index) => {
      if (!info) return;
      const list = this.legTracks.get(info.leg) ?? [];
      if (!list.some((x) => x.ch === info.ch)) list.push({index, ch: info.ch});
      this.legTracks.set(info.leg, list);
    });
    this.heads.setScale(R * 0.04, this.H, this.camera.fov);

    // Spin groups: everything on a shaft turns together (bell, prop, nut).
    for (const r of rotors) this.spins.push({rotor: r, ch: (chOfMotor.get(r.motor) ?? 1) - 1, dir: r.dir});

    // Blur discs, flat on each prop's plane, sized to its sweep.
    const discTex = (() => {
      const c = document.createElement('canvas');
      c.width = c.height = 128;
      const g = c.getContext('2d')!;
      const grad = g.createRadialGradient(64, 64, 8, 64, 64, 64);
      grad.addColorStop(0, 'rgba(200,198,192,0.22)');
      grad.addColorStop(0.55, 'rgba(210,208,202,0.32)');
      grad.addColorStop(0.9, 'rgba(210,208,202,0.2)');
      grad.addColorStop(0.98, 'rgba(210,208,202,0)');
      g.fillStyle = grad;
      g.fillRect(0, 0, 128, 128);
      const t = new THREE.CanvasTexture(c);
      t.colorSpace = THREE.SRGBColorSpace;
      return t;
    })();
    const discGeo = new THREE.CircleGeometry(1, 64);
    this.disposables.push(discTex, discGeo);
    for (const p of this.byKind('prop')) {
      const pb = this.boxOf([p.node]);
      const ps = pb.getSize(new THREE.Vector3());
      const nearest = motors.reduce<Unit | null>((b, m) => (!b || motorBox.get(m)!.getCenter(this.tmp).distanceTo(pb.getCenter(this.tmp2)) < motorBox.get(b)!.getCenter(this.tmp).distanceTo(pb.getCenter(this.tmp2)) ? m : b), null);
      const c = nearest ? motorBox.get(nearest)!.getCenter(new THREE.Vector3()) : pb.getCenter(new THREE.Vector3());
      const mat = new THREE.MeshBasicMaterial({map: discTex, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide});
      const disc = new THREE.Mesh(discGeo, mat);
      disc.rotation.x = -Math.PI / 2;
      disc.position.set(c.x, pb.getCenter(this.tmp).y, c.z);
      disc.scale.setScalar(Math.max(ps.x, ps.z) * 0.51);
      disc.visible = false;
      disc.renderOrder = 3;
      this.content.add(disc);
      this.discs.push({mesh: disc, mat});
      this.disposables.push(mat);
    }

    // Radio waves: rings closing on the antenna tip.
    const ringGeo = new THREE.RingGeometry(0.985, 1, 128);
    this.disposables.push(ringGeo);
    for (let i = 0; i < 2; i++) {
      const mat = new THREE.MeshBasicMaterial({color: GOLD, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthTest: false, depthWrite: false, side: THREE.DoubleSide});
      const ring = new THREE.Mesh(ringGeo, mat);
      ring.renderOrder = 24;
      ring.visible = false;
      ring.position.copy(this.ringRoot);
      this.content.add(ring);
      this.rings.push(ring);
      this.disposables.push(mat);
    }
  }

  /* -------------------------------------------------------------- framing */

  private rxUnits: Array<{node: THREE.Object3D}> | null = null;
  private applyLift(k: number) {
    // Lifted far (the ESC stop sends the FC up and away), it leaves the scene:
    // no ghost board at the edge of the frame.
    for (const u of this.fcUnits) {
      u.node.position.copy(u.base).addScaledVector(this.upP, (this.liftDist * k) / this.parentScale);
      u.node.visible = k < 4;
    }
    if (!this.rxUnits?.length) this.rxUnits = this.byKind('rx');
    // The receiver only where it belongs: on stops that light it, or show the whole drone.
    const lit = this.stops[Math.round(this.pos)]?.lit;
    const rxOn = k < 4 && (!lit || lit.includes('rx'));
    for (const u of this.rxUnits) u.node.visible = rxOn;
  }
  private select(sel: string, s: StopDef): THREE.Object3D[] {
    const [type, name] = sel.split(':');
    if (type === 'kind') return this.byKind(name).map((u) => u.node);
    if (type === 'motor' && name === 'side') {
      // The motor the ESC stop follows: behind the ESC and to the screen's
      // right, so its phase wires run up and away from the lit MOSFETs
      // instead of a bell filling the foreground.
      const camDir = new THREE.Vector3(Math.cos(s.yaw), 0, Math.sin(s.yaw));
      const right = new THREE.Vector3(Math.sin(s.yaw), 0, -Math.cos(s.yaw));
      let best: Unit | null = null;
      let bd = -Infinity;
      for (const m of this.byKind('motor')) {
        const v = this.boxOf([m.node]).getCenter(this.tmp2).sub(this.droneCentre).setY(0);
        const d = v.dot(right) - v.dot(camDir) * 1.5;
        if (d > bd) {
          bd = d;
          best = m;
        }
      }
      const spin = this.spins.find((x) => x.rotor.motor === best);
      if (spin) this.focusCh = spin.ch;
      return best ? [best.node] : [];
    }
    return [];
  }
  private solveFraming() {
    if (!this.asm) return;
    this.frames = this.stops.map((s) => {
      this.applyLift(s.lift);
      this.asm!.world.updateMatrixWorld(true);
      if (s.focus) this.select(s.focus, s);
      const sel = s.frame.flatMap((f) => this.select(f, s));
      const b = sel.length ? this.boxOf(sel) : this.boxOf(this.units.map((u) => u.node));
      const corners = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => new THREE.Vector3(i & 1 ? b.max.x : b.min.x, i & 2 ? b.max.y : b.min.y, i & 4 ? b.max.z : b.min.z));
      return {target: b.getCenter(new THREE.Vector3()), box: corners};
    });
    this.applyLift(this.liftK);
    this.asm.world.updateMatrixWorld(true);
  }
  private fF = new THREE.Vector3();
  private fR = new THREE.Vector3();
  private fU = new THREE.Vector3();
  private fD = new THREE.Vector3();
  private fitDistance(f: {target: THREE.Vector3; box: THREE.Vector3[]}, s: StopDef) {
    const cp = Math.cos(s.pitch);
    this.fF.set(-cp * Math.cos(s.yaw), -Math.sin(s.pitch), -cp * Math.sin(s.yaw));
    this.fR.crossVectors(this.fF, UP).normalize();
    this.fU.crossVectors(this.fR, this.fF);
    let w = 0;
    let h = 0;
    let d = 0;
    for (const c of f.box) {
      this.fD.subVectors(c, f.target);
      w = Math.max(w, Math.abs(this.fD.dot(this.fR)));
      h = Math.max(h, Math.abs(this.fD.dot(this.fU)));
      d = Math.max(d, -this.fD.dot(this.fF));
    }
    const tanV = Math.tan(THREE.MathUtils.degToRad(s.fov) / 2);
    const roomX = 1 - Math.abs(s.shift[0]) * 0.9;
    return Math.max(h / (s.fill * tanV), w / (s.fill * tanV * this.camera.aspect * roomX)) + d * 0.5;
  }
  private solveCamera(p: number) {
    if (!this.frames.length) return;
    const i = Math.min(LAST - 1, Math.floor(p));
    const raw = clamp01(p - i);
    const t = easeInOut(raw);
    const A = this.stops[i];
    const B = this.stops[i + 1];
    const FA = this.frames[i];
    const FB = this.frames[i + 1];
    let dist = Math.exp(THREE.MathUtils.lerp(Math.log(this.fitDistance(FA, A)), Math.log(this.fitDistance(FB, B)), t));
    const w = this.want;
    w.target.lerpVectors(FA.target, FB.target, t);
    let yaw = lerpAngle(A.yaw, B.yaw, t);
    let pitch = THREE.MathUtils.lerp(A.pitch, B.pitch, t);
    // Between subjects far apart: pull back and crane up, then settle in.
    const sep = Math.min(1, FA.target.distanceTo(FB.target) / Math.max(1e-6, this.droneRadius));
    const arc = Math.sin(Math.PI * raw);
    dist *= 1 + 0.35 * arc * sep;
    pitch += 0.08 * arc * sep;
    yaw += this.lean.x * 0.02;
    pitch = THREE.MathUtils.clamp(pitch + this.lean.y * 0.012, 0.04, 1.45);
    // The entrance: from a little farther back and lower, dollying in.
    if (this.introCam < 1) {
      const k = 1 - this.introCam;
      dist *= 1 + INTRO.back * k;
      pitch -= INTRO.low * k;
    }
    const cp = Math.cos(pitch);
    w.pos.set(w.target.x + cp * Math.cos(yaw) * dist, w.target.y + Math.sin(pitch) * dist, w.target.z + cp * Math.sin(yaw) * dist);
    w.fov = THREE.MathUtils.lerp(A.fov, B.fov, t);
    w.sx = THREE.MathUtils.lerp(A.shift[0], B.shift[0], t);
    w.sy = THREE.MathUtils.lerp(A.shift[1], B.shift[1], t);
  }
  private applyCamera(dt: number) {
    const c = this.cam;
    const w = this.want;
    if (this.easeIn && this.camSeeded) {
      // Switched in from the picker: start at this stop's framing, a little
      // farther out, and settle in, instead of cutting to it.
      this.easeIn = false;
      c.target.copy(w.target);
      c.pos.copy(w.pos).sub(w.target).multiplyScalar(1.14).add(w.target);
      c.fov = w.fov;
      c.sx = w.sx;
      c.sy = w.sy;
      for (const x of this.camVel) x.v = 0;
    }
    // The entrance drives the camera itself: no damping lag behind its ease.
    const k = this.camSeeded && this.introCam >= 1 ? 0.18 : 0;
    const v = this.camVel;
    if (k) {
      c.target.set(damp(c.target.x, w.target.x, v[0], k, dt), damp(c.target.y, w.target.y, v[1], k, dt), damp(c.target.z, w.target.z, v[2], k, dt));
      c.pos.set(damp(c.pos.x, w.pos.x, v[3], k, dt), damp(c.pos.y, w.pos.y, v[4], k, dt), damp(c.pos.z, w.pos.z, v[5], k, dt));
      c.fov = damp(c.fov, w.fov, v[6], k, dt);
      c.sx = damp(c.sx, w.sx, v[7], k, dt);
      c.sy = damp(c.sy, w.sy, v[8], k, dt);
    } else {
      c.target.copy(w.target);
      c.pos.copy(w.pos);
      c.fov = w.fov;
      c.sx = w.sx;
      c.sy = w.sy;
    }
    this.camSeeded = true;
    const cam = this.camera;
    cam.position.copy(c.pos);
    cam.up.copy(UP);
    cam.lookAt(c.target);
    cam.fov = c.fov;
    cam.setViewOffset(this.W, this.H, (-c.sx * this.W) / 2, (c.sy * this.H) / 2, this.W, this.H);
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
    return c.pos.distanceToSquared(w.pos) > (this.droneRadius * 1e-4) ** 2 || Math.abs(v[3].v) + Math.abs(v[0].v) > 1e-5;
  }

  /* ----------------------------------------------------------------- loop */

  private legLevel(leg: Leg, near: number) {
    if (!isStory(near)) return 0;
    // Only the stop's own path is drawn: no faint threads of the legs before or after.
    return this.stops[near].legs.includes(leg) ? LEVEL.active : 0;
  }

  /** The step the inset and the focus channel's MOSFETs show: the real one, capped at a readable rate. */
  private shownElec = 0;
  private shownStep() {
    return Math.floor(this.shownElec + 1e-6);
  }

  /** Last values written to the section's CSS variables. */
  private written = new Float32Array([-1, -1, -1]);
  private parX = NaN;
  private lastDraw = 0;
  private easeIn = false;
  /** Compiled, uploaded and rehearsed: frames are drawn from here on. */
  private live = false;
  private introCam = 1;
  private introSpin = 0;
  private sF = new THREE.Vector3();
  private sR = new THREE.Vector3();
  /**
   * One frame of the entrance; false once it is over. Exposure and the studio
   * light rise out of near darkness while a key light crosses the carbon and
   * gold, the camera dollies in on a long ease-out and the props turn up from
   * still and settle back on their clocking. Finite: nothing draws after it.
   */
  private applyIntro(now: number) {
    if (this.introDone || this.introT0 < 0) return false;
    const t = Math.max(0, (now - this.introT0) / 1000);
    if (t >= INTRO.duration) {
      this.introDone = true;
      this.endIntro();
      return true;
    }
    const light = easeInOut(clamp01((t - 0.1) / 1.5));
    this.renderer.toneMappingExposure = THREE.MathUtils.lerp(INTRO.exposure0, 1, light);
    this.scene.environmentIntensity = THREE.MathUtils.lerp(0.02, 1, light * light);
    const c = clamp01(t / INTRO.duration);
    this.introCam = 1 - (1 - c) ** 4;
    // Two full turns: the props end on the clocking they started from.
    this.introSpin = 4 * Math.PI * smooth((t - 0.25) / 1.6);
    // The key crosses from behind on the left to the front right.
    const sw = clamp01(t / 1.9);
    const phi = THREE.MathUtils.lerp(-0.7, 2.3, easeInOut(sw));
    const cam = this.camera.position;
    const tg = this.want.target;
    this.sF.subVectors(tg, cam).setY(0).normalize();
    this.sR.crossVectors(this.sF, UP).normalize();
    const R = this.droneRadius * 6;
    this.sweep.position.copy(tg).addScaledVector(this.sF, Math.cos(phi) * R).addScaledVector(this.sR, Math.sin(phi) * R).addScaledVector(UP, R * 0.7);
    this.sweep.target.position.copy(tg);
    this.sweep.target.updateMatrixWorld();
    this.sweep.intensity = INTRO.key * Math.sin(Math.PI * sw);
    return true;
  }
  private endIntro() {
    this.renderer.toneMappingExposure = 1;
    this.scene.environmentIntensity = 1;
    this.sweep.intensity = 0;
    this.introCam = 1;
    this.introSpin = 0;
  }
  /** The first drone on the page enters: out of the dark, a key light across it, a dolly in (Scene sets it). */
  intro = false;
  private introT0 = -1;
  private introDone = false;
  private sweep = new THREE.DirectionalLight(0xfff1dc, 0);
  /** A poster is already up (3D was late): no entrance, the canvas just fades in over it. */
  skipIntro() {
    this.introDone = true;
    this.introT0 = -1;
    this.endIntro();
    this.wake();
  }
  private fromBelow = false;
  private parY = NaN;
  private frame = () => {
    try {
      this.step();
    } catch (e) {
      this.fail(e);
    }
  };

  private step() {
    const now = performance.now();
    const dtRaw = Math.min(1, (now - this.last) / 1000);
    const dt = Math.min(0.05, dtRaw);
    this.last = now;
    // A frame drawn from the step timer (no loop running) advances the clock by
    // the real time since the last frame, so the motor's rate keeps its schedule.
    this.clock += this.running ? dt : dtRaw;
    let moving = false;
    const goal = this.scrollPos();
    if (!this.seeded) {
      this.pos = goal;
      this.seeded = true;
    }
    this.pos = damp(this.pos, goal, this.posVel, 0.32, dt);
    if (Math.abs(this.pos - goal) < 2e-4 && Math.abs(this.posVel.v) < 1e-3) {
      this.pos = goal;
      this.posVel.v = 0;
    } else moving = true;
    const L = this.lean;
    L.x += (L.tx - L.x) * (1 - Math.exp(-dt * 3));
    L.y += (L.ty - L.y) * (1 - Math.exp(-dt * 3));
    if (Math.abs(L.tx - L.x) > 1e-3 || Math.abs(L.ty - L.y) > 1e-3) moving = true;

    const pos = this.pos;
    const near = Math.round(pos);
    if (near !== this.lastStop) {
      this.lastStop = near;
      this.hooks.onStop?.(near);
    }
    // A stop "arrives" once the move is headed into it and most of the way there:
    // its leg starts drawing while the camera eases in, not after it settles.
    const settled = Math.abs(goal - near) < 0.01 && Math.abs(pos - near) < 0.3;
    if (settled && this.arrived !== near) {
      this.arrived = near;
      this.arrivedAt = this.clock;
      // The inset starts on the step the followed motor is on, so bell and steps agree.
      if (this.stops[near].action === 'commutate') this.shownElec = Math.floor(this.elec[this.focusCh]);
    }
    if (!settled && Math.abs(pos - this.arrived) > 0.45) this.arrived = -1;
    const since = this.arrived >= 0 ? this.clock - this.arrivedAt : -1;
    const stop = this.stops[near];

    // Overlay state for the page's CSS.
    const write = this.active;
    const open = 1 - smooth(pos / 0.55);
    // The kit fades in only once the stop has changed (|pos - KIT| < 0.5), so the
    // last caption is already fading out: two text blocks never overlap.
    const end = 1 - smooth(Math.abs(pos - KIT) / 0.4);
    // The field dissolves in after the kit has gone, as the camera settles.
    const fly = smooth((pos - (LAST - 0.6)) / 0.6);
    if (write) {
      // Only on change: no strings built on frames where nothing moved.
      // Written on the few elements that read them, not on the section: a
      // custom property set on the section re-styles its whole subtree (the
      // kit list, every caption) and cost a 48 ms style recalc on the first move.
      const w = this.written;
      const ch0 = Math.abs(w[0] - open) > 5e-4;
      const ch1 = Math.abs(w[1] - end) > 5e-4;
      const ch2 = Math.abs(w[2] - fly) > 5e-4;
      if (ch0 || ch1 || ch2) {
        const els = this.section.querySelectorAll<HTMLElement>(VAR_TARGETS);
        for (let i = 0; i < els.length; i++) {
          const st = els[i].style;
          if (ch0) st.setProperty('--film-open', open.toFixed(3));
          if (ch1) st.setProperty('--film-end', end.toFixed(3));
          if (ch2) st.setProperty('--hf-fly', fly.toFixed(3));
        }
        if (ch0) w[0] = open;
        if (ch1) w[1] = end;
        if (ch2) w[2] = fly;
        // The section keeps a copy for elements mounted later (the fly backdrop),
        // synced when the page is idle, never mid-move.
        this.syncSectionVars();
      }
      // Which overlay takes pointer input, flagged on the overlay itself: a
      // section attribute matched by :not() selectors re-styled the whole page
      // (about 1000 elements, 49 ms) the moment the cover handed over.
      const oOn = open > 0.4;
      const eOn = end > 0.5;
      if (oOn !== this.openOn || eOn !== this.endOn) {
        this.openOn = oOn;
        this.endOn = eOn;
        this.section.querySelector('.film-open')?.toggleAttribute('data-on', oOn);
        this.section.querySelector('.film-end')?.toggleAttribute('data-on', eOn);
        this.section.querySelector('.film-kit')?.toggleAttribute('data-on', !oOn && !eOn);
      }
    }
    const px = -(pos - near) * 60 - L.x * 10;
    const py = -L.y * 6;
    if (Math.abs(px - this.parX) > 0.05 || Math.abs(py - this.parY) > 0.05) {
      this.parX = px;
      this.parY = py;
      this.hooks.parallax?.(px, py);
    }

    if (this.ready && this.applyIntro(now)) moving = true;
    if (this.asm && this.units.length) {
      this.solveCamera(pos);
      if (this.applyCamera(dt)) moving = true;
    }

    if (this.ready) {
      const i0 = Math.min(LAST - 1, Math.floor(pos));
      const f = clamp01(pos - i0);
      const A = this.stops[i0];
      const B = this.stops[i0 + 1];
      if (this.xray.update(A, B, f, dt)) moving = true;
      const liftGoal = THREE.MathUtils.lerp(A.lift, B.lift, smooth(f));
      this.liftK = damp(this.liftK, liftGoal, this.liftVel, 0.25, dt);
      if (Math.abs(this.liftK - liftGoal) > 1e-4) moving = true;
      this.applyLift(this.liftK);
      // The signal follows the FC up to the DShot stack height only: the ESC stop
      // sends the FC away, and the lines must not stretch after it.
      this.lines.lift.copy(UP).multiplyScalar(this.liftDist * Math.min(this.liftK, 1));

      if (this.updateAttitude(stop, since, dt)) moving = true;
      if (this.updateMotors(stop, since, dt, dtRaw)) moving = true;
      this.content.updateMatrixWorld(true);
      if (this.updateSignal(stop, near, since, dt)) moving = true;
      if (this.updateRings(stop, since)) moving = true;
    }

    // While the ESC motor spins up and down after the camera has settled, the
    // steps shown are capped at 6 a second anyway: 15 frames a second is enough.
    const capped = stop.action === 'commutate' && since > 1.5 && this.rate > SHOWN_MAX && Math.abs(this.pos - Math.round(this.pos)) < 0.002 && now - this.lastDraw < 66;
    // Nothing is drawn while the drone streams in: its layer is hidden until
    // ready, and an early frame left in the canvas's other buffer showed up in
    // captures of the entrance as a stray, closer framing.
    if (this.asm && this.live && !capped) {
      this.renderer.render(this.scene, this.camera);
      this.dirtyFrame = false;
      this.lastDraw = now;
    }
    // Until it is live nothing is drawn, so nothing needs a next frame (ready wakes it).
    if (!this.live) {
      moving = false;
      this.dirtyFrame = false;
    }
    // Readable steps at rest: exactly one frame per step (1.7 a second), no loop,
    // even if a glow is still easing (it lands on the next step's frame).
    const restStep = this.stepping && this.rate > 0 && !this.running;
    if ((!moving && !this.dirtyFrame) || restStep) {
      this.sleep();
      if (this.stepping && this.rate > 0) {
        const r = Math.min(this.rate, SHOWN_MAX);
        const wait = ((Math.floor(this.shownElec) + 1 - this.shownElec) / r) * 1000 + 4;
        this.stepTimer = setTimeout(() => {
          if (!this.running && !this.disposed && !this.paused && !document.hidden) this.frame();
        }, wait);
      }
    } else if (!this.running) this.wake();
  }
  private stepping = false;
  private stepTimer: ReturnType<typeof setTimeout> | undefined;

  /** The gyro stop's roll and pitch, and the inset's rates. */
  private updateAttitude(stop: StopDef, since: number, dt: number) {
    const playing = stop.action === 'imu' && since >= 0;
    const t = playing ? since - 0.3 : -1;
    manoeuvre(t, this.att);
    const a = this.attNow;
    // Leaving mid-move eases back level instead of snapping.
    a.roll = playing ? this.att.roll : damp(a.roll, 0, this.attVel.r, 0.25, dt);
    a.pitch = playing ? this.att.pitch : damp(a.pitch, 0, this.attVel.p, 0.25, dt);
    this.pivot.rotation.set(a.pitch, 0, a.roll);
    const on = stop.action === 'imu';
    this.hooks.imu?.(this.clock, this.att.rollRate / MAX_RATE, this.att.pitchRate / MAX_RATE, 0, on);
    if (playing && t < MANOEUVRE_END + 2.5) return true;
    return Math.abs(a.roll) + Math.abs(a.pitch) > 1e-4;
  }

  /** Commutation, bells and props. */
  private updateMotors(stop: StopDef, since: number, dt: number, dtRaw: number) {
    let goal = 0;
    let moving = false;
    if (stop.action === 'commutate' && since >= 0) goal = commutationRate(since - 0.5);
    if (stop.action === 'spin' && since >= 0) goal = 470 * smooth(since / 2.4);
    // Spool up as commanded, spin down with the props' inertia.
    // Slowing eases over real time (a timer frame at rest can be 0.6 s after the last).
    this.rate = goal >= this.rate ? goal : this.rate + (goal - this.rate) * (1 - Math.exp(-dtRaw / 0.5));
    if (this.rate < 0.05 && goal === 0) this.rate = 0;
    if (this.rate > 0) {
      // Real elapsed time: at the readable rate the film draws only when a step is due.
      for (let c = 0; c < 4; c++) this.elec[c] += this.rate * dtRaw * (c === this.focusCh ? 1 : 1 + (c + 1) * 0.013);
      // The steps on screen never run faster than the eye follows; the motor does.
      this.shownElec += Math.min(this.rate, SHOWN_MAX) * dtRaw;
    }
    // Once the motors are a blur, a frozen frame reads the same: stop rendering.
    // Once the motor is back at readable steps (or the props are a blur), nothing
    // needs continuous frames: the ESC stop draws one frame per step from here.
    const long = (stop.action === 'commutate' && since > COMMUTATION.settled) || (stop.action === 'spin' && since > 6);
    if (this.rate > 0 && !long) moving = true;
    this.stepping = stop.action === 'commutate' && long;

    this.hooks.commutation?.(this.shownStep(), this.rate > SHOWN_MAX + 0.5, stop.action === 'commutate');

    // Bells, props and nuts turn together, one angle per rotor.
    const per = bellPerStep(this.m.motor.polePairs);
    for (const s of this.spins) {
      const ang = this.propClock + this.introSpin + this.elec[s.ch] * per;
      for (const p of s.rotor.parts) spinPart(p, ang * s.dir);
    }
    const discGoal = smooth((this.rate - 180) / 200);
    this.discAmt = damp(this.discAmt, discGoal, this.discVel, 0.18, dt);
    if (Math.abs(this.discAmt - discGoal) < 1e-3) this.discAmt = discGoal;
    else moving = true;
    for (const d of this.discs) {
      // Faint: the gold legs to the motors stay the brightest thing at thrust.
      d.mat.opacity = this.discAmt * 0.42;
      d.mesh.visible = this.discAmt > 0.01;
    }
    const blurred = this.discAmt > 0.985;
    for (const m of this.propMeshes) m.visible = !blurred;
    return moving;
  }

  /** Each copper net takes its leg's state from the timing tracks; the ESC follows the commutation. */
  private updateTraces(stop: StopDef, gain: number, commutating: boolean) {
    const lines = this.lines;
    const step = this.shownStep();
    for (const role of ['rx', 'fc', 'esc'] as const) {
      const layer = this.traces[role];
      if (!layer) continue;
      layer.setGain(gain);
      layer.nets.forEach((info, i) => {
        const st = layer.state[i];
        const legs = LEGS_OF[info.group];
        const leg = legs.find((l) => stop.legs.includes(l)) ?? legs[0];
        const tracks = this.legTracks.get(leg);
        const t = tracks?.find((x) => x.ch === undefined || x.ch === info.ch) ?? tracks?.[0];
        if (t !== undefined) st.copy(lines.A[t.index]);
        else st.set(0, 0, -1, 0);
        if (!info.ch) return;
        if (commutating) {
          const focus = info.ch - 1 === this.focusCh;
          if (!focus) {
            st.x *= OTHER_CHANNELS;
            st.w = 0;
          } else if (info.phase && info.group !== 'esc-dshot') {
            const ps = phaseState(step, 'ABC'.indexOf(info.phase));
            // Gate and PWM nets light with their MOSFET; a phase carries current unless it floats.
            const on = info.group === 'esc-phase' ? ps !== 0 : info.high ? ps > 0 : ps < 0;
            st.set(on ? 1 : 0.08, 1, -1, 0);
          }
        } else if (info.group === 'esc-phase' && this.rate > 0.5) {
          // Spinning (the thrust stop): every phase is fed.
          st.set(0.45, 1, -1, 0);
        }
      });
      layer.commit();
    }
  }

  /** The signal: track levels, pulse heads, chip glows, phase currents. */
  private updateSignal(stop: StopDef, near: number, since: number, dt: number) {
    let moving = false;
    const lines = this.lines;
    this.heads.begin();
    const commutating = stop.action === 'commutate';
    // Chip targets start at zero; tracks raise them.
    const layers = [this.chips.rx, this.chips.fc, this.chips.esc];
    for (const tr of lines.tracks) {
      const info = this.trackInfo[tr.index];
      if (!info) continue;
      const A = lines.A[tr.index];
      const Bv = lines.B[tr.index];
      const leg = info.leg;
      // A path belongs to its stop: it fades out as the camera leaves, so no line
      // is left stretched across the move (the DShot lines while the FC lifts away).
      let level = this.legLevel(leg, near) * clamp01(1 - (Math.abs(this.pos - near) - 0.02) / 0.12);
      let reveal = 1;
      let head = -1;
      let amp = 0;
      let flow = 0;
      let flowAmp = 0;
      let heat = 0;
      const active = stop.legs.includes(leg);
      const s = SCHED[leg];
      if (active && s && since >= 0) {
        const runs = s.runs ?? DEFAULT_RUNS;
        const period = s.dur + RUN_GAP;
        const local = since - s.at - (s.stagger ?? 0) * info.k;
        const run = Math.floor(local / period);
        const k = (local - Math.max(0, Math.min(runs - 1, run)) * period) / s.dur;
        if (local < 0) {
          // Before the first run the leg draws itself in behind the head.
          reveal = tr.opts.closed ? 1 : 0;
        } else {
          const h = clamp01(k) * (s.laps ?? 1);
          head = tr.opts.closed ? h % 1 : h;
          reveal = run === 0 && !tr.opts.closed ? Math.min(1, h) : 1;
          const last = run >= runs - 1;
          amp = k >= 1 ? (last ? 0.55 : Math.max(0, 1 - (k - 1) * 5)) : Math.min(1, k * 8);
          // After the last run the head rests on the leg's end, glowing.
          if (last && k >= 1) head = tr.opts.closed ? 0 : 1;
          if (!(last && k >= 1.2)) moving = true;
        }
      } else if (active && !s && leg === 'phase') {
        reveal = 1;
      } else if (active && since < 0) {
        reveal = tr.opts.closed ? 1 : 0.02;
      }
      // Phase currents follow the commutation.
      if (leg === 'phase' && info.ch !== undefined && info.phase !== undefined) {
        const focus = info.ch - 1 === this.focusCh;
        if (commutating && focus) {
          // The followed motor: two phases carry current (in on the high side, out on the low), one floats.
          const st = phaseState(this.shownStep(), info.phase);
          level = st === 0 ? 0.04 : st > 0 ? 0.6 : 0.45;
          flowAmp = st === 0 ? 0 : 0.8;
          heat = st > 0 ? 0.25 : 0;
          flow = this.clock * 1.6 * (st >= 0 ? 1 : -1);
        } else if (commutating) {
          level = 0.05;
        } else if (this.rate > 0.5) {
          // Spinning (the thrust stop): all four motors fed; current flows in every phase.
          level = 0.7;
          flowAmp = 0.6;
          flow = this.clock * 1.6 + info.k * 0.13;
        }
      }
      // Smoothly approach the level (stored in A.x); phase currents switch hard.
      const lv = leg === 'phase' && commutating ? level : A.x + (level - A.x) * (1 - Math.exp(-dt / 0.12));
      if (Math.abs(lv - level) > 2e-3) moving = true;
      A.set(Math.abs(lv - level) < 2e-3 ? level : lv, reveal, head, amp);
      Bv.set(flow, flowAmp, tr.opts.closed ? 1 : 0, heat);
      if (amp > 0.01 && head >= 0) {
        lines.pointAt(tr, head, this.tmp);
        this.heads.push(this.tmp, amp * Math.min(1, level + 0.2));
      }
    }
    this.heads.end();
    // Off the cover the path fades in as the camera arrives, and nothing near the lens blooms.
    const gain = smooth((this.pos - 0.35) / 0.6);
    const R = this.droneRadius;
    lines.setGain(gain, R * 0.2, R * 0.7);
    this.heads.setGain(gain, R * 0.2, R * 0.7);
    this.updateTraces(stop, gain, commutating);
    lines.visible = isStory(near) || isStory(Math.round(this.pos + 0.49)) || isStory(Math.round(this.pos - 0.49));

    // Chips: lit as the head passes, held while the stop lasts, dim once passed.
    for (const layer of layers) {
      if (!layer) continue;
      for (let i = 0; i < layer.glow.length; i++) this.chipTarget[i] = 0;
      for (const tr of lines.tracks) {
        const info = this.trackInfo[tr.index];
        if (!info) continue;
        const active = stop.legs.includes(info.leg);
        const A = lines.A[tr.index];
        for (const h of info.hits) {
          if (h.layer !== layer) continue;
          let g = 0;
          // The stop's chips light up as the camera closes in, before the pulse gets there.
          if (active) g = 0.8 * clamp01(1 - Math.abs(this.pos - near) / 0.45);
          if (active && since >= 0) {
            // Lit once the pulse has drawn the leg past it, brighter while the head is on it.
            if (A.y >= h.u - 0.01) g = Math.max(g, 0.75);
            if (A.w > 0.02) g += A.w * 0.7 * Math.exp(-((A.z - h.u) ** 2) / 0.003);
          }
          if (g > this.chipTarget[h.i]) this.chipTarget[h.i] = g;
        }
      }
      // ESC power stage: gate drivers and MOSFETs follow the commutation.
      // ESC power stage: only the followed channel lights. Exactly one high
      // and one low MOSFET of different phases are on; the third phase floats.
      if (layer === this.chips.esc && commutating) {
        const step = this.shownStep();
        const chips = layer.chips;
        for (let i = 0; i < chips.length; i++) {
          const c = chips[i];
          const ch = (c.channel ?? 0) - 1;
          if (ch < 0) continue;
          if (ch !== this.focusCh) {
            this.chipTarget[i] = c.group === 'mcu' || c.group === 'gate-driver' ? 0.06 : 0;
            continue;
          }
          if (c.group === 'fet' && c.phase) {
            const st = phaseState(step, 'ABC'.indexOf(c.phase));
            this.chipTarget[i] = (st > 0 && c.highSide) || (st < 0 && !c.highSide) ? 0.85 : 0;
          } else if (c.group === 'gate-driver') {
            this.chipTarget[i] = 0.45;
          } else if (c.group === 'mcu') {
            this.chipTarget[i] = 0.35;
          } else if (c.group === 'motor-pad') {
            this.chipTarget[i] = phaseState(step, 'ABC'.indexOf(c.phase ?? 'A')) === 0 ? 0 : 0.4;
          }
        }
      }
      // At the gyro stop the IMU is the subject: it stays brightest while the loop runs.
      if (layer === this.chips.fc && stop.action === 'imu' && since >= 0) {
        const chips = layer.chips;
        for (let i = 0; i < chips.length; i++) if (chips[i].group === 'imu') this.chipTarget[i] = Math.max(this.chipTarget[i], 1.1);
      }
      // One focal point: the brightest chip keeps its glow, every other is held
      // to half of it at most.
      let top = 0;
      let topI = -1;
      for (let i = 0; i < layer.glow.length; i++) {
        if (this.chipTarget[i] > top) {
          top = this.chipTarget[i];
          topI = i;
        }
      }
      for (let i = 0; i < layer.glow.length; i++) if (i !== topI && !(commutating && layer === this.chips.esc)) this.chipTarget[i] = Math.min(this.chipTarget[i], top * 0.5);
      const hard = commutating && layer === this.chips.esc;
      for (let i = 0; i < layer.glow.length; i++) {
        const g0 = layer.glow[i];
        const tg = this.chipTarget[i];
        // MOSFETs and pads switch hard, from one frame to the next; everything else eases.
        const grp = layer.chips[i]?.group;
        if (hard && (grp === 'fet' || grp === 'motor-pad')) {
          layer.glow[i] = tg;
          continue;
        }
        const g = g0 + (tg - g0) * (1 - Math.exp(-dt / 0.1));
        layer.glow[i] = Math.abs(g - tg) < 1e-3 ? tg : g;
        if (layer.glow[i] !== tg) moving = true;
      }
      layer.commit();
    }
    return moving;
  }
  private chipTarget = new Float32Array(256);

  /** The stop's chip labels, projected to the screen once the stop has settled. */
  private labelItems = [0, 1, 2].map(() => ({text: '', x: 0, y: 0, def: null as unknown, focus: -1, layer: null as unknown, idx: -1}));
  private labelOut: Array<{text: string; x: number; y: number}> = [];
  private updateLabels(stop: StopDef, since: number) {
    const defs = stop.labels;
    if (!defs || since < 0.6) {
      this.hooks.labels?.(null);
      return;
    }
    this.labelOut.length = 0;
    for (let k = 0; k < defs.length && k < this.labelItems.length; k++) {
      const d = defs[k];
      const layer = this.chips[d.board];
      if (!layer) continue;
      const it = this.labelItems[k];
      // The chip and its text are looked up once per label and followed motor, not per frame.
      if (it.def !== d || it.focus !== this.focusCh || it.layer !== layer) {
        const focus = this.focusCh + 1;
        const ref = d.path ? this.m.path[d.path] : d.ref;
        it.def = d;
        it.focus = this.focusCh;
        it.layer = layer;
        it.idx = layer.chips.findIndex((c) =>
          ref ? c.ref === ref : c.group === d.group && (d.board !== 'esc' || c.channel === undefined || c.channel === focus) && (d.high === undefined || c.highSide === d.high),
        );
        const c = layer.chips[it.idx];
        if (c) it.text = (d.text ?? c.part.replace(/(IMLTRT|G8U7|DRVR)$/, '').replace(/_C\d+$/, '')) + (c.side === 'bottom' ? ' (underside)' : '');
      }
      const i = it.idx;
      if (i < 0) continue;
      const p = layer.worldOf(i, this.tmp).project(this.camera);
      it.x = ((p.x + 1) / 2) * this.W;
      it.y = ((1 - p.y) / 2) * this.H;
      this.labelOut.push(it);
    }
    this.hooks.labels?.(this.labelOut);
  }

  private updateRings(stop: StopDef, since: number) {
    let moving = false;
    const s = SCHED.ant!;
    for (let i = 0; i < this.rings.length; i++) {
      const r = this.rings[i];
      const k = (since - (s.at - 0.95) - i * 0.5) / 0.95;
      if (stop.id !== 'link' || since < 0 || k <= 0 || k >= 1) {
        r.visible = false;
        if (stop.id === 'link' && since >= 0 && k < 1) moving = true;
        continue;
      }
      moving = true;
      r.visible = true;
      r.quaternion.copy(this.camera.quaternion);
      // Waves arrive: rings close in on the tip.
      const e = 1 - (1 - k) ** 2;
      const maxR = 0.2 * r.position.distanceTo(this.camera.position) * Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2);
      r.scale.setScalar(maxR * (1 - 0.94 * e));
      (r.material as THREE.MeshBasicMaterial).opacity = Math.min(1, k * 6) * (1 - k) * 0.7;
    }
    return moving;
  }

  /* ------------------------------------------------------------ lifecycle */

  /** The loaded assembly once every chunk is in (the simulator clones it). */
  get assembly(): Assembly | null {
    return this.ready ? this.asm : null;
  }
  /** True while the film is drawing frames (a poster render waits for rest). */
  get busy() {
    return this.running;
  }
  /** On screen (input, page state, hooks) or warm in the background. */
  setActive(on: boolean) {
    if (on && !this.active) {
      this.lastStop = -1;
      this.easeIn = this.camSeeded;
      // Taking over the page: write every CSS variable and the parallax again.
      this.written.fill(-1);
      this.openOn = this.endOn = null;
      this.parX = NaN;
    }
    this.active = on;
    this.wake();
  }

  /** The simulator borrows the renderer: the film stops drawing until it is handed back. */
  pause(on: boolean) {
    this.paused = on;
    if (on) this.sleep();
    else this.wake();
  }

  wake() {
    clearTimeout(this.stepTimer);
    this.dirtyFrame = true;
    if (this.running || this.failed || this.disposed || this.paused || document.hidden) return;
    this.running = true;
    this.last = performance.now();
    this.renderer.setAnimationLoop(this.frame);
  }
  private sleep() {
    clearTimeout(this.stepTimer);
    // At rest: one restyle of the section is free now (mid-move it re-styled the
    // whole film every frame, about 1,050 elements).
    this.writeSectionVars();
    this.running = false;
    this.renderer.setAnimationLoop(null);
  }
  private fail(why: unknown) {
    if (this.failed || this.disposed) return;
    this.failed = true;
    console.error('[hero-final]', why);
    this.sleep();
    this.hooks.onFailed?.();
  }

  /** For screenshots: a still of the canvas on the page colour. */
  capture() {
    this.scene.background = new THREE.Color('#0b0a09');
    this.renderer.render(this.scene, this.camera);
    const url = this.renderer.domElement.toDataURL('image/png');
    this.scene.background = null;
    return url;
  }
  get state() {
    return {pos: this.pos, ready: this.ready, running: this.running, arrived: this.arrived, since: this.arrived >= 0 ? this.clock - this.arrivedAt : -1, rate: this.rate};
  }

  dispose() {
    this.disposed = true;
    this.controller.abort();
    this.sleep();
    for (const fn of this.cleanup.reverse()) fn();
    for (const d of this.disposables) d.dispose();
    this.lines.dispose();
    this.heads.dispose();
    this.xray.dispose();
    this.asm?.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
  }
}
