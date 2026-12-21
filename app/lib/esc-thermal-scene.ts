/**
 * The OpenESC thermal section's 3D board: the released KiCad board as a GLB
 * with a heat glow on every MOSFET. Ported from OpenDrone-Tools
 * demo/widget/scene.js; loaded only once the section is on screen, the
 * browser is idle and the connection allows it.
 */
import * as THREE from 'three';
import {RoomEnvironment} from 'three/addons/environments/RoomEnvironment.js';
import type {
  GLTFLoaderPlugin,
  GLTFParser,
} from 'three/addons/loaders/GLTFLoader.js';
import {ModelLoader} from '~/lib/model-loader';
import type {ThermalTable} from '~/lib/esc-thermal';

/** Emissive strength of a board at the junction limit. */
const BOARD_GLOW = 0.3;

export type ThermalScene = ReturnType<typeof createThermalScene>;

const FILTERS: Record<
  number,
  THREE.MagnificationTextureFilter | THREE.MinificationTextureFilter
> = {
  9728: THREE.NearestFilter,
  9729: THREE.LinearFilter,
  9984: THREE.NearestMipmapNearestFilter,
  9985: THREE.LinearMipmapNearestFilter,
  9986: THREE.NearestMipmapLinearFilter,
  9987: THREE.LinearMipmapLinearFilter,
};
const WRAPS: Record<number, THREE.Wrapping> = {
  33071: THREE.ClampToEdgeWrapping,
  33648: THREE.MirroredRepeatWrapping,
  10497: THREE.RepeatWrapping,
};
type GltfJson = {
  textures?: Array<{source?: number; sampler?: number}>;
  images?: Array<{bufferView?: number; mimeType?: string}>;
  samplers?: Array<{
    magFilter?: number;
    minFilter?: number;
    wrapS?: number;
    wrapT?: number;
  }>;
};

/**
 * The board GLBs carry their mask textures inside the file. GLTFLoader
 * decodes those through a blob: URL, which the site's CSP (connect-src,
 * img-src) refuses; createImageBitmap reads the bytes with no URL at all.
 */
function embeddedImages(parser: GLTFParser): GLTFLoaderPlugin {
  const json = parser.json as GltfJson;
  return {
    name: 'od_embedded_images',
    loadTexture(index: number) {
      const def = json.textures?.[index];
      const image =
        def?.source === undefined ? undefined : json.images?.[def.source];
      if (
        image?.bufferView === undefined ||
        typeof createImageBitmap === 'undefined'
      )
        return null;
      const view = image.bufferView;
      return (async () => {
        const bytes = (await parser.getDependency(
          'bufferView',
          view,
        )) as ArrayBuffer;
        const bitmap = await createImageBitmap(
          new Blob([bytes], {type: image.mimeType}),
          {
            imageOrientation: 'none',
            premultiplyAlpha: 'none',
          },
        );
        const texture = new THREE.Texture(bitmap);
        const sampler =
          (def?.sampler === undefined
            ? undefined
            : json.samplers?.[def.sampler]) ?? {};
        texture.flipY = false;
        texture.magFilter = (FILTERS[sampler.magFilter ?? 9729] ??
          THREE.LinearFilter) as THREE.MagnificationTextureFilter;
        texture.minFilter =
          FILTERS[sampler.minFilter ?? 9987] ?? THREE.LinearMipmapLinearFilter;
        texture.wrapS = WRAPS[sampler.wrapS ?? 10497];
        texture.wrapT = WRAPS[sampler.wrapT ?? 10497];
        texture.needsUpdate = true;
        return texture;
      })();
    },
  };
}
type Board = {
  assembly: THREE.Group;
  /** The MOSFET bodies' material. */
  material: THREE.MeshStandardMaterial;
  /** Every other material: the board and the parts at its temperature. */
  rest: THREE.MeshStandardMaterial[];
};

