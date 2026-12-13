import * as THREE from 'three';

/*
 * The sky's prefiltered environment, baked offline (sky-env.webp) instead of
 * running PMREM in the page, which costs two 25 to 33 ms tasks.
 *
 * Layout of the atlas: one row per roughness level (256, 128, 64, 32, 16 px),
 * the six cube faces side by side in GL face order (+X, -X, +Y, -Y, +Z, -Z).
 * Within a face, image row r is texel row t = r (no flip): exactly what a
 * texel-for-texel copy into a cube render target needs. sRGB 8 bit, clamped
 * at 1 (the sun's highlight is carried by the directional light), lossy WebP
 * q90 (about 22 KB). Rebake after changing the sky or ground shaders: open
 * /lab/sim?forcegl&manual in dev, run window.__simBakeEnv() (a PNG data URL),
 * then `cwebp -q 90 -m 6 sky-env.png -o sky-env.webp`.
 *
 * At runtime the atlas is copied into a cube render target shaped like
 * PMREMGenerator's output (half float, one prefiltered level per mip), one
 * small draw per face and level, so three samples it as a PMREM texture.
 */

export const ENV_SIZE = 256;
export const ENV_LODS = 5;
const ATLAS_W = ENV_SIZE * 6;
const ATLAS_H = ENV_SIZE * 2 - (ENV_SIZE >> (ENV_LODS - 1));
const rowOf = (lod: number) => {
  let y = 0;
  for (let l = 0; l < lod; l++) y += ENV_SIZE >> l;
  return y;
};

const quadVert = /* glsl */ `void main(){ gl_Position = vec4(position.xy, 0., 1.); }`;

const copyFrag = /* glsl */ `
uniform sampler2D tAtlas; uniform vec2 uOffset; uniform vec2 uAtlas;
void main(){
  gl_FragColor = vec4(texture2D(tAtlas, (uOffset + gl_FragCoord.xy) / uAtlas).rgb, 1.);
}`;

/** The cube render target with PMREM's shape. */
function pmremTarget() {
  const rt = new THREE.WebGLCubeRenderTarget(ENV_SIZE, {
    minFilter: THREE.LinearMipmapLinearFilter,
    generateMipmaps: false,
    type: THREE.HalfFloatType,
    colorSpace: THREE.LinearSRGBColorSpace,
    depthBuffer: false,
  });
  for (let l = 0; l < ENV_LODS; l++) rt.texture.mipmaps.push({width: ENV_SIZE >> l, height: ENV_SIZE >> l} as never);
  rt.texture.name = 'PMREM';
  rt.texture.isPMREMTexture = true;
  return rt;
}

export type AtlasEnv = {
  /** Compiles the copy shader (call in its own slice). */
  compile(): Promise<void>;
  /** Copies up to `n` face-levels; true when the environment is complete. */
  step(n: number): boolean;
  texture: THREE.Texture;
  dispose(): void;
};

/** Loads the baked atlas (decoded off the main thread by the browser). */
export async function loadAtlasEnv(renderer: THREE.WebGLRenderer, url: string): Promise<AtlasEnv> {
  const atlas = await new THREE.TextureLoader().loadAsync(url);
  atlas.flipY = false;
  atlas.colorSpace = THREE.SRGBColorSpace;
  atlas.minFilter = atlas.magFilter = THREE.NearestFilter;
  atlas.generateMipmaps = false;
  const rt = pmremTarget();
  const mat = new THREE.ShaderMaterial({
    vertexShader: quadVert,
    fragmentShader: copyFrag,
    uniforms: {tAtlas: {value: atlas}, uOffset: {value: new THREE.Vector2()}, uAtlas: {value: new THREE.Vector2(ATLAS_W, ATLAS_H)}},
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  });
  const geo = new THREE.PlaneGeometry(2, 2);
  const quad = new THREE.Mesh(geo, mat);
  quad.frustumCulled = false;
  const scene = new THREE.Scene();
  scene.add(quad);
  const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  let next = 0;
  const release = () => {
    mat.dispose();
    geo.dispose();
    atlas.dispose();
  };
  return {
    texture: rt.texture,
    compile: () => {
      // With the target bound: programs are keyed on it (colour space).
      const saved = renderer.getRenderTarget();
      renderer.setRenderTarget(rt);
      const p = renderer.compileAsync(scene, cam);
      renderer.setRenderTarget(saved);
      return p.then(() => undefined);
    },
    step(n) {
      const saved = renderer.getRenderTarget();
      const savedFace = renderer.getActiveCubeFace();
      const savedMip = renderer.getActiveMipmapLevel();
      const autoClear = renderer.autoClear;
      renderer.autoClear = false;
      for (let k = 0; k < n && next < 6 * ENV_LODS; k++, next++) {
        const lod = Math.floor(next / 6);
        const face = next % 6;
        mat.uniforms.uOffset.value.set(face * ENV_SIZE, rowOf(lod));
        renderer.setRenderTarget(rt, face, lod);
        renderer.render(scene, cam);
      }
      renderer.setRenderTarget(saved, savedFace, savedMip);
      renderer.autoClear = autoClear;
      const done = next >= 6 * ENV_LODS;
      if (done) release();
      return done;
    },
    dispose() {
      release();
      rt.dispose();
    },
  };
}

