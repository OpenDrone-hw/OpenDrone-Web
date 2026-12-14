/**
 * Product and shop facts as plain Markdown for /llms.txt and /llms-full.txt,
 * built by the same functions the pages render from: the spec sheet
 * (`specSheet`), the box contents, the design repositories and OSHWA UIDs of
 * `content/products/*.json`, the accessory rows of `content/accessories.json`,
 * the shipping rate table of `shipping-rates.ts` and the US rate. Nothing here
 * is typed twice, so the feeds cannot drift from the pages.
 *
 * Relative imports only, so node:test loads it without Vite.
 */

import {
  ACCESSORY_SPECS,
  PRODUCT_CONTENT,
  pageContent,
  specSheet,
  variantDisplayName,
  type ProductContent,
} from './product-content.ts';
import {SHIPPING_ZONES, countryName, offersPickup} from './shipping-rates.ts';

/** A table cell: no line breaks or pipes that would split the row. */
function cell(value: string | null): string {
  return (value ?? '-').replace(/\s+/g, ' ').replace(/\|/g, '\\|').trim();
}

/** The spec sheet of the product page as a Markdown table, one column per
 *  variant; a product with a second axis (motor cells) gets one per value. */
export function specTables(handle: string): string[] {
  const content = pageContent(handle);
  const seconds = content.secondAxis
    ? [...new Set(Object.values(content.variants ?? {}).flatMap((v) => Object.keys(v.bySecond ?? {})))]
    : [undefined];
  return seconds
    .map((second) => {
      const sheet = specSheet(content, second);
      if (!sheet.rows.length) return '';
      const named = sheet.columns.length > 1 || Boolean(sheet.columns[0]);
      const head = named
        ? `| | ${sheet.columns.map((c) => cell(variantDisplayName(handle, c))).join(' | ')} |`
        : '| Spec | Value |';
      const rule = `|---|${sheet.columns.map(() => '---|').join('')}`;
      const rows = sheet.rows.map((r) => `| ${cell(r.label)} | ${r.values.map(cell).join(' | ')} |`);
      const title = second && content.secondAxis ? `${content.secondAxis}: ${second}\n\n` : '';
      return `${title}${[head, rule, ...rows].join('\n')}`;
    })
    .filter(Boolean);
}

/** What is in the box, per variant, as the product page lists it. */
export function boxLines(handle: string): string[] {
  const content = PRODUCT_CONTENT[handle];
  if (!content) return [];
  const item = (b: {qty?: string; item: string}) => (b.qty ? `${b.qty} ${b.item}` : b.item);
  const variants = Object.entries(content.variants ?? {});
  if (variants.length <= 1) {
    const box = [...content.inTheBox, ...(variants[0]?.[1].inTheBox ?? [])];
    return box.length ? [box.map(item).join(', ')] : [];
  }
  return variants.map(
    ([key, v]) => `${variantDisplayName(handle, key)}: ${[...content.inTheBox, ...(v.inTheBox ?? [])].map(item).join(', ')}`,
  );
}

/** Design repository and OSHWA UID per variant; none without an open-hardware content file. */
export function sourceLines(handle: string): string[] {
  const content: ProductContent | undefined = PRODUCT_CONTENT[handle];
  if (!content || content.editorial === false) return [];
  const variants = Object.entries(content.variants ?? {});
  // The organisation page is not a design repository.
  const own = (repo: string | undefined) => (repo && repo !== 'https://github.com/OpenDrone-hw' ? repo : undefined);
  const line = (name: string | null, repo: string | undefined, uid: string | undefined) =>
    [name ? `${name}:` : null, repo, uid ? `(OSHWA ${uid})` : null].filter(Boolean).join(' ');
  if (!variants.length) return own(content.repoUrl) ? [line(null, content.repoUrl, content.oshwaUid)] : [];
  const lines = variants.map(([key, v]) => {
    const repo = own(v.repoUrl ?? content.repoUrl);
    return repo ? line(variantDisplayName(handle, key), repo, v.oshwaUid ?? content.oshwaUid) : '';
  });
  return lines.filter(Boolean);
}

/** One product's facts block for /llms-full.txt (without its heading). */
export function productFactsMarkdown(handle: string): string {
  const content = PRODUCT_CONTENT[handle];
  const parts: string[] = [];
  const tables = specTables(handle);
  if (tables.length) parts.push(`Specifications:\n\n${tables.join('\n\n')}`);
  if (content?.specsNote) parts.push(content.specsNote);
  const box = boxLines(handle);
  if (box.length) parts.push(`In the box:\n${box.map((l) => `- ${l}`).join('\n')}`);
  if (content?.firmware?.project && content.firmware.project !== '-') {
    parts.push(`Firmware: ${content.firmware.project}${content.firmware.projectUrl ? ` (${content.firmware.projectUrl})` : ''}`);
  }
  const sources = sourceLines(handle);
  if (sources.length) parts.push(`Design files:\n${sources.map((l) => `- ${l}`).join('\n')}`);
  return parts.join('\n\n');
}

/** Whether the feeds have facts for a product beyond its catalog line. */
export function hasFacts(handle: string): boolean {
  return Boolean(PRODUCT_CONTENT[handle] || ACCESSORY_SPECS[handle]);
}

const euro = (n: number) => `€${n.toFixed(2)}`;

/**
 * The flat shipping rates, as the shipping page and the cart quote them.
 * `usRate` is the US rate while US sales are open, else null.
 */
export function shippingLines(usRate: number | null): string[] {
  const lines = SHIPPING_ZONES.map((z) => {
    const names = z.countries.map((c) => countryName(c)).join(', ');
    const pickup = z.countries.some((c) => offersPickup(c)) ? ', or free pickup at the Leuven office' : '';
    return `${names}: ${euro(z.rate)} per order, VAT included${pickup}`;
  });
  if (usRate != null) lines.push(`United States: USD ${usRate.toFixed(2)} per order`);
  lines.push('Other destinations offered at checkout: the charge is shown at checkout before payment');
  return lines;
}

/** The right of withdrawal of the terms (Art. 5.1, 5.2, 5.5), checked
 *  against them by `agent-facts.test.ts`. */
export const RETURNS_LINE =
  'Right of withdrawal: 14 calendar days from receipt, without giving a reason; the buyer pays the cost of returning the product.';
