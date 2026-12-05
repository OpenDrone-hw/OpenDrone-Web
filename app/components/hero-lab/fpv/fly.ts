import * as THREE from 'three';

/*
 * The flight. A procedural dusk: shader sky, a field, a treeline, an abandoned
 * concrete skeleton (the "bando") built from boxes, and grass at the quad's feet.
 * No downloaded assets. One post pass is the FPV lens: barrel distortion,
 * vignette, a little chroma at the edges and sensor grain.
 *
 * The camera path is keyframed in time; the craft's attitude is not authored.
 * It is solved from the path: thrust has to cancel gravity, drag and supply
 * the acceleration, so the quad pitches into speed and banks into turns the
 * way a real one does, and the camera sits on it with uptilt.
 *
 * Nothing renders unless asked: a still frame on load and resize, a frame loop
 * only while the flight plays.
 */

export type Telemetry = {
  /** Seconds since arming. */
  t: number;
  speedKmh: number;
  altM: number;
  /** 0..1 */
  throttle: number;
  /** Camera roll (radians, + = right wing down) and pitch of the view. */
  roll: number;
  pitch: number;
  /** Distance from the take-off point, metres. */
  homeM: number;
  /** Flight progress 0..1. */
  progress: number;
};

type Key = {t: number; p: [number, number, number]; still?: boolean};

/* Times in seconds from ARM. Metres, y up, the quad starts at the origin
 * facing -z. The bando's first floor is flown at y 5, between column lines
 * x -4 and 4 (see buildBando). */
const PATH: Key[] = [
  {t: 0, p: [0, 0.16, 0], still: true},
  {t: 1.15, p: [0, 0.16, 0], still: true},
  {t: 1.7, p: [0, 2.6, -1.2]},
  {t: 2.55, p: [0, 17, -8]},
  {t: 3.45, p: [0, 13, -27]},
  {t: 4.25, p: [0, 5.3, -46]},
  {t: 4.75, p: [0, 5.0, -56]},
  {t: 5.25, p: [0, 5.0, -66]},
  {t: 5.75, p: [0.8, 5.3, -76]},
  {t: 6.55, p: [6, 7.5, -90]},
  {t: 7.3, p: [13, 3.2, -104]},
  {t: 8.0, p: [18, 2.0, -123]},
  {t: 8.7, p: [20.5, 2.3, -146]},
];
export const FLIGHT_SECONDS = PATH[PATH.length - 1].t;
const ARM_SECONDS = PATH[1].t;
const UPTILT = THREE.MathUtils.degToRad(30);
const REST_NOSE_DOWN = THREE.MathUtils.degToRad(8);
const DRAG = 0.18;
const G = 9.81;
const HZ = 120;

/** Cubic Hermite through the keys, tangents Catmull-Rom in time. */
function pathAt(t: number, out: THREE.Vector3) {
  const k = PATH;
  let i = 0;
  while (i < k.length - 2 && t > k[i + 1].t) i++;
  const a = k[i];
  const b = k[i + 1];
  const tan = (j: number) => {
    const c = k[j];
    if (c.still || j === 0 || j === k.length - 1) {
      if (j === k.length - 1) {
        const p = k[j - 1];
        return [0, 1, 2].map((d) => (c.p[d] - p.p[d]) / (c.t - p.t));
      }
      return [0, 0, 0];
    }
    const p = k[j - 1];
    const n = k[j + 1];
    return [0, 1, 2].map((d) => (n.p[d] - p.p[d]) / (n.t - p.t));
  };
  const h = b.t - a.t;
  const s = THREE.MathUtils.clamp((t - a.t) / h, 0, 1);
  const ma = tan(i);
  const mb = tan(i + 1);
  const s2 = s * s;
  const s3 = s2 * s;
  const h00 = 2 * s3 - 3 * s2 + 1;
  const h10 = s3 - 2 * s2 + s;
  const h01 = -2 * s3 + 3 * s2;
  const h11 = s3 - s2;
  const v = [0, 1, 2].map((d) => h00 * a.p[d] + h10 * h * ma[d] + h01 * b.p[d] + h11 * h * mb[d]);
  return out.set(v[0], v[1], v[2]);
}

