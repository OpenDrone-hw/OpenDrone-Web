/**
 * /guides - beginner firmware tutorials for the boards /flash supports.
 *
 * The guides are structured data, not free prose: every page is a numbered list
 * of steps (each with what the reader should SEE when it worked), safety
 * callouts and an "If it doesn't work" list. The routes render that shape and
 * derive the HowTo and breadcrumb JSON-LD from it, so the visible steps and the
 * structured data can never disagree.
 *
 * Strings use the site's inline markup (`app/lib/rich-text.ts`: `[label](/path)`,
 * `**strong**`, `*em*`) plus backticks for code. Links to `/guides/flash` are rendered
 * as full document loads by the route, because that page's Permissions-Policy
 * (USB, serial) only applies to a freshly loaded document.
 *
 * The BOOT button's position is left to the board files (readers are sent to
 * the board's README). Firmware versions come from the pinned manifest
 * (firmware-manifest.ts), so the guides and /guides/flash cannot disagree.
 *
 * Pure module (no `~/` imports, no Vite globals) so `node --test` can load it.
 */

import {boardFirmware, LITE_PIN, MINI_PIN, publishedBuild, upstreamFileName, type PinnedTarget} from './flasher/firmware-manifest.ts';

export type Callout = {kind: 'safety' | 'note'; title: string; text: string; /** Rendered as a numbered list under the text. */ items?: string[]};

export type GuideStep = {
  title: string;
  /** What to do. */
  text: string;
  /** What the reader should see when the step worked. */
  see?: string;
  /** A literal block to type or paste, shown in a code box. */
  code?: string;
};

export type GuideSection = {
  heading: string;
  paragraphs?: string[];
  bullets?: string[];
  code?: string;
};

export type Trouble = {problem: string; fix: string};

export type GuidePage = {
  /** URL segment within the family, e.g. `boot-mode`. */
  slug: string;
  /** Short label for step navigation, e.g. "Bootloader mode". */
  label: string;
  /** The H1 and HowTo name. */
  title: string;
  /** Meta description, 70 to 160 characters. */
  description: string;
  intro: string[];
  /** What the reader needs on the desk. Also emitted as HowTo `tool`. */
  tools: string[];
  callouts: Callout[];
  steps: GuideStep[];
  /** Extra material after the steps: alternatives, browser and OS notes. */
  sections?: GuideSection[];
  troubleshooting: Trouble[];
  /** false: do not emit HowTo JSON-LD (the steps cannot be carried out yet). */
  howTo?: false;
  /** The page as it reads while the firmware page's one-button install is on (directInstallEnabled). None today. */
  direct?: GuidePageDirect;
};

export type GuidePageDirect = Partial<Pick<GuidePage, 'intro' | 'callouts' | 'steps' | 'sections' | 'troubleshooting'>>;

/** The page a reader sees: its `direct` variant while the one-button install is on. */
export function resolveGuidePage(page: GuidePage, directInstall: boolean): GuidePage {
  return directInstall && page.direct ? {...page, ...page.direct} : page;
}

/** A link to the firmware page listed first in a family on the /guides index. */
export type GuideToolLink = {href: string; title: string; directTitle: string};

export type GuideFamily = {
  /** URL segment, e.g. `flash-openfc`. */
  id: string;
  /** Board family name as printed in the guide titles. */
  board: string;
  firmware: string;
  /** One line for the /guides index. */
  blurb: string;
  /** The product photo folder under public/boards/ shown on the /guides index. */
  photo: string;
  /** Listed before the steps on the /guides index. */
  tool?: GuideToolLink;
  pages: GuidePage[];
};

export type GuideLocation = {
  family: GuideFamily;
  page: GuidePage;
  index: number;
  prev: GuidePage | null;
  next: GuidePage | null;
};

/** Site-relative path of a guide page. */
export function guidePath(familyId: string, slug: string): string {
  return `/guides/${familyId}/${slug}`;
}

