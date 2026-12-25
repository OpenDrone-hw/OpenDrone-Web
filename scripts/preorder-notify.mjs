#!/usr/bin/env node
// Email the buyers of one preorder batch: the ship date moved, an item
// missed its ship-by date and they choose a refund or to wait, or a product
// is cancelled and they choose a refund or a switch to another product. Or
// tell the buyers of a resold part we no longer stock which set ships in its
// place (nothing for them to do).
//
//   node --experimental-strip-types scripts/preorder-notify.mjs --kind moved  --sku OPENFC-LITE-2020 --batch 1 --new-date "mid November 2026"
//   node --experimental-strip-types scripts/preorder-notify.mjs --kind missed --sku OPENRX-LITE --batch 1 --new-date "by the end of June 2027"
//   node --experimental-strip-types scripts/preorder-notify.mjs --kind cancelled --sku OPENRX-GEMINI --switch-to OPENRX-MONO
//   node --experimental-strip-types scripts/preorder-notify.mjs --kind replaced --sku ACC-PROP-5-GF-51466
//   ... add --send to email them (dry run otherwise)
//
//   node --experimental-strip-types scripts/preorder-notify.mjs --record "#1001" --sku OPENRX-LITE --choice refund [--apply]
//
// Options:
//   --kind moved|missed|cancelled|replaced  which email (terms 7bis.3 and 7bis.3bis): a moved ship
//                        date, an item not shipped by its ship-by date (refund or wait), a product we
//                        stopped making (refund or switch; no reply means a refund, as for missed), or
//                        an update that a resold part ships as its `replacedBy` set from
//                        content/accessories.json (no choice, no deadline)
//   --switch-to SKU      cancelled emails only: the campaign SKU offered in its place
//   --sku SKU            campaign SKU from content/preorders.json (replaced: a `shipsWith` SKU too)
//   --batch N            only buyers whose units are in this batch (default: every batch)
//   --new-date TEXT      the new ship date, as it reads after "ships", e.g. "mid November 2026"
//   --new-date-nl TEXT   the same date in Dutch, e.g. "half november 2026" (default: --new-date)
//   --new-date-fr TEXT   the same date in French, e.g. "mi-novembre 2026" (default: --new-date)
//   --reason TEXT        optional one-sentence reason, moved emails only
//   --send               send through Resend; without it every email is printed and nothing is sent
//   --again              also email buyers already tagged as notified for this batch
//   --record ORDER       record a buyer's answer to a missed email as an order tag
//   --choice refund|wait|switch  the answer for --record
//   --apply              write the --record tag; without it the tag is only shown
//
// Recipients are paid, non-cancelled, non-test orders since countFrom with a
// line of the SKU still to ship (not refunded, removed or shipped), or, in an
// order with no campaign SKU line, a line that ships with it (a `shipsWith`
// accessory, or a non-EU item following `usStock`), so an accessory-only order
// is reached under its lead SKU. A missed email goes only to a buyer whose own
// ship-by date has passed: the date their order line names, else the one the
// order was sold with (`soldUnder`). They have 30 days from the email to
// answer. A US buyer hears no later than that date and has 30 days from it
// (terms 7ter.4). A batch with a ship promise of its own is refused.
// Batches come from the campaign allocation for an order still waiting (an
// order tagged before the March rule keeps a stale paid-batch tag), and from
// the order's `batch:SKU:N` tags for an eu-stock order or one the allocation
// does not cover (`orderBatchesNow`). After a send, the order gets the tag
// `notified-<kind>:SKU:N` (a second run skips it unless --again) and a
// missed or cancelled email records the reply deadline. Answers are recorded
// as `preorder-refund:SKU`, `preorder-wait:SKU` or `preorder-switch:SKU`;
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
import {parseCampaignConfig} from '../app/lib/preorder-campaign.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RESEND_API = 'https://api.resend.com/emails';
const REPLY_DAYS = 30;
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
    if (!['refund', 'wait', 'switch'].includes(opts.choice)) throw new Error('--record needs --choice refund, wait or switch');
    if (opts.send) throw new Error('--record and --send do not go together');
    return opts;
  }
  if (!['moved', 'missed', 'cancelled'].includes(opts.kind)) throw new Error('--kind must be moved, missed, cancelled or replaced');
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

