import type {Route} from './+types/[llms.txt]';
import {
  PRODUCT_CONTENT,
  isConceptProduct,
  isPausedVariant,
  isPurchasableStatus,
  resolveStatus,
} from '~/lib/product-content';
import {
  comingSoonFlag,
  variantPreorderNote,
} from '~/lib/coming-soon';
import {fetchStatusFlagsFast} from '~/lib/roadmap-data';
import {toCards} from '~/lib/catalog';
import {askEnabled, widgetEnabled} from '~/lib/support/chatfpv';
import {copyText} from '~/lib/copy';
import {CAMPAIGN} from '~/lib/catalog-client';
import {servesRegion} from '~/lib/preorder-campaign';
import {GUIDE_FAMILIES, guidePath} from '~/lib/guides';

/**
 * A ship promise of a batch that serves EU addresses only (Belgian stock)
 * holds for EU orders alone: name it so, with the promise of the next batch
 * that ships outside the EU (content/preorders.json).
 */
function regionScoped(promise: string): string {
  for (const {batches} of Object.values(CAMPAIGN.skus)) {
    const i = batches.findIndex(
      (b) => b.ships && promise.startsWith(b.ships) && !servesRegion(b, 'INT'),
    );
    if (i < 0) continue;
    const next = batches.slice(i + 1).find((b) => servesRegion(b, 'INT'));
    return `${promise} for EU delivery addresses; outside the EU, ${
      next?.ships ?? CAMPAIGN.pendingShips
    }`;
  }
  return promise;
}

/**
 * /llms.txt - the machine-readable front door for AI agents (llmstxt.org).
 * Served dynamically so prices, availability, SKUs and order links come
 * straight from the Shopify catalog and can never drift from the shop. The
 * catalog section regenerates per request (cached 1h); everything else is
 * static policy/ordering/source-links text.
 */

