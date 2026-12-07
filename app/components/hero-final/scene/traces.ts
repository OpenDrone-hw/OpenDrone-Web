import * as THREE from 'three';
import {chipToAssembly, type BoardPlacement, type Chip} from '../data/chips';
import type {TraceBoard, TraceGroup, TraceNet} from '../data/traces';
import {ADD_LIGHT, LIGHT_OUT} from './glow';

/*
 * The board's own copper, lit. Every segment, arc, pad and via of the signal
 * path's nets (data/traces, from the KiCad boards) becomes a flat quad on its
 * copper layer, placed with the board's transform (data/chips.ts) and parented
 * to the board's node, so it lifts and explodes with the board. One geometry
 * and one draw call per board.
 *
 * A quad draws a rounded line (or a pad, or a via) as a signed distance, so the
 * copper keeps its real width and round ends at any zoom. Each net's state is a
 * uniform vec4, so the whole board updates without touching a buffer:
 *
 *   (level, reveal, head, amp): base brightness, how far along the net it is
 *   drawn, where the pulse is along the net (0..1, story direction) and how
 *   bright the pulse is.
 *
 * Top copper (F.Cu) is lit at full strength; inner layers and the bottom are
 * seen through the x-ray board and drawn dimmer, so they never read as top copper.
 */

/** Light per layer: top copper, inner layers, bottom copper. */
const LAYER_K = {top: 1, inner: 0.6, bottom: 0.5};
/** Pads are big next to a trace: a step dimmer, so a solder pad never outshines the path. */
const PAD_K = 0.5;
/** Narrowest drawn half-width (mm): a 0.1 mm trace still reads at the hero's zoom. */
const MIN_R = 0.06;
/** Quads reach this many radii past the copper, for the soft edge. */
const REACH = 2.2;

const VERT = /* glsl */ `
  attribute vec4 aC; attribute float aMode; attribute float aNet; attribute float aS; attribute float aK;
  varying vec4 vC; varying float vMode; varying float vNet; varying float vS; varying float vK;
  void main() {
    vC = aC; vMode = aMode; vNet = aNet; vS = aS; vK = aK;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }`;

const frag = (n: number) => /* glsl */ `
  uniform vec4 uNet[${n}];
  uniform vec3 uGold; uniform vec3 uHot; uniform float uGain;
  varying vec4 vC; varying float vMode; varying float vNet; varying float vS; varying float vK;
  ${LIGHT_OUT}
  void main() {
    vec4 N = uNet[int(vNet + 0.5)];
    if (N.x < 0.002 && N.w < 0.002) discard;
    // Distance to the copper edge, in copper radii (1 = the edge).
    float d;
    if (vMode < 0.5) {
      // A line: x along (0..L), y across, both in mm; r = half-width.
      float dx = max(0.0, max(-vC.x, vC.x - vC.z));
      d = length(vec2(dx, vC.y)) / vC.w;
    } else {
      // A pad: x, y from its centre in mm; half extents in z, w; rounded corners.
      vec2 b = vC.zw;
      float r = min(b.x, b.y) * 0.3;
      vec2 q = abs(vC.xy) - b + r;
      d = 1.0 + (length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r) / min(b.x, b.y);
    }
    float core = 1.0 - smoothstep(0.75, 1.0, d);
    float halo = d > 1.0 ? exp(-(d - 1.0) * 2.2) * 0.22 : 0.0;
    // Drawn in behind the pulse on the first run; a net with no story path is drawn whole.
    float lit = vS < 0.0 ? step(0.99, N.y) : 1.0 - smoothstep(N.y - 0.03, N.y, vS);
    float g = vS - N.z;
    float head = vS < 0.0 ? 0.0 : exp(-g * g / 0.0016) * N.w;
    float tail = (vS >= 0.0 && g < 0.0) ? exp(g / 0.12) * N.w * 0.7 : 0.0;
    float I = (N.x * lit * 0.95 + tail + head * 2.2) * (core + halo) * vK;
    vec3 col = mix(uGold, uHot, clamp(head * 0.7, 0.0, 1.0));
    gl_FragColor = lightOut(col * I * uGain);
  }`;