/** Units of an order line still to ship: not refunded or removed, and not shipped. */
const toShip = (line) => Math.min(line.currentQuantity, line.unfulfilledQuantity ?? line.currentQuantity);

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
    const live = order.lineItems.nodes.filter((l) => toShip(l) > 0);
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
    out.push({order, line, batches: matched, notifiedTags: tags, others: live.some((l) => l !== line)});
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
    const live = order.lineItems.nodes.filter((l) => toShip(l) > 0);
    const line = live.find((l) => l.sku?.trim() === sku);
    if (!line) continue;
    if (!again && order.tags.includes(tag)) continue;
    out.push({order, line, batches: [], notifiedTags: [tag], others: live.some((l) => l !== line)});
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
    moved: ({order, product, qty, newDate, reason}) => [
      'Hello,',
      '',
      `The ship date of ${product} (${qty} in your order ${order}) has moved. It now ships ${newDate}.`,
      ...(reason ? [reason] : []),
      '',
      'You do not need to do anything. Your order still ships as one parcel once every item in it is ready.',
      '',
      'If the new date does not work for you, you can cancel before it ships and we refund everything you paid for it within 14 days. Reply to this email, or use the form at https://opendrone.be/herroepingsrecht.',
    ],
    missedSubject: (o, p) => `Your OpenDrone order ${o}: ${p} has not shipped by its ship-by date`,
    missed: ({order, product, qty, newDate, deadline, replyBy, others}) => [
      'Hello,',
      '',
      `${product} has not shipped by its ship-by date, ${deadline}. You ordered ${qty} in order ${order}.`,
      '',
      'Please choose one of two options by replying to this email with REFUND or WAIT:',
      '',
      `REFUND: we cancel ${product} in your order and refund everything you paid for it within 14 days.`,
      '',
      `WAIT: you keep your order and ${product} ships ${newDate}. You can still cancel it at any time before it ships, with a full refund.`,
      '',
      `If we do not hear from you by ${replyBy}, we cancel ${product} and refund everything you paid for it within 14 days after that date.`,
      ...(others
        ? ['', 'The rest of your order ships as soon as it is ready, whichever you choose. If you wait, this item ships on its own later, at no extra shipping cost.', 'If a refund leaves nothing else in your order to ship, we refund the shipping costs too.']
        : ['', 'This is the only item left to ship in your order, so a refund includes the shipping costs you paid.']),
    ],
    cancelledSubject: (o, p) => `Your OpenDrone order ${o}: ${p} is cancelled, refund or switch`,
    cancelled: ({order, product, qty, switchTo, replyBy, others, us}) => [
      'Hello,',
      '',
      `We have stopped making ${product}, so we cannot deliver it in your order ${order} (quantity ${qty}). We are sorry. Its design stays open source, and we may make it again later.`,
      '',
      'Please choose one of two options by replying to this email with REFUND or SWITCH:',
      '',
      `REFUND: we cancel ${product} in your order and refund everything you paid for it within 14 days.`,
      '',
      `SWITCH: we replace it with ${switchTo} (quantity ${qty}), which ships on the date already promised for your order. If ${switchTo} costs less than you paid, we refund the difference; if it costs more, you pay nothing extra.`,
      ...(us
        ? ['', `If we cannot ship ${switchTo} to the United States in time, we tell you, and you can still choose a refund.`]
        : []),
      '',
      `If we do not hear from you by ${replyBy}, we cancel ${product} and refund everything you paid for it within 14 days after that date.`,
      ...(others
        ? ['', 'The rest of your order does not change.', 'If a refund leaves nothing else in your order to ship, we refund the shipping costs too.']
        : ['', 'This is the only item left to ship in your order, so a refund includes the shipping costs you paid.']),
    ],
    replacedSubject: (o, p) => `Your OpenDrone order ${o}: update on ${p}`,
    replaced: ({order, product, qty, replacement}) => [
      'Hello,',
      '',
      `We no longer stock ${product}. In your order ${order} it is replaced by ${replacement} (quantity ${qty}): a very similar set, with the same size and mount.`,
      '',
      'You do not need to do anything. Nothing else in your order changes.',
      '',
      'If you have a question, just reply to this email.',
    ],
  },
  nl: {
    movedSubject: (o, p) => `Uw OpenDrone-bestelling ${o}: nieuwe verzenddatum voor ${p}`,
    moved: ({order, product, qty, newDate, reason}) => [
      'Hallo,',
      '',
      `De verzenddatum van ${product} (${qty} in uw bestelling ${order}) is verschoven. Nieuwe verzending: ${newDate}.`,
      ...(reason ? [reason] : []),
      '',
      'U hoeft niets te doen. Uw bestelling vertrekt nog altijd als één pakket zodra alles erin klaar is.',
      '',
      'Past de nieuwe datum u niet, dan kunt u annuleren zolang het niet verzonden is. Wij betalen alles wat u ervoor betaalde binnen 14 dagen terug. Antwoord op deze e-mail of gebruik het formulier op https://opendrone.be/herroepingsrecht.',
    ],
    missedSubject: (o, p) => `Uw OpenDrone-bestelling ${o}: ${p} is niet verzonden tegen de uiterste verzenddatum`,
    missed: ({order, product, qty, newDate, deadline, replyBy, others}) => [
      'Hallo,',
      '',
      `${product} is niet verzonden tegen de uiterste verzenddatum, ${deadline}. U bestelde er ${qty} in bestelling ${order}.`,
      '',
      'Kies een van deze twee opties door op deze e-mail te antwoorden met TERUGBETALING of WACHTEN:',
      '',
      `TERUGBETALING: wij annuleren ${product} in uw bestelling en betalen alles wat u ervoor betaalde binnen 14 dagen terug.`,
      '',
      `WACHTEN: u behoudt uw bestelling en ${product} wordt verzonden: ${newDate}. U kunt nog altijd annuleren tot het verzonden is, met volledige terugbetaling.`,
      '',
      `Horen wij niets van u vóór ${replyBy}, dan annuleren wij ${product} en betalen wij alles wat u ervoor betaalde binnen 14 dagen na die datum terug.`,
      ...(others
        ? ['', 'De rest van uw bestelling vertrekt zodra ze klaar is, wat u ook kiest. Kiest u wachten, dan volgt dit product later apart, zonder extra verzendkosten.', 'Blijft er na een terugbetaling niets meer te verzenden, dan betalen wij ook de verzendkosten terug.']
        : ['', 'Dit is het enige product dat nog verzonden moet worden, dus een terugbetaling omvat ook de verzendkosten.']),
    ],
    cancelledSubject: (o, p) => `Uw OpenDrone-bestelling ${o}: ${p} is geannuleerd, terugbetaling of omruilen`,
    cancelled: ({order, product, qty, switchTo, replyBy, others, us}) => [
      'Hallo,',
      '',
      `Wij maken ${product} niet meer, dus wij kunnen het niet leveren in uw bestelling ${order} (aantal: ${qty}). Het spijt ons. Het ontwerp blijft open source en misschien maken wij het later opnieuw.`,
      '',
      'Kies een van deze twee opties door op deze e-mail te antwoorden met TERUGBETALING of OMRUILEN:',
      '',
      `TERUGBETALING: wij annuleren ${product} in uw bestelling en betalen alles wat u ervoor betaalde binnen 14 dagen terug.`,
      '',
      `OMRUILEN: wij vervangen het door ${switchTo} (aantal: ${qty}), verzonden op de datum die al voor uw bestelling geldt. Kost ${switchTo} minder dan u betaalde, dan betalen wij het verschil terug; kost het meer, dan betaalt u niets extra.`,
      ...(us
        ? ['', `Kunnen wij ${switchTo} niet op tijd naar de Verenigde Staten verzenden, dan laten wij het u weten en kunt u nog altijd voor een terugbetaling kiezen.`]
        : []),
      '',
      `Horen wij niets van u vóór ${replyBy}, dan annuleren wij ${product} en betalen wij alles wat u ervoor betaalde binnen 14 dagen na die datum terug.`,
      ...(others
        ? ['', 'De rest van uw bestelling verandert niet.', 'Blijft er na een terugbetaling niets meer te verzenden, dan betalen wij ook de verzendkosten terug.']
        : ['', 'Dit is het enige product dat nog verzonden moet worden, dus een terugbetaling omvat ook de verzendkosten.']),
    ],
    replacedSubject: (o, p) => `Uw OpenDrone-bestelling ${o}: wijziging voor ${p}`,
    replaced: ({order, product, qty, replacement}) => [
      'Hallo,',
      '',
      `Wij hebben ${product} niet meer in ons aanbod. In uw bestelling ${order} wordt het vervangen door ${replacement} (aantal: ${qty}): een zeer gelijkaardige set, met dezelfde maat en bevestiging.`,
      '',
      'U hoeft niets te doen. Verder verandert er niets aan uw bestelling.',
      '',
      'Hebt u een vraag, antwoord dan gewoon op deze e-mail.',
    ],
  },
  fr: {
    movedSubject: (o, p) => `Votre commande OpenDrone ${o} : nouvelle date d’envoi pour ${p}`,
    moved: ({order, product, qty, newDate, reason}) => [
      'Bonjour,',
      '',
      `La date d’envoi de ${product} (${qty} dans votre commande ${order}) a changé. Nouvel envoi : ${newDate}.`,
      ...(reason ? [reason] : []),
      '',
      'Vous n’avez rien à faire. Votre commande part toujours en un seul colis dès que tout est prêt.',
      '',
      'Si la nouvelle date ne vous convient pas, vous pouvez annuler tant que l’article n’est pas expédié. Nous remboursons tout ce que vous avez payé pour cet article sous 14 jours. Répondez à ce courriel ou utilisez le formulaire sur https://opendrone.be/herroepingsrecht.',
    ],
    missedSubject: (o, p) => `Votre commande OpenDrone ${o} : ${p} n’a pas été expédié à la date limite d’expédition`,
    missed: ({order, product, qty, newDate, deadline, replyBy, others}) => [
      'Bonjour,',
      '',
      `${product} n’a pas été expédié à la date limite d’expédition, le ${deadline}. Vous en avez commandé ${qty} dans la commande ${order}.`,
      '',
      'Choisissez l’une de ces deux options en répondant à ce courriel par REMBOURSEMENT ou ATTENDRE :',
      '',
      `REMBOURSEMENT : nous annulons ${product} dans votre commande et remboursons tout ce que vous avez payé pour cet article sous 14 jours.`,
      '',
      `ATTENDRE : vous gardez votre commande et ${product} sera expédié : ${newDate}. Vous pouvez toujours annuler avant l’envoi, avec un remboursement complet.`,
      '',
      `Sans réponse de votre part avant le ${replyBy}, nous annulons ${product} et remboursons tout ce que vous avez payé pour cet article sous 14 jours après cette date.`,
      ...(others
        ? ['', 'Le reste de votre commande part dès qu’il est prêt, quel que soit votre choix. Si vous attendez, cet article suivra séparément, sans frais d’envoi supplémentaires.', 'Si un remboursement ne laisse plus rien à expédier dans votre commande, nous remboursons aussi les frais d’envoi.']
        : ['', 'C’est le seul article qui reste à expédier dans votre commande : un remboursement inclut donc les frais d’envoi.']),
    ],
    cancelledSubject: (o, p) => `Votre commande OpenDrone ${o} : ${p} est annulé, remboursement ou échange`,
    cancelled: ({order, product, qty, switchTo, replyBy, others, us}) => [
      'Bonjour,',
      '',
      `Nous ne fabriquons plus ${product} : nous ne pouvons donc pas le livrer dans votre commande ${order} (quantité : ${qty}). Nous en sommes désolés. Sa conception reste open source et nous pourrions le fabriquer à nouveau plus tard.`,
      '',
      'Choisissez l’une de ces deux options en répondant à ce courriel par REMBOURSEMENT ou ÉCHANGE :',
      '',
      `REMBOURSEMENT : nous annulons ${product} dans votre commande et remboursons tout ce que vous avez payé pour cet article sous 14 jours.`,
      '',
      `ÉCHANGE : nous le remplaçons par ${switchTo} (quantité : ${qty}), expédié à la date déjà prévue pour votre commande. Si ${switchTo} coûte moins que ce que vous avez payé, nous remboursons la différence ; s’il coûte plus, vous ne payez rien de plus.`,
      ...(us
        ? ['', `Si nous ne pouvons pas expédier ${switchTo} aux États-Unis à temps, nous vous prévenons et vous pouvez toujours choisir un remboursement.`]
        : []),
      '',
      `Sans réponse de votre part avant le ${replyBy}, nous annulons ${product} et remboursons tout ce que vous avez payé pour cet article sous 14 jours après cette date.`,
      ...(others
        ? ['', 'Le reste de votre commande ne change pas.', 'Si un remboursement ne laisse plus rien à expédier dans votre commande, nous remboursons aussi les frais d’envoi.']
        : ['', 'C’est le seul article qui reste à expédier dans votre commande : un remboursement inclut donc les frais d’envoi.']),
    ],
    replacedSubject: (o, p) => `Votre commande OpenDrone ${o} : changement pour ${p}`,
    replaced: ({order, product, qty, replacement}) => [
      'Bonjour,',
      '',
      `Nous ne proposons plus ${product}. Dans votre commande ${order}, il est remplacé par ${replacement} (quantité : ${qty}) : un jeu très similaire, de même taille et avec la même fixation.`,
      '',
      'Vous n’avez rien à faire. Le reste de votre commande ne change pas.',
      '',
      'Pour toute question, répondez simplement à ce courriel.',
    ],
  },
};

