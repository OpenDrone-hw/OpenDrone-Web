/** Orders of shops: the list from the form on /wholesale is mailed to the
 * company inbox through Resend. A person makes the draft order
 * (docs/wholesale.md); this module writes nothing to Shopify. */
import {sha256Hex} from './accounts/crypto.ts';
import {getCompanyIdentity} from './company.ts';
import {titleWithoutBatch} from './catalog.ts';
import {PRODUCT_CONTENT, shopSize} from './product-content.ts';
import {EU_COUNTRY_CODES} from './eu-countries.ts';
import {BE_VAT} from './non-eu-prices.js';
import {BLOCKED_COUNTRIES} from './shipping-rates.ts';

const cents = (amount: number) => Math.round(amount * 100 + 1e-6) / 100;

/** The discount of a shop and the VAT in one percentage off the price with VAT. Shopify keeps two decimals of it. */
export function priceListPercent(off: number): number {
  return Math.round(10_000 - (100 * (100 - off)) / (1 + BE_VAT)) / 100;
}

/** One piece for a shop without VAT, to the cent what Shopify's price list makes of it. */
export function shopPrice(price: number, off: number): number {
  return cents(price * (1 - priceListPercent(off) / 100));
}

export function euro(amount: number): string {
  return `€${amount.toLocaleString('en', {minimumFractionDigits: 2, maximumFractionDigits: 2})}`;
}

/** Every country but the blocked ones and the US, which orders in the shop.
 *  A person decides per order. ISO 3166-1 alpha-2
 *  plus Kosovo (XK), named in English and sorted by name. */
export type TradeCountry = {code: string; name: string};

const COUNTRY_CODES = [
  'AD', 'AE', 'AF', 'AG', 'AI', 'AL', 'AM', 'AO', 'AQ', 'AR', 'AS', 'AT', 'AU', 'AW', 'AX', 'AZ',
  'BA', 'BB', 'BD', 'BE', 'BF', 'BG', 'BH', 'BI', 'BJ', 'BL', 'BM', 'BN', 'BO', 'BQ', 'BR', 'BS',
  'BT', 'BV', 'BW', 'BY', 'BZ', 'CA', 'CC', 'CD', 'CF', 'CG', 'CH', 'CI', 'CK', 'CL', 'CM', 'CN',
  'CO', 'CR', 'CU', 'CV', 'CW', 'CX', 'CY', 'CZ', 'DE', 'DJ', 'DK', 'DM', 'DO', 'DZ', 'EC', 'EE',
  'EG', 'EH', 'ER', 'ES', 'ET', 'FI', 'FJ', 'FK', 'FM', 'FO', 'FR', 'GA', 'GB', 'GD', 'GE', 'GF',
  'GG', 'GH', 'GI', 'GL', 'GM', 'GN', 'GP', 'GQ', 'GR', 'GS', 'GT', 'GU', 'GW', 'GY', 'HK', 'HM',
  'HN', 'HR', 'HT', 'HU', 'ID', 'IE', 'IL', 'IM', 'IN', 'IO', 'IQ', 'IR', 'IS', 'IT', 'JE', 'JM',
  'JO', 'JP', 'KE', 'KG', 'KH', 'KI', 'KM', 'KN', 'KP', 'KR', 'KW', 'KY', 'KZ', 'LA', 'LB', 'LC',
  'LI', 'LK', 'LR', 'LS', 'LT', 'LU', 'LV', 'LY', 'MA', 'MC', 'MD', 'ME', 'MF', 'MG', 'MH', 'MK',
  'ML', 'MM', 'MN', 'MO', 'MP', 'MQ', 'MR', 'MS', 'MT', 'MU', 'MV', 'MW', 'MX', 'MY', 'MZ', 'NA',
  'NC', 'NE', 'NF', 'NG', 'NI', 'NL', 'NO', 'NP', 'NR', 'NU', 'NZ', 'OM', 'PA', 'PE', 'PF', 'PG',
  'PH', 'PK', 'PL', 'PM', 'PN', 'PR', 'PS', 'PT', 'PW', 'PY', 'QA', 'RE', 'RO', 'RS', 'RU', 'RW',
  'SA', 'SB', 'SC', 'SD', 'SE', 'SG', 'SH', 'SI', 'SJ', 'SK', 'SL', 'SM', 'SN', 'SO', 'SR', 'SS',
  'ST', 'SV', 'SX', 'SY', 'SZ', 'TC', 'TD', 'TF', 'TG', 'TH', 'TJ', 'TK', 'TL', 'TM', 'TN', 'TO',
  'TR', 'TT', 'TV', 'TW', 'TZ', 'UA', 'UG', 'UM', 'US', 'UY', 'UZ', 'VA', 'VC', 'VE', 'VG', 'VI',
  'VN', 'VU', 'WF', 'WS', 'XK', 'YE', 'YT', 'ZA', 'ZM', 'ZW',
] as const;

const REGION_NAMES = new Intl.DisplayNames('en', {type: 'region'});