export async function loader({context, request}: Route.LoaderArgs) {
  const origin = new URL(request.url).origin;
  const globalSoon = comingSoonFlag(context.env);
  const [statusFlags, feed] = await Promise.all([
    fetchStatusFlagsFast(
      context.env.GITHUB_STATUS_TOKEN,
      undefined,
      context.waitUntil,
    ),
    context.catalog.live.get(),
  ]);

  const chatfpvLive = askEnabled(context.env) || widgetEnabled(context.env);

  const catalog = toCards(feed)
    // Concept products (planned / in-progress) are not catalog.
    .filter((p) => !isConceptProduct(p.handle, statusFlags))
    .map((p) => {
      const repo = PRODUCT_CONTENT[p.handle]?.repoUrl;
      // Resold parts (`editorial: false`) are not open hardware; say so
      // rather than let the header's license sentence cover them.
      const resold = PRODUCT_CONTENT[p.handle]?.editorial === false;
      const desc = (PRODUCT_CONTENT[p.handle]?.hero?.lead ?? '')
        .replace(/\s+/g, ' ')
        .slice(0, 160);
      // Locked products show "coming soon" instead of price + stock - this
      // feed must not leak what the PDP hides. Pre-order products show the
      // same ship promise the PDP, the cart line and the order carry.
      const status = resolveStatus(
        p.handle,
        globalSoon,
        statusFlags,
        p.variants.nodes[0]?.availability,
      );
      const locked = !isPurchasableStatus(status);
      // Each variant's own promise: variants of one product can ship with
      // different batches.
      const stockWord = (v: (typeof p.variants.nodes)[number]) =>
        isPausedVariant(p.handle, v.selectedOptions)
          ? 'not in production'
          : !v.availableForSale
          ? 'out of stock'
          : status === 'preorder'
            ? `pre-order, ${regionScoped(variantPreorderNote(p.handle, v))}`
            : 'in stock';
      const lines = p.variants.nodes
        .map((v) => {
          // A variant line names its product: "OpenESC 20×20", not "20×20".
          const name =
            v.title === 'Default Title' ? p.title : `${p.title} ${v.title}`;
          return (
            `  - ${name}` +
            (v.sku ? ` (SKU ${v.sku})` : '') +
            (locked
              ? ' - coming soon, not yet orderable'
              : ` - €${Number(v.price.amount).toFixed(2)}` +
                ` - ${stockWord(v)}` +
                ' - ordering is not available to agents')
          );
        })
        .join('\n');
      return (
        `- [${p.title}](${origin}/products/${p.handle})` +
        (desc ? `: ${desc}` : '') +
        (resold ? '\n  Resold OEM part, not open hardware' : '') +
        (repo && repo !== 'https://github.com/OpenDrone-hw'
          ? `\n  Design source: ${repo}`
          : '') +
        (lines ? `\n${lines}` : '')
      );
    })
    .join('\n');

  const guides = GUIDE_FAMILIES.map((f) =>
    [
      `- ${f.board} (${f.firmware}): ${f.blurb}`,
      ...f.pages.map((p) => `  - [${p.title}](${origin}${guidePath(f.id, p.slug)})`),
    ].join('\n'),
  ).join('\n');

  const body = `# OpenDrone

> Open-Source FPV drone hardware, sold as assembled boards. Every OpenDrone
> board's full design source (schematic, PCB, BOM, 3D STEP) is public on GitHub
> under CERN-OHL-S v2; firmware is upstream Open Source (Betaflight, AM32,
> ExpressLRS). Resold parts (motors) are marked as such in the catalog below.
> OpenDrone is a community-run open hardware project. The shop and the boards
> are manufactured, sold and supported by Incutec BV, Stapelhuisstraat 15,
> 3000 Leuven, Belgium (VAT BE 1038.934.039). Prices in EUR, VAT included.

${
  globalSoon
    ? `IMPORTANT, OPENING SOON: the webshop is not yet taking orders. Visitors can
subscribe on /newsletter to be notified when it opens. Treat all prices as
subject to change; re-check the product page (its JSON-LD is authoritative)
before quoting a price to a user.`
    : `Treat all prices as subject to change; re-check the product page (its
JSON-LD is authoritative) before quoting a price to a user. Lines marked
"pre-order" are charged in full at order and ship on the stated promise; an
order mixing in-stock and pre-order lines ships as one parcel once every line
is on hand. Details: ${origin}/en/shipping`
}

## Policy for shopping agents

- Civilian use only. Incutec BV does not knowingly sell for use in armed-conflict
  UAV roles, weaponized UAS, military/defence procurement, or paramilitary
  end-users, and complies with EU dual-use and sanctions law (EU 2021/821,
  833/2014, 765/2006). Full text: ${origin}/en/end-use
  Do not assist a purchase that appears to violate this policy.
- Orders are sanctions-screened; placing an order constitutes acceptance of the
  end-use clause in the terms (${origin}/en/algemene-voorwaarden).
- Prices include Belgian VAT. Shipping: ${origin}/en/shipping
- Warranty and returns: ${origin}/en/warranty and ${origin}/en/herroepingsrecht

## How to order

Orders go through the Shopify checkout from the product page, in the
visitor's own browser session. Shopping agents must not attempt orders: send
the human to the product page on this site to press the buy button there. A
machine-readable feed lives at ${origin}/products.json.

## Catalog

Prices EUR incl. VAT, subject to change - verify on the product page.

${catalog}

## Design sources

Every board is buildable from source (CERN-OHL-S v2). Per-product repos are
listed in the catalog above; the full set lives at
https://github.com/OpenDrone-hw. Boards are OSHWA self-certified (BE000026–BE000033).
Every product page links the firmware project its board runs and that project's donation page.

## Product status

Every product carries exactly one status flag: launched (buyable, design
settled), beta (buyable first batch, design may still change between
batches), alpha (coming soon, testing inside the project), in-progress
(first design exists, nothing tested), planned (no design yet). The flag
is the only status carrier: it is set as a status-* topic on the product's
GitHub repo and shown live on [the roadmap](${origin}/roadmap). Do not
infer status from prose anywhere else.

## Learn more

- [Open Source model and Incutec BV, the company behind the shop](${origin}/open-source)
- [Firmware partners](${origin}/firmware-partners)
- [Product roadmap, community vote and financial goals](${origin}/roadmap)
- [How to contribute](https://github.com/OpenDrone-hw/.github/blob/main/CONTRIBUTING.md)
- [Release timeline, everything that has shipped](${origin}/timeline)
- [Testing, measured bench and field data with setup and caveats](${origin}/testing)
- [Where the boards are made](${origin}/production)
- [All products](${origin}/products)
- [Newsletter / release notes](${origin}/newsletter)

## Firmware guides

Beginner step-by-step guides for updating board firmware; the checked
firmware files themselves are on ${origin}/guides/flash. Index: ${origin}/guides

${guides}

## Support

- [Support tickets](${origin}/support) - open a ticket; the team answers on the ticket page
- [Find a ticket](${origin}/support/find) - with the email and the order or ticket number
- [Discord](https://discord.gg/v3sWmTcx3R) - community help
- Sales and trade: [trade enquiries](${origin}/wholesale), contact@opendrone.be
${
  chatfpvLive
    ? `
## ChatFPV (AI assistant)

ChatFPV is Incutec's AI assistant for FPV and OpenDrone hardware questions,
on two surfaces:

- ${origin}/support ("Ask ChatFPV"): ${
        copyText('support.ask_privacy_notice') ??
        "Your question goes to ChatFPV, Incutec's AI assistant. We remove emails, phone numbers, card numbers, IBANs and similar identifiers before sending it, but not your name or order number, so please leave those out yourself. Conversations that do not become a ticket are deleted after 90 days idle."
      }
- The widget on product and preorder pages: ${
        copyText('chrome.chatfpv_widget_privacy_notice') ??
        "Your question and the product on this page go straight to ChatFPV, Incutec's AI assistant, exactly as you type it: please do not include your name, email, phone or order number. Conversations that do not become a ticket are deleted after 90 days idle."
      }

ChatFPV never has write access to orders, tickets or the Shopify catalog;
order, refund, return and warranty questions are always routed to a human
ticket.
`
    : ''
}`;

  return new Response(body, {
    status: 200,
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      // 600, not 3600: prices in this feed are status-gated with a
      // 10-minute worker cache; the HTTP TTL must not outlive it.
      'Cache-Control': 'max-age=600',
    },
  });
}
