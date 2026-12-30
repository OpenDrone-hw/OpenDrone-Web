/**
 * Transactional email for the online withdrawal function (CRD Art. 11a,
 * Art. VI.61/2 WER): one notice to the shop, one receipt confirmation to the
 * consumer on a durable medium. Sent via Resend. Without RESEND_API_KEY
 * nothing is sent and both results are false, so the form never tells a
 * consumer their withdrawal reached the shop when it did not.
 *
 * The receipt is sent only after the shop notice was accepted: a receipt
 * saying "we have received your withdrawal" must not go out for a notice
 * that never arrived.
 */

import {COMPANY_LINE_TEXT, SITE, button, card, escapeHtml, head, keyValues, para, shell} from './email-shell.ts';

const RESEND_API = 'https://api.resend.com/emails';

type Env = {
  RESEND_API_KEY?: string;
  SUPPORT_FROM_EMAIL?: string;
  PUBLIC_COMPANY_NAME?: string;
  PUBLIC_COMPANY_EMAIL?: string;
};

export type WithdrawalNotice = {
  name: string;
  email: string;
  orderNumber: string;
  products: string;
  receivedOn: string;
  remarks: string;
  locale: 'nl' | 'en' | 'fr';
  /** ISO timestamp of submission, set by the action; echoed in both mails. */
  submittedAt: string;
};

const CONFIRM_SUBJECT: Record<WithdrawalNotice['locale'], string> = {
  nl: 'We hebben uw herroeping ontvangen',
  en: 'We received your withdrawal',
  fr: 'Nous avons reçu votre rétractation',
};

const CONFIRM_BODY: Record<WithdrawalNotice['locale'], string> = {
  nl: 'We hebben uw herroeping ontvangen op het tijdstip hieronder. Hebt u de bestelling al, stuur ze dan binnen 14 dagen terug naar Incutec BV, Stapelhuisstraat 15, 3000 Leuven, België.',
  en: 'We received your withdrawal at the time below. If you already have your order, please send it back within 14 days to Incutec BV, Stapelhuisstraat 15, 3000 Leuven, Belgium.',
  fr: 'Nous avons reçu votre rétractation à l’heure indiquée ci-dessous. Si vous avez déjà reçu votre commande, renvoyez-la dans les 14 jours à Incutec BV, Stapelhuisstraat 15, 3000 Louvain, Belgique.',
};

const CONFIRM_MORE: Record<WithdrawalNotice['locale'], {label: string; help: string; lang: string; fields: [string, string, string, string, string, string, string]; whole: string}> = {
  nl: {label: 'Zo werkt de terugbetaling', help: 'Vragen? Antwoord gewoon op deze e-mail.', lang: 'nl-BE', fields: ['Ontvangen op', 'Naam', 'E-mail', 'Bestelling', 'Producten', 'Geleverd op', 'Opmerkingen'], whole: 'de hele bestelling'},
  en: {label: 'How the refund works', help: 'Questions? Just reply to this email.', lang: 'en-GB', fields: ['Received', 'Name', 'Email', 'Order', 'Products', 'Delivered on', 'Remarks'], whole: 'the whole order'},
  fr: {label: 'Comment fonctionne le remboursement', help: 'Une question ? Répondez simplement à cet e-mail.', lang: 'fr-BE', fields: ['Reçue le', 'Nom', 'E-mail', 'Commande', 'Produits', 'Livrée le', 'Remarques'], whole: 'toute la commande'},
};

