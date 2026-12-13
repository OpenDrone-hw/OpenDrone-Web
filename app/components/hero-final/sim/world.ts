import * as THREE from 'three';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';
import type {Box} from './physics';

/*
 * The flying field: the FPV lab card's sunset bando made flyable. A shader
 * sky, a field, a treeline ring, a three-storey concrete skeleton with a shaft
 * through two floors, a second ruin, poplars and a gate course.
 *
 * Draw calls: sky, ground, treeline, concrete, gates, crowns, trunks. Every box
 * that renders is also a collision box. No textures, no lights in the world
 * shaders: the light is baked into them as gradients.
 */

/* ------------------------------------------------------------- shaders */

const NOISE = /* glsl */ `
float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vnoise(vec2 p){ vec2 i = floor(p); vec2 f = fract(p); vec2 u = f * f * (3. - 2. * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y); }
float fbm(vec2 p){ float s = 0., a = .5; for (int i = 0; i < 4; i++){ s += a * vnoise(p); p = p * 2.03 + 17.1; a *= .5; } return s; }
`;

/* One light for every material: a low sun ahead, dusk sky, warm haze toward the sun. */
const ATMOS = /* glsl */ `
uniform vec3 uSun;
vec3 skyCol(vec3 d){
  float h = d.y;
  float s = max(dot(d, uSun), 0.);
  vec3 c = mix(vec3(1.0, .52, .2), vec3(.62, .34, .3), smoothstep(0., .07, h));
  c = mix(c, vec3(.2, .17, .3), smoothstep(.05, .25, h));
  c = mix(c, vec3(.035, .05, .12), smoothstep(.2, .75, h));
  float az = max(dot(normalize(vec3(d.x, 0., d.z) + 1e-5), normalize(vec3(uSun.x, 0., uSun.z))), 0.);
  c *= .55 + .45 * pow(az, 2.);
  c += vec3(1., .55, .22) * pow(s, 4.) * .6;
  c += vec3(1., .78, .5) * pow(s, 40.) * 1.1;
  return c;
}
vec3 hazeCol(vec3 d){
  float s = max(dot(normalize(vec3(d.x, 0., d.z) + 1e-5), normalize(vec3(uSun.x, 0., uSun.z))), 0.);
  return mix(vec3(.2, .16, .22), vec3(.95, .5, .22), pow(s, 3.));
}
vec3 fogIt(vec3 c, vec3 wp, float density){
  vec3 d = wp - cameraPosition;
  float dist = length(d);
  return mix(c, hazeCol(d / dist), 1. - exp(-dist * density));
}
`;

const vsWorld = /* glsl */ `
varying vec3 vW; varying vec3 vN;
#ifdef USE_INSTANCING_COLOR
varying vec3 vC;
#endif
void main(){
  mat4 m = modelMatrix;
  #ifdef USE_INSTANCING
  m = modelMatrix * instanceMatrix;
  #endif
  #ifdef USE_INSTANCING_COLOR
  vC = instanceColor;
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
  if (d.y > 0.) {
    vec2 uv = d.xz / (d.y + .08) * 1.6;
    float cl = smoothstep(.5, .78, fbm(uv * vec2(1., 3.2) + 3.));
    float band = smoothstep(.02, .08, d.y) * (1. - smoothstep(.16, .34, d.y));
    float s = max(dot(d, uSun), 0.);
    c = mix(c, mix(vec3(.45, .22, .2), vec3(1., .62, .3), pow(s, 3.)), cl * band * .75);
  }
  c += vec3(1., .85, .62) * smoothstep(.99955, .99975, dot(d, uSun)) * 1.6;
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
  vec3 c = mix(mix(vec3(.11, .12, .05), vec3(.2, .19, .07), mid), vec3(.36, .29, .13), smoothstep(.45, .75, big) * .8);
  c *= .9 + .1 * smoothstep(-.4, .4, sin(p.x * .55 + big * 3.));
  float dc = length(vW - cameraPosition);
  // Close to the lens: mottled grass, faded out before it can alias.
  float near = 1. - smoothstep(1.5, 22., dc);
  float tuft = vnoise(p * 9.) * .6 + vnoise(p * 31.) * .4;
  c *= mix(1., .62 + .7 * tuft, near);
  // A worn track to the bando, and the take-off patch.
  float track = 1. - smoothstep(.6, 1.6, abs(p.x - sin(p.y * .05) * 2.));
  c = mix(c, vec3(.3, .25, .19), track * smoothstep(2., -6., p.y) * (1. - smoothstep(-48., -54., p.y)) * .7);
  c = mix(c, vec3(.34, .3, .25), (1. - smoothstep(.9, 1.3, length(p))) * .6);
  vec3 V = normalize(vW - cameraPosition);
  float back = pow(max(dot(normalize(vec3(V.x, 0., V.z) + 1e-5), normalize(vec3(uSun.x, 0., uSun.z))), 0.), 4.);
  c *= vec3(.42, .36, .42) + vec3(1., .62, .3) * (.28 + .8 * back * (.5 + .5 * mid));
  gl_FragColor = vec4(fogIt(c, vW, .0068), 1.);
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
  // Darker toward the ground: dirt and moss splash.
  alb *= .75 + .25 * smoothstep(0., 1.2, vW.y);
  float sunL = max(dot(n, uSun), 0.);
  vec3 sky = mix(vec3(.16, .11, .09), vec3(.3, .28, .38), n.y * .5 + .5);
  vec3 c = alb * (sky + vec3(1.2, .7, .35) * sunL * 1.4);
  c += alb * vec3(.22, .14, .07) * max(-n.y, 0.);
  vec3 V = normalize(cameraPosition - vW);
  float rim = pow(1. - max(dot(n, V), 0.), 3.) * max(dot(-V, uSun), 0.);
  c += vec3(1., .55, .25) * rim * .35;
  gl_FragColor = vec4(fogIt(c, vW, .0062), 1.);
}`;

