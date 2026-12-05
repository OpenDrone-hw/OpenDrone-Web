import {PRODUCT_CONTENT, mergeSpecs} from '~/lib/product-content';

/*
 * Per drone: the three open boards the film draws, in film order. Everything
 * else (copy, specs, line art, copper, meshes) is looked up from these keys,
 * so the next drone is one entry here plus its assets.
 */

export type BoardRole = 'fc' | 'esc' | 'rx';

export type FilmBoard = {
  role: BoardRole;
  /** studio.json beat and explode.json group. */
  beat: BoardRole;
  /** Product handle (content/products, the kit's line). */
  handle: string;
  /** Variant key in content/products. */
  variant: string;
  /** Folder under public/boards. */
  art: string;
  /** Folder under public/schematics and the sheet the board's chapter draws. */
  schematic: string;
  sheet: string;
  /** Refdes of the part the pen front starts from (the main IC). */
  originRef?: string;
  /** Spec rows shown as chips, in order (content/products names). */
  specKeys: string[];
  /** Copper layer turn in the 3D scene: the board's yaw relative to its
   *  export, in quarter turns, and whether the export is seen mirrored. */
  turns?: number;
  mirror?: boolean;
};

export type FilmDrone = {size: string; model: string; boards: FilmBoard[]};

const FC_SPECS = ['MCU', 'IMU', 'Input', 'Mounting', 'PCB'];
const ESC_SPECS = ['Continuous', 'Firmware', 'Input', 'Mounting', 'PCB'];
const RX_SPECS = ['Radio', 'Band', 'MCU', 'Dimensions', 'PCB'];

export const FILM_DRONES: Record<string, FilmDrone> = {
  '5': {
    size: '5',
    model: 'od5',
    boards: [
      {role: 'fc', beat: 'fc', handle: 'openfc-lite', variant: '30×30', art: 'openfc-lite', schematic: 'openfc-lite', sheet: 'rp2350a', originRef: 'U2', specKeys: FC_SPECS},
      {role: 'esc', beat: 'esc', handle: 'openesc', variant: '30×30', art: 'openesc-30x30', schematic: 'openesc-30x30', sheet: 'esc1', specKeys: ESC_SPECS},
      {role: 'rx', beat: 'rx', handle: 'openrx', variant: 'Mono', art: 'openrx-mono', schematic: 'openrx-mono', sheet: 'esp32-c3 + lr1121 mono', specKeys: RX_SPECS},
    ],
  },
  '3': {
    size: '3',
    model: 'od3',
    boards: [
      {role: 'fc', beat: 'fc', handle: 'openfc-lite', variant: '20×20', art: 'openfc-lite-mini', schematic: 'openfc-lite-mini', sheet: 'rp2350a', originRef: 'U10', specKeys: FC_SPECS},
      {role: 'esc', beat: 'esc', handle: 'openesc', variant: '20×20', art: 'openesc-20x20', schematic: 'openesc', sheet: 'esc1', specKeys: ESC_SPECS},
      {role: 'rx', beat: 'rx', handle: 'openrx', variant: 'Lite-UFL', art: 'openrx-lite-ufl', schematic: 'openrx-lite-ufl', sheet: 'esp32-c3 + sx1281 core (ufl)', specKeys: RX_SPECS},
    ],
  },
};

export const filmDrone = (size: string): FilmDrone => FILM_DRONES[size] ?? FILM_DRONES['5'];

type ProductBits = {
  name: string;
  specs: Array<[string, string]>;
  repoUrl?: string;
  inspectUrl?: string;
  schematicUrl?: string;
  layerNames?: Record<string, string>;
  /** The PCB and Dimensions rows, whatever the chips show. */
  pcb?: string;
  size?: string;
};

type VariantBits = {
  specs?: Array<[string, string | null]>;
  repoUrl?: string;
  boardArt?: {inspectUrl?: string; schematicUrl?: string; layers?: Record<string, string>};
};

