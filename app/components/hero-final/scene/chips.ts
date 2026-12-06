import * as THREE from 'three';
import {chipSizeAssembly, chipToAssembly} from '../data/chips';
import type {BoardData, Chip} from '../content';
import {ADD_LIGHT, LIGHT_OUT} from './glow';

/*
 * Chips lighting up where they sit. A board GLB is one merged mesh, so a chip
 * is an overlay: one instanced quad per chip, laid on its package footprint at
 * the position data/chips.ts computes (KiCad mm to assembly metres), parented
 * to the board's node so it lifts with the board.
 *
 * Glow per instance is one float, written in place each frame. The quad draws
 * a rounded rectangle the size of the package: a faint fill, a bright rim and
 * a soft halo, without depth test, so a chip on the underside shows through
 * the board as in an x-ray (the ESC's MCUs and gate drivers face the frame).
 */

const PAD = 1.9;

const VERT = /* glsl */ `
  attribute float iGlow; attribute vec2 iSize; attribute float iBack;
  varying vec2 vP; varying float vGlow; varying vec2 vSize;
  void main() {
    // A chip on the far side shows through the board at half strength, so it never crowds the near side.
    vP = (uv - 0.5) * 2.0; vGlow = iGlow * (iBack > 0.5 ? 0.5 : 1.0); vSize = iSize;
    gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
  }`;
const FRAG = /* glsl */ `
  varying vec2 vP; varying float vGlow; varying vec2 vSize;
  uniform vec3 uGold; uniform vec3 uHot;
  ${LIGHT_OUT}
  float sdBox(vec2 p, vec2 b, float r) { vec2 q = abs(p) - b + r; return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r; }
  void main() {
    if (vGlow < 0.002) discard;
    vec2 p = vP * vSize * ${(PAD / 2).toFixed(3)};
    vec2 b = vSize * 0.5;
    float m = min(b.x, b.y);
    float d = sdBox(p, b, m * 0.2);
    // One thin outline, a soft glow on the package itself, a short halo.
    float rim = 1.0 - smoothstep(0.0, fwidth(d) * 1.2 + m * 0.035, abs(d));
    float fill = d < 0.0 ? 0.12 + 0.2 * exp(d / (m * 0.5)) : 0.0;
    float halo = d > 0.0 ? exp(-d / (m * 0.3)) * 0.35 : 0.0;
    float I = (rim * 1.1 + fill + halo) * vGlow;
    vec3 col = mix(uGold, uHot, clamp(vGlow - 0.55, 0.0, 1.0) * 0.8 + rim * 0.12);
    gl_FragColor = lightOut(col * I);
  }`;

let sharedMat: THREE.ShaderMaterial | null = null;
let users = 0;

export class ChipLayer {
  readonly mesh: THREE.InstancedMesh;
  readonly chips: Chip[];
  readonly glow: Float32Array;
  /** Each chip's centre in the board node's frame. */
  readonly local: THREE.Vector3[] = [];
  private glowAttr: THREE.InstancedBufferAttribute;

  /** node must sit at its seated (base) pose when this is built. */
  constructor(
    readonly data: BoardData,
    readonly node: THREE.Object3D,
  ) {
    sharedMat ??= new THREE.ShaderMaterial({
      uniforms: {uGold: {value: new THREE.Color('#ffb81c')}, uHot: {value: new THREE.Color('#fff4d6')}},
      vertexShader: VERT,
      fragmentShader: FRAG,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      side: THREE.DoubleSide,
      ...ADD_LIGHT,
    });
    users++;
    this.chips = data.chips;
    const n = Math.max(1, this.chips.length);
    const plane = new THREE.PlaneGeometry(1, 1);
    const g = new THREE.InstancedBufferGeometry();
    g.index = plane.index;
    g.setAttribute('position', plane.attributes.position);
    g.setAttribute('uv', plane.attributes.uv);
    this.glow = new Float32Array(n);
    this.glowAttr = new THREE.InstancedBufferAttribute(this.glow, 1).setUsage(THREE.DynamicDrawUsage);
    const size = new Float32Array(n * 2);
    g.setAttribute('iGlow', this.glowAttr);
    g.setAttribute('iSize', new THREE.InstancedBufferAttribute(size, 2));
    const back = new Float32Array(n);
    this.chips.forEach((c, i) => (back[i] = c.side === 'bottom' ? 1 : 0));
    g.setAttribute('iBack', new THREE.InstancedBufferAttribute(back, 1));
    this.mesh = new THREE.InstancedMesh(g, sharedMat, n);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 18;

    // Assembly frame (the node's parent) to the node's own frame.
    node.updateMatrix();
    const toNode = node.matrix.clone().invert();
    const m = new THREE.Matrix4();
    const p = new THREE.Vector3();
    const q = new THREE.Quaternion();
    const flip = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI);
    const s = new THREE.Vector3();
    const lift = 0.00025;
    this.chips.forEach((c, i) => {
      const [x, y, z] = chipToAssembly(data.place, c.xMm, c.yMm, c.side);
      const [w, h] = chipSizeAssembly(data.place, c);
      // A hair off the copper, on the chip's own side.
      p.set(x, y, z + (c.side === 'top' ? lift : -lift));
      s.set(w * PAD, h * PAD, 1);
      m.compose(p, c.side === 'top' ? q.identity() : flip, s).premultiply(toNode);
      this.mesh.setMatrixAt(i, m);
      this.local.push(new THREE.Vector3().setFromMatrixPosition(m));
      size[i * 2] = c.wMm;
      size[i * 2 + 1] = c.hMm;
    });
    this.mesh.instanceMatrix.needsUpdate = true;
    node.add(this.mesh);
  }

  index(ref: string) {
    return this.chips.findIndex((c) => c.ref === ref);
  }

  /** World position of chip i in the board's current pose. No allocation. */
  worldOf(i: number, out: THREE.Vector3) {
    return out.copy(this.local[i]).applyMatrix4(this.node.matrixWorld);
  }

  commit() {
    this.glowAttr.needsUpdate = true;
    let any = false;
    for (let i = 0; i < this.glow.length; i++)
      if (this.glow[i] > 0.002) {
        any = true;
        break;
      }
    this.mesh.visible = any;
  }

  dispose() {
    this.node.remove(this.mesh);
    this.mesh.geometry.dispose();
    if (--users === 0) {
      sharedMat?.dispose();
      sharedMat = null;
    }
  }
}