/* Gates: padded pipe frames, coloured per instance; the next gate glows. */
const gateFrag = /* glsl */ `
varying vec3 vW; varying vec3 vN; varying vec3 vC;
${ATMOS}
void main(){
  vec3 n = normalize(vN);
  float sunL = max(dot(n, uSun), 0.);
  vec3 sky = mix(vec3(.2, .15, .14), vec3(.38, .36, .46), n.y * .5 + .5);
  // vC > 1 is emissive: the next gate.
  vec3 base = min(vC, vec3(1.));
  vec3 c = base * (sky + vec3(1.2, .7, .35) * sunL * 1.2) + max(vC - 1., 0.);
  gl_FragColor = vec4(fogIt(c, vW, .005), 1.);
}`;

const treeFrag = /* glsl */ `
varying vec3 vW; varying vec3 vN;
${NOISE}
${ATMOS}
void main(){
  vec3 n = normalize(vN);
  vec3 V = normalize(cameraPosition - vW);
  float facing = max(dot(n, V), 0.);
  // Faceted clumps: each facet a slightly different green, leaf noise on top.
  float leaf = vnoise(vW.xy * 3.1 + vW.z * 1.7) * .5 + vnoise(vW.zy * 7.3) * .5;
  vec3 c = vec3(.028, .036, .02) * (.55 + .9 * leaf);
  c += vec3(.06, .06, .035) * max(n.y, 0.) + vec3(.08, .05, .02) * max(dot(n, uSun), 0.);
  // A darker rim toward the silhouette, then the low sun catching the very edge.
  c *= .45 + .55 * smoothstep(0., .6, facing);
  float rim = pow(1. - facing, 4.) * max(dot(-V, uSun), 0.);
  c += vec3(.9, .45, .18) * rim * .2;
  gl_FragColor = vec4(fogIt(c, vW, .0065), 1.);
}`;

const treelineFrag = /* glsl */ `
varying vec3 vW; varying vec3 vN;
${NOISE}
${ATMOS}
void main(){
  float r = length(vW.xz);
  float layer = r < 360. ? 0. : (r < 520. ? 1. : 2.);
  vec2 dir = vW.xz / r;
  float h = 4. + 16. * fbm(dir * (5. + layer * 3.) + layer * 7.);
  if (vW.y > h) discard;
  gl_FragColor = vec4(fogIt(vec3(.02, .022, .025), vW, .0036 + layer * .0011), 1.);
}`;

export const postVert = /* glsl */ `
varying vec2 vUv;
void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }`;