/** A board's published facts: spec rows, repository and viewer links. */
export function boardFacts(b: FilmBoard): ProductBits {
  const p = PRODUCT_CONTENT[b.handle] as unknown as
    | {
        name: string;
        specs?: Array<[string, string]>;
        repoUrl?: string;
        variants?: Record<string, VariantBits>;
        teardown?: {boardArt?: VariantBits['boardArt'] & {src?: string}};
      }
    | undefined;
  if (!p) return {name: b.handle, specs: []};
  const v = p.variants?.[b.variant];
  const all = mergeSpecs(p.specs ?? [], v?.specs);
  const specs = b.specKeys
    .map((k) => all.find(([key]) => key === k))
    .filter((r): r is [string, string] => Boolean(r && r[1]));
  // The variant's own art first; the teardown's only when it is this board's.
  const teardownArt = p.teardown?.boardArt;
  const art = v?.boardArt ?? (teardownArt?.src?.includes(`/${b.art}/`) ? teardownArt : undefined);
  return {
    name: p.name,
    specs,
    repoUrl: v?.repoUrl ?? p.repoUrl,
    inspectUrl: art?.inspectUrl,
    schematicUrl: art?.schematicUrl,
    layerNames: art?.layers,
    pcb: all.find(([k]) => k === 'PCB')?.[1],
    size: all.find(([k]) => k === 'Dimensions')?.[1],
  };
}

export const COPPER = ['f', 'in1', 'in2', 'in3', 'in4', 'b'] as const;
export const COPPER_LABEL: Record<string, string> = {
  f: 'F.Cu',
  in1: 'In1.Cu',
  in2: 'In2.Cu',
  in3: 'In3.Cu',
  in4: 'In4.Cu',
  b: 'B.Cu',
};

export const layerUrl = (art: string, layer: string, w = 1280) => `/boards/${art}/layer-${layer}-w${w}.webp`;
export const faceUrl = (art: string, side: 'front' | 'back', w = 1280) => `/boards/${art}/${side}-w${w}.webp`;
export const sheetUrl = (dir: string, sheet: string) => `/schematics/${dir}/${encodeURI(sheet)}.svg`;

type SchematicManifest = {sheets: Array<{slug: string; label: string; file: string; w: number; h: number}>};
type SchematicComponents = {sheets: Record<string, {viewBox: string; components: Record<string, number[][]>}>};
type BoardComponents = {viewBox: string; components: Array<{ref: string; layer?: string}>};

export type BoardDesign = {
  sheets: SchematicManifest['sheets'];
  /** Unique symbols across every sheet. */
  symbols: number;
  /** Footprints placed on the board. */
  footprints: number;
  /** Board size in mm, from the board export. */
  w: number;
  h: number;
  /** Per sheet slug, the box of each refdes (for the pen front's origin). */
  refs: SchematicComponents['sheets'];
};

const designCache = new Map<string, Promise<BoardDesign>>();
/** The design facts of one board, read from its exports. */
export function loadDesign(b: FilmBoard): Promise<BoardDesign> {
  let p = designCache.get(b.art);
  if (!p) {
    const get = <T,>(u: string) =>
      fetch(u).then((r) => {
        if (!r.ok) throw new Error(`${u} ${r.status}`);
        return r.json() as Promise<T>;
      });
    p = Promise.all([
      get<SchematicManifest>(`/schematics/${b.schematic}/manifest.json`),
      get<SchematicComponents>(`/schematics/${b.schematic}/components.json`),
      get<BoardComponents>(`/boards/${b.art}/components.json`),
    ]).then(([man, sc, bc]) => {
      const refs = new Set<string>();
      for (const s of Object.values(sc.sheets)) for (const r of Object.keys(s.components)) refs.add(r);
      const vb = bc.viewBox.split(/\s+/).map(Number);
      return {sheets: man.sheets, symbols: refs.size, footprints: bc.components.length, w: vb[2], h: vb[3], refs: sc.sheets};
    });
    p.catch(() => designCache.delete(b.art));
    designCache.set(b.art, p);
  }
  return p;
}

/** The centre of a refdes on a sheet, for the pen front to start from. */
export function refCentre(design: BoardDesign | null, sheet: string, ref?: string) {
  const boxes = ref ? design?.refs[sheet]?.components[ref] : undefined;
  if (!boxes?.length) return undefined;
  const [x, y, w, h] = boxes[0];
  return {x: x + w / 2, y: y + h / 2};
}
