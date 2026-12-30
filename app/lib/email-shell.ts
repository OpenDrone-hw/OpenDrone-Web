/**
 * The one email shell: header band, body rows, footer. Every OpenDrone mail
 * is built from it: the Shopify notification templates (scripts/shopify-
 * templates, through composeTemplate in gen.mjs), the Worker mails and the
 * Resend scripts. Edit the look here and nowhere else.
 *
 * Design: dark canvas (#0a0a0a) with a white header band so the black and
 * gold wordmark reads in every client. Colours are written as bgcolor
 * attributes as well as inline styles, so clients that strip style rules
 * still show the dark card. The mail is dark by design, not by inversion:
 * `color-scheme: dark` tells Apple Mail and Outlook not to re-invert it.
 * The wordmark carries alt text in dark ink on the white band for clients
 * that block images. A small media query tightens padding on phones.
 *
 * Imported by node:test and by plain node scripts (type stripping), so:
 * relative imports with extensions, no enums, no parameter properties.
 * Values passed to the builders are HTML: escape user input with escapeHtml.
 */

export const SITE = 'https://opendrone.be';
/** Served by the site itself (public/email/), so mails keep their logo when the Shopify store and its CDN go away.
 *  Absolute, as mail clients need. */
export const WORDMARK = `${SITE}/email/opendrone-wordmark-email-dark.png`;
export const COMPANY_LINE =
  'Incutec BV, Stapelhuisstraat 15, 3000 Leuven, Belgium, KBO 1038.934.039, BTW BE 1038.934.039';
export const COMPANY_LINE_TEXT =
  'Incutec BV, Stapelhuisstraat 15, 3000 Leuven, Belgium. KBO 1038.934.039. BTW BE 1038.934.039';

const MONO = "'JetBrains Mono', 'Courier New', monospace";
const HEAD = "'Space Grotesk', Helvetica, Arial, sans-serif";
const BODY = 'Helvetica, Arial, sans-serif';

export const COLOR = {
  canvas: '#0d0d10',
  card: '#141417',
  line: '#2a2a30',
  accent: '#ffb700',
  text: '#e5e5e5',
  body: '#c5c5c5',
  muted: '#a0a0a0',
} as const;

/**
 * Campaign dates come from the same file as the storefront. Bodies and
 * builders write tokens (%%CLOSE%% and so on) and applyFacts fills them.
 */
type EmailCampaign = {
  endsOn: string;
  shipsBy: string;
  deliveryDays?: {EU: number; INT: number};
  skus: Record<string, {batches: Array<{paid?: boolean; ships?: string}>}>;
};

function loadEmailCampaign(): EmailCampaign {
  if (import.meta.env) {
    const files = import.meta.glob<{default: EmailCampaign}>('/content/preorders.json', {eager: true});
    const file = Object.values(files)[0]?.default;
    if (file) return file;
  }
  const fs = (
    globalThis as {process?: {getBuiltinModule?: (id: string) => unknown}}
  ).process?.getBuiltinModule?.('node:fs') as {readFileSync: (url: URL, encoding: string) => string} | undefined;
  if (!fs) throw new Error('email-shell: campaign dates unavailable');
  // A joined path, so Vite does not emit the raw file as a public asset.
  return JSON.parse(fs.readFileSync(new URL(['..', '..', 'content', 'preorders.json'].join('/'), import.meta.url), 'utf8')) as EmailCampaign;
}

