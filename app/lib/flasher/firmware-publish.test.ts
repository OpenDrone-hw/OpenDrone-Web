/** The published files: the asset in public/, its pin, and the size + SHA-256 check before anything reads it. */
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {existsSync, readdirSync, readFileSync, statSync} from 'node:fs';
import {sep} from 'node:path';
import {describe, it} from 'node:test';
import {FIRMWARE_MANIFEST, targetPublished} from './firmware-manifest.ts';
import {fetchVerifiedFirmware, isAllowedFirmwareUrl, isPublished, isSameOriginFirmwareUrl} from './manifest.ts';
import {FLASHER_TARGETS} from './targets.ts';

const SHA = 'af840beae0e4e5ccea949f0722ec63b84a0ae0f315dae8a0e967e30d757c6a45';
const SIZE = 894464;
const FILE = 'OpenFC-Lite_betaflight-2026.6.3-d6939ca_cfg-3b9d568_OPENFC_LITE.uf2';
const LITE = FLASHER_TARGETS.find((t) => t.target === 'OPENFC_LITE_RP2350B')!;
const MINI = FLASHER_TARGETS.find((t) => t.target === 'OPENFC_LITE_MINI_RP2350A')!;
const PAGE = 'https://opendrone.be/guides/flash';

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url));
const asset = new Uint8Array(read(`../../../public/firmware/openfc-lite/${FILE}`));
const lite = FIRMWARE_MANIFEST.find((r) => r.target === LITE.target)!;
const mini = FIRMWARE_MANIFEST.find((r) => r.target === MINI.target)!;
function fetcher(bytes: Uint8Array, seen: string[] = []): typeof fetch {
  return (async (url: string) => {
    seen.push(String(url));
    return new Response(bytes.slice());
  }) as unknown as typeof fetch;
}

describe('the asset and its pin', () => {
  it('public/firmware/openfc-lite/<file> is the FC QC image byte for byte (testing fc_images)', () => {
    assert.equal(asset.length, SIZE);
    assert.equal(createHash('sha256').update(asset).digest('hex'), SHA);
  });

  it('the manifest pins it same-origin with size, SHA-256, version and config ref', () => {
    assert.equal(lite.url, `/firmware/openfc-lite/${FILE}`);
    assert.equal(lite.size, SIZE);
    assert.equal(lite.sha256, SHA);
    assert.equal(lite.version, 'Betaflight 2026.6.3');
    assert.equal(lite.channel, 'beta');
    assert.equal(lite.source?.configRef, '3b9d568');
    assert.equal(lite.source?.buildTarget, 'OPENFC_LITE');
    assert.equal(lite.source?.firmwareUrl, 'https://github.com/OpenDrone-hw/betaflight/tree/d6939ca84d');
    assert.equal(lite.source?.configUrl, 'https://github.com/OpenDrone-hw/betaflight-config/tree/3b9d568418');
    assert.equal(mini.source?.buildTarget, 'OPENFC_LITE_MINI_RP2350A');
    assert.equal(mini.sha256.slice(0, 7), 'd489c7a', 'the Mini image that passed FC QC');
    assert.ok(isPublished(lite) && isPublished(mini));
    assert.ok(targetPublished(LITE.target) && targetPublished(MINI.target));
    for (const t of ['OPENESC_20_F421', 'OPENESC_30X30']) assert.equal(targetPublished(t), false, t);
  });

  it('the URL is same-origin, so connect-src \'self\' covers it (CSP unchanged)', () => {
    assert.ok(isSameOriginFirmwareUrl(lite.url));
    assert.equal(isAllowedFirmwareUrl(lite.url), false, 'not an external host');
    assert.equal(new URL(lite.url!, PAGE).origin, 'https://opendrone.be');
    const entry = read('../../entry.server.tsx').toString();
    const connect = /connectSrc:\s*\[([^\]]*)\]/.exec(entry)?.[1] ?? '';
    assert.deepEqual(
      connect.split(',').map((s) => s.trim()).filter(Boolean),
      [`"'self'"`, "'https://cdn.shopify.com'", "'https://challenges.cloudflare.com'", "'https://plausible.io'"],
    );
  });

  it('the same-origin rule refuses anything but a plain /firmware/<board>/<file> path', () => {
    for (const u of [
      '/firmware/openfc-lite/../x.uf2',
      '/firmware/openfc-lite/.x.uf2',
      '/firmware/x.uf2',
      '//evil.example/firmware/a/b.uf2',
      'https://evil.example/firmware/a/b.uf2',
      '/firmware/openfc-lite/a.uf2?x=1',
      '/firmware-staging/a.uf2',
    ]) {
      assert.equal(isSameOriginFirmwareUrl(u), false, u);
    }
  });

  it('every same-origin pin has its file in public/, matching size and SHA-256; every file there is pinned', () => {
    const pinned = FIRMWARE_MANIFEST.filter((r) => isSameOriginFirmwareUrl(r.url));
    assert.ok(pinned.length > 0);
    for (const r of pinned) {
      const path = new URL(`../../../public${r.url}`, import.meta.url);
      assert.ok(existsSync(path), `${r.target}: ${r.url} is missing from public/`);
      const bytes = readFileSync(path);
      assert.equal(bytes.length, r.size, r.url!);
      assert.equal(createHash('sha256').update(bytes).digest('hex'), r.sha256, `${r.url}: a new build needs a new file name and a new pin`);
    }
    const root = new URL('../../../public/firmware/', import.meta.url);
    const files = (readdirSync(root, {recursive: true}) as string[])
      .map((f) => f.split(sep).join('/'))
      .filter((f) => statSync(new URL(f, root)).isFile())
      .map((f) => `/firmware/${f}`);
    assert.deepEqual(files.sort(), pinned.map((r) => r.url).sort(), 'every file under public/firmware/ is pinned');
  });

  it('the static assets get immutable caching for /firmware/*', () => {
    assert.match(read('../../../public/_headers').toString(), /\/firmware\/\*\r?\n\s+Cache-Control: public, max-age=31536000, immutable/);
  });
});

describe('size + SHA-256 before the file is parsed or saved', () => {
  it('fetches same-origin and accepts the exact bytes', async () => {
    const seen: string[] = [];
    const r = await fetchVerifiedFirmware(lite, PAGE, fetcher(asset, seen));
    assert.equal(r.sha256, SHA);
    assert.deepEqual(seen, [`https://opendrone.be/firmware/openfc-lite/${FILE}`]);
  });

  it('one flipped byte: refused with a checksum message', async () => {
    const bad = asset.slice();
    bad[1000] = bad[1000]! ^ 0xff;
    await assert.rejects(fetchVerifiedFirmware(lite, PAGE, fetcher(bad)), /checksum does not match the pinned SHA-256/);
  });

  it('wrong size: refused with a size message', async () => {
    await assert.rejects(fetchVerifiedFirmware(lite, PAGE, fetcher(asset.slice(0, SIZE - 512))), new RegExp(`size ${SIZE - 512} does not match the pinned size \\(${SIZE}\\)`));
  });
});
