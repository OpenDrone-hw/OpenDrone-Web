import assert from 'node:assert/strict';
import fs from 'node:fs';
import {describe, it, type TestContext} from 'node:test';
import {
  addDays,
  formatDate,
  localeOf,
  maskEmail,
  notifyBuyers,
  parseArgs,
  productName,
  renderEmail,
  replacementOf,
  selectRecipients,
  selectReplaced,
} from '../../scripts/preorder-notify.mjs';
import {parseArgs as parseReleaseArgs, describeApply, describeOverfull, describePlans} from '../../scripts/release-batch.mjs';
import {parseCampaignConfig} from './preorder-campaign.ts';
import * as fulfilment from './preorder-fulfilment.ts';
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
    const opts = parseArgs(['--kind', 'missed', '--sku', 'OPENRX-LITE', '--batch', '1', '--new-date', 'by the end of June 2027'], SKUS);
    assert.equal(opts.send, false);
    assert.equal(opts.batch, 1);
    assert.throws(() => parseArgs(['--kind', 'moved', '--sku', 'OPENRX-LITE', '--send'], SKUS), /--new-date is required/);
    assert.throws(() => parseArgs(['--kind', 'late', '--sku', 'OPENRX-LITE', '--new-date', 'x'], SKUS), /moved, missed, cancelled or replaced/);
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
      order('#1004', [rx], {tags: ['notified-missed:OPENRX-LITE:1']}),
      order('#1005', [rx], {cancelledAt: '2026-10-01T00:00:00Z'}),
      order('#1006', [rx]),
    ];
    const batchesOf = (o: {name: string}) => (o.name === '#1006' ? [2] : [1]);
    const picked = selectRecipients(orders, {sku: 'OPENRX-LITE', batch: 1, kind: 'missed', again: false, isCounted: isCountedOrder, batchesOf});
    assert.deepEqual(picked.map((r: {order: {name: string}}) => r.order.name), ['#1001', '#1002']);
    assert.equal(picked[0].others, false);
    assert.equal(picked[1].others, true);
    const again = selectRecipients(orders, {sku: 'OPENRX-LITE', batch: 1, kind: 'missed', again: true, isCounted: isCountedOrder, batchesOf});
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

  it('renders the missed ship-by date email with both choices and the reply deadline', () => {
    const mail = renderEmail('missed', {
      order: '#1001',
      product: 'OpenRX Lite',
      qty: 2,
      newDate: 'by the end of June 2027',
      deadline: formatDate('2027-03-31', 'en'),
      replyBy: formatDate(addDays('2027-01-02', 30), 'en'),
      others: false,
      email: 'buyer@example.com',
      locale: 'en',
    });
    assert.equal(mail.to, 'buyer@example.com');
    assert.match(mail.subject, /#1001/);
    assert.match(mail.text, /has not shipped by its ship-by date, 31 March 2027/);
    assert.doesNotMatch(`${mail.subject} ${mail.text}`, /funding target/);
    assert.match(mail.text, /REFUND/);
    assert.match(mail.text, /WAIT: .*ships by the end of June 2027/);
    assert.match(mail.text, /by 1 February 2027/);
    assert.match(mail.text, /refund includes the shipping costs/);
    assert.doesNotMatch(mail.text, /\u2014/);
  });

  it('renders the moved email in the buyer language', () => {
    const nl = renderEmail('moved', {order: '#1002', product: 'OpenFC Lite', qty: 1, newDate: 'half november 2026', email: 'b@example.com', locale: localeOf('nl-BE')});
    assert.match(nl.subject, /nieuwe verzenddatum/);
    assert.match(nl.text, /half november 2026/);
    const fr = renderEmail('moved', {order: '#1002', product: 'OpenFC Lite', qty: 1, newDate: 'mi-novembre 2026', email: 'b@example.com', locale: localeOf('fr')});
    assert.match(fr.text, /mi-novembre 2026/);
    assert.equal(localeOf(null), 'en');
  });

  it('parses a cancelled email with the product offered in its place', () => {
    const opts = parseArgs(['--kind', 'cancelled', '--sku', 'OPENRX-GEMINI', '--switch-to', 'OPENRX-MONO'], SKUS);
    assert.equal(opts.switchTo, 'OPENRX-MONO');
    assert.throws(() => parseArgs(['--kind', 'cancelled', '--sku', 'OPENRX-GEMINI'], SKUS), /--switch-to/);
    assert.throws(() => parseArgs(['--kind', 'cancelled', '--sku', 'OPENRX-GEMINI', '--switch-to', 'OPENRX-GEMINI'], SKUS), /--switch-to/);
    assert.throws(() => parseArgs(['--kind', 'cancelled', '--sku', 'OPENRX-GEMINI', '--switch-to', 'OPENRX-MONO', '--new-date', 'x'], SKUS), /not for cancelled/);
    assert.throws(() => parseArgs(['--kind', 'missed', '--sku', 'OPENRX-LITE', '--new-date', 'x', '--switch-to', 'OPENRX-MONO'], SKUS), /cancelled emails only/);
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
      us: false,
      email: 'buyer@example.com',
      locale: 'en',
    };
    const en = renderEmail('cancelled', fields);
    assert.match(en.subject, /#1007: OpenRX Gemini is cancelled/);
    assert.match(en.text, /We have stopped making OpenRX Gemini/);
    assert.match(en.text, /REFUND: we cancel OpenRX Gemini/);
    assert.match(en.text, /SWITCH: we replace it with OpenRX Mono \(quantity 1\)/);
    assert.match(en.text, /by 3 January 2027, we cancel OpenRX Gemini and refund/);
    assert.match(en.text, /The rest of your order does not change/);
    assert.doesNotMatch(en.text, /United States/);
    assert.match(en.html, /<strong style="color: #ffb700;">SWITCH<\/strong>/);
    assert.doesNotMatch(en.text, /\u2014/);
    const us = renderEmail('cancelled', {...fields, us: true, others: false});
    assert.match(us.text, /If we cannot ship OpenRX Mono to the United States in time/);
    assert.doesNotMatch(us.text, /authori[sz]ation|FCC|certif/i);
    assert.match(us.text, /refund includes the shipping costs/);
    const nl = renderEmail('cancelled', {...fields, locale: 'nl', replyBy: formatDate('2027-01-03', 'nl')});
    assert.match(nl.text, /OMRUILEN: wij vervangen het door OpenRX Mono/);
    assert.match(nl.text, /vóór 3 januari 2027/);
    const fr = renderEmail('cancelled', {...fields, locale: 'fr', replyBy: formatDate('2027-01-03', 'fr')});
    assert.match(fr.text, /ÉCHANGE : nous le remplaçons par OpenRX Mono/);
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
    assert.match(en.subject, /#2001: update on Gemfan Hurricane 51466 V2/);
    assert.match(en.text, /it is replaced by HQProp 5x4\.3x3 V2S propeller set, 5 inch \(quantity 2\)/);
    assert.match(en.text, /You do not need to do anything/);
    assert.doesNotMatch(en.text, /REFUND|SWITCH|refund|If we do not hear/);
    assert.doesNotMatch(en.text, /\u2014/);
    assert.match(en.html, /An update\./);
    const nl = renderEmail('replaced', {...fields, locale: 'nl'});
    assert.match(nl.text, /vervangen door HQProp 5x4\.3x3 V2S/);
    const fr = renderEmail('replaced', {...fields, locale: 'fr'});
    assert.match(fr.text, /remplacé par HQProp 5x4\.3x3 V2S/);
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

describe('a missed email after the ship date moved', () => {
  // One batch, two groups of buyers: shipsBy moved on 15 January 2027.
  const MOVED = parseCampaignConfig({
    ...(JSON.parse(fs.readFileSync(new URL('../../content/preorders.json', import.meta.url), 'utf8')) as object),
    shipsBy: '2027-05-31',
    soldUnder: [{before: '2027-01-15T12:00:00Z', shipsBy: '2027-03-31'}],
  });
  /** `left` is what is not shipped of the one item, `text` the promise on its line. */
  const bought = (name: string, createdAt: string, {sku = 'OPENRX-MONO', left = 1, country = 'BE', text = ''} = {}) => ({
    ...order(name, [], {createdAt, email: `${name}@example.com`, shippingAddress: {countryCodeV2: country}}),
    lineItems: {nodes: [{
      sku, name: sku, currentQuantity: 1, unfulfilledQuantity: left,
      customAttributes: [...(text ? [{key: 'Preorder', value: text}] : []), ...(country === 'US' ? [{key: '_ship_region', value: 'US'}] : [])],
    }]},
    fulfillmentOrders: {nodes: [{id: `parcel-${name}`, status: 'ON_HOLD', fulfillBy: null, fulfillmentHolds: []}]},
  });
  type Order = ReturnType<typeof bought>;
  /** One run on `today` with both writes faked; a tag lands on its order, as in Shopify. */
  const run = async (t: TestContext, orders: Order[], today: string, args: string[] = ['--sku', 'OPENRX-MONO', '--batch', '1', '--send'], unreachable = '', texts: string[] = []) => {
    t.mock.method(console, 'log', () => {});
    const mails: string[] = [];
    const tagged: Record<string, string[]> = {};
    const failed = await notifyBuyers(orders, {
      opts: parseArgs(['--kind', 'missed', '--new-date', 'by the end of August 2027', ...args], Object.keys(MOVED.skus)),
      preorders: MOVED,
      lib: fulfilment,
      today,
      send: async (mail: {to: string; text: string}) => {
        if (mail.to === unreachable) throw new Error('Resend answered 500');
        mails.push(`${mail.to}: ${/ship-by date, ([^.]+)\./.exec(mail.text)?.[1]}`);
        texts.push(mail.text);
      },
      addTags: async (id: string, tags: string[]) => {
        const buyer = orders.find((o) => o.id === id)!;
        buyer.tags.push(...tags);
        tagged[buyer.name] = tags;
      },
    });
    return {mails, tagged, failed};
  };

  it('writes to and tags only the buyers whose own date has passed', async (t) => {
    const orders = [
      bought('before', '2026-12-01T10:00:00Z'),
      bought('shipped', '2026-12-02T10:00:00Z', {left: 0}),
      bought('after', '2027-01-20T10:00:00Z', {text: 'ships by 31 May 2027'}),
    ];
    assert.deepEqual(await run(t, orders, '2027-03-31'), {mails: [], tagged: {}, failed: 0}, 'the last day is not over');
    assert.deepEqual(await run(t, orders, '2027-04-01'), {
      mails: ['before@example.com: 31 March 2027'],
      tagged: {before: ['notified-missed:OPENRX-MONO:1', 'reply-by:2027-05-01']},
      failed: 0,
    });
    // The second group was left untagged, so its own notice still goes out.
    assert.deepEqual(await run(t, orders, '2027-05-31'), {mails: [], tagged: {}, failed: 0});
    assert.deepEqual(await run(t, orders, '2027-06-01'), {
      mails: ['after@example.com: 31 May 2027'],
      tagged: {after: ['notified-missed:OPENRX-MONO:1', 'reply-by:2027-07-01']},
      failed: 0,
    });
  });

  it('holds a buyer to the date on their own order line, when the checkout stayed open across the change', async (t) => {
    const orders = [
      bought('open', '2027-01-16T10:00:00Z', {text: 'ships by 31 March 2027'}),
      bought('early', '2026-09-27T10:00:00Z', {text: 'ships about 10 weeks after its target is reached: by 11 March 2027 if the target is reached by 31 December 2026, otherwise you choose a refund or to wait'}),
    ];
    // Stock in an order that waits for the batch: its own promise has no date, the order's has.
    const mixed = bought('mixed', '2027-01-16T10:00:00Z', {text: 'ships with the rest of this order by 31 March 2027'});
    mixed.lineItems.nodes[0].customAttributes.push({key: '_preorder_own', value: 'in stock in Belgium, ships to EU addresses within a week'});
    orders.push(mixed);
    assert.deepEqual((await run(t, orders, '2027-03-12')).mails, ['early@example.com: 11 March 2027']);
    assert.deepEqual((await run(t, orders, '2027-04-01')).mails, ['open@example.com: 31 March 2027', 'mixed@example.com: 31 March 2027']);
  });

  it('writes to a US buyer by the ship-by date, with 30 days from that date (terms 7ter.4)', async (t) => {
    const buyers = () => [
      bought('us', '2026-12-01T10:00:00Z', {country: 'US'}),
      bought('eu', '2026-12-01T10:00:00Z'),
      bought('us-after', '2027-01-20T10:00:00Z', {country: 'US'}),
    ];
    assert.deepEqual((await run(t, buyers(), '2027-03-30')).mails, []);
    assert.deepEqual((await run(t, buyers(), '2027-03-31')).tagged, {us: ['notified-missed:OPENRX-MONO:1', 'reply-by:2027-04-30']});
    assert.deepEqual((await run(t, buyers(), '2027-04-06')).tagged, {
      us: ['notified-missed:OPENRX-MONO:1', 'reply-by:2027-04-30'],
      eu: ['notified-missed:OPENRX-MONO:1', 'reply-by:2027-05-06'],
    });
    // Past those 30 days there is nothing left to choose: cancelled and refunded by hand.
    assert.deepEqual((await run(t, buyers(), '2027-05-01')).mails, ['eu@example.com: 31 March 2027']);
  });

  it('asks about the item that has not shipped, not about one that has', async (t) => {
    const both = bought('both', '2026-12-01T10:00:00Z', {left: 0});
    both.lineItems.nodes.push({sku: 'OPENRX-LITE', name: 'OPENRX-LITE', currentQuantity: 3, unfulfilledQuantity: 3, customAttributes: []});
    const args = (sku: string) => ['--sku', sku, '--batch', '1', '--send'];
    assert.deepEqual((await run(t, [both], '2027-04-01', args('OPENRX-MONO'))).mails, []);
    const texts: string[] = [];
    await run(t, [both], '2027-04-01', args('OPENRX-LITE'), '', texts);
    assert.equal(texts.length, 1);
    assert.match(texts[0], /^OPENRX-LITE has not shipped .* You ordered 3 in order both\.$/m);
    assert.match(texts[0], /the only item left to ship in your order/);
  });

  it('does not tag a buyer whose mail failed, and writes nothing in a dry run', async (t) => {
    const orders = [bought('one', '2026-12-01T10:00:00Z'), bought('two', '2026-12-02T10:00:00Z')];
    const dry = await run(t, orders, '2027-04-01', ['--sku', 'OPENRX-MONO', '--batch', '1']);
    assert.deepEqual(dry, {mails: [], tagged: {}, failed: 0});
    const sent = await run(t, orders, '2027-04-01', undefined, 'one@example.com');
    assert.deepEqual([sent.mails, Object.keys(sent.tagged), sent.failed], [['two@example.com: 31 March 2027'], ['two'], 1]);
    assert.deepEqual(orders[0].tags, []);
  });

  it('refuses a batch with a ship promise of its own, and reaches a US buyer in the batch that ships there', async (t) => {
    const orders = [bought('us', '2026-12-01T10:00:00Z', {sku: 'OPENFC-LITE-2020', country: 'US'})];
    for (const batch of [[], ['--batch', '1']]) {
      await assert.rejects(run(t, orders, '2027-04-01', ['--sku', 'OPENFC-LITE-2020', ...batch, '--send']), /OPENFC-LITE-2020 batch 1 has a ship promise of its own/);
    }
    const sent = await run(t, orders, '2027-04-01', ['--sku', 'OPENFC-LITE-2020', '--batch', '2', '--send']);
    assert.deepEqual(sent.mails, ['us@example.com: 31 March 2027']);
  });
});
