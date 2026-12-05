import * as THREE from 'three';
import {MeshoptDecoder} from 'three/addons/libs/meshopt_decoder.module.js';
import {ModelLoader} from '~/lib/model-loader';
import {modelUrl, type ExplodeDef} from '~/components/hero/assets';
import {dressStudio, studioMaterial, type CarbonMaps} from '~/components/hero/studio';
import {POSES, type Subject} from './poses';

/*
 * The spec sheet's only three.js: one subject (the whole drone, or one part)
 * on a transparent canvas, lit by the hero's studio. Used twice:
 *  - offline, by render-stills.mjs, to bake the webp stills the page paints
 *    with (no WebGL on first paint);
 *  - live, by Turntable, when a parts-index row opens on a GPU desktop.
 * A part loads only the chunk GLBs it lives in, never the whole drone.
 */

type ExplodeJson = {units: (ExplodeDef & {chunk?: string})[]; groups: Record<string, string[]>};
type ChunksJson = {chunks: {id: string; file: string}[]};
type StudioJson = {yAxisUp?: boolean};

export type Loaded = {
  /** World holder (y up). The pivot group spins for the turntable. */
  pivot: THREE.Group;
  /** Sampled vertices in pivot space, for framing. */
  samples: THREE.Vector3[];
  /** Centre of named units in pivot space. */
  centres: Map<string, {c: THREE.Vector3; kind: string; pts?: THREE.Vector3[]}>;
  dispose(): void;
};

const getJson = async <T,>(model: string, file: string, signal: AbortSignal) => {
  const r = await fetch(modelUrl(model, file), {signal});
  if (!r.ok) throw new Error(`${model}/${file} ${r.status}`);
  return (await r.json()) as T;
};

/** Which unit ids a subject shows. */
function pick(subject: Subject, ex: ExplodeJson): Set<string> {
  if (subject === 'cover') return new Set(ex.units.map((u) => u.id));
  const pose = POSES[subject];
  const ids = ex.groups[pose.group] ?? [];
  const byId = new Map(ex.units.map((u) => [u.id, u]));
  return new Set(ids.filter((id) => !pose.kinds || pose.kinds.includes(byId.get(id)?.kind ?? '')));
}

export async function loadSubject(model: string, subject: Subject, renderer: THREE.WebGLRenderer, signal: AbortSignal): Promise<Loaded> {
  const [studio, ex, manifest] = await Promise.all([
    getJson<StudioJson>(model, 'studio.json', signal),
    getJson<ExplodeJson>(model, 'explode.json', signal),
    getJson<ChunksJson>(model, 'chunks.json', signal),
  ]);
  const ids = pick(subject, ex);
  const defs = new Map(ex.units.map((u) => [u.id, u]));
  const need = new Set([...ids].map((id) => defs.get(id)?.chunk).filter(Boolean) as string[]);
  const chunks = manifest.chunks.filter((c) => subject === 'cover' || need.has(c.id));

  const tex = (file: string) => new THREE.TextureLoader().loadAsync(modelUrl('carbon', file)).catch(() => null);
  const wantsCarbon = subject === 'cover' || subject === 'frame';
  const [buffers, carbonN, carbonA] = await Promise.all([
    Promise.all(
      chunks.map((c) =>
        fetch(modelUrl(model, c.file), {signal}).then((r) => {
          if (!r.ok) throw new Error(`${c.file} ${r.status}`);
          return r.arrayBuffer();
        }),
      ),
    ),
    wantsCarbon ? tex('twill-normal.png') : Promise.resolve(null),
    wantsCarbon ? tex('twill-aniso.png') : Promise.resolve(null),
  ]);
  for (const t of [carbonN, carbonA]) {
    if (!t) continue;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  }
  const carbon: CarbonMaps | null = carbonN ? {normal: carbonN, aniso: carbonA} : null;

  const world = new THREE.Group();
  world.rotation.x = studio.yAxisUp ? 0 : -Math.PI / 2;
  const loader = new ModelLoader().setMeshoptDecoder(MeshoptDecoder as never);
  let asm: THREE.Group | null = null;
  const materials = new Map<string, THREE.Material>();
  const kept = new Map<string, THREE.Object3D>();
  for (const buf of buffers) {
    const g = await loader.parseAsync(buf, `/models/${model}/`);
    if (signal.aborted) throw new DOMException('aborted', 'AbortError');
    const src = g.scene.children.length === 1 ? g.scene.children[0] : g.scene;
    if (!asm) {
      asm = new THREE.Group();
      asm.position.copy(src.position);
      asm.quaternion.copy(src.quaternion);
      asm.scale.copy(src.scale);
      world.add(asm);
    }
    for (const node of [...src.children]) {
      const def = defs.get(node.name) ?? defs.get(node.userData?.unit as string);
      if (!def || !ids.has(def.id)) continue;
      node.userData.unitId = def.id;
      asm.add(node);
      kept.set(def.id, node);
    }
  }
  world.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const src = o.material as THREE.MeshStandardMaterial;
    const hasUv = Boolean(o.geometry.attributes.uv);
    const key = `${src.name}|${hasUv}`;
    let m = materials.get(key);
    if (!m) {
      m = studioMaterial(src, carbon, hasUv);
      materials.set(key, m);
    }
    if (src !== m) src.dispose();
    o.material = m;
  });

  // Centre the subject on the pivot so a turntable spins about its middle.
  const pivot = new THREE.Group();
  pivot.add(world);
  pivot.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(world);
  const centre = box.getCenter(new THREE.Vector3());
  world.position.sub(centre);
  pivot.updateMatrixWorld(true);

  const samples: THREE.Vector3[] = [];
  let total = 0;
  world.traverse((o) => {
    if (o instanceof THREE.Mesh) total += o.geometry.attributes.position.count;
  });
  const stride = Math.max(1, Math.floor(total / 30000));
  world.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const pos = o.geometry.attributes.position;
    for (let i = 0; i < pos.count; i += stride) samples.push(new THREE.Vector3().fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld));
  });
  const centres = new Map<string, {c: THREE.Vector3; kind: string; pts?: THREE.Vector3[]}>();
  for (const [id, node] of kept) {
    const kind = defs.get(id)?.kind ?? '';
    const entry: {c: THREE.Vector3; kind: string; pts?: THREE.Vector3[]} = {c: new THREE.Box3().setFromObject(node).getCenter(new THREE.Vector3()), kind};
    if (kind === 'prop') {
      // Props keep their vertices: the drawing measures the real sweep.
      const pts: THREE.Vector3[] = [];
      node.traverse((o) => {
        if (!(o instanceof THREE.Mesh)) return;
        const pos = o.geometry.attributes.position;
        for (let i = 0; i < pos.count; i += 2) pts.push(new THREE.Vector3().fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld));
      });
      entry.pts = pts;
    }
    centres.set(id, entry);
  }

  return {
    pivot,
    samples,
    centres,
    dispose() {
      world.traverse((o) => {
        if (o instanceof THREE.Mesh) o.geometry.dispose();
      });
      for (const m of materials.values()) m.dispose();
      carbonN?.dispose();
      carbonA?.dispose();
    },
  };
}

