/**
 * Firmware release manifest: types, availability rules and file integrity.
 *
 * The manifest is PINNED: it is compiled into the page from
 * firmware-manifest.ts, so a firmware file can only be offered if a reviewed
 * commit put its URL, size and SHA-256 there. Each file is fetched only from
 * an allowlisted release URL (FIRMWARE_URL_ALLOWLIST), hashed with
 * crypto.subtle (SHA-256) and compared before it is parsed or handed to the
 * user.
 *
 * Placeholders: an entry with `published: false`, a URL that is not on the
 * allowlist, a size that is not a positive integer, or a SHA-256 that is not
 * 64 lowercase hex characters is a placeholder. A placeholder is never
 * fetched, never passes verification, and the page says "firmware not
 * published yet".
 *
 * Pure module (WebCrypto only), so it runs under `node --test`.
 */

export type FirmwareKind = 'betaflight-uf2' | 'am32-hex';

/** GPL source for a pinned build: the exact firmware and config commits. */
export type FirmwareSource = {firmwareUrl: string; configUrl: string; configRef: string; buildTarget: string};

export type FirmwareRelease = {
  /** Allowlisted target name (Betaflight target or AM32 FILE_NAME). */
  target: string;
  kind: FirmwareKind;
  version: string;
  firmware: string;
  /** Release channel. Anything but 'stable' is labelled as a pre-release on /flash (F11). */
  channel: 'stable' | 'beta' | 'alpha';
  released: string;
  /** Allowlisted release-asset URL (isAllowedFirmwareUrl), or null while not pinned. */
  url: string | null;
  size: number;
  sha256: string;
  /** True only for an entry built from a non-null pin (firmware-manifest.ts PINNED). */
  published: boolean;
  /** GPL source links for this build. */
  source?: FirmwareSource;
  notes?: string;
};

/** Marker for hashes that do not exist yet. Can never equal a hex digest. */
export const PLACEHOLDER_SHA256 = 'PLACEHOLDER-NOT-PUBLISHED';

export class ManifestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ManifestError';
  }
}

/** Thrown for placeholder entries; the page shows "firmware not published yet". */
export class FirmwareNotPublishedError extends ManifestError {
  constructor(release: FirmwareRelease) {
    super(`Firmware not published yet: ${release.target} ${release.version} has no verified release file.`);
    this.name = 'FirmwareNotPublishedError';
  }
}

const SHA256_RE = /^[0-9a-f]{64}$/;
const MAX_FILE = 4 * 1024 * 1024;

/**
 * Where pinned firmware may come from. Only GitHub release assets of the
 * OpenDrone-hw organisation: https://github.com/OpenDrone-hw/<repo>/releases/download/<tag>/<file>.
 * Add another host only as an explicit entry here, in a reviewed PR.
 * NOTE: the site CSP (app/lib/csp.ts connect-src) must allow the host, and
 * the host must answer a browser fetch with CORS, before a pin can download.
 */
export const FIRMWARE_URL_ALLOWLIST: readonly {host: string; path: RegExp}[] = [
  {host: 'github.com', path: /^\/OpenDrone-hw\/[A-Za-z0-9._-]+\/releases\/download\/[A-Za-z0-9._+-]+\/[A-Za-z0-9._+-]+$/},
];

/** Structural URL check: https, allowlisted host + path, no credentials, port, query, fragment or dot segments. */
export function isAllowedFirmwareUrl(raw: unknown): raw is string {
  if (typeof raw !== 'string' || !raw.startsWith('https://')) return false;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  if (u.protocol !== 'https:' || u.username || u.password || u.port || u.search || u.hash) return false;
  if (u.href !== raw) return false; // no normalisation tricks (case, dot segments, encodings)
  if (u.pathname.split('/').some((seg) => seg === '.' || seg === '..')) return false;
  return FIRMWARE_URL_ALLOWLIST.some((a) => u.hostname === a.host && a.path.test(u.pathname));
}

/**
 * Published same-origin files: a relative path /firmware/<board>/<file>,
 * shipped in public/firmware/ (Workers assets). Covered by connect-src 'self';
 * resolveUrl also checks the resolved origin equals the page's.
 */
export function isSameOriginFirmwareUrl(raw: unknown): raw is string {
  return typeof raw === 'string' && /^\/firmware\/[a-z0-9-]+\/[A-Za-z0-9][A-Za-z0-9._+-]*$/.test(raw);
}

const urlOk = (raw: unknown): raw is string => isAllowedFirmwareUrl(raw) || isSameOriginFirmwareUrl(raw);

/** True only for a complete, published entry. Everything else is a placeholder. */
export function isPublished(r: FirmwareRelease): r is FirmwareRelease & {url: string} {
  return (
    r.published === true &&
    urlOk(r.url) &&
    typeof r.version === 'string' &&
    r.version.trim().length > 0 &&
    (r.channel === 'stable' || r.channel === 'beta' || r.channel === 'alpha') &&
    Number.isInteger(r.size) &&
    r.size > 0 &&
    r.size <= MAX_FILE &&
    SHA256_RE.test(r.sha256)
  );
}

function hex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Copy into a fresh ArrayBuffer-backed view, which WebCrypto's BufferSource typing wants. */
function buf(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(new ArrayBuffer(bytes.length));
  out.set(bytes);
  return out;
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', buf(bytes))));
}

/** Check bytes against a manifest entry. Placeholders always fail. */
export async function verifyFirmwareBytes(release: FirmwareRelease, bytes: Uint8Array): Promise<string> {
  if (!isPublished(release)) throw new FirmwareNotPublishedError(release);
  if (bytes.length !== release.size) throw new ManifestError(`Firmware size ${bytes.length} does not match the pinned size (${release.size}).`);
  const digest = await sha256Hex(bytes);
  if (digest !== release.sha256) throw new ManifestError('Firmware checksum does not match the pinned SHA-256.');
  return digest;
}

/** Allowlisted https URL, or a published same-origin /firmware/ path. */
function resolveUrl(raw: string, baseUrl: string): URL {
  if (isSameOriginFirmwareUrl(raw)) {
    const base = new URL(baseUrl);
    const u = new URL(raw, base);
    if (u.origin !== base.origin) throw new ManifestError('Firmware must come from the same origin as this page.');
    return u;
  }
  const u = new URL(raw, baseUrl);
  if (!isAllowedFirmwareUrl(u.href)) throw new ManifestError('Firmware URL is not an allowlisted release URL.');
  return u;
}

async function download(url: URL, fetcher: typeof fetch): Promise<Uint8Array> {
  const res = await fetcher(url.toString(), {cache: 'no-store'});
  if (!res.ok) throw new ManifestError(`Firmware download failed (HTTP ${res.status}).`);
  return new Uint8Array(await res.arrayBuffer());
}

/** Download a release file (allowlisted URL only) and verify it. Placeholders are never fetched. */
export async function fetchVerifiedFirmware(
  release: FirmwareRelease,
  baseUrl: string,
  fetcher: typeof fetch = fetch,
): Promise<{bytes: Uint8Array; sha256: string}> {
  if (!isPublished(release)) throw new FirmwareNotPublishedError(release);
  const bytes = await download(resolveUrl(release.url, baseUrl), fetcher);
  return {bytes, sha256: await verifyFirmwareBytes(release, bytes)};
}

export function releaseFileName(r: FirmwareRelease): string {
  const ext = r.kind === 'am32-hex' ? 'hex' : 'uf2';
  return r.url?.split('/').pop() ?? `${r.target}-${r.version}.${ext}`;
}
