import {appCss} from './test-css.ts';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {directInstallEnabled} from './flasher/direct-install.ts';
import {CHIP_PACKAGE_VERIFIED, PICOBOOT_WRITE_VERIFIED} from './flasher/targets.ts';
import {GUIDE_FAMILIES} from './guides.ts';

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');

test('one gate: the one-button install is on only for the staging bench or a per-SHA hardware record', () => {
  assert.equal(directInstallEnabled(true), true);
  assert.equal(CHIP_PACKAGE_VERIFIED || PICOBOOT_WRITE_VERIFIED, false, 'the global flags stay false');
  assert.equal(directInstallEnabled(false), false, 'no published SHA has one-button evidence');
  assert.equal(directInstallEnabled(false, 'OPENFC_LITE_RP2350B'), false);
  assert.equal(directInstallEnabled(false, 'OPENFC_LITE_MINI_RP2350A'), false);
});

test('no guide page carries a one-button variant', () => {
  for (const f of GUIDE_FAMILIES) for (const p of f.pages) assert.equal(p.direct, undefined, `${f.id}/${p.slug}`);
});

test('the guide pages, the firmware page and the flasher read the gate from the same helper', () => {
  assert.match(read('../routes/guides.$family.$step.tsx'), /const page = resolveGuidePage\(basePage, useDirectInstallEnabled\(\)\);/);
  assert.match(read('./flasher/ui/use-direct-install.ts'), /return directInstallEnabled\(useStagingBench\(\)\);/);
  const flash = read('../routes/guides.flash.tsx');
  assert.match(flash, /const bench = useDirectInstallEnabled\(\);/);
  assert.match(flash, /\{bench \? \(\s*<div className="mt-10">\s*<h3 className="gd-section-title">Bench: install from this page<\/h3>\s*<FcFlasher/);
});

test('guide pages and the firmware page use the dark code chip (no light-on-light code)', () => {
  const css = appCss();
  assert.match(css, /\.flash-page code,\s*\.guide-page code \{\s*background: color-mix\(in srgb, var\(--color-text\) 10%, var\(--color-bg-card\)\);\s*color: var\(--color-text\);/);
  for (const route of ['guides.$family.$step.tsx', 'guides._index.tsx', 'guides.flash.tsx']) {
    assert.match(read(`../routes/${route}`), /<article className="page-shell guide-page">/, route);
  }
});

test('firmware page: board cards with real photos, one Download button, no checkbox gate, details at the bottom', () => {
  const flash = read('../routes/guides.flash.tsx');
  assert.match(flash, /role="radiogroup" aria-label="Your board"/);
  assert.match(flash, /src=\{`\/boards\/\$\{b\.photo\}\/front-w400\.webp`\}/);
  assert.match(flash, />\s*Download firmware\s*</);
  assert.doesNotMatch(flash, /type="checkbox"|backed up my config|Other ways|Coming soon/);
  assert.ok(flash.indexOf('<details className="gd-details">') > flash.indexOf('Download firmware'));
  assert.match(flash, /<div aria-live="polite" aria-atomic="true" className="sr-only">/);
});

test('firmware page lists all four boards; the OpenESC 30x30 is a normal card', () => {
  const flash = read('../routes/guides.flash.tsx');
  for (const key of ['openfc-lite', 'openfc-lite-mini', 'openesc-20x20', 'openesc-30x30']) {
    assert.match(flash, new RegExp(`key: '${key}'`), key);
  }
  assert.doesNotMatch(flash, /comingSoon|disabled: true/);
});

test('guide callouts with items render a real <ol>', () => {
  const step = read('../routes/guides.$family.$step.tsx');
  assert.match(step, /\{callout\.items\?\.length \? \(\s*<ol className="mt-1 list-decimal pl-5[^"]*">/);
});