/**
 * One rendered email.
 * @param {'moved' | 'missed' | 'cancelled' | 'replaced'} kind
 * @param {{order: string, product: string, qty: number, newDate?: string | null, email: string, locale: string,
 *   reason?: string | null, deadline?: string, replyBy?: string, others?: boolean, switchTo?: string, us?: boolean,
 *   replacement?: string}} fields
 * @returns {{to: string, subject: string, text: string, html: string}}
 */
export function renderEmail(kind, {order, product, qty, newDate, reason, deadline, replyBy, others, switchTo, us, replacement, email, locale}) {
  const copy = COPY[locale] ?? COPY.en;
  const body = kind === 'moved'
    ? copy.moved({order, product, qty, newDate, reason})
    : kind === 'cancelled'
      ? copy.cancelled({order, product, qty, switchTo, replyBy, others, us})
      : kind === 'replaced'
        ? copy.replaced({order, product, qty, replacement})
        : copy.missed({order, product, qty, newDate, deadline, replyBy, others});
  const subject = kind === 'moved'
    ? copy.movedSubject(order, product)
    : kind === 'cancelled'
      ? copy.cancelledSubject(order, product)
      : kind === 'replaced'
        ? copy.replacedSubject(order, product)
        : copy.missedSubject(order, product);
  return {
    to: email,
    subject,
    text: [...body, '', ...SIGNATURE].join('\n'),
    html: renderHtml({subject, order, kind, locale, lines: body}),
  };
}

