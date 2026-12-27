/**
 * /guides/flash (was /flash, which 301s here): update Betaflight on an OpenFC Lite
 * 30x30 or 20x20, from this page alone. Download the checked .uf2
 * (app/lib/flasher/fc-download.ts), then the steps of OPENFC_GUIDE (app/lib/guides.ts).
 * Works in every browser.
 *
 * The one-button installer (FcFlasher) is not on the page: it is hardware-proven only
 * with the retired 2026.12 alpha (targets.ts DIRECT_INSTALL_VERIFIED). It and the ESC
 * reader stay in the code for the staging bench and come back once the published
 * files have their own bench run. The page keeps `usb=(self), serial=(self)` in its
 * Permissions-Policy for them (entry.server.tsx).
 *
 * No board is chosen until the reader picks one; ?board= picks one directly, and an
 * OpenESC there goes to its own page (/guides/openesc).
 */

import {useCallback, useState} from 'react';
import {Link, redirect, useSearchParams} from 'react-router';
import type {Route} from './+types/guides.flash';
import {GuideNeeds, GuideSteps} from '~/components/GuideSteps';
import {GuideText} from '~/components/GuideText';
import {buildBreadcrumbJsonLd, buildSeoMeta, SITE_ORIGIN} from '~/lib/seo';
import {buildHowToJsonLd, jsonLd, OPENESC_GUIDE, OPENFC_GUIDE} from '~/lib/guides';
import {copyText} from '~/lib/copy';
import {downloadFcFirmware, publishedRelease} from '~/lib/flasher/fc-download';
import {BOARD_FIRMWARE} from '~/lib/flasher/firmware-manifest';
import {saveBytes} from '~/lib/flasher/ui/status';
import '../styles/routes/guides.css';
import '../styles/routes/guides-flash.css';

const t = (key: string) => copyText(`guides.${key}`) ?? '';

export const meta: Route.MetaFunction = () =>
  buildSeoMeta({
    title: `${OPENFC_GUIDE.title} on an OpenFC Lite`,
    description: OPENFC_GUIDE.description,
    type: 'article',
    // One canonical for every ?board= view of the page.
    canonical: `${SITE_ORIGIN}${OPENFC_GUIDE.path}`,
  });

/** A board of the flasher data (firmware-manifest.ts BOARDS) that runs Betaflight. `target` is its manifest slot. */
type Board = {key: string; size: '30x30' | '20x20'; target: string};

const sizeOf = (size: string): Board['size'] => (size.startsWith('20') ? '20x20' : '30x30');

export const FLASH_BOARDS: readonly Board[] = BOARD_FIRMWARE.filter((b) => b.family === 'Betaflight').map((b) => ({
  key: b.product,
  size: sizeOf(b.size),
  target: b.target,
}));

/** The board a ?board= value names (its key, or `openfc-lite-<size>`), or null: the page starts with no board chosen. */
export function chosenBoard(key: string | null): Board | null {
  return FLASH_BOARDS.find((b) => b.key === key || `openfc-lite-${b.size}` === key) ?? null;
}

export function loader({request}: Route.LoaderArgs) {
  if (new URL(request.url).searchParams.get('board')?.startsWith('openesc')) throw redirect(OPENESC_GUIDE.path, 301);
  return null;
}

type Status = {tone: 'idle' | 'busy' | 'ok' | 'error'; text: string};
const IDLE: Status = {tone: 'idle', text: ''};

/** Hole to hole, in percent of each photo: what to measure to know the size. */
const HOLES: Record<Board['size'], {left: number; right: number; y: number; mm: string}> = {
  '30x30': {left: 17.2, right: 81.8, y: 19, mm: '30.5 mm'},
  '20x20': {left: 28.9, right: 70.6, y: 31.7, mm: '20 mm'},
};

