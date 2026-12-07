import * as THREE from 'three';

/*
 * The hero's photo studio: one environment, one weak light, one material rule.
 *
 * Every part is lit by the same procedural softbox room (a PMREM of emissive
 * panels, the way a product photographer lights metal), fixed in world space
 * while the camera moves through it, so every shot reads as one place and
 * highlights travel across the metals as the camera dives. Metals take their
 * shape from the panels' reflections; dielectrics get soft diffuse from the
 * same panels. Every material shares one environment intensity.
 */

/** sRGB 8-bit values written into glTF's linear field: decode on load. */
export const srgbToLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);

type Panel = {
  /** Centre position; the panel faces the subject at the origin. */
  at: [number, number, number];
  size: [number, number];
  /** Linear HDR radiance. */
  colour: [number, number, number];
  form?: 'rect' | 'ring' | 'card';
  /** For a card: a dark band (a flag) between these heights, 0 bottom to 1 top. */
  flag?: [number, number];
};

/*
 * Positions assume the hero's opening camera at azimuth ~0.7 rad (front right,
 * +x +z, y up). Key:fill is about 8:1: the site is dark and contrast is the look.
 *  - key: big softbox up and front-left of the camera, the long gradient on
 *    carbon and the main highlight on the bells
 *  - warm rim behind-left and neutral rim behind-right: the edge lines that
 *    separate the drone from the black
 *  - ring overhead: a round catchlight in every motor bell
 *  - low dim fill front-right: the shadow side never goes dead black
 *  - a broad low sweep behind: flat dark carbon seen at a low angle mirrors
 *    it as a soft gradient instead of the black of the room
 *  - a gloss card behind and above, bright at the top and falling off: almost
 *    every camera sits on the key's side, so lacquered plates and soldermask
 *    mirror this card, not the key; it is what makes them read as glossy
 */
export const PANELS: Panel[] = [
  {at: [5, 4.8, 4.5], size: [5, 2.6], colour: [7.2, 6.9, 6.5]},
  {at: [-4.6, 1.7, 0.6], size: [0.35, 6], colour: [11, 8.4, 5.6]},
  {at: [-0.6, 1.7, -4.6], size: [0.35, 6], colour: [7, 7, 7.2]},
  {at: [0, 6, 0], size: [2.2, 2.2], colour: [1.8, 1.8, 1.8], form: 'ring'},
  {at: [4.8, 0.8, -0.4], size: [4.5, 2.6], colour: [0.14, 0.15, 0.17]},
  {at: [-3.6, 1.6, -3.1], size: [9, 3.2], colour: [2.3, 2.22, 2.1], form: 'card'},
  // Its flag puts a crisp dark band across flat carbon seen from high above,
  // so a top-down plate reads as black lacquer with a highlight edge, not as a
  // uniform silver sheen.
  {at: [-3.66, 6.4, -3.93], size: [5, 7.8], colour: [2.1, 2.05, 1.95], form: 'card', flag: [0.74, 0.82]},
  // A strip camera-left of the motor close-up: a crisp line down the bell.
  {at: [1.5, 1.5, -4.33], size: [0.5, 5], colour: [9, 8.8, 8.4]},
];

