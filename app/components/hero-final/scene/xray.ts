import * as THREE from 'three';
import type {SceneClass, StopDef} from '../story';
import {ADD_LIGHT, LIGHT_OUT} from './glow';
import {damp, smooth} from './util';

/*
 * The x-ray. Every part belongs to a scene class with two uniforms: uSolid
 * (the sweep: 1 solid, 0 glass) and uLit (classes not in the story step back
 * to grey). Solid parts render through clones of their studio materials with
 * the sweep cut in (one clone per source material and class, so the loader's
 * material sharing carries over); shell, motor and prop meshes also carry a
 * glass twin, a fresnel rim of light, drawn after a depth-only pass so only
 * the glass nearest the lens shows.
 *
 * The evaporation: the sweep runs from the nose back with a gold band on its
 * edge, scrubbed by scroll, so parts dissolve into glass and condense back.
 */

const CLASSES: SceneClass[] = ['shell', 'motor', 'focus', 'prop', 'fc', 'esc', 'rx'];
const GLASS_CLASSES = new Set<SceneClass>(['shell', 'motor', 'focus', 'prop']);

const SWEEP_GLSL = /* glsl */ `
  uniform vec3 uAxis; uniform float uMin; uniform float uLen; uniform vec3 uGold;
  uniform float uSolid; uniform float uLit; uniform float uGlass; uniform vec2 uNear; uniform float uBand;
  varying vec3 vSigW;
  const float sigEdge = 0.035;
  float sigCoord() { return (dot(vSigW, uAxis) - uMin) / uLen; }
  float sigThreshold() { return mix(-sigEdge, 1.0 + sigEdge, uSolid); }
  float sigBand(float c, float th) {
    float live = step(0.002, uSolid) * step(uSolid, 0.998);
    return live * (1.0 - smoothstep(0.0, sigEdge, abs(th - c)));
  }
`;

type ClassState = {uSolid: {value: number}; uLit: {value: number}; uBand: {value: number}; solidMats: THREE.Material[]; ghost: THREE.ShaderMaterial | null; depth: THREE.ShaderMaterial | null; lit: number; lVel: {v: number}};

/** The followed motor: solid at the ESC stop, a motor like the others elsewhere. */
const solidAt = (s: StopDef, c: SceneClass) => (c === 'focus' ? (s.action === 'commutate' ? 1 : s.solid.motor) : s.solid[c as 'shell']);

