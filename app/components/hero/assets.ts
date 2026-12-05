import * as THREE from 'three';
import {MeshoptDecoder} from 'three/addons/libs/meshopt_decoder.module.js';
import {ModelLoader} from '~/lib/model-loader';
import {studioMaterial, type CarbonMaps} from './studio';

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
export type Unit = ExplodeDef & {node: THREE.Object3D; base: THREE.Vector3};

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
type Chunk = {id: string; label: string; file: string; bytes: number};

export type Assembly = {
  /** Holds the drone in three's y-up world. */
  world: THREE.Group;
  /** Parent of every part node (CAD z-up space). */
  parts: THREE.Group;
  units: Map<string, Unit>;
  groups: Record<string, string[]>;
  beats: BeatCopy[];
  shots: ShotOverrides;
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

/** Build order: a drone is put together frame first. */
const ORDER = ['frame', 'esc', 'fc', 'rx', 'video', 'drive'];
const rank = (c: Chunk, order: readonly string[] = ORDER) => {
  const id = c.id.toLowerCase();
  const i = order.findIndex((k) => id === k || id.includes(`open${k}`) || id.endsWith(`-${k}`));
  return i < 0 ? order.length : i;
};

// /public is served with a long max-age and these files are not content
// hashed: Vite's base is the per-deployment path, a free build id.
const V = encodeURIComponent((import.meta.env.BASE_URL || '/').replace(/[^a-z0-9]/gi, '').slice(-24) || 'dev');
export const modelUrl = (folder: string, file: string) => `/models/${folder}/${file}?v=${V}`;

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
  // Every request fails after a stall instead of leaving the film black.
  const withTimeout = (ms: number) => {
    // Without AbortSignal.any (Safari before 17.4): one controller fed by both.
    const c = new AbortController();
    const t = setTimeout(() => c.abort(new DOMException('timed out', 'TimeoutError')), ms);
    const stop = () => {
      clearTimeout(t);
      c.abort(signal.reason);
    };
    if (signal.aborted) stop();
    else signal.addEventListener('abort', stop, {once: true});
    return c.signal;
  };
  const get = async <T,>(file: string) => {
    const r = await fetch(modelUrl(folder, file), {signal: withTimeout(20_000)});
    if (!r.ok) throw new Error(`${folder}/${file} ${r.status}`);
    return (await r.json()) as T;
  };
  // Out together: each is a revalidation round trip, chained they add up.
  const studioP = get<StudioJson>('studio.json');
  const explodeP = get<{units: ExplodeDef[]; groups: Record<string, string[]>}>('explode.json');
  const chunksP = get<{chunks: Chunk[]}>('chunks.json');
  // The weave is optional: after 15 s the carbon goes plain instead of the film waiting.
  const tex = (file: string) =>
    Promise.race([
      new THREE.TextureLoader().loadAsync(modelUrl('carbon', file)),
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
  const chunks = [...manifest.chunks].sort((a, b) => rank(a, opts.order) - rank(b, opts.order));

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
      o.frustumCulled = false;
    });

  const loader = new ModelLoader().setMeshoptDecoder(MeshoptDecoder as never);
  // The first chunk in build order goes out alone at high priority (on a shared
  // link parallel downloads all finish late); the rest follow three at a time.
  // A download that stalls without failing must still fail, or the drone
  // would sit half built with the GPU running: 45 s per chunk.
  const fetchGlb = (c: Chunk, priority: 'high' | 'low') => {
    return fetch(modelUrl(folder, c.file), {signal: withTimeout(45_000), priority} as RequestInit).then((r) => {
      if (!r.ok) throw new Error(`${c.file} ${r.status}`);
      return r.arrayBuffer();
    });
  };
  // One deferred per chunk, settled when its download finishes. The first goes
  // out alone; after it lands, at most three are in flight, in build order.
  const settle: Array<{resolve: (b: ArrayBuffer) => void; reject: (e: unknown) => void}> = [];
  const downloads = chunks.map(
    (_, i) =>
      new Promise<ArrayBuffer>((resolve, reject) => {
        settle[i] = {resolve, reject};
      }),
  );
  for (const d of downloads) void d.catch(() => {});
  let next = 0;
  let inFlight = 0;
  let firstPending = true;
  const launch = () => {
    while (next < chunks.length && inFlight < (firstPending ? 1 : 3)) {
      const i = next++;
      inFlight++;
      fetchGlb(chunks[i], i === 0 ? 'high' : 'low')
        .then(settle[i].resolve, settle[i].reject)
        .finally(() => {
          inFlight--;
          if (i === 0) firstPending = false;
          if (!signal.aborted) launch();
        });
    }
  };
  launch();

  let asm: THREE.Group | null = null;
  opts.onStart?.(assembly);
  for (let i = 0; i < chunks.length; i++) {
    const g = await loader.parseAsync(await downloads[i], `/models/${folder}/`);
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
    const landed: Unit[] = [];
    for (const node of [...src.children]) {
      asm.add(node);
      const def = defs.get(node.name) ?? defs.get(node.userData?.unit as string);
      if (!def) continue;
      node.userData.unitId = def.id;
      const u: Unit = {...def, node, base: node.position.clone()};
      units.set(def.id, u);
      landed.push(u);
    }
    dress(asm);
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