/** Builds the environment texture. The caller disposes it. */
export function buildStudioEnvironment(renderer: THREE.WebGLRenderer) {
  const room = new THREE.Scene();
  // Near-black walls with a faint vertical gradient, so the gaps between panels
  // are not dead flat in reflections.
  const wallGeo = new THREE.SphereGeometry(20, 32, 16);
  const wallMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    vertexShader:
      'varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
    fragmentShader:
      'varying vec3 vP; void main(){ float h = vP.y * .5 + .5; vec3 c = mix(vec3(.006, .0055, .005), vec3(.028, .028, .03), smoothstep(.25, 1., h)); gl_FragColor = vec4(c, 1.); }',
  });
  room.add(new THREE.Mesh(wallGeo, wallMat));
  const geos: THREE.BufferGeometry[] = [wallGeo];
  const mats: THREE.Material[] = [wallMat];
  for (const p of PANELS) {
    const g =
      p.form === 'ring'
        ? new THREE.RingGeometry(p.size[0] * 0.38, p.size[0] * 0.5, 48)
        : new THREE.PlaneGeometry(p.size[0], p.size[1], 1, p.form === 'card' ? 96 : 1);
    const m = new THREE.MeshBasicMaterial({color: new THREE.Color(...p.colour), side: THREE.DoubleSide});
    if (p.form === 'card') {
      // Bright at the top, falling off linearly: a graded reflection that reads
      // as a gradient on every flat glossy surface that mirrors it.
      const pos = g.attributes.position;
      const colours = new Float32Array(pos.count * 3);
      for (let i = 0; i < pos.count; i++) {
        const t = pos.getY(i) / p.size[1] + 0.5;
        const inFlag = p.flag && t > p.flag[0] && t < p.flag[1];
        const k = (0.15 + 0.85 * t) * (inFlag ? 0.06 : 1);
        colours.set([k, k, k], i * 3);
      }
      g.setAttribute('color', new THREE.BufferAttribute(colours, 3));
      m.vertexColors = true;
    }
    const mesh = new THREE.Mesh(g, m);
    mesh.position.set(...p.at);
    mesh.lookAt(0, 0, 0);
    room.add(mesh);
    geos.push(g);
    mats.push(m);
  }
  const pmrem = new THREE.PMREMGenerator(renderer);
  const target = pmrem.fromScene(room, 0.015);
  pmrem.dispose();
  for (const g of geos) g.dispose();
  for (const m of mats) m.dispose();
  return target;
}

/** Tone mapping, environment and the one directional light. */
export function dressStudio(renderer: THREE.WebGLRenderer, scene: THREE.Scene, exposure = 1) {
  // Khronos PBR Neutral keeps product colours honest (gold stays gold, not the
  // orange-yellow ACES pushes it to) and rolls highlights off gently.
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = exposure;
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const env = buildStudioEnvironment(renderer);
  scene.environment = env.texture;
  // Most of the drone is near-black (carbon, props, TPU, epoxy): it is lit to
  // read as dark material, not as a dark picture.
  scene.environmentIntensity = 1;

  // Along the key softbox, weak: a little shape on matte plastics and carbon.
  const key = new THREE.DirectionalLight(0xfff4e6, 1.2);
  key.position.set(5, 4.8, 4.5);
  scene.add(key, key.target);

  return {
    env: env.texture,
    dispose() {
      env.dispose();
      scene.remove(key, key.target);
      key.dispose();
    },
  };
}

/* --------------------------------------------------------------- materials */

export type MaterialLook = {
  metalness: number;
  roughness: number;
  clearcoat?: number;
  clearcoatRoughness?: number;
  /** Linear colour override; else the CAD colour, decoded. */
  linear?: [number, number, number];
};

const hex = (h: string): [number, number, number] => {
  const c = new THREE.Color(h);
  return [c.r, c.g, c.b];
};

/**
 * The look for a material class and its CAD colour (8-bit sRGB, as written in
 * the material name). Metals are metalness 1 and everything else 0, never in
 * between; roughness sets the finish; values follow physicallybased.info.
 */
