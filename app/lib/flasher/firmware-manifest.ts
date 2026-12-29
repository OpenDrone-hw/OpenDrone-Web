/**
 * PINNED firmware manifest for the firmware page (/guides/flash).
 *
 * Publishing a release file for a board is a ONE-LINE change: replace that
 * board's `null` in PINNED with
 *   {version, url, sha256, size, channel}
 * where
 *   - url    = the GitHub release asset, https://github.com/OpenDrone-hw/<repo>/releases/download/<tag>/<file>
 *              (or a host added explicitly to FIRMWARE_URL_ALLOWLIST in manifest.ts),
 *              or a same-origin /firmware/<board>/<file> shipped in public/;
 *   - sha256 = `sha256sum` of that exact asset, 64 lowercase hex;
 *   - size   = its size in bytes;
 *   - channel = 'alpha' | 'beta' | 'stable'. Never mark an alpha 'stable' (F11).
 * An entry the page will offer must pass isPublished(): allowlisted URL,
 * 64-hex SHA-256, positive size, non-empty version. Anything else (including
 * null) stays "firmware not published yet". The browser re-hashes every
 * download with crypto.subtle and refuses any byte difference.
 * Before the first pin: the CSP connect-src (app/lib/csp.ts) must allow the
 * download host, and the host must serve the asset to a browser fetch (CORS).
 *
 * Same-origin pins: a path /firmware/<board>/<file> (isSameOriginFirmwareUrl)
 * served from public/firmware/ by Workers assets. The file in public/ must
 * hash to the pinned SHA-256 (firmware-publish.test.ts checks it).
 *
 * What a product ships with and which official release has it stands in the
 * firmware table of its own README; `npm run sync:specs` mirrors that table into
 * content/firmware.json, for the products with `firmware` in
 * scripts/repo-sync.config.json (the OpenESC 30x30). The facts of the other
 * products live in BOARDS below, once. /guides/flash, the guides and
 * GET /api/firmware.json read them from here (firmwareFacts()); do not restate a
 * version or target elsewhere.
 */

import readmeFirmware from '../../../content/firmware.json' with {type: 'json'};
import {
  isPublished,
  PLACEHOLDER_SHA256,
  type FirmwareKind,
  type FirmwareRelease,
  type FirmwareSource,
} from './manifest.ts';
import {ESC_TARGETS, FLASHER_TARGETS} from './targets.ts';

export type FirmwareChannel = FirmwareRelease['channel'];

/** One pinned release asset. */
export type FirmwarePin = {
  version: string;
  url: string;
  sha256: string;
  size: number;
  channel: FirmwareChannel;
  /** GPL source for this build (shown next to the download/install). */
  source?: FirmwareSource;
};

/**
 * OpenFC Lite 30x30 and 20x20: the exact images that passed FC QC
 * (testing Records/qc/fc-qc.csv), built with OPTIONS="USE_MAG USE_BARO".
 *   - 30x30: OpenDrone-hw opendrone/2026.6 d6939ca + the ODRO target of the
 *     upstream config PR (betaflight/config#1284, config 3b9d568).
 *   - 20x20: f5f05a4 + OPDR config 673b338 (the build the Mini passed QC with;
 *     the ODRO Mini build was never QC'd).
 */
const SOURCE_2026_6_3 = {
  firmwareUrl: 'https://github.com/OpenDrone-hw/betaflight/tree/d6939ca84d',
  configUrl: 'https://github.com/OpenDrone-hw/betaflight-config/tree/3b9d568418',
  configRef: '3b9d568',
};

export const LITE_PIN: FirmwarePin = {
  version: 'Betaflight 2026.6.3',
  url: '/firmware/openfc-lite/OpenFC-Lite_betaflight-2026.6.3-d6939ca_cfg-3b9d568_OPENFC_LITE.uf2',
  sha256: 'af840beae0e4e5ccea949f0722ec63b84a0ae0f315dae8a0e967e30d757c6a45',
  size: 894464,
  channel: 'beta',
  source: {...SOURCE_2026_6_3, buildTarget: 'OPENFC_LITE'},
};

