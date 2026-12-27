import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {downloadFcFirmware, foreignBoardNames, publishedRelease} from './fc-download.ts';

/** Serves the files in public/ the way Workers assets do. */
const publicFetch: typeof fetch = async (input) => {
  const url = new URL(String(input));
  const bytes = readFileSync(new URL(`../../../public${url.pathname}`, import.meta.url));
  return new Response(bytes, {status: 200});
};

test('both OpenFC Lite sizes have a published file', () => {
  assert.ok(publishedRelease('OPENFC_LITE_RP2350B'));
  assert.ok(publishedRelease('OPENFC_LITE_MINI_RP2350A'));
});

test('the 30x30 download is checked and names OPENFC_LITE, not the 20x20', async () => {
  const d = await downloadFcFirmware('OPENFC_LITE_RP2350B', 'https://opendrone.be/guides/flash', publicFetch);
  assert.match(d.fileName, /OPENFC_LITE\.uf2$/);
  assert.equal(d.sha256, d.release.sha256);
});

test('the 20x20 download is checked and names OPENFC_LITE_MINI_RP2350A', async () => {
  const d = await downloadFcFirmware('OPENFC_LITE_MINI_RP2350A', 'https://opendrone.be/guides/flash', publicFetch);
  assert.match(d.fileName, /OPENFC_LITE_MINI_RP2350A\.uf2$/);
});

test('a swapped file is refused by its checksum', async () => {
  const swapped: typeof fetch = async (input) =>
    publicFetch(new URL(MINI_PIN.url, 'https://opendrone.be').href);
  await assert.rejects(downloadFcFirmware('OPENFC_LITE_RP2350B', 'https://opendrone.be/guides/flash', swapped));
});

test('the name check treats OPENFC_LITE as a prefix of the 20x20 name', () => {
  const inMini = (n: string) => n === 'OPENFC_LITE_MINI_RP2350A' || n === 'OPENFC_LITE';
  assert.deepEqual(foreignBoardNames(inMini, 'OPENFC_LITE_MINI_RP2350A'), [], 'the 20x20 file contains OPENFC_LITE as a prefix only');
  assert.deepEqual(foreignBoardNames(inMini, 'OPENFC_LITE'), ['OPENFC_LITE_MINI_RP2350A'], 'a 30x30 slot refuses the 20x20 file');
  assert.deepEqual(foreignBoardNames((n) => n === 'OPENFC_LITE', 'OPENFC_LITE'), []);
});

import {checkFcRelease} from './fc-download.ts';
import {MINI_PIN, LITE_PIN, pinToRelease} from './firmware-manifest.ts';
import {createHash} from 'node:crypto';

const PAGE = 'https://opendrone.be/guides/flash';

test('a pin in the 30x30 slot whose hash matches the 20x20 file is refused by the real board-name check', async () => {
  // A wrong pin: the Mini's file, size and SHA, claiming to be the 30x30 build.
  const forged = pinToRelease('OPENFC_LITE_RP2350B', {...MINI_PIN, source: {...MINI_PIN.source!, buildTarget: 'OPENFC_LITE'}});
  const mini = readFileSync(new URL(`../../../public${MINI_PIN.url}`, import.meta.url));
  assert.equal(createHash('sha256').update(mini).digest('hex'), forged.sha256, 'the forged pin passes the checksum');
  await assert.rejects(checkFcRelease('OPENFC_LITE_RP2350B', forged, PAGE, publicFetch), /names another board/);
});

test('a size mismatch is refused before the file is parsed', async () => {
  const wrongSize = pinToRelease('OPENFC_LITE_RP2350B', {...LITE_PIN, size: LITE_PIN.size - 512});
  await assert.rejects(checkFcRelease('OPENFC_LITE_RP2350B', wrongSize, PAGE, publicFetch), /does not match the pinned size/);
});

test('an unpublished board offers nothing', async () => {
  await assert.rejects(checkFcRelease('OPENFC_LITE_RP2350B', null, PAGE, publicFetch), /No firmware is published/);
  await assert.rejects(checkFcRelease('OPENESC_20_F421', null, PAGE, publicFetch), /No firmware is published/);
  assert.equal(publishedRelease('OPENESC_30X30'), null);
});

test('the firmware page starts with no board chosen and carries no internal wording', () => {
  const route = readFileSync(new URL('../../routes/guides.flash.tsx', import.meta.url), 'utf8');
  assert.match(route, /return FLASH_BOARDS\.find\(\(b\) => b\.key === key \|\| `openfc-lite-\$\{b\.size\}` === key\) \?\? null;/);
  assert.match(route, /const board = chosenBoard\(params\.get\('board'\)\);/);
  assert.doesNotMatch(route, /FLASH_BOARDS\[0\]/);
  assert.match(route, /\{board \? <Download key=\{board\.key\} board=\{board\}/);
  const visible = route.slice(route.indexOf('export default function'));
  assert.doesNotMatch(visible, /\bbeta\b|alpha|bench|pending|coming soon|comes later|not yet|QC/i);
  assert.doesNotMatch(visible, /FcFlasher|EscFlasher/, 'no unproven one-button install on the page');
});
