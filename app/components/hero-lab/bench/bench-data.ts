import type {BuildRole} from '~/lib/build-recommendations';
import type {BeatCopy} from '~/components/hero/assets';
import type {HeroBuild, HeroBuildPart} from '~/lib/hero-build';

/*
 * The workbench's data: which mat part belongs to which product of the
 * build, and the sales copy of each product. Everything here is per drone and
 * derived from the drone's own files (explode.json kinds, studio.json beats,
 * the shop's build recipe), so a new drone needs no code here unless it brings
 * a part kind nobody has seen before (it then lands with the frame hardware).
 */

/** A mat group: a product of the build, or the video system the shop does not sell. */
export type MatRole = BuildRole | 'video';

/** Part kind (explode.json `kind`) to the product it ships in. */
const KIND_ROLE: Record<string, MatRole | null> = {
  // OpenFrame: plates, aluminium, printed TPU and the hardware kit.
  bottom: 'frame',
  middle: 'frame',
  top: 'frame',
  cross: 'frame',
  arm: 'frame',
  side: 'frame',
  bumper: 'frame',
  boot: 'frame',
  mount: 'frame',
  cammount: 'frame',
  tagmount: 'frame',
  pad: 'frame',
  standoff: 'frame',
  screw: 'frame',
  nut: 'frame',
  insert: 'frame',
  grommet: 'frame',
  washer: 'frame',
  xtmount: 'frame',
  // OpenMotor ships with its prop nut.
  motor: 'motors',
  propnut: 'motors',
  prop: 'props',
  esc: 'esc',
  fc: 'flight-controller',
  rx: 'receiver',
  rxant: 'receiver',
  // Not sold here: the pilot brings a digital or analog video system.
  camera: 'video',
  air: 'video',
  antenna: 'video',
  // Not included in any box: never shown.
  airtag: null,
  xtconn: null,
};

export function roleOfKind(kind: string): MatRole | null {
  return kind in KIND_ROLE ? KIND_ROLE[kind] : 'frame';
}

/** The studio.json beat that carries a role's sales copy. */
const ROLE_BEAT: Record<MatRole, string | null> = {
  frame: 'frame',
  motors: 'motor',
  esc: 'esc',
  'flight-controller': 'fc',
  receiver: 'rx',
  props: null,
  antenna: 'rx',
  video: 'video',
};

/** Order parts come home in when the drone is built: frame, stack, motors, props. */
export const BUILD_ORDER = [
  'bottom', 'arm', 'cross', 'middle', 'pad', 'insert', 'nut', 'screw', 'standoff', 'washer', 'grommet', 'side', 'xtmount',
  'esc', 'fc', 'rx', 'rxant', 'cammount', 'camera', 'mount', 'air', 'antenna', 'top', 'tagmount',
  'bumper', 'boot', 'motor', 'prop', 'propnut',
];

/** Every drone's beats, fetched once per drone (public/models/od<size>/studio.json). */
const STUDIO = new Map<string, BeatCopy[]>();
// The same cache key the scene's loader uses (hero/assets.ts modelUrl), kept
// here so the panel does not pull three.js into the page's first bundle.
const V = encodeURIComponent((import.meta.env.BASE_URL || '/').replace(/[^a-z0-9]/gi, '').slice(-24) || 'dev');
const modelUrl = (folder: string, file: string) => `/models/${folder}/${file}?v=${V}`;
const PENDING = new Map<string, Promise<BeatCopy[]>>();

export function loadBeats(size: string): Promise<BeatCopy[]> {
  const have = STUDIO.get(size);
  if (have) return Promise.resolve(have);
  let p = PENDING.get(size);
  if (!p) {
    p = fetch(modelUrl(`od${size}`, 'studio.json'))
      .then((r) => (r.ok ? (r.json() as Promise<{beats: BeatCopy[]}>) : {beats: []}))
      .then((j) => {
        STUDIO.set(size, j.beats ?? []);
        return j.beats ?? [];
      })
      .catch(() => []);
    PENDING.set(size, p);
  }
  return p;
}

export function droneBeats(size: string): BeatCopy[] {
  return STUDIO.get(size) ?? [];
}

export type PartCopy = {
  title: string;
  note?: string;
  headline?: string;
  pitch?: string;
  features: Array<{title: string; detail: string}>;
  caption?: string;
};

/** A role's copy from the drone's beats; the product title when there is no beat. */
export function roleCopy(size: string, role: MatRole, part?: HeroBuildPart): PartCopy {
  const beatId = ROLE_BEAT[role];
  const beat = beatId ? droneBeats(size).find((b) => b.id === beatId) : undefined;
  if (role === 'props') {
    return {
      title: part?.title ?? 'Propeller set',
      note: 'Third-party props',
      pitch: 'Not made by us: the props this build is listed with.',
      features: [],
    };
  }
  if (!beat) return {title: part?.title ?? role, features: []};
  return {
    title: beat.title,
    note: beat.note,
    headline: beat.headline,
    pitch: beat.pitch ?? beat.caption,
    caption: beat.caption,
    features: beat.features ?? [],
  };
}

/** The build's part for a mat role, if the shop sells it. */
export function partFor(build: HeroBuild | null, role: MatRole): HeroBuildPart | undefined {
  return role === 'video' ? undefined : build?.parts.find((p) => p.role === role);
}
