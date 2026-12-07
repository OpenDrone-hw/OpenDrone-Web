import * as THREE from 'three';

/*
 * The signal, drawn as light. Every track of the path (one wire, one hop
 * between chips) is a thin tube; all tracks share one merged geometry and one
 * draw call, and a second, wider copy with a soft edge is the glow around it
 * (a cheap stand-in for bloom: no extra render target). Each track's state
 * lives in two uniform vec4s, so the whole path updates without touching a
 * buffer:
 *
 *   A = (level, reveal, head, amp): base brightness, how much of the track is
 *       drawn, where the pulse head is (0..1 along it) and how bright.
 *   B = (flow, flowAmp, closed, heat): a moving dash pattern (current in a
 *       phase wire), whether the track is a loop, and a shift to white.
 *
 * Light is added onto the transparent canvas with its alpha raised to match,
 * so the browser composites it as light over the page in every engine
 * (colour without alpha is dropped by WebKit).
 */

export const MAX_TRACKS = 48;

/** Add light: colour and alpha both accumulate (valid premultiplied output). */
export const ADD_LIGHT = {
  blending: THREE.CustomBlending,
  blendEquation: THREE.AddEquation,
  blendSrc: THREE.OneFactor,
  blendDst: THREE.OneFactor,
  blendSrcAlpha: THREE.OneFactor,
  blendDstAlpha: THREE.OneFactor,
} as const;

/** GLSL: write light as premultiplied colour with a matching alpha. */
export const LIGHT_OUT = /* glsl */ `
  vec4 lightOut(vec3 c) { c = max(c, vec3(0.0)); return vec4(c, clamp(max(c.r, max(c.g, c.b)), 0.0, 1.0)); }
`;

export type TrackOpts = {
  closed?: boolean;
  /** How much of the stack lift each end follows: weight at u = 0 and u = 1, eased between liftFrom and liftTo. */
  liftA?: number;
  liftB?: number;
  liftFrom?: number;
  liftTo?: number;
  /** Radius relative to the default. */
  width?: number;
};

export type Track = {
  index: number;
  curve: THREE.CatmullRomCurve3;
  opts: Required<TrackOpts>;
};

const VERT = /* glsl */ `
  attribute float aTrack; attribute float aU; attribute float aLift;
  uniform vec3 uLift; uniform vec2 uNear;
  varying float vU; varying float vTrack; varying float vFacing; varying float vNear;
  void main() {
    vU = aU; vTrack = aTrack;
    vec4 mv = modelViewMatrix * vec4(position + uLift * aLift, 1.0);
    // Light that passes close to the lens fades out instead of blooming across the screen.
    vNear = smoothstep(uNear.x, uNear.y, -mv.z);
    vec3 n = normalize(normalMatrix * normal);
    vFacing = abs(dot(n, normalize(-mv.xyz)));
    gl_Position = projectionMatrix * mv;
  }`;

const FRAG = /* glsl */ `
  uniform vec4 uA[${MAX_TRACKS}]; uniform vec4 uB[${MAX_TRACKS}];
  uniform vec3 uGold; uniform vec3 uHot; uniform float uHalo; uniform float uGain;
  varying float vU; varying float vTrack; varying float vFacing; varying float vNear;
  ${LIGHT_OUT}
  void main() {
    int t = int(vTrack + 0.5);
    vec4 A = uA[t]; vec4 B = uB[t];
    float lit = 1.0 - smoothstep(A.y - 0.015, A.y, vU);
    float d = vU - A.z;
    if (B.z > 0.5) d -= floor(d + 0.5);
    float head = exp(-d * d / 0.0011) * A.w;
    float tail = (d < 0.0 ? exp(d / 0.16) : 0.0) * A.w;
    float dash = B.y * max(0.0, sin((vU * 34.0 - B.x) * 6.2831853)) ;
    float I = A.x * lit * (0.6 + dash) + tail * 0.9 + head * 2.6;
    vec3 col = mix(uGold, uHot, clamp(head * 0.8 + B.w, 0.0, 1.0));
    float shape = uHalo > 0.5 ? pow(vFacing, 2.5) * 0.34 : 1.0;
    gl_FragColor = lightOut(col * I * shape * uGain * vNear);
  }`;