function BoardPhoto({size}: {size: Board['size']}) {
  const {left, right, y, mm} = HOLES[size];
  return (
    <span className="gd-pick-photo">
      <img src={`/guide-photos/openfc-${size}.webp`} alt="" width={800} height={800} decoding="async" />
      <span className="gd-dim" style={{left: `${left}%`, width: `${right - left}%`, height: `${y}%`}} aria-hidden="true">
        <span>{mm}</span>
      </span>
    </span>
  );
}

export default function FlashRoute() {
  const [params, setParams] = useSearchParams();
  const board = chosenBoard(params.get('board'));
  const [status, setStatus] = useState<Status>(IDLE);
  const pick = (key: string) => {
    setStatus(IDLE);
    setParams({board: key}, {replace: true, preventScrollReset: true});
  };

  return (
    <article className="page-shell guide-page">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: jsonLd([
            buildHowToJsonLd(OPENFC_GUIDE, SITE_ORIGIN),
            buildBreadcrumbJsonLd([
              {name: 'OpenDrone', path: '/'},
              {name: t('title') || 'Guides', path: '/guides'},
              {name: OPENFC_GUIDE.title, path: OPENFC_GUIDE.path},
            ]),
          ]),
        }}
      />
      <div className="policy-back-link">
        <Link prefetch="intent" to="/guides">
          {t('back_link')}
        </Link>
      </div>

      <div className="gd-hero">
        <header className="gd-hero-head">
          <h1 className="product-hero-name">{OPENFC_GUIDE.title}</h1>
          <p className="product-hero-sub">{OPENFC_GUIDE.sub}</p>
          {OPENFC_GUIDE.lead.map((p) => (
            <p key={p} className="gd-lead">
              {p}
            </p>
          ))}
        </header>

        <div role="radiogroup" aria-label={t('pick_label')} className="gd-picks">
          {FLASH_BOARDS.map((b) => (
            <button
              key={b.key}
              type="button"
              role="radio"
              aria-checked={b.key === board?.key}
              className="gd-pick"
              onClick={() => pick(b.key)}
            >
              <BoardPhoto size={b.size} />
              <span className="gd-pick-name">
                OpenFC Lite {b.size}
                <span className="sr-only">, {HOLES[b.size].mm}</span>
              </span>
            </button>
          ))}
        </div>

        <div className="gd-hero-do">
          {board ? <Download key={board.key} board={board} status={status} setStatus={setStatus} /> : <p className="gd-pick-first">{t('pick_first')}</p>}
          <GuideNeeds guide={OPENFC_GUIDE} />
          <p className="gd-other">
            <GuideText value={t('other_esc')} />
          </p>
        </div>
      </div>

      <GuideSteps guide={OPENFC_GUIDE} />
      {board ? <Source board={board} /> : null}
    </article>
  );
}

function Download({board, status, setStatus}: {board: Board; status: Status; setStatus: (s: Status) => void}) {
  const release = publishedRelease(board.target);
  const download = useCallback(async () => {
    setStatus({tone: 'busy', text: t('download_busy')});
    try {
      const d = await downloadFcFirmware(board.target, window.location.href);
      saveBytes(d.bytes, d.fileName);
      setStatus({tone: 'ok', text: `${t('download_done')} ${d.fileName}`});
    } catch (e) {
      setStatus({tone: 'error', text: e instanceof Error ? e.message : t('download_failed')});
    }
  }, [board.target, setStatus]);

  if (!release) return null;
  return (
    <div className="gd-actions">
      <button type="button" className="btn-primary" onClick={() => void download()} aria-busy={status.tone === 'busy' || undefined}>
        {t('download')} {board.size}
      </button>
      <p className="gd-status" data-tone={status.tone} aria-live="polite">
        {status.text}
      </p>
    </div>
  );
}

/** The file's name, checksum and source: what a GPL download has to say, at the bottom. */
function Source({board}: {board: Board}) {
  const release = publishedRelease(board.target);
  if (!release?.source) return null;
  return (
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
  );
}