export type NetInfo = {
  net: TraceNet;
  group: TraceGroup;
  /** ESC motor channel 1-4, when the net belongs to one. */
  ch?: number;
  phase?: 'A' | 'B' | 'C';
  /** ESC gate and PWM nets: the high-side (true) or low-side (false) MOSFET. */
  high?: boolean;
};

/** Channel, phase and side of a net, from its name and the board's chips. */
function describe(net: TraceNet, chips: Chip[]): Omit<NetInfo, 'net' | 'group'> {
  const n = net.name;
  let m = n.match(/^\/ESC(\d)\/([ABC])([HL])$/);
  if (m) return {ch: +m[1], phase: m[2] as 'A', high: m[3] === 'H'};
  m = n.match(/^\/ESC(\d)\/G([HL])([ABC])$/);
  if (m) return {ch: +m[1], phase: m[3] as 'A', high: m[2] === 'H'};
  m = n.match(/^\/ESC(\d)\/Motor([ABC])$/);
  if (m) return {ch: +m[1], phase: m[2] as 'A'};
  m = n.match(/^\/ESC(\d)\//);
  if (m) return {ch: +m[1]};
  m = n.match(/^\/M(\d)$/);
  if (m) return {ch: +m[1]};
  m = n.match(/^\/PADS\/M(\d)$/);
  if (m) return {ch: +m[1]};
  // Net-(Q7-G), Net-(U5-PB4): the chip it lands on says the channel.
  m = n.match(/^Net-\(([A-Z]+\d+)-/);
  if (m) {
    const c = chips.find((x) => x.ref === m![1]);
    if (c?.channel) return {ch: c.channel, phase: c.phase, high: c.highSide};
  }
  return {};
}

/** Arc length along a polyline to the nearest point on it (mm), and the total. */
function pathParam(path: Array<[number, number]>) {
  const cum = [0];
  for (let i = 1; i < path.length; i++) cum.push(cum[i - 1] + Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]));
  const total = cum[cum.length - 1];
  return {
    total,
    at(x: number, y: number) {
      let best = 0;
      let bd = Infinity;
      for (let i = 1; i < path.length; i++) {
        const [ax, ay] = path[i - 1];
        const [bx, by] = path[i];
        const vx = bx - ax;
        const vy = by - ay;
        const L2 = vx * vx + vy * vy;
        const t = L2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * vx + (y - ay) * vy) / L2)) : 0;
        const px = ax + vx * t - x;
        const py = ay + vy * t - y;
        const d = px * px + py * py;
        if (d < bd) {
          bd = d;
          best = cum[i - 1] + Math.sqrt(L2) * t;
        }
      }
      return total > 0 ? best / total : 0;
    },
  };
}

export class TraceLayer {
  readonly mesh: THREE.Mesh;
  readonly nets: NetInfo[];
  /** Per net: (level, reveal, head, amp). Write, then commit(). */
  readonly state: THREE.Vector4[];
  private mat: THREE.ShaderMaterial;

