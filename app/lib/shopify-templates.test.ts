import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {describe, it} from 'node:test';
import {loadFixtures, loadTemplates, renderLiquid} from '../../scripts/emails/liquid.mjs';
import {buildCatalog} from '../../scripts/emails/catalog.mjs';
import {FACTS} from './email-shell.ts';

// Shopify has no API for notification templates, so a broken variable or
// filter would only show once pasted and sent. Every template renders
// against every fixture with strict variables and filters.
describe('Shopify notification templates', async () => {
  const [templates, fixtures] = await Promise.all([loadTemplates(), loadFixtures()]);

  it('has phase 1 templates and fixtures', () => {
    assert.ok(templates.length >= 6);
    assert.ok(fixtures.length >= 9);
  });

  for (const tpl of templates) {
    it(`${tpl.key} renders strictly against every fixture`, () => {
      const problems: string[] = [];
      for (const fx of fixtures) {
        for (const [part, source] of [['body', tpl.html], ['subject', tpl.emailSubject]]) {
          const {errors} = renderLiquid(source, fx.context);
          for (const e of errors) problems.push(`${fx.id} ${part}: ${e}`);
        }
      }
      assert.deepEqual(problems, []);
    });

    it(`${tpl.key} out/ matches its sources (run npm run gen:shopify-templates)`, () => {
      assert.equal(tpl.outStale, false);
    });
  }

  it('reports unknown variables and filters instead of rendering blank', () => {
    const {errors} = renderLiquid(
      '{{ customer.frist_name }}{{ total_price | monee }}{% for l in line_items %}{{ l.titel }}{% endfor %}',
      fixtures[0].context,
    );
    assert.equal(errors.length, 3);
    assert.match(errors.join('\n'), /customer\.frist_name/);
    assert.match(errors.join('\n'), /monee/);
    assert.match(errors.join('\n'), /l\.titel/);
  });

  it('formats money from the fixture shop format', () => {
    const eur = fixtures.find((f) => f.id === 'eu-preorder-be')!;
    const usd = fixtures.find((f) => f.id === 'us-usd')!;
    assert.equal(renderLiquid('{{ 123456 | money }}', eur.context).output, '€1.234,56');
    assert.equal(renderLiquid('{{ 123456 | money_with_currency }}', usd.context).output, '$1,234.56 USD');
  });

  // Only a link is not enough: Directive 2011/83/EU art. 8(7), CJEU C-49/11.
  it('says in the confirmation itself how to return something, with the model form', () => {
    const tpl = templates.find((t) => t.key === 'order-confirmation')!;
    for (const id of ['eu-preorder-be', 'uk-gross-receipt']) {
      const {output, errors} = renderLiquid(tpl.html, fixtures.find((f) => f.id === id)!.context);
      assert.deepEqual(errors, []);
      assert.match(output, /until 14 days after you receive your order/);
      assert.match(output, /You pay for sending it back/);
      assert.match(output, /https:\/\/opendrone\.be\/en\/herroepingsrecht#withdraw/);
      assert.match(output, /I\/We \((?:\*|&#42;)\) hereby give notice/);
      assert.match(output, /\((?:\*|&#42;)\) Delete as appropriate\./);
      assert.match(output, /legal guarantee of 2 years/);
      assert.match(output, /Stapelhuisstraat 15, 3000 Leuven/);
      assert.match(output, /contact@opendrone\.be or \+32 491 97 83 61/);
    }
  });

  it('links the terms with the version that was accepted, and does not carry them in full', () => {
    const tpl = templates.find((t) => t.key === 'order-confirmation')!;
    const terms = readFileSync(new URL('../content/legal/en/algemene-voorwaarden.md', import.meta.url), 'utf8');
    const version = terms.match(/^\*Version: ([\d.]+), published/m)![1];
    for (const id of ['eu-preorder-be', 'us-usd', 'international-ca']) {
      const {output} = renderLiquid(tpl.html, fixtures.find((f) => f.id === id)!.context);
      assert.ok(output.includes(`version ${version}, `), id);
      assert.match(output, /href="https:\/\/opendrone\.be\/en\/algemene-voorwaarden"/);
      assert.match(output, /commits\/main\/app\/content\/legal\/en"/);
      assert.doesNotMatch(output, /Article 19: Language/);
    }
  });

  it('gives a buyer outside those countries their own rule and no form', () => {
    const tpl = templates.find((t) => t.key === 'order-confirmation')!;
    const of = (id: string) => renderLiquid(tpl.html, fixtures.find((f) => f.id === id)!.context).output;
    assert.match(of('us-usd'), /If you live in the US, you can return an unused item within 14 days after delivery/);
    assert.match(of('us-usd'), /need FCC approval before we can deliver them/);
    assert.match(of('us-usd'), /If you live in the EU, you can change your mind/);
    assert.match(of('international-ca'), /follow the law of the country where you live/);
    for (const id of ['us-usd', 'international-ca']) {
      assert.doesNotMatch(of(id), /Model withdrawal form|legal guarantee of 2 years/, id);
    }
  });

  it('states the delivery date once for a mixed order', () => {
    const tpl = templates.find((t) => t.key === 'order-confirmation')!;
    const {output} = renderLiquid(tpl.html, fixtures.find((f) => f.id === 'mixed-be')!.context);
    assert.equal(output.split(`Delivery by ${FACTS.deliveryEu}`).length - 1, 1);
    assert.ok(output.includes(`Your order ships as one parcel, by ${FACTS.shipByShort}.`));
  });

  it('names the last ship date for a mixed US order, as checkout wrote it on the lines, and no delivery date', () => {
    const tpl = templates.find((t) => t.key === 'order-confirmation')!;
    const {context} = fixtures.find((f) => f.id === 'us-receiver')!;
    const promises = ['ships with the rest of this order by 31 December 2029', 'ships by 31 December 2029'];
    const lines = (context.line_items as Array<Record<string, unknown>>).map((line, i) => ({...line, properties: {Preorder: promises[i], _ship_region: 'US'}}));
    assert.equal(lines.length, promises.length);
    const {output, errors} = renderLiquid(tpl.html, {...context, line_items: lines});
    assert.deepEqual(errors, []);
    assert.ok(output.includes('Your order ships as one parcel, by 31 Dec 2029.'));
    assert.doesNotMatch(output, /Delivery by/);
  });

  it('separates international import charges from sale taxes and retains the delivery promise', () => {
    const tpl = templates.find((t) => t.key === 'order-confirmation')!;
    // GB, CH and NO are NEAR since 2026-11-03: a UK line records _ship_region NEAR and the duties notice
    // (the uk-gross-receipt fixture). `asInt` is the same order as the cart recorded it before.
    const asInt = (context: Record<string, unknown>) => ({
      ...context,
      line_items: (context.line_items as Array<{properties: Record<string, string>}>).map((line) => {
        const {'Import VAT and duties': _duties, ...properties} = line.properties;
        return {...line, properties: {...properties, _ship_region: 'INT'}};
      }),
    });
    for (const id of ['international-ca', 'international-nz-gst', 'uk-gross-receipt']) {
      const fx = fixtures.find((f) => f.id === id)!;
      const {output, errors} = renderLiquid(tpl.html, fx.context);
      assert.deepEqual(errors, []);
      assert.ok(output.includes(`Delivery by ${FACTS.deliveryInt}`), id);
      assert.match(output, /You pay import duties, import VAT\/GST and carrier clearance fees/);
      assert.doesNotMatch(output, /No import duties or taxes were charged/);
      assert.doesNotMatch(output, /We need to check your address/);
      assert.ok(Buffer.byteLength(output, 'utf8') < 102_000);
    }
    const nz = fixtures.find((f) => f.id === 'international-nz-gst')!;
    assert.match(renderLiquid(tpl.html, nz.context).output, /Tax charged at checkout/);
    const uk = fixtures.find((f) => f.id === 'uk-gross-receipt')!;
    // A UK line recorded INT (before NEAR existed) ships through the same international market: no review.
    assert.doesNotMatch(renderLiquid(tpl.html, asInt(uk.context)).output, /We need to check your address/);
    for (const code of ['CH', 'NO']) {
      const ctx = {...uk.context, shipping_address: {country: code, country_code: code, province_code: null}};
      assert.doesNotMatch(renderLiquid(tpl.html, ctx).output, /We need to check your address/, code);
    }
    // An EU line shipped to GB is reviewed; the line about stock in Belgium only when it was batch 1.
    const euLine = (properties: Record<string, string>) => ({
      ...uk.context,
      line_items: (uk.context.line_items as Array<Record<string, unknown>>).map((line) => ({...line, properties})),
    });
    const euBatchOne = renderLiquid(tpl.html, euLine({'Preorder': 'ships late November 2026', _batch: 'OPENFC-LITE-2020:1'})).output;
    assert.match(euBatchOne, /We need to check your address/);
    assert.match(euBatchOne, /in stock in Belgium only ships inside the EU\./);
    const euStock = renderLiquid(tpl.html, euLine({'Shipping': 'In stock in Belgium, ships within a week.', _ship_promise: 'ships late November 2026', _batch: 'OPENFC-LITE-2020:1'})).output;
    assert.match(euStock, /in stock in Belgium only ships inside the EU\./);
    const euMarch = renderLiquid(tpl.html, euLine({'Preorder': 'ships by 31 March 2027 if the target is reached', _batch: 'OPENFC-LITE-2020:2'})).output;
    assert.match(euMarch, /We need to check your address/);
    assert.doesNotMatch(euMarch, /in stock in Belgium only ships/);
    const withPendingVat = {...uk.context, tax_price: 1937};
    const receipt = renderLiquid(tpl.html, withPendingVat).output;
    assert.doesNotMatch(receipt, /Includes VAT|Tax recorded at checkout/);
    assert.match(receipt, /We got your order and your payment/);
  });

  it('flags a changed native checkout country without replacing an agreed date', () => {
    const tpl = templates.find((t) => t.key === 'order-confirmation')!;
    const fx = fixtures.find((f) => f.id === 'international-promise-mismatch')!;
    const {output, errors} = renderLiquid(tpl.html, fx.context);
    assert.deepEqual(errors, []);
    assert.match(output, /We need to check your address/);
    assert.match(output, /The dates below stay as they were when you ordered/);
    assert.match(output, /Ships late November 2026/);
    assert.match(output, /Delivery by 30 November 2026/);
  });

  it('prints an EU stock line as in stock in Belgium, no preorder box, and flags it shipped outside the EU', () => {
    const tpl = templates.find((t) => t.key === 'order-confirmation')!;
    const eu = fixtures.find((f) => f.id === 'eu-preorder-be')!;
    const stockLine = {
      Shipping: 'In stock in Belgium, ships within a week.',
      _ship_promise: 'ships late November 2026',
      _batch: 'OPENFC-LITE-2020:1',
    };
    const lines = (eu.context.line_items as Array<Record<string, unknown>>).map((l) => ({...l, properties: stockLine}));
    const be = renderLiquid(tpl.html, {...eu.context, line_items: lines});
    assert.deepEqual(be.errors, []);
    assert.match(be.output, /In stock in Belgium, ships within a week\./);
    assert.doesNotMatch(be.output, /Pre-order, paid in full|Delivery by|Delivery address review|late November/);
    const ch = renderLiquid(tpl.html, {
      ...eu.context,
      line_items: lines,
      shipping_address: {...(eu.context.shipping_address as object), country: 'Switzerland', country_code: 'CH'},
    });
    assert.deepEqual(ch.errors, []);
    assert.match(ch.output, /We need to check your address/);
  });
});

describe('email preview catalog', () => {
  it('renders every email and scenario without problems', async () => {
    const {cards} = await buildCatalog();
    assert.ok(cards.length > 20);
    assert.deepEqual(
      cards.filter((c) => c.errors.length).map((c) => `${c.id}: ${c.errors.join('; ')}`),
      [],
    );
  });
});