type Sample = {pos: THREE.Vector3; quat: THREE.Quaternion; speed: number; thr: number; roll: number; pitch: number};

/** The flight sampled at HZ: position and camera orientation per sample. */
export function solveFlight(): Sample[] {
  const n = Math.ceil(FLIGHT_SECONDS * HZ) + 1;
  const dt = 1 / HZ;
  const pos = Array.from({length: n}, (_, i) => pathAt(i * dt, new THREE.Vector3()));
  const vel = pos.map((_, i) => {
    const a = pos[Math.max(0, i - 1)];
    const b = pos[Math.min(n - 1, i + 1)];
    const span = (Math.min(n - 1, i + 1) - Math.max(0, i - 1)) * dt;
    return b.clone().sub(a).divideScalar(span || dt);
  });
  const accRaw = vel.map((_, i) => {
    const a = vel[Math.max(0, i - 1)];
    const b = vel[Math.min(n - 1, i + 1)];
    const span = (Math.min(n - 1, i + 1) - Math.max(0, i - 1)) * dt;
    return b.clone().sub(a).divideScalar(span || dt);
  });
  // Zero-lag Gaussian smoothing: Hermite joins are C1, their acceleration steps.
  const sigma = 0.2 * HZ;
  const R = Math.ceil(sigma * 3);
  const w = Array.from({length: 2 * R + 1}, (_, j) => Math.exp(-((j - R) ** 2) / (2 * sigma * sigma)));
  const acc = accRaw.map((_, i) => {
    const s = new THREE.Vector3();
    let ws = 0;
    for (let j = -R; j <= R; j++) {
      const q = i + j;
      if (q < 0 || q >= n) continue;
      s.addScaledVector(accRaw[q], w[j + R]);
      ws += w[j + R];
    }
    return s.divideScalar(ws);
  });

  const out: Sample[] = [];
  const heading = new THREE.Vector3(0, 0, -1);
  const T = new THREE.Vector3();
  const f = new THREE.Vector3();
  const r = new THREE.Vector3();
  const cf = new THREE.Vector3();
  const cu = new THREE.Vector3();
  const m = new THREE.Matrix4();
  const hv = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    const t = i * dt;
    // Thrust: cancels gravity and drag, supplies the acceleration. The pilot
    // carves wide, so turns bank a little less than the raw path asks.
    hv.set(vel[i].x, 0, vel[i].z);
    const sp = hv.length();
    const aL = acc[i].clone();
    if (sp > 0.5) {
      hv.divideScalar(sp);
      const along = aL.x * hv.x + aL.z * hv.z;
      aL.x -= 0.45 * (aL.x - along * hv.x);
      aL.z -= 0.45 * (aL.z - along * hv.z);
    }
    T.copy(aL).addScaledVector(vel[i], DRAG).add(new THREE.Vector3(0, G, 0));
    const thrust = T.length();
    // Props only push: the thrust axis never tips past about 60 degrees, so a
    // hard stop at the top of the punch-out reads as a quad levelling out, not
    // a flip.
    T.y = Math.max(T.y, Math.hypot(T.x, T.z) * 0.6, 3);
    T.normalize();
    // Yaw follows where it travels, with a bias forward so a hover holds heading.
    hv.set(vel[i].x, 0, vel[i].z);
    const want = hv.addScaledVector(heading, 1.5).normalize();
    heading.lerp(want, 1 - Math.exp(-dt * 8)).normalize();
    f.copy(heading).addScaledVector(T, -heading.dot(T)).normalize();
    r.crossVectors(f, T).normalize();
    // Parked, the quad sits nose-down in the grass; it levels as it lifts.
    const up = UPTILT - REST_NOSE_DOWN * (1 - THREE.MathUtils.smoothstep(t, 1.0, 1.7));
    cf.copy(f).multiplyScalar(Math.cos(up)).addScaledVector(T, Math.sin(up));
    cu.copy(T).multiplyScalar(Math.cos(up)).addScaledVector(f, -Math.sin(up));
    m.makeBasis(r, cu, cf.clone().negate());
    const quat = new THREE.Quaternion().setFromRotationMatrix(m);
    const armed = t > 0.25;
    const thr = t < ARM_SECONDS ? (armed ? 0.06 + 0.04 * Math.min(1, (t - 0.25) / 0.6) : 0) : THREE.MathUtils.clamp(thrust / 42, 0.08, 1);
    const roll = Math.atan2(-r.y, cu.y);
    const pitch = Math.asin(THREE.MathUtils.clamp(cf.y, -1, 1));
    out.push({pos: pos[i], quat, speed: vel[i].length(), thr, roll, pitch});
  }
  return out;
}

