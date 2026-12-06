import * as THREE from 'three';
import {loadAssembly, type Assembly} from '~/components/hero/assets';

/*
 * The real OpenDrone model (shared loader, studio materials) as the sim's
 * quad. Body frame is three's: nose to -z, up +y, origin at the model's box
 * centre.
 *
 * Rotors: each prop turns together with its motor's rotating bodies (bell,
 * shaft, magnets) and its prop nut, about the motor's axis. The loader
 * delivers a motor as one node with several body meshes; the bodies that
 * reach the top of the motor are the rotor, the low ones (base, wires) stay.
 * If the motor bell later arrives as its own mesh, the same rule picks it.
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
  /** FPV camera position in body space. */
  eye: THREE.Vector3;
  /** Body centre height above the ground when resting. */
  groundClear: number;
  /** Parts that turn with the props: props, rotor bodies, prop nuts. */
  spinners: string[];
  /** Turns the rotors to angle (radians) and blends the blades into discs (0..1). */
  spin(angle: number, blur: number): void;
  dispose(): void;
};

/* The model's PBR output into the display-space scene: a soft shoulder, then gamma. */
function toDisplay(m: THREE.Material): THREE.Material {
  const c = m.clone();
  c.onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader.replace(
      '#include <dithering_fragment>',
      '#include <dithering_fragment>\n  { vec3 x = gl_FragColor.rgb * 1.25; x = x / (1. + .42 * x); gl_FragColor.rgb = pow(clamp(x, 0., 1.), vec3(1. / 2.2)); }',
    );
  };
  c.customProgramCacheKey = () => 'sim-display';
  return c;
}

export async function loadDrone(folder: string, renderer: THREE.WebGLRenderer, signal: AbortSignal): Promise<Drone> {
  const asm: Assembly = await loadAssembly(folder, {signal, renderer});
  const pose = new THREE.Group();
  const yawFix = new THREE.Group();
  const centre = new THREE.Group();
  pose.add(yawFix);
  yawFix.add(centre);
  centre.add(asm.world);

  const display = new Map<THREE.Material, THREE.Material>();
  asm.world.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const src = o.material as THREE.Material;
    let d = display.get(src);
    if (!d) {
      d = toDisplay(src);
      display.set(src, d);
    }
    o.material = d;
    // The quad is small and always near the camera when seen: skip the test.
    o.frustumCulled = false;
  });

  pose.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(asm.world);
  const c = box.getCenter(new THREE.Vector3());
  centre.position.copy(c).negate();
  const camNode = asm.units.get('camera')?.node;
  const camC = camNode ? new THREE.Box3().setFromObject(camNode).getCenter(new THREE.Vector3()).sub(c) : new THREE.Vector3(0, 0, -0.05);
  // The camera side is the nose: turn it to -z.
  yawFix.rotation.y = Math.PI - Math.atan2(camC.x, camC.z);
  pose.updateMatrixWorld(true);
  const eye = camC.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), yawFix.rotation.y);
  // A touch ahead of the lens, so no part of the frame shows in the view.
  eye.z -= 0.012;
  const groundClear = c.y - box.min.y;

  // Rotors, measured seated with the pose at identity (world = body space).
  const spinners: Spinner[] = [];
  const blades: THREE.Object3D[] = [];
  const discs: THREE.Mesh[] = [];
  const discMat = new THREE.MeshBasicMaterial({color: 0x2a2a2e, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide});
  const discGeo = new THREE.CircleGeometry(1, 40);
  discGeo.rotateX(-Math.PI / 2);
  const units = [...asm.units.values()];
  const centreOf = (o: THREE.Object3D) => new THREE.Box3().setFromObject(o).getCenter(new THREE.Vector3());
  const motors = units.filter((u) => u.kind === 'motor').map((u) => ({u, box: new THREE.Box3().setFromObject(u.node)}));
  const nuts = units.filter((u) => u.kind === 'propnut').map((u) => ({u, c: centreOf(u.node)}));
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
    const pc = centreOf(prop.node);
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
    const dir = /ccw/i.test(prop.label) || /ccw/i.test(prop.node.name) ? 1 : -1;
    addSpinner(prop.node, pivot, dir);
    blades.push(prop.node);
    const height = best.box.max.y - best.box.min.y;
    const rotorFloor = best.box.min.y + 0.7 * height;
    // A body is a direct child of the motor node: a mesh, or a group holding
    // one mesh per material (a bell with its magnets), which turns as one.
    const bodies: THREE.Object3D[] = best.u.node instanceof THREE.Mesh ? [] : [...best.u.node.children];
    if (bodies.length <= 1) addSpinner(best.u.node, pivot, dir);
    else
      for (const b of bodies) {
        const bb = new THREE.Box3().setFromObject(b);
        if (bb.max.y >= rotorFloor) addSpinner(b, pivot, dir);
      }
    const nut = nuts.find((n) => Math.hypot(n.c.x - mc.x, n.c.z - mc.z) < height);
    if (nut) addSpinner(nut.u.node, pivot, dir);
    // The blur disc, in body space under the pose.
    const pb = new THREE.Box3().setFromObject(prop.node);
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
  // Disc positions are in world space at identity pose: body space.
  const qa = new THREE.Quaternion();
  const tmp = new THREE.Vector3();

  return {
    pose,
    eye,
    groundClear,
    spinners: spinners.map((s) => s.node.name || s.node.parent?.name || '?'),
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
      asm.dispose();
      for (const m of display.values()) m.dispose();
      discMat.dispose();
      discGeo.dispose();
    },
  };
}
