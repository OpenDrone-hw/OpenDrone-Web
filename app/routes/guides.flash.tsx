/**
 * /guides/flash (was /flash, which 301s here): update an OpenDrone board from this page alone.
 *
 *   - OpenFC Lite 30x30 and 20x20 (Betaflight): download the checked .uf2
 *     (app/lib/flasher/fc-download.ts), then back up, boot mode, drag the file onto
 *     the RP2350 drive, restore, check. Works in every browser.
 *   - OpenESC 20x20 and 30x30 (AM32): change settings on am32.ca through the
 *     flight controller.
 *
 * The one-button installer (FcFlasher) is not on the page: it is hardware-proven only
 * with the retired 2026.12 alpha (targets.ts DIRECT_INSTALL_VERIFIED). It and the ESC
 * reader stay in the code for the staging bench and come back once the published
 * files have their own bench run. The page keeps `usb=(self), serial=(self)` in its
 * Permissions-Policy for them (entry.server.tsx).
 *
 * No board is chosen until the reader picks one; ?board= opens a card directly.
 */

import {useCallback, useState} from 'react';
import {Link, useSearchParams} from 'react-router';
import type {Route} from './+types/guides.flash';
import {buildBreadcrumbJsonLd, buildSeoMeta} from '~/lib/seo';
import {ESC_FIRMWARE, ESC_NAME, ESC_UPDATE_NOTE, ESC_VERSION, jsonLd} from '~/lib/guides';
import {copyText} from '~/lib/copy';
import {downloadFcFirmware, publishedRelease} from '~/lib/flasher/fc-download';
import {BOARD_FIRMWARE} from '~/lib/flasher/firmware-manifest';
import {saveBytes} from '~/lib/flasher/ui/status';
import {SITE_ORIGIN} from '~/lib/seo';
import '../styles/routes/guides.css';
import '../styles/routes/guides-flash.css';

export const meta: Route.MetaFunction = () =>
  buildSeoMeta({
    title: 'Update firmware',
    description: 'The checked Betaflight file for the OpenFC Lite 30×30 and 20×20, and how to change the AM32 settings of an OpenESC.',
    // One canonical for every ?board= view of the page.
    canonical: `${SITE_ORIGIN}/guides/flash`,
  });

type Board = {
  key: string;
  name: string;
  size: string;
  photo: string;
  /** fc: the manifest board slot. */
  fc?: string;
};

/** The boards of the flasher data (firmware-manifest.ts BOARDS), in its order. */
export const FLASH_BOARDS: readonly Board[] = BOARD_FIRMWARE.map((b) => ({
  key: b.product,
  name: b.line,
  size: b.size,
  photo: b.product,
  ...(b.family === 'Betaflight' ? {fc: b.target} : {}),
}));

function boardMeta(b: Board): string {
  if (b.fc) return publishedRelease(b.fc)?.version ?? 'Betaflight';
  return ESC_FIRMWARE;
}

/** The board a ?board= value names, or null: the page starts with no board chosen. */
export function chosenBoard(key: string | null): Board | null {
  return FLASH_BOARDS.find((b) => b.key === key) ?? null;
}

type Status = {tone: 'idle' | 'busy' | 'ok' | 'error'; text: string};

export default function FlashRoute() {
  const [params, setParams] = useSearchParams();
  const board = chosenBoard(params.get('board'));
  const [announce, setAnnounce] = useState('');
  const say = useCallback((t: string) => setAnnounce(t), []);
  const pick = (key: string) => setParams({board: key}, {replace: true, preventScrollReset: true});

  return (
    <article className="page-shell guide-page">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: jsonLd(
            buildBreadcrumbJsonLd([
              {name: 'OpenDrone', path: '/'},
              {name: copyText('guides.title') ?? 'Guides', path: '/guides'},
              {name: 'Update firmware', path: '/guides/flash'},
            ]),
          ),
        }}
      />
      <div className="gd-column">
        <div className="policy-back-link">
          <Link prefetch="intent" to="/guides">
            All guides
          </Link>
        </div>
        <header className="page-header">
          <p className="page-eyebrow">Firmware</p>
          <h1 className="page-title">Update firmware</h1>
          <p className="gd-lead">Pick your board. Not sure of the size? Measure between two mounting holes: 20 mm or 30.5 mm. Everything you need is on this page.</p>
        </header>

        <div aria-live="polite" aria-atomic="true" className="sr-only">
          {announce}
        </div>

        <div role="radiogroup" aria-label="Your board" className="gd-boards mt-8">
          {FLASH_BOARDS.map((b) => (
            <button
              key={b.key}
              type="button"
              role="radio"
              aria-checked={b.key === board?.key}
              className="gd-board"
              onClick={() => pick(b.key)}
            >
              <span className="gd-board-photo">
                <img src={`/boards/${b.photo}/front-w400.webp`} alt="" width={400} height={400} loading="lazy" decoding="async" />
              </span>
              <span className="gd-board-text">
                <span className="gd-board-name block">
                  {b.name} {b.size}
                </span>
                <span className="gd-board-meta block">{boardMeta(b)}</span>
              </span>
            </button>
          ))}
        </div>

        {board ? (
          <section className="gd-panel" aria-labelledby="gd-panel-title">
            {board.fc ? <FcPanel board={board} say={say} /> : <EscPanel board={board} say={say} />}
          </section>
        ) : null}
      </div>
    </article>
  );
}