  /** node must sit at its seated (base) pose when this is built. */
  constructor(
    data: TraceBoard,
    place: BoardPlacement,
    chips: Chip[],
    readonly node: THREE.Object3D,
    opts: {noPulse?: TraceGroup[]} = {},
  ) {
    this.nets = data.nets.map((net) => ({net, group: net.group, ...describe(net, chips)}));
    this.state = this.nets.map(() => new THREE.Vector4(0, 0, -1, 0));
    const inner = Math.max(2, ...data.nets.flatMap((n) => n.layers.map((l) => +(l.match(/^In(\d)\.Cu$/)?.[1] ?? 0))));

    const pos: number[] = [];
    const cAttr: number[] = [];
    const mode: number[] = [];
    const netA: number[] = [];
    const sA: number[] = [];
    const kA: number[] = [];
    const idx: number[] = [];
    node.updateMatrix();
    const toNode = node.matrix.clone().invert();
    const v = new THREE.Vector3();
    const zOf = (layer: string) => {
      const top = place.topZMm;
      const bot = place.bottomZMm;
      const lift = 0.06 * Math.sign(top - bot || 1);
      if (layer === 'F.Cu' || layer === '*') return {z: top + lift, k: LAYER_K.top};
      if (layer === 'B.Cu') return {z: bot - lift, k: LAYER_K.bottom};
      const i = +(layer.match(/^In(\d)\.Cu$/)?.[1] ?? 1);
      return {z: top + ((bot - top) * i) / (inner + 1), k: LAYER_K.inner};
    };
    // Board mm (+ a layer) to the node's frame.
    const put = (x: number, y: number, z: number) => {
      const [X, Y] = chipToAssembly(place, x, y, 'top');
      v.set(X, Y, z / 1000).applyMatrix4(toNode);
      pos.push(v.x, v.y, v.z);
    };
    const quad = (corners: Array<[number, number]>, z: number, c: Array<[number, number, number, number]>, md: number, net: number, s: number[], k: number) => {
      const base = pos.length / 3;
      corners.forEach(([x, y], i) => {
        put(x, y, z);
        cAttr.push(...c[i]);
        mode.push(md);
        netA.push(net);
        sA.push(s[i]);
        kA.push(k);
      });
      idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    };

    this.nets.forEach((info, ni) => {
      const net = info.net;
      const pulse = !opts.noPulse?.includes(info.group) && net.pathMm && net.pathMm.length > 1;
      const pp = pulse ? pathParam(net.pathMm!) : null;
      const S = (x: number, y: number) => (pp ? pp.at(x, y) : -1);
      const line = (x1: number, y1: number, x2: number, y2: number, w: number, layer: string) => {
        const {z, k} = zOf(layer);
        const r = Math.max(MIN_R, w / 2);
        const L = Math.hypot(x2 - x1, y2 - y1);
        const ux = L > 1e-6 ? (x2 - x1) / L : 1;
        const uy = L > 1e-6 ? (y2 - y1) / L : 0;
        const e = r * REACH;
        const nx = -uy * e;
        const ny = ux * e;
        const ax = x1 - ux * e;
        const ay = y1 - uy * e;
        const bx = x2 + ux * e;
        const by = y2 + uy * e;
        const s1 = S(x1, y1);
        const s2 = S(x2, y2);
        quad(
          [
            [ax + nx, ay + ny],
            [bx + nx, by + ny],
            [bx - nx, by - ny],
            [ax - nx, ay - ny],
          ],
          z,
          [
            [-e, e, L, r],
            [L + e, e, L, r],
            [L + e, -e, L, r],
            [-e, -e, L, r],
          ],
          0,
          ni,
          [s1, s2, s2, s1],
          k,
        );
      };
      for (const [x1, y1, x2, y2, w, layer] of net.segments) line(x1, y1, x2, y2, w, layer);
      for (const [xs, ys, xm, ym, xe, ye, w, layer] of net.arcs) {
        // The circle through start, mid and end, walked in a few steps.
        const d = 2 * (xs * (ym - ye) + xm * (ye - ys) + xe * (ys - ym));
        if (Math.abs(d) < 1e-9) {
          line(xs, ys, xe, ye, w, layer);
          continue;
        }
        const s2 = xs * xs + ys * ys;
        const m2 = xm * xm + ym * ym;
        const e2 = xe * xe + ye * ye;
        const cx = (s2 * (ym - ye) + m2 * (ye - ys) + e2 * (ys - ym)) / d;
        const cy = (s2 * (xe - xm) + m2 * (xs - xe) + e2 * (xm - xs)) / d;
        const R = Math.hypot(xs - cx, ys - cy);
        const a0 = Math.atan2(ys - cy, xs - cx);
        let a1 = Math.atan2(ym - cy, xm - cx);
        let a2 = Math.atan2(ye - cy, xe - cx);
        // Unwrap so the walk passes through the mid point.
        while (a1 < a0) a1 += Math.PI * 2;
        while (a2 < a1) a2 += Math.PI * 2;
        if (a2 - a0 > Math.PI * 2) a2 -= Math.PI * 2;
        let sweep = a2 - a0;
        if (a1 - a0 > sweep) sweep -= Math.PI * 2;
        const steps = Math.max(2, Math.ceil(Math.abs(sweep) / 0.35));
        let px = xs;
        let py = ys;
        for (let i = 1; i <= steps; i++) {
          const a = a0 + (sweep * i) / steps;
          const qx = cx + R * Math.cos(a);
          const qy = cy + R * Math.sin(a);
          line(px, py, qx, qy, w, layer);
          px = qx;
          py = qy;
        }
      }
      for (const [x, y, dia] of net.vias) line(x, y, x, y, dia, 'F.Cu');
      for (const [x, y, w, h, rot, layer] of net.pads) {
        const {z, k} = zOf(layer);
        // KiCad angles turn counter-clockwise on a y-down page.
        const a = (-rot * Math.PI) / 180;
        const c = Math.cos(a);
        const sn = Math.sin(a);
        const hx = w / 2;
        const hy = h / 2;
        const ex = hx + Math.min(hx, hy) * (REACH - 1);
        const ey = hy + Math.min(hx, hy) * (REACH - 1);
        const at = (lx: number, ly: number): [number, number] => [x + lx * c - ly * sn, y + lx * sn + ly * c];
        const s = S(x, y);
        quad(
          [at(-ex, -ey), at(ex, -ey), at(ex, ey), at(-ex, ey)],
          z,
          [
            [-ex, -ey, hx, hy],
            [ex, -ey, hx, hy],
            [ex, ey, hx, hy],
            [-ex, ey, hx, hy],
          ],
          1,
          ni,
          [s, s, s, s],
          k * PAD_K,
        );
      }
    });

    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('aC', new THREE.Float32BufferAttribute(cAttr, 4));
    g.setAttribute('aMode', new THREE.Float32BufferAttribute(mode, 1));
    g.setAttribute('aNet', new THREE.Float32BufferAttribute(netA, 1));
    g.setAttribute('aS', new THREE.Float32BufferAttribute(sA, 1));
    g.setAttribute('aK', new THREE.Float32BufferAttribute(kA, 1));
    g.setIndex(idx);
    this.mat = new THREE.ShaderMaterial({
      uniforms: {
        uNet: {value: this.state},
        uGold: {value: new THREE.Color('#ffb81c')},
        uHot: {value: new THREE.Color('#fff4d6')},
        uGain: {value: 1},
      },
      vertexShader: VERT,
      fragmentShader: frag(Math.max(1, this.nets.length)),
      transparent: true,
      depthTest: false,
      depthWrite: false,
      side: THREE.DoubleSide,
      ...ADD_LIGHT,
    });
    this.mesh = new THREE.Mesh(g, this.mat);
    this.mesh.frustumCulled = false;
    // Under the chip glows, over the boards.
    this.mesh.renderOrder = 17;
    this.mesh.visible = false;
    node.add(this.mesh);
  }

  setGain(g: number) {
    this.mat.uniforms.uGain.value = g;
  }

  /** Shows the layer only while a net is lit. */
  commit() {
    let any = false;
    for (const s of this.state)
      if (s.x > 0.002 || s.w > 0.002) {
        any = true;
        break;
      }
    this.mesh.visible = any;
  }

  dispose() {
    this.node.remove(this.mesh);
    this.mesh.geometry.dispose();
    this.mat.dispose();
  }
}
