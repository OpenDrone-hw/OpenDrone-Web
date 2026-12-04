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

test('the 20x20 download is checked and names OPENFC_LITE_MINI', async () => {
  const d = await downloadFcFirmware('OPENFC_LITE_MINI_RP2350A', 'https://opendrone.be/guides/flash', publicFetch);
  assert.match(d.fileName, /OPENFC_LITE_MINI\.uf2$/);
});

test('a swapped file is refused by its checksum', async () => {
  const swapped: typeof fetch = async (input) =>
    publicFetch(String(input).replace('openfc-lite/OpenFC-Lite_', 'openfc-lite-mini/OpenFC-Lite-Mini_').replace('_OPENFC_LITE.uf2', '_OPENFC_LITE_MINI.uf2'));
  await assert.rejects(downloadFcFirmware('OPENFC_LITE_RP2350B', 'https://opendrone.be/guides/flash', swapped));
});

test('the name check treats OPENFC_LITE as a prefix of OPENFC_LITE_MINI', () => {
  const inMini = (n: string) => n === 'OPENFC_LITE_MINI' || n === 'OPENFC_LITE';
  assert.deepEqual(foreignBoardNames(inMini, 'OPENFC_LITE_MINI'), []);
  assert.deepEqual(foreignBoardNames(inMini, 'OPENFC_LITE'), ['OPENFC_LITE_MINI']);
  assert.deepEqual(foreignBoardNames((n) => n === 'OPENFC_LITE', 'OPENFC_LITE'), []);
});
