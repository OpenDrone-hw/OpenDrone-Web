/**
 * /guides/flash (was /flash, which 301s here): what each OpenDrone board runs and how to update it.
 *
 *   - OpenFC Lite 30x30 and 20x20 (Betaflight): the pinned, checked .uf2 download
 *     (app/lib/flasher/fc-download.ts) plus four steps to copy it onto the RP2350
 *     drive. Works in every browser.
 *   - OpenESC 20x20 and 30x30 (AM32): both ship AM32 2.21 and no newer build is
 *     published, so the panel says there is nothing to install and how to change
 *     settings with esc-configurator.
 *
 * The one-button installer (FcFlasher) and the ESC reader (EscFlasher) are kept for
 * the staging bench only: they render while the direct-install gate is on
 * (useDirectInstallEnabled), which in production needs per-SHA hardware evidence
 * (targets.ts DIRECT_INSTALL_VERIFIED). The page keeps `usb=(self), serial=(self)`
 * in its Permissions-Policy for them (entry.server.tsx).
 *
 * The chosen board is in the URL (?board=), so a link can open a board directly.
 */

import {useCallback, useState} from 'react';
import {Link, useSearchParams} from 'react-router';
import type {Route} from './+types/guides.flash';
import {buildBreadcrumbJsonLd, buildSeoMeta} from '~/lib/seo';
import {ESC_FIRMWARE, guidePath, jsonLd} from '~/lib/guides';
import {copyText} from '~/lib/copy';
import {downloadFcFirmware, publishedRelease} from '~/lib/flasher/fc-download';
import {useDirectInstallEnabled} from '~/lib/flasher/ui/use-direct-install';
import {saveBytes, StagingBenchNotice} from '~/lib/flasher/ui/status';
import {FcFlasher} from '~/lib/flasher/ui/FcFlasher';
import {EscFlasher} from '~/lib/flasher/ui/EscFlasher';
import {isWebSerialAvailable} from '~/lib/flasher/msp';
import {isWebUsbAvailable} from '~/lib/flasher/picoboot';
import '../styles/routes/guides.css';
import '../styles/routes/guides-flash.css';

export const meta: Route.MetaFunction = () =>
  buildSeoMeta({
    title: 'Update firmware',
    description: 'The checked Betaflight file for the OpenFC Lite 30×30 and 20×20, and how to change the AM32 settings of an OpenESC.',
  });

type Board = {
  key: string;
  name: string;
  size: string;
  photo: string;
  /** fc: the manifest board slot. */
  fc?: string;
};

const FLASH_BOARDS: readonly Board[] = [
  {key: 'openfc-lite', name: 'OpenFC Lite', size: '30×30', photo: 'openfc-lite', fc: 'OPENFC_LITE_RP2350B'},
  {key: 'openfc-lite-mini', name: 'OpenFC Lite', size: '20×20', photo: 'openfc-lite-mini', fc: 'OPENFC_LITE_MINI_RP2350A'},
  {key: 'openesc-20x20', name: 'OpenESC', size: '20×20', photo: 'openesc-20x20'},
  {key: 'openesc-30x30', name: 'OpenESC', size: '30×30', photo: 'openesc-30x30'},
];

function boardMeta(b: Board): string {
  if (b.fc) return publishedRelease(b.fc)?.version ?? 'Betaflight';
  return ESC_FIRMWARE;
}

type Status = {tone: 'idle' | 'busy' | 'ok' | 'error'; text: string};

export default function FlashRoute() {
  const [params, setParams] = useSearchParams();
  const board = FLASH_BOARDS.find((b) => b.key === params.get('board')) ?? FLASH_BOARDS[0]!;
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
        <StagingBenchNotice />
        <header className="page-header">
          <p className="page-eyebrow">Firmware</p>
          <h1 className="page-title">Update firmware</h1>
          <p className="gd-lead">Pick your board. The name and size are printed on it.</p>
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
              aria-checked={b.key === board.key}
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

        <section className="gd-panel" aria-labelledby="gd-panel-title">
          {board.fc ? <FcPanel board={board} say={say} /> : <EscPanel board={board} say={say} />}
        </section>
      </div>
    </article>
  );
}

