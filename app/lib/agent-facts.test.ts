import assert from 'node:assert/strict';
import fs from 'node:fs';
import {describe, it} from 'node:test';
import {RETURNS_LINE, boxLines, productFactsMarkdown, shippingLines, sourceLines} from './agent-facts.ts';
import {robotsTxtData} from './robots.ts';
import {ACCESSORY_SPECS, PRODUCT_CONTENT, pageContent, specSheet} from './product-content.ts';
import {SHIPPING_ZONES, countryName, offersPickup} from './shipping-rates.ts';
import {euSaleOpen} from './registrations.ts';

const cell = (v: string) => v.replace(/\s+/g, ' ').replace(/\|/g, '\\|').trim();

describe('productFactsMarkdown', () => {
  const handles = [...Object.keys(PRODUCT_CONTENT), ...Object.keys(ACCESSORY_SPECS)];

  it('carries every spec value the product page shows', () => {
    for (const handle of handles) {
      const content = pageContent(handle);
      const text = productFactsMarkdown(handle);
      const seconds = content.secondAxis
        ? Object.values(content.variants ?? {}).flatMap((v) => Object.keys(v.bySecond ?? {}))
        : [undefined];
      for (const second of seconds) {
        for (const row of specSheet(content, second).rows) {
          for (const value of row.values) if (value) assert.ok(text.includes(`| ${cell(value)} |`), `${handle} ${row.label} ${value}`);
        }
      }
    }
  });

  it('carries every box item and every design repository with its OSHWA UID', () => {
    for (const [handle, content] of Object.entries(PRODUCT_CONTENT)) {
      const box = boxLines(handle).join('\n');
      for (const b of content.inTheBox) assert.ok(box.includes(b.item), `${handle} ${b.item}`);
      for (const v of Object.values(content.variants ?? {})) {
        for (const b of v.inTheBox ?? []) assert.ok(box.includes(b.item), `${handle} ${b.item}`);
      }
      if (content.editorial === false) {
        assert.deepEqual(sourceLines(handle), [], `${handle}: no open-hardware content file, no design files`);
        continue;
      }
      const sources = sourceLines(handle);
      for (const v of Object.values(content.variants ?? {})) {
        const repo = v.repoUrl;
        if (!repo) continue;
        // The repository and its own UID on one line, never another variant's.
        const line = sources.find((l) => l.includes(`${repo} `) || l.endsWith(repo));
        assert.ok(line, `${handle} ${repo}`);
        const uid = v.oshwaUid ?? content.oshwaUid;
        if (uid) assert.ok(line.endsWith(`(OSHWA ${uid})`), `${handle} ${repo} ${uid}`);
      }
      const facts = productFactsMarkdown(handle);
      for (const l of sources) assert.ok(facts.includes(`- ${l}`), `${handle} design files in the feed`);
      for (const l of boxLines(handle)) assert.ok(facts.includes(`- ${l}`), `${handle} box in the feed`);
    }
  });
});

describe('shippingLines', () => {
  const page = fs.readFileSync(new URL('../content/legal/en/shipping.md', import.meta.url), 'utf8');

  it('quotes every open destination with its own zone rate, as the shipping page does', () => {
    const lines = shippingLines(null);
    for (const zone of SHIPPING_ZONES) {
      const euro = `€${zone.rate.toFixed(2)}`;
      assert.ok(page.includes(`| ${euro} |`), `${zone.id} on /en/shipping`);
      for (const c of zone.countries.filter((c) => euSaleOpen(c))) {
        const line = lines.find((l) => l.split(':')[0].split(', ').includes(countryName(c)));
        assert.ok(line, c);
        assert.ok(line.includes(`: ${euro} per order`), `${c} ${euro}`);
        assert.equal(line.includes('pickup'), offersPickup(c), `${c} pickup`);
      }
    }
    assert.equal(lines.some((l) => l.startsWith('United States')), false);
  });

  it('quotes the US rate of content/us-sales.json only while US sales are open', () => {
    const {rate} = JSON.parse(fs.readFileSync(new URL('../../content/us-sales.json', import.meta.url), 'utf8')) as {rate: number};
    assert.ok(shippingLines(rate).includes(`United States: USD ${rate.toFixed(2)} per order`));
    assert.ok(page.includes(`Flat USD ${rate.toFixed(2)} per order`));
  });
});

describe('RETURNS_LINE', () => {
  it('says what the terms say', () => {
    const terms = fs.readFileSync(new URL('../content/legal/en/algemene-voorwaarden.md', import.meta.url), 'utf8');
    assert.match(terms, /cooling-off period of \*\*14 calendar days\*\* without giving any reason/);
    assert.match(terms, /5\.2\. The cooling-off period starts on the day after the consumer[^.]*has received the product/);
    assert.match(terms, /5\.5\. The costs of returning the product are borne by the consumer\./);
    assert.match(terms, /If one order is delivered in several parcels, the period starts on the day after the consumer receives the last item/);
    assert.match(terms, /7bis\.4\. The right of withdrawal under Article 5 applies to pre-orders\. The consumer may also exercise it before delivery/);
    assert.match(RETURNS_LINE, /^Consumers may withdraw within 14 calendar days from receipt of the last item/);
    assert.match(RETURNS_LINE, /cancel a pre-order before delivery/);
    assert.match(RETURNS_LINE, /the consumer pays the cost of returning the product/);
  });
});

describe('robots.txt', () => {
  it('lets the AI crawlers read everything but the private routes', () => {
    const body = robotsTxtData({url: 'https://opendrone.be'});
    const groups = body.split(/\n\s*\n/);
    // A named group does not inherit the * rules: it must repeat them exactly.
    const rules = (g: string) => g.split('\n').filter((l) => !l.startsWith('User-agent:') && !l.startsWith('#'));
    const star = groups.find((g) => g.split('\n').includes('User-agent: *'));
    assert.ok(star);
    for (const agent of ['GPTBot', 'ClaudeBot', 'PerplexityBot', 'Google-Extended', 'OAI-SearchBot', 'CCBot']) {
      const group = groups.find((g) => g.split('\n').includes(`User-agent: ${agent}`));
      assert.ok(group, agent);
      assert.deepEqual(rules(group), rules(star), agent);
    }
    for (const allowed of ['/products', '/llms.txt', '/llms-full.txt', '/products.json']) {
      assert.equal(rules(star).some((r) => r.startsWith('Disallow:') && allowed.startsWith(r.slice(10).trim())), false, allowed);
    }
    assert.match(body, /^Sitemap: https:\/\/opendrone\.be\/sitemap\.xml$/m);
  });
});
