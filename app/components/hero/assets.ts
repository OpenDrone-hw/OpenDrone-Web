import * as THREE from 'three';
import {MeshoptDecoder} from 'three/addons/libs/meshopt_decoder.module.js';
import {ModelLoader} from '~/lib/model-loader';
import {studioMaterial, type CarbonMaps} from './studio';
import {chunkDownloads, fetchModelBytes, fetchModelJson, sortChunks, type Chunk} from './preload';

/*
 * Loads one assembly (public/models/<folder>/, built by scripts/hero-assets/
 * explode, see docs/hero-studio.md): studio.json (beat copy), explode.json
 * (every part's timed moves) and the chunked GLBs, streamed in build order.
 * Each chunk is dressed in studio materials the moment it lands and handed to
 * `onChunk`, so the scene can play its parts flying home while the rest of the
 * drone downloads.
 */

export type ExplodeMove = {v: [number, number, number]; t: number; dur: number};
export type ExplodeDef = {
  id: string;
  label: string;
  kind: string;
  moves: ExplodeMove[];
  c?: number[];
  axis?: number[] | null;
  anchor?: string | null;
};
export type Unit = ExplodeDef & {
  node: THREE.Object3D;
  base: THREE.Vector3;
  /** Seated rotation, as the node landed. */
  q0?: THREE.Quaternion;
  /** Motors only: the bodies that turn with the prop (bell, magnets, shaft),
   *  one group under the motor node, spinning about its local +Y (the shaft). */
  bell?: THREE.Group;
};

/**
 * One node that turns about a motor shaft. `axis` (unit) and `pivot` are in
 * the node's own space, unscaled, so any pose code can spin it in place:
 * quaternion = q0 * R(axis, angle), position corrected so `pivot` stays put
 * (see `spinPart`).
 */
export type SpinPart = {
  node: THREE.Object3D;
  /** The unit this node is (prop, nut, screw), or null for the motor's bell group. */
  unit: Unit | null;
  axis: THREE.Vector3;
  pivot: THREE.Vector3;
  q0: THREE.Quaternion;
  /** Position correction last applied by `spinPart`. */
  shift: THREE.Vector3;
};
/** Everything that turns on one motor: bell, prop, prop nut or prop screws. */
export type Rotor = {
  motor: Unit;
  prop: Unit | null;
  /** +1 turns counterclockwise seen from above the drone, -1 clockwise (from the prop's hand). */
  dir: 1 | -1;
  /** Shaft axis and a point on it, in the assembly's part space (seated). */
  axis: THREE.Vector3;
  origin: THREE.Vector3;
  parts: SpinPart[];
};

export type BeatCopy = {
  id: string;
  title: string;
  note: string;
  handle?: string;
  caption?: string;
  /** The sales line of the shot: a hook, one sentence, up to three features. */
  headline?: string;
  pitch?: string;
  features?: Array<{title: string; detail: string}>;
};
/** Per-drone framing overrides for the shared shot list (yaw, pitch, fill...). */
export type ShotOverrides = Record<string, Record<string, unknown>>;
type StudioJson = {yAxisUp?: boolean; beats: BeatCopy[]; shots?: ShotOverrides};

export type Assembly = {
  /** Holds the drone in three's y-up world. */
  world: THREE.Group;
  /** Parent of every part node (CAD z-up space). */
  parts: THREE.Group;
  units: Map<string, Unit>;
  groups: Record<string, string[]>;
  beats: BeatCopy[];
  shots: ShotOverrides;
  /** One per motor, rebuilt as chunks land (complete once the drive and frame
   *  chunks are in). Spin them with `spinRotors`. */
  rotors: Rotor[];
  dispose(): void;
};

/** Smootherstep: each move eases off and settles with no kink at either end. */
export const moveEase = (x: number) => x * x * x * (x * (6 * x - 15) + 10);
const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);

/** A part's offset from its seated place at explode progress p. */
export function offsetAt(moves: readonly ExplodeMove[], p: number, out: THREE.Vector3) {
  out.set(0, 0, 0);
  for (const m of moves) {
    const q = moveEase(clamp01((p - m.t) / m.dur));
    out.x += m.v[0] * q;
    out.y += m.v[1] * q;
    out.z += m.v[2] * q;
  }
  return out;
}

