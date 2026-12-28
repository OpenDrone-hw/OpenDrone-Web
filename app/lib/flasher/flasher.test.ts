import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {join} from 'node:path';
import {describe, it} from 'node:test';
import {foreignBoardNames} from './fc-download.ts';
import {FIRMWARE_MANIFEST, PINNED, pinToRelease, type FirmwarePin} from './firmware-manifest.ts';
import {
  FirmwareNotPublishedError,
  PLACEHOLDER_SHA256,
  fetchVerifiedFirmware,
  isAllowedFirmwareUrl,
  isPublished,
  sha256Hex,
  verifyFirmwareBytes,
  type FirmwareRelease,
} from './manifest.ts';
import {FLASHER_TARGETS} from './targets.ts';
import {UF2_FAMILY, Uf2Error, imageContainsAscii, parseUf2} from './uf2.ts';

const MINI = FLASHER_TARGETS.find((t) => t.target === 'OPENFC_LITE_MINI_RP2350A')!;
const LITE = FLASHER_TARGETS.find((t) => t.target === 'OPENFC_LITE_RP2350B')!;

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

/** Build a UF2 in memory: `pages` payload pages from 0x10000000, optional ABSOLUTE erratum block first. */
function makeUf2(opts: {pages: number; name: string; family?: number; absolute?: boolean; addrBase?: number}): Uint8Array {
  const blocks: Uint8Array[] = [];
  const block = (addr: number, blockNo: number, numBlocks: number, family: number, fill: (d: Uint8Array) => void) => {
    const b = new Uint8Array(512);
    const v = new DataView(b.buffer);
    v.setUint32(0, 0x0a324655, true);
    v.setUint32(4, 0x9e5d5157, true);
    v.setUint32(8, 0x00002000, true);
    v.setUint32(12, addr, true);
    v.setUint32(16, 256, true);
    v.setUint32(20, blockNo, true);
    v.setUint32(24, numBlocks, true);
    v.setUint32(28, family, true);
    fill(b.subarray(32, 32 + 256));
    v.setUint32(508, 0x0ab16f30, true);
    blocks.push(b);
  };
  if (opts.absolute) block(0x10ffff00, 0, 2, UF2_FAMILY.ABSOLUTE, (d) => d.fill(0xef));
  const base = opts.addrBase ?? 0x10000000;
  for (let i = 0; i < opts.pages; i++) {
    block(base + i * 256, i, opts.pages, opts.family ?? UF2_FAMILY.RP2350_ARM_S, (d) => {
      d.fill(i & 0xff);
      if (i === 5) d.set(new TextEncoder().encode(opts.name), 16);
    });
  }
  const out = new Uint8Array(blocks.length * 512);
  blocks.forEach((b, i) => out.set(b, i * 512));
  return out;
}

const uf2Opts = {familyId: UF2_FAMILY.RP2350_ARM_S, flashSize: 2 * 1024 * 1024};

const TEST_RELEASE_URL = 'https://github.com/OpenDrone-hw/OpenFC-Lite-Mini/releases/download/v0.0.0-test/test.uf2';

const published = (over: Partial<FirmwareRelease> = {}): FirmwareRelease => ({
  target: MINI.target,
  kind: 'betaflight-uf2',
  version: 'test',
  firmware: 'test',
  channel: 'stable',
  released: '2026-11-02',
  url: TEST_RELEASE_URL,
  size: 4,
  sha256: 'a'.repeat(64),
  published: true,
  ...over,
});

// ---------------------------------------------------------------------------
// UF2
// ---------------------------------------------------------------------------

