import * as THREE from 'three';
import {loadAssembly, type Assembly, type Unit} from '~/components/hero/assets';
import {slicer, type Slicer} from './slice';

/*
 * The real OpenDrone model as the sim's quad. Body frame is three's: nose to
 * -z, up +y, origin at the model's box centre.
 *
 * Two sources:
 *  - shared: the hero's loaded Assembly. Its scene graph is cloned (geometries
 *    and textures stay shared; nothing of it is ever disposed here), every part
 *    is put back on its seat, and the sim's own display-space copies of the
 *    materials go on the clone.
 *  - own: loaded with the shared loader, owned and disposed by the sim.
 *
 * Rotors: each prop turns with its motor's rotating bodies (the loader's bell
 * group when it provides one, else the bodies that reach the top of the motor),
 * its prop nut and its prop screws, about the motor's axis.
 */

type Spinner = {
  node: THREE.Object3D;
  q0: THREE.Quaternion;
  p0: THREE.Vector3;
  /** Axis and pivot in the node's parent space. */
  axis: THREE.Vector3;
  pivot: THREE.Vector3;
  dir: number;
};

export type Drone = {
  pose: THREE.Group;
  /** The assembly this was built from (shared or own). */
  source: Assembly;
  /** FPV camera position in body space. */
  eye: THREE.Vector3;
  /** Body centre height above the ground when resting. */
  groundClear: number;
  /** Half the model's largest horizontal extent, metres. */
  radius: number;
  /** The model's box in body space. */
  box: THREE.Box3;
  /** Names of the parts that turn with the props (for tests). */
  spinners: string[];
  /** Turns the rotors to angle (radians) and blends the blades into discs (0..1). */
  spin(angle: number, blur: number): void;
  dispose(): void;
};

/* The model's PBR output into the display-space scene: a soft shoulder, then
 * gamma. A copy, fully opaque whatever state the hero left its materials in. */
function toDisplay(m: THREE.Material): THREE.Material {
  const c = m.clone();
  c.transparent = false;
  c.opacity = 1;
  c.depthWrite = true;
  c.onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader.replace(
      '#include <dithering_fragment>',
      '#include <dithering_fragment>\n  { vec3 x = gl_FragColor.rgb * 1.25; x = x / (1. + .42 * x); gl_FragColor.rgb = pow(clamp(x, 0., 1.), vec3(1. / 2.2)); }',
    );
  };
  c.customProgramCacheKey = () => 'sim-display';
  return c;
}

/** Fields newer loaders add to a unit: the seated rotation and the motor's bell group. */
type UnitPlus = Unit & {q0?: THREE.Quaternion; bell?: THREE.Object3D};

export async function loadOwnAssembly(folder: string, renderer: THREE.WebGLRenderer, signal: AbortSignal) {
  return loadAssembly(folder, {signal, renderer});
}