/** The board names Betaflight reports (`version` in the CLI) for the published builds. */
export const LITE_TARGET = publishedBuild(LITE_PIN, 'OPENFC_LITE_RP2350B').target;
export const MINI_TARGET = publishedBuild(MINI_PIN, 'OPENFC_LITE_MINI_RP2350A').target;
/** The Betaflight version of the published builds, e.g. "2026.6.3". */
export const FC_VERSION = publishedBuild(LITE_PIN, 'OPENFC_LITE_RP2350B').version;
/** What every OpenESC ships with (firmware-manifest.ts BOARDS); both sizes run the same image. */
export const ESC_FIRMWARE = `AM32 ${boardFirmware('OPENESC_20_F421').shipped.version}`;
export const ESC_UPDATE_NOTE = `Keep the ${ESC_FIRMWARE} build supplied with your board. You can change settings without updating the firmware.`;
/** What the published Betaflight build needs before an analog video system shows the OSD. */
export const ANALOG_OSD_NOTE = `Betaflight ${FC_VERSION} starts set up for a digital video system. In the OSD tab set Video Format to Auto, PAL or NTSC and save.`;
/** The first firmware on an OpenESC someone built, or on a replaced chip. */
export function escFirstFlashNote(target: PinnedTarget): string {
  const {upstream} = boardFirmware(target);
  if (!upstream) return '';
  return `Load the AM32 bootloader for pin PB4 with an ST-LINK first, then ${upstreamFileName(upstream)} from AM32 ${upstream.firstVersion} or newer. Never use a generic AT32 file.`;
}

const FC_SAFETY: Callout = {
  kind: 'safety',
  title: 'Propellers off, battery first, then USB',
  text: 'Take all four propellers off. Connect the flight battery before you plug in USB: on boards before rev3.4, USB on its own can damage the regulators ([why](https://github.com/OpenDrone-hw/OpenFC-Lite/issues/125)). Board not on an ESC yet? Wait with USB until it is. The battery also powers your video transmitter: put its antenna on first. Unplug the battery as soon as you are done.',
};

const NEVER_UNPLUG: Callout = {
  kind: 'safety',
  title: 'Leave it plugged in while it copies',
  text: 'Do not unplug the cable until the drive disappears by itself. If it happens anyway, nothing is broken: see [Recover a failed update](/guides/flash-openfc/recovery).',
};

const ESC_SAFETY: Callout = {
  kind: 'safety',
  title: 'Propellers off, battery first, then USB',
  text: 'The ESC is powered by the flight battery, not by USB. Take all four propellers off first and unplug the battery as soon as you are done.',
};

const ESC_FIRMWARE_NOTE: Callout = {
  kind: 'note',
  title: `Both OpenESC sizes run ${ESC_FIRMWARE}`,
  text: 'You can change motor direction and other settings without installing firmware. Skip any update the configurator offers.',
};

const FC_TOOLS = [
  'A computer (Windows, macOS or Linux)',
  'A USB-C cable that carries data, not a charge-only cable',
  'Your OpenFC Lite 30×30 or 20×20, plugged into its ESC',
  'A charged flight battery',
];

const ESC_TOOLS = [
  'A computer with Chrome or Edge',
  'A USB-C data cable for the flight controller',
  'Your OpenESC, plugged into a flight controller running Betaflight',
  'A charged flight battery',
];

const UDEV_RULE = `# /etc/udev/rules.d/99-rp2350-bootsel.rules
SUBSYSTEM=="usb", ATTRS{idVendor}=="2e8a", ATTRS{idProduct}=="000f", MODE="0660", TAG+="uaccess"`;

const UDEV_RELOAD = 'sudo udevadm control --reload-rules && sudo udevadm trigger';

