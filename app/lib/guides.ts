/**
 * The guides of /guides: one page per job, two pages in all. Update Betaflight on
 * an OpenFC Lite (/guides/flash) and change the settings of an OpenESC
 * (/guides/openesc). The frame build guides are PDFs (guides._index.tsx).
 *
 * A guide is data, not free prose: numbered steps, each with what the reader
 * sees when it worked, and a list of things that can go wrong. The routes render
 * that shape and derive the HowTo JSON-LD from it, so the visible steps and the
 * structured data can never disagree.
 *
 * Strings use the site's inline markup (`app/lib/rich-text.ts`: `[label](/path)`,
 * `**strong**`, `*em*`) plus backticks for code. Firmware versions come from the
 * pinned manifest (firmware-manifest.ts), so the guides and the download cannot
 * disagree.
 *
 * Pure module (no `~/` imports, no Vite globals) so `node --test` can load it.
 */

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
export const ESC_UPDATE_NOTE = `No. You can change settings without updating the firmware. Keep the ${ESC_FIRMWARE} build your board came with. If you do flash, leave "Ignore current mcu layout" off.`;

const UDEV = `# /etc/udev/rules.d/99-rp2350-bootsel.rules
SUBSYSTEM=="usb", ATTRS{idVendor}=="2e8a", ATTRS{idProduct}=="000f", MODE="0660", TAG+="uaccess"

sudo udevadm control --reload-rules && sudo udevadm trigger`;

/** The names a board can report, for a backup or `version` that does not match. */
export const BOARD_NAMES = [
  {size: '30x30', from: 'Our file', name: LITE_TARGET, maker: 'ODRO'},
  {size: '30x30', from: 'Older backups', name: 'OPENFC_LITE_RP2350B', maker: 'OPDR'},
  {size: '20x20', from: 'Our file', name: MINI_TARGET, maker: 'OPDR'},
  {size: '20x20', from: "Betaflight's own config", name: 'OPENFC_LITE_MINI', maker: 'ODRO'},
] as const;

const STUCK: Trouble = {
  problem: 'Still stuck',
  fix: ['Open a [support ticket](/support) and tell us which board you have, what you tried and what you saw. Or ask on our [Discord](@discord).'],
};

