#!/usr/bin/env node
// Email the buyers of one preorder batch: the ship date moved, or a product
// is cancelled and they choose a refund or a switch to another product. Or
// tell the buyers of a resold part we no longer stock which set ships in its
// place (nothing for them to do).
//
//   node --experimental-strip-types scripts/preorder-notify.mjs --kind moved  --sku OPENFC-LITE-2020 --batch 1 --new-date "mid November 2026"
//   node --experimental-strip-types scripts/preorder-notify.mjs --kind cancelled --sku OPENRX-GEMINI --switch-to OPENRX-MONO
//   node --experimental-strip-types scripts/preorder-notify.mjs --kind replaced --sku ACC-PROP-5-GF-51466
//   ... add --send to email them (dry run otherwise)
//
//   node --experimental-strip-types scripts/preorder-notify.mjs --record "#1001" --sku OPENRX-LITE --choice refund [--apply]
//
// Options:
//   --kind moved|cancelled|replaced  which email: a moved ship date (terms 7bis.3) or a product we stopped
//                        making (refund or switch; no reply means a refund), both with US orders listed,
//                        not emailed (their notice follows 16 CFR 435), or an update that a resold part
//                        ships as its `replacedBy` set from content/accessories.json (no choice, no
//                        deadline)
//   --switch-to SKU      cancelled emails only: the campaign SKU offered in its place
//   --sku SKU            campaign SKU from content/preorders.json (replaced: a `shipsWith` SKU too)
//   --batch N            only buyers whose units are in this batch (default: every batch)
//   --new-date TEXT      the new ship date, as it reads after "ships", e.g. "mid November 2026"
//   --new-date-nl TEXT   the same date in Dutch, e.g. "half november 2026" (default: --new-date)
//   --new-date-fr TEXT   the same date in French, e.g. "mi-novembre 2026" (default: --new-date)
//   --reason TEXT        optional one-sentence reason, moved emails only
//   --send               send through Resend; without it every email is printed and nothing is sent
//   --again              also email buyers already tagged as notified for this batch
//   --record ORDER       record a buyer's answer to a cancelled email as an order tag
//   --choice refund|switch  the answer for --record
//   --apply              write the --record tag; without it the tag is only shown
//
// Recipients are paid, non-cancelled, non-test orders since countFrom with a
// line of the SKU still to ship (currentQuantity above 0), or, in an order
// with no campaign SKU line, a line that ships with it (a `shipsWith`
// accessory, or a non-EU item following `usStock`), so an accessory-only
// order is reached under its lead SKU.
// Batches come from the campaign allocation for an order still waiting (an
// order tagged before the March rule keeps a stale paid-batch tag), and from
// the order's `batch:SKU:N` tags for an eu-stock order or one the allocation
// does not cover (`orderBatchesNow`). After a send, the order gets the tag
// `notified-<kind>:SKU:N` (a second run skips it unless --again) and a
// cancelled email records the reply deadline. Answers are recorded as
// `preorder-refund:SKU` or `preorder-switch:SKU`;
// refunds and switches (an order edit) are made in Shopify admin. A cancelled
// or replaced email skips wholesale orders: those are agreed with the trade
// buyer by hand. A replaced email goes to every counted order with a line of
// the SKU still to ship, whatever its batch, and tags it `notified-replaced:SKU`.
//
// Env (environment or .env): SHOPIFY_STORE_DOMAIN, SHOPIFY_ADMIN_API_TOKEN,
// SHOPIFY_ADMIN_API_VERSION; with --send also RESEND_API_KEY, and optionally
// SUPPORT_FROM_EMAIL (default support@opendrone.be) and PUBLIC_COMPANY_EMAIL
// (reply-to, default contact@opendrone.be). The Admin token needs read_orders
// and write_orders. Nothing secret is printed.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';