/* The FPV lens: mild barrel, a little chroma at the edges, sun glare, vignette, grain. */
export const postFrag = /* glsl */ `
uniform sampler2D tScene; uniform vec2 uRes; uniform float uTime; uniform float uGrain; uniform float uK;
uniform vec2 uSunUv; uniform float uSunVis; uniform float uFade;
varying vec2 vUv;
float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
void main(){
  float aspect = uRes.x / uRes.y;
  vec2 d = vUv - .5;
  d.x *= aspect;
  float R2 = .25 * (aspect * aspect + 1.);
  float r2 = dot(d, d);
  float s = (1. + uK * r2) / (1. + uK * R2);
  vec2 dd = d * s;
  dd.x /= aspect;
  vec2 ca = dd * .005 * r2 / R2;
  vec3 c;
  c.r = texture2D(tScene, .5 + dd + ca).r;
  c.g = texture2D(tScene, .5 + dd).g;
  c.b = texture2D(tScene, .5 + dd - ca).b;
  vec2 sd = (vUv - uSunUv) * vec2(aspect, 1.);
  float sr = length(sd);
  c += vec3(1., .62, .3) * uSunVis * (.28 * exp(-sr * 5.) + .45 * exp(-sr * 22.));
  float vig = 1. - .5 * pow(r2 / R2, 1.4);
  c = clamp(c * vig, 0., 1.);
  c = mix(c, c * c * (3. - 2. * c), .2);
  c += (h(vUv * uRes + uTime) - .5) * uGrain;
  gl_FragColor = vec4(c * uFade, 1.);
}`;

/* ---------------------------------------------------------------- layout */

export type Gate = {
  /** Centre of the opening. */
  c: [number, number, number];
  /** The axis it is flown along, and which way ('y' lies flat: a dive gate). */
  axis: 'x' | 'y' | 'z';
  dir: 1 | -1;
  /** Hangs in an opening instead of standing on posts. */
  hung?: boolean;
};

/** Inner opening (a MultiGP-size 1.5 m gate, a little roomier) and pipe thickness.
 *  A ground gate (centre 1.0) has its bottom pipe on the ground. */
export const GATE_OPEN = 1.7;
const PIPE = 0.14;

/* The lap: the field gate, through the ground floor and out the back, back
 * in through the floor-2 window, over the open right half and down the shaft,
 * out the back door, the second ruin, the high gate, home. */
export const GATES: Gate[] = [
  {c: [0, 1.0, -14], axis: 'z', dir: -1},
  {c: [0, 1.25, -57.5], axis: 'z', dir: -1},
  {c: [0, 8.45, -68.6], axis: 'z', dir: 1, hung: true},
  {c: [8, 5.25, -64.5], axis: 'y', dir: -1, hung: true},
  {c: [7.6, 1.25, -68.6], axis: 'z', dir: -1},
  {c: [33.5, 1.0, -95.5], axis: 'x', dir: 1},
  {c: [52, 7, -58], axis: 'z', dir: 1},
  {c: [18, 1.0, 10], axis: 'x', dir: -1},
];

/** Where the quad sits before arming, and its heading (0 = facing -z). */
export const START = {x: 0, z: 0, yaw: 0};

