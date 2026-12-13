import {useEffect, useRef, type RefObject} from 'react';
import * as THREE from 'three';
import {loadAssembly, type Assembly, type Unit} from '~/components/hero/assets';
import {dressStudio} from '~/components/hero/studio';
import {STOPS, pastTraces, type SceneClass, type StopDef, type StopId, type TraceGroup} from './stops';

/*
 * The signal film. The drone stays assembled; scroll walks a list of stops
 * (stops.ts). Leaving the brand cover, a sweep from the nose back turns the
 * carbon to glass and leaves the boards lit inside. A gold pulse then runs the
 * signal path one leg per stop: radio waves into the receiver's antenna, CRSF
 * down the wire to the flight controller, the gyro loop round the flight
 * controller, DShot down into the ESC's four controllers, three phase wires to
 * each motor (the motors turn over), and the props spin up to a blur.
 *
 * Everything that scroll scrubs (camera, x-ray sweep, lit boards, stack lift,
 * how bright each leg is) is a function of the playhead, eased by a critically
 * damped spring. The pulses and the motor business play once on arrival at a
 * stop and then rest: when nothing moves, nothing renders.
 *
 * The section gets --film-open and --film-end each frame (home.css reads them)
 * and the page is told the nearest stop through onStop.
 */

const MAX_DPR = 1.75;
const UP = new THREE.Vector3(0, 1, 0);
const GOLD = new THREE.Color('#fbb600');
const LAST = STOPS.length - 1;
/** Extra prop clocking per drone, radians: keeps the cover's near blade off the picker. */
const PROP_CLOCK: Record<string, number> = {od3: 1.15};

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
const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
const smooth = (x: number) => {
  const t = clamp01(x);
  return t * t * (3 - 2 * t);
};
const easeInOut = (x: number) => {
  const t = clamp01(x);
  return t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
};
function lerpAngle(a: number, b: number, t: number) {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

/** When each leg's pulse runs after arriving at a stop (seconds). */
type Sched = {at: number; dur: number; laps?: number; stagger?: number};
const SCHEDULE: Partial<Record<StopId, Partial<Record<TraceGroup, Sched>>>> = {
  link: {air: {at: 0.1, dur: 2.0}, ant: {at: 1.35, dur: 0.95}},
  crsf: {crsf: {at: 0.2, dur: 1.5}},
  gyro: {loop: {at: 0.2, dur: 2.8, laps: 2}},
  dshot: {dshot: {at: 0.25, dur: 1.0, stagger: 0.06}},
  phase: {phase: {at: 0.1, dur: 1.25, stagger: 0.16}},
  thrust: {loop: {at: 1.6, dur: 2.8, laps: 2}},
};
const LEVEL = {active: 1, past: 0.34, map: 0.34};
/* Light, not paint: colour adds onto what is behind, alpha is left alone, so
 * the glass and the pulses glow over the page (and its traces) instead of
 * cutting dark holes in the transparent canvas. */
const LIGHT = {
  blending: THREE.CustomBlending,
  blendEquation: THREE.AddEquation,
  blendSrc: THREE.OneFactor,
  blendDst: THREE.OneFactor,
  blendSrcAlpha: THREE.ZeroFactor,
  blendDstAlpha: THREE.OneFactor,
} as const;

export type SignalSceneProps = {
  model: string;
  section: RefObject<HTMLElement | null>;
  onStop?: (index: number) => void;
  onFailed?: () => void;
  /** Exposes a test hook (window.__signal) for screenshots. */
  test?: boolean;
};

type Trace = {
  group: TraceGroup;
  /** Order within its group, for staggered starts. */
  k: number;
  mesh: THREE.Mesh;
  mat: THREE.ShaderMaterial;
  curve: THREE.CatmullRomCurve3;
  closed: boolean;
  liftA: number;
  liftB: number;
  liftFrom: number;
  liftTo: number;
  level: number;
  levelVel: {v: number};
  sprite: THREE.Sprite;
};

export function SignalScene({model, section, onStop, onFailed, test}: SignalSceneProps) {
  const host = useRef<HTMLDivElement>(null);
  const stopRef = useRef(onStop);
  stopRef.current = onStop;
  const failRef = useRef(onFailed);
  failRef.current = onFailed;

  useEffect(() => {
    const el = host.current;
    const sec = section.current;
    if (!el || !sec) return;
    let disposed = false;
    const cleanup: Array<() => void> = [];
    const controller = new AbortController();
    cleanup.push(() => controller.abort());
    let failed = false;
    const fail = (why: unknown) => {
      if (failed || disposed) return;
      failed = true;
      console.error('[signal]', why);
      renderer.setAnimationLoop(null);
      failRef.current?.();
    };

    const renderer = new THREE.WebGLRenderer({antialias: true, alpha: true, powerPreference: 'high-performance'});
    renderer.setPixelRatio(Math.min(devicePixelRatio, MAX_DPR));
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.opacity = '0';
    el.append(renderer.domElement);
    cleanup.push(() => {
      renderer.setAnimationLoop(null);
      renderer.dispose();
      renderer.forceContextLoss();
      renderer.domElement.remove();
    });
    const onLost = (e: Event) => {
      e.preventDefault();
      fail('webgl context lost');
    };
    renderer.domElement.addEventListener('webglcontextlost', onLost);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(24, 1, 0.001, 50);
    const studio = dressStudio(renderer, scene);
    cleanup.push(() => studio.dispose());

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
      measure();
      wake();
    };

    /* ------------------------------------------------------------ playhead
     * Stop i sits at scroll offset i viewports into the section (the page
     * snaps there, one stop per gesture). pos follows the scroll on a spring. */
    let secTop = 0;
    let vh = 1;
    const measure = () => {
      secTop = sec.getBoundingClientRect().top + scrollY;
      vh = Math.max(1, innerHeight);
    };
    const scrollPos = () => Math.min(LAST, Math.max(0, (scrollY - secTop) / vh));
    let pos = scrollPos();
    const posVel = {v: 0};
    let seeded = false;
    // The step the wheel last asked for, until the page arrives there.
    let stepTo: number | null = null;
    const onScroll = () => {
      if (stepTo !== null && Math.abs(scrollY - (secTop + stepTo * vh)) < 2) stepTo = null;
      wake();
    };
    addEventListener('scroll', onScroll, {passive: true});
    cleanup.push(() => removeEventListener('scroll', onScroll));

    /* One wheel gesture, one stop. CSS snapping alone lets a small trackpad
     * swipe or a single mouse notch spring back, and a hard flick decides for
     * itself; inside the film the wheel is read as gestures instead and each
     * gesture scrolls to the next stop. Touch, keys and the scrollbar keep the
     * page's own snapping. */
    const inFilm = () => scrollY >= secTop - 2 && scrollY <= secTop + LAST * vh + 2;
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
    let spent = false;
    let spentAt = 0;
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || failed) return;
      const dy = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? innerHeight : 1);
      if (!dy || !inFilm() || scrollsItself(e.target, dy)) return;
      const now = performance.now();
      const gap = now - lastWheel;
      const abs = Math.abs(dy);
      // A new gesture: after a pause, a mouse notch, or a fresh flick rising out of a momentum tail.
      const fresh = gap > 200 || (gap > 80 && abs >= 40) || (spent && now - spentAt > 350 && abs >= 40 && lastAbs < 20 && abs > lastAbs * 2);
      lastWheel = now;
      lastAbs = abs;
      if (fresh) spent = false;
      const dir = dy > 0 ? 1 : -1;
      const cur = stepTo ?? Math.round(scrollPos());
      const atEnd = (dir > 0 && cur >= LAST) || (dir < 0 && cur <= 0);
      // Past either end, and resting there: the page scrolls on as usual.
      if (atEnd && stepTo === null && Math.abs(scrollY - (secTop + cur * vh)) < 3) return;
      e.preventDefault();
      if (spent || abs < 2) return;
      spent = true;
      spentAt = now;
      const next = Math.max(0, Math.min(LAST, cur + (atEnd ? 0 : dir)));
      stepTo = next;
      scrollTo({top: secTop + next * vh, behavior: 'smooth'});
    };
    addEventListener('wheel', onWheel, {passive: false});
    cleanup.push(() => removeEventListener('wheel', onWheel));
    const ro = new ResizeObserver(resize);
    ro.observe(el);
    const roPage = new ResizeObserver(() => {
      measure();
      wake();
    });
    roPage.observe(document.body);
    cleanup.push(() => {
      ro.disconnect();
      roPage.disconnect();
      renderer.domElement.removeEventListener('webglcontextlost', onLost);
    });

    /* ------------------------------------------------------------ assembly */
    let asm: Assembly | null = null;
    const units: Unit[] = [];
    let ready = false;
    let droneRadius = 0.12;
    const droneCentre = new THREE.Vector3();
    const tmpBox = new THREE.Box3();
    const boxOf = (nodes: THREE.Object3D[]) => {
      const b = new THREE.Box3();
      for (const n of nodes) b.expandByObject(n);
      return b;
    };
    const byKind = (k: string) => units.filter((u) => u.kind === k);
    const select = (sel: string): Unit[] => {
      const [type, name] = sel.split(':');
      if (type === 'kind') return byKind(name);
      if (type === 'group' && asm) {
        const ids = asm.groups[name] ?? [];
        // A group frames its core part (the motor of the motor group), not its screws.
        const g = ids.map((id) => asm!.units.get(id)).filter((u): u is Unit => Boolean(u));
        const core = g.filter((u) => u.kind === name);
        return core.length ? core : g;
      }
      return [];
    };

    /* ------------------------------------------------- classes and x-ray
     * Every part belongs to one scene class. Each class has its own uniforms:
     * uSolid (the sweep: 1 solid, 0 glass), uLit (brightness: boards not in
     * the story step back). Solid parts render through clones of their studio
     * materials with the sweep cut in; shell, motor and prop meshes also carry
     * a glass twin (a fresnel rim, additive) that shows where the sweep cut. */
    const classOf = (u: Unit): SceneClass => {
      switch (u.kind) {
        case 'fc':
          return 'fc';
        case 'esc':
          return 'esc';
        case 'rx':
          return 'rx';
        // The antenna goes to glass with the frame: the pulse traces it, the board is the subject.
        case 'motor':
          return 'motor';
        case 'prop':
        case 'propnut':
          return 'prop';
        default:
          return 'shell';
      }
    };
    const CLASSES: SceneClass[] = ['shell', 'motor', 'prop', 'fc', 'esc', 'rx'];
    type ClassState = {uSolid: {value: number}; uLit: {value: number}; solidMats: THREE.Material[]; ghost: THREE.ShaderMaterial | null; depthMat?: THREE.ShaderMaterial; solid: number; lit: number; sVel: {v: number}; lVel: {v: number}};
    const shared = {uGlass: {value: 1}, uAxis: {value: new THREE.Vector3(0, 0, -1)}, uMin: {value: 0}, uLen: {value: 1}, uGold: {value: new THREE.Color().copy(GOLD)}};
    const cls = Object.fromEntries(
      CLASSES.map((c) => [c, {uSolid: {value: 1}, uLit: {value: 1}, solidMats: [], ghost: null, solid: 1, lit: 1, sVel: {v: 0}, lVel: {v: 0}} as ClassState]),
    ) as Record<SceneClass, ClassState>;

    const SWEEP_GLSL = /* glsl */ `
      uniform vec3 uAxis; uniform float uMin; uniform float uLen; uniform vec3 uGold;
      uniform float uSolid; uniform float uLit; uniform float uGlass;
      varying vec3 vSigW;
      float sigEdge = 0.035;
      float sigCoord() { return (dot(vSigW, uAxis) - uMin) / uLen; }
      float sigThreshold() { return mix(-sigEdge, 1.0 + sigEdge, uSolid); }
      float sigBand(float c, float th) {
        float live = step(0.002, uSolid) * step(uSolid, 0.998);
        return live * (1.0 - smoothstep(0.0, sigEdge, abs(th - c)));
      }
    `;
    const solidClones = new Map<string, THREE.Material>();
    const solidOf = (src: THREE.Material, c: SceneClass) => {
      const key = `${src.uuid}|${c}`;
      let m = solidClones.get(key);
      if (m) return m;
      m = src.clone();
      const u = cls[c];
      m.onBeforeCompile = (shader) => {
        Object.assign(shader.uniforms, shared, {uSolid: u.uSolid, uLit: u.uLit});
        shader.vertexShader = shader.vertexShader
          .replace('void main() {', 'varying vec3 vSigW;\nvoid main() {')
          .replace('#include <project_vertex>', '#include <project_vertex>\nvSigW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
        shader.fragmentShader = shader.fragmentShader
          .replace('void main() {', `${SWEEP_GLSL}\nvoid main() {\nfloat sigC = sigCoord(); float sigTh = sigThreshold();\nif (sigC > sigTh) discard;`)
          .replace(
            '#include <fog_fragment>',
            'gl_FragColor.rgb = mix(vec3(0.043, 0.039, 0.035), mix(vec3(dot(gl_FragColor.rgb, vec3(0.2126, 0.7152, 0.0722))), gl_FragColor.rgb, 0.4 + 0.6 * uLit), 0.18 + 0.82 * uLit);\ngl_FragColor.rgb += uGold * sigBand(sigC, sigTh) * 1.4;\n#include <fog_fragment>',
          );
      };
      m.customProgramCacheKey = () => 'signal-solid';
      solidClones.set(key, m);
      cls[c].solidMats.push(m);
      return m;
    };
    const ghostOf = (c: SceneClass) => {
      const u = cls[c];
      if (u.ghost) return u.ghost;
      const g = new THREE.ShaderMaterial({
        uniforms: {...shared, uSolid: u.uSolid, uLit: u.uLit, uTint: {value: new THREE.Color(c === 'shell' ? '#efe7da' : '#f5e3bf')}, uGain: {value: c === 'shell' ? 0.95 : 1.0}},
        vertexShader: /* glsl */ `
          varying vec3 vSigW; varying vec3 vN; varying vec3 vV;
          void main() {
            vec4 mv = modelViewMatrix * vec4(position, 1.0);
            vSigW = (modelMatrix * vec4(position, 1.0)).xyz;
            vN = normalize(normalMatrix * normal);
            vV = -mv.xyz;
            gl_Position = projectionMatrix * mv;
          }`,
        fragmentShader: /* glsl */ `
          ${SWEEP_GLSL}
          uniform vec3 uTint; uniform float uGain;
          varying vec3 vN; varying vec3 vV;
          void main() {
            float c = sigCoord(); float th = sigThreshold();
            if (c <= th) discard;
            float f = 1.0 - abs(dot(normalize(vN), normalize(vV)));
            float rim = pow(f, 2.6);
            float edge = pow(f, 4.0);
            vec3 col = uTint * edge * 0.3 * uGlass * uGain * (0.35 + 0.65 * uLit);
            col += uGold * sigBand(c, th) * 0.9;
            gl_FragColor = vec4(col, 1.0);
          }`,
        transparent: true,
        depthWrite: false,
        depthFunc: THREE.LessEqualDepth,
        ...LIGHT,
        side: THREE.FrontSide,
      });
      u.ghost = g;
      return g;
    };
    const ghostDepth = new Map<SceneClass, THREE.ShaderMaterial>();
    const ghostDepthOf = (c: SceneClass) => {
      let m = ghostDepth.get(c);
      if (m) return m;
      const g = ghostOf(c);
      m = new THREE.ShaderMaterial({
        uniforms: g.uniforms,
        vertexShader: g.vertexShader,
        fragmentShader: g.fragmentShader,
        transparent: true,
        colorWrite: false,
        depthWrite: true,
      });
      ghostDepth.set(c, m);
      cls[c].depthMat = m;
      return m;
    };
    cleanup.push(() => {
      for (const m of ghostDepth.values()) m.dispose();
      for (const m of solidClones.values()) m.dispose();
      for (const c of CLASSES) cls[c].ghost?.dispose();
    });

    /* -------------------------------------------------------------- anchors */
    const parentQInv = new THREE.Quaternion();
    let parentScale = 1;
    const upP = new THREE.Vector3(0, 0, 1);
    let liftDist = 0;
    let fcUnits: Unit[] = [];

    /* --------------------------------------------------------------- traces */
    const traces: Trace[] = [];
    const glowTex = (() => {
      const c = document.createElement('canvas');
      c.width = c.height = 64;
      const g = c.getContext('2d')!;
      const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
      grad.addColorStop(0, 'rgba(255,248,225,1)');
      grad.addColorStop(0.18, 'rgba(255,214,110,0.85)');
      grad.addColorStop(0.5, 'rgba(251,182,0,0.22)');
      grad.addColorStop(1, 'rgba(251,182,0,0)');
      g.fillStyle = grad;
      g.fillRect(0, 0, 64, 64);
      return new THREE.CanvasTexture(c);
    })();
    const traceGroup = new THREE.Group();
    scene.add(traceGroup);
    const liftU = {value: new THREE.Vector3()};
    const TRACE_VERT = /* glsl */ `
      uniform vec3 uLift; uniform float uLiftA; uniform float uLiftB; uniform float uLiftFrom; uniform float uLiftTo;
      varying float vU;
      void main() {
        vU = uv.x;
        float w = mix(uLiftA, uLiftB, smoothstep(uLiftFrom, uLiftTo, uv.x));
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position + uLift * w, 1.0);
      }`;
    const TRACE_FRAG = /* glsl */ `
      uniform float uLevel; uniform float uReveal; uniform float uHead; uniform float uHeadAmp; uniform float uClosed;
      uniform vec3 uColor;
      varying float vU;
      void main() {
        float lit = 1.0 - smoothstep(uReveal - 0.015, uReveal + 0.001, vU);
        float d = vU - uHead;
        if (uClosed > 0.5) d = d - floor(d + 0.5);
        float glow = exp(-d * d / 0.0011) * uHeadAmp;
        float tail = step(d, 0.0) * exp(d / 0.09) * uHeadAmp * 0.55;
        float a = uLevel * (0.5 * lit + tail + glow * 1.8);
        vec3 col = mix(uColor, vec3(1.0, 0.95, 0.82), clamp(glow * 0.6, 0.0, 1.0));
        gl_FragColor = vec4(col * a, 1.0);
      }`;
    const addTrace = (group: TraceGroup, k: number, pts: THREE.Vector3[], opts: {closed?: boolean; liftA?: number; liftB?: number; liftFrom?: number; liftTo?: number; radius?: number} = {}) => {
      const curve = new THREE.CatmullRomCurve3(pts, Boolean(opts.closed), 'centripetal');
      const geo = new THREE.TubeGeometry(curve, opts.closed ? 96 : 72, opts.radius ?? droneRadius * 0.0024, 6, Boolean(opts.closed));
      const mat = new THREE.ShaderMaterial({
        uniforms: {
          uLift: liftU,
          uLiftA: {value: opts.liftA ?? 0},
          uLiftB: {value: opts.liftB ?? 0},
          uLiftFrom: {value: opts.liftFrom ?? 0},
          uLiftTo: {value: opts.liftTo ?? 1},
          uLevel: {value: 0},
          uReveal: {value: 0},
          uHead: {value: -1},
          uHeadAmp: {value: 0},
          uClosed: {value: opts.closed ? 1 : 0},
          uColor: {value: new THREE.Color().copy(GOLD)},
        },
        vertexShader: TRACE_VERT,
        fragmentShader: TRACE_FRAG,
        transparent: true,
        depthTest: false,
        depthWrite: false,
        ...LIGHT,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.renderOrder = 10;
      mesh.frustumCulled = false;
      mesh.visible = false;
      const sprite = new THREE.Sprite(new THREE.SpriteMaterial({map: glowTex, color: 0xffffff, blending: THREE.AdditiveBlending, depthTest: false, depthWrite: false, transparent: true, opacity: 0}));
      sprite.renderOrder = 11;
      sprite.scale.setScalar(droneRadius * 0.07);
      sprite.visible = false;
      traceGroup.add(mesh, sprite);
      traces.push({group, k, mesh, mat, curve, closed: Boolean(opts.closed), liftA: opts.liftA ?? 0, liftB: opts.liftB ?? 0, liftFrom: opts.liftFrom ?? 0, liftTo: opts.liftTo ?? 1, level: 0, levelVel: {v: 0}, sprite});
    };
    // Radio waves: rings that close in on the antenna tip.
    const rings: THREE.Mesh[] = [];
    const ringMat = new THREE.MeshBasicMaterial({color: GOLD, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthTest: false, depthWrite: false, side: THREE.DoubleSide});
    const ringGeo = new THREE.RingGeometry(0.988, 1, 128);
    const antTip = new THREE.Vector3();
    const antBase = new THREE.Vector3();
    // Where the radio rings start: the receiver's edge nearest its antenna (the U.FL end).
    const rxRingAt = new THREE.Vector3();
    let antSet = false;
    let antReach = 0.05;
    cleanup.push(() => {
      for (const t of traces) {
        t.mesh.geometry.dispose();
        t.mat.dispose();
        (t.sprite.material as THREE.Material).dispose();
      }
      glowTex.dispose();
      ringGeo.dispose();
      for (const r of rings) (r.material as THREE.Material).dispose();
      ringMat.dispose();
    });

    /* ------------------------------------------------------- motors, props */
    type Spinner = {node: THREE.Object3D; q0: THREE.Quaternion; p0: THREE.Vector3; centre: THREE.Vector3; axis: THREE.Vector3; dir: number; prop: boolean};
    const spinners: Spinner[] = [];
    const discs: Array<{mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial}> = [];
    const propMeshes: THREE.Mesh[] = [];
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
    cleanup.push(() => {
      discTex.dispose();
      discGeo.dispose();
      for (const d of discs) d.mat.dispose();
    });
    const qTmp = new THREE.Quaternion();
    const vTmp = new THREE.Vector3();
    const setTurn = (s: Spinner, ang: number) => {
      qTmp.setFromAxisAngle(s.axis, ang * s.dir);
      s.node.quaternion.copy(qTmp).multiply(s.q0);
      vTmp.copy(s.p0).sub(s.centre).applyQuaternion(qTmp).add(s.centre);
      s.node.position.copy(vTmp);
    };

    /* --------------------------------------------------------------- setup */
    const setup = () => {
      if (!asm) return;
      const parent = units[0]?.node.parent;
      if (!parent) return;
      asm.world.updateMatrixWorld(true);
      parent.getWorldQuaternion(parentQInv).invert();
      parentScale = parent.getWorldScale(new THREE.Vector3()).x || 1;
      upP.copy(UP).applyQuaternion(parentQInv).normalize();

      const whole = boxOf(units.map((u) => u.node));
      const sphere = whole.getBoundingSphere(new THREE.Sphere());
      droneRadius = sphere.radius;
      droneCentre.copy(sphere.center);
      camera.near = droneRadius / 200;
      camera.far = droneRadius * 40;
      // The sweep runs nose (+z) to tail.
      shared.uAxis.value.set(0, 0, -1);
      shared.uMin.value = -whole.max.z;
      shared.uLen.value = Math.max(1e-6, whole.max.z - whole.min.z);

      // Materials: every mesh to its class's solid clone, glass twins for the shell.
      for (const u of units) {
        const c = classOf(u);
        u.node.traverse((o) => {
          if (!(o instanceof THREE.Mesh) || o.userData.sigGhost) return;
          o.material = solidOf(o.material as THREE.Material, c);
          if (c === 'shell' || c === 'motor' || c === 'prop') {
            const g = new THREE.Mesh(o.geometry, ghostOf(c));
            g.userData.sigGhost = true;
            g.frustumCulled = false;
            g.renderOrder = 1;
            // Depth first, colour second: only the glass nearest the lens
            // draws, so no standoff or screw shows through another.
            const d = new THREE.Mesh(o.geometry, ghostDepthOf(c));
            d.userData.sigGhost = true;
            d.frustumCulled = false;
            d.renderOrder = 0.5;
            o.add(d, g);
          }
          if (c === 'prop') propMeshes.push(o);
        });
      }

      // Anchors, all seated.
      const rx = byKind('rx');
      const ant = byKind('rxant');
      const fc = byKind('fc');
      const esc = byKind('esc');
      const motors = byKind('motor');
      const props = byKind('prop');
      fcUnits = asm.groups.fc?.map((id) => asm!.units.get(id)).filter((u): u is Unit => Boolean(u)) ?? fc;
      if (!rx.length || !fc.length || !esc.length) return;
      const rxBox = boxOf(rx.map((u) => u.node));
      const fcBox = boxOf(fc.map((u) => u.node));
      const escBox = boxOf(esc.map((u) => u.node));
      const rxC = rxBox.getCenter(new THREE.Vector3());
      const fcC = fcBox.getCenter(new THREE.Vector3());
      const escC = escBox.getCenter(new THREE.Vector3());
      const fcSize = fcBox.getSize(new THREE.Vector3());
      const escSize = escBox.getSize(new THREE.Vector3());
      liftDist = Math.max(escSize.x, escSize.z) * 0.42;

      // The antenna: its farthest point from the receiver is the tip.
      let tip = rxC.clone();
      let base = rxC.clone();
      if (ant.length) {
        let far = -1;
        let near = Infinity;
        const v = new THREE.Vector3();
        for (const a of ant)
          a.node.traverse((o) => {
            if (!(o instanceof THREE.Mesh)) return;
            const p = o.geometry.attributes.position;
            for (let i = 0; i < p.count; i += 2) {
              v.fromBufferAttribute(p, i).applyMatrix4(o.matrixWorld);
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
      antTip.copy(tip);
      antBase.copy(base);
      rxBox.clampPoint(base, rxRingAt);
      rxRingAt.y = rxBox.max.y;
      antSet = ant.length > 0;
      antReach = Math.max(droneRadius * 0.08, tip.distanceTo(rxC));
      addTrace('ant', 0, [tip, tip.clone().lerp(base, 0.5), base, rxC.clone().setY(rxBox.max.y)]);

      // CRSF: up off the receiver, over to the flight controller's edge, onto its centre.
      const fcTop = fcBox.max.y + droneRadius * 0.004;
      const toRx = rxC.clone().sub(fcC).setY(0).normalize();
      const fcEdge = fcC.clone().addScaledVector(toRx, Math.max(fcSize.x, fcSize.z) * 0.46).setY(fcTop);
      const r0 = rxC.clone().setY(rxBox.max.y);
      const r1 = r0.clone().setY(Math.max(rxBox.max.y, fcTop) + droneRadius * 0.05);
      const mid = r1.clone().lerp(fcEdge, 0.5).setY(fcTop + droneRadius * 0.06);
      addTrace('crsf', 0, [r0, r1, mid, fcEdge, fcC.clone().setY(fcTop)], {liftA: 0, liftB: 1, liftFrom: 0.45, liftTo: 0.85});

      // The loop: once round the flight controller.
      const loopR = Math.max(fcSize.x, fcSize.z) * 0.6;
      const loopPts: THREE.Vector3[] = [];
      for (let i = 0; i < 48; i++) {
        const a = (i / 48) * Math.PI * 2;
        loopPts.push(new THREE.Vector3(fcC.x + Math.cos(a) * loopR, fcTop, fcC.z + Math.sin(a) * loopR));
      }
      addTrace('loop', 0, loopPts, {closed: true, liftA: 1, liftB: 1});

      // DShot and phase wires, one set per motor.
      const motorCs = motors.map((m) => boxOf([m.node]));
      motors.forEach((m, k) => {
        const mb = motorCs[k];
        const mc = mb.getCenter(new THREE.Vector3());
        const d = mc.clone().sub(escC).setY(0).normalize();
        const side = new THREE.Vector3().crossVectors(UP, d).normalize();
        const a = fcC.clone().addScaledVector(d, Math.max(fcSize.x, fcSize.z) * 0.3).setY(fcBox.min.y);
        const b = escC.clone().addScaledVector(d, Math.max(escSize.x, escSize.z) * 0.3).setY(escBox.max.y);
        addTrace('dshot', k, [a, a.clone().lerp(b, 0.5).addScaledVector(d, droneRadius * 0.01), b], {liftA: 1, liftB: 0});
        // Three phase wires from the controller's corner out along the arm to the motor.
        const s = escC.clone().addScaledVector(d, Math.max(escSize.x, escSize.z) * 0.42).setY(escBox.max.y);
        const e = mc.clone().setY(mb.min.y + (mb.max.y - mb.min.y) * 0.3);
        const armY = Math.min(escBox.min.y, e.y);
        const w = droneRadius * 0.011;
        for (let j = 0; j < 3; j++) {
          const o = (j - 1) * w;
          const p0 = s.clone().addScaledVector(side, o);
          const p1 = s.clone().lerp(e, 0.2).setY(armY).addScaledVector(side, o);
          const p2 = s.clone().lerp(e, 0.8).setY(armY).addScaledVector(side, o);
          const p3 = e.clone().addScaledVector(side, o * 0.6);
          addTrace('phase', j, [p0, p1, p2, p3], {radius: droneRadius * 0.0019});
        }
      });

      // Rings for the radio link.
      for (let i = 0; i < 3; i++) {
        const r = new THREE.Mesh(ringGeo, ringMat.clone());
        r.renderOrder = 12;
        r.visible = false;
        r.position.copy(rxRingAt);
        rings.push(r);
        scene.add(r);
      }

      // Spinners: motors and props turn about the drone's up through the motor's centre.
      const parentP = parent;
      const motorCentresP = motorCs.map((b) => parentP.worldToLocal(b.getCenter(new THREE.Vector3())));
      const propDir = (p: Unit) => (/ccw/i.test(p.label) ? 1 : -1);
      const nearestMotor = (cP: THREE.Vector3) => motorCentresP.reduce((best, m, i) => (m.distanceTo(cP) < motorCentresP[best].distanceTo(cP) ? i : best), 0);
      const dirOfMotor = new Map<number, number>();
      for (const p of props) {
        const cP = parentP.worldToLocal(boxOf([p.node]).getCenter(new THREE.Vector3()));
        const mi = nearestMotor(cP);
        dirOfMotor.set(mi, propDir(p));
        const centre = motorCentresP[mi]?.clone() ?? cP;
        spinners.push({node: p.node, q0: p.node.quaternion.clone(), p0: p.node.position.clone(), centre, axis: upP.clone(), dir: propDir(p), prop: true});
        // The blur disc, flat on the prop's plane, sized to its sweep.
        const pb = boxOf([p.node]);
        const ps = pb.getSize(new THREE.Vector3());
        const mcW = motorCs[mi]?.getCenter(new THREE.Vector3()) ?? pb.getCenter(new THREE.Vector3());
        const mat = new THREE.MeshBasicMaterial({map: discTex, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide});
        const disc = new THREE.Mesh(discGeo, mat);
        disc.rotation.x = -Math.PI / 2;
        disc.position.set(mcW.x, pb.getCenter(new THREE.Vector3()).y, mcW.z);
        disc.scale.setScalar(Math.max(ps.x, ps.z) * 0.5 * 1.02);
        disc.visible = false;
        disc.renderOrder = 3;
        scene.add(disc);
        discs.push({mesh: disc, mat});
      }
      motors.forEach((m, i) => {
        spinners.push({node: m.node, q0: m.node.quaternion.clone(), p0: m.node.position.clone(), centre: motorCentresP[i].clone(), axis: upP.clone(), dir: dirOfMotor.get(i) ?? 1, prop: false});
      });
      for (const t of traces) t.sprite.scale.setScalar(droneRadius * 0.045);
      solveFraming();
    };

    /* -------------------------------------------------------------- framing */
    type Frame = {target: THREE.Vector3; box: THREE.Vector3[]};
    let frames: Frame[] = [];
    const applyLift = (k: number) => {
      for (const u of fcUnits) u.node.position.copy(u.base).addScaledVector(upP, (liftDist * k) / parentScale);
    };
    const solveFraming = () => {
      if (!asm) return;
      frames = STOPS.map((s) => {
        applyLift(s.lift);
        asm!.world.updateMatrixWorld(true);
        const sel = s.frame.flatMap(select);
        const b = sel.length ? boxOf(sel.map((u) => u.node)) : boxOf(units.map((u) => u.node));
        if (s.frame.includes('anchor:ant') && antSet) b.expandByPoint(antTip);
        const corners = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => new THREE.Vector3(i & 1 ? b.max.x : b.min.x, i & 2 ? b.max.y : b.min.y, i & 4 ? b.max.z : b.min.z));
        return {target: b.getCenter(new THREE.Vector3()), box: corners};
      });
      applyLift(0);
      asm.world.updateMatrixWorld(true);
    };
    const fF = new THREE.Vector3();
    const fR = new THREE.Vector3();
    const fU = new THREE.Vector3();
    const fD = new THREE.Vector3();
    const fitDistance = (f: Frame, s: StopDef) => {
      const cp = Math.cos(s.pitch);
      fF.set(-cp * Math.cos(s.yaw), -Math.sin(s.pitch), -cp * Math.sin(s.yaw));
      fR.crossVectors(fF, UP).normalize();
      fU.crossVectors(fR, fF);
      let w = 0;
      let h = 0;
      let d = 0;
      for (const c of f.box) {
        fD.subVectors(c, f.target);
        w = Math.max(w, Math.abs(fD.dot(fR)));
        h = Math.max(h, Math.abs(fD.dot(fU)));
        d = Math.max(d, -fD.dot(fF));
      }
      const tanV = Math.tan(THREE.MathUtils.degToRad(s.fov) / 2);
      // Fit into the room the shift leaves, so a subject beside the words never runs under them.
      const roomX = 1 - Math.abs(s.shift[0]) * 0.9;
      // Only the caption side is kept clear; a vertical shift may bleed (the cover sits under the wordmark).
      const roomY = 1;
      return Math.max(h / (s.fill * tanV * roomY), w / (s.fill * tanV * camera.aspect * roomX)) + d * 0.5;
    };

    /* --------------------------------------------------------------- camera */
    const cam = {target: new THREE.Vector3(), pos: new THREE.Vector3(), fov: 24, sx: 0, sy: 0};
    const want = {target: new THREE.Vector3(), pos: new THREE.Vector3(), fov: 24, sx: 0, sy: 0};
    const camVel = Array.from({length: 9}, () => ({v: 0}));
    let camSeeded = false;
    const lean = {x: 0, y: 0, tx: 0, ty: 0};
    const onPointer = (e: PointerEvent) => {
      lean.tx = (e.clientX / innerWidth) * 2 - 1;
      lean.ty = (e.clientY / innerHeight) * 2 - 1;
      wake();
    };
    addEventListener('pointermove', onPointer, {passive: true});
    cleanup.push(() => removeEventListener('pointermove', onPointer));

    const solveCamera = (p: number) => {
      if (!frames.length) return;
      const i = Math.min(LAST - 1, Math.floor(p));
      const raw = clamp01(p - i);
      const t = easeInOut(raw);
      const A = STOPS[i];
      const B = STOPS[Math.min(LAST, i + 1)];
      const FA = frames[i];
      const FB = frames[Math.min(LAST, i + 1)];
      const dA = fitDistance(FA, A);
      const dB = fitDistance(FB, B);
      let dist = Math.exp(THREE.MathUtils.lerp(Math.log(dA), Math.log(dB), t));
      want.target.lerpVectors(FA.target, FB.target, t);
      let yaw = lerpAngle(A.yaw, B.yaw, t);
      let pitch = THREE.MathUtils.lerp(A.pitch, B.pitch, t);
      // Between subjects far apart: pull back and crane up, then settle in.
      const sep = Math.min(1, FA.target.distanceTo(FB.target) / Math.max(1e-6, droneRadius));
      const arc = Math.sin(Math.PI * raw);
      dist *= 1 + 0.35 * arc * sep;
      pitch += 0.08 * arc * sep;
      yaw += lean.x * 0.025;
      pitch = THREE.MathUtils.clamp(pitch + lean.y * 0.015, 0.05, 1.45);
      const cp = Math.cos(pitch);
      want.pos.set(want.target.x + cp * Math.cos(yaw) * dist, want.target.y + Math.sin(pitch) * dist, want.target.z + cp * Math.sin(yaw) * dist);
      want.fov = THREE.MathUtils.lerp(A.fov, B.fov, t);
      want.sx = THREE.MathUtils.lerp(A.shift[0], B.shift[0], t);
      want.sy = THREE.MathUtils.lerp(A.shift[1], B.shift[1], t);
    };
    const applyCamera = (dt: number) => {
      const k = camSeeded ? 0.18 : 0;
      (['x', 'y', 'z'] as const).forEach((a, i) => {
        cam.target[a] = k ? damp(cam.target[a], want.target[a], camVel[i], k, dt) : want.target[a];
        cam.pos[a] = k ? damp(cam.pos[a], want.pos[a], camVel[i + 3], k, dt) : want.pos[a];
      });
      cam.fov = k ? damp(cam.fov, want.fov, camVel[6], k, dt) : want.fov;
      cam.sx = k ? damp(cam.sx, want.sx, camVel[7], k, dt) : want.sx;
      cam.sy = k ? damp(cam.sy, want.sy, camVel[8], k, dt) : want.sy;
      camSeeded = true;
      camera.position.copy(cam.pos);
      camera.up.copy(UP);
      camera.lookAt(cam.target);
      camera.fov = cam.fov;
      camera.setViewOffset(W, H, (-cam.sx * W) / 2, (cam.sy * H) / 2, W, H);
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld();
    };

    /* ----------------------------------------------------------------- loop */
    let running = false;
    let last = performance.now();
    let clock = 0;
    let lastStop = -1;
    /** Stop the film has settled on, and when (clock seconds); -1 while travelling. */
    let arrived = -1;
    let arrivedAt = 0;
    let turnAng = 0;
    let turnFrom = 0;
    // Props clocked a sixth of a turn (half the blade spacing): on the cover
    // the near blade then lies sideways instead of hanging over the buy row.
    let spinAng = Math.PI / 3 - 0.45 + (PROP_CLOCK[model] ?? 0);
    let spinVel = 0;
    let discAmt = 0;
    const discVel = {v: 0};
    let liftK = 0;
    const liftVel = {v: 0};
    let dirty = true;

    const stopLevel = (g: TraceGroup, i: number) => {
      const t = STOPS[i].traces;
      if (t === 'map') return LEVEL.map;
      if (t === 'none') return 0;
      if (t.includes(g)) return LEVEL.active;
      return pastTraces(i).has(g) ? LEVEL.past : 0;
    };

    const frame = () => {
      try {
        const now = performance.now();
        const dt = Math.min(0.05, (now - last) / 1000);
        last = now;
        clock += dt;
        let moving = false;
        const goal = scrollPos();
        if (!seeded) {
          pos = goal;
          seeded = true;
        }
        pos = damp(pos, goal, posVel, 0.32, dt);
        if (Math.abs(pos - goal) < 2e-4 && Math.abs(posVel.v) < 1e-3) {
          pos = goal;
          posVel.v = 0;
        } else moving = true;
        lean.x += (lean.tx - lean.x) * (1 - Math.exp(-dt * 3));
        lean.y += (lean.ty - lean.y) * (1 - Math.exp(-dt * 3));
        if (Math.abs(lean.tx - lean.x) > 1e-3 || Math.abs(lean.ty - lean.y) > 1e-3) moving = true;

        const near = Math.round(pos);
        if (near !== lastStop) {
          lastStop = near;
          stopRef.current?.(near);
        }
        const settled = Math.abs(pos - near) < 0.02 && Math.abs(goal - near) < 0.01;
        if (settled && arrived !== near) {
          arrived = near;
          arrivedAt = clock;
          if (STOPS[near].action === 'turn') turnFrom = turnAng;
        }
        if (!settled && Math.abs(pos - arrived) > 0.25) arrived = -1;
        const since = arrived >= 0 ? clock - arrivedAt : -1;
        const stop = STOPS[near];

        // Overlay: the opening fades as the drone leaves the cover, the kit rises at the end.
        const open = 1 - smooth(pos / 0.55);
        const endIn = smooth((pos - (LAST - 0.6)) / 0.6);
        sec.style.setProperty('--film-open', open.toFixed(3));
        sec.style.setProperty('--film-end', endIn.toFixed(3));
        sec.toggleAttribute('data-open', open > 0.4);
        sec.toggleAttribute('data-end', endIn > 0.5);

        if (asm && units.length) {
          solveCamera(pos);
          applyCamera(dt);
          if (Math.abs(cam.pos.distanceTo(want.pos)) > droneRadius * 1e-4 || Math.abs(camVel[0].v) + Math.abs(camVel[3].v) > 1e-5) moving = true;
        }

        if (ready) {
          // Scrubbed state: sweep, lit boards, lift.
          const i0 = Math.min(LAST - 1, Math.floor(pos));
          const f = clamp01(pos - i0);
          const A = STOPS[i0];
          const B = STOPS[Math.min(LAST, i0 + 1)];
          const sweepT = smooth(f);
          for (const c of CLASSES) {
            const st = cls[c];
            const solidA = c === 'shell' || c === 'motor' || c === 'prop' ? A.solid[c] : 1;
            const solidB = c === 'shell' || c === 'motor' || c === 'prop' ? B.solid[c] : 1;
            st.solid = THREE.MathUtils.lerp(solidA, solidB, sweepT);
            const litA = !A.lit || A.lit.includes(c) ? 1 : 0;
            const litB = !B.lit || B.lit.includes(c) ? 1 : 0;
            const litGoal = THREE.MathUtils.lerp(litA, litB, smooth(f * 1.4 - 0.2));
            st.lit = damp(st.lit, litGoal, st.lVel, 0.2, dt);
            if (Math.abs(st.lit - litGoal) > 1e-3) moving = true;
            st.uSolid.value = st.solid;
            st.uLit.value = st.lit;
            const showSolid = st.solid > 0.001;
            const showGhost = st.solid < 0.999;
            for (const m of st.solidMats) m.visible = showSolid;
            if (st.ghost) st.ghost.visible = showGhost;
            if (st.depthMat) st.depthMat.visible = showGhost;
          }
          shared.uGlass.value = THREE.MathUtils.lerp(A.glass ?? 1, B.glass ?? 1, smooth(f));
          const liftGoal = THREE.MathUtils.lerp(A.lift, B.lift, smooth(f));
          liftK = damp(liftK, liftGoal, liftVel, 0.25, dt);
          if (Math.abs(liftK - liftGoal) > 1e-4) moving = true;
          applyLift(liftK);
          liftU.value.copy(UP).multiplyScalar(liftDist * liftK);

          // The signal path.
          const sched = SCHEDULE[stop.id];
          for (const t of traces) {
            const goalL = stopLevel(t.group, near);
            t.level = damp(t.level, goalL, t.levelVel, 0.22, dt);
            if (Math.abs(t.level - goalL) > 1e-3) moving = true;
            const s = sched?.[t.group];
            const isActive = Array.isArray(stop.traces) && stop.traces.includes(t.group);
            let reveal = 1;
            let head = -1;
            let amp = 0;
            if (isActive && s) {
              if (since < 0) {
                reveal = t.closed && t.level > 0.05 ? 1 : 0;
              } else {
                const laps = s.laps ?? 1;
                const k = (since - s.at - (s.stagger ?? 0) * t.k) / s.dur;
                const h = clamp01(k) * laps;
                head = h;
                reveal = t.closed ? 1 : Math.min(1, h);
                amp = k <= 0 ? 0 : k >= 1 ? Math.max(0, 1 - (k - 1) * 4) : Math.min(1, k * 6);
                if (k < 1.3) moving = true;
              }
            }
            t.mat.uniforms.uLevel.value = t.level;
            t.mat.uniforms.uReveal.value = reveal;
            t.mat.uniforms.uHead.value = t.closed ? head % 1 : head;
            t.mat.uniforms.uHeadAmp.value = amp;
            t.mesh.visible = t.level > 0.004 && (reveal > 0 || amp > 0);
            // The bright bead at the head.
            const sm = t.sprite.material as THREE.SpriteMaterial;
            sm.opacity = amp * t.level * 0.85;
            t.sprite.visible = sm.opacity > 0.01 && head >= 0;
            if (t.sprite.visible) {
              const u = t.closed ? ((head % 1) + 1) % 1 : clamp01(head);
              t.curve.getPointAt(u, t.sprite.position);
              const w = THREE.MathUtils.lerp(t.liftA, t.liftB, smooth((u - t.liftFrom) / Math.max(1e-6, t.liftTo - t.liftFrom)));
              t.sprite.position.addScaledVector(liftU.value, w);
            }
          }
          // Radio waves closing on the antenna.
          const airS = sched?.air;
          rings.forEach((r, i) => {
            if (!airS || since < 0 || stop.id !== 'link') {
              r.visible = false;
              return;
            }
            // One ring at a time, out from the antenna and gone: the link, not a show.
            const k = (since - airS.at - i * 0.9) / 1.0;
            if (i > 1 || k <= 0 || k >= 1) {
              r.visible = false;
              if (i <= 1 && k < 1) moving = true;
              return;
            }
            moving = true;
            r.visible = true;
            r.quaternion.copy(camera.quaternion);
            const e = 1 - (1 - k) ** 3;
            // At most a quarter of the screen across, whatever the framing.
            const maxR = 0.25 * r.position.distanceTo(camera.position) * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);
            r.scale.setScalar(maxR * (0.06 + 0.94 * e));
            (r.material as THREE.MeshBasicMaterial).opacity = Math.min(1, k * 8) * (1 - k) * 0.55;
          });

          // Motors turn over on arriving at the power stop.
          if (stop.action === 'turn' && since >= 0) {
            const k = clamp01((since - 0.7) / 2.6);
            turnAng = turnFrom + easeInOut(k) * Math.PI * 2.5;
            if (k < 1) moving = true;
          }
          // Props spin up to a blur at the thrust stop, and wind down after.
          const spinning = stop.action === 'spin' && since >= 0;
          const spinGoal = spinning ? 70 * smooth(since / 2.2) : 0;
          spinVel += (spinGoal - spinVel) * (1 - Math.exp(-dt * (spinning ? 2.2 : 3.5)));
          if (spinVel < 0.02 && !spinning) spinVel = 0;
          spinAng += spinVel * dt;
          const discGoal = spinning ? smooth((since - 1.0) / 1.1) : 0;
          discAmt = damp(discAmt, discGoal, discVel, 0.18, dt);
          if (Math.abs(discAmt - discGoal) < 1e-3) discAmt = discGoal;
          const blurred = discAmt > 0.985;
          // Once the blur is full the blades are gone: a still disc needs no frames.
          if (spinVel > 0 && !blurred) moving = true;
          if (Math.abs(discAmt - discGoal) > 0) moving = true;
          for (const d of discs) {
            d.mat.opacity = discAmt * 0.95;
            d.mesh.visible = discAmt > 0.01;
          }
          for (const m of propMeshes) m.visible = !blurred;
          for (const s of spinners) setTurn(s, turnAng + (s.prop ? spinAng : 0));
        }

        if (asm) {
          renderer.render(scene, camera);
          dirty = false;
        }
        if (!moving && !dirty) {
          running = false;
          renderer.setAnimationLoop(null);
        }
      } catch (e) {
        fail(e);
      }
    };
    const wake = () => {
      dirty = true;
      if (running || failed || disposed) return;
      running = true;
      last = performance.now();
      renderer.setAnimationLoop(frame);
    };
    measure();
    resize();

    if (test) {
      (window as unknown as {__signal: unknown}).__signal = {
        get pos() {
          return pos;
        },
        get ready() {
          return ready;
        },
        get running() {
          return running;
        },
        get arrived() {
          return arrived;
        },
        get since() {
          return arrived >= 0 ? clock - arrivedAt : -1;
        },
        /** A still of the canvas as it is now (stills for the column layout). */
        capture() {
          // On the page colour: the glass adds light without alpha, so a
          // transparent capture would lose it.
          scene.background = new THREE.Color('#0b0a09');
          renderer.render(scene, camera);
          const url = renderer.domElement.toDataURL('image/png');
          scene.background = null;
          return url;
        },
        scene,
        camera,
        THREE,
        stops: STOPS,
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
        },
        onChunk: (landed) => {
          if (disposed || !asm) return;
          units.push(...landed);
          for (const u of landed)
            u.node.traverse((o) => {
              if (o instanceof THREE.Mesh) o.frustumCulled = false;
            });
          // Provisional framing from what has landed, so the cover shows at once.
          asm.world.updateMatrixWorld(true);
          const whole = boxOf(units.map((u) => u.node));
          if (!whole.isEmpty()) {
            const s = whole.getBoundingSphere(new THREE.Sphere());
            droneRadius = s.radius;
            camera.near = droneRadius / 200;
            camera.far = droneRadius * 40;
            solveFraming();
          }
          renderer.domElement.style.opacity = '1';
          wake();
        },
      }).catch((e: unknown) => {
        if ((e as Error)?.name === 'AbortError') return null;
        throw e;
      });
      if (disposed) return;
      setup();
      ready = true;
      // Compile the x-ray variants now, so the first sweep never stalls a frame.
      void renderer.compileAsync(scene, camera).catch(() => {});
      wake();
    })().catch((e: unknown) => fail(e));

    return () => {
      disposed = true;
      for (const fn of cleanup.reverse()) fn();
      asm?.dispose();
    };
  }, [model, section, test]);

  return <div ref={host} aria-hidden="true" className="film-canvas" />;
}
