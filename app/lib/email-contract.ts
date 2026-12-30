import {readFileSync} from 'node:fs';
import {COLOR, SITE} from './email-shell.ts';
import {LEGAL_GUARANTEE_NOTICE} from './legal-guarantee-notice.ts';
import {WITHDRAWAL_COUNTRIES} from './offer-policies.ts';

/** Version and day of publication, from the version line of the English terms. */
function termsVersion(): string {
  const source = readFileSync(new URL('../content/legal/en/algemene-voorwaarden.md', import.meta.url), 'utf8');
  const [, version, day] = source.match(/^\*Version: ([\d.]+), published (\d{4}-\d{2}-\d{2});/m) ?? [];
  if (!version) throw new Error('email-contract: the terms have no version line with a day of publication');
  const date = new Date(`${day}T00:00:00Z`).toLocaleDateString('en-GB', {day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC'});
  return `version ${version}, ${date}`;
}

/** The buyers the withdrawal page is for: the EU (`eu_countries` of the
 *  template) and the countries of terms 7quater.2. The guarantee of terms 9
 *  is for the same ones without Turkey (terms 9.6). */
const WITHDRAWAL_BUYER = `shipping_address == blank or eu_countries contains shipping_address.country_code or withdrawal_countries contains shipping_address.country_code`;

/** Every version of the terms and the end-use policy, with its day: the text a buyer accepted stays there. */
const HISTORY = 'https://github.com/OpenDrone-hw/OpenDrone-Web/commits/main/app/content/legal/en';

const link = (href: string, text: string) =>
  `<a href="${href.startsWith('/') ? SITE + href : href}" style="color: ${COLOR.accent}; text-decoration: underline;">${text}</a>`;
const p = (html: string) => `<p style="margin: 0 0 10px;">${html}</p>`;

/** The rules follow where the buyer lives, and the order only says where it goes. */
const EU_RESIDENT = p(`If you live in the EU, you can change your mind until 14 days after you receive your order. ${link('/en/herroepingsrecht', 'This is how')}.`);

/**
 * Returns, guarantee and links, under the order in the confirmation.
 *
 * Only a link is not enough for a consumer: the confirmation itself has to
 * hold the information of art. 6(1) of Directive 2011/83/EU (art. 8(7);
 * CJEU C-49/11). So the return right with its form and the guarantee stand
 * here in short, and the terms are linked with the version that was accepted.
 */
export function renderEmailContract(): string {
  return `{% assign withdrawal_countries = '${WITHDRAWAL_COUNTRIES.join(',')}' | split: ',' %}{% assign with_withdrawal = false %}{% if ${WITHDRAWAL_BUYER} %}{% assign with_withdrawal = true %}{% endif %}<tr>
  <td class="od-px" style="padding: 0 32px 24px;">
    <div style="border-top: 1px solid ${COLOR.line}; padding-top: 16px; font-family: Helvetica, Arial, sans-serif; font-size: 13px; line-height: 1.5; color: ${COLOR.body}; word-wrap: break-word; overflow-wrap: anywhere;">
      <h2 style="margin: 0 0 8px; font-size: 16px; color: ${COLOR.text};">Returns and guarantee</h2>
      {% if with_withdrawal %}
      ${p(`If you live in {% if shipping_address == blank or eu_countries contains shipping_address.country_code %}the EU{% elsif shipping_address.country_code == 'GB' %}the UK{% else %}{{ shipping_address.country | escape }}{% endif %} and bought this as a consumer, you can change your mind until 14 days after you receive your order, and you don’t have to give a reason. Let us know before those 14 days are over, ${link('/en/herroepingsrecht#withdraw', 'online')}, by email or by post, and send it back within 14 days after that. You pay for sending it back.`)}
      ${p('We refund everything you paid, including standard shipping, the same way you paid and within 14 days after you let us know. We can wait until we have it back or you’ve shown us that you sent it. If you used it more than needed to check it, we can refund less.')}
      {% unless shipping_address.country_code == 'TR' %}
      ${p(`If you live there, you also have a legal guarantee of 2 years. If something is wrong, ${link('/support?topic=warranty', 'open a ticket')}. We repair or replace it for free, and if that isn’t possible you get your money back, in part or in full. ${link(LEGAL_GUARANTEE_NOTICE.en.url, 'More about your guarantee in the EU')}.`)}
      {% endunless %}
      {% elsif shipping_address.country_code == 'US' %}
      ${p(`If you live in the US, you can return an unused item within 14 days after delivery. We refund its price, and you pay for sending it back. A pre-order can’t be cancelled without a reason. ${link('/en/algemene-voorwaarden#art-7ter', 'More about orders in the US')}.`)}
      ${EU_RESIDENT}
      {% else %}
      ${p(`Returns and the guarantee follow the law of the country where you live. ${link('/en/algemene-voorwaarden#art-7quater', 'More about orders in your country')}.`)}
      ${EU_RESIDENT}
      {% endif %}
      ${p(`Everything else is in our ${link('/en/algemene-voorwaarden', 'terms')} (${termsVersion()}), on the ${link('/en/shipping', 'shipping page')} and in the ${link('/en/end-use', 'end-use policy')}. If we change them later, you can still find ${link(HISTORY, 'the version of today')}. Keep this email, it’s the proof of your order. You can also reach us at contact@opendrone.be or +32 491 97 83 61.`)}
      {% if with_withdrawal %}
      <p style="margin: 14px 0 0; font-size: 11px; line-height: 1.5; color: ${COLOR.muted};"><strong>Model withdrawal form</strong> (complete and return this form only if you wish to withdraw from the contract; you don’t have to use it)<br />
      To Incutec BV, Stapelhuisstraat 15, 3000 Leuven, Belgium, contact@opendrone.be:<br />
      I/We (&#42;) hereby give notice that I/We (&#42;) withdraw from my/our (&#42;) contract of sale of the following goods (&#42;): ____________<br />
      Ordered on (&#42;)/received on (&#42;): ____________<br />
      Name of consumer(s): ____________<br />
      Address of consumer(s): ____________<br />
      Signature of consumer(s) (only if this form is notified on paper): ____________<br />
      Date: ____________<br />
      (&#42;) Delete as appropriate.</p>
      {% endif %}
    </div>
  </td>
</tr>`;
}