export function createXray() {
  const shared = {uNear: {value: new THREE.Vector2(0, 0.001)}, uGlass: {value: 1}, uAxis: {value: new THREE.Vector3(0, 0, -1)}, uMin: {value: 0}, uLen: {value: 1}, uGold: {value: new THREE.Color('#fbb600')}};
  const cls = Object.fromEntries(CLASSES.map((c) => [c, {uSolid: {value: 1}, uLit: {value: 1}, uBand: {value: c === 'motor' || c === 'focus' || c === 'prop' ? 0 : 1}, solidMats: [], ghost: null, depth: null, lit: 1, lVel: {v: 0}} as ClassState])) as Record<SceneClass, ClassState>;
  const clones = new Map<string, THREE.Material>();

  const solidOf = (src: THREE.Material, c: SceneClass) => {
    const key = `${src.uuid}|${c}`;
    let m = clones.get(key);
    if (m) return m;
    m = src.clone();
    // KiCad's placeholder colour for some 3D parts is pure yellow: it reads as a
    // floating gold cube. Shown as plain ceramic, the part's real look.
    if (/\|1\.000,1\.000,0\.000$/.test(src.name) && 'color' in m) (m as THREE.MeshStandardMaterial).color.setRGB(0.62, 0.6, 0.55);
    // The XT30/XT60 battery connector is yellow nylon, but its CAD material is
    // tagged steel: polished metal read as a gold block. Matte nylon yellow instead.
    if (/^steel\|1\.000,0\.86\d,0\.0\d\d$/.test(src.name) && m instanceof THREE.MeshStandardMaterial) {
      m.color.setRGB(0.78, 0.6, 0.12);
      m.metalness = 0;
      m.roughness = 0.62;
    }
    const u = cls[c];
    m.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, shared, {uSolid: u.uSolid, uLit: u.uLit, uBand: u.uBand});
      shader.vertexShader = shader.vertexShader
        .replace('void main() {', 'varying vec3 vSigW;\nvoid main() {')
        .replace('#include <project_vertex>', '#include <project_vertex>\nvSigW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
      shader.fragmentShader = shader.fragmentShader
        .replace('void main() {', `${SWEEP_GLSL}\nvoid main() {\nfloat sigC = sigCoord(); float sigTh = sigThreshold();\nif (sigC > sigTh) discard;`)
        .replace(
          '#include <fog_fragment>',
          'gl_FragColor.rgb = mix(vec3(0.043, 0.039, 0.035), mix(vec3(dot(gl_FragColor.rgb, vec3(0.2126, 0.7152, 0.0722))), gl_FragColor.rgb, 0.4 + 0.6 * uLit), 0.18 + 0.82 * uLit);\ngl_FragColor.rgb += uGold * sigBand(sigC, sigTh) * 0.55 * uBand * smoothstep(uNear.x, uNear.y, length(vViewPosition));\n#include <fog_fragment>',
        );
    };
    m.customProgramCacheKey = () => 'hf-solid';
    clones.set(key, m);
    u.solidMats.push(m);
    return m;
  };

  const GHOST_VERT = /* glsl */ `
    varying vec3 vSigW; varying vec3 vN; varying vec3 vV;
    void main() {
      vec4 mv = modelViewMatrix * vec4(position, 1.0);
      vSigW = (modelMatrix * vec4(position, 1.0)).xyz;
      vN = normalize(normalMatrix * normal);
      vV = -mv.xyz;
      gl_Position = projectionMatrix * mv;
    }`;
  const GHOST_FRAG = /* glsl */ `
    ${SWEEP_GLSL}
    ${LIGHT_OUT}
    uniform vec3 uTint; uniform float uGain;
    varying vec3 vN; varying vec3 vV;
    void main() {
      float c = sigCoord(); float th = sigThreshold();
      if (c <= th) discard;
      float f = 1.0 - abs(dot(normalize(vN), normalize(vV)));
      float edge = pow(f, 4.0);
      // Surfaces close to the lens fade out: no smeared edges as the camera passes a prop.
      vec3 col = uTint * edge * 0.3 * uGlass * uGain * (0.35 + 0.65 * uLit) * smoothstep(uNear.x, uNear.y, length(vV));
      col += uGold * sigBand(c, th) * 0.35 * uBand * smoothstep(uNear.x, uNear.y, length(vV));
      gl_FragColor = lightOut(col);
    }`;
  const ghostOf = (c: SceneClass) => {
    const u = cls[c];
    if (u.ghost) return u.ghost;
    u.ghost = new THREE.ShaderMaterial({
      uniforms: {...shared, uSolid: u.uSolid, uLit: u.uLit, uBand: u.uBand, uTint: {value: new THREE.Color(c === 'shell' ? '#efe7da' : '#f5e3bf')}, uGain: {value: c === 'shell' ? 0.95 : 1.0}},
      vertexShader: GHOST_VERT,
      fragmentShader: GHOST_FRAG,
      transparent: true,
      depthWrite: false,
      depthFunc: THREE.LessEqualDepth,
      ...ADD_LIGHT,
    });
    u.depth = new THREE.ShaderMaterial({uniforms: u.ghost.uniforms, vertexShader: GHOST_VERT, fragmentShader: GHOST_FRAG, colorWrite: false, depthWrite: true});
    return u.ghost;
  };

  return {
    /** Distance band (world units) inside which the sweep's gold edge fades out near the lens. */
    setNear(a: number, b: number) {
      shared.uNear.value.set(a, b);
    },
    /** The sweep runs nose (+z) to tail across the drone's box. */
    setSweep(box: THREE.Box3) {
      shared.uAxis.value.set(0, 0, -1);
      shared.uMin.value = -box.max.z;
      shared.uLen.value = Math.max(1e-6, box.max.z - box.min.z);
    },
    /** Swaps a unit's meshes to its class's variants and adds glass twins. */
    dress(node: THREE.Object3D, c: SceneClass, onMesh?: (m: THREE.Mesh) => void) {
      const meshes: THREE.Mesh[] = [];
      node.traverse((o) => {
        if (o instanceof THREE.Mesh && !o.userData.hfTwin && !(o instanceof THREE.InstancedMesh)) meshes.push(o);
      });
      for (const o of meshes) {
        o.material = solidOf(o.material as THREE.Material, c);
        o.frustumCulled = false;
        if (GLASS_CLASSES.has(c)) {
          const g = new THREE.Mesh(o.geometry, ghostOf(c));
          const d = new THREE.Mesh(o.geometry, cls[c].depth!);
          for (const [t, order] of [[d, 0.5], [g, 1]] as const) {
            t.userData.hfTwin = true;
            t.frustumCulled = false;
            t.renderOrder = order;
            o.add(t);
          }
        }
        onMesh?.(o);
      }
    },
    /** Scrubbed state between stops A and B at fraction f; returns true while easing. */
    update(A: StopDef, B: StopDef, f: number, dt: number) {
      let moving = false;
      const sweepT = smooth(f);
      for (const c of CLASSES) {
        const st = cls[c];
        const glass = GLASS_CLASSES.has(c);
        const solid = glass ? THREE.MathUtils.lerp(solidAt(A, c), solidAt(B, c), sweepT) : 1;
        const as = c === 'focus' ? 'motor' : c;
        const litA = !A.lit || A.lit.includes(as) ? 1 : 0;
        const litB = !B.lit || B.lit.includes(as) ? 1 : 0;
        const litGoal = THREE.MathUtils.lerp(litA, litB, smooth(f * 1.4 - 0.2));
        st.lit = damp(st.lit, litGoal, st.lVel, 0.2, dt);
        if (Math.abs(st.lit - litGoal) > 1e-3) moving = true;
        st.uSolid.value = solid;
        st.uLit.value = st.lit;
        const showSolid = solid > 0.001;
        for (const m of st.solidMats) m.visible = showSolid;
        if (st.ghost) st.ghost.visible = solid < 0.999;
        if (st.depth) st.depth.visible = solid < 0.999;
      }
      // On board stops the rest of the drone steps back to a faint outline: the boards are the subject.
      const glassOf = (s: StopDef) => (s.lit ? 0.35 : 1);
      shared.uGlass.value = THREE.MathUtils.lerp(glassOf(A), glassOf(B), sweepT);
      return moving;
    },
    dispose() {
      for (const m of clones.values()) m.dispose();
      for (const c of CLASSES) {
        cls[c].ghost?.dispose();
        cls[c].depth?.dispose();
      }
    },
  };
}
