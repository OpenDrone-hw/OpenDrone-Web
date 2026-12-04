/**
 * The verified flight controller download behind /guides/flash: fetch the
 * pinned file, check its size and SHA-256 against the manifest, parse it as a
 * UF2 for the board's chip and flash size, and check the Betaflight board name
 * compiled into it. Only then is it handed to the user.
 *
 * The board name check knows that `OPENFC_LITE` is a prefix of
 * `OPENFC_LITE_MINI`: the 30x30 image must contain its own name and must not
 * contain the 20x20 name.
 *
 * Pure module (WebCrypto only), so it runs under `node --test`.
 */

import {fetchVerifiedFirmware, isPublished, releaseFileName, type FirmwareRelease} from './manifest.ts';
import {releasesFor} from './firmware-manifest.ts';
import {targetByName, FLASHER_TARGETS} from './targets.ts';
import {imageContainsAscii, parseUf2} from './uf2.ts';

export type FcDownload = {bytes: Uint8Array; sha256: string; fileName: string; release: FirmwareRelease};

/** The published release for a manifest target, or null. */
export function publishedRelease(target: string): FirmwareRelease | null {
  return releasesFor(target).find(isPublished) ?? null;
}

/** Board names compiled into an image that belong to another OpenFC build than `buildTarget`. */
export function foreignBoardNames(contains: (name: string) => boolean, buildTarget: string): string[] {
  const others = new Set<string>();
  for (const t of FLASHER_TARGETS) {
    others.add(t.target);
  }
  for (const r of releasesFor('OPENFC_LITE_RP2350B').concat(releasesFor('OPENFC_LITE_MINI_RP2350A'))) {
    if (r.source?.buildTarget) others.add(r.source.buildTarget);
  }
  others.delete(buildTarget);
  // A longer name that starts with ours (OPENFC_LITE_MINI for OPENFC_LITE) is foreign; a shorter prefix of ours is not.
  return [...others].filter((n) => !buildTarget.startsWith(n) && contains(n));
}

/** Download and check a release for a board slot. Exported so tests can hand it a forged pin. */
export async function checkFcRelease(
  target: string,
  release: FirmwareRelease | null,
  baseUrl: string,
  fetcher: typeof fetch = fetch,
): Promise<FcDownload> {
  const board = targetByName(target);
  if (!board || !release) throw new Error('No firmware is published for this board.');
  const {bytes, sha256} = await fetchVerifiedFirmware(release, baseUrl, fetcher);
  const image = parseUf2(bytes, {familyId: board.uf2Family, flashSize: board.flashSize});
  const name = release.source?.buildTarget ?? target;
  const contains = (n: string) => imageContainsAscii(image, n);
  if (!contains(name)) throw new Error(`The file does not name the board ${name}. Not saved.`);
  const foreign = foreignBoardNames(contains, name);
  if (foreign.length) throw new Error(`The file names another board (${foreign.join(', ')}). Not saved.`);
  return {bytes, sha256, fileName: releaseFileName(release), release};
}

/** Download and check the firmware for a board slot (OPENFC_LITE_RP2350B or OPENFC_LITE_MINI_RP2350A). */
export function downloadFcFirmware(target: string, baseUrl: string, fetcher: typeof fetch = fetch): Promise<FcDownload> {
  return checkFcRelease(target, publishedRelease(target), baseUrl, fetcher);
}