/* ---------------------------------------------------------- the bake (dev) */

const readFrag = /* glsl */ `
uniform samplerCube tEnv; uniform float uLod; uniform int uFace; uniform float uSize;
void main(){
  // GL's texel-to-direction mapping for face uFace (the inverse of its lookup).
  vec2 st = gl_FragCoord.xy / uSize * 2. - 1.;
  float sc = st.x; float tc = st.y;
  vec3 d;
  if (uFace == 0) d = vec3(1., -tc, -sc);
  else if (uFace == 1) d = vec3(-1., -tc, sc);
  else if (uFace == 2) d = vec3(sc, 1., tc);
  else if (uFace == 3) d = vec3(sc, -1., -tc);
  else if (uFace == 4) d = vec3(sc, -tc, 1.);
  else d = vec3(-sc, -tc, -1.);
  gl_FragColor = vec4(textureLod(tEnv, d, uLod).rgb, 1.);
}`;

/**
 * Reads a PMREM cube texture back into the atlas layout, as an sRGB 8-bit
 * canvas. Dev only: run by the bake script, never in the page.
 */
export function bakeAtlas(renderer: THREE.WebGLRenderer, env: THREE.Texture): HTMLCanvasElement {
  const mat = new THREE.ShaderMaterial({
    vertexShader: quadVert,
    fragmentShader: readFrag,
    uniforms: {tEnv: {value: env}, uLod: {value: 0}, uFace: {value: 0}, uSize: {value: ENV_SIZE}},
    depthTest: false,
    depthWrite: false,
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat);
  quad.frustumCulled = false;
  const scene = new THREE.Scene();
  scene.add(quad);
  const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const canvas = document.createElement('canvas');
  canvas.width = ATLAS_W;
  canvas.height = ATLAS_H;
  const g = canvas.getContext('2d')!;
  const enc = (v: number) => {
    const x = Math.min(1, Math.max(0, v));
    return Math.round(255 * (x <= 0.0031308 ? 12.92 * x : 1.055 * Math.pow(x, 1 / 2.4) - 0.055));
  };
  const saved = renderer.getRenderTarget();
  for (let lod = 0; lod < ENV_LODS; lod++) {
    const size = ENV_SIZE >> lod;
    const rt = new THREE.WebGLRenderTarget(size, size, {type: THREE.FloatType, depthBuffer: false});
    const px = new Float32Array(size * size * 4);
    for (let face = 0; face < 6; face++) {
      mat.uniforms.uLod.value = lod;
      mat.uniforms.uFace.value = face;
      mat.uniforms.uSize.value = size;
      renderer.setRenderTarget(rt);
      renderer.render(scene, cam);
      renderer.readRenderTargetPixels(rt, 0, 0, size, size, px);
      const img = g.createImageData(size, size);
      for (let i = 0; i < size * size; i++) {
        img.data[i * 4] = enc(px[i * 4]);
        img.data[i * 4 + 1] = enc(px[i * 4 + 1]);
        img.data[i * 4 + 2] = enc(px[i * 4 + 2]);
        img.data[i * 4 + 3] = 255;
      }
      // Row r of the readback (t = r) goes to image row r: no flip.
      g.putImageData(img, face * ENV_SIZE, rowOf(lod));
    }
    rt.dispose();
  }
  renderer.setRenderTarget(saved);
  mat.dispose();
  quad.geometry.dispose();
  return canvas;
}
