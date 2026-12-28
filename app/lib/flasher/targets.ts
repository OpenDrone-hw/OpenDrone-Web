/**
 * The boards the firmware page and /api/firmware.json know. `target` is the
 * board's key here and in the manifest (firmware-manifest.ts).
 *
 * RP2354A = RP2350A die (QFN-60) + 2 MB stacked flash; RP2354B = RP2350B
 * (QFN-80) + 2 MB. Betaflight names the targets after the die (RP2350A/B).
 */

import {UF2_FAMILY} from './uf2.ts';

export type FlasherTarget = {
  /** Board key, e.g. OPENFC_LITE_MINI_RP2350A (the BOARD_NAME of its first build). */
  target: string;
  product: string;
  uf2Family: number;
  flashSize: number;
};

export const FLASHER_TARGETS: readonly FlasherTarget[] = [
  {
    target: 'OPENFC_LITE_MINI_RP2350A',
    product: 'openfc-lite-mini',
    uf2Family: UF2_FAMILY.RP2350_ARM_S,
    flashSize: 2 * 1024 * 1024,
  },
  {
    target: 'OPENFC_LITE_RP2350B',
    product: 'openfc-lite',
    uf2Family: UF2_FAMILY.RP2350_ARM_S,
    flashSize: 2 * 1024 * 1024,
  },
] as const;

export function targetByName(name: string): FlasherTarget | undefined {
  return FLASHER_TARGETS.find((t) => t.target === name);
}

/**
 * ESC targets (AM32). `firmwareName` is AM32's FILE_NAME, the name the ESC
 * reports and the release file carries. Both sizes ship the same image, so
 * `OPENESC_30X30` is a key of ours only. What they ship and which upstream file
 * fits: firmware-manifest.ts BOARDS.
 */
export type EscTarget = {
  target: string;
  firmwareName: string;
  product: string;
};

export const ESC_TARGETS: readonly EscTarget[] = [
  {
    target: 'OPENESC_20_F421',
    firmwareName: 'OPENESC_20_F421',
    product: 'openesc-20x20',
  },
  {
    target: 'OPENESC_30X30',
    firmwareName: 'OPENESC_20_F421',
    product: 'openesc-30x30',
  },
] as const;