export const MINI_PIN: FirmwarePin = {
  version: 'Betaflight 2026.6.3',
  url: '/firmware/openfc-lite-mini/OpenFC-Lite-Mini_betaflight-2026.6.3-f5f05a4_cfg-673b338_OPENFC_LITE_MINI_RP2350A.uf2',
  sha256: 'd489c7a7f2aca037af8bce38565ba8daab54338bbd73aadcc2047e39e1eedf53',
  size: 892928,
  channel: 'beta',
  source: {
    firmwareUrl: 'https://github.com/OpenDrone-hw/betaflight/tree/f5f05a4fce',
    configUrl: 'https://github.com/OpenDrone-hw/betaflight-config/tree/673b3380f1',
    configRef: '673b338',
    buildTarget: 'OPENFC_LITE_MINI_RP2350A',
  },
};

// ---------------------------------------------------------------------------
// BOARDS: the firmware facts of each board, once.
// ---------------------------------------------------------------------------

export type FirmwareFamily = 'Betaflight' | 'AM32';

/**
 * The build a board leaves the bench with. Where the QC record shows more than
 * one build, `version` and `target` name each ("2026.12.0-alpha or 2026.6.3"):
 * never claim one build the record cannot prove.
 */
export type ShippedBuild = {
  /** Version without the family name, e.g. "2.21" or "2026.6.3". */
  version: string;
  /** Target name compiled into the image (Betaflight board name, AM32 FILE_NAME). */
  target: string;
  /** Bootloader the board passed QC with; null where the chip's boot ROM is the bootloader. */
  bootloader: string | null;
};

/**
 * One build boards passed QC with (one row group of the QC record). `target` is
 * the config's BOARD_NAME and `manufacturerId` its MANUFACTURER_ID: what the
 * board reports over MSP_BOARD_INFO while that build runs.
 */
export type QcBuild = {version: string; git: string; target: string; manufacturerId: string; sha256: string};

/** An official upstream release file that matches the board. */
export type UpstreamBuild = {
  family: FirmwareFamily;
  /** First upstream release that has the board's own target. */
  firstVersion: string;
  target: string;
  /** Releases page the file is downloaded from. */
  releasesUrl: string;
};

type BoardFirmware = {
  kind: FirmwareKind;
  family: FirmwareFamily;
  /** opendrone.be product key of the board (targets.ts `product`, /guides/flash ?board=). */
  product: string;
  /** Product line and size as the shop names them. */
  line: string;
  size: string;
  channelWhileUnpinned: FirmwareChannel;
  /** FC only: every build that passed QC, oldest first. `shipped` is derived from it. */
  qc?: readonly QcBuild[];
  shipped: ShippedBuild;
  upstream: UpstreamBuild | null;
  advice: string;
};

/** "Betaflight 2026.6.3" -> "2026.6.3". */
function bareVersion(family: FirmwareFamily, version: string): string {
  return version.replace(new RegExp(`^${family}\\s+`), '');
}

function fcProduct(target: string): string {
  const t = FLASHER_TARGETS.find((x) => x.target === target);
  if (!t) throw new Error(`No flasher target ${target}`);
  return t.product;
}

function escTarget(target: string) {
  const t = ESC_TARGETS.find((x) => x.target === target);
  if (!t) throw new Error(`No ESC target ${target}`);
  return t;
}

/** Each distinct value, in order, joined with " or ". */
function eitherOf(values: readonly string[]): string {
  return [...new Set(values)].join(' or ');
}

/** The build PINNED offers for a board: what /guides/flash installs and `version` then shows. */
export function publishedBuild(pin: FirmwarePin, target: string): {version: string; target: string} {
  return {version: bareVersion('Betaflight', pin.version), target: pin.source?.buildTarget ?? target};
}

/** An OpenFC Lite ships one of the builds its QC record shows; the file to install is the PINNED one. */
function fcBoard(target: string, line: string, size: string, qc: readonly QcBuild[], pin: FirmwarePin): BoardFirmware {
  const shipped = {version: eitherOf(qc.map((b) => b.version)), target: eitherOf(qc.map((b) => b.target)), bootloader: null};
  const install = publishedBuild(pin, target);
  const builds = qc.map((b) => `${b.version} (${b.target})`);
  return {
    kind: 'betaflight-uf2',
    family: 'Betaflight',
    product: fcProduct(target),
    line,
    size,
    channelWhileUnpinned: 'alpha',
    qc,
    shipped,
    upstream: null,
    advice: `Type version in the Betaflight CLI to see which build the board runs: boards passed QC with ${eitherOf(builds)}. To update, install only the checked Betaflight ${install.version} file from /guides/flash (back up with diff all first); version then shows ${install.target}.`,
  };
}

