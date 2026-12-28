import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {describe, it} from 'node:test';
import {FLASH_PATH, flashRedirectTarget, LEGACY_FLASH_PATHS} from './flash-path.ts';

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');

describe('the firmware page lives at /guides/flash', () => {
  it('is a sibling of the guides', () => {
    assert.equal(FLASH_PATH, '/guides/flash');
  });

  it('the old URLs and their locale variants redirect there, keeping the query', () => {
    assert.deepEqual([...LEGACY_FLASH_PATHS], ['/flash', '/en/flash', '/nl/flash', '/fr/flash']);
    assert.equal(flashRedirectTarget('https://opendrone.be/flash'), '/guides/flash');
    assert.equal(flashRedirectTarget('https://opendrone.be/flash?board=openfc-lite&x=1'), '/guides/flash?board=openfc-lite&x=1');
    assert.equal(flashRedirectTarget('https://opendrone.be/nl/flash/?esc=1'), '/guides/flash?esc=1');
  });

  it('routes.ts mounts the 301 on every legacy path, outside app/routes', () => {
    const routes = read('../routes.ts');
    assert.match(routes, /LEGACY_FLASH_PATHS\.map\(\(path\) =>\s*route\(path, 'redirects\/flash\.tsx'/);
    assert.match(routes, /\.\.\.flashRedirects\]/);
    const redirect = read('../redirects/flash.tsx');
    assert.match(redirect, /redirect\(flashRedirectTarget\(request\.url\), 301\)/);
    assert.throws(() => read('../routes/flash.tsx'), /ENOENT/, 'app/routes/flash.tsx must be gone, or flatRoutes serves /flash twice');
    assert.ok(read('../routes/guides.flash.tsx').includes('downloadFcFirmware'), 'the firmware page lives at /guides/flash');
  });
});

describe('links to the firmware page', () => {
  it('no page may use USB or serial', () => {
    assert.match(read('../entry.server.tsx'), /serial=\(\), usb=\(\)/);
  });

  const files = [
    '../components/Header.tsx',
    '../components/Footer.tsx',
    './header-menu.ts',
    '../routes/support.tsx',
    '../routes/products.$handle.tsx',
    '../routes/guides._index.tsx',
    '../routes/guides.openesc.tsx',
    './llms-feed.ts',
    './guides.ts',
  ];

  it('no page links to the old /flash URL', () => {
    for (const f of files) {
      const src = read(f);
      assert.doesNotMatch(src, /(?:to|href|url)[=:]\s*["'{]?\s*["']\/flash["'/#?]/, f);
      assert.doesNotMatch(src, /\]\(\/flash[)#?]/, f);
      assert.doesNotMatch(src, /\$\{origin\}\/flash\b/, f);
    }
  });

  it('the footer, support tile and PDP point at /guides/flash', () => {
    // The header menu and phone drawer no longer list the firmware page (header-menu.test.ts).
    const footer = read('../components/Footer.tsx');
    assert.match(footer, /\{to: '\/guides\/flash', copy: 'nav_flash'\}/);
    assert.match(footer, /\{to: '\/guides', copy: 'nav_guides'\}/, 'footer "Firmware guides" still points at the index');
    assert.match(read('../routes/support.tsx'), /to="\/guides\/flash"/);
    assert.match(read('../routes/products.$handle.tsx'), /to=\{`\/guides\/flash\$\{flashBoardKey\(/, 'the PDP opens /guides/flash on its board card');
  });

  it('the cards of the guides index open their guide', () => {
    const index = read('../routes/guides._index.tsx');
    assert.match(index, /title: 'OpenFC Lite', line: 'card_openfc', href: OPENFC_GUIDE\.path/);
    assert.match(index, /title: 'OpenESC', line: 'card_openesc', href: OPENESC_GUIDE\.path/);
    assert.match(index, /<a className="product-card-link" href=\{'slug' in card/);
  });

  it('the firmware page carries the guide back link and breadcrumb', () => {
    const page = read('../routes/guides.flash.tsx');
    assert.match(page, /<Link prefetch="intent" to="\/guides">/);
    assert.match(page, /\{name: OPENFC_GUIDE\.title, path: OPENFC_GUIDE\.path\}/);
  });
});