const campaign = loadEmailCampaign();
const dateLabel = (iso: string, month: 'long' | 'short') => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) throw new Error('email-shell: invalid campaign date');
  return new Intl.DateTimeFormat('en-GB', {day: 'numeric', month, year: 'numeric', timeZone: 'UTC'}).format(new Date(`${iso}T00:00:00Z`));
};
const daysAfter = (iso: string, days: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
const paidShip = Object.values(campaign.skus).flatMap((sku) => sku.batches).find((batch) => batch.paid && batch.ships)?.ships;
if (!paidShip) throw new Error('email-shell: paid batch ship promise unavailable');

export const FACTS = {
  closeIso: campaign.endsOn,
  close: dateLabel(campaign.endsOn, 'long'),
  closeShort: dateLabel(campaign.endsOn, 'short'),
  shipBy: dateLabel(campaign.shipsBy, 'long'),
  shipByShort: dateLabel(campaign.shipsBy, 'short'),
  deliveryEu: dateLabel(daysAfter(campaign.shipsBy, campaign.deliveryDays?.EU ?? 0), 'long'),
  deliveryInt: dateLabel(daysAfter(campaign.shipsBy, campaign.deliveryDays?.INT ?? 0), 'long'),
  batch1: paidShip.replace(/^ships\s+/, '').replace(/\s+\d{4}$/, ''),
} as const;

const FACT_TOKENS: Record<string, string> = {
  '%%CLOSE%%': FACTS.close,
  '%%SHIPBY%%': FACTS.shipBy,
  '%%CLOSE_S%%': FACTS.closeShort,
  '%%SHIPBY_S%%': FACTS.shipByShort,
  '%%DELIVERY_EU%%': FACTS.deliveryEu,
  '%%DELIVERY_INT%%': FACTS.deliveryInt,
  '%%BATCH1%%': FACTS.batch1,
};

export function applyFacts(src: string): string {
  let out = src;
  for (const [token, value] of Object.entries(FACT_TOKENS)) out = out.replaceAll(token, value);
  if (/%%[A-Z0-9_]+%%/.test(out)) throw new Error(`email-shell: unknown fact token ${/%%[A-Z0-9_]+%%/.exec(out)?.[0]}`);
  return out;
}

export function escapeHtml(s: unknown): string {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

type Tone = 'text' | 'body' | 'muted' | 'accent';

const toneColor = (tone: Tone | undefined, fallback: Tone): string => COLOR[tone ?? fallback];

/** Kicker line plus the big heading. */
export function head(kicker: string, title: string): string {
  return `            <tr>
              <td class="od-px" style="padding: 28px 32px 0 32px;">
                <p style="margin: 0 0 10px 0; font-family: ${MONO}; font-size: 12px; letter-spacing: 0.2em; text-transform: uppercase; color: ${COLOR.accent};">
                  ${kicker}
                </p>
                <h1 class="od-h1" style="margin: 0 0 14px 0; font-family: ${HEAD}; font-size: 32px; line-height: 1.15; font-weight: 700; letter-spacing: -0.01em; color: ${COLOR.text};">
                  ${title}
                </h1>
              </td>
            </tr>
`;
}

/** A paragraph row. `small` is 14px, default 16px. */
export function para(html: string, opts: {tone?: Tone; small?: boolean; last?: boolean} = {}): string {
  const size = opts.small ? 14 : 16;
  return `            <tr>
              <td class="od-px" style="padding: 0 32px ${opts.last ? 20 : 12}px 32px;">
                <p style="margin: 0; font-family: ${BODY}; font-size: ${size}px; line-height: 1.5; color: ${toneColor(opts.tone, opts.small ? 'muted' : 'body')};">
                  ${html}
                </p>
              </td>
            </tr>
`;
}

/** A paragraph inside a card or note. */
export function text(html: string, opts: {tone?: Tone; small?: boolean; last?: boolean} = {}): string {
  return `<p style="margin: 0 0 ${opts.last ? 0 : 6}px 0; font-family: ${BODY}; font-size: ${opts.small ? 13 : 14}px; line-height: 1.5; color: ${toneColor(opts.tone, 'body')};">${html}</p>`;
}

/** Small mono caps label. */
export function label(html: string, tone: Tone = 'muted'): string {
  return `<p style="margin: 0 0 6px 0; font-family: ${MONO}; font-size: 12px; letter-spacing: 0.15em; text-transform: uppercase; color: ${toneColor(tone, 'muted')};">${html}</p>`;
}

/** Bordered box. `accent` gives the gold border used for preorder promises. */
export function card(inner: string, opts: {accent?: boolean} = {}): string {
  return `            <tr>
              <td class="od-px" style="padding: 0 32px 20px 32px;">
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${COLOR.canvas}" style="background-color: ${COLOR.canvas}; border: 1px solid ${opts.accent ? COLOR.accent : COLOR.line};">
                  <tr>
                    <td style="padding: 14px 18px;">
                      ${inner}
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
`;
}

/** Gold call-to-action button. */
export function button(href: string, labelHtml: string, opts: {last?: boolean} = {}): string {
  return `            <tr>
              <td class="od-px" style="padding: 0 32px ${opts.last === false ? 16 : 28}px 32px;">
                <table role="presentation" cellpadding="0" cellspacing="0" border="0">
                  <tr>
                    <td bgcolor="${COLOR.accent}" style="background-color: ${COLOR.accent}; border-radius: 4px;">
                      <a href="${href}" style="display: inline-block; padding: 12px 24px; font-family: ${MONO}; font-size: 13px; font-weight: 700; letter-spacing: 0.14em; text-transform: uppercase; color: ${COLOR.canvas}; text-decoration: none;">
                        ${labelHtml}
                      </a>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
`;
}

/** Key/value rows for a card ("Cadence  Monthly"). */
export function keyValues(rows: Array<[string, string]>): string {
  const cells = rows
    .map(
      ([k, v]) => `<tr>
                          <td valign="top" style="padding: 4px 12px 4px 0; width: 120px; font-family: ${MONO}; font-size: 12px; letter-spacing: 0.08em; text-transform: uppercase; color: ${COLOR.muted};">${k}</td>
                          <td valign="top" style="padding: 4px 0; font-family: ${MONO}; font-size: 12px; color: ${COLOR.body};">${v}</td>
                        </tr>`,
    )
    .join('\n                        ');
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                        ${cells}
                      </table>`;
}

export function rule(): string {
  return `            <tr>
              <td class="od-px" style="padding: 0 32px 24px 32px;">
                <div style="border-top: 1px solid ${COLOR.line}; font-size: 1px; line-height: 1px;">&nbsp;</div>
              </td>
            </tr>
`;
}

export type ShellOptions = {
  title: string;
  preheader: string;
  /** Body rows: <tr> elements built with head/para/card/button or raw. */
  body: string;
  /** The line for questions, above the company line; null for a mail nobody reads the answers to. */
  help?: string | null;
  /** Extra footer line HTML, e.g. an unsubscribe sentence. Optional. */
  footerNote?: string;
  /** HTML appended after the opendrone.be link (Shopify unsubscribe link). */
  footerLinks?: string;
  lang?: string;
};

export const HELP = 'Questions? Just reply to this email.';

/** The whole document. */
export function shell(o: ShellOptions): string {
  return `<!DOCTYPE html>
<html lang="${o.lang ?? 'en'}" style="color-scheme: dark;">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="x-apple-disable-message-reformatting" />
    <meta name="color-scheme" content="dark" />
    <meta name="supported-color-schemes" content="dark" />
    <title>${o.title}</title>
    <style>
      :root { color-scheme: dark; supported-color-schemes: dark; }
      a { color: ${COLOR.accent}; }
      @media only screen and (max-width: 480px) {
        .od-outer { padding: 8px 8px !important; }
        .od-px { padding-left: 20px !important; padding-right: 20px !important; }
        .od-h1 { font-size: 24px !important; }
      }
    </style>
  </head>
  <body
    bgcolor="${COLOR.canvas}"
    style="margin: 0; padding: 0; background-color: ${COLOR.canvas}; color: ${COLOR.text}; -webkit-font-smoothing: antialiased; -moz-osx-font-smoothing: grayscale; -webkit-text-size-adjust: 100%;"
  >
    <div style="display: none; max-height: 0; overflow: hidden; font-size: 1px; line-height: 1px; color: ${COLOR.canvas}; opacity: 0;">
      ${o.preheader}
    </div>

    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${COLOR.canvas}" style="background-color: ${COLOR.canvas};">
      <tr>
        <td class="od-outer" align="center" style="padding: 32px 16px;">
          <table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" bgcolor="${COLOR.card}" style="width: 100%; max-width: 600px; background-color: ${COLOR.card}; border: 1px solid ${COLOR.line};">
            <!-- HEADER: Gmail in dark mode turns colours around but never pictures. The logo
                 has its own dark ground and the band is a gradient, which Gmail leaves alone. -->
            <tr>
              <td class="od-px" bgcolor="${COLOR.card}" style="padding: 16px 32px; background-color: ${COLOR.card}; background-image: linear-gradient(${COLOR.card}, ${COLOR.card}); border-bottom: 1px solid ${COLOR.line};">
                <img src="${WORDMARK}" alt="OpenDrone" width="176" height="44" style="display: block; border: 0; outline: none; text-decoration: none; height: 44px; width: 176px; font-family: ${HEAD}; font-size: 20px; font-weight: 700; color: ${COLOR.text};" />
              </td>
            </tr>

            <!-- BODY -->
${o.body}
            <!-- FOOTER -->
            <tr>
              <td class="od-px" style="padding: 18px 32px; border-top: 1px solid ${COLOR.line}; font-family: ${BODY}; font-size: 12px; line-height: 1.5; color: ${COLOR.muted};">${
                o.help === null ? '' : `
                <p style="margin: 0 0 10px 0; font-size: 13px; color: ${COLOR.body};">${o.help ?? HELP}</p>`
              }${
                o.footerNote
                  ? `
                <p style="margin: 0 0 10px 0;">${o.footerNote}</p>`
                  : ''
              }
                <p style="margin: 0 0 10px 0;">
                  ${COMPANY_LINE.replaceAll('&', '&amp;')}
                </p>
                <p style="margin: 0; font-family: ${MONO}; font-size: 12px; letter-spacing: 0.1em;">
                  <a href="${SITE}" style="color: ${COLOR.accent}; text-decoration: none;">opendrone.be</a>${o.footerLinks ?? ''}
                </p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>
`;
}

// --- Body macros -------------------------------------------------------------
//
// Shopify bodies are hand-written HTML with Liquid. Repeating the inline-styled
// row markup in every body is how the old templates drifted, so bodies use
// these tags instead and composeTemplate expands them from the builders above:
//
//   <od-head kicker="Order {{ name }}">Thanks.</od-head>
//   <od-p>Text</od-p>   <od-p small>..</od-p>   <od-p tone="accent">..</od-p>
//   <od-button href="{{ order_status_url }}">View order &rarr;</od-button>
//   <od-card accent> <od-label>Preorder</od-label> <od-t>text</od-t> </od-card>
//   <od-kv>Cadence|Monthly;;Content|Notes</od-kv>
//   <od-rule />
//
// Attribute values are double quoted and may hold Liquid with single quotes.

const TAG = /<od-([a-z]+)((?:\s+[a-z-]+(?:="[^"]*")?)*)\s*(?:\/>|>([\s\S]*?)<\/od-\1>)/;

function parseAttrs(src: string): Record<string, string | true> {
  const out: Record<string, string | true> = {};
  for (const m of src.matchAll(/([a-z-]+)(?:="([^"]*)")?/g)) out[m[1]] = m[2] ?? true;
  return out;
}

function expandOne(name: string, attrs: Record<string, string | true>, inner: string): string {
  const inside = inner.trim();
  const tone = typeof attrs.tone === 'string' ? (attrs.tone as Tone) : undefined;
  switch (name) {
    case 'head':
      return head(String(attrs.kicker ?? ''), inside);
    case 'p':
      return para(inside, {tone, small: attrs.small === true, last: attrs.last === true});
    case 't':
      return text(inside, {tone, small: attrs.small === true, last: attrs.last === true});
    case 'label':
      return label(inside, tone ?? 'muted');
    case 'card':
      return card(inside, {accent: attrs.accent === true});
    case 'button':
      return button(String(attrs.href ?? ''), inside, {last: attrs.more === true ? false : true});
    case 'kv':
      return keyValues(inside.split(';;').map((r) => r.split('|').map((s) => s.trim()) as [string, string]));
    case 'rule':
      return rule();
    default:
      throw new Error(`email-shell: unknown macro <od-${name}>`);
  }
}

/** Expand <od-*> macros: inline pieces first, so cards can hold them. */
export function expandMacros(body: string): string {
  let out = body.replace(
    /<od-(label|t|kv)((?:\s+[a-z-]+(?:="[^"]*")?)*)\s*>([\s\S]*?)<\/od-\1>/g,
    (_m, name: string, attrs: string, inner: string) => expandOne(name, parseAttrs(attrs), inner),
  );
  for (let m = TAG.exec(out); m; m = TAG.exec(out)) {
    out = out.slice(0, m.index) + expandOne(m[1], parseAttrs(m[2]), m[3] ?? '') + out.slice(m.index + m[0].length);
  }
  if (/<od-/.test(out)) throw new Error('email-shell: unexpanded <od-*> macro left in body');
  return out;
}