import {escapeHtml, head, para, shell} from '../app/lib/email-shell.ts';
import {COMPAT_PARTS} from '../app/lib/cart-compat-data.ts';
import {campaignEndsAt} from '../app/lib/preorder-campaign.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RESEND_API = 'https://api.resend.com/emails';
const REPLY_DAYS = 30;
/** The script for orders on earlier terms. */
const EARLIER_SCRIPT = 'scripts/preorder-notify.mjs at commit 61a91b00';
const SIGNATURE = ['Incutec BV (OpenDrone)', 'Stapelhuisstraat 15, 3000 Leuven, Belgium', 'contact@opendrone.be'];

// ---------------------------------------------------------------------------
// Pure parts (unit tested in app/lib/preorder-notify.test.ts)
// ---------------------------------------------------------------------------

export function parseArgs(argv, campaignSkus, accessorySkus = []) {
  const opts = {kind: null, sku: null, switchTo: null, batch: null, newDate: null, newDateNl: null, newDateFr: null, reason: null, send: false, again: false, record: null, choice: null, apply: false};
  const value = (i) => {
    const v = argv[i];
    if (v === undefined || v.startsWith('--')) throw new Error(`${argv[i - 1]} needs a value`);
    return v.trim();
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--send') opts.send = true;
    else if (arg === '--again') opts.again = true;
    else if (arg === '--apply') opts.apply = true;
    else if (arg === '--kind') opts.kind = value((i += 1));
    else if (arg === '--sku') opts.sku = value((i += 1));
    else if (arg === '--switch-to') opts.switchTo = value((i += 1));
    else if (arg === '--new-date') opts.newDate = value((i += 1));
    else if (arg === '--new-date-nl') opts.newDateNl = value((i += 1));
    else if (arg === '--new-date-fr') opts.newDateFr = value((i += 1));
    else if (arg === '--reason') opts.reason = value((i += 1));
    else if (arg === '--record') opts.record = value((i += 1));
    else if (arg === '--choice') opts.choice = value((i += 1));
    else if (arg === '--batch') {
      const n = Number(value((i += 1)));
      if (!Number.isInteger(n) || n < 1) throw new Error('--batch needs a whole number from 1');
      opts.batch = n;
    } else throw new Error(`unknown argument: ${arg}`);
  }
  if (opts.kind === 'replaced') {
    if (!opts.sku || !(campaignSkus.includes(opts.sku) || accessorySkus.includes(opts.sku))) {
      throw new Error('--sku needs a SKU from content/preorders.json (skus or shipsWith)');
    }
    if (opts.switchTo || opts.newDate || opts.reason || opts.batch != null || opts.record) {
      throw new Error('a replaced email takes only --sku (the replacement comes from content/accessories.json), --send and --again');
    }
    return opts;
  }
  if (!opts.sku || !campaignSkus.includes(opts.sku)) {
    throw new Error(`--sku needs a campaign SKU (${campaignSkus.join(', ')})`);
  }
  if (opts.record) {
    if (!['refund', 'switch'].includes(opts.choice)) throw new Error('--record needs --choice refund or switch');
    if (opts.send) throw new Error('--record and --send do not go together');
    return opts;
  }
  if (!['moved', 'cancelled'].includes(opts.kind)) throw new Error('--kind must be moved, cancelled or replaced');
  if (opts.kind === 'cancelled') {
    if (!opts.switchTo || !campaignSkus.includes(opts.switchTo) || opts.switchTo === opts.sku) {
      throw new Error('--switch-to needs another campaign SKU: the product offered in place of the cancelled one');
    }
    if (opts.newDate || opts.reason) throw new Error('--new-date and --reason are not for cancelled emails');
    return opts;
  }
  if (opts.switchTo) throw new Error('--switch-to is for cancelled emails only');
  if (!opts.newDate) throw new Error('--new-date is required: the new ship date the email promises');
  if (opts.reason && opts.kind !== 'moved') throw new Error('--reason is for moved emails only');
  return opts;
}

export function localeOf(customerLocale) {
  const l = String(customerLocale ?? '').toLowerCase();
  if (l.startsWith('nl')) return 'nl';
  if (l.startsWith('fr')) return 'fr';
  return 'en';
}