export const OPENFC_GUIDE: Guide = {
  path: FLASH_PATH,
  title: 'Update Betaflight',
  sub: `OpenFC Lite, Betaflight ${FC_VERSION}`,
  description: `Update an OpenFC Lite 20x20 or 30x30 to Betaflight ${FC_VERSION}: back up your settings, copy one file onto the board over USB, put your settings back.`,
  lead: [
    'Pick your board. Not sure which size you have? Measure between two mounting holes: 20 mm or 30.5 mm.',
    'The update wipes your settings, so back them up in step 1.',
  ],
  need: [
    'A computer with Windows, macOS or Linux',
    'A USB-C cable that carries data. Many only charge',
    'A charged battery, and the board connected to your ESC',
    'About five minutes',
  ],
  safety: 'Take all four props off first. **Always plug in the battery before USB.** On a board before rev3.4, plugging in USB without a battery can break the voltage regulators. The revision is printed on the side with the USB socket, for example `REV3.3`. Unplug the battery as soon as you are done.',
  steps: [
    {
      title: 'Back up your settings',
      text: [
        'Plug in the battery, then USB. Open [Betaflight Configurator](https://app.betaflight.com) in Chrome or Edge and click **Connect**. In the **CLI** tab, type `diff all`, press Enter and click **Save to File**.',
        'New board? Connect and open the **CLI** the same way, and skip the backup.',
      ],
      code: 'diff all',
      see: 'A text file with your settings in your downloads folder.',
    },
    {
      title: 'Put the board in boot mode',
      text: [
        'Still in the CLI, type `bl rom` and press Enter. The board stops running Betaflight and shows up on your computer as a USB drive called **RP2350**.',
      ],
      code: 'bl rom',
      see: 'A drive called **RP2350** with `INDEX.HTM` and `INFO_UF2.TXT` on it.',
      noDrive: '**No drive?** Unplug USB and the battery and wait five seconds. Hold the BOOT button, plug in the battery and let go. Then plug in USB.',
    },
    {
      title: 'Copy the file onto the drive',
      text: ['Drag the `.uf2` file you downloaded onto the RP2350 drive. Leave the cable and the battery in until the drive disappears by itself.'],
      see: 'After a few seconds the drive is gone and the board restarts. A "disk not ejected" warning is normal.',
    },
    {
      title: 'Put your settings back',
      text: [
        'Connect in Betaflight Configurator again, paste your backup into the CLI and type `save`. Only use a backup from this same board.',
        'If the board name or manufacturer ID changed between builds, leave out both the `board_name` and `manufacturer_id` lines.',
      ],
      see: 'The board restarts.',
    },
    {
      title: 'Check it before you fly',
      text: [
        'Type `version` in the CLI, then `diff`. Then check your receiver and your motor direction.',
      ],
      code: 'version',
      see: `Betaflight ${FC_VERSION} and \`${LITE_TARGET}\` on a 30x30 or \`${MINI_TARGET}\` on a 20x20. \`diff\` lists your ports, modes and rates.`,
    },
  ],
  trouble: [
    {
      problem: 'No RP2350 drive shows up',
      fix: [
        "Try another cable first, many only charge. Plug straight into the computer, not into a hub, and hold BOOT before the battery goes in.",
        'On Windows the drive is under This PC. On macOS it is in the Finder sidebar under Locations, and you have to click Allow if macOS asks about a new accessory. On Linux it is under `/media` or `/run/media`, and `lsusb` lists it as `2e8a:000f`.',
      ],
    },
    {
      problem: 'The board starts Betaflight instead of showing the drive',
      fix: ['It started normally. Unplug USB and the battery and wait five seconds. Hold BOOT first, then plug in the battery, and USB after that.'],
    },
    {
      problem: 'Is this drive really my flight controller?',
      fix: ["Open `INFO_UF2.TXT` on it. It says `Board-ID: RP2350`. If it doesn't, don't copy the firmware onto it."],
    },
    {
      problem: 'The cable came out, or the RP2350 drive comes back after the copy',
      fix: [
        "Your board isn't broken. Boot mode sits in the chip's ROM and no update touches it, so you can always start again.",
        'Unplug USB and the battery and wait five seconds. Hold BOOT, plug in the battery, then USB. Download the file again and copy it again.',
      ],
    },
    {
      problem: 'I copied the file for the other size',
      fix: ['The two sizes have different pins. Measure between two mounting holes of your board, 20 mm or 30.5 mm, then do steps 2 and 3 again with the file for that size.'],
    },
    {
      problem: 'The page says the file failed its check',
      fix: ["Don't use that file. Reload the page and download it again."],
    },
    {
      problem: '`version` shows another board name, or my settings are gone after `save`',
      fix: [
        'The name can change between builds. Compare yours with this table, and read any errors in the CLI before you try again.',
        "If you installed the other size's firmware, download the file for your size and do steps 2 and 3 again.",
      ],
      names: true,
    },
    {
      problem: "I don't have a backup",
      fix: ['Set the board up again in Betaflight Configurator. Then save a `diff all`, so next time you only have to paste it.'],
    },
    {
      problem: "Betaflight Configurator doesn't see the board",
      fix: [
        'Use Chrome or Edge, try another cable and USB port, and close any other tab or app that uses the board.',
        'On Linux, add your user to the `dialout` group (`uucp` on Arch) and log in again. A tool that opens the RP2350 itself also needs this rule once. Then unplug USB and plug it in again, with the battery still in:',
      ],
      code: UDEV,
    },
    STUCK,
  ],
};