/** Builds the sim's quad from an assembly, in time slices (`s`) so the page keeps animating. */
export async function buildDrone(asm: Assembly, shared: boolean, s: Slicer = slicer()): Promise<Drone> {
  await s.check();
  // The graph the sim poses: a clone of a shared assembly, the assembly itself if own.
  let world: THREE.Object3D = asm.world;
  const map = new Map<THREE.Object3D, THREE.Object3D>();
  if (shared) {
    world = asm.world.clone(true);
    const a: THREE.Object3D[] = [];
    const b: THREE.Object3D[] = [];
    asm.world.traverse((o) => a.push(o));
    world.traverse((o) => b.push(o));
    a.forEach((o, i) => map.set(o, b[i]));
    // Drop what the hero hung on the assembly (blur discs and the like).
    const extra: THREE.Object3D[] = [];
    world.traverse((o) => {
      if (o.userData.disc) extra.push(o);
    });
    for (const o of extra) o.removeFromParent();
    await s.check();
  }
  const nodeOf = (o: THREE.Object3D) => (shared ? (map.get(o) ?? o) : o);
  world.position.set(0, 0, 0);
  world.scale.setScalar(1);
  // Every part on its seat: the hero may have left it exploded or tilted.
  const units = [...asm.units.values()] as UnitPlus[];
  for (const u of units) {
    const n = nodeOf(u.node);
    n.position.copy(u.base);
    if (u.q0) n.quaternion.copy(u.q0);
    n.visible = true;
  }

  const pose = new THREE.Group();
  const yawFix = new THREE.Group();
  const centre = new THREE.Group();
  pose.add(yawFix);
  yawFix.add(centre);
  centre.add(world);

  // Bounding boxes first, one geometry at a time: the box measurements below
  // would otherwise compute them all in one go.
  const meshes: THREE.Mesh[] = [];
  world.traverse((o) => {
    if (o instanceof THREE.Mesh) meshes.push(o);
  });
  for (const m of meshes) {
    if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
    await s.check();
  }
  const display = new Map<THREE.Material, THREE.Material>();
  for (const o of meshes) {
    await s.check();
    o.visible = true;
    const src = o.material as THREE.Material;
    let d = display.get(src);
    if (!d) {
      d = toDisplay(src);
      display.set(src, d);
    }
    o.material = d;
    // The quad is small and always near the camera when seen: skip the test.
    o.frustumCulled = false;
  }

  pose.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(world);
  const c = box.getCenter(new THREE.Vector3());
  centre.position.copy(c).negate();
  const camUnit = asm.units.get('camera');
  const camC = camUnit ? new THREE.Box3().setFromObject(nodeOf(camUnit.node)).getCenter(new THREE.Vector3()).sub(c) : new THREE.Vector3(0, 0, -0.05);
  // The camera side is the nose: turn it to -z.
  yawFix.rotation.y = Math.PI - Math.atan2(camC.x, camC.z);
  pose.updateMatrixWorld(true);
  const eye = camC.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), yawFix.rotation.y);
  // A touch ahead of the lens, so no part of the frame shows in the view.
  eye.z -= 0.012;
  const groundClear = c.y - box.min.y;
  const radius = Math.max(box.max.x - box.min.x, box.max.z - box.min.z) / 2;

  // Rotors, measured seated with the pose at identity (world = body space).
  const spinners: Spinner[] = [];
  const blades: THREE.Object3D[] = [];
  const discs: THREE.Mesh[] = [];
  const discMat = new THREE.MeshBasicMaterial({color: 0x2a2a2e, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide});
  const discGeo = new THREE.CircleGeometry(1, 40);
  discGeo.rotateX(-Math.PI / 2);
  const centreOf = (o: THREE.Object3D) => new THREE.Box3().setFromObject(o).getCenter(new THREE.Vector3());
  const motors = units.filter((u) => u.kind === 'motor').map((u) => ({u, node: nodeOf(u.node), box: new THREE.Box3().setFromObject(nodeOf(u.node))}));
  const nuts = units.filter((u) => u.kind === 'propnut').map((u) => ({node: nodeOf(u.node), c: centreOf(nodeOf(u.node))}));
  const up = new THREE.Vector3(0, 1, 0);
  const qInv = new THREE.Quaternion();
  const addSpinner = (node: THREE.Object3D, pivotW: THREE.Vector3, dir: number) => {
    const parent = node.parent!;
    parent.getWorldQuaternion(qInv).invert();
    spinners.push({
      node,
      q0: node.quaternion.clone(),
      p0: node.position.clone(),
      axis: up.clone().applyQuaternion(qInv).normalize(),
      pivot: parent.worldToLocal(pivotW.clone()),
      dir,
    });
  };
  for (const prop of units.filter((u) => u.kind === 'prop')) {
    await s.check();
    const propNode = nodeOf(prop.node);
    const pc = centreOf(propNode);
    let best = motors[0];
    let bd = Infinity;
    for (const m of motors) {
      const mc = m.box.getCenter(new THREE.Vector3());
      const d = Math.hypot(mc.x - pc.x, mc.z - pc.z);
      if (d < bd) {
        bd = d;
        best = m;
      }
    }
    if (!best) continue;
    const mc = best.box.getCenter(new THREE.Vector3());
    // The shaft is the motor's vertical centre line.
    const pivot = new THREE.Vector3(mc.x, 0, mc.z);
    // CW seen from above is a negative turn about +y.
    const dir = /ccw/i.test(prop.label) ? 1 : -1;
    addSpinner(propNode, pivot, dir);
    blades.push(propNode);
    const height = best.box.max.y - best.box.min.y;
    if (best.u.bell) addSpinner(nodeOf(best.u.bell), pivot, dir);
    else {
      // A body is a direct child of the motor node: a mesh, or a group holding
      // one mesh per material (a bell with its magnets), which turns as one.
      const bodies = best.node instanceof THREE.Mesh ? [] : [...best.node.children];
      const rotorFloor = best.box.min.y + 0.7 * height;
      if (bodies.length === 0) addSpinner(best.node, pivot, dir);
      for (const b of bodies) if (new THREE.Box3().setFromObject(b).max.y >= rotorFloor) addSpinner(b, pivot, dir);
    }
    const nut = nuts.find((n) => Math.hypot(n.c.x - mc.x, n.c.z - mc.z) < height);
    if (nut) addSpinner(nut.node, pivot, dir);
    // Prop screws: screws anchored to this motor, above its middle.
    for (const s of units) {
      if (s.kind !== 'screw' || s.anchor !== best.u.id) continue;
      const sn = nodeOf(s.node);
      if (centreOf(sn).y > mc.y) addSpinner(sn, pivot, dir);
    }
    // The blur disc, in body space under the pose.
    const pb = new THREE.Box3().setFromObject(propNode);
    let sweep = 0;
    for (const x of [pb.min.x, pb.max.x]) for (const z of [pb.min.z, pb.max.z]) sweep = Math.max(sweep, Math.hypot(x - mc.x, z - mc.z));
    const disc = new THREE.Mesh(discGeo, discMat);
    disc.position.set(mc.x, (pb.min.y + pb.max.y) / 2, mc.z);
    disc.scale.setScalar(Math.min(sweep, Math.max(pb.max.x - pb.min.x, pb.max.z - pb.min.z) / 2) * 0.96);
    disc.renderOrder = 2;
    disc.frustumCulled = false;
    pose.add(disc);
    discs.push(disc);
  }
  const qa = new THREE.Quaternion();
  const tmp = new THREE.Vector3();
  pose.updateMatrixWorld(true);
  const bodyBox = new THREE.Box3().setFromObject(pose);

  return {
    pose,
    source: asm,
    eye,
    groundClear,
    radius,
    box: bodyBox,
    spinners: spinners.map((s) => s.node.name || '?'),
    spin(angle, blur) {
      for (const s of spinners) {
        qa.setFromAxisAngle(s.axis, angle * s.dir);
        s.node.quaternion.multiplyQuaternions(qa, s.q0);
        tmp.copy(s.p0).sub(s.pivot).applyQuaternion(qa).add(s.pivot);
        s.node.position.copy(tmp);
      }
      discMat.opacity = blur * 0.5;
      const showBlades = blur < 0.8;
      for (const d of discs) d.visible = blur > 0.02;
      for (const b of blades) b.visible = showBlades;
    },
    dispose() {
      pose.removeFromParent();
      // Only what the sim made: the material copies and the disc. A shared
      // assembly's geometries and textures belong to the hero.
      for (const m of display.values()) m.dispose();
      discMat.dispose();
      discGeo.dispose();
      if (!shared) asm.dispose();
    },
  };
}