export function createThermalScene(
  canvas: HTMLCanvasElement,
  stamp: HTMLCanvasElement,
) {
  const renderer = new THREE.WebGLRenderer({
    canvas,
    alpha: true,
    antialias: true,
  });
  renderer.setClearColor(0, 0);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(28, 1, 1, 250);
  const orbit = new THREE.Group();
  scene.add(orbit);
  const room = new RoomEnvironment();
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(room, 0.04).texture;
  scene.environmentIntensity = 0.14;
  room.dispose();
  pmrem.dispose();

  const key = new THREE.DirectionalLight(0xfff6df, 2.2);
  key.position.set(-55, 39, 62);
  key.castShadow = true;
  Object.assign(key.shadow.camera, {
    left: -32,
    right: 32,
    top: 32,
    bottom: -32,
    near: 45,
    far: 145,
  });
  key.shadow.camera.updateProjectionMatrix();
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.bias = -0.0002;
  key.shadow.normalBias = 0.045;
  key.shadow.radius = 3;
  const rim = new THREE.DirectionalLight(0xd3e3ff, 1.35);
  rim.position.set(45, 26, -21);
  scene.add(key, rim, new THREE.HemisphereLight(0xfffbef, 0xc3d3ee, 0.32));

  const loader = new ModelLoader();
  loader.register(embeddedImages);
  const cache = new Map<string, Promise<Board>>();
  const plane = new THREE.PlaneGeometry(1, 1);
  const glow = new THREE.MeshBasicMaterial({
    map: new THREE.CanvasTexture(stamp),
    transparent: true,
    depthWrite: false,
    toneMapped: false,
  });
  glow.map!.colorSpace = THREE.SRGBColorSpace;
  const xAxis = new THREE.Vector3(1, 0, 0);
  const yAxis = new THREE.Vector3(0, 1, 0);
  let span = 45;
  let body: THREE.MeshStandardMaterial | null = null;
  let rest: THREE.MeshStandardMaterial[] = [];

  async function build(
    table: ThermalTable,
    url: string,
    diameter: number,
  ): Promise<Board> {
    const {scene: model} = await loader.loadAsync(url);
    // KiCad GLB is Y up in metres. Work in the table's millimetres, then turn
    // the assembly so X is right and positive Z points down.
    model.scale.multiplyScalar(1000);
    model.updateMatrixWorld(true);
    let surface = 0;
    let material: THREE.MeshStandardMaterial | null = null;
    const others = new Set<THREE.MeshStandardMaterial>();
    model.traverse((part) => {
      if (!(part instanceof THREE.Mesh)) return;
      const name = (part.material as THREE.Material).name;
      part.castShadow = name === 'Component' || name === 'MOSFET';
      part.receiveShadow = true;
      if (name !== 'MOSFET') {
        others.add(part.material as THREE.MeshStandardMaterial);
        return;
      }
      material = part.material as THREE.MeshStandardMaterial;
      part.geometry.computeBoundingBox();
      surface = part.geometry
        .boundingBox!.clone()
        .applyMatrix4(part.matrixWorld).max.y;
    });
    if (!material) throw new Error(`${table.board}: no MOSFET material`);
    const decals = new THREE.InstancedMesh(plane, glow, table.fets.length);
    const at = new THREE.Object3D();
    const {w, h} = table.outline_mm;
    table.fets.forEach((fet, i) => {
      const sign = fet.side === 'F' ? 1 : -1;
      at.position.set(
        fet.x_mm - w / 2,
        sign * (surface + 0.03),
        fet.y_mm - h / 2,
      );
      at.rotation.set(
        (-sign * Math.PI) / 2,
        0,
        (sign * fet.rot * Math.PI) / 180,
      );
      at.scale.set(diameter, diameter, 1);
      at.updateMatrix();
      decals.setMatrixAt(i, at.matrix);
    });
    const assembly = new THREE.Group();
    assembly.rotation.x = Math.PI / 2;
    assembly.add(model, decals);
    return {assembly, material, rest: [...others]};
  }

  return {
    load(table: ThermalTable, url: string, diameter: number): Promise<Board> {
      let loading = cache.get(table.board);
      if (!loading) {
        loading = build(table, url, diameter).catch((error: unknown) => {
          cache.delete(table.board);
          throw error;
        });
        cache.set(table.board, loading);
      }
      return loading;
    },
    show(board: Board, table: ThermalTable) {
      orbit.clear().add(board.assembly);
      body = board.material;
      rest = board.rest;
      span = Math.max(table.outline_mm.w, table.outline_mm.h);
    },
    orient(side: 'F' | 'B') {
      orbit.rotation.set(-0.46, -0.16, 0.225);
      if (side === 'B') orbit.rotateY(Math.PI);
    },
    /** Turn by a drag; returns the face toward the viewer. */
    orbit(dx: number, dy: number): 'F' | 'B' {
      orbit.rotateOnWorldAxis(yAxis, dx);
      orbit.rotateOnWorldAxis(xAxis, dy);
      return new THREE.Vector3(0, 0, 1).applyQuaternion(orbit.quaternion).z > 0
        ? 'F'
        : 'B';
    },
    resize(width: number, height: number, ratio: number) {
      camera.aspect = width / height;
      camera.position.z = 3.2 * span;
      camera.fov =
        (2 * Math.atan(1 / (0.735 * 6.4 * Math.min(camera.aspect, 1))) * 180) /
        Math.PI;
      camera.updateProjectionMatrix();
      renderer.setPixelRatio(ratio);
      renderer.setSize(width, height, false);
    },
    /** heat colour and strength of the MOSFETs, then of the board. */
    setHeat(color: string, strength: number, boardColor: string, boardHeat: number) {
      glow.map!.needsUpdate = true;
      glow.opacity = strength;
      if (body) {
        body.emissive.set(color);
        body.emissiveIntensity = 0.018 * strength;
      }
      // The board warms as one: the model gives it one temperature. Quadratic,
      // so a cool board keeps its own colours.
      for (const material of rest) {
        material.emissive.set(boardColor);
        material.emissiveIntensity = BOARD_GLOW * boardHeat ** 2;
      }
    },
    draw(dt: number) {
      orbit.rotateZ(dt * 0.042);
      renderer.render(scene, camera);
    },
    dispose() {
      renderer.dispose();
      glow.map?.dispose();
      glow.dispose();
      plane.dispose();
    },
  };
}