function FcPanel({board, say}: {board: Board; say: (t: string) => void}) {
  const release = board.fc ? publishedRelease(board.fc) : null;
  const [status, setStatus] = useState<Status>({tone: 'idle', text: ''});
  const alternateName = board.fc === 'OPENFC_LITE_RP2350B' ? 'OPENFC_LITE_RP2350B' : 'OPENFC_LITE_MINI';

  const download = async () => {
    if (!board.fc) return;
    setStatus({tone: 'busy', text: 'Checking the file…'});
    try {
      const d = await downloadFcFirmware(board.fc, window.location.href);
      saveBytes(d.bytes, d.fileName);
      const text = `Saved ${d.fileName}`;
      setStatus({tone: 'ok', text});
      say(text);
    } catch (e) {
      const text = e instanceof Error ? e.message : 'The download failed. Reload the page and try again.';
      setStatus({tone: 'error', text});
      say(text);
    }
  };

  return (
    <>
      <h2 id="gd-panel-title" className="gd-panel-title">
        {release ? `${release.version} for ${board.name} ${board.size}` : `${board.name} ${board.size}`}
      </h2>
      <p className="gd-panel-sub">You need a computer, a USB-C data cable and about five minutes. Props off, battery unplugged: USB powers the board.</p>

      {release ? (
        <div className="gd-actions">
          <button type="button" className="btn-primary" onClick={() => void download()} aria-busy={status.tone === 'busy' || undefined}>
            Download firmware
          </button>
          {status.text ? (
            <span className="gd-status" data-tone={status.tone} role={status.tone === 'error' ? 'alert' : undefined}>
              {status.text}
            </span>
          ) : null}
        </div>
      ) : null}

      <ol className="gd-steps">
        <li>
          <p className="gd-step-title">Back up your settings</p>
          <p className="gd-step-text">
            Plug in USB and connect in{' '}
            <a href="https://app.betaflight.com" target="_blank" rel="noopener noreferrer">
              Betaflight Configurator
            </a>
            . Open the CLI tab, type <code>diff all</code>, press Enter and click Save to File. New board? Skip this.
          </p>
        </li>
        <li>
          <p className="gd-step-title">Put the board in boot mode</p>
          <p className="gd-step-text">
            In the CLI, type <code>bl rom</code> and press Enter. A USB drive called <strong>RP2350</strong> appears. No
            drive? Unplug USB, hold the BOOT button on the board and plug USB back in.
          </p>
        </li>
        <li>
          <p className="gd-step-title">Flash</p>
          <p className="gd-step-text">
            Drag the .uf2 file you downloaded onto the RP2350 drive. It copies in a few seconds, then the drive disappears
            and the board reboots. A &quot;disk not ejected&quot; warning is normal.
          </p>
        </li>
        <li>
          <p className="gd-step-title">Restore your settings</p>
          <p className="gd-step-text">
            Use only a backup from this board. If the board name or manufacturer ID changed between builds, leave out both the{' '}
            <code>board_name</code> and <code>manufacturer_id</code> lines. Paste the settings into the CLI and type{' '}
            <code>save</code>.
          </p>
        </li>
        <li>
          <p className="gd-step-title">Check it</p>
          <p className="gd-step-text">
            In the CLI, type <code>version</code>: it shows Betaflight {release?.version.replace(/^Betaflight\s+/, '') ?? ''}{' '}
            and <code>{release?.source?.buildTarget ?? board.fc}</code>. Type <code>diff</code>: your ports, modes and rates
            are listed. Then check your receiver and motor direction before you fly.
          </p>
        </li>
      </ol>

      <section className="gd-trouble" aria-labelledby="gd-trouble-fc">
        <h3 id="gd-trouble-fc" className="gd-section-title">
          If something goes wrong
        </h3>
        <dl>
          <dt>No RP2350 drive shows up</dt>
          <dd>Use another cable: many only charge. Plug straight into the computer, not a hub. Hold BOOT before you plug in.</dd>
          <dt>The board won&apos;t boot after flashing</dt>
          <dd>Nothing is broken: boot mode lives in the chip and can&apos;t be erased. Hold BOOT, plug in USB and flash again.</dd>
          <dt>
            <code>version</code> shows a different board name
          </dt>
          <dd>
            Other builds for the {board.size} may use <code>{alternateName}</code>. If you installed the other size’s
            firmware, download the file for your size and repeat steps 2 and 3.
          </dd>
          <dt>
            Settings are gone after <code>save</code>
          </dt>
          <dd>
            Compare your backup with the <Link to="/guides/flash-openfc/flash">board names and manufacturer IDs</Link> for
            your size. Review any CLI errors before trying again.
          </dd>
          <dt>Betaflight Configurator doesn&apos;t see the board</dt>
          <dd>Use Chrome or Edge, try another USB port, and close any other tab or app using the board.</dd>
        </dl>
      </section>

      {release?.source ? (
        <p className="gd-source">
          {release.url?.split('/').pop()} · SHA-256 {release.sha256} · Betaflight is GPL-3.0:{' '}
          <a href={release.source.firmwareUrl} target="_blank" rel="noopener noreferrer">
            source
          </a>
          ,{' '}
          <a href={release.source.configUrl} target="_blank" rel="noopener noreferrer">
            board config
          </a>
          , built with <code>OPTIONS=&quot;USE_MAG USE_BARO&quot;</code>.
        </p>
      ) : null}
    </>
  );
}