/* ---------------------------------------------------------------- shaders */

const NOISE = /* glsl */ `
float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vnoise(vec2 p){ vec2 i = floor(p); vec2 f = fract(p); vec2 u = f * f * (3. - 2. * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y); }
float fbm(vec2 p){ float s = 0., a = .5; for (int i = 0; i < 5; i++){ s += a * vnoise(p); p = p * 2.03 + 17.1; a *= .5; } return s; }
`;

/* The light of the scene, shared by every material: a sun just above the
 * horizon ahead, a dusk sky, warm haze toward the sun, blue haze away from it. */
const ATMOS = /* glsl */ `
uniform vec3 uSun;
vec3 skyCol(vec3 d){
  float h = d.y;
  float s = max(dot(d, uSun), 0.);
  vec3 horizon = vec3(1.0, .52, .2);
  vec3 low = vec3(.62, .34, .3);
  vec3 mid = vec3(.2, .17, .3);
  vec3 zen = vec3(.035, .05, .12);
  vec3 c = mix(horizon, low, smoothstep(0., .07, h));
  c = mix(c, mid, smoothstep(.05, .25, h));
  c = mix(c, zen, smoothstep(.2, .75, h));
  // The sky is brighter all round the sun, and the horizon band warmer there.
  float az = max(dot(normalize(vec3(d.x, 0., d.z)), normalize(vec3(uSun.x, 0., uSun.z))), 0.);
  c *= .55 + .45 * pow(az, 2.);
  c += vec3(1., .55, .22) * pow(s, 5.) * .55;
  c += vec3(1., .78, .5) * pow(s, 60.) * .8;
  return c;
}
vec3 hazeCol(vec3 d){
  float s = max(dot(normalize(vec3(d.x, 0., d.z)), normalize(vec3(uSun.x, 0., uSun.z))), 0.);
  return mix(vec3(.2, .16, .22), vec3(.95, .5, .22), pow(s, 3.));
}
vec3 fogIt(vec3 c, vec3 wp, float density){
  vec3 d = wp - cameraPosition;
  float dist = length(d);
  float k = 1. - exp(-dist * density);
  return mix(c, hazeCol(d / dist), k);
}
`;

