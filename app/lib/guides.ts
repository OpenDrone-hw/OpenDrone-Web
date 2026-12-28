/**
 * The guides of /guides: one page per job, two pages in all. Update Betaflight on
 * an OpenFC Lite (/guides/flash) and change the settings of an OpenESC
 * (/guides/openesc). The frame build guides are PDFs (guides._index.tsx).
 *
 * A guide is data, not free prose: numbered steps, each with what the reader
 * sees when it worked, and a list of things that can go wrong. The routes render
 * that shape and derive the HowTo JSON-LD from it, so the visible steps and the
 * structured data can never disagree. The words stand in `content/guides/<page>.json`.
 *
 * Strings use the site's inline markup (`app/lib/rich-text.ts`: `[label](/path)`,
 * `**strong**`, `*em*`) plus backticks for code. Firmware versions and board names
 * are `{{tokens}}` filled from the pinned manifest (firmware-manifest.ts), so the
 * guides and the download cannot disagree.
 *
 * Pure module (no `~/` imports, no Vite globals) so `node --test` can load it.
 */

import flashJson from '../../content/guides/flash.json' with {type: 'json'};
import openescJson from '../../content/guides/openesc.json' with {type: 'json'};
import {boardFirmware, LITE_PIN, MINI_PIN, publishedBuild} from './flasher/firmware-manifest.ts';
import {FLASH_PATH} from './flash-path.ts';

export type GuideStep = {
  title: string;
  /** What to do, one string per paragraph. */
  text: string[];
  /** A literal line to type, shown in a code box with a copy button. */
  code?: string;
  /** What the reader sees when the step worked. */
  see?: string;
  /** What to do when that did not happen, with the BOOT button photos of both sizes. */
  noDrive?: string;
};

export type Trouble = {
  problem: string;
  /** What to do, one string per paragraph. */
  fix: string[];
  code?: string;
  /** Show the table of board names and manufacturer IDs with this answer. */
  names?: true;
};

export type Guide = {
  path: string;
  /** The board and firmware the guide is for, e.g. "OpenFC Lite, Betaflight 2026.6.3". */
  sub: string;
  /** The H1 and HowTo name. */
  title: string;
  /** Meta description, 70 to 160 characters. */
  description: string;
  lead: string[];
  /** What the reader needs on the desk. Also emitted as HowTo `tool`. */
  need: string[];
  safety: string;
  steps: GuideStep[];
  trouble: Trouble[];
};

/** The board names Betaflight reports (`version` in the CLI) for the published builds. */
export const LITE_TARGET = publishedBuild(LITE_PIN, 'OPENFC_LITE_RP2350B').target;
export const MINI_TARGET = publishedBuild(MINI_PIN, 'OPENFC_LITE_MINI_RP2350A').target;
/** The Betaflight version of the published builds, e.g. "2026.6.3". */
export const FC_VERSION = publishedBuild(LITE_PIN, 'OPENFC_LITE_RP2350B').version;
/** What every OpenESC ships with (firmware-manifest.ts BOARDS); both sizes run the same image. */
export const ESC_FIRMWARE = `AM32 ${boardFirmware('OPENESC_20_F421').shipped.version}`;
/** What am32.ca shows for every motor, on both sizes: the name and version compiled into that build. */
export const {target: ESC_NAME, version: ESC_VERSION} = boardFirmware('OPENESC_20_F421').shipped;
/** The names a board can report, for a backup or `version` that does not match. */
export const BOARD_NAMES = [
  {size: '30x30', from: 'Our file', name: LITE_TARGET, maker: 'ODRO'},
  {size: '30x30', from: 'Older backups', name: 'OPENFC_LITE_RP2350B', maker: 'OPDR'},
  {size: '20x20', from: 'Our file', name: MINI_TARGET, maker: 'OPDR'},
  {size: '20x20', from: "Betaflight's own config", name: 'OPENFC_LITE_MINI', maker: 'ODRO'},
] as const;

const TOKENS: Record<string, string> = {
  betaflight_version: FC_VERSION,
  board_30: LITE_TARGET,
  board_20: MINI_TARGET,
  esc_firmware: ESC_FIRMWARE,
  esc_name: ESC_NAME,
  esc_version: ESC_VERSION,
};

/** A guide file with its tokens filled; an unknown token stays as written, so a typo shows on the page. */
function guide(file: object, path: string): Guide {
  const words = JSON.parse(JSON.stringify(file), (_key, value: unknown) =>
    typeof value === 'string' ? value.replace(/\{\{(\w+)\}\}/g, (match, name: string) => TOKENS[name] ?? match) : value,
  ) as Omit<Guide, 'path'>;
  return {...words, path};
}

export const OPENFC_GUIDE: Guide = guide(flashJson, FLASH_PATH);
export const OPENESC_GUIDE: Guide = guide(openescJson, '/guides/openesc');

export const GUIDES: readonly Guide[] = [OPENFC_GUIDE, OPENESC_GUIDE];

/** Every guide URL, index first. Feeds the sitemap. */
export function guidePaths(): string[] {
  return ['/guides', ...GUIDES.map((g) => g.path)];
}

/** The eight step pages the guides used to be, and where each one's content is now. */
const OLD_PAGES: Record<string, Record<string, string>> = {
  'flash-openfc': {
    'boot-mode': `${FLASH_PATH}#step-2`,
    flash: FLASH_PATH,
    verify: `${FLASH_PATH}#step-5`,
    recovery: `${FLASH_PATH}#trouble`,
  },
  'flash-openesc': {
    connect: '/guides/openesc',
    flash: '/guides/openesc#step-5',
    verify: '/guides/openesc#step-6',
    recovery: '/guides/openesc#trouble',
  },
};

/** The redirect target of an old guide URL, or null when there never was one. */
export function oldGuideTarget(family: string, step?: string): string | null {
  const pages = Object.hasOwn(OLD_PAGES, family) ? OLD_PAGES[family] : null;
  if (!pages) return null;
  if (step === undefined) return Object.values(pages)[0].split('#')[0];
  return Object.hasOwn(pages, step) ? pages[step] : null;
}

/** Guide markup down to plain text, for JSON-LD and anything else that is not HTML. */
export function plainText(value: string): string {
  return value
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1');
}

/** schema.org HowTo for one guide. `origin` is the canonical site origin. */
export function buildHowToJsonLd(guide: Guide, origin: string) {
  const url = `${origin}${guide.path}`;
  return {
    '@context': 'https://schema.org',
    '@type': 'HowTo',
    name: guide.title,
    description: guide.description,
    url,
    inLanguage: 'en',
    tool: guide.need.map((name) => ({'@type': 'HowToTool', name})),
    step: guide.steps.map((s, i) => ({
      '@type': 'HowToStep',
      position: i + 1,
      name: plainText(s.title),
      text: plainText([...s.text, ...(s.see ? [`You see: ${s.see}`] : []), s.noDrive ?? ''].join(' ').trim()),
      url: `${url}#step-${i + 1}`,
    })),
  };
}

/** JSON for a `<script type="application/ld+json">`, safe against `</script>` in a string. */
export function jsonLd(value: unknown): string {
  return JSON.stringify(value).replace(/</g, String.raw`\u003c`);
}