const OPENFC: GuideFamily = {
  id: 'flash-openfc',
  board: 'OpenFC',
  firmware: 'Betaflight',
  photo: 'openfc-lite',
  blurb: 'Update Betaflight on an OpenFC Lite 30×30 or 20×20, check it worked, and recover a failed update.',
  tool: {href: '/guides/flash', title: 'Download the firmware', directTitle: 'Download the firmware'},
  pages: [
    {
      slug: 'boot-mode',
      label: 'Bootloader mode',
      title: 'Put your OpenFC in bootloader mode',
      description:
        'Save your Betaflight settings, then put an OpenFC flight controller in bootloader mode so it shows up as a USB drive named RP2350.',
      intro: [
        'New firmware goes on in **bootloader mode**: the board stops running Betaflight and shows up as a small USB drive called **RP2350**. The bootloader is in the chip\'s ROM and cannot be erased.',
      ],
      tools: FC_TOOLS,
      callouts: [FC_SAFETY],
      steps: [
        {
          title: 'Save your settings',
          text: 'Connect the battery, then plug in USB. Open [Betaflight Configurator](https://app.betaflight.com) in Chrome or Edge and click **Connect**. In the **CLI** tab type `diff all`, press Enter and click **Save to File**. Skip this on a brand-new board.',
          see: 'A text file with your settings in your downloads folder.',
        },
        {
          title: 'Restart into the bootloader',
          text: 'Still in the CLI, type `bl rom` and press Enter.',
          code: 'bl rom',
          see: 'The app disconnects and a drive called **RP2350** appears, with `INDEX.HTM` and `INFO_UF2.TXT` on it.',
        },
        {
          title: 'No drive? Use the BOOT button',
          text: 'Unplug USB and the battery. Hold the **BOOT** button, connect the battery, let go, then plug in USB. BOOT is the only button on the board, next to the main chip. The board files show it: [OpenFC Lite 30×30](https://github.com/OpenDrone-hw/OpenFC-Lite), [OpenFC Lite 20×20](https://github.com/OpenDrone-hw/OpenFC-Lite-Mini).',
          see: 'The **RP2350** drive appears.',
        },
      ],
      sections: [
        {
          heading: 'Where the drive shows up',
          bullets: [
            '**Windows:** in File Explorer under This PC.',
            '**macOS:** in the Finder sidebar under Locations. Click Allow if macOS asks about a new accessory.',
            '**Linux:** under `/media` or `/run/media`. `lsusb` lists it as `2e8a:000f`.',
          ],
        },
      ],
      troubleshooting: [
        {
          problem: 'No RP2350 drive appears.',
          fix: 'Unplug USB and the battery and try another cable: many only charge. Plug straight into the computer, not a hub. Hold BOOT, connect the battery, let go, then plug in USB.',
        },
        {
          problem: 'The board connects in Betaflight Configurator instead.',
          fix: 'It started normally. Unplug USB and the battery. Hold BOOT, connect the battery, let go, then plug in USB.',
        },
        {
          problem: 'Is this drive really the flight controller?',
          fix: 'Open `INFO_UF2.TXT` on it. It says `Board-ID: RP2350`. If not, do not copy firmware onto it.',
        },
      ],
    },
    {
      slug: 'flash',
      label: 'Install',
      title: 'Install Betaflight on your OpenFC',
      description:
        'Download the checked Betaflight file for an OpenFC Lite 30×30 or 20×20 and copy it onto the RP2350 drive. Works in every browser.',
      intro: [
        `The [firmware page](/guides/flash) has a separate Betaflight ${FC_VERSION} file for the 30×30 and the 20×20. Pick your board size and copy the file over USB.`,
        'Updating resets the board\'s settings, so save them first ([bootloader mode](/guides/flash-openfc/boot-mode), step 1).',
      ],
      tools: FC_TOOLS,
      callouts: [FC_SAFETY, NEVER_UNPLUG],
      steps: [
        {
          title: 'Download the file',
          text: 'On the [firmware page](/guides/flash), pick the board printed on yours and click **Download firmware**.',
          see: 'A `.uf2` file in your downloads folder. The page checks it before saving and refuses a damaged download.',
        },
        {
          title: 'Put the board in bootloader mode',
          text: 'Follow [Put your OpenFC in bootloader mode](/guides/flash-openfc/boot-mode).',
          see: 'The **RP2350** drive.',
        },
        {
          title: 'Copy the file onto the drive',
          text: 'Drag the `.uf2` file onto the RP2350 drive.',
          see: 'A short copy, then the drive disappears by itself: the board restarted with the new firmware. A "disk not ejected" warning is normal here.',
        },
        {
          title: 'Put your settings back',
          text: 'Use only a backup from this board. If the board name or manufacturer ID changed between builds, leave out both the `board_name` and `manufacturer_id` lines. Paste the settings into the CLI and type `save`.',
          see: 'The board restarts. Run `diff` to check your ports, modes and rates.',
        },
      ],
      sections: [
        {
          heading: 'Board names and manufacturer IDs',
          paragraphs: [
            `The 30×30 download uses \`${LITE_TARGET}\` (\`ODRO\`). Older backups may show \`OPENFC_LITE_RP2350B\` (\`OPDR\`).`,
            `The 20×20 download uses \`${MINI_TARGET}\` (\`OPDR\`). [Betaflight’s Mini configuration](https://github.com/betaflight/config/blob/master/configs/ODRO/OPENFC_LITE_MINI/config.h) uses \`OPENFC_LITE_MINI\` (\`ODRO\`).`,
          ],
        },
        {
          heading: 'Linux',
          paragraphs: [
            'Copying works on any desktop that mounts the drive. A tool that opens the device itself needs this udev rule once; then replug the board:',
          ],
          code: `${UDEV_RULE}\n\n${UDEV_RELOAD}`,
        },
      ],
      troubleshooting: [
        {
          problem: 'The page says the file failed its check.',
          fix: 'Do not use that file. Reload the page and download it again.',
        },
        {
          problem: 'After the copy, the board comes back as the RP2350 drive.',
          fix: 'The copy did not finish or the file is damaged. Download it again from the [firmware page](/guides/flash) and copy again.',
        },
        {
          problem: 'I copied the file for the other size.',
          fix: 'The two sizes use different pin layouts. Check the size printed on your board, then repeat steps 1 to 3 with the file for that size.',
        },
        {
          problem: 'The copy stopped halfway or the cable came out.',
          fix: 'Follow [Recover a failed update](/guides/flash-openfc/recovery).',
        },
      ],
    },
    {
      slug: 'verify',
      label: 'Check',
      title: 'Check the firmware on your OpenFC',
      description:
        'Connect an OpenFC in Betaflight Configurator, run the CLI version command and confirm the board name and Betaflight version.',
      intro: ['The update is done when the drive disappears. Confirm the board runs the right firmware and kept your settings.'],
      tools: FC_TOOLS,
      callouts: [FC_SAFETY],
      steps: [
        {
          title: 'Connect in Betaflight Configurator',
          text: 'Unplug USB and the battery, then connect the battery and USB again without touching BOOT. Open [Betaflight Configurator](https://app.betaflight.com) and click **Connect**.',
          see: 'The app connects.',
        },
        {
          title: 'Run `version`',
          text: 'In the **CLI** tab type `version` and press Enter.',
          code: 'version',
          see: `Betaflight ${FC_VERSION} and the board: \`${LITE_TARGET}\` on a 30×30, \`${MINI_TARGET}\` on a 20×20.`,
        },
        {
          title: 'Check your settings',
          text: 'Run `diff` in the CLI. If ports, modes or rates are back to defaults, [restore your backup](/guides/flash-openfc/flash) using step 4.',
          see: '`diff` lists your settings.',
        },
      ],
      troubleshooting: [
        {
          problem: 'The app does not list the board.',
          fix: 'Try another data cable and port. On Linux, add your user to the `dialout` group (`uucp` on Arch) and log in again.',
        },
        {
          problem: 'Analog video shows no OSD.',
          fix: ANALOG_OSD_NOTE,
        },
        {
          problem: 'The board name differs from step 2.',
          fix: 'Names can change between builds. [Check the names for your board size](/guides/flash-openfc/flash). If you installed the other size’s firmware, [download the file for your size](/guides/flash).',
        },
        {
          problem: 'The board keeps coming up as the RP2350 drive.',
          fix: 'It has no working firmware. Follow [Recover a failed update](/guides/flash-openfc/recovery).',
        },
      ],
    },
    {
      slug: 'recovery',
      label: 'Recover',
      title: 'Recover an OpenFC after a failed update',
      description:
        'Bring back an OpenFC after an interrupted or wrong firmware update. The bootloader is in ROM, so the board can always be reflashed.',
      intro: [
        'An unplugged cable, a closed tab or the wrong file cannot break the flight controller. The bootloader is in the chip\'s ROM and no update touches it, so you can always start over.',
      ],
      tools: FC_TOOLS,
      callouts: [FC_SAFETY, NEVER_UNPLUG],
      steps: [
        {
          title: 'Enter bootloader mode with the button',
          text: 'Unplug USB and the battery. Hold **BOOT**, connect the battery, let go, then plug in USB, as in [bootloader mode](/guides/flash-openfc/boot-mode). This works even when nothing else does.',
          see: 'The **RP2350** drive.',
        },
        {
          title: 'Download a fresh file',
          text: 'On the [firmware page](/guides/flash), pick the board printed on yours and download again. Do not reuse a file from an interrupted download.',
          see: 'A checked `.uf2` file.',
        },
        {
          title: 'Copy it and check',
          text: 'Drag the file onto the drive and wait for the drive to disappear. Then follow [Check the firmware](/guides/flash-openfc/verify).',
          see: 'The right board name and version.',
        },
      ],
      troubleshooting: [
        {
          problem: 'The RP2350 drive never appears, even with BOOT held.',
          fix: 'Almost always the cable or port. Use a cable you know carries data, plug straight into the computer, and try another computer.',
        },
        {
          problem: 'I have no saved `diff all`.',
          fix: 'Set the board up again in Betaflight Configurator, then save a `diff all` so next time it is one paste.',
        },
        {
          problem: 'Still stuck.',
          fix: 'Open a [support ticket](/support) with the board, what you tried and what you saw, or ask in our [Discord](@discord).',
        },
      ],
    },
  ],
};