describe('UF2 parse, family and range checks', () => {
  it('parses an image and finds its target name', () => {
    const img = parseUf2(makeUf2({pages: 40, name: MINI.target}), uf2Opts);
    assert.equal(img.pages.length, 40);
    assert.equal(img.start, 0x10000000);
    assert.equal(img.end, 0x10000000 + 40 * 256);
    assert.ok(imageContainsAscii(img, MINI.target));
    assert.ok(!imageContainsAscii(img, LITE.target));
  });
  it('skips the ABSOLUTE erratum block, numbered on its own or inside the run', () => {
    const own = parseUf2(makeUf2({pages: 10, name: MINI.target, absolute: true}), uf2Opts);
    assert.equal(own.ignoredBlocks, 1);
    const f = makeUf2({pages: 10, name: MINI.target, absolute: true});
    const v = new DataView(f.buffer);
    v.setUint32(20, 0, true);
    v.setUint32(24, 11, true);
    for (let i = 1; i <= 10; i++) {
      v.setUint32(i * 512 + 20, i, true);
      v.setUint32(i * 512 + 24, 11, true);
    }
    assert.equal(parseUf2(f, uf2Opts).pages.length, 10);
    assert.throws(() => parseUf2(f.slice(0, 512 * 10), uf2Opts), /truncated/);
  });
  it('rejects RISC-V, RP2040 and other families', () => {
    assert.throws(() => parseUf2(makeUf2({pages: 4, name: 'x', family: UF2_FAMILY.RP2350_RISCV}), uf2Opts), Uf2Error);
    assert.throws(() => parseUf2(makeUf2({pages: 4, name: 'x', family: UF2_FAMILY.RP2040}), uf2Opts), /family/);
  });
  it('rejects a truncated file and a partial block', () => {
    const f = makeUf2({pages: 20, name: 'x'});
    assert.throws(() => parseUf2(f.slice(0, 512 * 10), uf2Opts), /truncated/);
    assert.throws(() => parseUf2(f.slice(0, 700), uf2Opts), /512-byte/);
  });
  it('rejects addresses outside the board flash', () => {
    assert.throws(() => parseUf2(makeUf2({pages: 20, name: 'x'}), {...uf2Opts, flashSize: 4096}), /outside/);
    assert.throws(() => parseUf2(makeUf2({pages: 2, name: 'x', addrBase: 0x20000000}), uf2Opts), /outside/);
  });
  it('rejects a bad magic and a duplicate address', () => {
    const bad = makeUf2({pages: 4, name: 'x'});
    bad[512 * 3] = 0;
    assert.throws(() => parseUf2(bad, uf2Opts), /magic/);
    const dup = makeUf2({pages: 4, name: 'x'});
    new DataView(dup.buffer).setUint32(512 + 12, 0x10000000, true);
    assert.throws(() => parseUf2(dup, uf2Opts), /twice/);
  });
  // R3: real Betaflight UF2s. Set FLASHER_REAL_UF2_DIR to a folder holding the
  // release .uf2 files (named with their target) to run this; skipped otherwise.
  const realDir = process.env.FLASHER_REAL_UF2_DIR;
  it('parses the real Betaflight release UF2s', {skip: !realDir}, () => {
    const files = readdirSync(realDir!).filter((n) => n.endsWith('.uf2'));
    assert.ok(files.length > 0);
    for (const f of files) {
      const name = FIRMWARE_MANIFEST.find((r) => r.url?.endsWith(`/${f}`))?.source?.buildTarget
        ?? FLASHER_TARGETS.find((t) => f.includes(t.target))?.target;
      assert.ok(name, `Unknown board in ${f}`);
      const img = parseUf2(new Uint8Array(readFileSync(join(realDir!, f))), uf2Opts);
      assert.equal(img.start, 0x10000000, f);
      assert.ok(imageContainsAscii(img, name), f);
      assert.deepEqual(foreignBoardNames((n) => imageContainsAscii(img, n), name), [], f);
    }
  });
});

// ---------------------------------------------------------------------------
// Manifest and hashes
// ---------------------------------------------------------------------------