const tmp = new THREE.Vector3();
export function applyExplode(units: Iterable<Unit>, p: number) {
  for (const u of units) u.node.position.copy(u.base).add(offsetAt(u.moves, p, tmp));
}

const qTmp = new THREE.Quaternion();
const vTmp = new THREE.Vector3();
const vTmp2 = new THREE.Vector3();
/**
 * Turn one part to `angle` about its shaft: its seated rotation, then the
 * spin; its position is corrected by the change in where the pivot lands, so
 * it is safe to call every frame after the caller has set the node's position
 * (explode, springs) or without touching it at all.
 */
export function spinPart(p: SpinPart, angle: number) {
  qTmp.setFromAxisAngle(p.axis, angle);
  p.node.quaternion.copy(p.q0).multiply(qTmp);
  if (!p.unit) return;
  const s = p.node.scale;
  vTmp.copy(p.pivot).multiply(s).applyQuaternion(p.q0);
  vTmp2.copy(p.pivot).multiply(s).applyQuaternion(p.node.quaternion);
  vTmp.sub(vTmp2);
  p.node.position.sub(p.shift).add(vTmp);
  p.shift.copy(vTmp);
}
/** Spin every rotor: `angle` in radians, each rotor turning its own hand. */
export function spinRotors(rotors: readonly Rotor[], angle: number) {
  for (const r of rotors) for (const p of r.parts) spinPart(p, angle * r.dir);
}

/**
 * Rotors from the seated units: each motor's shaft (its node's +Y through its
 * origin, build_explode.py), the prop nearest that shaft, prop nuts on it and
 * the screws anchored to the motor above its middle (prop screws, not the
 * mount screws under the arm).
 */
export function buildRotors(units: ReadonlyMap<string, Unit>): Rotor[] {
  const all = [...units.values()];
  const motors = all.filter((u) => u.kind === 'motor' && u.bell);
  const shafts = motors.map((m) => ({
    m,
    axis: new THREE.Vector3(0, 1, 0).applyQuaternion(m.q0 ?? m.node.quaternion).normalize(),
    origin: m.base.clone(),
  }));
  const centre = (u: Unit) => (u.c && u.c.length === 3 ? new THREE.Vector3(u.c[0], u.c[1], u.c[2]) : u.base.clone());
  const lineDist = (p: THREE.Vector3, s: (typeof shafts)[number]) => {
    const d = p.clone().sub(s.origin);
    return d.addScaledVector(s.axis, -d.dot(s.axis)).length();
  };
  const nearestShaft = (u: Unit) => shafts.reduce<(typeof shafts)[number] | null>((b, s) => (!b || lineDist(centre(u), s) < lineDist(centre(u), b) ? s : b), null);
  const on = new Map(shafts.map((s) => [s, [] as Unit[]]));
  for (const u of all) {
    if (u.kind === 'prop' || u.kind === 'propnut') {
      const s = nearestShaft(u);
      if (s) on.get(s)!.push(u);
    } else if (u.kind === 'screw' && u.anchor) {
      const s = shafts.find((x) => x.m.id === u.anchor);
      if (s && centre(u).sub(centre(s.m)).dot(s.axis) > 0) on.get(s)!.push(u);
    }
  }
  const part = (u: Unit, s: (typeof shafts)[number]): SpinPart => {
    const q0 = (u.q0 ?? u.node.quaternion).clone();
    const inv = new THREE.Matrix4().compose(u.base, q0, u.node.scale).invert();
    // The pivot: the point of the shaft level with the part's centre.
    const c = centre(u);
    const onShaft = s.origin.clone().addScaledVector(s.axis, c.clone().sub(s.origin).dot(s.axis));
    return {
      node: u.node,
      unit: u,
      axis: s.axis.clone().applyQuaternion(q0.clone().invert()).normalize(),
      pivot: onShaft.applyMatrix4(inv),
      q0,
      shift: new THREE.Vector3(),
    };
  };
  return shafts.map((s) => {
    const members = on.get(s)!;
    const prop = members.find((u) => u.kind === 'prop') ?? null;
    return {
      motor: s.m,
      prop,
      dir: prop && /ccw/i.test(prop.label) ? 1 : -1,
      axis: s.axis,
      origin: s.origin,
      parts: [
        {node: s.m.bell!, unit: null, axis: new THREE.Vector3(0, 1, 0), pivot: new THREE.Vector3(), q0: new THREE.Quaternion(), shift: new THREE.Vector3()},
        ...members.map((u) => part(u, s)),
      ],
    };
  });
}

