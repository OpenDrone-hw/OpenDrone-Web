import {readFileSync} from 'node:fs';
import {COLOR, SITE} from './email-shell.ts';

/** Version and day of publication, from the version line of the English terms. */
function termsVersion(): string {
  const source = readFileSync(new URL('../content/legal/en/algemene-voorwaarden.md', import.meta.url), 'utf8');
  const [, version, day] = source.match(/^\*Version: ([\d.]+), published (\d{4}-\d{2}-\d{2});/m) ?? [];
  if (!version) throw new Error('email-contract: the terms have no version line with a day of publication');
  const date = new Date(`${day}T00:00:00Z`).toLocaleDateString('en-GB', {day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC'});
  return `version ${version}, ${date}`;
}

/** Every version of the terms and the end-use policy, with its day: the text a buyer accepted stays there. */
const HISTORY = 'https://github.com/OpenDrone-hw/OpenDrone-Web/commits/main/app/content/legal/en';

const link = (href: string, text: string) =>
  `<a href="${href.startsWith('/') ? SITE + href : href}" style="color: ${COLOR.muted}; text-decoration: underline;">${text}</a>`;

/**
 * The small print under an order confirmation. Neutral and short on purpose:
 * no heading, nothing that reads as an offer to return (founder, 30 Dec 2026).
 *
 * A consumer has to get the return right in the mail itself, not only as a
 * link (Directive 2011/83/EU art. 8(7), CJEU C-49/11), so its term and how to
 * use it stay here. The conditions, the refund and the form are linked. It says
 * who it is for (terms 7quater.2): the order only knows where the parcel goes.
 */
export function renderEmailContract(): string {
  return `<tr>
  <td class="od-px" style="padding: 0 32px 24px;">
    <p style="margin: 0; border-top: 1px solid ${COLOR.line}; padding-top: 14px; font-family: Helvetica, Arial, sans-serif; font-size: 11px; line-height: 1.55; color: ${COLOR.muted}; word-wrap: break-word; overflow-wrap: anywhere;">
      This order falls under our ${link('/en/algemene-voorwaarden', 'terms')} (${termsVersion()}, ${link(HISTORY, 'all versions')}), the ${link('/en/shipping', 'shipping page')} and the ${link('/en/end-use', 'end-use policy')}.
      Consumers who live in the EU, the UK, Norway, Iceland, Liechtenstein or Turkey have a right of withdrawal of 14 days from delivery, by a clear statement to Incutec BV (address below, contact@opendrone.be), with return of the goods within 14 days after it at their own cost: ${link('/en/herroepingsrecht', 'conditions and form')}. Legal guarantee: ${link('/en/warranty', 'see here')}.
      Incutec BV: contact@opendrone.be, +32 491 97 83 61.
    </p>
  </td>
</tr>`;
}