describe('pinned manifest and hash verification', () => {
  it('published entries are complete and same-origin; unpublished ones are placeholders', () => {
    for (const r of FIRMWARE_MANIFEST) {
      if (r.published) assert.ok(isPublished(r), `${r.target} is marked published but incomplete`);
      else assert.ok(!isPublished(r));
    }
  });
  it('a placeholder never passes, even with a matching size', async () => {
    const ph = published({sha256: PLACEHOLDER_SHA256, published: false, url: null, size: 4});
    await assert.rejects(verifyFirmwareBytes(ph, new Uint8Array(4)), FirmwareNotPublishedError);
    await assert.rejects(verifyFirmwareBytes({...ph, published: true}, new Uint8Array(4)), FirmwareNotPublishedError);
    let fetched = false;
    const spy = (async () => {
      fetched = true;
      return new Response(new Uint8Array(4));
    }) as unknown as typeof fetch;
    await assert.rejects(fetchVerifiedFirmware(ph, 'https://opendrone.be/flash', spy), /not published yet/);
    assert.equal(fetched, false, 'placeholder must not be fetched');
    for (const r of FIRMWARE_MANIFEST.filter((x) => !x.published)) {
      await assert.rejects(verifyFirmwareBytes(r, new Uint8Array(r.size || 1)), FirmwareNotPublishedError);
    }
  });
  it('a published entry with a real hash is not published until the flag is set', async () => {
    const bytes = new TextEncoder().encode('firmware');
    const r = published({size: bytes.length, sha256: await sha256Hex(bytes), published: false});
    await assert.rejects(verifyFirmwareBytes(r, bytes), FirmwareNotPublishedError);
    assert.equal(await verifyFirmwareBytes({...r, published: true}, bytes), r.sha256);
  });
  it('rejects a modified file, a wrong size, and a cross-origin URL', async () => {
    const bytes = new TextEncoder().encode('firmware');
    const r = published({size: bytes.length, sha256: await sha256Hex(bytes)});
    const bad = bytes.slice();
    bad[0] ^= 1;
    await assert.rejects(verifyFirmwareBytes(r, bad), /checksum/);
    await assert.rejects(verifyFirmwareBytes(r, bytes.slice(1)), /size/);
    const fake = (async () => new Response(bytes.slice().buffer as ArrayBuffer)) as unknown as typeof fetch;
    assert.equal((await fetchVerifiedFirmware(r, 'https://opendrone.be/flash', fake)).sha256, r.sha256);
    assert.ok(!isPublished({...r, url: 'https://evil.example/x.uf2'}));
    assert.ok(!isPublished({...r, url: '//evil.example/x.uf2'}));
    assert.ok(!isPublished({...r, url: '/firmware/test.uf2'}), 'same-origin paths are not on the allowlist');
  });
  it('F11: alpha builds are channel alpha, never stable', () => {
    for (const r of FIRMWARE_MANIFEST) {
      if (/alpha/i.test(r.firmware) || /alpha/i.test(r.version)) assert.equal(r.channel, 'alpha', r.target);
    }
  });
  it('uppercase or short hashes are placeholders', () => {
    assert.ok(!isPublished(published({sha256: 'A'.repeat(64)})));
    assert.ok(!isPublished(published({sha256: 'a'.repeat(63)})));
  });
});

