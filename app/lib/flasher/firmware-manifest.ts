/**
 * PINNED firmware manifest for the web flasher (/flash).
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
 * Every firmware fact a customer or support agent needs per board (family,
 * the build boards ship with, the matching upstream file, advice) lives in
 * BOARDS below, once. /guides/flash, the guides and GET /api/firmware.json read
 * it from here (firmwareFacts()); do not restate a version or target elsewhere.
 */

import {
  isPublished,
  PLACEHOLDER_SHA256,
  type FirmwareKind,
  type FirmwareRelease,
  type FirmwareSource,
  type PinnedAsset,
} from './manifest.ts';
import {stagingBenchEnabled} from './staging.ts';
import {ESC_TARGETS, FLASHER_TARGETS} from './targets.ts';

export type FirmwareChannel = FirmwareRelease['channel'];

/** One pinned release asset. */
export type FirmwarePin = {
  version: string;
  url: string;
  sha256: string;
  size: number;
  channel: FirmwareChannel;
  /** Overrides the board's file kind (the staging ESC app is a raw .bin). */
  kind?: FirmwareKind;
  /** AM32: the pinned EEPROM v4 defaults written after the app. */
  eepromDefaults?: PinnedAsset;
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
 * Neither SHA has one-button evidence (DIRECT_INSTALL_VERIFIED), so the page
 * offers the verified download and copy method.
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
 * board reports over MSP_BOARD_INFO while that build runs (the flasher's
 * identity check, fcIdentities).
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

/**
 * Both OpenESC sizes ship the same image: AM32 2.21 from the OpenDrone AM32
 * fork, target OPENESC_20_F421 (the name slot cannot tell the sizes apart), on
 * bootloader F421 PB4 V17 with EEPROM v4 defaults (testing Records/qc/esc-qc.csv).
 * Upstream AM32 has OPENESC_20_F421 and OPENESC_30_F421 from 2.22 on, with the
 * same settings under two names:
 * https://github.com/am32-firmware/AM32/blob/v2.22/Inc/targets.h#L2239-L2257
 * am32.ca only offers an ESC the file with the name it reports, so both sizes
 * update with OPENESC_20_F421.
 */
const ESC_SHIPPED_VERSION = '2.21';
const ESC_BOOTLOADER = 'F421 PB4 V17';
const AM32_RELEASES = 'https://github.com/am32-firmware/AM32/releases';

function escBoard(target: string, line: string, size: string): BoardFirmware {
  const esc = escTarget(target);
  const upstream: UpstreamBuild = {family: 'AM32', firstVersion: '2.22', target: esc.firmwareName, releasesUrl: AM32_RELEASES};
  return {
    kind: 'am32-hex',
    family: 'AM32',
    product: esc.product,
    line,
    size,
    channelWhileUnpinned: 'stable',
    shipped: {version: ESC_SHIPPED_VERSION, target: esc.firmwareName, bootloader: ESC_BOOTLOADER},
    upstream,
    advice: `A working board needs no flashing: keep AM32 ${ESC_SHIPPED_VERSION} and change settings on am32.ca. To update, use ${upstreamFileName(upstream)} from AM32 ${upstream.firstVersion} or newer, never a generic AT32 target.`,
  };
}

/** AM32 release asset name, with <version> where the release number goes. */
export function upstreamFileName(u: UpstreamBuild): string {
  return `${u.family}_${u.target}_<version>.hex`;
}

const BOARDS = {
  OPENFC_LITE_RP2350B: fcBoard('OPENFC_LITE_RP2350B', 'OpenFC Lite', '30×30', LITE_QC, LITE_PIN),
  OPENFC_LITE_MINI_RP2350A: fcBoard('OPENFC_LITE_MINI_RP2350A', 'OpenFC Lite', '20×20', MINI_QC, MINI_PIN),
  OPENESC_20_F421: escBoard('OPENESC_20_F421', 'OpenESC', '20×20'),
  OPENESC_30X30: escBoard('OPENESC_30X30', 'OpenESC', '30×30'),
} as const satisfies Record<string, BoardFirmware>;

export type PinnedTarget = keyof typeof BOARDS;

/** A Betaflight identity a board reports over MSP_BOARD_INFO and compiles into its image. */
export type FcIdentity = {boardName: string; manufacturerId: string};

/**
 * Every identity an OpenFC board can have: one per build it passed QC with (the
 * published and staging files are QC builds, firmware-facts.test.ts). Empty for
 * anything else, so the flasher's checks fail closed.
 */
export function fcIdentities(target: string): readonly FcIdentity[] {
  const qc = Object.hasOwn(BOARDS, target) ? (BOARDS[target as PinnedTarget] as BoardFirmware).qc : undefined;
  return (qc ?? []).map((q) => ({boardName: q.target, manufacturerId: q.manufacturerId}));
}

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
    kind: pin.kind ?? b.kind,
    version: pin.version,
    firmware,
    channel: pin.channel,
    released: '',
    url: pin.url,
    size: pin.size,
    sha256: pin.sha256,
    published: true,
    ...(pin.eepromDefaults ? {eepromDefaults: pin.eepromDefaults} : {}),
    ...(pin.source ? {source: pin.source} : {}),
  };
}