/** Renderer, scene, camera and studio for one canvas. */
export function makeStage(canvas: HTMLCanvasElement, opts: {preserve?: boolean} = {}) {
  const renderer = new THREE.WebGLRenderer({canvas, antialias: true, alpha: true, preserveDrawingBuffer: Boolean(opts.preserve), powerPreference: 'high-performance'});
  renderer.setClearColor(0x000000, 0);
  const scene = new THREE.Scene();
  const studio = dressStudio(renderer, scene, 1.05);
  const camera = new THREE.PerspectiveCamera(24, 1, 0.001, 50);
  return {
    renderer,
    scene,
    camera,
    dispose() {
      studio.dispose();
      renderer.dispose();
    },
  };
}

const v = new THREE.Vector3();

/**
 * Point the camera from a yaw/pitch at the pivot and frame the samples (seen at
 * each of `spins` turntable angles) so they fill `fill` of the frame, centred,
 * using a shifted lens so perspective is untouched.
 */
export function frame(
  camera: THREE.PerspectiveCamera,
  loaded: Loaded,
  pose: {yaw: number; pitch: number; fov: number; fill: number},
  aspect: number,
  spins: number[] = [0],
) {
  let radius = 0;
  for (const s of loaded.samples) radius = Math.max(radius, s.length());
  camera.fov = pose.fov;
  camera.aspect = aspect;
  camera.clearViewOffset();
  const dist = (radius * 1.25) / Math.sin(THREE.MathUtils.degToRad(Math.min(pose.fov, pose.fov * aspect)) / 2);
  const cp = Math.cos(pose.pitch);
  camera.position.set(cp * Math.cos(pose.yaw) * dist, Math.sin(pose.pitch) * dist, cp * Math.sin(pose.yaw) * dist);
  camera.up.set(0, 1, 0);
  camera.lookAt(0, 0, 0);
  camera.near = dist / 20;
  camera.far = dist * 4;
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
  // Full frame in virtual pixels.
  const W = 1000 * aspect;
  const H = 1000;
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  const q = new THREE.Quaternion();
  const axis = new THREE.Vector3(0, 1, 0);
  for (const a of spins) {
    q.setFromAxisAngle(axis, a);
    for (const s of loaded.samples) {
      v.copy(s).applyQuaternion(q).project(camera);
      const px = (v.x * 0.5 + 0.5) * W;
      const py = (-v.y * 0.5 + 0.5) * H;
      if (px < x0) x0 = px;
      if (px > x1) x1 = px;
      if (py < y0) y0 = py;
      if (py > y1) y1 = py;
    }
  }
  const bw = x1 - x0;
  const bh = y1 - y0;
  const w = Math.max(bw / pose.fill, (bh / pose.fill) * aspect);
  const h = w / aspect;
  camera.setViewOffset(W, H, (x0 + x1) / 2 - w / 2, (y0 + y1) / 2 - h / 2, w, h);
  camera.updateProjectionMatrix();
}

/** A pivot-space point as a 0..1 image position. */
export function toImage(camera: THREE.Camera, p: THREE.Vector3): [number, number] {
  v.copy(p).project(camera);
  return [v.x * 0.5 + 0.5, -v.y * 0.5 + 0.5];
}