const vsWorld = /* glsl */ `
varying vec3 vW; varying vec3 vN;
void main(){
  mat4 m = modelMatrix;
  #ifdef USE_INSTANCING
  m = modelMatrix * instanceMatrix;
  #endif
  vec4 wp = m * vec4(position, 1.);
  vW = wp.xyz;
  vN = normalize(mat3(m) * normal);
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const skyFrag = /* glsl */ `
varying vec3 vW; varying vec3 vN;
${NOISE}
${ATMOS}
void main(){
  vec3 d = normalize(vW - cameraPosition);
  vec3 c = skyCol(d);
  // Thin stratus near the horizon, lit from below by the low sun.
  if (d.y > 0.) {
    vec2 uv = d.xz / (d.y + .08) * 1.6;
    float cl = smoothstep(.5, .78, fbm(uv * vec2(1., 3.2) + 3.));
    float band = smoothstep(.02, .08, d.y) * (1. - smoothstep(.16, .34, d.y));
    float s = max(dot(d, uSun), 0.);
    vec3 lit = mix(vec3(.45, .22, .2), vec3(1., .62, .3), pow(s, 3.));
    c = mix(c, lit, cl * band * .75);
  }
  // A clean sun disc.
  float s = dot(d, uSun);
  c += vec3(1., .85, .62) * smoothstep(.99955, .99975, s) * 1.6;
  gl_FragColor = vec4(c, 1.);
}`;

const groundFrag = /* glsl */ `
varying vec3 vW; varying vec3 vN;
${NOISE}
${ATMOS}
void main(){
  vec2 p = vW.xz;
  float big = fbm(p * .018);
  float mid = fbm(p * .16 + 4.);
  float fine = vnoise(p * 2.2);
  vec3 grass = mix(vec3(.11, .12, .05), vec3(.2, .19, .07), mid);
  vec3 dry = vec3(.36, .29, .13);
  vec3 c = mix(grass, dry, smoothstep(.45, .75, big) * .8);
  // Mown rows across the field, faint.
  c *= .9 + .1 * smoothstep(-.4, .4, sin(p.x * .55 + big * 3.));
  c *= .85 + .3 * fine * (1. - smoothstep(10., 40., length(vW - cameraPosition)));
  // A track worn toward the bando.
  float track = 1. - smoothstep(.6, 1.6, abs(p.x - sin(p.y * .05) * 2.));
  c = mix(c, vec3(.3, .25, .19), track * smoothstep(-2., -10., p.y) * (1. - smoothstep(-48., -54., p.y)) * .7);
  vec3 V = normalize(vW - cameraPosition);
  float back = pow(max(dot(normalize(vec3(V.x, 0., V.z)), normalize(vec3(uSun.x, 0., uSun.z))), 0.), 4.);
  vec3 light = vec3(.42, .36, .42) + vec3(1., .62, .3) * (.32 + .9 * back * (.4 + .6 * mid));
  c *= light;
  gl_FragColor = vec4(fogIt(c, vW, .0055), 1.);
}`;

const concreteFrag = /* glsl */ `
varying vec3 vW; varying vec3 vN;
${NOISE}
${ATMOS}
void main(){
  vec3 n = normalize(vN);
  vec2 q = abs(n.y) > .5 ? vW.xz : (abs(n.x) > .5 ? vW.zy : vW.xy);
  float stain = fbm(q * .7);
  float streak = vnoise(vec2(q.x * 3., q.y * .25));
  vec3 alb = vec3(.44, .42, .39) * (.7 + .45 * stain) * (.85 + .2 * streak);
  float sunL = max(dot(n, uSun), 0.);
  vec3 sky = mix(vec3(.16, .11, .09), vec3(.3, .28, .38), n.y * .5 + .5);
  vec3 c = alb * (sky + vec3(1.2, .7, .35) * sunL * 1.4);
  // Undersides of slabs catch bounce from the lit field.
  c += alb * vec3(.22, .14, .07) * max(-n.y, 0.);
  // Edges facing away from the sun pick up a warm rim from the sky behind.
  vec3 V = normalize(cameraPosition - vW);
  float rim = pow(1. - max(dot(n, V), 0.), 3.) * max(dot(-V, uSun), 0.);
  c += vec3(1., .55, .25) * rim * .35;
  gl_FragColor = vec4(fogIt(c, vW, .0055), 1.);
}`;

/* Silhouettes: trees and the far treeline, nearly black, lifted by haze. */
const treeFrag = /* glsl */ `
varying vec3 vW; varying vec3 vN;
${NOISE}
${ATMOS}
void main(){
  vec3 n = normalize(vN);
  vec3 c = vec3(.03, .04, .03) * (1. + .6 * max(n.y, 0.));
  vec3 V = normalize(cameraPosition - vW);
  float rim = pow(1. - max(dot(n, V), 0.), 2.) * max(dot(-V, uSun), 0.);
  c += vec3(.9, .45, .18) * rim * .25;
  gl_FragColor = vec4(fogIt(c, vW, .006), 1.);
}`;

const treelineFrag = /* glsl */ `
varying vec3 vW; varying vec3 vN;
uniform float uLayer;
${NOISE}
${ATMOS}
void main(){
  float ang = atan(vW.z, vW.x);
  float h = 6. + 22. * fbm(vec2(ang * (18. + uLayer * 9.), uLayer * 7.)) + 9. * vnoise(vec2(ang * 160., uLayer));
  if (vW.y > h) discard;
  vec3 c = vec3(.025, .03, .03);
  gl_FragColor = vec4(fogIt(c, vW, .0042 + uLayer * .0012), 1.);
}`;

const grassVert = /* glsl */ `
varying vec3 vW; varying float vH;
void main(){
  vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.);
  vW = wp.xyz;
  vH = position.y;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;
