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

test('the facts match the flasher identity data: products, ESC image name, FC build target', () => {
  for (const b of BOARD_FIRMWARE) {
    const fc = FLASHER_TARGETS.find((t) => t.target === b.target);
    const esc = ESC_TARGETS.find((t) => t.target === b.target);
    assert.ok(fc || esc, b.target);
    assert.equal(b.product, (fc ?? esc)!.product);
    if (esc) assert.equal(b.shipped.target, esc.firmwareName);
    if (fc) assert.equal(b.shipped.target, PINNED[b.target]?.source?.buildTarget);
  }
});

test('both OpenESC sizes ship the same image; upstream has a target per size, never a generic AT32 one', () => {
  const s20 = boardFirmware('OPENESC_20_F421');
  const s30 = boardFirmware('OPENESC_30X30');
  assert.deepEqual(s20.shipped, s30.shipped);
  assert.equal(s20.upstream?.target, 'OPENESC_20_F421');
  assert.equal(s30.upstream?.target, 'OPENESC_30_F421');
  for (const b of [s20, s30]) assert.match(b.upstream?.target ?? '', /^OPENESC_(20|30)_F421$/);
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
    literals.add(`${b.family} ${b.shipped.version}`);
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