describe('PINNED release assets (one line per board)', () => {
  const goodPin: FirmwarePin = {
    version: 'v1.0.0',
    url: 'https://github.com/OpenDrone-hw/OpenESC-20x20/releases/download/v1.0.0/AM32_OPENESC_20_F421_2.21.hex',
    sha256: 'ab'.repeat(32),
    size: 76543,
    channel: 'stable',
  };
  it('ships both OpenFC Lite boards pinned (beta until their target is upstream); the ESCs offer nothing', () => {
    for (const [t, v] of Object.entries(PINNED)) if (!t.startsWith('OPENFC_')) assert.equal(v, null, t);
    assert.equal(FIRMWARE_MANIFEST.length, Object.keys(PINNED).length);
    for (const r of FIRMWARE_MANIFEST) assert.equal(isPublished(r), r.target.startsWith('OPENFC_'), r.target);
    for (const t of ['OPENFC_LITE_RP2350B', 'OPENFC_LITE_MINI_RP2350A'] as const) {
      const r = FIRMWARE_MANIFEST.find((x) => x.target === t)!;
      assert.notEqual(r.channel, 'stable', 'an FC build with a target that is not upstream is never labelled stable');
    }
  });
  it('a null pin is blocked as not published and never fetched', async () => {
    const r = pinToRelease('OPENESC_20_F421', null);
    assert.equal(r.published, false);
    assert.ok(!isPublished(r));
    await assert.rejects(verifyFirmwareBytes(r, new Uint8Array(1)), FirmwareNotPublishedError);
    let fetched = false;
    const spy = (async () => {
      fetched = true;
      return new Response(new Uint8Array(1));
    }) as unknown as typeof fetch;
    await assert.rejects(fetchVerifiedFirmware(r, 'https://opendrone.be/flash', spy), /not published yet/);
    assert.equal(fetched, false);
  });
  it('a complete pin passes structural validation', () => {
    const r = pinToRelease('OPENESC_20_F421', goodPin);
    assert.ok(isPublished(r));
    assert.equal(r.kind, 'am32-hex');
  });
  it('a malformed pin is blocked', () => {
    const bad: Partial<FirmwarePin>[] = [
      {sha256: 'AB'.repeat(32)},
      {sha256: 'ab'.repeat(31)},
      {sha256: 'zz'.repeat(32)},
      {size: 0},
      {size: -1},
      {size: 1.5},
      {size: 5 * 1024 * 1024},
      {version: ''},
      {version: '   '},
      {url: ''},
      {channel: 'nightly' as FirmwarePin['channel']},
    ];
    for (const over of bad) {
      assert.ok(!isPublished(pinToRelease('OPENESC_20_F421', {...goodPin, ...over})), JSON.stringify(over));
    }
  });
  it('a non-allowlisted URL is blocked', () => {
    const urls = [
      'http://github.com/OpenDrone-hw/OpenESC-20x20/releases/download/v1.0.0/a.hex',
      'https://evil.example/OpenDrone-hw/OpenESC-20x20/releases/download/v1.0.0/a.hex',
      'https://github.com.evil.example/OpenDrone-hw/OpenESC-20x20/releases/download/v1.0.0/a.hex',
      'https://github.com/someone-else/OpenESC-20x20/releases/download/v1.0.0/a.hex',
      'https://github.com/OpenDrone-hw/OpenESC-20x20/raw/main/firmware/a.hex',
      'https://github.com/OpenDrone-hw/OpenESC-20x20/blob/main/a.hex',
      'https://raw.githubusercontent.com/OpenDrone-hw/OpenESC-20x20/main/a.hex',
      'https://objects.githubusercontent.com/OpenDrone-hw/OpenESC-20x20/releases/download/v1.0.0/a.hex',
      'https://github.com:8443/OpenDrone-hw/OpenESC-20x20/releases/download/v1.0.0/a.hex',
      'https://user@github.com/OpenDrone-hw/OpenESC-20x20/releases/download/v1.0.0/a.hex',
      'https://github.com/OpenDrone-hw/OpenESC-20x20/releases/download/v1.0.0/a.hex?x=1',
      'https://github.com/OpenDrone-hw/OpenESC-20x20/releases/download/v1.0.0/a.hex#f',
      'https://github.com/OpenDrone-hw/x/releases/download/../../../evil/a.hex',
      'https://GITHUB.com/OpenDrone-hw/OpenESC-20x20/releases/download/v1.0.0/a.hex',
      '/firmware/openfc/a.uf2', // same-origin paths are a separate rule (isSameOriginFirmwareUrl), never isAllowedFirmwareUrl
      '//github.com/OpenDrone-hw/OpenESC-20x20/releases/download/v1.0.0/a.hex',
    ];
    assert.ok(isAllowedFirmwareUrl(goodPin.url));
    for (const url of urls) {
      const sameOrigin = url.startsWith('/firmware/');
      assert.ok(!isAllowedFirmwareUrl(url), url);
      if (sameOrigin) continue;
      assert.ok(!isPublished(pinToRelease('OPENESC_20_F421', {...goodPin, url})), url);
    }
  });
});
