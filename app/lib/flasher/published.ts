/**
 * Small read-only views of the firmware manifest for display: which PDP tier
 * has a published file, and the board card it opens on the firmware page.
 */

import readmeFirmware from '../../../content/firmware.json' with {type: 'json'};
import {FIRMWARE_MANIFEST} from './firmware-manifest.ts';
import {isPublished, type FirmwareRelease} from './manifest.ts';

/** PDP handle -> board size (leading digits of the tier, "20" for "20×20") -> manifest target. */
const PDP_TIER_TARGETS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  'openfc-lite': {'20': 'OPENFC_LITE_MINI_RP2350A', '30': 'OPENFC_LITE_RP2350B'},
  openesc: {'20': 'OPENESC_20_F421', '30': 'OPENESC_30X30'},
};

/** The manifest target behind a PDP tier, or null when the product/tier has no flasher target. */
export function tierFirmwareTarget(handle: string, tier: string): string | null {
  const size = /^(\d+)/.exec(tier.trim())?.[1];
  return (size && PDP_TIER_TARGETS[handle]?.[size]) || null;
}

/** True when that tier's firmware is published (isPublished) in the manifest (production by default). */
export function tierFirmwarePublished(
  handle: string,
  tier: string,
  manifest: readonly FirmwareRelease[] = FIRMWARE_MANIFEST,
): boolean {
  const target = tierFirmwareTarget(handle, tier);
  return !!target && manifest.some((r) => r.target === target && isPublished(r));
}

/** The /guides/flash board card (?board=) for a PDP tier, or null when the product has none. */
export function flashBoardKey(handle: string, tier: string): string | null {
  const size = /^(\d+)/.exec(tier.trim())?.[1];
  if (handle === 'openfc-lite') return size === '20' ? 'openfc-lite-mini' : size === '30' ? 'openfc-lite' : null;
  if (handle === 'openesc') return size === '20' ? 'openesc-20x20' : size === '30' ? 'openesc-30x30' : null;
  return null;
}

/** What other firmware does on that board, [name, status with links], from `### Other firmware` in its README. */
export function otherFirmware(handle: string, tier: string): string[][] {
  const key = flashBoardKey(handle, tier);
  const facts = key ? readmeFirmware[key as keyof typeof readmeFirmware] : undefined;
  return facts && 'other' in facts ? facts.other : [];
}
