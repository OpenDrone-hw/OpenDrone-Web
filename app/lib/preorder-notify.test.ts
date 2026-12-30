import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {describe, it} from 'node:test';
import {
  addDays,
  formatDate,
  localeOf,
  maskEmail,
  parseArgs,
  productName,
  renderEmail,
  replacementOf,
  selectRecipients,
  selectReplaced,
  sortRecipients,
  termsFrom,
} from '../../scripts/preorder-notify.mjs';
import {parseArgs as parseReleaseArgs, describeApply, describeOverfull, describePlans} from '../../scripts/release-batch.mjs';
import {isCountedOrder} from './preorder-fulfilment.ts';

const SKUS = ['OPENFC-LITE-2020', 'OPENRX-LITE', 'OPENRX-LITE-UFL', 'OPENRX-GEMINI', 'OPENRX-MONO'];

type Line = {sku: string; name: string; currentQuantity: number};
function order(name: string, lines: Line[], extra: Record<string, unknown> = {}) {
  return {
    id: `gid://shopify/Order/${name}`,
    name,
    test: false,
    cancelledAt: null,
    displayFinancialStatus: 'PAID',
    tags: [] as string[],
    email: 'buyer@example.com',
    customerLocale: 'en',
    lineItems: {nodes: lines},
    ...extra,
  };
}