const grassFrag = /* glsl */ `
varying vec3 vW; varying float vH;
${NOISE}
${ATMOS}
void main(){
  vec3 V = normalize(vW - cameraPosition);
  float back = pow(max(dot(V, uSun), 0.), 3.);
  vec3 c = mix(vec3(.05, .06, .02), vec3(.16, .14, .05), vH);
  c += vec3(1., .6, .25) * back * vH * .9;
  gl_FragColor = vec4(fogIt(c, vW, .0055), 1.);
}`;

const postVert = /* glsl */ `
varying vec2 vUv;
void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }`;
const postFrag = /* glsl */ `
uniform sampler2D tScene; uniform vec2 uRes; uniform float uTime; uniform float uGrain; uniform float uK;
varying vec2 vUv;
float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
void main(){
  float aspect = uRes.x / uRes.y;
  vec2 d = vUv - .5;
  d.x *= aspect;
  float R2 = .25 * (aspect * aspect + 1.);
  float r2 = dot(d, d);
  // Barrel: the centre magnified, corners pulled in; the corners still map to corners.
  float s = (1. + uK * r2) / (1. + uK * R2);
  vec2 dd = d * s;
  dd.x /= aspect;
  vec2 ca = dd * .006 * r2 / R2;
  vec3 c;
  c.r = texture2D(tScene, .5 + dd + ca).r;
  c.g = texture2D(tScene, .5 + dd).g;
  c.b = texture2D(tScene, .5 + dd - ca).b;
  // Lens falloff and a touch of contrast, the way small FPV sensors render dusk.
  float vig = 1. - .55 * pow(r2 / R2, 1.4);
  c *= vig;
  c = clamp(c, 0., 1.);
  c = mix(c, c * c * (3. - 2. * c), .25);
  c += (h(vUv * uRes + uTime) - .5) * uGrain;
  gl_FragColor = vec4(c, 1.);
}`;

/* ------------------------------------------------------------------ scene */