export const TRADE_COUNTRIES: readonly TradeCountry[] = COUNTRY_CODES
  .filter((code) => code !== 'US' && !BLOCKED_COUNTRIES.has(code))
  .map((code) => ({code, name: REGION_NAMES.of(code) ?? code}))
  .sort((a, b) => a.name.localeCompare(b.name, 'en'));

export function tradeCountry(code: string): TradeCountry | undefined {
  return TRADE_COUNTRIES.find((c) => c.code === code);
}


/** One orderable SKU on the form: the live catalog's OpenDrone variants, at
 *  the shop's `price` without VAT. The form posts `qty_<sku>`. Motors count
 *  per motor. */
export type TradeProduct = {sku: string; product: string; variant: string; price: number};
export type TradeProductGroup = {product: string; items: TradeProduct[]};

const WHOLESALE_SKU = /^OPEN[A-Z0-9-]*$/;

/** The SKUs a retailer can ask for at `off` percent off, grouped per product in catalog order. One
 *  entry per SKU: the Buy now and Pre-order lanes of a board share it. A
 *  version not in production (`paused` in content) is not offered. */
export function tradeProducts(catalog: {products: ReadonlyArray<{handle?: string; title: string; variants: ReadonlyArray<{sku: string; title: string; price: number}>}>}, off: number): TradeProductGroup[] {
  const seen = new Set<string>();
  const groups: TradeProductGroup[] = [];
  for (const product of catalog.products) {
    const items: TradeProduct[] = [];
    for (const variant of product.variants) {
      const sku = variant.sku?.trim().toUpperCase();
      if (!sku || !WHOLESALE_SKU.test(sku) || seen.has(sku)) continue;
      if (product.handle && pausedTitle(product.handle, titleWithoutBatch(variant.title ?? ''))) continue;
      seen.add(sku);
      const title = variant.title && variant.title !== 'Default Title' ? shopSize(titleWithoutBatch(variant.title)) : '';
      items.push({sku, product: product.title, variant: title, price: shopPrice(variant.price, off)});
    }
    if (items.length) groups.push({product: product.title, items});
  }
  return groups;
}

/** The smallest order and every price on the page in one text. The form sends it along, so one that changed after the page was opened is noticed. */
export function shownOffer(products: readonly TradeProductGroup[], minimum: number): string {
  return [`from ${minimum}`, ...products.flatMap(({items}) => items.map(({sku, price}) => `${sku} ${price}`)).sort()].join(', ');
}

/** Whether a variant title ("Gemini") names a version of the product that is
 *  not in production (`paused` in its content file). */
function pausedTitle(handle: string, title: string): boolean {
  const variants = PRODUCT_CONTENT[handle]?.variants;
  if (!variants || !title) return false;
  const want = title.trim().toLowerCase();
  return Object.entries(variants).some(([key, v]) => Boolean(v.paused) && (key.trim().toLowerCase() === want || v.label?.trim().toLowerCase() === want));
}

export function tradeProductName(item: TradeProduct): string {
  return item.variant ? `${item.product} ${item.variant}` : item.product;
}

const MAX_QTY = 100000;

export type TradeApplication = {
  company: string;
  contactName: string;
  email: string;
  country: TradeCountry;
  note: string;
  taxId: string;
  /** Units, only for SKUs with a quantity above zero. */
  quantities: Array<{sku: string; name: string; qty: number; price: number}>;
};
export type TradeField = 'company' | 'contactName' | 'email' | 'country' | 'note' | 'taxId' | 'quantities';
export type TradeValidation =
  | {ok: true; application: TradeApplication}
  | {ok: false; errors: Partial<Record<TradeField, string>>};

/** What the list costs a shop, without VAT. */
export function orderTotal(lines: TradeApplication['quantities']): number {
  return cents(lines.reduce((sum, {qty, price}) => sum + qty * price, 0));
}