/**
 * The builds OpenFC Lite boards passed QC with: testing Records/qc/fc-qc.csv,
 * PASS rows (version, git, board, image_sha256). The 2026.12.0-alpha rows are
 * the batch-1 bench (2026-10-24 to 10-31), the 2026.6.3 rows the 2026-12-03 run.
 * Nothing records a reflash between QC and shipping, so a board may run either.
 * Board names and manufacturer IDs: OpenDrone-hw/betaflight-config at each
 * build's config (a2b6666 configs/OPFC, 3b9d568 configs/ODRO, 673b338 configs/OPDR).
 */
const LITE_QC: readonly QcBuild[] = [
  {version: '2026.12.0-alpha', git: 'd593400', target: 'OPENFC_LITE_RP2350B', manufacturerId: 'OPFC', sha256: 'cf94838a4207f89c196ff3ba5c4e0136eb6e9920eb68033876b90c0b6f4b4196'},
  {version: '2026.6.3', git: 'd6939ca', target: 'OPENFC_LITE', manufacturerId: 'ODRO', sha256: 'af840beae0e4e5ccea949f0722ec63b84a0ae0f315dae8a0e967e30d757c6a45'},
];
const MINI_QC: readonly QcBuild[] = [
  {version: '2026.12.0-alpha', git: 'd593400', target: 'OPENFC_LITE_MINI_RP2350A', manufacturerId: 'OPFC', sha256: '75dca15360c94c168b6fb81c58ae4ebb0432be64155e6e2afdbf4197288ea457'},
  {version: '2026.6.3', git: 'f5f05a4', target: 'OPENFC_LITE_MINI_RP2350A', manufacturerId: 'OPDR', sha256: 'd489c7a7f2aca037af8bce38565ba8daab54338bbd73aadcc2047e39e1eedf53'},
];

/** The firmware table of an OpenESC README (scripts/import-specs.mjs FIRMWARE_ROWS). */
type EscFacts = {
  shipsWith: string;
  /** The first official AM32 release with this ESC: "2.22 or newer". */
  officialRelease: string;
  /** The name the ESC reports. am32.ca only offers it the file with that name. */
  target: string;
  bootloader: string;
};

/**
 * Both OpenESC sizes ship the same image, target OPENESC_20_F421 (the name slot
 * cannot tell the sizes apart), so both update with that file. AM32 2.22 also has
 * OPENESC_30_F421, the same settings under another name:
 * https://github.com/am32-firmware/AM32/blob/v2.22/Inc/targets.h#L2239-L2257
 */
const ESC_20: EscFacts = {
  shipsWith: '2.21',
  officialRelease: '2.22 or newer',
  target: 'OPENESC_20_F421',
  bootloader: 'F421 PB4 V17',
};
const AM32_RELEASES = 'https://github.com/am32-firmware/AM32/releases';

function escBoard(target: string, line: string, size: string, facts: EscFacts): BoardFirmware {
  const esc = escTarget(target);
  const upstream: UpstreamBuild = {
    family: 'AM32',
    firstVersion: facts.officialRelease.split(' ')[0],
    target: facts.target,
    releasesUrl: AM32_RELEASES,
  };
  return {
    kind: 'am32-hex',
    family: 'AM32',
    product: esc.product,
    line,
    size,
    channelWhileUnpinned: 'stable',
    shipped: {version: facts.shipsWith, target: facts.target, bootloader: facts.bootloader},
    upstream,
    advice: `A working ESC needs no update, and settings change on am32.ca without one. To update, click Flash firmware on am32.ca and pick AM32 ${upstream.firstVersion} or newer: it takes the file ${upstreamFileName(upstream)} by itself. Never flash a generic AT32 target.`,
  };
}

/** AM32 release asset name, with <version> where the release number goes. */
export function upstreamFileName(u: UpstreamBuild): string {
  return `${u.family}_${u.target}_<version>.hex`;
}

const BOARDS = {
  OPENFC_LITE_RP2350B: fcBoard('OPENFC_LITE_RP2350B', 'OpenFC Lite', '30×30', LITE_QC, LITE_PIN),
  OPENFC_LITE_MINI_RP2350A: fcBoard('OPENFC_LITE_MINI_RP2350A', 'OpenFC Lite', '20×20', MINI_QC, MINI_PIN),
  OPENESC_20_F421: escBoard('OPENESC_20_F421', 'OpenESC', '20×20', ESC_20),
  OPENESC_30X30: escBoard('OPENESC_30X30', 'OpenESC', '30×30', readmeFirmware['openesc-30x30']),
} as const satisfies Record<string, BoardFirmware>;