function boxes(list: Array<[number, number, number, number, number, number]>, mat: THREE.Material) {
  // [x0, y0, z0, x1, y1, z1] per box.
  const geo = new THREE.BoxGeometry(1, 1, 1);
  const mesh = new THREE.InstancedMesh(geo, mat, list.length);
  const m = new THREE.Matrix4();
  list.forEach(([x0, y0, z0, x1, y1, z1], i) => {
    m.makeScale(Math.abs(x1 - x0), Math.abs(y1 - y0), Math.abs(z1 - z0));
    m.setPosition((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
    mesh.setMatrixAt(i, m);
  });
  mesh.frustumCulled = false;
  return mesh;
}

type Box = [number, number, number, number, number, number];

/** The bando: a three-storey concrete skeleton, columns, beams and slabs, a
 *  stair core, part of the roof gone, some brick infill. */
function buildBando(): Box[] {
  const b: Box[] = [];
  const xs = [-12, -4, 4, 12];
  const zs = [-54, -61, -68];
  const levels = [3.5, 7, 10.5];
  const c = 0.24;
  for (const x of xs) for (const z of zs) b.push([x - c, 0, z - c, x + c, 10.5, z + c]);
  for (const y of levels) {
    const roof = y > 10;
    // Slab; the roof only over the left half, the rest fell in.
    b.push([-12.6, y - 0.15, -68.6, roof ? 0.5 : 12.6, y + 0.15, -53.4]);
    // Beams under the slab along the column lines.
    for (const z of zs) b.push([-12.4, y - 0.62, z - 0.2, roof ? 0.5 : 12.4, y - 0.15, z + 0.2]);
    for (const x of xs) if (!roof || x < 1) b.push([x - 0.2, y - 0.62, -68.4, x + 0.2, y - 0.15, -53.6]);
  }
  // Ground slab, a step up from the field.
  b.push([-13, 0, -69, 13, 0.25, -53]);
  // Stair core on the right.
  b.push([12.4, 0, -68.6, 16.4, 13, -63]);
  // Brick infill on the far left bay, with a window gap.
  b.push([-12.15, 0.25, -68, -11.9, 3.0, -54.6]);
  b.push([-12.15, 3.65, -68, -11.9, 4.4, -54.6]);
  b.push([-12.15, 6.1, -68, -11.9, 6.85, -54.6]);
  b.push([-12.15, 4.4, -68, -11.9, 6.1, -64]);
  b.push([-12.15, 4.4, -58, -11.9, 6.1, -54.6]);
  // Second ruin: two storeys, off to the right.
  for (const x of [30, 37, 44]) for (const z of [-92, -99]) b.push([x - 0.22, 0, z - 0.22, x + 0.22, 7, z + 0.22]);
  b.push([29.4, 3.35, -99.6, 44.6, 3.65, -91.4]);
  b.push([29.4, 6.75, -99.6, 38, 7.05, -91.4]);
  // Concrete blocks and a container near the bando.
  b.push([-7, 0, -44, -5.6, 0.7, -42.6]);
  b.push([-5.2, 0, -45, -3.8, 0.7, -43.6]);
  b.push([-6.3, 0.7, -44.6, -4.9, 1.4, -43.2]);
  b.push([16, 0, -40, 18.4, 2.6, -46.1]);
  return b;
}

export type Fly = {
  renderStill(): void;
  play(onTick: (t: Telemetry) => void, onEnd: () => void): void;
  dispose(): void;
};

export function createFly(host: HTMLElement): Fly {
  const renderer = new THREE.WebGLRenderer({antialias: false, alpha: false, powerPreference: 'high-performance'});
  const pr = Math.min(devicePixelRatio, 1.5);
  renderer.setPixelRatio(1);
  renderer.domElement.style.cssText = 'display:block;width:100%;height:100%';
  host.append(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(74, 1, 0.03, 1200);
  const sun = new THREE.Vector3(0.28, 0.035, -1).normalize();
  const uSun = {value: sun};
  const geos: THREE.BufferGeometry[] = [];
  const mats: THREE.Material[] = [];
  const mat = (fragmentShader: string, extra: Record<string, THREE.IUniform> = {}, vertexShader = vsWorld) => {
    const m = new THREE.ShaderMaterial({vertexShader, fragmentShader, uniforms: {uSun, ...extra}});
    mats.push(m);
    return m;
  };

  const skyGeo = new THREE.SphereGeometry(1000, 48, 24);
  const sky = new THREE.Mesh(skyGeo, mat(skyFrag));
  (sky.material as THREE.ShaderMaterial).side = THREE.BackSide;
  (sky.material as THREE.ShaderMaterial).depthWrite = false;
  sky.renderOrder = -10;
  scene.add(sky);

  const groundGeo = new THREE.PlaneGeometry(2400, 2400, 1, 1);
  const ground = new THREE.Mesh(groundGeo, mat(groundFrag));
  ground.rotation.x = -Math.PI / 2;
  scene.add(ground);

  for (const [i, r] of [380, 560].entries()) {
    const g = new THREE.CylinderGeometry(r, r, 60, 256, 1, true);
    g.translate(0, 30, 0);
    const m = mat(treelineFrag, {uLayer: {value: i}});
    m.side = THREE.BackSide;
    const line = new THREE.Mesh(g, m);
    scene.add(line);
    geos.push(g);
  }

  const concrete = mat(concreteFrag);
  const bando = boxes(buildBando(), concrete);
  scene.add(bando);

  // Trees: clumps of low-poly spheres on trunks, scattered off the flight line.
  const treeMat = mat(treeFrag);
  const crown = new THREE.IcosahedronGeometry(1, 1);
  const rnd = (() => {
    let s = 7;
    return () => ((s = (s * 16807) % 2147483647) / 2147483647);
  })();
  const spots: Array<[number, number, number]> = [];
  for (let i = 0; i < 46; i++) {
    const a = rnd() * Math.PI * 2;
    const d = 70 + rnd() * 190;
    const x = Math.cos(a) * d;
    const z = Math.sin(a) * d - 60;
    // Keep the flight corridor and the view of the bando clear.
    if (Math.abs(x - z * -0.2) < 30 && z < 20 && z > -170) continue;
    spots.push([x, z, 6 + rnd() * 9]);
  }
  const crowns = new THREE.InstancedMesh(crown, treeMat, spots.length * 3);
  const mm = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  let ci = 0;
  for (const [x, z, h] of spots) {
    for (let k = 0; k < 3; k++) {
      const r = h * (0.32 + rnd() * 0.18);
      mm.compose(
        new THREE.Vector3(x + (rnd() - 0.5) * h * 0.5, h * (0.55 + k * 0.17), z + (rnd() - 0.5) * h * 0.5),
        q,
        new THREE.Vector3(r, r * (1.1 + rnd() * 0.4), r),
      );
      crowns.setMatrixAt(ci++, mm);
    }
  }
  crowns.frustumCulled = false;
  scene.add(crowns);

  // Grass around the take-off spot: a few thousand blades, silhouettes in the
  // lower frame of the still and a blur under the punch-out.
  const blade = new THREE.BufferGeometry();
  blade.setAttribute('position', new THREE.Float32BufferAttribute([-0.006, 0, 0, 0.006, 0, 0, 0, 1, 0], 3));
  const grass = new THREE.InstancedMesh(blade, mat(grassFrag, {}, grassVert), 5200);
  (grass.material as THREE.ShaderMaterial).side = THREE.DoubleSide;
  for (let i = 0; i < 5200; i++) {
    const a = rnd() * Math.PI * 2;
    const d = 0.35 + Math.pow(rnd(), 0.6) * 9;
    const h = 0.05 + rnd() * 0.11;
    const lean = new THREE.Quaternion().setFromEuler(new THREE.Euler((rnd() - 0.5) * 0.7, rnd() * Math.PI, (rnd() - 0.5) * 0.7));
    mm.compose(new THREE.Vector3(Math.cos(a) * d, 0, Math.sin(a) * d), lean, new THREE.Vector3(1 + rnd(), h, 1));
    grass.setMatrixAt(i, mm);
  }
  grass.frustumCulled = false;
  scene.add(grass);
  geos.push(skyGeo, groundGeo, crown, blade, bando.geometry);

  // Post: render small, then the lens.
  const rt = new THREE.WebGLRenderTarget(2, 2, {type: THREE.HalfFloatType, depthBuffer: true});
  rt.texture.minFilter = THREE.LinearFilter;
  rt.texture.magFilter = THREE.LinearFilter;
  const postU = {tScene: {value: rt.texture}, uRes: {value: new THREE.Vector2(1, 1)}, uTime: {value: 0}, uGrain: {value: 0.02}, uK: {value: 0.32}};
  const post = new THREE.ShaderMaterial({vertexShader: postVert, fragmentShader: postFrag, uniforms: postU, depthTest: false, depthWrite: false});
  const quadGeo = new THREE.PlaneGeometry(2, 2);
  const quad = new THREE.Mesh(quadGeo, post);
  const postScene = new THREE.Scene();
  postScene.add(quad);
  const postCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  geos.push(quadGeo);
  mats.push(post);

  const samples = solveFlight();
  const sampleAt = (t: number) => {
    const f = THREE.MathUtils.clamp(t * HZ, 0, samples.length - 1);
    const i = Math.floor(f);
    const j = Math.min(samples.length - 1, i + 1);
    return {a: samples[i], b: samples[j], k: f - i};
  };
  const shakeQ = new THREE.Quaternion();
  const shakeE = new THREE.Euler();
  let shake = 0;
  const place = (t: number) => {
    const {a, b, k} = sampleAt(t);
    camera.position.lerpVectors(a.pos, b.pos, k);
    camera.quaternion.slerpQuaternions(a.quat, b.quat, k);
    if (shake > 0) {
      // Motor hum: a small, fast, decorrelated tremor, only with props spinning.
      shakeE.set(
        Math.sin(t * 91) * Math.sin(t * 37) * shake,
        Math.sin(t * 73 + 1) * Math.sin(t * 29) * shake * 0.6,
        Math.sin(t * 83 + 2) * shake * 0.5,
      );
      camera.quaternion.multiply(shakeQ.setFromEuler(shakeE));
    }
    return {s: a, k, b};
  };

  let W = 1;
  let H = 1;
  const resize = () => {
    W = Math.max(1, host.clientWidth);
    H = Math.max(1, host.clientHeight);
    renderer.setSize(Math.round(W * pr), Math.round(H * pr), false);
    rt.setSize(Math.round(W * pr * 0.8), Math.round(H * pr * 0.8));
    postU.uRes.value.set(W * pr, H * pr);
    camera.aspect = W / H;
    // Wide on a landscape screen; a phone held upright keeps the horizontal view.
    camera.fov = W / H < 1 ? 92 : 74;
    camera.updateProjectionMatrix();
  };
  const draw = () => {
    renderer.setRenderTarget(rt);
    renderer.render(scene, camera);
    renderer.setRenderTarget(null);
    renderer.render(postScene, postCam);
  };

  let playing = false;
  let raf = 0;
  const renderStill = () => {
    resize();
    if (playing) return;
    shake = 0;
    place(0);
    postU.uGrain.value = 0.018;
    draw();
  };
  const ro = new ResizeObserver(() => renderStill());
  if (import.meta.env.DEV) {
    // Dev only: freeze the flight at a time, for screenshots (?forcegl and __fpvAt(4.8)).
    (window as unknown as {__fpvAt?: (t: number) => void}).__fpvAt = (t: number) => {
      shake = 0;
      place(t);
      draw();
    };
  }
  ro.observe(host);

  return {
    renderStill,
    play(onTick, onEnd) {
      if (playing) return;
      playing = true;
      const t0 = performance.now();
      const loop = () => {
        const t = (performance.now() - t0) / 1000;
        if (t >= FLIGHT_SECONDS) {
          playing = false;
          onEnd();
          return;
        }
        // Spool up after the arm beep, ease off the hum once flying fast.
        shake = t < 0.3 ? 0 : t < ARM_SECONDS ? 0.0016 : 0.0011;
        const {s, b, k} = place(t);
        postU.uTime.value = t;
        draw();
        const speed = THREE.MathUtils.lerp(s.speed, b.speed, k);
        onTick({
          t,
          speedKmh: speed * 3.6,
          altM: Math.max(0, camera.position.y - 0.16),
          throttle: THREE.MathUtils.lerp(s.thr, b.thr, k),
          roll: THREE.MathUtils.lerp(s.roll, b.roll, k),
          pitch: THREE.MathUtils.lerp(s.pitch, b.pitch, k),
          homeM: Math.hypot(camera.position.x, camera.position.z),
          progress: t / FLIGHT_SECONDS,
        });
        raf = requestAnimationFrame(loop);
      };
      raf = requestAnimationFrame(loop);
    },
    dispose() {
      playing = false;
      cancelAnimationFrame(raf);
      ro.disconnect();
      for (const g of geos) g.dispose();
      for (const m of mats) m.dispose();
      rt.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      renderer.domElement.remove();
    },
  };
}
