# Wholesale

How shops order. The discount and the smallest order are typed in Shopify, under Settings, General, Metafields. `app/lib/shop-terms.ts` reads them for the page, the form and its mail; the page copy is `content/copy/wholesale.json`. The form mails the list to the company inbox with the shop's price per piece. A person makes the draft order in Shopify for that shop's company and sends it: workspace `handbook/ship-orders.md`, "An order for a shop".

A draft order for a company takes its prices from the price list of the Shopify market "Shops", without VAT. Shopify adds the VAT from the address and the tax setting of the company. The Worker sets that price list to the discount typed in Shopify, so nobody changes it by hand. While that market is not active the page shows no price and asks to mail us. Automatic discounts stay off in the draft: at checkout the quantity discount would come on top.

## Ship a retailer order

The hold pass (`planPreorderHolds` in `app/lib/preorder-fulfilment.ts`, run by the Worker on every paid order) tags each order and decides whether it is held. What to do next depends on its tags:

| Order | Hold pass | To ship it |
|---|---|---|
| EU, in-stock boards only | `eu-stock` and `batch:<SKU>:1`, not held | label it in the bpost plugin like any order |
| Anything with a March item, any country | `preorder` and batch tags, held | `scripts/release-batch.mjs` when the batch lands (`docs/selling.md` "Fulfil a batch") |
| Outside the EU, draft order | `preorder`, `international-review` and batch tags, held | release the hold by hand in Shopify admin. Ship it as `handbook/ship-orders.md` in the workspace says; import charges are the retailer's |
| United Kingdom | also `uk-vat-review`, held | `release-batch.mjs` never releases it (it lists the order as waiting for `uk-vat-review`): keep the gross payment, currency and payment date for the accountant, then release the hold by hand in Shopify admin and ship as the row above |

Customs papers and the export declaration describe each product by its function (controller board, motor driver board), never as drone parts (workspace `AGENTS.md`).

## Invoice

The company app makes the sales invoice of a paid order with an amount, for retailers and consumers, and one credit note for every refund on an invoiced order. Nobody types an invoice; an issued one never changes. Sending by mail and through Peppol is not switched on: a person sends the PDF when a retailer asks for it.

| Buyer | VAT on the invoice | Invoice |
|---|---|---|
| Belgium | Belgian VAT | with a Belgian VAT number: none yet, it waits until Peppol is switched on. A company without one: it can wait for that number |
| Other EU, VIES valid | none, reverse charge text, both VAT numbers | when the order ships; PDF on request |
| Other EU, consumer or no valid VAT number | the VAT the order carried | after payment; PDF on request |
| Outside the EU | none, export text | when the order ships; PDF on request |

An order whose VAT does not fit one of these rows waits for a person in the app, for example an EU order without VAT and without a valid VAT number. The lines come from the order after discounts, so the invoice total equals what the buyer paid.

## What counts against batch caps

Every paid wholesale unit is a paid customer unit: it fills its batch and moves the price step like any other order (`app/lib/shopify-orders.ts`: paid, not cancelled, not test, `currentQuantity`). Allocation follows the shipping country (`content/preorders.json`: `paidRegions` for the paid batch, a batch's `regions` for the others; docs/selling.md "International preorders").

## Refund or cancellation

Refund or cancel in Shopify as usual: the unit leaves the batch count and the price step automatically.
