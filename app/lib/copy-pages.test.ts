import assert from 'node:assert/strict';
import {describe, it} from 'node:test';
import {copyPagesPrelude, copySubsetId, copyUsesIn, parseCopySubset} from './copy-pages.ts';

const FILES = {chrome: ['nav_shop', 'nav.cart.label'], home: ['hero_line1', 'hero_line2'], 'product-chrome': ['buy']};

describe('copy pages a module names', () => {
  it('takes only the keys written out in full', () => {
    const code = `copyText('chrome.nav_shop'); <Txt id="chrome.nav.cart.label" />`;
    assert.deepEqual(copyUsesIn(code, FILES), [{page: 'chrome', keys: ['nav.cart.label', 'nav_shop']}]);
  });

  it('takes the whole page for a template, a prefix or an unknown key', () => {
    assert.deepEqual(copyUsesIn('copyText(`home.hero_${n}`)', FILES), [{page: 'home', keys: null}]);
    assert.deepEqual(copyUsesIn(`copyText('home.hero_' + n)`, FILES), [{page: 'home', keys: null}]);
    assert.deepEqual(copyUsesIn(`copyText('home.hero_line1'); copyText('home.gone')`, FILES), [{page: 'home', keys: null}]);
    assert.deepEqual(copyUsesIn(`copyText('home.' + key)`, FILES), [{page: 'home', keys: null}]);
    assert.deepEqual(copyUsesIn(`copyText('chrome.nav_shop' + suffix)`, FILES), [{page: 'chrome', keys: null}]);
  });

  it('reads a page name with a hyphen and ignores doc comments', () => {
    const code = `/**\n * <Txt id="home.hero_line1" />\n */\n// 'chrome.nav_shop'\nsay('product-chrome.buy');`;
    assert.deepEqual(copyUsesIn(code, FILES), [{page: 'product-chrome', keys: ['buy']}]);
  });

  it('does not read a longer name that starts with a page', () => {
    assert.deepEqual(copyUsesIn(`'homes.x'; 'chromex.y'`, FILES), []);
  });

  it('round-trips a subset import and registers each page once', () => {
    const id = copySubsetId('chrome', ['nav.cart.label', 'nav_shop']);
    assert.deepEqual(parseCopySubset(`/repo${id}`), {file: '/repo/content/copy/chrome.json', keys: ['nav.cart.label', 'nav_shop']});
    assert.equal(parseCopySubset('/repo/content/copy/chrome.json'), null);
    const prelude = copyPagesPrelude([{page: 'chrome', keys: ['nav_shop']}, {page: 'home', keys: null}], '/app/lib/copy.ts', true);
    assert.ok(!prelude.includes('\n'));
    assert.match(prelude, /__registerCopy\("chrome", __copy0\)/);
    assert.match(prelude, /from "\/content\/copy\/home\.json"/);
    assert.equal(copyPagesPrelude([], '/app/lib/copy.ts', true), '');
  });
});