function bando(): Box[] {
  const b: Box[] = [];
  const xs = [-12, -4, 4, 12];
  const zs = [-54, -61, -68];
  const c = 0.24;
  for (const x of xs) for (const z of zs) b.push([x - c, 0, z - c, x + c, 10.5, z + c]);
  // Slabs. Floors 1 and 2 have a shaft cut through at x 5..11, z -67..-62; the
  // roof covers only the left half, the rest fell in.
  const slab = (y: number, x1: number, hole: boolean) => {
    const y0 = y - 0.15;
    const y1 = y + 0.15;
    if (!hole) {
      b.push([-12.6, y0, -68.6, x1, y1, -53.4]);
      return;
    }
    b.push([-12.6, y0, -68.6, 5, y1, -53.4]);
    b.push([11, y0, -68.6, 12.6, y1, -53.4]);
    b.push([5, y0, -62, 11, y1, -53.4]);
    b.push([5, y0, -68.6, 11, y1, -67]);
  };
  slab(3.5, 12.6, true);
  slab(7, 12.6, true);
  slab(10.5, 0.5, false);
  for (const y of [3.5, 7, 10.5]) {
    const roof = y > 10;
    for (const z of zs) b.push([-12.4, y - 0.62, z - 0.2, roof ? 0.5 : 12.4, y - 0.15, z + 0.2]);
    for (const x of xs) if (!roof || x < 1) b.push([x - 0.2, y - 0.62, -68.4, x + 0.2, y - 0.15, -53.6]);
  }
  b.push([-13, 0, -69, 13, 0.25, -53]);
  // Stair core on the right.
  b.push([12.4, 0, -68.6, 16.4, 13, -63]);
  // Brick infill, far left bay, with a window to fly through on floor 1.
  b.push([-12.15, 0.25, -68, -11.9, 3.0, -54.6]);
  b.push([-12.15, 3.65, -68, -11.9, 4.4, -54.6]);
  b.push([-12.15, 6.1, -68, -11.9, 6.85, -54.6]);
  b.push([-12.15, 4.4, -68, -11.9, 6.1, -64]);
  b.push([-12.15, 4.4, -58, -11.9, 6.1, -54.6]);
  // Back wall, ground floor: the left bay solid with a window, the right bay a
  // door, the middle bay open (the course leaves that way).
  b.push([-11.8, 0.25, -68.75, -4.2, 1.1, -68.45]);
  b.push([-11.8, 2.3, -68.75, -4.2, 2.88, -68.45]);
  b.push([-11.8, 1.1, -68.75, -9.2, 2.3, -68.45]);
  b.push([-6.8, 1.1, -68.75, -4.2, 2.3, -68.45]);
  b.push([4.2, 0.25, -68.75, 6.6, 2.88, -68.45]);
  b.push([8.6, 0.25, -68.75, 11.8, 2.88, -68.45]);
  b.push([6.6, 2.3, -68.75, 8.6, 2.88, -68.45]);
  // Floor 2 back wall, middle bay, with the window the lap comes back in by.
  b.push([-3.8, 7.15, -68.75, -1.15, 9.88, -68.45]);
  b.push([1.15, 7.15, -68.75, 3.8, 9.88, -68.45]);
  b.push([-1.15, 7.15, -68.75, 1.15, 7.42, -68.45]);
  b.push([-1.15, 9.48, -68.75, 1.15, 9.88, -68.45]);
  // A fallen slab across the left bay, front: a low gap to dive under.
  b.push([-11.7, 1.35, -56.2, -4.3, 1.6, -54.6]);
  // A beam hanging low on floor 1, middle bay: over it or under it.
  b.push([-3.8, 4.9, -61.3, 3.8, 5.25, -60.7]);
  // Second ruin, two storeys.
  for (const x of [30, 37, 44]) for (const z of [-92, -99]) b.push([x - 0.22, 0, z - 0.22, x + 0.22, 7, z + 0.22]);
  b.push([29.4, 3.35, -99.6, 44.6, 3.65, -91.4]);
  b.push([29.4, 6.75, -99.6, 38, 7.05, -91.4]);
  // Blocks and a container.
  b.push([-7, 0, -44, -5.6, 0.7, -42.6]);
  b.push([-5.2, 0, -45, -3.8, 0.7, -43.6]);
  b.push([-6.3, 0.7, -44.6, -4.9, 1.4, -43.2]);
  b.push([16, 0, -46.1, 18.4, 2.6, -40]);
  return b;
}

function gateBoxes(g: Gate): Box[] {
  const h = GATE_OPEN / 2;
  const t = PIPE;
  const [cx, cy, cz] = g.c;
  // In gate space: u across, v up; the depth is the flight axis.
  const out: Box[] = [];
  if (g.axis === 'y') {
    // Flat: four bars round the opening, in the x-z plane.
    const y0 = cy - t / 2;
    const y1 = cy + t / 2;
    out.push([cx - h - t, y0, cz - h - t, cx - h, y1, cz + h + t]);
    out.push([cx + h, y0, cz - h - t, cx + h + t, y1, cz + h + t]);
    out.push([cx - h, y0, cz - h - t, cx + h, y1, cz - h]);
    out.push([cx - h, y0, cz + h, cx + h, y1, cz + h + t]);
    return out;
  }
  const add = (u0: number, v0: number, u1: number, v1: number) => {
    if (g.axis === 'z') out.push([cx + u0, v0, cz - t / 2, cx + u1, v1, cz + t / 2]);
    else out.push([cx - t / 2, v0, cz + u0, cx + t / 2, v1, cz + u1]);
  };
  const foot = g.hung ? cy - h - t : 0;
  add(-h - t, foot, -h, cy + h + t); // left post, from the ground unless hung
  add(h, foot, h + t, cy + h + t); // right post
  add(-h, cy + h, h, cy + h + t); // top
  add(-h, cy - h - t, h, cy - h); // bottom
  return out;
}