/** One merged tube geometry for every track (core or halo). */
function mergeTubes(tracks: Track[], radius: number, radial: number) {
  const pos: number[] = [];
  const nor: number[] = [];
  const trk: number[] = [];
  const us: number[] = [];
  const lift: number[] = [];
  const idx: number[] = [];
  let base = 0;
  const smoothW = (u: number, o: Required<TrackOpts>) => {
    const k = Math.min(1, Math.max(0, (u - o.liftFrom) / Math.max(1e-6, o.liftTo - o.liftFrom)));
    return o.liftA + (o.liftB - o.liftA) * k * k * (3 - 2 * k);
  };
  for (const t of tracks) {
    const segs = Math.max(24, Math.min(160, Math.round(t.curve.getLength() / (radius * 6))));
    const geo = new THREE.TubeGeometry(t.curve, segs, radius * t.opts.width, radial, t.opts.closed);
    const p = geo.attributes.position;
    const n = geo.attributes.normal;
    const uv = geo.attributes.uv;
    for (let i = 0; i < p.count; i++) {
      pos.push(p.getX(i), p.getY(i), p.getZ(i));
      nor.push(n.getX(i), n.getY(i), n.getZ(i));
      const u = uv.getX(i);
      us.push(u);
      trk.push(t.index);
      lift.push(smoothW(u, t.opts));
    }
    const ix = geo.index!;
    for (let i = 0; i < ix.count; i++) idx.push(ix.getX(i) + base);
    base += p.count;
    geo.dispose();
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('aTrack', new THREE.Float32BufferAttribute(trk, 1));
  g.setAttribute('aU', new THREE.Float32BufferAttribute(us, 1));
  g.setAttribute('aLift', new THREE.Float32BufferAttribute(lift, 1));
  g.setIndex(base > 65535 ? new THREE.Uint32BufferAttribute(idx, 1) : new THREE.Uint16BufferAttribute(idx, 1));
  return g;
}

export class SignalLines {
  readonly group = new THREE.Group();
  readonly tracks: Track[] = [];
  readonly A: THREE.Vector4[] = Array.from({length: MAX_TRACKS}, () => new THREE.Vector4(0, 0, -1, 0));
  readonly B: THREE.Vector4[] = Array.from({length: MAX_TRACKS}, () => new THREE.Vector4());
  readonly lift = new THREE.Vector3();
  private uniforms = {
    uA: {value: this.A},
    uB: {value: this.B},
    uLift: {value: this.lift},
    uGold: {value: new THREE.Color('#ffb81c')},
    uHot: {value: new THREE.Color('#fff4d6')},
    uGain: {value: 1},
    uNear: {value: new THREE.Vector2(0, 0.001)},
  };
  private core: THREE.Mesh | null = null;
  private halo: THREE.Mesh | null = null;
  private coreMat: THREE.ShaderMaterial;
  private haloMat: THREE.ShaderMaterial;

  constructor() {
    const make = (halo: boolean) =>
      new THREE.ShaderMaterial({
        uniforms: {...this.uniforms, uHalo: {value: halo ? 1 : 0}},
        vertexShader: VERT,
        fragmentShader: FRAG,
        transparent: true,
        depthTest: false,
        depthWrite: false,
        ...ADD_LIGHT,
      });
    this.coreMat = make(false);
    this.haloMat = make(true);
  }

  add(points: THREE.Vector3[], opts: TrackOpts = {}): Track | null {
    if (this.tracks.length >= MAX_TRACKS || points.length < 2) return null;
    const o: Required<TrackOpts> = {closed: false, liftA: 0, liftB: 0, liftFrom: 0, liftTo: 1, width: 1, ...opts};
    const t: Track = {index: this.tracks.length, curve: new THREE.CatmullRomCurve3(points, o.closed, 'centripetal', 0.5), opts: o};
    this.tracks.push(t);
    return t;
  }

  /** Builds the merged meshes once every track is added. */
  build(radius: number) {
    this.disposeMeshes();
    if (!this.tracks.length) return;
    this.core = new THREE.Mesh(mergeTubes(this.tracks, radius, 6), this.coreMat);
    this.halo = new THREE.Mesh(mergeTubes(this.tracks, radius * 7, 8), this.haloMat);
    for (const m of [this.halo, this.core]) {
      m.frustumCulled = false;
      m.renderOrder = 20;
      this.group.add(m);
    }
  }

  /** The point at u along a track, following the lift. No allocation. */
  pointAt(t: Track, u: number, out: THREE.Vector3) {
    const o = t.opts;
    const uu = o.closed ? ((u % 1) + 1) % 1 : Math.min(1, Math.max(0, u));
    t.curve.getPointAt(uu, out);
    const k = Math.min(1, Math.max(0, (uu - o.liftFrom) / Math.max(1e-6, o.liftTo - o.liftFrom)));
    const w = o.liftA + (o.liftB - o.liftA) * k * k * (3 - 2 * k);
    return out.addScaledVector(this.lift, w);
  }

  /** Overall brightness (fades the path in off the cover) and the lens-distance fade band. */
  setGain(g: number, nearA: number, nearB: number) {
    this.uniforms.uGain.value = g;
    this.uniforms.uNear.value.set(nearA, nearB);
  }

  set visible(v: boolean) {
    this.group.visible = v;
  }

  private disposeMeshes() {
    for (const m of [this.core, this.halo]) {
      if (!m) continue;
      m.geometry.dispose();
      this.group.remove(m);
    }
    this.core = this.halo = null;
  }

  dispose() {
    this.disposeMeshes();
    this.coreMat.dispose();
    this.haloMat.dispose();
  }
}

/*
 * Pulse heads: a pool of soft points (one draw call), each a bright core in a
 * wide warm glow. Positions and brightness are written into the buffers in
 * place each frame.
 */
const POINT_VERT = /* glsl */ `
  attribute float aAmp;
  uniform float uSize; uniform float uScale; uniform vec2 uNear; uniform float uGain;
  varying float vAmp;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vAmp = aAmp * uGain * smoothstep(uNear.x, uNear.y, -mv.z);
    gl_PointSize = aAmp > 0.001 ? uSize * uScale / -mv.z : 0.0;
    gl_Position = projectionMatrix * mv;
  }`;
const POINT_FRAG = /* glsl */ `
  varying float vAmp;
  ${LIGHT_OUT}
  void main() {
    vec2 p = gl_PointCoord * 2.0 - 1.0;
    float r2 = dot(p, p);
    if (r2 > 1.0) discard;
    float core = exp(-r2 * 28.0);
    float glow = exp(-r2 * 5.0) * 0.45;
    vec3 col = vec3(1.0, 0.96, 0.84) * core + vec3(1.0, 0.68, 0.08) * glow;
    gl_FragColor = lightOut(col * vAmp);
  }`;

export class HeadPoints {
  readonly points: THREE.Points;
  private pos: Float32Array;
  private amp: Float32Array;
  private used = 0;
  private uniforms = {uSize: {value: 0.01}, uScale: {value: 500}, uNear: {value: new THREE.Vector2(0, 0.001)}, uGain: {value: 1}};

  setGain(g: number, nearA: number, nearB: number) {
    this.uniforms.uGain.value = g;
    this.uniforms.uNear.value.set(nearA, nearB);
  }

  constructor(readonly capacity = 48) {
    this.pos = new Float32Array(capacity * 3);
    this.amp = new Float32Array(capacity);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aAmp', new THREE.BufferAttribute(this.amp, 1).setUsage(THREE.DynamicDrawUsage));
    const m = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: POINT_VERT,
      fragmentShader: POINT_FRAG,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      ...ADD_LIGHT,
    });
    this.points = new THREE.Points(g, m);
    this.points.frustumCulled = false;
    this.points.renderOrder = 22;
  }

  /** World size of a head and the viewport height in pixels (for perspective size). */
  setScale(size: number, viewportH: number, fovDeg: number) {
    this.uniforms.uSize.value = size;
    this.uniforms.uScale.value = viewportH / (2 * Math.tan(THREE.MathUtils.degToRad(fovDeg) / 2));
  }

  begin() {
    this.used = 0;
  }

  push(p: THREE.Vector3, amp: number) {
    if (this.used >= this.capacity || amp <= 0.002) return;
    const i = this.used++;
    this.pos[i * 3] = p.x;
    this.pos[i * 3 + 1] = p.y;
    this.pos[i * 3 + 2] = p.z;
    this.amp[i] = amp;
  }

  end() {
    for (let i = this.used; i < this.capacity; i++) this.amp[i] = 0;
    const g = this.points.geometry;
    g.attributes.position.needsUpdate = true;
    g.attributes.aAmp.needsUpdate = true;
    g.setDrawRange(0, Math.max(1, this.used));
    this.points.visible = this.used > 0;
  }

  dispose() {
    this.points.geometry.dispose();
    (this.points.material as THREE.Material).dispose();
  }
}