/** Group a motor's rotor bodies (extras.rotor, scripts/hero-assets/spin-rig.mjs) under one bell node. */
function rigBell(u: Unit) {
  const names = u.node.userData?.rotor as string[] | undefined;
  if (u.kind !== 'motor' || !names?.length || u.bell) return;
  const bell = new THREE.Group();
  bell.name = `${u.id}-bell`;
  bell.userData.bell = true;
  for (const c of [...u.node.children]) if (names.includes(c.name)) bell.add(c);
  u.node.add(bell);
  u.bell = bell;
}

export {modelUrl} from './preload';

export async function loadAssembly(
  folder: string,
  opts: {
    signal: AbortSignal;
    renderer: THREE.WebGLRenderer;
    /** Called once, before the first chunk: the empty assembly to add to the scene. */
    onStart?: (asm: Assembly) => void;
    onChunk?: (landed: Unit[]) => void;
    /** Chunk load order by id keyword (default: frame first, the build order). */
    order?: readonly string[];
  },
): Promise<Assembly> {
  const {signal, renderer} = opts;
  // The bytes come from the shared download cache (preload.ts): a page that
  // preloaded this drone finds them there. Aborting this load stops waiting,
  // not the downloads, which another mount or a preload may still want.
  const abortable = <T,>(p: Promise<T>) =>
    new Promise<T>((resolve, reject) => {
      if (signal.aborted) return reject(new DOMException('aborted', 'AbortError'));
      const stop = () => reject(new DOMException('aborted', 'AbortError'));
      signal.addEventListener('abort', stop, {once: true});
      p.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop));
    });
  // Out together: each is a revalidation round trip, chained they add up.
  const studioP = abortable(fetchModelJson<StudioJson>(folder, 'studio.json'));
  const explodeP = abortable(fetchModelJson<{units: ExplodeDef[]; groups: Record<string, string[]>}>(folder, 'explode.json'));
  const chunksP = abortable(fetchModelJson<{chunks: Chunk[]}>(folder, 'chunks.json'));
  // The weave is optional: after 15 s the carbon goes plain instead of the
  // film waiting. Decoded off the main thread (createImageBitmap).
  const tex = (file: string) =>
    Promise.race([
      fetchModelBytes('carbon', file, 'high')
        .then((b) => createImageBitmap(new Blob([b], {type: 'image/png'}), {imageOrientation: 'flipY'}))
        .then((img) => {
          const t = new THREE.Texture(img);
          t.flipY = false;
          t.needsUpdate = true;
          return t;
        }),
      new Promise<null>((r) => setTimeout(() => r(null), 15_000)),
    ]).catch(() => null);
  const carbonP = Promise.all([tex('twill-normal.png'), tex('twill-aniso.png')]);
  for (const p of [studioP, explodeP, chunksP] as Array<Promise<unknown>>) void p.catch(() => {});

  const [studio, ex, manifest, [carbonNormal, carbonAniso]] = await Promise.all([studioP, explodeP, chunksP, carbonP]);
  let carbon: CarbonMaps | null = null;
  for (const t of [carbonNormal, carbonAniso]) {
    if (!t) continue;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  }
  if (carbonNormal) carbon = {normal: carbonNormal, aniso: carbonAniso};
  const defs = new Map(ex.units.map((u) => [u.id, u]));
  const chunks = sortChunks(manifest.chunks, opts.order);

  const world = new THREE.Group();
  world.rotation.x = studio.yAxisUp ? 0 : -Math.PI / 2;
  const parts = new THREE.Group();
  world.add(parts);
  const units = new Map<string, Unit>();
  const materialsRef: {all: Map<string, THREE.Material> | null} = {all: null};
  const assembly: Assembly = {
    world,
    parts,
    units,
    groups: ex.groups,
    beats: studio.beats,
    shots: studio.shots ?? {},
    rotors: [],
    dispose() {
      world.traverse((o) => {
        if (o instanceof THREE.Mesh) o.geometry.dispose();
      });
      for (const m of new Set(materialsRef.all?.values() ?? [])) m.dispose();
      carbonNormal?.dispose();
      carbonAniso?.dispose();
    },
  };

  // One shared studio material per CAD material name (and UV presence, which
  // decides whether carbon gets its weave): few materials, few shader variants.
  const materials = new Map<string, THREE.Material>();
  materialsRef.all = materials;
  const dress = (root: THREE.Object3D) =>
    root.traverse((o) => {
      if (!(o instanceof THREE.Mesh) || o.userData.dressed) return;
      o.userData.dressed = true;
      const src = o.material as THREE.MeshStandardMaterial;
      const hasUv = Boolean(o.geometry.attributes.uv);
      const key = `${src.name}|${hasUv}`;
      let m = materials.get(key);
      if (!m) {
        m = studioMaterial(src, carbon, hasUv);
        materials.set(key, m);
      }
      src.dispose();
      o.material = m;
    });
  // The scene the assembly will be drawn in (its environment and lights pick
  // the shader variants), once the caller has added the world to it.
  const sceneOf = () => {
    let r: THREE.Object3D = world;
    while (r.parent) r = r.parent;
    return r instanceof THREE.Scene ? r : null;
  };
  const compileCam = new THREE.PerspectiveCamera();
  const precompile = async (root: THREE.Object3D) => {
    const scene = sceneOf();
    if (!scene) return;
    try {
      await Promise.race([renderer.compileAsync(root, compileCam, scene), new Promise((r) => setTimeout(r, 4000))]);
    } catch {
      // A compile error shows on the first draw instead, as before.
    }
  };

  const loader = new ModelLoader().setMeshoptDecoder(MeshoptDecoder as never);
  // In build order, the first alone at high priority, then three at a time;
  // a download that stalls without failing fails after 45 s, or the drone
  // would sit half built with the GPU running.
  const downloads = chunkDownloads(folder, chunks, 'high');
  for (const d of downloads) void d.catch(() => {});

  let asm: THREE.Group | null = null;
  opts.onStart?.(assembly);
  for (let i = 0; i < chunks.length; i++) {
    const buf = await abortable(downloads[i]);
    const t0 = performance.now();
    const g = await loader.parseAsync(buf, `/models/${folder}/`);
    // Visible in the Performance panel and to scripts/hero-assets/hero-perf.mjs.
    performance.measure(`hero:parse:${folder}/${chunks[i].id}`, {start: t0});
    if (signal.aborted) throw new DOMException('aborted', 'AbortError');
    const src = g.scene.children.length === 1 ? g.scene.children[0] : g.scene;
    if (!asm) {
      // Every chunk carries the same assembly transform; take it from the first.
      asm = new THREE.Group();
      asm.position.copy(src.position);
      asm.quaternion.copy(src.quaternion);
      asm.scale.copy(src.scale);
      parts.add(asm);
    }
    // Dress and compile before the parts join the scene: the shaders link in
    // the driver's own time (KHR_parallel_shader_compile) instead of stalling
    // the first frame that draws them.
    dress(src);
    await precompile(src);
    if (signal.aborted) throw new DOMException('aborted', 'AbortError');
    const landed: Unit[] = [];
    for (const node of [...src.children]) {
      asm.add(node);
      const def = defs.get(node.name) ?? defs.get(node.userData?.unit as string);
      if (!def) continue;
      node.userData.unitId = def.id;
      const u: Unit = {...def, node, base: node.position.clone(), q0: node.quaternion.clone()};
      rigBell(u);
      units.set(def.id, u);
      landed.push(u);
    }
    if (landed.some((u) => u.kind === 'motor' || u.kind === 'prop' || u.kind === 'propnut' || u.kind === 'screw')) assembly.rotors = buildRotors(units);
    opts.onChunk?.(landed);
    // Hand the main thread back so the part that just landed paints. Raced with
    // a timer: rAF does not fire in a background tab.
    await new Promise((r) => {
      const t = setTimeout(r, 50);
      requestAnimationFrame(() => {
        clearTimeout(t);
        r(undefined);
      });
    });
  }

  return assembly;
}
