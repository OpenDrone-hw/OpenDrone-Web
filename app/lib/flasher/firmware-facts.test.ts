import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readdirSync, readFileSync} from 'node:fs';
import {
  BOARD_FIRMWARE,
  FIRMWARE_MANIFEST,
  PINNED,
  boardFirmware,
  firmwareFacts,
  upstreamFileName,
  type PinnedTarget,
} from './firmware-manifest.ts';
import {isPublished} from './manifest.ts';
import readmeFirmware from '../../../content/firmware.json' with {type: 'json'};
import {ESC_TARGETS, FLASHER_TARGETS} from './targets.ts';

const ORIGIN = 'https://opendrone.be';
const facts = firmwareFacts(ORIGIN);

test('/api/firmware.json is BOARDS and the production PINNED, one entry per board, in order', () => {
  assert.equal(facts.source, 'https://opendrone.be/guides/flash');
  assert.equal(facts.boards.length, BOARD_FIRMWARE.length);
  BOARD_FIRMWARE.forEach((b, i) => {
    const out = facts.boards[i];
    assert.equal(out.product, b.product);
    assert.equal(out.name, `${b.line} ${b.size}`);
    assert.equal(out.firmware, b.family);
    assert.deepEqual(out.shipped, b.shipped);
    assert.equal(out.advice, b.advice);
    const pin = PINNED[b.target];
    const release = FIRMWARE_MANIFEST.find((r) => r.target === b.target);
    if (pin && release && isPublished(release)) {
      assert.deepEqual(out.published, {
        version: pin.version.replace(`${b.family} `, ''),
        url: new URL(pin.url, ORIGIN).href,
        sha256: pin.sha256,
      });
    } else {
      assert.equal(out.published, null);
    }
    assert.deepEqual(
      out.upstream,
      b.upstream
        ? {release: `${b.upstream.family} ${b.upstream.firstVersion} or newer`, file: upstreamFileName(b.upstream), url: b.upstream.releasesUrl}
        : null,
    );
  });
});

test('the JSON keeps exactly the agreed fields', () => {
  for (const b of facts.boards) {
    assert.deepEqual(Object.keys(b), ['product', 'name', 'firmware', 'shipped', 'published', 'upstream', 'advice']);
    assert.deepEqual(Object.keys(b.shipped), ['version', 'target', 'bootloader']);
    if (b.published) assert.deepEqual(Object.keys(b.published), ['version', 'url', 'sha256']);
    if (b.upstream) assert.deepEqual(Object.keys(b.upstream), ['release', 'file', 'url']);
  }
});

test('the facts match the flasher identity data: every product has its target', () => {
  for (const b of BOARD_FIRMWARE) {
    const fc = FLASHER_TARGETS.find((t) => t.target === b.target);
    const esc = ESC_TARGETS.find((t) => t.target === b.target);
    assert.ok(fc || esc, b.target);
    assert.equal(b.product, (fc ?? esc)!.product);
  }
});

test('an OpenFC shipped build names every build its QC record shows; the QC images are the pinned files', () => {
  for (const t of ['OPENFC_LITE_RP2350B', 'OPENFC_LITE_MINI_RP2350A'] as const) {
    const b = boardFirmware(t);
    const qc = b.qc ?? [];
    assert.equal(qc.length, 2, t);
    assert.equal(b.shipped.version, '2026.12.0-alpha or 2026.6.3', t);
    assert.equal(b.shipped.target, [...new Set(qc.map((q) => q.target))].join(' or '), t);
    for (const q of qc) assert.match(q.sha256, /^[0-9a-f]{64}$/);
    const pin = PINNED[t]!;
    const pinned = qc.find((q) => q.sha256 === pin.sha256);
    assert.ok(pinned, `${t}: the published file is one of the QC images`);
    assert.equal(`Betaflight ${pinned.version}`, pin.version);
    assert.equal(pinned.target, pin.source?.buildTarget);
    assert.match(b.advice, /version in the Betaflight CLI/);
    assert.ok(b.advice.includes(`checked ${pin.version} file from /guides/flash`), t);
  }
  assert.equal(boardFirmware('OPENFC_LITE_RP2350B').shipped.target, 'OPENFC_LITE_RP2350B or OPENFC_LITE');
});

test('both OpenESC sizes ship the same image and update with the file of that name, never a generic AT32 one', () => {
  const s20 = boardFirmware('OPENESC_20_F421');
  const s30 = boardFirmware('OPENESC_30X30');
  assert.deepEqual(s20.shipped, s30.shipped);
  for (const b of [s20, s30]) assert.equal(b.upstream?.target, 'OPENESC_20_F421');
});

test('the OpenESC 30x30 says what the firmware table of its README says', () => {
  const readme = readmeFirmware['openesc-30x30'];
  assert.match(readme.officialRelease, /^\d+\.\d+ or newer$/);
  const out = facts.boards.find((b) => b.product === 'openesc-30x30')!;
  assert.deepEqual(out.shipped, {version: readme.shipsWith, target: readme.target, bootloader: readme.bootloader});
  assert.equal(out.upstream?.release, `AM32 ${readme.officialRelease}`);
  assert.equal(out.upstream?.file, `AM32_${readme.target}_<version>.hex`);
});

test('the route serves firmwareFacts() and nothing else', () => {
  const route = readFileSync(new URL('../../routes/api.firmware[.json].tsx', import.meta.url), 'utf8');
  assert.match(route, /JSON\.stringify\(firmwareFacts\(SITE_ORIGIN\)/);
  assert.match(route, /'Cache-Control': 'public, max-age=600'/);
});

test('no other flasher module restates a shipped version or bootloader', () => {
  const dir = new URL('./', import.meta.url);
  const literals = new Set<string>();
  for (const t of Object.keys(PINNED) as PinnedTarget[]) {
    const b = boardFirmware(t);
    for (const v of b.qc?.map((q) => q.version) ?? [b.shipped.version]) literals.add(`${b.family} ${v}`);
    if (b.shipped.bootloader) literals.add(b.shipped.bootloader);
  }
  const files = readdirSync(dir, {recursive: true, encoding: 'utf8'}).filter(
    (f) => /\.tsx?$/.test(f) && !f.endsWith('.test.ts') && f !== 'firmware-manifest.ts',
  );
  for (const f of files) {
    const src = readFileSync(new URL(f, dir), 'utf8');
    for (const lit of literals) assert.ok(!src.includes(lit), `${f} restates "${lit}": read it from firmware-manifest.ts BOARDS`);
  }
});