/**
 * STAGING bench files, fetched from the page's own origin under
 * /firmware-staging/. They are NOT static assets (review 3, F1/F2): the bench
 * Worker serves them from a local R2 binding behind the staging basic auth
 * (staging-serve.ts, wrangler.bench.toml); the build fails if
 * public/firmware-staging/ exists. Source copies live in .firmware-staging/
 * (git-ignored). Used ONLY while stagingBenchEnabled() (staging.ts); otherwise
 * they do not exist for the page. The GitHub draft releases cannot be created yet.
 * Lite and Mini are the same d593400 + cfg a2b6666 build for their own targets
 * (the batch-1 QC images). OpenESC-30x30 pins the 20x20 files: its QC flashed
 * the same images (esc-qc.csv 2026-10-31).
 */
const STAGING_ESC_AM32_2_21: FirmwarePin = {
  version: '2.21',
  url: '/firmware-staging/OpenESC-20x20_AM32_OPENESC_20_F421_2.21.bin',
  sha256: '24ed68c8d0e6eb3b9f0f0cd3713cb08397a805cf9a2450d9254d818c457c3b66',
  size: 27648,
  channel: 'alpha',
  kind: 'am32-bin',
  eepromDefaults: {
    url: '/firmware-staging/OpenESC-20x20_AM32_EEPROM_DEFAULT_v4.bin',
    sha256: '8e5cd69bc32e07154e9866ca737ee53a9d5b134059934fbfd9c3df664e2b1fa6',
    size: 192,
  },
};

export const STAGING_PINNED: Readonly<Partial<Record<PinnedTarget, FirmwarePin>>> = {
  OPENFC_LITE_RP2350B: {
    version: '2026.12.0-alpha (d593400 + cfg a2b6666)',
    url: '/firmware-staging/OpenFC-Lite_betaflight-2026.12.0-alpha-d593400_cfg-a2b6666_OPENFC_LITE_RP2350B.uf2',
    sha256: 'cf94838a4207f89c196ff3ba5c4e0136eb6e9920eb68033876b90c0b6f4b4196',
    size: 899584,
    channel: 'alpha',
  },
  OPENFC_LITE_MINI_RP2350A: {
    version: '2026.12.0-alpha (d593400 + cfg a2b6666)',
    url: '/firmware-staging/OpenFC-Lite-Mini_betaflight-2026.12.0-alpha-d593400_cfg-a2b6666_OPENFC_LITE_MINI_RP2350A.uf2',
    sha256: '75dca15360c94c168b6fb81c58ae4ebb0432be64155e6e2afdbf4197288ea457',
    size: 897536,
    channel: 'alpha',
  },
  OPENESC_20_F421: STAGING_ESC_AM32_2_21,
  OPENESC_30X30: STAGING_ESC_AM32_2_21,
};

/** Every file name the staging route may serve: the file names in STAGING_PINNED (apps and EEPROM defaults), nothing else. */
export const STAGING_FILE_NAMES: ReadonlySet<string> = new Set(
  Object.values(STAGING_PINNED).flatMap((pin) =>
    [pin.url, pin.eepromDefaults?.url].flatMap((u) => (u?.startsWith('/firmware-staging/') ? [u.slice('/firmware-staging/'.length)] : [])),
  ),
);

/** The production manifest: PINNED only. Never includes a staging entry. */
export const FIRMWARE_MANIFEST: readonly FirmwareRelease[] = (Object.keys(PINNED) as PinnedTarget[]).map((t) =>
  pinToRelease(t, PINNED[t]),
);

/** The manifest the page uses: PINNED, with the staging bench entries replacing it only while the switch is on. */
export function currentManifest(): readonly FirmwareRelease[] {
  if (!stagingBenchEnabled()) return FIRMWARE_MANIFEST;
  return (Object.keys(PINNED) as PinnedTarget[]).map((t) => pinToRelease(t, STAGING_PINNED[t] ?? PINNED[t]));
}

export function releasesFor(target: string): FirmwareRelease[] {
  return currentManifest().filter((r) => r.target === target);
}

/** Whether the production manifest offers a file for this target (staging never counts). */
export function targetPublished(target: string): boolean {
  return FIRMWARE_MANIFEST.some((r) => r.target === target && isPublished(r));
}

// ---------------------------------------------------------------------------
// GET /api/firmware.json: BOARDS and the production PINNED, read-only.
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