export function validateTradeApplication(form: Pick<FormData, 'get'>, products: readonly TradeProductGroup[], minimum: number): TradeValidation {
  const errors: Partial<Record<TradeField, string>> = {};
  const read = (name: string) => typeof form.get(name) === 'string' ? String(form.get(name)).trim() : '';
  const company = read('company');
  const contactName = read('contactName');
  const email = read('email').toLowerCase();
  const note = read('note');
  const hasControl = (text: string) => [...text].some(char => char.charCodeAt(0) < 32);
  if (company.length < 2 || company.length > 200 || hasControl(company)) errors.company = 'Enter your company name.';
  if (!contactName || contactName.length > 100 || hasControl(contactName)) errors.contactName = 'Enter your name.';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) errors.email = 'Enter a valid email address.';
  const country = tradeCountry(read('country').toUpperCase());
  if (!country) errors.country = 'Choose a country from the list.';
  if (note.length > 2000) errors.note = 'Keep your message under 2,000 characters.';
  const taxId = read('taxId').toUpperCase();
  if (taxId && !/^[A-Z0-9][A-Z0-9 .\-/]{1,29}$/.test(taxId)) errors.taxId = 'Enter a VAT or tax ID with letters and numbers only.';
  else if (!taxId && country && EU_COUNTRY_CODES.includes(country.code)) errors.taxId = 'Enter your VAT number.';
  const quantities: TradeApplication['quantities'] = [];
  for (const item of products.flatMap((group) => group.items)) {
    const raw = read(`qty_${item.sku}`);
    if (!raw) continue;
    if (!/^\d+$/.test(raw) || Number(raw) > MAX_QTY) { errors.quantities = 'Enter whole numbers for quantities.'; continue; }
    if (Number(raw) > 0) quantities.push({sku: item.sku, name: tradeProductName(item), qty: Number(raw), price: item.price});
  }
  const total = orderTotal(quantities);
  if (!errors.quantities && !quantities.length) errors.quantities = 'Enter a quantity for at least one product.';
  else if (!errors.quantities && total < minimum) errors.quantities = `This is ${euro(total)} without VAT. An order for a shop starts at €${minimum}.`;
  if (Object.keys(errors).length || !country) return {ok: false, errors};
  return {ok: true, application: {company, contactName, email, country, note, taxId, quantities}};
}

export type TradeEnv = {
  TRADE_MAIL_ENABLED?: string;
  RESEND_API_KEY?: string;
  SUPPORT_FROM_EMAIL?: string;
  PUBLIC_COMPANY_EMAIL?: string;
};
export function tradeConfigured(env: TradeEnv): boolean {
  return env.TRADE_MAIL_ENABLED === '1' && Boolean(env.RESEND_API_KEY);
}

export type ApplicationResult = {ok: true} | {ok: false; reason: 'not_configured' | 'unavailable'};

/** The prices are the ones Shopify gives the draft order of a company. */
export function applicationMail(application: TradeApplication): {subject: string; text: string} {
  return {
    subject: `Shop order: ${application.company} (${application.country.code}, ${euro(orderTotal(application.quantities))} without VAT)`,
    text: [
      'Shop order from https://opendrone.be/wholesale',
      'Contact details are applicant-supplied and unverified. Reply to answer the applicant.',
      '',
      `Company: ${application.company}`,
      `Contact: ${application.contactName}`,
      `Email: ${application.email}`,
      `Country: ${application.country.name} (${application.country.code})`,
      application.taxId ? `VAT / tax ID: ${application.taxId}` : 'VAT / tax ID: not given',
      '',
      'Price per piece without VAT:',
      ...application.quantities.map(({sku, name, qty, price}) => `  ${qty} x ${name} (${sku}) at ${euro(price)}`),
      `Total without VAT and shipping: ${euro(orderTotal(application.quantities))}`,
      application.note ? `\nMessage:\n${application.note}` : '',
      '',
      'How to make the order: handbook, ship-orders.md, "An order for a shop".',
    ].filter(Boolean).join('\n'),
  };
}

/** Mails one request to the company inbox, reply-to the applicant. The
 * idempotency key is the request as typed, so a retry of the same request
 * within 24 hours is a no-op at Resend; a changed request is a new mail. */
export async function submitTradeApplication(
  env: TradeEnv,
  application: TradeApplication,
  fetcher: typeof fetch = fetch,
): Promise<ApplicationResult> {
  if (!tradeConfigured(env)) return {ok: false, reason: 'not_configured'};
  const mail = applicationMail(application);
  const key = `wholesale-${await sha256Hex(JSON.stringify([application.email.toLowerCase(), mail.subject, mail.text]))}`;
  const sent = await sendTradeMail(env, {
    to: [companyInbox(env)], replyTo: application.email, subject: mail.subject, text: mail.text, key,
  }, fetcher);
  if (!sent) console.warn('[wholesale] application mail not sent');
  return sent ? {ok: true} : {ok: false, reason: 'unavailable'};
}

function companyInbox(env: TradeEnv): string {
  return getCompanyIdentity(env as Record<string, string | undefined>).email;
}

/** One plain-text mail through Resend from the wholesale sender. The
 *  idempotency key makes a retry within 24 hours a no-op at Resend. True when
 *  Resend accepted it. */
async function sendTradeMail(
  env: TradeEnv,
  mail: {to: string[]; replyTo: string; subject: string; text: string; key: string},
  fetcher: typeof fetch = fetch,
): Promise<boolean> {
  try {
    const res = await fetcher('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.RESEND_API_KEY}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': mail.key,
      },
      body: JSON.stringify({
        from: `OpenDrone wholesale <${env.SUPPORT_FROM_EMAIL || 'support@opendrone.be'}>`,
        to: mail.to,
        reply_to: mail.replyTo,
        subject: mail.subject,
        text: mail.text,
      }),
      signal: AbortSignal.timeout(8000),
    });
    // 409: this exact mail was already sent.
    return res.ok || res.status === 409;
  } catch {
    return false;
  }
}