const INTL = {en: 'en-GB', nl: 'nl-BE', fr: 'fr-BE'};

export function formatDate(isoDay, locale) {
  const date = new Date(`${isoDay}T12:00:00Z`);
  return new Intl.DateTimeFormat(INTL[locale], {day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC'}).format(date);
}

export function addDays(isoDay, days) {
  const date = new Date(`${isoDay}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/**
 * Orders to email for `sku`: counted, with a line of the SKU still to
 * ship, or, in an order with no campaign SKU line (`leadOf` gives a line's
 * own SKU for one), a live line whose lead (`leadOf(order, line)`) is the
 * SKU; in `batch` when given. `batchesOf(order)` gives the order's batches of
 * the SKU (`orderBatchesNow`).
 * @param {any[]} orders
 * @param {{sku: string, batch: number | null, kind: string, again: boolean, isCounted: (order: any) => boolean,
 *   batchesOf: (order: any) => number[], leadOf?: (order: any, line: any) => string | null}} opts
 */
export function selectRecipients(orders, {sku, batch, kind, again, isCounted, batchesOf, leadOf}) {
  const out = [];
  for (const order of orders) {
    if (!isCounted(order)) continue;
    const live = order.lineItems.nodes.filter((l) => l.currentQuantity > 0);
    // An accessory line stands in only for an order with no campaign SKU line
    // of its own: any other order gets the mail of that SKU.
    const accessoryOnly = !live.some((l) => leadOf?.(order, l) === l.sku?.trim());
    const line = live.find((l) => l.sku?.trim() === sku) ?? (accessoryOnly ? live.find((l) => leadOf?.(order, l) === sku) : undefined);
    if (!line) continue;
    const batches = batchesOf(order);
    const matched = batch == null ? batches : batches.filter((b) => b === batch);
    if (!matched.length) continue;
    const tags = matched.map((b) => `notified-${kind}:${sku}:${b}`);
    if (!again && tags.every((t) => order.tags.includes(t))) continue;
    if (!order.email) continue;
    const others = order.lineItems.nodes.some((l) => l !== line && l.currentQuantity > 0);
    out.push({order, line, batches: matched, notifiedTags: tags, others});
  }
  return out;
}

/** The instant from which orders are on the current terms: the end of the publication day in their version
 *  line, Brussels time, or null while the line names no day. */
export function termsFrom(terms) {
  const day = /^\*Version: [\d.]+, published (\d{4}-\d{2}-\d{2});/m.exec(terms)?.[1];
  const real = day && Number.isFinite(Date.parse(day)) && new Date(day).toISOString().slice(0, 10) === day;
  return real ? campaignEndsAt(day) : null;
}

/**
 * Who of `selected` gets the mail, and who does not: `trade` (a cancellation or replacement is agreed with a trade
 * buyer by hand), `us` (a moved date or a cancelled product has its own notice and times, 16 CFR 435) and `earlier`
 * (a moved date, for an order from before `from`: it has its own terms). An earlier US order is in both.
 * @param {any[]} selected
 * @param {{kind: string, from: Date | null}} opts
 */
export function sortRecipients(selected, {kind, from}) {
  const out = {recipients: [], trade: [], us: [], earlier: []};
  for (const r of selected) {
    if (kind !== 'moved' && r.order.tags.includes('wholesale')) {
      out.trade.push(r);
      continue;
    }
    const us = kind !== 'replaced' && r.order.shippingAddress?.countryCodeV2 === 'US';
    const earlier = kind === 'moved' && (!from || !(Date.parse(r.order.createdAt) >= from.getTime()));
    if (us) out.us.push(r);
    if (earlier) out.earlier.push(r);
    if (!us && !earlier) out.recipients.push(r);
  }
  return out;
}

/**
 * Orders to tell that `sku` ships as its replacement: counted, with a line of
 * the SKU itself still to ship, not yet tagged `notified-replaced:SKU`
 * (unless `again`).
 * @param {any[]} orders
 * @param {{sku: string, again: boolean, isCounted: (order: any) => boolean}} opts
 */
export function selectReplaced(orders, {sku, again, isCounted}) {
  const tag = `notified-replaced:${sku}`;
  const out = [];
  for (const order of orders) {
    if (!isCounted(order) || !order.email) continue;
    const line = order.lineItems.nodes.find((l) => l.currentQuantity > 0 && l.sku?.trim() === sku);
    if (!line) continue;
    if (!again && order.tags.includes(tag)) continue;
    out.push({order, line, batches: [], notifiedTags: [tag], others: order.lineItems.nodes.some((l) => l !== line && l.currentQuantity > 0)});
  }
  return out;
}

/**
 * The set that ships in place of a resold part no longer sold: the
 * `replacedBy` of its entry in content/accessories.json (found by the
 * handle `COMPAT_PARTS` gives the SKU), or null.
 * @param {string} sku
 * @param {Record<string, {paused?: boolean, replacedBy?: {handle: string, sku: string, name: string}}>} accessories
 */
export function replacementOf(sku, accessories) {
  const handle = COMPAT_PARTS[sku]?.handle;
  const entry = handle ? accessories[handle] : undefined;
  return entry?.paused && entry.replacedBy ? entry.replacedBy : null;
}

const COPY = {
  en: {
    movedSubject: (o, p) => `Your OpenDrone order ${o}: new ship date for ${p}`,
    moved: ({order, product, newDate, reason}) => [
      'Hello,',
      '',
      `We have a new ship date for ${product} in your order ${order}. It now ships ${newDate}.`,
      ...(reason ? [reason] : []),
      '',
      'If the new date is fine for you, you don’t have to do anything. If it isn’t, just reply to this email. The delivery date we agreed for your order and your rights stay the same.',
    ],
    cancelledSubject: (o, p) => `We can’t deliver ${p} in your order ${o}: refund or switch?`,
    cancelled: ({order, product, qty, switchTo, replyBy, others}) => [
      'Hello,',
      '',
      `We’re sorry, but we stopped making ${product}, so we can’t deliver it in your order ${order} (${qty} ×). The design stays open source, and maybe we’ll make it again later.`,
      '',
      'You can choose what we do. Just reply to this email with REFUND or SWITCH:',
      '',
      `REFUND: we take ${product} out of your order and refund everything you paid for it within 14 days.`,
      '',
      `SWITCH: you get ${switchTo} instead (${qty} ×), on the date we already promised for your order. If it costs less than you paid, we refund the difference. If it costs more, you don’t pay extra.`,
      '',
      `If we don’t hear from you by ${replyBy}, we take ${product} out of your order and refund everything you paid for it within 14 days after that date.`,
      ...(others
        ? ['', 'The rest of your order stays the same.', 'If there’s nothing left to ship after a refund, we refund the shipping costs too.']
        : ['', 'This is the only item we still have to ship, so a refund includes the shipping costs you paid.']),
    ],
    replacedSubject: (o) => `A small change to your order ${o}`,
    replaced: ({order, product, qty, replacement}) => [
      'Hello,',
      '',
      `We don’t have ${product} anymore. In your order ${order} you get ${replacement} instead (${qty} ×). It’s a very similar set, with the same size and mount.`,
      '',
      'You don’t have to do anything, and the rest of your order stays the same.',
    ],
  },
  nl: {
    movedSubject: (o, p) => `Uw OpenDrone-bestelling ${o}: nieuwe verzenddatum voor ${p}`,
    moved: ({order, product, newDate, reason}) => [
      'Hallo,',
      '',
      `We hebben een nieuwe verzenddatum voor ${product} in uw bestelling ${order}. De nieuwe datum is: ${newDate}.`,
      ...(reason ? [reason] : []),
      '',
      'Is de nieuwe datum goed voor u, dan hoeft u niets te doen. Is dat niet zo, antwoord dan gewoon op deze e-mail. De leverdatum die we voor uw bestelling hebben afgesproken en uw rechten blijven dezelfde.',
    ],
    cancelledSubject: (o, p) => `We kunnen ${p} in uw bestelling ${o} niet leveren: terugbetaling of omruilen?`,
    cancelled: ({order, product, qty, switchTo, replyBy, others}) => [
      'Hallo,',
      '',
      `Het spijt ons, maar we maken ${product} niet meer. We kunnen het dus niet leveren in uw bestelling ${order} (${qty} ×). Het ontwerp blijft open source, en misschien maken we het later opnieuw.`,
      '',
      'U kunt kiezen wat we doen. Antwoord gewoon op deze e-mail met TERUGBETALING of OMRUILEN:',
      '',
      `TERUGBETALING: we halen ${product} uit uw bestelling en betalen alles wat u ervoor betaalde binnen 14 dagen terug.`,
      '',
      `OMRUILEN: u krijgt ${switchTo} in de plaats (${qty} ×), op de datum die we al voor uw bestelling hadden beloofd. Kost het minder dan u betaalde, dan betalen we het verschil terug. Kost het meer, dan betaalt u niets extra.`,
      '',
      `Horen we niets van u vóór ${replyBy}, dan halen we ${product} uit uw bestelling en betalen we alles wat u ervoor betaalde binnen 14 dagen na die datum terug.`,
      ...(others
        ? ['', 'De rest van uw bestelling blijft hetzelfde.', 'Is er na een terugbetaling niets meer te verzenden, dan betalen we ook de verzendkosten terug.']
        : ['', 'Dit is het enige product dat we nog moeten verzenden, dus bij een terugbetaling krijgt u ook de verzendkosten terug.']),
    ],
    replacedSubject: (o) => `Een kleine wijziging in uw bestelling ${o}`,
    replaced: ({order, product, qty, replacement}) => [
      'Hallo,',
      '',
      `We hebben ${product} niet meer. In uw bestelling ${order} krijgt u ${replacement} in de plaats (${qty} ×). Dat is een heel gelijkaardige set, met dezelfde maat en bevestiging.`,
      '',
      'U hoeft niets te doen, en de rest van uw bestelling blijft hetzelfde.',
    ],
  },
  fr: {
    movedSubject: (o, p) => `Votre commande OpenDrone ${o} : nouvelle date d’envoi pour ${p}`,
    moved: ({order, product, newDate, reason}) => [
      'Bonjour,',
      '',
      `Nous avons une nouvelle date d’envoi pour ${product} dans votre commande ${order} : ${newDate}.`,
      ...(reason ? [reason] : []),
      '',
      'Si la nouvelle date vous convient, vous n’avez rien à faire. Sinon, répondez simplement à cet e-mail. La date de livraison convenue pour votre commande et vos droits restent les mêmes.',
    ],
    cancelledSubject: (o, p) => `Nous ne pouvons pas livrer ${p} dans votre commande ${o} : remboursement ou échange ?`,
    cancelled: ({order, product, qty, switchTo, replyBy, others}) => [
      'Bonjour,',
      '',
      `Nous sommes désolés, mais nous ne fabriquons plus ${product}. Nous ne pouvons donc pas le livrer dans votre commande ${order} (${qty} ×). Sa conception reste open source, et nous le referons peut-être plus tard.`,
      '',
      'Vous pouvez choisir. Répondez simplement à cet e-mail par REMBOURSEMENT ou ÉCHANGE :',
      '',
      `REMBOURSEMENT : nous retirons ${product} de votre commande et remboursons tout ce que vous avez payé pour cet article sous 14 jours.`,
      '',
      `ÉCHANGE : vous recevez ${switchTo} à la place (${qty} ×), à la date déjà promise pour votre commande. S’il coûte moins que ce que vous avez payé, nous remboursons la différence. S’il coûte plus, vous ne payez rien de plus.`,
      '',
      `Sans réponse de votre part avant le ${replyBy}, nous retirons ${product} de votre commande et remboursons tout ce que vous avez payé pour cet article sous 14 jours après cette date.`,
      ...(others
        ? ['', 'Le reste de votre commande ne change pas.', 'S’il ne reste rien à expédier après un remboursement, nous remboursons aussi les frais d’envoi.']
        : ['', 'C’est le seul article qu’il nous reste à expédier, donc un remboursement inclut aussi les frais d’envoi.']),
    ],
    replacedSubject: (o) => `Un petit changement dans votre commande ${o}`,
    replaced: ({order, product, qty, replacement}) => [
      'Bonjour,',
      '',
      `Nous n’avons plus ${product}. Dans votre commande ${order}, vous recevez ${replacement} à la place (${qty} ×). C’est un jeu très similaire, de même taille et avec la même fixation.`,
      '',
      'Vous n’avez rien à faire, et le reste de votre commande ne change pas.',
    ],
  },
};

/**
 * One rendered email.
 * @param {'moved' | 'cancelled' | 'replaced'} kind
 * @param {{order: string, product: string, qty: number, newDate?: string | null, email: string, locale: string,
 *   reason?: string | null, replyBy?: string, others?: boolean, switchTo?: string,
 *   replacement?: string}} fields
 * @returns {{to: string, subject: string, text: string, html: string}}
 */
export function renderEmail(kind, {order, product: fullName, qty, newDate, reason, replyBy, others, switchTo, replacement, email, locale}) {
  // Shopify joins a product and its size with a dash: "OpenFC Lite - 20x20".
  const product = fullName.replace(' - ', ' ');
  const copy = COPY[locale] ?? COPY.en;
  const body = kind === 'moved'
    ? copy.moved({order, product, newDate, reason})
    : kind === 'cancelled'
      ? copy.cancelled({order, product, qty, switchTo, replyBy, others})
      : copy.replaced({order, product, qty, replacement});
  const subject = kind === 'moved'
    ? copy.movedSubject(order, product)
    : kind === 'cancelled'
      ? copy.cancelledSubject(order, product)
      : copy.replacedSubject(order);
  return {
    to: email,
    subject,
    text: [...body, '', (HEADINGS[locale] ?? HEADINGS.en).help, '', ...SIGNATURE].join('\n'),
    html: renderHtml({subject, order, kind, locale, lines: body}),
  };
}

const HEADINGS = {
  en: {moved: 'New ship date', cancelled: 'Refund or switch?', replaced: 'A small change to your order', order: 'Order', help: 'Questions? Just reply to this email.'},
  nl: {moved: 'Nieuwe verzenddatum', cancelled: 'Terugbetaling of omruilen?', replaced: 'Een kleine wijziging in uw bestelling', order: 'Bestelling', help: 'Vragen? Antwoord gewoon op deze e-mail.'},
  fr: {moved: 'Nouvelle date d’envoi', cancelled: 'Remboursement ou échange ?', replaced: 'Un petit changement dans votre commande', order: 'Commande', help: 'Une question ? Répondez simplement à cet e-mail.'},
};

// The plain-text lines become paragraphs (blank line = paragraph break). The
// upper-case answer keywords a buyer replies with (REFUND, SWITCH, ...) stay
// bold so the two options read as options.
function renderHtml({subject, order, kind, locale, lines}) {
  const h = HEADINGS[locale] ?? HEADINGS.en;
  const paragraphs = [];
  let cur = [];
  for (const line of [...lines, '']) {
    if (line === '') {
      if (cur.length) paragraphs.push(cur.join(' '));
      cur = [];
    } else cur.push(line);
  }
  const rows = paragraphs.slice(1).map((p) => {
    const safe = escapeHtml(p)
      .replace(/^([A-ZÉ]{4,}) ?:/, '<strong style="color: #ffb700;">$1</strong>:')
      .replace(/(https:\/\/opendrone\.be\/[^\s<]+)/g, '<a href="$1" style="color: #ffb700;">$1</a>');
    return para(safe, {last: false});
  });
  return shell({
    title: escapeHtml(subject),
    help: h.help,
    preheader: escapeHtml(paragraphs[1] ?? subject).slice(0, 110),
    lang: locale,
    body: head(`${h.order} ${escapeHtml(order)}`, escapeHtml(h[kind])) + para(escapeHtml(paragraphs[0] ?? '')) + rows.join(''),
  });
}

/** The name a buyer knows a SKU by ("OpenRX Gemini"), else the order line's name. */
export function productName(sku, fallback) {
  return COMPAT_PARTS[sku]?.name ?? fallback;
}

/** Show an address without printing it in full. */
export function maskEmail(email) {
  const [user, domain] = String(email).split('@');
  return domain ? `${user.slice(0, 1)}***@${domain}` : '***';
}

// ---------------------------------------------------------------------------
// Side effects
// ---------------------------------------------------------------------------

async function loadLib() {
  try {
    return await import('../app/lib/preorder-fulfilment.ts');
  } catch (error) {
    if (error?.code === 'ERR_UNKNOWN_FILE_EXTENSION') {
      throw new Error('run with node --experimental-strip-types (Node 22) or Node 23.6+');
    }
    throw error;
  }
}

async function sendEmail(mail, idempotencyKey) {
  const from = process.env.SUPPORT_FROM_EMAIL || 'support@opendrone.be';
  const res = await fetch(RESEND_API, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
      'Content-Type': 'application/json',
      'Idempotency-Key': idempotencyKey,
    },
    body: JSON.stringify({
      from: `OpenDrone <${from}>`,
      to: [mail.to],
      reply_to: process.env.PUBLIC_COMPANY_EMAIL || 'contact@opendrone.be',
      subject: mail.subject,
      text: mail.text,
      html: mail.html,
    }),
  });
  if (!res.ok) throw new Error(`Resend answered ${res.status}`);
}

async function main() {
  const file = path.join(ROOT, '.env');
  if (fs.existsSync(file)) process.loadEnvFile(file);
  const preorders = JSON.parse(fs.readFileSync(path.join(ROOT, 'content/preorders.json'), 'utf8'));
  const opts = parseArgs(process.argv.slice(2), Object.keys(preorders.skus ?? {}), Object.keys(preorders.shipsWith ?? {}));
  const replacement = opts.kind === 'replaced'
    ? replacementOf(opts.sku, JSON.parse(fs.readFileSync(path.join(ROOT, 'content/accessories.json'), 'utf8')))
    : null;
  if (opts.kind === 'replaced' && !replacement) {
    throw new Error(`${opts.sku}: no paused entry with replacedBy in content/accessories.json`);
  }
  const lib = await loadLib();
  const env = {
    SHOPIFY_STORE_DOMAIN: process.env.SHOPIFY_STORE_DOMAIN,
    SHOPIFY_ADMIN_API_TOKEN: process.env.SHOPIFY_ADMIN_API_TOKEN,
    SHOPIFY_ADMIN_API_VERSION: process.env.SHOPIFY_ADMIN_API_VERSION,
  };
  const orders = await lib.fetchPreorderOrders(env, preorders.countFrom);

  if (opts.record) {
    const name = opts.record.startsWith('#') ? opts.record : `#${opts.record}`;
    const order = orders.find((o) => o.name === name);
    if (!order) throw new Error(`${name}: no order since ${preorders.countFrom}`);
    const tag = `preorder-${opts.choice}:${opts.sku}`;
    if (order.tags.includes(tag)) {
      console.log(`${name} already has ${tag}`);
      return;
    }
    if (!opts.apply) {
      console.log(`DRY RUN: would tag ${name} with ${tag}. Add --apply to write it.`);
      return;
    }
    const data = await lib.adminGraphql(env, lib.TAGS_ADD_MUTATION, {id: order.id, tags: [tag]});
    if (data.tagsAdd.userErrors.length) throw new Error(`tagsAdd: ${data.tagsAdd.userErrors[0].message}`);
    console.log(`${name}: tagged ${tag}`);
    return;
  }

  if (opts.send && !process.env.RESEND_API_KEY) throw new Error('RESEND_API_KEY is not set');
  const assigned = lib.assignBatches(orders, preorders);
  const batchesOf = (order) =>
    lib.orderBatchesNow(order, assigned, preorders.shipsWith ?? {}, preorders.usStock)
      .filter((b) => b.sku === opts.sku)
      .map((b) => b.batch);
  const selected = opts.kind === 'replaced'
    ? selectReplaced(orders, {sku: opts.sku, again: opts.again, isCounted: lib.isCountedOrder})
    : selectRecipients(orders, {
      sku: opts.sku,
      batch: opts.batch,
      kind: opts.kind,
      again: opts.again,
      isCounted: lib.isCountedOrder,
      batchesOf,
      leadOf: (order, line) => lib.leadSkuOf(order, line, preorders),
    });
  const from = termsFrom(fs.readFileSync(path.join(ROOT, 'app/content/legal/en/algemene-voorwaarden.md'), 'utf8'));
  const {recipients, trade, us, earlier} = sortRecipients(selected, {kind: opts.kind, from});
  for (const r of trade) console.log(`${r.order.name}: wholesale, not emailed (agree the change with the trade buyer)`);
  for (const r of us) console.log(`${r.order.name}: US address, not emailed (write the notice of 16 CFR 435)`);
  if (earlier.length) {
    console.log(`On earlier terms, not emailed (${EARLIER_SCRIPT}): ${earlier.map((r) => r.order.name).join(', ')}`);
  }

  const today = new Date().toISOString().slice(0, 10);
  const replyByDay = addDays(today, REPLY_DAYS);
  console.log(
    `${opts.send ? 'SEND' : 'DRY RUN (nothing is sent)'}: ${opts.kind} email for ${opts.sku}${opts.batch ? ` batch ${opts.batch}` : ''}, ${recipients.length} order(s).`,
  );
  let failed = 0;
  for (const r of recipients) {
    const locale = localeOf(r.order.customerLocale);
    const mail = renderEmail(opts.kind, {
      order: r.order.name,
      product: opts.kind === 'cancelled' ? productName(opts.sku, r.line.name) : r.line.name,
      qty: r.line.currentQuantity,
      newDate: (locale === 'nl' && opts.newDateNl) || (locale === 'fr' && opts.newDateFr) || opts.newDate,
      reason: opts.reason,
      replyBy: formatDate(replyByDay, locale),
      others: r.others,
      switchTo: opts.switchTo ? productName(opts.switchTo, opts.switchTo) : undefined,
      replacement: replacement?.name,
      email: r.order.email,
      locale,
    });
    console.log(`\n--- ${r.order.name} to ${maskEmail(mail.to)} (${locale}) ---`);
    if (!opts.send) {
      console.log(`Subject: ${mail.subject}\n\n${mail.text}`);
      continue;
    }
    try {
      // The text is in the key: a same-day rerun with a corrected text is a new
      // mail instead of Resend's 409, and an identical rerun is a no-op.
      await sendEmail(mail, `preorder-${crypto.createHash('sha256').update(JSON.stringify([r.order.id, r.notifiedTags, today, mail.subject, mail.text])).digest('hex')}`);
      const tags = [...r.notifiedTags];
      if (opts.kind === 'cancelled') tags.push(`reply-by:${replyByDay}`);
      const data = await lib.adminGraphql(env, lib.TAGS_ADD_MUTATION, {id: r.order.id, tags});
      if (data.tagsAdd.userErrors.length) {
        failed += 1;
        console.log(`  sent, but not tagged (a rerun would email again): ${data.tagsAdd.userErrors[0].message}`);
      } else console.log('  sent and tagged');
    } catch (error) {
      failed += 1;
      console.log(`  not sent: ${error.message}`);
    }
  }
  if (!opts.send && recipients.length) console.log('\nAdd --send to email these buyers.');
  if (failed) process.exit(1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(`preorder-notify: ${error.message}`);
    process.exit(1);
  });
}
