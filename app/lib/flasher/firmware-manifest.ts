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
 * Status (2026-12-04):
 *   - OpenFC Lite 30x30 and 20x20: PINNED, same-origin, Betaflight 2026.6.3 with
 *     the images that passed FC QC (LITE_PIN: ODRO OPENFC_LITE; MINI_PIN: OPDR
 *     OPENFC_LITE_MINI_RP2350A).
 *     Download and copy only: no one-button evidence for these SHAs yet.
 *   - OpenESC 20x20 and 30x30: no public AM32 build. Both sizes ship AM32 2.21
 *     OPENESC_20_F421 (QC record); there is no OPENESC_30 AM32 target.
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

/** Fixed facts per board; the pin carries everything that changes per release. */
type BoardFirmware = {kind: FirmwareKind; firmware: string; channelWhileUnpinned: FirmwareChannel; notes: string};

const BOARDS = {
  OPENFC_LITE_RP2350B: {
    kind: 'betaflight-uf2',
    firmware: 'Betaflight (OPENFC_LITE_RP2350B)',
    channelWhileUnpinned: 'alpha',
    notes: 'Betaflight 2026.6.3, ODRO target OPENFC_LITE.',
  },
  OPENFC_LITE_MINI_RP2350A: {
    kind: 'betaflight-uf2',
    firmware: 'Betaflight (OPENFC_LITE_MINI_RP2350A)',
    channelWhileUnpinned: 'alpha',
    notes: 'Betaflight 2026.6.3, OPDR target OPENFC_LITE_MINI_RP2350A.',
  },
  OPENESC_20_F421: {
    kind: 'am32-hex',
    firmware: 'AM32 (OpenDrone fork, OPENESC_20_F421)',
    channelWhileUnpinned: 'stable',
    notes: 'No public AM32 build for OpenESC-20x20 yet.',
  },
  OPENESC_30X30: {
    kind: 'am32-hex',
    firmware: 'AM32 (OpenDrone fork, OPENESC_20_F421, same image as the 20x20)',
    channelWhileUnpinned: 'stable',
    notes: 'No public AM32 build for OpenESC-30x30 yet.',
  },
} as const satisfies Record<string, BoardFirmware>;

export type PinnedTarget = keyof typeof BOARDS;

// ---------------------------------------------------------------------------
// PINNED: one line per board. null = not published.
// ---------------------------------------------------------------------------
/**
 * OpenFC Lite 30x30 and 20x20: the exact images that passed FC QC
 * (testing Records/qc/fc-qc.csv, 8 passes each). Betaflight 2026.6.3,
 * OPTIONS="USE_MAG USE_BARO".
 *   - 30x30: OpenDrone-hw opendrone/2026.6 d6939ca + the ODRO target of the
 *     upstream config PR (betaflight/config#1284, OPENFC_LITE, config 3b9d568).
 *   - 20x20: f5f05a4 + OPDR config 673b338, target OPENFC_LITE_MINI_RP2350A
 *     (the build the Mini passed QC with; the ODRO Mini build was never QC'd).
 * The release policy is
 * OpenDrone .github RELEASES.md "Firmware": a target not yet in an upstream
 * release ships as that release's tag built with the board's target files.
 * Channel beta: a Betaflight release built with a board target that is not
 * upstream yet. Neither SHA has one-button evidence (DIRECT_INSTALL_VERIFIED), so the page
 * offers the verified download and the copy method.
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
  if (!pin) {
    return {
      target,
      kind: b.kind,
      version: 'not published',
      firmware: b.firmware,
      channel: b.channelWhileUnpinned,
      released: '',
      url: null,
      size: 0,
      sha256: PLACEHOLDER_SHA256,
      published: false,
      notes: b.notes,
    };
  }
  return {
    target,
    kind: pin.kind ?? b.kind,
    version: pin.version,
    firmware: b.firmware,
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