const OPENESC: GuideFamily = {
  id: 'flash-openesc',
  board: 'OpenESC',
  firmware: 'AM32',
  photo: 'openesc-20x20',
  blurb: `Read and change the settings of an OpenESC 20×20 or 30×30 through your flight controller. Both run ${ESC_FIRMWARE}.`,
  pages: [
    {
      slug: 'connect',
      label: 'Connect',
      title: 'Connect your OpenESC and read it',
      description:
        'Connect an OpenESC through a Betaflight flight controller with props off and read the AM32 version and settings of each motor channel.',
      intro: [
        'The OpenESC has one processor per motor, each running AM32. You reach them **through the flight controller**: the browser talks to it over USB and it passes the data on to the ESC over the 8-pin cable. Any flight controller running Betaflight works.',
        'The tool is [esc-configurator.com](https://esc-configurator.com), in Chrome or Edge.',
      ],
      tools: ESC_TOOLS,
      callouts: [ESC_SAFETY, ESC_FIRMWARE_NOTE],
      steps: [
        {
          title: 'Propellers off, battery in',
          text: 'Remove all four propellers, then connect the flight battery. Keep hands and cables clear of the motors.',
          see: 'The motors play their start-up beeps.',
        },
        {
          title: 'Plug in USB',
          text: 'Connect the flight controller to the computer. Do not press BOOT: it has to run Betaflight. Close Betaflight Configurator so the port is free.',
        },
        {
          title: 'Read the ESCs',
          text: 'Open [esc-configurator.com](https://esc-configurator.com), click **Connect**, pick the flight controller\'s port, then click **Read Settings**.',
          see: `One entry per motor, each with ${ESC_FIRMWARE}.`,
        },
        {
          title: 'Disconnect, then unplug the battery',
          text: 'Click **Disconnect**, then unplug the battery.',
          see: 'The flight controller connects in Betaflight Configurator again.',
        },
      ],
      troubleshooting: [
        {
          problem: 'The browser lists no port.',
          fix: 'Check the flight controller runs Betaflight (not bootloader mode), try another data cable, and close Betaflight Configurator or any tab that holds the port.',
        },
        {
          problem: 'No ESCs are found.',
          fix: 'The battery was not in, so the ESCs had no power. Unplug USB, connect the battery, plug in USB and read again. Check the 8-pin cable at both ends.',
        },
        {
          problem: 'Betaflight Configurator no longer connects afterwards.',
          fix: 'The flight controller is still in ESC passthrough. Unplug USB and the battery, wait five seconds, then connect the battery and USB again.',
        },
        {
          problem: 'No beeps when the battery goes in.',
          fix: 'Unplug the battery at once and check the wiring and connector. If it stays silent, open a [support ticket](/support).',
        },
      ],
    },
    {
      slug: 'flash',
      label: 'Settings',
      title: 'Change the settings of your OpenESC',
      description: `Change motor direction, beeps and other AM32 settings on an OpenESC with esc-configurator. Both sizes ship ${ESC_FIRMWARE}.`,
      intro: [
        'Use esc-configurator to change motor direction, beeps and other settings on each channel.',
      ],
      tools: ESC_TOOLS,
      callouts: [ESC_SAFETY, ESC_FIRMWARE_NOTE],
      steps: [
        {
          title: 'Connect and read',
          text: 'Follow [Connect your OpenESC and read it](/guides/flash-openesc/connect) up to **Read Settings**.',
          see: 'One entry per motor with its settings.',
        },
        {
          title: 'Change what you need',
          text: 'Change a setting only if you know why. The usual one is motor direction, instead of swapping motor wires.',
        },
        {
          title: 'Write and disconnect',
          text: 'Click **Write Setup**, then **Disconnect**, then unplug the battery.',
          see: 'The ESCs beep once more as they restart.',
        },
      ],
      troubleshooting: [
        {
          problem: 'esc-configurator offers a firmware update.',
          fix: ESC_UPDATE_NOTE,
        },
        {
          problem: 'The settings do not stick.',
          fix: 'Read them again after Write Setup. If they reset, open a [support ticket](/support).',
        },
      ],
    },
    {
      slug: 'verify',
      label: 'Check',
      title: 'Check your OpenESC and motors',
      description:
        'Read all four channels of an OpenESC, confirm they run the same AM32 version, then test each motor in Betaflight Configurator with props off.',
      intro: ['Confirm all four channels run the same firmware and every motor spins the right way.'],
      tools: ESC_TOOLS,
      callouts: [ESC_SAFETY],
      steps: [
        {
          title: 'Read the ESCs',
          text: 'Read them as in [step 1](/guides/flash-openesc/connect).',
          see: `All four show ${ESC_FIRMWARE}.`,
        },
        {
          title: 'Test the motors',
          text: 'Disconnect in esc-configurator. In Betaflight Configurator, open the **Motors** tab, accept the safety notice and spin each motor briefly at low speed.',
          see: 'Each motor spins smoothly in the direction the motor diagram shows.',
        },
        {
          title: 'Unplug the battery',
          text: 'Unplug the battery, then the USB cable.',
        },
      ],
      troubleshooting: [
        {
          problem: 'A motor spins the wrong way.',
          fix: 'Change its direction in the ESC settings ([Change the settings](/guides/flash-openesc/flash)) and test again.',
        },
        {
          problem: 'The channels show different versions, or one is missing.',
          fix: 'Follow [Recover an OpenESC channel](/guides/flash-openesc/recovery).',
        },
        {
          problem: 'A motor stutters or does not spin.',
          fix: 'Unplug the battery and check that motor\'s wires and solder joints. If you are stuck, open a [support ticket](/support).',
        },
        {
          problem: 'Betaflight Configurator does not connect after reading the ESCs.',
          fix: 'The flight controller is still in ESC passthrough. Unplug USB and the battery, wait five seconds, then connect the battery and USB again.',
        },
      ],
    },
    {
      slug: 'recovery',
      label: 'Recover',
      title: 'Recover an OpenESC channel',
      description:
        'One OpenESC channel silent or showing no firmware: power-cycle, read it again, and what to send support. The AM32 bootloader is never overwritten.',
      intro: [
        'A channel that shows no firmware after a flash with another tool is almost always fixable: AM32\'s bootloader sits in its own memory and stays intact. Its motor will not spin until it gets firmware again.',
      ],
      tools: ESC_TOOLS,
      callouts: [ESC_SAFETY, ESC_FIRMWARE_NOTE],
      steps: [
        {
          title: 'Power-cycle',
          text: 'Unplug the battery and USB, wait five seconds, then connect as in [step 1](/guides/flash-openesc/connect).',
          see: 'Start-up beeps from the channels that still have firmware.',
        },
        {
          title: 'Read and note',
          text: 'Read the ESCs and write down which channel shows no firmware or a different version. Then disconnect and unplug the battery.',
        },
        {
          title: 'Send it to support',
          text: 'Open a [support ticket](/support) with the ESC size, the channel and what esc-configurator showed. Do not flash files from elsewhere onto it.',
        },
      ],
      troubleshooting: [
        {
          problem: 'The channel is not found even after a power cycle.',
          fix: 'Check the 8-pin cable and that motor\'s signal solder joint, then read again.',
        },
        {
          problem: 'Betaflight Configurator no longer connects.',
          fix: 'The flight controller is still in ESC passthrough. Unplug USB and the battery, wait five seconds, then connect the battery and USB again.',
        },
      ],
      howTo: false,
    },
  ],
};