/** Poplars: [x, z, height]. */
const TREES: Array<[number, number, number]> = [
  [-34, -88, 17], [-26, -96, 14], [-40, -110, 19], [26, -64, 15], [33, -70, 18],
  [62, -120, 16], [-62, -70, 13], [-70, -140, 18], [76, -40, 14], [12, -170, 20],
  [-18, -180, 17], [44, -160, 15], [-24, -20, 13], [-30, 6, 16], [36, 24, 15],
  [-14, 34, 14], [60, 10, 17], [-48, -36, 15],
];

function canopy() {
  const g = new THREE.IcosahedronGeometry(1, 2);
  const pos = g.attributes.position;
  const v = new THREE.Vector3();
  // Same displacement for vertices that coincide, so the surface stays closed.
  const key = (x: number, y: number, z: number) => `${x.toFixed(3)},${y.toFixed(3)},${z.toFixed(3)}`;
  const amount = new Map<string, number>();
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const k = key(v.x, v.y, v.z);
    let a = amount.get(k);
    if (a === undefined) {
      a = 0.84 + rnd() * 0.3;
      amount.set(k, a);
    }
    v.multiplyScalar(a);
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  g.computeVertexNormals();
  return g;
}

export type World = {
  group: THREE.Group;
  sky: THREE.Mesh;
  /** Everything solid. Gates first (GATE_BOXES each), then the rest. */
  boxes: Box[];
  sun: THREE.Vector3;
  /** The sky as an environment for the model's PBR materials (baked on first call). */
  bakeEnv(): THREE.Texture;
  prepareEnv(): void;
  /** Colours the next gate gold. -1 for none. */
  setNext(i: number): void;
  dispose(): void;
};