export type PinnedTarget = keyof typeof BOARDS;

/** The firmware facts of one board (BOARDS). */
export function boardFirmware(target: PinnedTarget): Readonly<BoardFirmware> {
  return BOARDS[target];
}

/** Every board's firmware facts, in page order. */
export const BOARD_FIRMWARE: readonly (Readonly<BoardFirmware> & {target: PinnedTarget})[] = (
  Object.keys(BOARDS) as PinnedTarget[]
).map((target) => ({target, ...BOARDS[target]}));

// ---------------------------------------------------------------------------
// PINNED: one line per board. null = not published.
// ---------------------------------------------------------------------------
export const PINNED: Readonly<Record<PinnedTarget, FirmwarePin | null>> = {
  OPENFC_LITE_RP2350B: LITE_PIN,
  OPENFC_LITE_MINI_RP2350A: MINI_PIN,
  OPENESC_20_F421: null,
  OPENESC_30X30: null,
};

/**
 * Turn a pin (or null) into a manifest entry. A null pin gives a placeholder;
 * a non-null pin is marked published, but the page still only offers it if
 * isPublished() accepts every field.
 */
export function pinToRelease(target: PinnedTarget, pin: FirmwarePin | null): FirmwareRelease {
  const b: BoardFirmware = BOARDS[target];
  const firmware = `${b.family} (${pin?.source?.buildTarget ?? (b.qc ? target : b.shipped.target)})`;
  if (!pin) {
    return {
      target,
      kind: b.kind,
      version: 'not published',
      firmware,
      channel: b.channelWhileUnpinned,
      released: '',
      url: null,
      size: 0,
      sha256: PLACEHOLDER_SHA256,
      published: false,
      notes: b.advice,
    };
  }
  return {
    target,
    kind: b.kind,
    version: pin.version,
    firmware,
    channel: pin.channel,
    released: '',
    url: pin.url,
    size: pin.size,
    sha256: pin.sha256,
    published: true,
    ...(pin.source ? {source: pin.source} : {}),
  };
}

/** The manifest: PINNED, one entry per board. */
export const FIRMWARE_MANIFEST: readonly FirmwareRelease[] = (Object.keys(PINNED) as PinnedTarget[]).map((t) =>
  pinToRelease(t, PINNED[t]),
);

export function releasesFor(target: string): FirmwareRelease[] {
  return FIRMWARE_MANIFEST.filter((r) => r.target === target);
}

/** Whether the manifest offers a file for this target. */
export function targetPublished(target: string): boolean {
  return FIRMWARE_MANIFEST.some((r) => r.target === target && isPublished(r));
}

// ---------------------------------------------------------------------------
// GET /api/firmware.json: BOARDS and PINNED, read-only.
// ---------------------------------------------------------------------------

export type FirmwareFactsJson = {
  source: string;
  boards: {
    product: string;
    name: string;
    firmware: FirmwareFamily;
    shipped: ShippedBuild;
    published: {version: string; url: string; sha256: string} | null;
    upstream: {release: string; file: string; url: string} | null;
    advice: string;
  }[];
};

/** The firmware facts of every board, as /api/firmware.json serves them. `origin` makes same-origin file URLs absolute. */
export function firmwareFacts(origin: string): FirmwareFactsJson {
  return {
    source: `${origin}/guides/flash`,
    boards: BOARD_FIRMWARE.map((b) => {
      const release = FIRMWARE_MANIFEST.find((r) => r.target === b.target && isPublished(r));
      return {
        product: b.product,
        name: `${b.line} ${b.size}`,
        firmware: b.family,
        shipped: {version: b.shipped.version, target: b.shipped.target, bootloader: b.shipped.bootloader},
        published:
          release && release.url
            ? {version: bareVersion(b.family, release.version), url: new URL(release.url, origin).href, sha256: release.sha256}
            : null,
        upstream: b.upstream
          ? {
              release: `${b.upstream.family} ${b.upstream.firstVersion} or newer`,
              file: upstreamFileName(b.upstream),
              url: b.upstream.releasesUrl,
            }
          : null,
        advice: b.advice,
      };
    }),
  };
}