describe('preorder-notify', () => {
  it('parses a dry run and refuses a send without a new date', () => {
    const opts = parseArgs(['--kind', 'moved', '--sku', 'OPENRX-LITE', '--batch', '1', '--new-date', 'mid November 2026'], SKUS);
    assert.equal(opts.send, false);
    assert.equal(opts.batch, 1);
    assert.throws(() => parseArgs(['--kind', 'moved', '--sku', 'OPENRX-LITE', '--send'], SKUS), /--new-date is required/);
    assert.throws(() => parseArgs(['--kind', 'late', '--sku', 'OPENRX-LITE', '--new-date', 'x'], SKUS), /moved, cancelled or replaced/);
    assert.throws(() => parseArgs(['--kind', 'moved', '--sku', 'NOPE', '--new-date', 'x'], SKUS), /campaign SKU/);
    assert.throws(() => parseArgs(['--record', '1001', '--sku', 'OPENRX-LITE'], SKUS), /--choice/);
  });

  it('selects buyers of the batch with the item still to ship, once', () => {
    const rx = {sku: 'OPENRX-LITE', name: 'OpenRX Lite', currentQuantity: 2};
    const fc = {sku: 'OPENFC-LITE-2020', name: 'OpenFC Lite 20x20', currentQuantity: 1};
    const orders = [
      order('#1001', [rx]),
      order('#1002', [rx, fc]),
      order('#1003', [{...rx, currentQuantity: 0}, fc]),
      order('#1004', [rx], {tags: ['notified-moved:OPENRX-LITE:1']}),
      order('#1005', [rx], {cancelledAt: '2026-10-01T00:00:00Z'}),
      order('#1006', [rx]),
    ];
    const batchesOf = (o: {name: string}) => (o.name === '#1006' ? [2] : [1]);
    const picked = selectRecipients(orders, {sku: 'OPENRX-LITE', batch: 1, kind: 'moved', again: false, isCounted: isCountedOrder, batchesOf});
    assert.deepEqual(picked.map((r: {order: {name: string}}) => r.order.name), ['#1001', '#1002']);
    assert.equal(picked[0].others, false);
    assert.equal(picked[1].others, true);
    const again = selectRecipients(orders, {sku: 'OPENRX-LITE', batch: 1, kind: 'moved', again: true, isCounted: isCountedOrder, batchesOf});
    assert.equal(again.length, 3);
  });

  it('reaches an accessory-only order under its lead SKU, and prefers the lead line when both are there', () => {
    const fc = {sku: 'OPENFC-LITE-2020', name: 'OpenFC Lite 20x20', currentQuantity: 1};
    const prop = {sku: 'ACC-PROP', name: 'Props', currentQuantity: 3};
    const motor = {sku: 'OPENMOTOR-1604', name: 'Motor', currentQuantity: 4};
    const orders = [
      order('#1430', [prop]),
      order('#1431', [prop, fc]),
      order('#1432', [{...prop, currentQuantity: 0}]),
      // Reached by the motor's own mail.
      order('#1433', [prop, motor]),
    ];
    const picked = selectRecipients(orders, {
      sku: 'OPENFC-LITE-2020', batch: 2, kind: 'moved', again: false, isCounted: isCountedOrder,
      batchesOf: () => [2],
      leadOf: (_o: unknown, l: {sku: string}) => (l.sku === 'ACC-PROP' ? 'OPENFC-LITE-2020' : l.sku),
    });
    assert.deepEqual(picked.map((r: {order: {name: string}; line: {name: string}}) => [r.order.name, r.line.name]), [
      ['#1430', 'Props'],
      ['#1431', 'OpenFC Lite 20x20'],
    ]);
  });

  it('sends a moved date only to orders on the current terms, and lists the others', () => {
    const line = {sku: 'OPENRX-LITE', name: 'OpenRX Lite', currentQuantity: 1};
    const pick = (name: string, createdAt: string, extra: Record<string, unknown> = {}) => ({order: order(name, [line], {createdAt, ...extra}), line});
    const selected = [
      pick('#1', '2026-01-31T22:59:59Z'),
      pick('#2', '2026-01-31T23:00:00Z'),
      pick('#3', '2026-02-10T10:00:00Z', {shippingAddress: {countryCodeV2: 'US'}}),
      pick('#4', '2026-01-10T10:00:00Z', {tags: ['wholesale']}),
      pick('#5', '2026-01-10T10:00:00Z', {shippingAddress: {countryCodeV2: 'US'}}),
    ];
    const names = (groups: ReturnType<typeof sortRecipients>) => Object.fromEntries(Object.entries(groups).map(([k, v]) => [k, (v as typeof selected).map((r) => r.order.name)]));
    // The publication day itself counts as before, to its end in Brussels.
    const from = termsFrom('text\n*Version: 3.0, published 2026-01-31; applies to new orders from publication.*\n');
    assert.equal(from?.toISOString(), '2026-01-31T23:00:00.000Z');
    assert.deepEqual(names(sortRecipients(selected, {kind: 'moved', from})), {recipients: ['#2'], trade: [], us: ['#3', '#5'], earlier: ['#1', '#4', '#5']});
    // No publication day yet, or not a real one: nobody is on these terms.
    assert.equal(termsFrom('*Version: 3.0, published 2026-02-30; applies to new orders from publication.*'), null);
    assert.equal(termsFrom('*Version: 3.0; applies to new orders from publication.*'), null);
    assert.deepEqual(names(sortRecipients(selected, {kind: 'moved', from: null})), {recipients: [], trade: [], us: ['#3', '#5'], earlier: ['#1', '#2', '#3', '#4', '#5']});
    // The other mails do not look at the date of the order.
    assert.deepEqual(names(sortRecipients(selected, {kind: 'cancelled', from: null})), {recipients: ['#1', '#2'], trade: ['#4'], us: ['#3', '#5'], earlier: []});
    assert.deepEqual(names(sortRecipients(selected, {kind: 'replaced', from: null})), {recipients: ['#1', '#2', '#3', '#5'], trade: ['#4'], us: [], earlier: []});
  });

  it('reads the publication day from the version line of the terms once it stands there', () => {
    const terms = readFileSync(new URL('../content/legal/en/algemene-voorwaarden.md', import.meta.url), 'utf8');
    const dated = terms.replace(/^(\*Version: [\d.]+)(?:, published [\d-]+)?;/m, '$1, published 2026-01-31;');
    assert.notEqual(dated, terms);
    assert.equal(termsFrom(dated)?.toISOString(), '2026-01-31T23:00:00.000Z');
  });

  it('renders the moved email in the buyer language', () => {
    const nl = renderEmail('moved', {order: '#1002', product: 'OpenFC Lite', qty: 1, newDate: 'half november 2026', email: 'b@example.com', locale: localeOf('nl-BE')});
    assert.match(nl.subject, /nieuwe verzenddatum/);
    assert.match(nl.text, /half november 2026/);
    const fr = renderEmail('moved', {order: '#1002', product: 'OpenFC Lite', qty: 1, newDate: 'mi-novembre 2026', email: 'b@example.com', locale: localeOf('fr')});
    assert.match(fr.text, /mi-novembre 2026/);
    // The new date, and nothing the buyer has to choose.
    for (const mail of [nl, fr]) assert.doesNotMatch(mail.text, /annul|terugbeta|rembours|herroepingsrecht/i);
    assert.equal(localeOf(null), 'en');
  });

  it('parses a cancelled email with the product offered in its place', () => {
    const opts = parseArgs(['--kind', 'cancelled', '--sku', 'OPENRX-GEMINI', '--switch-to', 'OPENRX-MONO'], SKUS);
    assert.equal(opts.switchTo, 'OPENRX-MONO');
    assert.throws(() => parseArgs(['--kind', 'cancelled', '--sku', 'OPENRX-GEMINI'], SKUS), /--switch-to/);
    assert.throws(() => parseArgs(['--kind', 'cancelled', '--sku', 'OPENRX-GEMINI', '--switch-to', 'OPENRX-GEMINI'], SKUS), /--switch-to/);
    assert.throws(() => parseArgs(['--kind', 'cancelled', '--sku', 'OPENRX-GEMINI', '--switch-to', 'OPENRX-MONO', '--new-date', 'x'], SKUS), /not for cancelled/);
    assert.throws(() => parseArgs(['--kind', 'moved', '--sku', 'OPENRX-LITE', '--new-date', 'x', '--switch-to', 'OPENRX-MONO'], SKUS), /cancelled emails only/);
    assert.equal(parseArgs(['--record', '#1001', '--sku', 'OPENRX-GEMINI', '--choice', 'switch'], SKUS).choice, 'switch');
  });

  it('renders the cancelled email: refund or switch, refund without a reply, in three languages', () => {
    const fields = {
      order: '#1007',
      product: productName('OPENRX-GEMINI', 'OpenRX - Gemini'),
      qty: 1,
      switchTo: productName('OPENRX-MONO', 'OPENRX-MONO'),
      replyBy: formatDate('2027-01-03', 'en'),
      others: true,
      email: 'buyer@example.com',
      locale: 'en',
    };
    const en = renderEmail('cancelled', fields);
    assert.match(en.subject, /can’t deliver OpenRX Gemini in your order #1007/);
    assert.match(en.text, /we stopped making OpenRX Gemini/);
    assert.match(en.text, /REFUND: we take OpenRX Gemini out of your order/);
    assert.match(en.text, /SWITCH: you get OpenRX Mono instead \(1 ×\)/);
    assert.match(en.text, /by 3 January 2027, we take OpenRX Gemini out of your order and refund/);
    assert.match(en.text, /The rest of your order stays the same/);
    assert.doesNotMatch(en.text, /United States/);
    assert.match(en.html, /<strong style="color: #ffb700;">SWITCH<\/strong>/);
    assert.doesNotMatch(en.text, /\u2014/);
    assert.match(renderEmail('cancelled', {...fields, others: false}).text, /refund includes the shipping costs/);
    const nl = renderEmail('cancelled', {...fields, locale: 'nl', replyBy: formatDate('2027-01-03', 'nl')});
    assert.match(nl.text, /OMRUILEN: u krijgt OpenRX Mono in de plaats/);
    assert.match(nl.text, /vóór 3 januari 2027/);
    const fr = renderEmail('cancelled', {...fields, locale: 'fr', replyBy: formatDate('2027-01-03', 'fr')});
    assert.match(fr.text, /ÉCHANGE : vous recevez OpenRX Mono à la place/);
    assert.match(fr.html, /<strong style="color: #ffb700;">ÉCHANGE<\/strong>/);
  });

  it('parses a replaced email: a shipsWith SKU, nothing else', () => {
    const accessories = ['ACC-PROP-5-GF-51466'];
    assert.equal(parseArgs(['--kind', 'replaced', '--sku', 'ACC-PROP-5-GF-51466'], SKUS, accessories).kind, 'replaced');
    assert.throws(() => parseArgs(['--kind', 'replaced', '--sku', 'ACC-NOPE'], SKUS, accessories), /skus or shipsWith/);
    assert.throws(() => parseArgs(['--kind', 'replaced', '--sku', 'ACC-PROP-5-GF-51466', '--switch-to', 'OPENRX-MONO'], SKUS, accessories), /takes only --sku/);
    assert.throws(() => parseArgs(['--kind', 'replaced', '--sku', 'ACC-PROP-5-GF-51466', '--batch', '2'], SKUS, accessories), /takes only --sku/);
    assert.throws(() => parseArgs(['--kind', 'moved', '--sku', 'ACC-PROP-5-GF-51466', '--new-date', 'x'], SKUS, accessories), /campaign SKU/);
  });

  it('finds the replacement of a retired prop set in the real content', async () => {
    const fs = await import('node:fs');
    const accessories = JSON.parse(fs.readFileSync(new URL('../../content/accessories.json', import.meta.url), 'utf8')) as Parameters<typeof replacementOf>[1];
    assert.equal(replacementOf('ACC-PROP-3-GF-3020', accessories)?.sku, 'ACC-PROP-3-HQ-T3X2X3-DUR');
    assert.equal(replacementOf('ACC-PROP-5-GF-51466', accessories)?.sku, 'ACC-PROP-5-HQ-5X43X3-V2S');
    assert.equal(replacementOf('ACC-PROP-5-HQ-5X43X3-V2S', accessories), null);
  });

  it('selects every counted order with the replaced SKU still to ship, once', () => {
    const gf = {sku: 'ACC-PROP-5-GF-51466', name: 'Gemfan Hurricane 51466 V2 propeller set, 5 inch', currentQuantity: 2};
    const fc = {sku: 'OPENFC-LITE-3030', name: 'OpenFC Lite 30x30', currentQuantity: 1};
    const orders = [
      order('#2001', [gf, fc]),
      order('#2002', [{...gf, currentQuantity: 0}, fc]),
      order('#2003', [gf], {tags: ['notified-replaced:ACC-PROP-5-GF-51466']}),
      order('#2004', [gf], {cancelledAt: '2026-10-01T00:00:00Z'}),
      order('#2005', [fc]),
    ];
    const picked = selectReplaced(orders, {sku: 'ACC-PROP-5-GF-51466', again: false, isCounted: isCountedOrder});
    assert.deepEqual(picked.map((r: {order: {name: string}}) => r.order.name), ['#2001']);
    assert.deepEqual(picked[0].notifiedTags, ['notified-replaced:ACC-PROP-5-GF-51466']);
    const again = selectReplaced(orders, {sku: 'ACC-PROP-5-GF-51466', again: true, isCounted: isCountedOrder});
    assert.deepEqual(again.map((r: {order: {name: string}}) => r.order.name), ['#2001', '#2003']);
  });

  it('renders the replaced email: an update, no choice, no deadline, in three languages', () => {
    const fields = {
      order: '#2001',
      product: 'Gemfan Hurricane 51466 V2 propeller set, 5 inch',
      qty: 2,
      replacement: 'HQProp 5x4.3x3 V2S propeller set, 5 inch',
      email: 'buyer@example.com',
      locale: 'en',
    };
    const en = renderEmail('replaced', fields);
    assert.match(en.subject, /change to your order #2001/);
    assert.match(en.text, /you get HQProp 5x4\.3x3 V2S propeller set, 5 inch instead \(2 ×\)/);
    assert.match(en.text, /You don’t have to do anything/);
    assert.doesNotMatch(en.text, /REFUND|SWITCH|refund|If we do not hear/);
    assert.doesNotMatch(en.text, /\u2014/);
    assert.match(en.html, /A small change to your order/);
    const nl = renderEmail('replaced', {...fields, locale: 'nl'});
    assert.match(nl.text, /krijgt u HQProp 5x4\.3x3 V2S/);
    const fr = renderEmail('replaced', {...fields, locale: 'fr'});
    assert.match(fr.text, /vous recevez HQProp 5x4\.3x3 V2S/);
  });

  it('masks addresses in the dry run', () => {
    assert.equal(maskEmail('buyer@example.com'), 'b***@example.com');
  });
});

describe('release-batch', () => {
  it('parses the batch and the ready list', () => {
    const opts = parseReleaseArgs(['--sku', 'OPENFC-LITE-2020', '--with', 'OPENRX-LITE:1,OPENFC-LITE-2020:2'], SKUS);
    assert.deepEqual(opts, {
      sku: 'OPENFC-LITE-2020',
      batch: 1,
      with: ['batch:OPENRX-LITE:1', 'batch:OPENFC-LITE-2020:2'],
      apply: false,
      help: false,
    });
    assert.throws(() => parseReleaseArgs([], SKUS), /--sku is required/);
    assert.equal(parseReleaseArgs(['--help'], SKUS).help, true);
    assert.equal(parseReleaseArgs(['--apply', '--help'], SKUS).help, true);
    assert.throws(() => parseReleaseArgs(['--sku', 'OPENFC-LITE-2020', '--force'], SKUS), /unknown argument/);
    assert.throws(() => parseReleaseArgs(['--sku', 'OPENFC-LITE-2020', '--with', 'bad'], SKUS), /SKU:N/);
  });

  it('warns about a batch tagged past its size', () => {
    assert.deepEqual(describeOverfull([{sku: 'OPENFC-LITE-2020', batch: 1, units: 250, tagged: 252}]), [
      'Warning: OPENFC-LITE-2020 batch 1 has 250 units but its orders carry 252. Settle the extra orders by hand before releasing it.',
    ]);
    assert.deepEqual(describeOverfull([]), []);
  });

  it('lists the released and the failed orders after --apply', () => {
    assert.deepEqual(describeApply(['#1001', '#1003'], [{orderName: '#1002', error: 'Throttled'}]), [
      'Released (2): #1001, #1003',
      'Failed (1), still held; run again to retry:',
      '  #1002: Throttled',
    ]);
    assert.deepEqual(describeApply([], []), ['Released (0): -']);
  });

  it('says which orders ship and which wait', () => {
    const lines = describePlans(
      [
        {orderName: '#1001', waitsFor: []},
        {orderName: '#1002', waitsFor: ['batch:OPENRX-LITE:1']},
      ],
      {sku: 'OPENFC-LITE-2020', batch: 1},
    );
    assert.deepEqual(lines, [
      'Held orders in OPENFC-LITE-2020 batch 1: 2',
      '  ships now (1): #1001',
      '  still waits (1):',
      '    #1002 waits for batch:OPENRX-LITE:1',
    ]);
  });
});