/** The receipt a consumer gets: what they sent us and when, to keep. */
export function withdrawalReceipt(notice: WithdrawalNotice): {subject: string; text: string; html: string} {
  const more = CONFIRM_MORE[notice.locale];
  const subject = CONFIRM_SUBJECT[notice.locale];
  const url = `${SITE}/${notice.locale}/herroepingsrecht`;
  const when = `${new Intl.DateTimeFormat(more.lang, {dateStyle: 'long', timeStyle: 'medium', timeZone: 'Europe/Brussels'}).format(new Date(notice.submittedAt))} (Leuven)`;
  const values = [when, notice.name, notice.email, notice.orderNumber, notice.products || more.whole, notice.receivedOn || '-', notice.remarks || '-'];
  const rows = more.fields.map((field, i): [string, string] => [field, values[i]]);
  return {
    subject,
    text: [CONFIRM_BODY[notice.locale], '', `${more.label}: ${url}`, '', ...rows.map(([k, v]) => `${k}: ${v}`), '', more.help, '', COMPANY_LINE_TEXT, 'contact@opendrone.be'].join('\n'),
    html: shell({
      title: escapeHtml(subject),
      preheader: escapeHtml(when),
      lang: notice.locale,
      help: more.help,
      body:
        head(escapeHtml(notice.orderNumber), escapeHtml(subject)) +
        para(escapeHtml(CONFIRM_BODY[notice.locale])) +
        card(keyValues(rows.map(([k, v]) => [escapeHtml(k), escapeHtml(v)]))) +
        button(url, escapeHtml(more.label)),
    }),
  };
}

export type WithdrawalSendResult = {
  /** The notice to the shop inbox was accepted by the mail provider. */
  shopNotified: boolean;
  /** The receipt to the consumer was accepted by the mail provider. */
  receiptSent: boolean;
};

async function send(
  env: Env,
  opts: {to: string; subject: string; text: string; html?: string; replyTo?: string},
  fetcher: typeof fetch,
): Promise<boolean> {
  if (!env.RESEND_API_KEY) {
    console.warn('[withdrawal/email] RESEND_API_KEY not set - would have sent', {
      subject: opts.subject,
    });
    return false;
  }
  const from = env.SUPPORT_FROM_EMAIL || 'support@opendrone.be';
  const fromDisplay = env.PUBLIC_COMPANY_NAME
    ? `${env.PUBLIC_COMPANY_NAME} <${from}>`
    : from;
  let res: Response;
  try {
    res = await fetcher(RESEND_API, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.RESEND_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: fromDisplay,
        to: [opts.to],
        subject: opts.subject,
        text: opts.text,
        ...(opts.html ? {html: opts.html} : {}),
        ...(opts.replyTo ? {reply_to: opts.replyTo} : {}),
      }),
    });
  } catch (error) {
    console.error('[withdrawal/email] send failed', error instanceof Error ? error.message : error);
    return false;
  }
  if (!res.ok) {
    console.error('[withdrawal/email] send failed', res.status, await res.text());
  }
  return res.ok;
}

/** Notify the shop, then confirm receipt to the consumer once the shop
 * notice was accepted. */
export async function sendWithdrawalNotice(
  env: Env,
  notice: WithdrawalNotice,
  fetcher: typeof fetch = fetch,
): Promise<WithdrawalSendResult> {
  const shopTo = env.PUBLIC_COMPANY_EMAIL || 'contact@opendrone.be';
  const lines = [
    `Herroeping via het onlineformulier (${notice.locale})`,
    '',
    `Naam:         ${notice.name}`,
    `E-mail:       ${notice.email}`,
    `Bestelnummer: ${notice.orderNumber}`,
    `Producten:    ${notice.products || '(hele bestelling)'}`,
    `Ontvangen op: ${notice.receivedOn}`,
    `Opmerkingen:  ${notice.remarks || '(geen)'}`,
    '',
    `Ingediend: ${notice.submittedAt}`,
  ].join('\n');

  const shopNotified = await send(
    env,
    {
      to: shopTo,
      subject: `Herroeping: bestelling ${notice.orderNumber}`,
      text: lines,
      replyTo: notice.email,
    },
    fetcher,
  );
  if (!shopNotified) return {shopNotified: false, receiptSent: false};

  const receiptSent = await send(
    env,
    {
      to: notice.email,
      ...withdrawalReceipt(notice),
      replyTo: shopTo,
    },
    fetcher,
  );
  return {shopNotified, receiptSent};
}
