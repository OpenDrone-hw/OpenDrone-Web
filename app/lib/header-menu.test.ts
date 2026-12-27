import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {describe, it} from 'node:test';
import {HEADER_MENU_GROUPS, headerMenuGroups} from './header-menu.ts';

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const header = read('../components/Header.tsx');
const footer = read('../components/Footer.tsx');
const chrome = JSON.parse(read('../../content/copy/chrome.json')) as Record<string, unknown>;
const links = HEADER_MENU_GROUPS.flatMap((g) => g.links);

describe('header menu button', () => {
  it('has the pages people look for, each once', () => {
    const to = links.map((l) => l.to);
    assert.equal(new Set(to).size, to.length);
    for (const page of ['/preorder', '/wholesale', '/newsletter', '/owners', '/guides', '/support', '/shipping', '/herroepingsrecht', '/warranty', '/changes', '/reviews']) {
      assert.ok(to.includes(page), page);
    }
  });

  it('leaves the firmware page to Guides and the footer', () => {
    assert.ok(!links.some((l) => l.to === '/guides/flash' || l.to === '/flash'));
  });

  it('has nothing the footer does not have', () => {
    for (const l of links.filter((x) => x.to.startsWith('/'))) {
      assert.ok(footer.includes(`'${l.to}'`) || footer.includes(`"${l.to}"`), `footer lacks ${l.to}`);
    }
  });

  it('has copy for each group and link', () => {
    for (const id of [...HEADER_MENU_GROUPS.map((g) => g.heading), ...links.map((l) => l.copy), 'chrome.menu_products']) {
      assert.ok(chrome[id.replace(/^chrome\./, '')], id);
    }
  });

  it('shows the same groups on desktop and in the phone drawer', () => {
    assert.match(header, /<MenuGroups placement="header" onNavigate=/);
    assert.match(header, /<MenuGroups onNavigate=\{close\} \/>/);
  });

  it('drops Preorders, and only that, once nothing is on pre-order', () => {
    assert.equal(headerMenuGroups(false), HEADER_MENU_GROUPS);
    const left = headerMenuGroups(true).flatMap((g) => g.links.map((l) => l.to));
    assert.deepEqual(left, links.map((l) => l.to).filter((to) => to !== '/preorder'));
    assert.match(header, /headerMenuGroups\(ordinaryShop\)/);
  });

  it('keeps ChatFPV in the phone drawer', () => {
    assert.ok(read('../components/PageLayout.tsx').includes('<ChatFpvMenuEntry />'));
  });
});