export function lookFor(cls: string, srgb: readonly [number, number, number]): MaterialLook {
  const mx = Math.max(...srgb);
  const chroma = mx - Math.min(...srgb);
  switch (cls) {
    case 'carbon':
      // Lacquered twill: near-black, the weave in the fibre direction of each tow
      // (anisotropic streaks) and the normals, under a crisp clear coat.
      return {metalness: 0, roughness: 0.42, clearcoat: 0.7, clearcoatRoughness: 0.1, linear: [0.02, 0.021, 0.023]};
    case 'carbonedge':
      return {metalness: 0, roughness: 0.72, linear: [0.02, 0.02, 0.022]};
    case 'sideplate':
      // Anodised aluminium in gold: saturated, satin, not a mirror.
      return {metalness: 1, roughness: 0.42, linear: [0.8, 0.52, 0.17]};
    case 'alu':
      return {metalness: 1, roughness: 0.34, linear: [0.91, 0.92, 0.92]};
    case 'heatsink':
      return {metalness: 1, roughness: 0.5, linear: hex('#34373b')};
    case 'steel':
      // Fasteners: keep coloured (blue titanium) ones, plain ones are steel.
      return chroma > 0.25 ? {metalness: 1, roughness: 0.26} : {metalness: 1, roughness: 0.26, linear: [0.6, 0.58, 0.55]};
    case 'motor':
      // Green is the enamelled winding, gold the anodised bell, greys steel.
      if (srgb[1] > srgb[0] * 1.6 && chroma > 0.2) return {metalness: 0, roughness: 0.4, clearcoat: 0.7, clearcoatRoughness: 0.18};
      if (chroma > 0.3) return {metalness: 1, roughness: 0.28, linear: [0.8, 0.52, 0.17]};
      return {metalness: 1, roughness: 0.3, linear: [0.62, 0.6, 0.57]};
    case 'prop':
      // Light grey polycarbonate, satin: the props read against the black.
      return {metalness: 0, roughness: 0.34, clearcoat: 0.35, clearcoatRoughness: 0.25, linear: [0.2, 0.2, 0.21]};
    case 'tpu':
      return {metalness: 0, roughness: 0.6};
    case 'rubber':
    case 'antislip':
      return {metalness: 0, roughness: 0.82, linear: mx > 0.6 ? [0.35, 0.35, 0.35] : undefined};
    case 'camera':
      return {metalness: 0, roughness: 0.3, linear: [0.012, 0.012, 0.013]};
    case 'tag':
      // The AirTag is white; capped so it never outshines the subject.
      return {metalness: 0, roughness: 0.5, linear: mx > 0.6 ? [0.2, 0.2, 0.2] : undefined};
    case 'antenna':
      return {metalness: 0, roughness: 0.5};
    case 'fr4':
    case 'mask':
      // Glossy soldermask over the board colour.
      return {metalness: 0, roughness: 0.45, clearcoat: 0.6, clearcoatRoughness: 0.22};
    case 'padgold':
      return {metalness: 1, roughness: 0.22, linear: [1, 0.77, 0.31]};
    case 'silk':
      return {metalness: 0, roughness: 0.65, linear: [0.75, 0.76, 0.75]};
    case 'smd':
    default:
      // Tinned terminations, shields and crystals: low-chroma mid greys.
      if (mx > 0.35 && mx < 0.95 && chroma < 0.22) return {metalness: 1, roughness: 0.3, linear: [0.7, 0.7, 0.72]};
      return {metalness: 0, roughness: mx < 0.1 ? 0.5 : 0.45};
  }
}

/** Parses "class|r,g,b" material names from the explode pipeline. */
export function parseMaterialName(name: string): {cls: string; srgb: [number, number, number] | null} {
  const [cls, rgb] = (name || '').split('|');
  if (!rgb) return {cls: cls || 'smd', srgb: null};
  const parts = rgb.split(',').map(Number);
  return {cls, srgb: parts.length === 3 && parts.every(Number.isFinite) ? (parts as [number, number, number]) : null};
}

export type CarbonMaps = {normal: THREE.Texture; aniso?: THREE.Texture | null};

/** The shared material for one source material. */
export function studioMaterial(source: THREE.MeshStandardMaterial, carbon: CarbonMaps | null, hasUv: boolean) {
  const {cls, srgb} = parseMaterialName(source.name);
  const s = srgb ?? ([source.color.r, source.color.g, source.color.b] as [number, number, number]);
  const look = lookFor(cls, s);
  const mat = look.clearcoat
    ? new THREE.MeshPhysicalMaterial({clearcoat: look.clearcoat, clearcoatRoughness: look.clearcoatRoughness ?? 0.3})
    : new THREE.MeshStandardMaterial();
  mat.name = source.name;
  if (look.linear) mat.color.setRGB(...look.linear);
  else mat.color.setRGB(srgbToLinear(s[0]), srgbToLinear(s[1]), srgbToLinear(s[2]));
  mat.metalness = look.metalness;
  mat.roughness = look.roughness;
  mat.side = source.side;
  if (cls === 'silk') {
    mat.polygonOffset = true;
    mat.polygonOffsetFactor = -1;
    mat.polygonOffsetUnits = -1;
  }
  if (cls === 'carbon' && carbon && hasUv && mat instanceof THREE.MeshPhysicalMaterial) {
    // The weave: each tow reflects a streak along its fibres, so tows along and
    // across the part catch the studio differently (the light and dark checker
    // of a real plate); the normals add the crown of each tow. UVs run along the
    // part's long axis, so the weave follows every arm.
    mat.normalMap = carbon.normal;
    mat.normalScale.set(0.3, 0.3);
    mat.clearcoatNormalMap = carbon.normal;
    mat.clearcoatNormalScale.set(0.06, 0.06);
    if (carbon.aniso) {
      mat.anisotropy = 0.75;
      mat.anisotropyMap = carbon.aniso;
    }
  }
  return mat;
}