export const GUIDE_FAMILIES: readonly GuideFamily[] = [OPENFC, OPENESC];

/** The family and page for a URL, with its neighbours in the family. */
export function findGuide(familyId: string, slug: string): GuideLocation | null {
  const family = GUIDE_FAMILIES.find((f) => f.id === familyId);
  if (!family) return null;
  const index = family.pages.findIndex((p) => p.slug === slug);
  if (index < 0) return null;
  return {
    family,
    page: family.pages[index],
    index,
    prev: family.pages[index - 1] ?? null,
    next: family.pages[index + 1] ?? null,
  };
}

export function findFamily(familyId: string): GuideFamily | null {
  return GUIDE_FAMILIES.find((f) => f.id === familyId) ?? null;
}

/** Every guide URL, index first, in reading order. Feeds the sitemap. */
export function guidePaths(): string[] {
  return [
    '/guides',
    ...GUIDE_FAMILIES.flatMap((f) => f.pages.map((p) => guidePath(f.id, p.slug))),
  ];
}

/** Guide markup down to plain text, for JSON-LD and anything else that is not HTML. */
export function plainText(value: string): string {
  return value
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1');
}

/** schema.org HowTo for one guide page. `origin` is the canonical site origin. */
export function buildHowToJsonLd(loc: GuideLocation, origin: string) {
  const url = `${origin}${guidePath(loc.family.id, loc.page.slug)}`;
  return {
    '@context': 'https://schema.org',
    '@type': 'HowTo',
    name: loc.page.title,
    description: loc.page.description,
    url,
    inLanguage: 'en',
    tool: loc.page.tools.map((name) => ({'@type': 'HowToTool', name})),
    step: loc.page.steps.map((s, i) => ({
      '@type': 'HowToStep',
      position: i + 1,
      name: plainText(s.title),
      text: plainText(s.see ? `${s.text} You should see: ${s.see}` : s.text),
      url: `${url}#step-${i + 1}`,
    })),
  };
}

/** JSON for a `<script type="application/ld+json">`, safe against `</script>` in a string. */
export function jsonLd(value: unknown): string {
  return JSON.stringify(value).replace(/</g, String.raw`\u003c`);
}