export const OPENESC_GUIDE: Guide = {
  path: '/guides/openesc',
  title: 'Change your ESC settings',
  sub: `OpenESC 20x20 and 30x30, ${ESC_FIRMWARE}`,
  description: `Turn a motor the other way or change other ${ESC_FIRMWARE} settings of an OpenESC, over USB through your flight controller. No firmware update needed.`,
  lead: [
    "A motor turns the wrong way? You don't have to swap its wires, you can change it here. Beeps and the other AM32 settings are in the same place.",
    "You don't need to update the firmware for this.",
  ],
  need: [
    'A computer with Chrome or Edge',
    'A USB-C cable that carries data',
    'Your OpenESC, plugged into a flight controller that runs Betaflight',
    'A charged battery',
  ],
  safety: 'Take all four props off first. The ESC runs on the battery, not on USB, so the motors can spin. Unplug the battery as soon as you are done.',
  steps: [
    {
      title: 'Props off, plug in the battery',
      text: [
        'Keep your hands and the cables away from the motors. They beep as soon as the ESC has power.',
        'Always plug in the battery before USB. On an OpenFC Lite before rev3.4, plugging in USB without a battery can break the voltage regulators.',
      ],
    },
    {
      title: 'Plug in USB',
      text: [
        "Plug the flight controller into the computer. Don't press BOOT, it has to run Betaflight. Close Betaflight Configurator, only one app can use the board.",
      ],
    },
    {
      title: 'Connect on am32.ca',
      text: [
        'Open [am32.ca](https://am32.ca) and click **Port select**. Pick your flight controller in the window that opens and click **Connect**. Then click the red **Connect** on am32.ca.',
        'The ESC has a processor for each motor. The website talks to them through your flight controller.',
      ],
      see: 'A **Read** button.',
    },
    {
      title: 'Read the ESC',
      text: ['Click **Read**.'],
      see: `One panel per motor. Under Firmware it says \`${ESC_NAME}\` and version ${ESC_VERSION}. That name is right for both sizes.`,
    },
    {
      title: 'Change it and save',
      text: [
        'To turn a motor the other way, tick or untick **Reversed** in its panel. The panels have the same numbers as the motors in the Motors tab of Betaflight. The other settings are below the panels, only change one if you know what it does.',
        'Click the blue **Save**, then **Read** again.',
      ],
      see: 'Your change is still there.',
    },
    {
      title: 'Disconnect and test the motors',
      text: [
        'Click **Disconnect** and leave the battery in. Open the **Motors** tab in Betaflight Configurator, accept the safety notice and spin each motor for a moment at low speed.',
        'Then unplug the battery, and USB after that.',
      ],
      see: 'Every motor runs smoothly and turns the way the picture in the Motors tab shows.',
    },
  ],
  trouble: [
    {
      problem: 'There is no port in the list',
      fix: ['The flight controller has to run Betaflight, not boot mode. Close Betaflight Configurator and any other tab that uses the board, and try another cable.'],
    },
    {
      problem: 'No panels after Read',
      fix: ['The ESC had no power. Unplug USB, plug in the battery, then USB, and do steps 3 and 4 again. If that is not it, check the 8-pin cable at both ends.'],
    },
    {
      problem: "The motors don't beep when I plug in the battery",
      fix: ['Unplug the battery right away and check your wiring and the connector. Still silent? Open a [support ticket](/support).'],
    },
    {
      problem: "Betaflight Configurator won't connect anymore",
      fix: ['The flight controller is still in ESC passthrough: it is passing data on to the ESC. Unplug USB and the battery and wait five seconds. Plug the battery back in, then USB.'],
    },
    {
      problem: 'A motor stutters or does not spin',
      fix: ["Unplug the battery and check that motor's wires and solder joints. If you can't find it, open a [support ticket](/support)."],
    },
    {
      problem: 'One panel is missing, shows another version or says "ESC did not respond!"',
      fix: [
        "This can happen after flashing with another tool. That motor won't spin until its processor has firmware again. It's almost always fixable, because AM32's bootloader sits in its own memory.",
        "Unplug the battery and USB, wait five seconds and do steps 1 to 4 again. Check the 8-pin cable and that motor's signal solder joint.",
        "Still the same? Unplug the battery and open a [support ticket](/support) with your ESC size, the number of the panel and what am32.ca shows. Don't flash files from somewhere else onto it.",
      ],
    },
    {
      problem: "My change isn't saved",
      fix: ['Click the blue **Save**, then **Read** again. If it goes back every time, open a [support ticket](/support).'],
    },
    {
      problem: 'Do I need the Flash firmware button on am32.ca?',
      fix: [ESC_UPDATE_NOTE],
    },
    {
      problem: 'I pressed Write Settings or Restore Default Settings on esc-configurator.com',
      fix: [
        'Fix it like this, also if it said Failed. Do steps 1 to 4, click **Send default config**, select 1 to 4 and click **Apply**. Then do step 5 for every motor that has to turn the other way, and finish with step 6.',
      ],
    },
    STUCK,
  ],
};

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
