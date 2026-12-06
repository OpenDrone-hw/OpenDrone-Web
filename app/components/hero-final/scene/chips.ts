import * as THREE from 'three';
import type {BoardInfo, Chip} from '../content';
import {ADD_LIGHT, LIGHT_OUT} from './glow';

/*
 * Chips lighting up where they sit. Each board gets one instanced quad mesh,
 * parented to the board's own node so it lifts and turns with it; one quad per
 * chip, laid on the chip's footprint (KiCad position, board millimetres).
 *
 * The board meshes are exported from KiCad centred on the board's viewBox and
 * scaled so the longer side spans -1..1 in the node's frame, with KiCad's y
 * (down) flipped to up and the front copper facing +z. A chip's frame position
 * is therefore ((x - cx) / half, -(y - cy) / half) on the surface of its side.
 *
 * Glow per instance is one float, written in place each frame. The glow is a
 * rounded rectangle the size of the package: a faint fill, a bright rim and a
 * soft halo outside, drawn without depth test so a chip on the far side shows
 * through the board as in an x-ray.
 */

const VERT = /* glsl */ `
  attribute float iGlow; attribute vec2 iSize;
  varying vec2 vP; varying float vGlow; varying vec2 vSize;
  void main() {
    vP = (uv - 0.5) * 2.0; vGlow = iGlow; vSize = iSize;
    gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
  }`;
const FRAG = /* glsl */ `
  varying vec2 vP; varying float vGlow; varying vec2 vSize;
  uniform vec3 uGold; uniform vec3 uHot;
  ${LIGHT_OUT}
  float sdBox(vec2 p, vec2 b, float r) { vec2 q = abs(p) - b + r; return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r; }
  void main() {
    if (vGlow < 0.002) discard;
    // The quad is PAD times the package; the package spans 1 / PAD of it.
    vec2 p = vP * vSize * ${(1.9 / 2).toFixed(3)};
    vec2 b = vSize * 0.5;
    float r = min(b.x, b.y) * 0.18;
    float d = sdBox(p, b, r);
    float px = fwidth(d) * 1.2;
    float rim = 1.0 - smoothstep(0.0, px + min(b.x, b.y) * 0.06, abs(d));
    float fill = d < 0.0 ? 0.22 : 0.0;
    float halo = exp(-max(d, 0.0) / (min(b.x, b.y) * 0.45)) * (d > 0.0 ? 0.55 : 0.0);
    float I = (rim * 1.2 + fill + halo) * vGlow;
    vec3 col = mix(uGold, uHot, clamp(vGlow - 0.6, 0.0, 1.0) * 0.8 + rim * 0.15);
    gl_FragColor = lightOut(col * I);
  }`;

/** Quad size relative to the package: room for the halo. */
const PAD = 1.9;

let sharedMat: THREE.ShaderMaterial | null = null;
let users = 0;

export class ChipLayer {
  readonly mesh: THREE.InstancedMesh;
  readonly glow: Float32Array;
  /** Per chip, the target and current glow (damped by the scene). */
  readonly target: Float32Array;
  /** Board-frame position of each chip (top of its package side). */
  readonly local: THREE.Vector3[];
  private glowAttr: THREE.InstancedBufferAttribute;

  constructor(
    readonly board: BoardInfo,
    readonly node: THREE.Object3D,
    surface: {top: number; bottom: number},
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
    const chips = board.chips;
    const n = Math.max(1, chips.length);
    const plane = new THREE.PlaneGeometry(1, 1);
    const g = new THREE.InstancedBufferGeometry();
    g.index = plane.index;
    g.setAttribute('position', plane.attributes.position);
    g.setAttribute('uv', plane.attributes.uv);
    this.mesh = new THREE.InstancedMesh(g, sharedMat, n);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 18;
    this.mesh.userData.overlay = true;
    this.glow = new Float32Array(n);
    this.target = new Float32Array(n);
    this.glowAttr = new THREE.InstancedBufferAttribute(this.glow, 1).setUsage(THREE.DynamicDrawUsage);
    const size = new Float32Array(n * 2);
    this.local = [];
    const [vx, vy, vw, vh] = board.viewBox;
    const cx = vx + vw / 2;
    const cy = vy + vh / 2;
    const half = Math.max(vw, vh) / 2;
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const back = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI);
    const s = new THREE.Vector3();
    chips.forEach((c, i) => {
      const p = new THREE.Vector3((c.xMm - cx) / half, -(c.yMm - cy) / half, c.side === 'B' ? surface.bottom : surface.top);
      this.local.push(p);
      const w = (c.wMm / half) * PAD;
      const h = (c.hMm / half) * PAD;
      size[i * 2] = c.wMm;
      size[i * 2 + 1] = c.hMm;
      s.set(w, h, 1);
      m.compose(p, c.side === 'B' ? back : q.identity(), s);
      this.mesh.setMatrixAt(i, m);
    });
    this.mesh.instanceMatrix.needsUpdate = true;
    g.setAttribute('iGlow', this.glowAttr);
    g.setAttribute('iSize', new THREE.InstancedBufferAttribute(size, 2));
    node.add(this.mesh);
  }

  indexWhere(fn: (c: Chip) => boolean) {
    return this.board.chips.findIndex(fn);
  }

  /** World position of a chip (current pose of the board). No allocation. */
  worldOf(i: number, out: THREE.Vector3) {
    return out.copy(this.local[i]).applyMatrix4(this.node.matrixWorld);
  }

  /** Writes the glow buffer; returns true if anything still moves. */
  commit() {
    this.glowAttr.needsUpdate = true;
    let any = false;
    for (let i = 0; i < this.glow.length; i++) if (this.glow[i] > 0.002) any = true;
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
