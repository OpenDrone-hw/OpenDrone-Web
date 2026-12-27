import {appCss} from './test-css.ts';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {directInstallEnabled} from './flasher/direct-install.ts';
import {BOARD_FIRMWARE} from './flasher/firmware-manifest.ts';
import {CHIP_PACKAGE_VERIFIED, PICOBOOT_WRITE_VERIFIED} from './flasher/targets.ts';

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');

test('one gate: the one-button install is on only for the staging bench or a per-SHA hardware record', () => {
  assert.equal(directInstallEnabled(true), true);
  assert.equal(CHIP_PACKAGE_VERIFIED || PICOBOOT_WRITE_VERIFIED, false, 'the global flags stay false');
  assert.equal(directInstallEnabled(false), false, 'no published SHA has one-button evidence');
  assert.equal(directInstallEnabled(false, 'OPENFC_LITE_RP2350B'), false);
  assert.equal(directInstallEnabled(false, 'OPENFC_LITE_MINI_RP2350A'), false);
});

test('no guide page offers the one-button install; the flasher reads the gate from one helper', () => {
  for (const f of ['../routes/guides.flash.tsx', '../routes/guides.openesc.tsx', '../components/GuideSteps.tsx']) {
    assert.doesNotMatch(read(f).replace(/\/\*[\s\S]*?\*\//g, ''), /FcFlasher|EscFlasher|useDirectInstallEnabled/, f);
  }
  assert.match(read('./flasher/ui/use-direct-install.ts'), /return directInstallEnabled\(useStagingBench\(\)\);/);
});

test('guide pages and the firmware page use the dark code chip (no light-on-light code)', () => {
  const css = appCss();
  assert.match(css, /\.flash-page code,\s*\.guide-page code \{\s*background: color-mix\(in srgb, var\(--color-text\) 10%, var\(--color-bg-card\)\);\s*color: var\(--color-text\);/);
  for (const route of ['guides.openesc.tsx', 'guides._index.tsx', 'guides.flash.tsx']) {
    assert.match(read(`../routes/${route}`), /<article className="page-shell guide-page">/, route);
  }
});

test('firmware page: both sizes with real photos, one Download button, no checkbox gate, source at the bottom', () => {
  const flash = read('../routes/guides.flash.tsx');
  assert.match(flash, /role="radiogroup" aria-label=\{t\('pick_label'\)\}/);
  assert.match(flash, /src=\{`\/guide-photos\/openfc-\$\{size\}\.webp`\}/);
  assert.match(flash, /\{t\('download'\)\} \{board\.size\}/);
  assert.doesNotMatch(flash, /type="checkbox"|backed up my config|Other ways|Coming soon/);
  assert.ok(flash.indexOf('<Source board') > flash.indexOf('<GuideSteps'), 'source line at the bottom');
  assert.match(flash, /className="gd-status" data-tone=\{status\.tone\} aria-live="polite"/);
  assert.match(flash, /downloadFcFirmware\(board\.target, window\.location\.href\)/, 'the download is checked before it is saved');
});

test('firmware page lists both OpenFC Lite sizes; an OpenESC goes to its own page', () => {
  const flash = read('../routes/guides.flash.tsx');
  assert.match(flash, /FLASH_BOARDS: readonly Board\[\] = BOARD_FIRMWARE\.filter\(\(b\) => b\.family === 'Betaflight'\)/);
  assert.deepEqual(
    BOARD_FIRMWARE.map((b) => [b.product, b.family]),
    [['openfc-lite', 'Betaflight'], ['openfc-lite-mini', 'Betaflight'], ['openesc-20x20', 'AM32'], ['openesc-30x30', 'AM32']],
  );
  assert.match(flash, /get\('board'\)\?\.startsWith\('openesc'\)\) throw redirect\(OPENESC_GUIDE\.path, 301\)/);
});