export function buildWorld(renderer: THREE.WebGLRenderer): World {
  const group = new THREE.Group();
  const sun = new THREE.Vector3(0.22, 0.04, -1).normalize();
  const uSun = {value: sun};
  const geos: THREE.BufferGeometry[] = [];
  const mats: THREE.Material[] = [];
  const mat = (fragmentShader: string) => {
    const m = new THREE.ShaderMaterial({vertexShader: vsWorld, fragmentShader, uniforms: {uSun}});
    mats.push(m);
    return m;
  };

  const skyGeo = new THREE.SphereGeometry(900, 32, 16);
  const skyMat = mat(skyFrag);
  skyMat.side = THREE.BackSide;
  skyMat.depthWrite = false;
  const sky = new THREE.Mesh(skyGeo, skyMat);
  sky.renderOrder = -10;
  sky.frustumCulled = false;
  group.add(sky);

  // The environment is baked on demand (bakeEnv), in its own task: PMREM
  // compiles its blur shaders and renders a cube, the one heavy step here.
  let envRT: THREE.WebGLRenderTarget | null = null;
  let pmrem: THREE.PMREMGenerator | null = null;
  /** Step 1 of the bake, in a task of its own: the generator compiles its shaders. */
  const prepareEnv = () => {
    if (!envRT && !pmrem) pmrem = new THREE.PMREMGenerator(renderer);
  };
  const bakeEnv = () => {
    if (envRT) return envRT.texture;
    prepareEnv();
    const envScene = new THREE.Scene();
    envScene.add(new THREE.Mesh(skyGeo, skyMat), new THREE.Mesh(groundGeo, ground.material));
    // No extra blur: the sky is smooth already, and the blur pass costs a task.
    // far past the sky sphere (radius 900), or the capture is empty.
    envRT = pmrem!.fromScene(envScene, 0, 0.1, 2000, {position: new THREE.Vector3(0, 0.6, 0)});
    pmrem!.dispose();
    pmrem = null;
    return envRT.texture;
  };

  const groundGeo = new THREE.PlaneGeometry(2400, 2400, 1, 1);
  groundGeo.rotateX(-Math.PI / 2);
  const ground = new THREE.Mesh(groundGeo, mat(groundFrag));
  group.add(ground);

  const rings = [300, 430, 620].map((r) => {
    const g = new THREE.CylinderGeometry(r, r, 60, 160, 1, true);
    g.translate(0, 30, 0);
    return g;
  });
  const ringGeo = mergeGeometries(rings)!;
  for (const g of rings) g.dispose();
  const ringMat = mat(treelineFrag);
  ringMat.side = THREE.BackSide;
  const ring = new THREE.Mesh(ringGeo, ringMat);
  ring.frustumCulled = false;
  group.add(ring);

  const unit = new THREE.BoxGeometry(1, 1, 1);
  const m4 = new THREE.Matrix4();
  const instanced = (list: Box[], material: THREE.Material) => {
    const mesh = new THREE.InstancedMesh(unit, material, list.length);
    list.forEach(([x0, y0, z0, x1, y1, z1], i) => {
      m4.makeScale(x1 - x0, y1 - y0, z1 - z0);
      m4.setPosition((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
      mesh.setMatrixAt(i, m4);
    });
    mesh.computeBoundingSphere();
    return mesh;
  };

  const concreteBoxes = bando();
  group.add(instanced(concreteBoxes, mat(concreteFrag)));

  const gateList = GATES.flatMap(gateBoxes);
  const gates = instanced(gateList, mat(gateFrag));
  const idle = new THREE.Color(0.72, 0.2, 0.1);
  const lit = new THREE.Color(2.2, 1.45, 0.25);
  const setNext = (n: number) => {
    for (let i = 0; i < gateList.length; i++) gates.setColorAt(i, Math.floor(i / 4) === n ? lit : idle);
    if (gates.instanceColor) gates.instanceColor.needsUpdate = true;
  };
  setNext(0);
  group.add(gates);

  // Poplars: crown and trunk, one instanced mesh each. Collision: a box inside
  // the crown, and the trunk.
  const treeMat = mat(treeFrag);
  // Canopy: an icosphere with its vertices pushed in and out, flat shaded, so
  // up close it reads as clumps of leaves rather than a smooth blob.
  const crownGeo = canopy();
  const trunkGeo = new THREE.CylinderGeometry(0.12, 0.2, 1, 6);
  trunkGeo.translate(0, 0.5, 0);
  const crowns = new THREE.InstancedMesh(crownGeo, treeMat, TREES.length);
  const trunks = new THREE.InstancedMesh(trunkGeo, treeMat, TREES.length);
  const treeBoxes: Box[] = [];
  const q = new THREE.Quaternion();
  const p = new THREE.Vector3();
  const s = new THREE.Vector3();
  let seed = 11;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  TREES.forEach(([x, z, h], i) => {
    const r = h * (0.16 + rnd() * 0.06);
    const y0 = h * 0.18;
    q.setFromAxisAngle(p.set(0, 1, 0), rnd() * Math.PI * 2);
    m4.compose(p.set(x, y0 + (h - y0) / 2, z), q, s.set(r, (h - y0) / 2, r));
    crowns.setMatrixAt(i, m4);
    q.identity();
    m4.compose(p.set(x, 0, z), q, s.set(1, y0 + 1, 1));
    trunks.setMatrixAt(i, m4);
    const k = r * 0.72;
    treeBoxes.push([x - k, y0 + (h - y0) * 0.12, z - k, x + k, h - (h - y0) * 0.1, z + k]);
    treeBoxes.push([x - 0.2, 0, z - 0.2, x + 0.2, y0 + 1, z + 0.2]);
  });
  crowns.computeBoundingSphere();
  trunks.computeBoundingSphere();
  group.add(crowns, trunks);

  geos.push(skyGeo, groundGeo, ringGeo, unit, crownGeo, trunkGeo);

  return {
    group,
    sky,
    boxes: [...gateList, ...concreteBoxes, ...treeBoxes],
    sun,
    bakeEnv,
    prepareEnv,
    setNext,
    dispose() {
      for (const g of geos) g.dispose();
      for (const m of mats) m.dispose();
      gates.dispose();
      envRT?.dispose();
      pmrem?.dispose();
    },
  };
}

/** Did the segment a to b fly through the gate the right way? */
export function throughGate(g: Gate, ax: number, ay: number, az: number, bx: number, by: number, bz: number) {
  const i = g.axis === 'x' ? 0 : g.axis === 'y' ? 1 : 2;
  const pa = [ax, ay, az];
  const pb = [bx, by, bz];
  const a = pa[i] - g.c[i];
  const b = pb[i] - g.c[i];
  // Crossed the plane going the gate's way.
  if (!(a * g.dir < 0 && b * g.dir >= 0)) return false;
  const k = a / (a - b);
  // The two in-plane offsets from the centre.
  const j = i === 0 ? 2 : 0;
  const l = i === 1 ? 2 : 1;
  const u = pa[j] + (pb[j] - pa[j]) * k - g.c[j];
  const v = pa[l] + (pb[l] - pa[l]) * k - g.c[l];
  const h = GATE_OPEN / 2;
  return Math.abs(u) < h && Math.abs(v) < h;
}