const HEADINGS = {
  en: {moved: 'New ship date.', missed: 'Your choice.', cancelled: 'Your choice.', replaced: 'An update.', order: 'Order'},
  nl: {moved: 'Nieuwe verzenddatum.', missed: 'Uw keuze.', cancelled: 'Uw keuze.', replaced: 'Een wijziging.', order: 'Bestelling'},
  fr: {moved: 'Nouvelle date d’envoi.', missed: 'Votre choix.', cancelled: 'Votre choix.', replaced: 'Un changement.', order: 'Commande'},
};

// The plain-text lines become paragraphs (blank line = paragraph break). The
// upper-case answer keywords a buyer replies with (REFUND, WAIT, ...) stay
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
    badge: h.order,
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
  // Parsed, as the holds read it: only then is paid stock EU stock (`paidRegions`).
  const preorders = parseCampaignConfig(JSON.parse(fs.readFileSync(path.join(ROOT, 'content/preorders.json'), 'utf8')));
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
  const failed = await notifyBuyers(orders, {
    opts,
    preorders,
    replacement,
    lib,
    today: new Date().toISOString().slice(0, 10),
    send: sendEmail,
    addTags: async (id, tags) => (await lib.adminGraphql(env, lib.TAGS_ADD_MUTATION, {id, tags})).tagsAdd.userErrors[0]?.message,
  });
  if (failed) process.exit(1);
}

