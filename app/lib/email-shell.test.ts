import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {describe, it} from 'node:test';

import {FACTS, SITE, WORDMARK, applyFacts, expandMacros, shell} from './email-shell.ts';
import {campaignDate, parseCampaignConfig, shortCampaignDate, stockWords} from './preorder-campaign.ts';
import {pasteList} from '../../scripts/emails/hash.mjs';
import {loadFixtures} from '../../scripts/emails/liquid.mjs';

describe('email shell', () => {
  it('expands macros and refuses unknown ones', () => {
    const html = expandMacros('<od-head kicker="K">Title</od-head><od-card accent><od-label>L</od-label><od-t>T</od-t></od-card><od-button href="{{ u }}">Go</od-button>');
    assert.match(html, /<h1[^>]*>\s*Title/);
    assert.match(html, /border: 1px solid #ffb700/);
    assert.match(html, /href="\{\{ u \}\}"/);
    assert.ok(!html.includes('<od-'));
    assert.throws(() => expandMacros('<od-nope>x</od-nope>'), /unknown macro/);
  });

  it('fills fact tokens and rejects unknown ones', () => {
    assert.equal(applyFacts('closes %%CLOSE%%'), `closes ${FACTS.close}`);
    assert.throws(() => applyFacts('%%NOPE%%'), /unknown fact token/);
  });

  it('gives every mail alt text, a preheader and a phone breakpoint', () => {
    const html = shell({title: 't', badge: 'b', preheader: 'pre', body: ''});
    assert.match(html, /alt="OpenDrone"/);
    assert.match(html, /max-width: 480px/);
    assert.match(html, />\s*pre\s*</);
  });

  it('reads campaign dates and the paid batch wording from content/preorders.json', () => {
    const p: any = JSON.parse(readFileSync(new URL('../../content/preorders.json', import.meta.url), 'utf8'));
    assert.equal(p.endsOn, FACTS.closeIso);
    // One promise phrase everywhere: the mails say what the site says.
    assert.equal(FACTS.shipBy, campaignDate(p.shipsBy));
    // The promise is written from shipsBy, never typed in the file a second time.
    assert.equal(p.pendingShips, undefined);
    assert.equal(parseCampaignConfig(p).pendingShips, `ships by ${FACTS.shipBy}`);
    assert.match(p.skus['OPENFC-LITE-2020'].batches[0].ships, new RegExp(FACTS.batch1));
    assert.equal(FACTS.shipByShort, shortCampaignDate(FACTS.shipBy));
    assert.equal(FACTS.closeShort, shortCampaignDate(FACTS.close));
  });

  it('keeps preview ship and arrival dates on the reviewed campaign promises', async () => {
    const p: any = JSON.parse(readFileSync(new URL('../../content/preorders.json', import.meta.url), 'utf8'));
    const allowed = new Set([
      ...stockWords(p.skus['OPENFC-LITE-2020'].batches[0].ships),
      parseCampaignConfig(p).pendingShips,
      `ships with the rest of this order by ${FACTS.shipBy}`,
      // What an order from before terms 2.9 carries (`soldUnder`): it keeps its promise and its delivery date.
      ...p.soldUnder.flatMap((era: any) => [era.paidShips, era.pendingShips]),
    ]);
    const arrivals = Object.values(parseCampaignConfig(p).skus).flatMap((sku) => sku.batches)
      .flatMap((batch) => [batch.deliveryBy, batch.deliveryByUS, batch.deliveryByINT])
      .concat(p.soldUnder.map((era: any) => era.paidDeliveryBy))
      .flatMap((iso) => (iso ? [campaignDate(iso)] : []));
    for (const {file, context} of await loadFixtures()) {
      const text = JSON.stringify(context);
      for (const m of text.matchAll(/"Preorder":"([^"]*)"/g)) assert.ok(allowed.has(m[1]), `${file}: unknown Preorder promise "${m[1]}"`);
      for (const m of text.matchAll(/"Delivery by":"([^"]*)"/g)) assert.ok(arrivals.includes(m[1]), `${file}: unknown arrival deadline`);
    }
  });
});

describe('paste list', () => {
  it('lists every generated template with a sha256', async () => {
    const rows = await pasteList();
    assert.ok(rows.length >= 20);
    for (const r of rows) assert.match(r.sha256, /^[0-9a-f]{64}$/);
  });
});

describe('email wordmark', () => {
  it('is served by the site itself, absolute, and the file exists', () => {
    assert.equal(WORDMARK, `${SITE}/email/opendrone-wordmark-email-blackgold.png`);
    assert.ok(!WORDMARK.includes('shopify'));
    const png = readFileSync(new URL('../../public/email/opendrone-wordmark-email-blackgold.png', import.meta.url));
    assert.equal(png.subarray(1, 4).toString(), 'PNG');
  });
});
