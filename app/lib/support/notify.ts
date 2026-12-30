/**
 * "You have a new reply" email. Off unless SUPPORT_EMAIL_NOTIFY_ENABLED is
 * '1' (turning it on needs the founder's go). The mail carries the ticket
 * reference and a fresh resume link, never message content, so a
 * forwarded or leaked mail reveals nothing of the conversation.
 */

import {button, escapeHtml, head, para, shell} from '../email-shell.ts';

type Env = {
  SUPPORT_EMAIL_NOTIFY_ENABLED?: string;
  RESEND_API_KEY?: string;
  SUPPORT_FROM_EMAIL?: string;
};

export function notifyEnabled(env: Env): boolean {
  return env.SUPPORT_EMAIL_NOTIFY_ENABLED === '1' && Boolean(env.RESEND_API_KEY);
}

export function replyMail(ref: string, link: string): {subject: string; text: string; html: string} {
  const html = shell({
    title: `We answered your ticket ${escapeHtml(ref)}`,
    help: null,
    preheader: `Open your ticket to read it and write back.`,
    body:
      head(`Ticket ${escapeHtml(ref)}`, 'We answered your ticket') +
      para('There’s a new reply on your ticket. Open it to read it and write back.') +
      para('You can only read the message on the ticket page, to keep it private. Please answer there, because we don’t get replies to this email.', {small: true, last: true}) +
      button(escapeHtml(link), 'Open your ticket'),
  });
  return {
    html,
    subject: `We answered your ticket ${ref}`,
    text: [
      `There’s a new reply on your ticket ${ref}.`,
      '',
      `You can read it and write back here: ${link}`,
      '',
      'You can only read the message on the ticket page, to keep it private.',
      'Please answer there, because we don’t get replies to this email.',
      '',
      'OpenDrone by Incutec BV',
    ].join('\n'),
  };
}

/** "We have your ticket" email, sent once when a ticket is opened. Carries no message content. */
export function receivedMail(ref: string, link: string): {subject: string; text: string; html: string} {
  const html = shell({
    title: `We got your ticket ${escapeHtml(ref)}`,
    help: null,
    preheader: `Keep this email, you need the link in it to open your ticket.`,
    body:
      head(`Ticket ${escapeHtml(ref)}`, 'We got your ticket') +
      para('Thanks for your message. We’ll answer on the ticket page, and we email you when we do.') +
      para('With the button below you can read everything, add photos or files, and close the ticket when it’s solved. Keep this email, because you need the link to get back.') +
      para('Please write on the ticket page, because we don’t get replies to this email.', {small: true, last: true}) +
      button(escapeHtml(link), 'Open your ticket'),
  });
  return {
    html,
    subject: `We got your ticket ${ref}`,
    text: [
      `Thanks for your message. This is your ticket: ${ref}.`,
      '',
      'We’ll answer on the ticket page, and we email you when we do.',
      `You can read everything and add photos or files here: ${link}`,
      '',
      'Keep this email, because you need the link to get back.',
      'Please write on the ticket page, because we don’t get replies to this email.',
      '',
      'OpenDrone by Incutec BV',
    ].join('\n'),
  };
}

async function sendResend(env: Env, to: string, mail: {subject: string; text: string; html: string}, label: string, ref: string, fetcher: typeof fetch): Promise<boolean> {
  try {
    const res = await fetcher('https://api.resend.com/emails', {
      method: 'POST',
      headers: {Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json'},
      body: JSON.stringify({
        from: `OpenDrone support <${env.SUPPORT_FROM_EMAIL || 'support@opendrone.be'}>`,
        to: [to],
        subject: mail.subject,
        text: mail.text,
        html: mail.html,
      }),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) console.warn(`[support] ${label} not sent`, ref, res.status);
    return res.ok;
  } catch {
    console.warn(`[support] ${label} failed`, ref);
    return false;
  }
}

export async function sendReplyNotice(
  env: Env,
  to: string,
  ref: string,
  link: string,
  fetcher: typeof fetch = fetch,
): Promise<boolean> {
  if (!notifyEnabled(env)) return false;
  return sendResend(env, to, replyMail(ref, link), 'reply notice', ref, fetcher);
}

/** The ticket-received confirmation. Same switch and sender as the reply notice. */
export async function sendTicketReceived(
  env: Env,
  to: string,
  ref: string,
  link: string,
  fetcher: typeof fetch = fetch,
): Promise<boolean> {
  if (!notifyEnabled(env)) return false;
  return sendResend(env, to, receivedMail(ref, link), 'ticket confirmation', ref, fetcher);
}