/**
 * Mails the buyers `opts` selects and tags each order whose mail went out.
 * `send(mail, idempotencyKey)` and `addTags(orderId, tags)`, which gives an
 * error text or nothing, do the writes; a dry run calls neither. Gives the
 * number of orders that failed.
 */
export async function notifyBuyers(orders, {opts, preorders, replacement = null, lib, today, send, addTags}) {
  const isUs = (r) => r.order.shippingAddress?.countryCodeV2 === 'US';
  const deadlineOf = (r) => lib.promisedShipDay(r.order, r.line, preorders);
  // The days to answer run from the email (terms 7bis.3bis), for a US buyer from the ship-by date (7ter.4).
  const replyByOf = (r) => addDays(opts.kind === 'missed' && isUs(r) ? deadlineOf(r) : today, REPLY_DAYS);
  if (opts.kind === 'missed') {
    const own = preorders.skus[opts.sku].batches.findIndex((b, i) => b.ships && (!opts.batch || opts.batch === i + 1));
    if (own >= 0) throw new Error(`${opts.sku} batch ${own + 1} has a ship promise of its own, so it did not miss shipsBy: name another --batch`);
  }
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
  // A trade order's cancellation or replacement is agreed with the buyer by hand.
  const byHand = opts.kind === 'cancelled' || opts.kind === 'replaced' ? selected.filter((r) => r.order.tags.includes('wholesale')) : [];
  // Terms 7bis.3bis: only a buyer whose own ship-by date is over. A US buyer hears on that day at the latest (7ter.4).
  const early = opts.kind === 'missed' ? selected.filter((r) => (isUs(r) ? deadlineOf(r) > today : deadlineOf(r) >= today)) : [];
  const late = selected.filter((r) => replyByOf(r) < today);
  const recipients = selected.filter((r) => !byHand.includes(r) && !early.includes(r) && !late.includes(r));
  for (const r of byHand) console.log(`${r.order.name}: wholesale, not emailed (agree the change with the trade buyer)`);
  for (const r of late) console.log(`${r.order.name}: US order, not emailed: its 30 days to answer are over, so without a yes to wait it is cancelled and refunded (terms 7ter.4)`);
  if (early.length) console.log(`${early.length} order(s) not emailed: their own ship-by date has not passed.`);

  console.log(
    `${opts.send ? 'SEND' : 'DRY RUN (nothing is sent)'}: ${opts.kind} email for ${opts.sku}${opts.batch ? ` batch ${opts.batch}` : ''}, ${recipients.length} order(s).`,
  );
  let failed = 0;
  for (const r of recipients) {
    const locale = localeOf(r.order.customerLocale);
    const replyByDay = replyByOf(r);
    const mail = renderEmail(opts.kind, {
      order: r.order.name,
      product: opts.kind === 'cancelled' ? productName(opts.sku, r.line.name) : r.line.name,
      qty: toShip(r.line),
      newDate: (locale === 'nl' && opts.newDateNl) || (locale === 'fr' && opts.newDateFr) || opts.newDate,
      reason: opts.reason,
      // Terms 7bis.3bis (v2.9): the ship-by date the item missed, as this order
      // was sold. The batch is confirmed, so there is no funding target to miss.
      deadline: formatDate(deadlineOf(r), locale),
      replyBy: formatDate(replyByDay, locale),
      others: r.others,
      switchTo: opts.switchTo ? productName(opts.switchTo, opts.switchTo) : undefined,
      us: isUs(r),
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
      await send(mail, `preorder-${crypto.createHash('sha256').update(JSON.stringify([r.order.id, r.notifiedTags, today, mail.subject, mail.text])).digest('hex')}`);
      const tags = [...r.notifiedTags];
      if (opts.kind === 'missed' || opts.kind === 'cancelled') tags.push(`reply-by:${replyByDay}`);
      const error = await addTags(r.order.id, tags);
      if (error) {
        failed += 1;
        console.log(`  sent, but not tagged (a rerun would email again): ${error}`);
      } else console.log('  sent and tagged');
    } catch (error) {
      failed += 1;
      console.log(`  not sent: ${error.message}`);
    }
  }
  if (!opts.send && recipients.length) console.log('\nAdd --send to email these buyers.');
  return failed;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(`preorder-notify: ${error.message}`);
    process.exit(1);
  });
}