function EscPanel({board}: {board: Board; say: (t: string) => void}) {
  return (
    <>
      <h2 id="gd-panel-title" className="gd-panel-title">
        {ESC_FIRMWARE} for {board.name} {board.size}
      </h2>
      <p className="gd-panel-sub">
        You can change motor direction without installing firmware. You need Chrome or Edge, your flight controller on USB
        and a charged battery.
      </p>

      <ol className="gd-steps">
        <li>
          <p className="gd-step-title">Props off, connect</p>
          <p className="gd-step-text">
            Take all props off. Plug the flight controller into the computer with USB. Close Betaflight Configurator.
          </p>
        </li>
        <li>
          <p className="gd-step-title">Plug in the battery</p>
          <p className="gd-step-text">The ESC runs on battery power. The motors beep as soon as it has power.</p>
        </li>
        <li>
          <p className="gd-step-title">Open am32.ca</p>
          <p className="gd-step-text">
            On{' '}
            <a href="https://am32.ca" target="_blank" rel="noopener noreferrer">
              am32.ca
            </a>
            , click <strong>Port select</strong>. In the window that opens, choose your flight controller and click{' '}
            <strong>Connect</strong>. Then click the red <strong>Connect</strong> on am32.ca.
          </p>
        </li>
        <li>
          <p className="gd-step-title">Read the ESC</p>
          <p className="gd-step-text">
            Click <strong>Read</strong>. You see one panel per motor. Under Firmware it shows <code>{ESC_NAME}</code> and
            version {ESC_VERSION}. That name is right for both sizes.
          </p>
        </li>
        <li>
          <p className="gd-step-title">Change and save</p>
          <p className="gd-step-text">
            To turn a motor the other way, tick or untick <strong>Reversed</strong> in its panel, instead of swapping its
            wires. The panel numbers are the motor numbers of the Motors tab in Betaflight. Click the blue{' '}
            <strong>Save</strong>, then <strong>Read</strong> again: your change is still there.
          </p>
        </li>
        <li>
          <p className="gd-step-title">Disconnect and test</p>
          <p className="gd-step-text">
            Click <strong>Disconnect</strong>. Leave the battery in and{' '}
            <Link to="/guides/flash-openesc/verify#step-2">check motor direction</Link>.
          </p>
        </li>
      </ol>

      <section className="gd-trouble" aria-labelledby="gd-trouble-esc">
        <h3 id="gd-trouble-esc" className="gd-section-title">
          If something goes wrong
        </h3>
        <dl>
          <dt>No port in the list</dt>
          <dd>The flight controller must run Betaflight, not boot mode. Close other tabs or apps using it and try another cable.</dd>
          <dt>No panels after Read</dt>
          <dd>The battery is not plugged in, or the ESC cable is loose at one end.</dd>
          <dt>Betaflight Configurator won&apos;t connect afterwards</dt>
          <dd>The flight controller is still passing data to the ESC. Unplug USB and the battery, wait five seconds, plug both back in.</dd>
          <dt>Do I need the Flash firmware button on am32.ca?</dt>
          <dd>{ESC_UPDATE_NOTE}</dd>
          <dt>Pressed Write Settings or Restore Default Settings on esc-configurator.com, even if it said Failed?</dt>
          <dd>
            Do steps 1 to 4, click <strong>Send default config</strong>, select 1 to 4 and click <strong>Apply</strong>. Then
            do step 5 for every motor that has to turn the other way. Finish with step 6.
          </dd>
        </dl>
      </section>
    </>
  );
}