function FcPanel({board, say}: {board: Board; say: (t: string) => void}) {
  const release = board.fc ? publishedRelease(board.fc) : null;
  const [status, setStatus] = useState<Status>({tone: 'idle', text: ''});
  const bench = useDirectInstallEnabled();

  const download = async () => {
    if (!board.fc) return;
    setStatus({tone: 'busy', text: 'Checking the file…'});
    try {
      const d = await downloadFcFirmware(board.fc, window.location.href);
      saveBytes(d.bytes, d.fileName);
      const text = `Checked and saved: ${d.fileName}`;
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
        {board.name} {board.size}
      </h2>
      <p className="gd-panel-sub">
        {release ? `${release.version}, the build new boards ship with.` : 'No file is published for this board.'}
      </p>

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
          <p className="gd-step-title">Save your settings</p>
          <p className="gd-step-text">
            In the <a href="https://app.betaflight.com" target="_blank" rel="noopener noreferrer">Betaflight app</a> CLI, type{' '}
            <code>diff all</code> and click Save to File. Updating resets the settings.
          </p>
        </li>
        <li>
          <p className="gd-step-title">Start the bootloader</p>
          <p className="gd-step-text">
            Type <code>bl rom</code> in the CLI, or hold BOOT while you plug in USB. A drive called RP2350 appears.
          </p>
        </li>
        <li>
          <p className="gd-step-title">Copy the file onto the drive</p>
          <p className="gd-step-text">Drag the .uf2 file onto RP2350. The drive disappears by itself when the board restarts.</p>
        </li>
        <li>
          <p className="gd-step-title">Put your settings back</p>
          <p className="gd-step-text">
            Connect in the Betaflight app, paste your saved text into the CLI and type <code>save</code>.
          </p>
        </li>
      </ol>

      <p className="gd-note">Propellers off, battery unplugged: USB powers the board. Works in every browser.</p>

      <div className="gd-links">
        <Link prefetch="intent" to={guidePath('flash-openfc', 'flash')}>
          Step-by-step guide
        </Link>
        <Link prefetch="intent" to={guidePath('flash-openfc', 'recovery')}>
          Recover a failed update
        </Link>
      </div>

      {bench ? (
        <div className="mt-10">
          <h3 className="gd-section-title">Bench: install from this page</h3>
          <FcFlasher hasUsb={isWebUsbAvailable()} hasSerial={isWebSerialAvailable()} say={say} onBusyChange={() => undefined} />
        </div>
      ) : null}

      {release ? (
        <details className="gd-details">
          <summary>File details</summary>
          <dl>
            <dt>File</dt>
            <dd>{release.url?.split('/').pop()}</dd>
            <dt>Board name</dt>
            <dd>{release.source?.buildTarget ?? board.fc}</dd>
            <dt>Size</dt>
            <dd>{release.size.toLocaleString('en')} bytes</dd>
            <dt>SHA-256</dt>
            <dd>{release.sha256}</dd>
            {release.source ? (
              <>
                <dt>Source</dt>
                <dd>
                  Betaflight is GPL-3.0. This build:{' '}
                  <a href={release.source.firmwareUrl} target="_blank" rel="noopener noreferrer">
                    firmware
                  </a>{' '}
                  and{' '}
                  <a href={release.source.configUrl} target="_blank" rel="noopener noreferrer">
                    board config {release.source.configRef}
                  </a>
                  .
                </dd>
              </>
            ) : null}
          </dl>
        </details>
      ) : null}
    </>
  );
}

function EscPanel({board, say}: {board: Board; say: (t: string) => void}) {
  const bench = useDirectInstallEnabled();
  return (
    <>
      <h2 id="gd-panel-title" className="gd-panel-title">
        {board.name} {board.size}
      </h2>
      <p className="gd-panel-sub">
        Ships with {ESC_FIRMWARE}
        {board.size === '30×30' ? ', the same build as the 20×20' : ''}. There is no newer build for it yet, so there is
        nothing to install. You can change its settings.
      </p>

      <ol className="gd-steps">
        <li>
          <p className="gd-step-title">Connect through the flight controller</p>
          <p className="gd-step-text">
            Propellers off. Plug the flight controller into the computer by USB, then plug in the battery: the ESC runs on
            battery power.
          </p>
        </li>
        <li>
          <p className="gd-step-title">Read the settings</p>
          <p className="gd-step-text">
            Open{' '}
            <a href="https://esc-configurator.com" target="_blank" rel="noopener noreferrer">
              esc-configurator.com
            </a>{' '}
            in Chrome or Edge, click Connect, then Read Settings.
          </p>
        </li>
        <li>
          <p className="gd-step-title">Change and write</p>
          <p className="gd-step-text">
            Change what you need, such as motor direction, click Write Setup, then Disconnect and unplug the battery.
          </p>
        </li>
      </ol>

      <p className="gd-note">Do not flash AM32 files from elsewhere: they are not built for this board.</p>

      <div className="gd-links">
        <Link prefetch="intent" to={guidePath('flash-openesc', 'connect')}>
          Step-by-step guide
        </Link>
        <Link prefetch="intent" to={guidePath('flash-openesc', 'verify')}>
          Check the motors
        </Link>
      </div>

      {bench ? (
        <div className="mt-10">
          <h3 className="gd-section-title">Bench: ESC tools</h3>
          <EscFlasher hasSerial={isWebSerialAvailable()} say={say} onBusyChange={() => undefined} />
        </div>
      ) : null}
    </>
  );
}
